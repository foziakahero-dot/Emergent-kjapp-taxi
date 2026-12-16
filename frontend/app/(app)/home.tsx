import { startQuoteRefresh, quoteTermsKey, QUOTE_MAX_AGE_MS } from '@/src/lib/quoteRefresh';
import { SheetFrame, SheetHandle } from '@/src/components/snar10/Sheet';
import { Chip } from '@/src/components/snar10/Chip';
import { BlurTargetView } from 'expo-blur';
import { useRouteReveal } from '@/src/components/useRouteReveal';
import { V10Entrance } from '@/src/components/V10Entrance';
import { V10Icon } from '@/src/components/V10Icon';
import { V10Action, v10 } from '@/src/components/V10UI';
import { CustomerBookingView, confirmedPaymentMethod, confirmedWaitingPolicy, type BookingStage } from '@/src/components/CustomerBookingView';
import { recentDestinations } from '@/src/lib/recentPlaces';
import { validPosition } from '@/src/lib/carAvailability';
import { readPickupLocation, locationIssueText, type LocationIssue } from '@/src/lib/pickupLocation';
import { useAvailableCars } from '@/src/lib/useAvailableCars';
import { useAssignedVehicle } from '@/src/lib/useAssignedVehicle';
import { AvailabilityStatus } from '@/src/components/AvailabilityStatus';
import { ActiveTripCard, LIVE_TRIP_STATUSES } from '@/src/components/ActiveTripCard';
import { useHideTabBar } from '@/src/components/FloatingTabBar';
import { Text, TextInput } from '@/src/components/Typography';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, Keyboard, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import * as Haptics from 'expo-haptics';
import { colors, font, useColorTheme } from '@/src/theme';
import { Map } from '@/src/components/Map';
import { businessPaymentApi, carsApi, mePlacesApi, paymentApi, placesApi, tripsApi } from '@/src/lib/api';
import { apiError } from '@/src/lib/format';
import { nativeWalletAvailability, setupNativePaymentMethod } from '@/src/lib/nativePayment';
import { useAuth } from '@/src/context/AuthContext';
import { useBookingPaymentChoice } from '@/src/lib/usePaymentPreference';
import { RideTravelContext } from '@/src/components/RideTravelContext';

