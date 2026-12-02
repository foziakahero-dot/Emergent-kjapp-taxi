import { createHmac, timingSafeEqual } from 'node:crypto';

export const contact = process.env.BETA_CONTACT_EMAIL || 'post@snarapp.no';
export const origin = () => process.env.BETA_PUBLIC_ORIGIN;
export const providerReady = () => Boolean(process.env.BETA_MAIL_FROM && (process.env.BETA_RESEND_API_KEY ||
  (process.env.BETA_SMTP_HOST && process.env.BETA_SMTP_USER && process.env.BETA_SMTP_PASSWORD)));
export const ready = () => Boolean(origin() && process.env.BETA_MONGODB_URI && process.env.BETA_SECRET &&
  (providerReady() || (process.env.BETA_MAIL_RELAY_URL && process.env.BETA_GATEWAY_SECRET)));

export function sign(value) {
  return createHmac('sha256', process.env.BETA_SECRET).update(value).digest('base64url');
}

export function equal(left, right) {
  const a = Buffer.from(left || '');
  const b = Buffer.from(right || '');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function formTokenValid(token) {
  if (typeof token !== 'string' || token.length > 80) return false;
  const [time, signature, extra] = token.split('.');
  const age = Date.now() - Number(time);
  return !extra && /^\d{13}$/.test(time) && age >= 650 && age < 1800000 && equal(signature, sign('form:' + time));
}

export function sameOrigin(req) {
  return req.headers.origin === origin();
}

export function keyFor(req, scope) {
  const ip = (req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0];
  const day = new Date().toISOString().slice(0, 10);
  return sign([scope, day, ip].join(':'));
}

export function body(req) {
  if (!String(req.headers['content-type']).startsWith('application/json')) return null;
  try {
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    if (!raw || Buffer.byteLength(raw) > 4096) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function json(res, status, value) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(value);
}

export function html(res, status, title, markup) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(status).send(
    '<!doctype html><html lang="nb"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + title + ' | SNAR</title><link rel="stylesheet" href="/style.css"></head><body>' +
    '<header class="bar frame"><a href="/" class="brand"><img src="/assets/logo.svg" width="40" height="40" alt="">SNAR</a></header>' +
    '<main class="document frame"><h1>' + title + '</h1>' + markup + '</main></body></html>'
  );
}

export function normalize(data) {
  if (!data || typeof data !== 'object') return;
  const name = typeof data.name === 'string' ? data.name.trim().normalize('NFC') : '';
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  const rawPhone = typeof data.phone === 'string' ? data.phone.replace(/[ .()-]/g, '') : '';
  const phone = rawPhone.replace(/^(?:\+47|0047)(?=[49]\d{7}$)/, '');
  if (!/^[\p{L}\p{M}][\p{L}\p{M} ’'-]{0,59}$/u.test(name) || !/^[49]\d{7}$/.test(phone) ||
      email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email) ||
      !['Oslo', 'Akershus', 'Annet område'].includes(data.area)) return;
  const utm = {};
  for (const field of ['source', 'medium', 'campaign', 'content', 'term']) {
    const value = data.utm?.[field];
    if (typeof value === 'string' && /^[a-z0-9][a-z0-9 ._/-]{0,79}$/i.test(value)) utm[field] = value;
  }
  return { name, email, phone: '+47' + phone, area: data.area, utm, marketing: data.marketing === true };
}
