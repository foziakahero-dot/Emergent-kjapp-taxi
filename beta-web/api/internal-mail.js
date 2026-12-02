import { body, equal, json, providerReady } from '../lib/shared.js';
import { send } from '../lib/mail.js';

export default async function relay(req, res) {
  if (req.method !== 'POST' || !process.env.BETA_GATEWAY_SECRET ||
      !equal(req.headers['x-snar-gateway'], process.env.BETA_GATEWAY_SECRET)) return json(res, 404, {});
  if (!providerReady() || process.env.BETA_MAIL_RELAY_URL) return json(res, 503, {});
  const msg = body(req);
  if (msg?.probe === true) return json(res, 200, { ok: true });
  if (!msg || typeof msg.to !== 'string' || msg.to.length > 254 ||
      !/^[^\s<>,@]+@[^\s<>,@]+\.[^\s<>,@]+$/.test(msg.to) ||
      !['Bekreft påmeldingen din til SNAR', 'Velkommen til ventelisten for SNAR', 'Ny bekreftet SNAR-betaregistrering'].includes(msg.subject) ||
      typeof msg.text !== 'string' || msg.text.length > 2500 ||
      !/^snar-beta-(verify|welcome|admin)-[a-f0-9]{20}$/.test(msg.id)) return json(res, 400, {});
  try {
    await send(msg.to, msg.subject, msg.text, msg.id);
    return json(res, 200, { ok: true });
  } catch {
    return json(res, 502, {});
  }
}