const OSLO = { lat: 59.9127, lng: 10.7461 };
export default function Home() {
  useColorTheme();
  const router = useRouter();
  const { user } = useAuth();
  const { retryTripId, prai } = useLocalSearchParams<{ retryTripId?: string; prai?: string }>();
  const insets = useSafeAreaInsets();
  const [mapOnly, setMapOnly] = useState(false);
  const [focused, setFocused] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');

  const queryClient = useQueryClient();
  // GlobalCustomerShell owns polling. This observer only reads its shared state.
  const activeTripQuery = useQuery<any>({
    queryKey: ['customer-active-trip', user?.id],
    queryFn: async () => { const trip = await tripsApi.active(); return trip?.trip_id ? trip : null; },
    enabled: false,
  });
  const activeTrip = activeTripQuery.data?.trip_id ? activeTripQuery.data : null;
  const assignedVehicle = useAssignedVehicle(activeTrip);
  const activeTripOffline = activeTripQuery.isError;
  const activeTripChecked = activeTripQuery.data !== undefined;
  const [loc, setLoc] = useState<{ lat: number; lng: number }>(OSLO);
  const [selectedPickup, setSelectedPickup] = useState<{ name: string; lat: number; lng: number } | null>(null);
  const pickupPoint = selectedPickup || loc;
  const [pickupLabel, setPickupLabel] = useState('Finner posisjonen din…');
  const [locationIssue, setLocationIssue] = useState<LocationIssue | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationSettingsError, setLocationSettingsError] = useState(false);
  const [locationReady, setLocationReady] = useState(false);
  const [featured, setFeatured] = useState<any[]>([]);
  const [dropoff, setDropoff] = useState<{ name: string; lat: number; lng: number } | null>(null);
  const [estimate, setEstimate] = useState<any>(null);
  const [quotedAt, setQuotedAt] = useState<number | null>(null);
  const [quoteRevision, setQuoteRevision] = useState(0);
  const [quoteFresh, setQuoteFresh] = useState(false);
  const [quoteError, setQuoteError] = useState('');
  const setQuote = useCallback((result: any) => { setEstimate(result); setQuotedAt(result ? Date.now() : null); setQuoteFresh(Boolean(result)); }, []);
  const [selType, setSelType] = useState('ai-first');
  const bookingLock = useRef(false);
  const mapBlurTarget = useRef<View>(null);
  const locationSequence = useRef(0);
  const locationRequest = useRef(false);
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(56);
  const [activeCardHeight, setActiveCardHeight] = useState(180);
  const [browseHeight, setBrowseHeight] = useState(100);
  const [mapFocusRevision, setMapFocusRevision] = useState(0);
  const [rideHeight, setRideHeight] = useState(400);
  useEffect(() => {
    if (dropoff) {
      setBookingStage('route');
    }
  }, [dropoff]);
  const [reviewing, setReviewing] = useState(false);
  const [bookingStage, setBookingStage] = useState<BookingStage>('route');
  const { data: wallet } = useQuery({ queryKey: ['native-wallet', user?.id], queryFn: () => nativeWalletAvailability(),
    enabled: !!user?.id && bookingStage === 'payment' });
  useHideTabBar(Boolean(dropoff || searchOpen || reviewing));
  const [searchTarget, setSearchTarget] = useState<'pickup' | 'dropoff' | 'stop'>('dropoff');
  const [stops, setStops] = useState<any[]>([]);
  const [specialNeeds, setSpecialNeeds] = useState<string[]>([]);
  const [methods, setMethods] = useState<any[]>([]);
  const bookingPayment = useBookingPaymentChoice(user?.id);
  const paymentChoice = bookingPayment.choice;
  const setPaymentChoice = bookingPayment.select;
  useEffect(() => { if (activeTrip?.trip_id) bookingPayment.reset(); }, [activeTrip?.trip_id]);
  const { data: paymentConfig } = useQuery({ queryKey: ['payment-config', user?.id], queryFn: paymentApi.nativeConfig, enabled: !!user?.id });
  const { data: businessConfig } = useQuery({ queryKey: ['business-payment', user?.id], queryFn: businessPaymentApi.get,
    enabled: !!user?.id && (bookingStage === 'payment' || paymentChoice === 'business'), retry: false });
  const { data: vippsConfig } = useQuery({ queryKey: ['vipps-payment'], queryFn: paymentApi.vippsConfig,
    enabled: !!user?.id && (bookingStage === 'payment' || paymentChoice === 'vipps'), retry: false });
  const [myPlaces, setMyPlaces] = useState<any[]>([]);
  const [recentPlaces, setRecentPlaces] = useState<any[]>([]);
  const [quickPlacesIssue, setQuickPlacesIssue] = useState(false);
  const placesSequence = useRef(0);
  const methodsSequence = useRef(0);
  const searchingTrip = activeTrip && ['searching', 'booking'].includes(activeTrip.status) && !activeTrip.driver_id;
  const available = useAvailableCars({
    locationRevision: mapFocusRevision,
    enabled: Boolean(searchingTrip || (!activeTrip && (locationReady || selectedPickup))),
    vehicleType: searchingTrip ? activeTrip.vehicle_type : dropoff ? selType : undefined,
    specialNeeds: searchingTrip ? activeTrip.special_needs : specialNeeds,
  });
  const cars = available.cars;
  const pickupOptionsQuery = useQuery({
    queryKey: ['pickup-options', user?.id, pickupPoint.lat, pickupPoint.lng, specialNeeds],
    queryFn: ({ signal }) => carsApi.pickupOptions(pickupPoint.lat, pickupPoint.lng, specialNeeds, signal),
    enabled: focused && foreground && Boolean(user?.id && dropoff && (locationReady || selectedPickup) && !activeTrip && !mapOnly && !searchOpen && bookingStage === 'vehicles'),
    refetchInterval: 8000,
    retry: false,
  });
  const pickupOptions = !pickupOptionsQuery.isError && Date.now() - pickupOptionsQuery.dataUpdatedAt < 15_000
    ? pickupOptionsQuery.data : undefined;

  useEffect(() => {
    if (!retryTripId) return;
    let mounted = true;
    void tripsApi.get(retryTripId).then(t => {
      if (!mounted || t.status !== 'cancelled' || t.cancel_reason !== 'no_driver_available') return;
      setSelectedPickup({ name: t.pickup_address, lat: t.pickup_lat, lng: t.pickup_lng });
      setDropoff({ name: t.dropoff_address, lat: t.dropoff_lat, lng: t.dropoff_lng });
      const choice = t.payment_provider;
      setPaymentChoice(choice === 'cash' || choice === 'business' || choice === 'vipps' ? choice : 'card');
      setSelType(t.vehicle_type || 'ai-first'); setSpecialNeeds(t.special_needs || []); setStops((t.stops || []).map((stop: any) => ({ ...stop, name: stop.address || stop.name })));
      setReviewing(false);
    }).catch(() => { if (mounted) setError('Kunne ikke hente forrige reisemål. Velg hentested og reisemål på nytt.'); });
    return () => { mounted = false; };
  }, [retryTripId]);

  const loadMethods = useCallback(() => {
    const sequence = ++methodsSequence.current;
    setMethods([]);
    paymentApi.list().then(r => { if (sequence === methodsSequence.current) setMethods(Array.isArray(r) ? r : (r?.payment_methods || r?.methods || [])); })
      .catch(() => { if (sequence === methodsSequence.current) setMethods([]); });
  }, [user?.id]);

  const setupWallet = async () => {
    if (bookingLock.current || !wallet) return;
    bookingLock.current = true; setBooking(true); setError('');
    try {
      const card = await setupNativePaymentMethod(true);
      if (!card) return;
      const result = await paymentApi.setDefault(card.id);
      if (result.default_payment_method_id !== card.id) throw new Error('Betalingsmåten ble ikke bekreftet.');
      setPaymentChoice('card'); loadMethods(); setBookingStage('vehicles');
    } catch (error) { setError(apiError(error)); }
    finally { bookingLock.current = false; setBooking(false); }
  };

  const loadPlaces = useCallback(async () => {
    const sequence = ++placesSequence.current;
    const [saved, history] = await Promise.allSettled([mePlacesApi.list(), tripsApi.list()]);
    if (sequence !== placesSequence.current) return;
    if (saved.status === 'fulfilled') setMyPlaces(saved.value.places || []);
    if (history.status === 'fulfilled') setRecentPlaces(recentDestinations(Array.isArray(history.value) ? history.value : (history.value?.trips || [])));
    setQuickPlacesIssue(saved.status === 'rejected' || history.status === 'rejected');
  }, [user?.id]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      loadMethods();
      void loadPlaces();
      void queryClient.invalidateQueries({ queryKey: ['customer-active-trip', user?.id] });
      void queryClient.invalidateQueries({ queryKey: ['business-payment', user?.id] });
      return () => setFocused(false);
    }, [loadMethods, loadPlaces, queryClient, user?.id]),
  );

  const refreshLocation = useCallback(async (requestPermission = true) => {
    if (locationRequest.current) return false;
    if (requestPermission) {
      locationRequest.current = true;
      setLocationBusy(true);
    }
    const sequence = ++locationSequence.current;
    try {
      const result = await readPickupLocation(Location, requestPermission);
      if (sequence !== locationSequence.current) return false;
      if (!result.point) {
        setLocationReady(false);
        setLocationIssue(result.issue || 'unavailable');
        setPickupLabel('Velg hentested');
        return false;
      }
      const p = result.point;
      setLoc(p);
      setLocationReady(true);
      setLocationIssue(null);
      setLocationSettingsError(false);
      setPickupLabel('Din posisjon');
      placesApi.reverse(p.lat, p.lng).then((r) => { if (sequence === locationSequence.current && r?.label) setPickupLabel(r.label); }).catch(() => {});
      return true;
    } catch {
      if (sequence !== locationSequence.current) return false;
      setLocationReady(false);
      setLocationIssue('unavailable');
      setPickupLabel('Velg hentested');
      return false;
    } finally {
      if (requestPermission) {
        locationRequest.current = false;
        setLocationBusy(false);
      }
    }
  }, []);

  // A QR code selects a pickup only. Normal pricing, payment and dispatch still apply.
  const [placesLoaded, setPlacesLoaded] = useState(false);
  const handledQr = useRef(false);
  useEffect(() => {
    if (!prai) { handledQr.current = false; return; }
    if (handledQr.current || !focused || !foreground || !user?.id || !activeTripChecked ||
        (prai !== 'her' && !placesLoaded)) return;
    handledQr.current = true;
    router.setParams({ prai: undefined });
    if (activeTrip || activeTripOffline || booking || bookingLock.current || retryTripId || dropoff || searchOpen) {
      Alert.alert('SNAR Prai', 'Fullfør pågående bestilling eller sjekk forbindelsen før du skanner igjen.');
      return;
    }
    const result = qrPickup(prai, featured);
    if (!result) {
      Alert.alert('Ukjent hentested', 'Sjekk koden eller velg hentested manuelt.');
      return;
    }
    const fixed = result.kind === 'fixed' ? result.place : null;
    Alert.alert('SNAR Prai', fixed ? 'Hent meg ved ' + fixed.name + '?' :
      'Kontroller hentestedet før du velger reisemål. Du ser prisen før du bestiller.', [
      { text: 'Avbryt', style: 'cancel' },
      { text: 'Fortsett', onPress: () => {
        if (bookingLock.current || queryClient.getQueryData<any>(['customer-active-trip', user.id])?.trip_id) return;
        setQuote(null);
        setSelectedPickup(fixed);
        setMapFocusRevision(n => n + 1);
        setSearchTarget(fixed || locationReady ? 'dropoff' : 'pickup');
        setSearchOpen(true);
        setMapOnly(false);
      } },
    ]);
  }, [prai, focused, foreground, user?.id, activeTripChecked, placesLoaded, router, activeTrip,
      activeTripOffline, booking, retryTripId, dropoff, searchOpen, featured, queryClient, locationReady]);

  const locationActionLabel = locationIssue === 'settings' && Platform.OS !== 'web' ? 'Åpne posisjonsinnstillinger'
    : !locationIssue || locationIssue === 'permission' || locationIssue === 'settings' ? 'Gi tilgang til posisjon' : 'Finn posisjonen min';
  const locationHint = locationSettingsError ? 'Kunne ikke åpne innstillingene. Du kan velge hentested manuelt.'
    : locationIssue ? locationIssueText[locationIssue] : locationIssueText.permission;
  const locate = async () => {
    if (locationIssue === 'settings' && Platform.OS !== 'web') {
      setLocationSettingsError(false);
      try { await Linking.openSettings(); }
      catch { setLocationSettingsError(true); }
      return;
    }
    if (await refreshLocation()) {
      setSelectedPickup(null);
      setMapFocusRevision(value => value + 1);
    }
  };

  useEffect(() => {
    // Respect the manual-address choice; only an explicit location action opens the OS prompt.
    void refreshLocation(false);
    let current = true;
    placesApi.list(true).then((r) => { if (current) setFeatured(Array.isArray(r.places) ? r.places : []); }).catch(() => {})
      .finally(() => { if (current) setPlacesLoaded(true); });
    return () => { current = false; locationSequence.current++; };
  }, [refreshLocation]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setForeground(state === 'active');
      if (state === 'active' && !selectedPickup) void refreshLocation(false);
    });
    return () => subscription.remove();
  }, [refreshLocation, selectedPickup]);

  useEffect(() => {
    setQuote(null); setQuoteError('');
    if (activeTrip?.trip_id || !dropoff || (!locationReady && !selectedPickup)) return;
    const refresh = startQuoteRefresh({
      active: AppState.currentState === 'active', blocked: () => bookingLock.current,
      fetch: () => tripsApi.estimate({
        pickup_lat: pickupPoint.lat, pickup_lng: pickupPoint.lng,
        dropoff_lat: dropoff.lat, dropoff_lng: dropoff.lng,
        stops: stops.map(x => ({ address: x.name, lat: x.lat, lng: x.lng })),
      }),
      publish: result => { setQuote(result); setQuoteError(''); },
      stale: () => { setQuoteFresh(false); setQuoteError('Oppdaterer prisen før du kan bestille.'); },
      fail: () => setQuoteError('Vi får ikke hentet prisen akkurat nå. Vi prøver igjen.'),
    });
    const subscription = AppState.addEventListener('change', state => refresh.setActive(state === 'active'));
    return () => { refresh.stop(); subscription.remove(); };
  }, [dropoff, locationReady, selectedPickup, pickupPoint.lat, pickupPoint.lng, stops, quoteRevision, activeTrip?.trip_id, setQuote]);

  const vehicleEtas: Record<string, number> = {};
  for (const car of cars) {
    const eta = Number(car.eta_min);
    if (typeof car.type === 'string' && Number.isFinite(eta) && eta > 0) vehicleEtas[car.type] = Math.min(vehicleEtas[car.type] ?? Infinity, eta);
  }
  const nearest = vehicleEtas[selType] ?? null;
  const priceFor = (type: string) => estimate?.options?.find((o: any) => o.vehicle_type === type)?.price;
  const selectedTerms = quoteTermsKey(estimate, selType);
  const previousTerms = useRef({ vehicle: selType, key: selectedTerms });
  useEffect(() => {
    const previous = previousTerms.current;
    previousTerms.current = { vehicle: selType, key: selectedTerms };
    if (bookingLock.current || previous.vehicle !== selType || previous.key === null || selectedTerms === null || previous.key === selectedTerms) return;
    setReviewing(false);
    setBookingStage('vehicles');
    setError('Prisen er oppdatert. Se over den før du bekrefter.');
  }, [selType, selectedTerms]);
  const waitingPolicy = estimate?.options?.find((o: any) => o.vehicle_type === selType)?.waiting_policy;
  const cashSelected = paymentChoice === 'cash' && paymentConfig?.cash_enabled === true;
  const businessReady = businessConfig?.enabled === true && businessConfig?.card_ready === true && !!businessConfig?.profile?.company_name;
  const vippsReady = vippsConfig?.enabled === true;
  const verifiedCard = confirmedPaymentMethod(methods.filter(method =>
    (!['google_pay', 'apple_pay'].includes(method.wallet) || paymentConfig?.[method.wallet + '_enabled'] === true)));
  const payMethod = !bookingPayment.ready ? null : paymentChoice === 'cash' ? cashSelected ? { type: 'cash', label: 'Kontant til sjåføren' } : null
    : paymentChoice === 'business' ? businessReady ? { type: 'business', label: businessConfig.profile.company_name } : null
    : paymentChoice === 'vipps' ? vippsReady ? { type: 'vipps', label: 'Vipps/MobilePay' } : null
    : paymentConfig?.enabled === false ? null : verifiedCard;
  const savedPlaces = myPlaces.filter(place => normalizeSearchPlace(place));
  const quickPlaces = [...savedPlaces, ...recentPlaces.filter(place => normalizeSearchPlace(place) &&
    !savedPlaces.some(saved => saved.name === place.name && saved.lat === place.lat && saved.lng === place.lng))];

  const openVoice = () => {
    setSearchOpen(false);
    router.push('/(app)/assist');
  };

  const book = async () => {
    if (bookingLock.current || activeTrip || !activeTripChecked || activeTripOffline) return;
    if (!dropoff) return;
    if (!locationReady && !selectedPickup) {
        setError('Skriv inn hentested, eller del posisjonen din før du bestiller.');
      return;
    }
    if (!quoteFresh || !quotedAt || Date.now() - quotedAt >= QUOTE_MAX_AGE_MS || !estimate || selectedTerms === null) {
      setError('Vi beregner fortsatt rute og pris. Prøv igjen om et øyeblikk.');
      return;
    }
    if (!confirmedWaitingPolicy(waitingPolicy)) {
      setError('Vi får ikke hentet prisen for ventetid akkurat nå. Oppdater tilbudet.');
      return;
    }
    if (!payMethod) {
      if (paymentConfig?.cash_enabled) {
        setError('Velg en tilgjengelig betalingsmåte før du bestiller.');
        setBookingStage('payment');
      } else {
        setError('Legg til et betalingskort før du bestiller.');
        router.push('/payment-methods');
      }
      return;
    }
    setError('');
    bookingLock.current = true;
    setBooking(true);
    try {
      const trip = await tripsApi.request({
        pickup_address: selectedPickup?.name || pickupLabel,
        pickup_lat: pickupPoint.lat,
        pickup_lng: pickupPoint.lng,
        dropoff_address: dropoff.name,
        dropoff_lat: dropoff.lat,
        dropoff_lng: dropoff.lng,
        vehicle_type: selType,
        stops: stops.map((x) => ({ address: x.name, lat: x.lat, lng: x.lng })),
        special_needs: specialNeeds,
        payment_provider: paymentChoice !== 'card' ? paymentChoice
          : payMethod.wallet === 'google_pay' || payMethod.wallet === 'apple_pay' ? payMethod.wallet : 'card',
        ...(waitingPolicy ? {
          waiting_policy_token: waitingPolicy.token,
          quoted_price: priceFor(selType),
          quoted_pricing_version: estimate.pricing_version,
        } : {}),
      });
      if (typeof trip?.trip_id !== 'string' || !trip.trip_id.trim()) throw new Error('Bestillingen ble ikke bekreftet av SNAR.');
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      queryClient.setQueryData(['customer-trip', trip.trip_id], trip);
      router.push(`/booking/${trip.trip_id}`);
    } catch (e: any) {
      try {
        const active = await tripsApi.active();
        if (active?.trip_id) {
          router.replace(`/booking/${active.trip_id}`);
          return;
        }
      } catch {}
      if (e?.response?.data?.detail?.code === 'quote_changed') {
        setReviewing(false); setBookingStage('vehicles');
        setQuote(null);
        setError('Prisen er endret. Kontroller det nye tilbudet og bekreft på nytt.');
        const fresh = await tripsApi.estimate({
          pickup_lat: pickupPoint.lat, pickup_lng: pickupPoint.lng,
          dropoff_lat: dropoff.lat, dropoff_lng: dropoff.lng,
          stops: stops.map((x) => ({ address: x.name, lat: x.lat, lng: x.lng })),
        }).catch(() => null);
        setQuote(fresh);
      } else if (e?.response?.status === 402) {
        setError('Legg til et betalingskort før du bestiller.');
        setTimeout(() => router.push('/payment-methods'), 700);
      } else if (e?.response?.status === 409) {
        setError('Vi sjekker om du allerede har en tur.');
      } else {
        setError(apiError(e));
      }
    } finally {
      bookingLock.current = false;
      setBooking(false);
    }
  };

  const routeGeom = estimate?.geometry?.coordinates;
  const previewRoute = useRouteReveal(routeGeom, Boolean(!activeTrip && dropoff));
  // The final booking action confirms the displayed quote and reservation terms.
  const canReview = !activeTrip && activeTripChecked && !activeTripOffline && Boolean((locationReady || selectedPickup) && dropoff && quoteFresh && estimate && Number.isFinite(priceFor(selType)) && priceFor(selType) > 0 && !booking);
  const canBook = canReview && Boolean(payMethod && confirmedWaitingPolicy(waitingPolicy));
  const selectedPrice = priceFor(selType);
  const firstName = user?.fullName?.trim().split(/\s+/)[0] || '';
  const initials = (user?.fullName || 'SNAR').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <BlurTargetView ref={mapBlurTarget} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      <Map
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        user={locationReady ? loc : null}
        pickup={activeTrip ? { lat: activeTrip.pickup_lat, lng: activeTrip.pickup_lng } : (locationReady || selectedPickup) ? pickupPoint : null}
        dropoff={activeTrip ? { lat: activeTrip.dropoff_lat, lng: activeTrip.dropoff_lng } : dropoff}
        route={activeTrip ? activeTrip.geometry?.coordinates : previewRoute}
        focusRoute={!activeTrip && dropoff ? routeGeom : undefined}
        cars={activeTrip && !searchingTrip ? [] : cars}
        showControls={Boolean(activeTrip || mapOnly || searchOpen)}
        focusRevision={mapFocusRevision}
        focusMode={searchingTrip || (!activeTrip && (mapOnly || searchOpen || !dropoff)) ? 'nearby' : 'route'}
        contentInsets={{ top: searchOpen ? Math.max(54, insets.top + 4) : insets.top + (activeTrip ? 16 + activeCardHeight : 12 + headerHeight) + 16,
          right: 48, bottom: mapOnly || searchOpen ? insets.bottom + 96 : Math.max(insets.bottom + 112, activeTrip ? 0 : dropoff ? rideHeight : browseHeight) + 32, left: 48 }}
        activeCar={assignedVehicle}
        testID="home-map"
      />
      </BlurTargetView>

      {activeTrip ? <View testID="home-active-card" onLayout={e => setActiveCardHeight(e.nativeEvent.layout.height)} style={{ position: 'absolute', top: insets.top + 16, left: 16, right: 16 }}>
        <ActiveTripCard trip={activeTrip} offline={activeTripOffline} onOpen={() => router.push(activeTrip.status === 'arrived' ? `/receipt/${activeTrip.trip_id}` : `/booking/${activeTrip.trip_id}`)} />
        {searchingTrip ? <AvailabilityStatus search={available} trip={activeTrip} /> : null}
      </View> : activeTripOffline ? <View style={{ position: 'absolute', top: insets.top + 78, left: 16, right: 16, padding: 12, backgroundColor: colors.surface, borderRadius: 16 }}><Text accessibilityRole="alert">Vi får ikke sjekket om du har en tur. Prøv igjen om litt.</Text></View> : null}
      {!activeTrip && !mapOnly && !searchOpen ? <CustomerBookingView
        stage={bookingStage} reviewing={reviewing} pickup={selectedPickup?.name || pickupLabel}
        destination={dropoff} estimate={estimate} quotedAt={quotedAt} quoteFresh={quoteFresh} vehicle={selType} price={selectedPrice}
        travelDetails={dropoff && (locationReady || selectedPickup) ? <RideTravelContext
          key={`${user?.id}:${pickupPoint.lat}:${pickupPoint.lng}:${dropoff.lat}:${dropoff.lng}:${stops.length}`}
          userId={user?.id} pickup={pickupPoint} destination={dropoff} driveMinutes={quoteFresh ? estimate?.duration_min : null}
          allowTransit={stops.length === 0} price={quoteFresh ? selectedPrice : null}
        /> : undefined}
        nearest={nearest} availableDrivers={selectedPickup ? undefined : cars} driverPosition={available.center} vehicleEtas={vehicleEtas}
        pickupOptions={pickupOptions} pickupOptionsUnavailable={pickupOptionsQuery.isError}
        payment={payMethod} methods={methods} cardPayment={verifiedCard} cashEnabled={paymentConfig?.cash_enabled === true} cardEnabled={paymentConfig?.enabled !== false} onPaymentChoice={setPaymentChoice} waitingPolicy={waitingPolicy} wallet={wallet} onWallet={() => void setupWallet()}
        businessEnabled={businessConfig?.enabled === true} businessName={businessReady ? businessConfig.profile.company_name : undefined}
        onBusinessSetup={() => router.push('/business-billing' as any)} vippsEnabled={vippsReady}
        onWalletSaved={async card => {
          const selected = await paymentApi.setDefault(card.id);
          if (selected.default_payment_method_id !== card.id) throw new Error('Lommeboken ble ikke valgt.');
          setPaymentChoice('card'); loadMethods(); setBookingStage('vehicles');
        }}
        busy={booking} canReview={canReview} canBook={canBook}
        mapBlurTarget={mapBlurTarget} avatarVersion={user?.customer_photo_version} error={error || quoteError || (paymentChoice === 'cash' && paymentConfig && paymentConfig.cash_enabled !== true ? 'Foretrukket kontantbetaling er ikke tilgjengelig nå. Velg en annen betalingsmåte før bestilling.' : '')} firstName={firstName} initials={initials} places={quickPlaces} placesIssue={quickPlacesIssue}
        locationReady={Boolean(locationReady || selectedPickup)} locationHint={locationHint} locationActionLabel={locationActionLabel} locationBusy={locationBusy} stops={stops}
        onStage={setBookingStage} onReview={setReviewing} onVehicle={setSelType}
        onSearch={target => { setSearchTarget(target); setReviewing(false); setSearchOpen(true); }}
        onPlace={place => { const destination = normalizeSearchPlace(place); if (destination) { setQuote(null); setMapFocusRevision(value => value + 1); setDropoff(destination); } }}
        onLocate={() => void locate()} onVoice={openVoice} onProfile={() => router.push('/(app)/profile')} onNotifications={() => router.push('/customer-notifications')} onSchedule={() => router.push('/scheduled-trip')}
        onPlaces={() => router.push('/saved-places')} onRetryPlaces={() => void loadPlaces()}
        onPayment={() => router.push('/payment-methods')}
        onRetryQuote={() => { setQuote(null); setQuoteRevision(previous => previous + 1); }}
        onBook={() => void book()} onBack={() => { setDropoff(null); setQuote(null); setReviewing(false); setMapOnly(true); bookingPayment.reset(); }}
        onHeight={dropoff ? setRideHeight : setBrowseHeight}
        onMinimize={() => { Keyboard.dismiss(); setMapOnly(true); }}
        availability={(locationReady || selectedPickup) ? <AvailabilityStatus compact search={available} /> : null}
      /> : null}

      {!activeTrip && !searchOpen && mapOnly ? <View style={{ position: 'absolute', top: insets.top + 12, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }} pointerEvents="box-none">
        <Pressable testID="home-search-toggle" accessibilityRole="button" accessibilityLabel={mapOnly ? 'Åpne søk' : 'Minimer til kart'} accessibilityState={{ expanded: !mapOnly }} onPress={() => {
          Keyboard.dismiss();
          if (mapOnly) { setSearchTarget('dropoff'); setSearchOpen(true); }
          else setMapOnly(true);
        }} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 44, paddingHorizontal: 14, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line }}>
          <V10Icon name={mapOnly ? 'search' : 'chevDown'} size={18} /><Text style={v10.secondary}>{mapOnly ? 'Hvor skal du?' : 'Vis kart'}</Text>
        </Pressable>
        {mapOnly ? <Pressable testID="map-profile" accessibilityRole="button" accessibilityLabel="Åpne profilen" onPress={() => router.push('/(app)/profile')} style={{ minWidth: 44, minHeight: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' }}><Text style={v10.secondary}>{initials}</Text></Pressable> : null}
      </View> : null}
      {!activeTrip && mapOnly && !searchOpen ? <View pointerEvents="box-none" style={{ position: 'absolute', bottom: insets.bottom + 100, left: 16, right: 64 }}>
        {dropoff ? <Pressable testID="map-resume-booking" accessibilityRole="button" onPress={() => setMapOnly(false)} style={{ padding: 12, borderRadius: 16, backgroundColor: colors.surface }}><Text style={v10.body}>Fortsett tur til {dropoff.name}</Text></Pressable> : null}
        {!(locationReady || selectedPickup) ? <View style={{ padding: 12, borderRadius: 16, backgroundColor: colors.surface, gap: 8 }}>
          <Text style={v10.secondary}>{locationHint}</Text>
          <V10Action testID="map-enable-location" label={locationActionLabel} busy={locationBusy} small onPress={() => void locate()} />
          <V10Action kind="ghost" label="Skriv inn hentested" small onPress={() => { setSearchTarget('pickup'); setSearchOpen(true); }} />
        </View> : <AvailabilityStatus compact search={available} />}
      </View> : null}
      {!activeTrip ? <SearchSheet
          visible={searchOpen}
          onClose={() => { Keyboard.dismiss(); setSearchOpen(false); setMapOnly(true); }}
          onVoice={openVoice}
          target={searchTarget}
          pickupLabel={selectedPickup?.name || pickupLabel}
          destinationLabel={dropoff?.name || ""}
          quickPlaces={quickPlaces}
          onPickup={() => setSearchTarget('pickup')}
          onDestination={() => setSearchTarget('dropoff')}
          onSelect={(d: any) => {
            const place = normalizeSearchPlace(d);
            if (!place) return;
            setQuote(null);
            setMapFocusRevision(value => value + 1);
            if (searchTarget === 'pickup') {
              locationSequence.current++;
              setSelectedPickup(place);
            } else if (searchTarget === 'stop') {
              setStops((prev) => prev.length < 3 ? [...prev, place] : prev);
            } else {
              setDropoff(place);
              setReviewing(false);
            }
            setSearchTarget('dropoff');
            Keyboard.dismiss(); setSearchOpen(false); setMapOnly(false);
          }}
          featured={featured}
          insets={insets}
        /> : null}
    </View>
  );
}

