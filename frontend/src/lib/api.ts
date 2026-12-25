import axios from 'axios';
import { Linking } from 'react-native';
import { storage } from '@/src/utils/storage';

// P2: no hardcoded fallback backend. A build without EXPO_PUBLIC_BACKEND_URL
// must fail visibly instead of silently talking to production (the old
// emergent.host / api.kjappapp.no fallback hid misconfiguration). Every EAS
// profile in eas.json sets the variable explicitly.
const configuredBackend = (process.env.EXPO_PUBLIC_BACKEND_URL || '').trim();
if (!configuredBackend) {
  throw new Error('EXPO_PUBLIC_BACKEND_URL mangler i bygget. Sett den i eas.json-profilen før bygging.');
}
export const BACKEND = configuredBackend.replace(/\/$/, '');
export const TOKEN_KEY = 'kjapp_token';

export const tripDriverPhotoSource = async (tripId: string) => {
  const token = await storage.getItem(TOKEN_KEY);
  return {
    uri: `${BACKEND}/api/trips/${encodeURIComponent(tripId)}/driver-photo`,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  } as any;
};

export const api = axios.create({
  baseURL: `${BACKEND}/api`,
  timeout: 30000,
});

api.interceptors.request.use(async (config) => {
  const token = await storage.getItem(TOKEN_KEY);
  if (token && !config.headers.Authorization) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// P2: rotating refresh tokens. On a 401, exchange the stored refresh token
// once (single-flight), persist the rotated pair, and retry the request.
// Auth endpoints themselves are never retried through refresh.
export const REFRESH_TOKEN_KEY = 'kjapp_refresh_token';
let refreshInFlight: Promise<string | null> | null = null;

export async function persistSessionTokens(res: any) {
  if (res?.token) await storage.setItem(TOKEN_KEY, res.token);
  if (res?.refresh_token) await storage.setItem(REFRESH_TOKEN_KEY, res.refresh_token);
}

export async function clearSessionTokens() {
  await Promise.all([
    storage.removeItem(TOKEN_KEY),
    storage.removeItem(REFRESH_TOKEN_KEY),
  ]);
}

async function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const refreshToken = await storage.getItem(REFRESH_TOKEN_KEY);
        if (!refreshToken) return null;
        const res = await axios.post(`${BACKEND}/api/auth/refresh`,
          { refresh_token: refreshToken }, { timeout: 15000 });
        if (!res.data?.token) return null;
        await persistSessionTokens(res.data);
        return res.data.token as string;
      } catch {
        await clearSessionTokens().catch(() => {});
        return null;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

api.interceptors.response.use(
  (response) => response,
  async (error: any) => {
    const config = error?.config;
    const url = String(config?.url || '');
    if (error?.response?.status !== 401 || !config || config._refreshRetried
        || url.includes('/auth/')) {
      return Promise.reject(error);
    }
    const token = await refreshAccessToken();
    if (!token) return Promise.reject(error);
    config._refreshRetried = true;
    config.headers = { ...(config.headers || {}), Authorization: `Bearer ${token}` };
    return api.request(config);
  },
);

export type PhoneSignup = { fullName: string; email: string; accepted_terms: boolean; legal_version: string };

export const authApi = {
  otpConfig: () => api.get('/auth/customer/otp/config').then(r => r.data),
  otpStart: (phone: string, signup?: PhoneSignup) => api.post('/auth/customer/otp/start', { phone, ...(signup ? { signup } : {}) }).then(r => r.data),
  otpVerify: (phone: string, code: string, challenge_id: string) => api.post('/auth/customer/otp/verify', { phone, code, challenge_id }).then(r => r.data),
  googleWebConfig: () => api.get('/auth/google/web/config', { params: { client: 'customer' } }).then(r => r.data),
  googleWebCode: (code: string, code_verifier: string, redirect_uri: string, action: 'signin' | 'link' = 'signin') =>
    api.post(action === 'link' ? '/auth/google/web/link' : '/auth/google/web/code', { code, code_verifier, redirect_uri, client: 'customer' }).then(r => r.data),
  nativeConfig: () => api.get('/auth/native/config', { params: { client: 'customer' } }).then((r) => r.data),
  linkGoogle: (identity_token: string) => api.post('/auth/google/link', { identity_token, client: 'customer' }).then(r => r.data),
  linkApple: (identity_token: string) => api.post('/auth/apple/link', { identity_token, client: 'customer' }).then(r => r.data),
  nativeSignIn: (provider: 'google' | 'apple', identity_token: string, device_id?: string) =>
    api.post(`/auth/${provider}/native`, { identity_token, client: 'customer', device_id }).then((r) => r.data),
  register: (data: any) => api.post('/auth/register', data).then((r) => r.data),
  login: (data: any) => api.post('/auth/login', data).then((r) => r.data),
  forgotPassword: (email: string) => api.post('/auth/forgot-password', { email, client: 'customer' }).then((r) => r.data),
  checkResetToken: (token: string) => api.get(`/auth/reset-password/${token}`).then((r) => r.data),
  resetPassword: (token: string, new_password: string) => api.post('/auth/reset-password', { token, new_password }).then((r) => r.data),
  acceptLegal: (legal_version = '2026-09') => api.post('/auth/accept-legal', { accepted_terms: true, legal_version }).then((r) => r.data),
  me: () => api.get('/auth/me', { timeout: 10000 }).then((r) => r.data),
  logout: async (token?: string) => {
    const refreshToken = await storage.getItem(REFRESH_TOKEN_KEY).catch(() => null);
    return api.post('/auth/logout',
      refreshToken ? { refresh_token: refreshToken } : undefined,
      token ? { headers: { Authorization: `Bearer ${token}` } } : undefined).then((r) => r.data);
  },
  appleSignIn: (data: { identity_token: string; fullName?: string; email?: string | null }) =>
    api.post('/auth/apple', data).then((r) => r.data),
};

async function withReservation(request: () => Promise<any>) {
  try { return (await request()).data; }
  catch (error: any) {
    const detail = error?.response?.data?.detail;
    if (detail?.code === 'vipps_redirect_required' && typeof detail.trip_id === 'string' && typeof detail.redirect_url === 'string') {
      const url = new URL(detail.redirect_url);
      if (url.protocol !== 'https:' || !/(^|\.)(vipps\.no|mobilepay\.dk|vippsmobilepay\.com)$/.test(url.hostname)
          || url.username || url.password || url.port) throw new Error('Vipps/MobilePay svarte med en ugyldig betalingslenke.');
      await Linking.openURL(url.toString());
      return (await api.get(`/trips/${encodeURIComponent(detail.trip_id)}`)).data;
    }
    if (detail?.code !== 'reservation_requires_action') throw error;
    const { approveReservation } = await import('./nativeReservation');
    let approved: boolean;
    try { approved = await approveReservation(detail); }
    catch (approvalError) { await api.post(`/trips/${detail.trip_id}/cancel`).catch(() => {}); throw approvalError; }
    if (!approved) {
      await api.post(`/trips/${detail.trip_id}/cancel`).catch(() => {});
      throw new Error('Kortreservasjonen ble avbrutt. Ingen tur er bestilt.');
    }
    try { return (await api.post(`/trips/${detail.trip_id}/authorization/confirm`)).data; }
    catch (confirmationError) {
      const trip = (await api.get(`/trips/${detail.trip_id}`)).data;
      if (trip.payment_status === 'reserved' && trip.status !== 'payment_authorizing') return trip;
      throw confirmationError;
    }
  }
}

export const tripsApi = {
  cancelSearch: (id: string) => api.post(`/trips/${encodeURIComponent(id)}/search/cancel`).then(r => r.data),
  estimate: (data: any) => api.post('/trips/estimate', data).then((r) => r.data),
  request: (data: any) => withReservation(() => api.post('/trips/request', data)),
  authorize: (id: string) => withReservation(() => api.post(`/trips/${id}/authorization/retry`)),
  retryPayment: (id: string) => api.post(`/trips/${id}/payment/retry`).then(r => r.data),
  active: () => api.get('/trips/active').then((r) => r.data),
  pickupPreference: (id: string, waiting_inside: boolean) => api.patch(`/trips/${id}/pickup-preference`, { waiting_inside }).then(r => r.data),
  get: (id: string) => api.get(`/trips/${id}`).then((r) => r.data),
  complete: (id: string) => api.post(`/trips/${id}/complete`).then((r) => r.data),
  cancelPreview: (id: string) => api.get(`/trips/${id}/cancel-preview`).then((r) => r.data),
  cancel: (id: string) => api.post(`/trips/${id}/cancel`).then((r) => r.data),
  changeDestination: (id: string, data: any) => api.patch(`/trips/${id}/destination`, data).then((r) => r.data),
  rate: (id: string, data: any) => api.post(`/trips/${id}/rate`, data).then((r) => r.data),
  list: () => api.get('/trips').then((r) => r.data),
};

export async function nearbyDriverMediaSource(driverId: string, kind: 'profile' | 'car-icon', point: { lat: number; lng: number }, version: string) {
  const token = await storage.getItem(TOKEN_KEY);
  if (!token) throw new Error('Logg inn for å se sjåførbilder.');
  return { uri: `${BACKEND}/api/cars/${encodeURIComponent(driverId)}/media/${kind}?lat=${point.lat}&lng=${point.lng}&v=${encodeURIComponent(version)}`,
    headers: { Authorization: `Bearer ${token}` } };
}

export const carsApi = {
  nearby: (lat: number, lng: number, vehicle_type?: string, special_needs: string[] = []) =>
    api.post('/cars/nearby', { lat, lng, vehicle_type, special_needs }).then((r) => r.data),
  pickupOptions: (lat: number, lng: number, special_needs: string[], signal?: AbortSignal) =>
    api.post<{ options: Record<string, { distance_km: number; eta_min: number | null }> }>(
      '/cars/pickup-options', { lat, lng, special_needs }, { signal, timeout: 5000 },
    ).then(r => r.data.options),
};

export const placesApi = {
  list: (featuredOnly = false) =>
    api.get('/places', { params: { featured_only: featuredOnly } }).then((r) => r.data),
  search: (q: string) => api.get('/places/search', { params: { q } }).then((r) => r.data),
  reverse: (lat: number, lng: number) =>
    api.get('/places/reverse', { params: { lat, lng } }).then((r) => r.data),
};

export const paymentApi = {
  nativeConfig: () => api.get('/payments/native/config').then((r) => r.data),
  nativeSetup: (wallet?: 'google_pay' | 'apple_pay', platform: 'native' | 'web' = 'native') => api.post('/payments/native/setup-intent', wallet ? { wallet, platform, future_use_accepted: true } : { platform }).then(r => r.data),
  nativeSetupStatus: (id: string) => api.get(`/payments/native/setup-intent/${encodeURIComponent(id)}`).then(r => r.data),
  setDefault: (id: string) => api.post(`/payment-methods/${encodeURIComponent(id)}/default`).then(r => r.data),
  nativeIntent: (trip_id: string) => api.post('/payments/native/intent', { trip_id }).then((r) => r.data),
  nativeStatus: (id: string) => api.get(`/payments/native/intent/${id}`).then((r) => r.data),
  list: () => api.get('/payment-methods').then((r) => r.data),
  remove: (id: string) => api.delete(`/payment-methods/${id}`).then((r) => r.data),
  cardSetup: (origin_url: string) => api.post('/payments/card/setup', { origin_url }).then((r) => r.data),
  cardSetupStatus: (session_id: string) => api.get(`/payments/card/setup/${session_id}`).then((r) => r.data),
  checkout: (trip_id: string, origin_url: string) =>
    api.post('/payments/checkout', { trip_id, origin_url }).then((r) => r.data),
  checkoutStatus: (session_id: string) => api.get(`/payments/status/${session_id}`).then((r) => r.data),
  vippsConfig: () => api.get('/payments/vipps/config').then((r) => r.data),
};

export const aiApi = {
  chat: (message: string, session_id?: string, trip_id?: string) =>
    api.post('/ai/chat', { message, session_id, trip_id }, { timeout: 30000 }).then((r) => r.data),
  transcribe: (audio_base64: string, mime_type = 'audio/m4a', language = 'no') =>
    api.post('/ai/transcribe', { audio_base64, mime_type, language }).then((r) => r.data),
};

export const customerSupportApi = {
  createCase: (message: string, session_id: string, trip_id?: string) =>
    api.post('/support/cases', { message, session_id, trip_id }).then(r => r.data),
};

export const messagesApi = {
  list: (tripId: string) => api.get(`/trips/${tripId}/messages`).then((r) => r.data),
  send: (tripId: string, text: string) => api.post(`/trips/${tripId}/messages`, { text }).then((r) => r.data),
};

export const safetyApi = {
  log: (tripId: string, data: { kind: 'emergency' | 'report' | 'share'; note?: string; lat?: number; lng?: number }) =>
    api.post(`/trips/${tripId}/safety`, data).then((r) => r.data),
  shareLink: (tripId: string) => api.post(`/trips/${tripId}/share-link`).then((r) => r.data),
};

export type GdprDeleteReauth = { password?: string; totp_code?: string; confirmation?: string };
export const gdprApi = {
  export: () => api.get('/gdpr/export').then((r) => r.data),
  // Re-authentication is enforced server-side (401/403 with detail on
  // missing/wrong password or TOTP code); only send fields the user filled in.
  delete: (reauth: GdprDeleteReauth = {}) => {
    const body: GdprDeleteReauth = { confirmation: reauth.confirmation || 'SLETT' };
    if (reauth.password) body.password = reauth.password;
    if (reauth.totp_code) body.totp_code = reauth.totp_code;
    return api.delete('/gdpr/delete', { data: body }).then((r) => r.data);
  },
};

export const mePlacesApi = {
  list: () => api.get('/me/places').then((r) => r.data),
  add: (data: any) => api.post('/me/places', data).then((r) => r.data),
  update: (id: string, data: any) => api.put(`/me/places/${id}`, data).then((r) => r.data),
  remove: (id: string) => api.delete(`/me/places/${id}`).then((r) => r.data),
};

export const settingsApi = {
  get: () => api.get('/settings').then((r) => r.data),
  update: (data: any) => api.patch('/settings', data).then((r) => r.data),
};

export const travelApi = {
  transit: (pickup: { lat: number; lng: number }, dropoff: { lat: number; lng: number }) =>
    api.post('/travel/transit', { pickup, dropoff }, { timeout: 9000 }).then(r => r.data),
  weather: (lat: number, lng: number) =>
    api.get('/travel/weather', { params: { lat, lng }, timeout: 9000 }).then(r => r.data),
  flight: (number: string, direction: 'A' | 'D', day: string) =>
    api.get('/travel/flight', { params: { number, direction, day }, timeout: 9000 }).then(r => r.data),
};

export const businessPaymentApi = {
  get: () => api.get('/me/business-payment').then(r => r.data),
  save: (organisation_number: string, payment_method_id: string) =>
    api.put('/me/business-payment', { organisation_number, payment_method_id }).then(r => r.data),
};

export const summaryApi = {
  today: () => api.get('/summary/today').then((r) => r.data),
};

export const driverApi = {
  pending: () => api.get('/driver/pending').then((r) => r.data),
  accept: (trip_id: string) => api.post('/driver/accept', { trip_id }).then((r) => r.data),
  decline: (trip_id: string) => api.post('/driver/decline', { trip_id }).then((r) => r.data),
  current: () => api.get('/driver/current').then((r) => r.data),
  atPickup: (id: string) => api.post(`/driver/trip/${id}/at-pickup`).then((r) => r.data),
  start: (id: string) => api.post(`/driver/trip/${id}/start`).then((r) => r.data),
  arrive: (id: string) => api.post(`/driver/trip/${id}/arrive`).then((r) => r.data),
  noShow: (id: string) => api.post(`/driver/trip/${id}/no-show`).then((r) => r.data),
  online: (online: boolean) => api.post('/driver/online', { online }).then((r) => r.data),
  location: (lat: number, lng: number, heading = 0, speed = 0) =>
    api.post('/driver/location', { lat, lng, heading, speed }).then((r) => r.data),
  summary: () => api.get('/driver/summary/today').then((r) => r.data),
  history: () => api.get('/driver/history').then((r) => r.data),
  weekly: () => api.get('/driver/history/weekly').then((r) => r.data),
  ratings: () => api.get('/driver/ratings').then((r) => r.data),
  payouts: () => api.get('/driver/payouts').then((r) => r.data),
};



export const customerProfileApi = {
  uploadPhoto: (form: FormData, progress: (percent: number) => void) => api.post('/me/profile-photo', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: event => { if (event.total) progress(Math.min(99, Math.round(event.loaded / event.total * 100))); },
  }).then(r => { progress(100); return r.data; }),
  deletePhoto: () => api.delete('/me/profile-photo').then(r => r.data),
  photoSource: async (version: string) => {
    const token = await storage.getItem(TOKEN_KEY);
    return { uri: `${BACKEND}/api/me/profile-photo?v=${encodeURIComponent(version)}`, headers: token ? { Authorization: `Bearer ${token}` } : undefined };
  },
};