export function SearchSheet({ visible = true, onClose, onSelect, onVoice, featured, insets, target = 'dropoff', pickupLabel, onPickup, onDestination, destinationLabel = '', quickPlaces = [] }: any) {
  useColorTheme();
  const dimensions = useWindowDimensions();
  const input = useRef<any>(null);
  useEffect(() => { if (visible) input.current?.focus(); }, [visible, target]);
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { Keyboard.dismiss(); onClose(); return true; });
    return () => sub.remove();
  }, [visible, onClose]);
  const [q, setQ] = useState('');
  useEffect(() => setQ(''), [target]);
  const [results, setResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [retrySearch, setRetrySearch] = useState(0);

  useEffect(() => {
    let current = true;
    setResults([]); setSearchError('');
    if (!visible) { setLoading(false); return; }
    if (q.trim().length < 2) { setLoading(false); return; }
    setLoading(true);
    const timer = setTimeout(() => {
      placesApi.search(q.trim())
        .then((r) => { if (current) setResults(r.results || []); })
        .catch((error) => { if (current) setSearchError(apiError(error)); })
        .finally(() => { if (current) setLoading(false); });
    }, 350);
    return () => { current = false; clearTimeout(timer); };
  }, [q, retrySearch, visible]);

  const items = q.trim().length < 2
    ? [...quickPlaces, ...(featured || [])].map((p: any) => ({ ...p, saved: true }))
    : results;
  const selectableItems = items.filter((place: any) => normalizeSearchPlace(place));

  const selectPlace = (place: any) => { const normalized = normalizeSearchPlace(place); if (normalized) onSelect(normalized); };
  if (!visible) return null;
  const inputRow = <View style={{ height: 48, flex: 1, borderRadius: 16, backgroundColor: colors.cardSubtle,
    borderWidth: 1.5, borderColor: colors.text, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
    <TextInput ref={input} testID="search-input" accessibilityLabel={target === 'pickup' ? 'Hentested' : 'Destinasjon'}
      placeholder={target === 'pickup' ? 'Hvor skal du hentes?' : 'Hvor skal du?'} placeholderTextColor={colors.textMuted}
      underlineColorAndroid="transparent" style={[{ flex: 1, fontFamily: font.body, fontSize: 16, color: colors.text, minWidth: 0, paddingVertical: 0 }, Platform.OS === 'web' ? { outlineStyle: 'none' } as any : null]}
      value={q} onChangeText={setQ} returnKeyType="search" />
    {loading ? <ActivityIndicator color={colors.accent} /> : <Pressable testID="search-clear" onPress={() => setQ('')} accessibilityRole="button" accessibilityLabel="Tøm søk" hitSlop={8}><V10Icon name="x" size={18} /></Pressable>}
  </View>;
  return <KeyboardAvoidingView pointerEvents="box-none" behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    style={{ position: 'absolute', inset: 0 }}>
    <View testID="search-map-dim" pointerEvents="none" style={{ position: 'absolute', inset: 0, backgroundColor: colors.bg, opacity: .16 }} />
    <SheetFrame testID="search-sheet" style={{ top: Math.max(54, insets.top + 4), bottom: undefined, height: dimensions.height * .52, maxHeight: '52%', borderBottomLeftRadius: 24, borderBottomRightRadius: 24, paddingTop: 0 }}>
      <Pressable onPress={onClose} testID="search-close" accessibilityRole="button" accessibilityLabel="Minimer søk" style={{ minHeight: 44, justifyContent: 'center' }}><SheetHandle /></Pressable>
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: Math.max(34, insets.bottom) }}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 20, alignItems: 'center' }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent }} /></View>
            {target === 'pickup' ? inputRow : <Pressable testID="search-pickup" accessibilityRole="button" accessibilityLabel="Endre hentested" onPress={onPickup}
              style={{ height: 48, flex: 1, borderRadius: 16, backgroundColor: colors.cardSubtle, paddingHorizontal: 16, justifyContent: 'center' }}>
              <Text numberOfLines={1} style={[v10.secondary, { color: colors.text }]}>{pickupLabel || 'Velg hentested'}</Text>
            </Pressable>}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 20, alignItems: 'center' }}><View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: colors.surfaceInverse }} /></View>
            {target !== 'pickup' ? inputRow : <Pressable testID="search-destination" accessibilityRole="button" accessibilityLabel="Endre destinasjon" onPress={onDestination}
              style={{ height: 48, flex: 1, borderRadius: 16, backgroundColor: colors.cardSubtle, paddingHorizontal: 16, justifyContent: 'center' }}>
              <Text numberOfLines={1} style={v10.secondary}>{destinationLabel || 'Hvor skal du?'}</Text>
            </Pressable>}
          </View>
        </View>
        {quickPlaces.some((place: any) => normalizeSearchPlace(place)) ? <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingTop: 16, paddingBottom: 8 }}>
          {quickPlaces.filter((place: any) => normalizeSearchPlace(place)).map((place: any, i: number) =>
            <Chip key={place.id || i} testID={`search-quick-${i}`} label={place.label || place.name} onPress={() => selectPlace(place)} />)}
        </ScrollView> : null}
        <Text style={[v10.overline, { marginTop: 16, marginBottom: 4 }]}>{q.trim().length >= 2 ? 'Resultater' : 'Faste og utvalgte steder'}</Text>
        {selectableItems.map((r: any, i: number) => <V10Entrance key={`${r.name}-${r.lat}-${r.lng}-${i}`} delay={Math.min(i, 2) * 60}>
          <Pressable testID={`search-result-${i}`} accessibilityRole="button" onPress={() => selectPlace(r)} style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 }}>
            <View style={v10.icon}><V10Icon name={r.saved ? 'clock' : 'destination'} size={20} /></View>
            <View style={{ flex: 1 }}><Text style={v10.body}>{r.name}</Text>{r.address || r.label ? <Text style={v10.caption}>{r.address || r.label}</Text> : null}</View>
          </Pressable>
        </V10Entrance>)}
        {searchError ? <View style={{ paddingVertical: 16 }}><Text testID="search-network-error" accessibilityRole="alert" style={{ color: colors.danger }}>{searchError}</Text>
          <Pressable testID="search-retry" onPress={() => setRetrySearch(value => value + 1)}><Text style={{ color: colors.accent, paddingTop: 12 }}>Prøv igjen</Text></Pressable></View> : null}
        {!searchError && !selectableItems.length && q.trim().length >= 2 && !loading ? <View style={{ paddingVertical: 24 }}><Text style={v10.heading}>Fant ingen steder</Text><Text style={v10.secondary}>Prøv et annet søk.</Text></View> : null}
        <Pressable testID="search-voice" onPress={onVoice} accessibilityRole="button" style={{ flexDirection: 'row', gap: 10, alignItems: 'center', minHeight: 48, marginTop: 16 }}><V10Icon name="voice" /><Text style={v10.secondary}>Snakk med SNAR</Text></Pressable>
      </ScrollView>
    </SheetFrame>
  </KeyboardAvoidingView>;
}

export function qrPickup(value: unknown, places: any[]) {
  if (value === 'her') return { kind: 'nearby' } as const;
  if (typeof value !== 'string' || !/^[a-z0-9-]{1,48}$/.test(value)) return null;
  const matches = places.filter(p => p?.slug === value && p.qr_pickup === true);
  if (matches.length !== 1) return null;
  const place = normalizeSearchPlace(matches[0]);
  return place ? { kind: 'fixed', place } as const : null;
}

export function normalizeSearchPlace(place: any): { name: string; lat: number; lng: number; address?: string } | null {
  if (typeof place?.name !== 'string' || !place.name.trim() || place.lat == null || place.lng == null || place.lat === '' || place.lng === '') return null;
  if (![place.lat, place.lng].every(value => typeof value === 'number' || (typeof value === 'string' && value.trim().length > 0))) return null;
  const point = { lat: Number(place.lat), lng: Number(place.lng) };
  return validPosition(point) ? { name: place.name.trim(), ...point, ...(typeof place.address === 'string' && place.address ? { address: place.address } : {}) } : null;
}
