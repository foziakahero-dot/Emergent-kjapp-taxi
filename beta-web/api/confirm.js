import { gateway } from '../lib/gateway.js';
import { equal, html, ready, sameOrigin } from '../lib/shared.js';
import { store } from '../lib/store.js';
import { deliver, verificationToken } from '../lib/mail.js';

async function confirm(req, res) {
  if (!ready()) return html(res, 503, 'Påmeldingen er midlertidig stengt', '');
  const token = req.method === 'GET' ? req.query.t : req.body?.t;
  if (typeof token !== 'string' || !/^[a-f0-9]{20}\.[\w-]{43}$/.test(token)) {
    return html(res, 400, 'Ugyldig bekreftelseslenke', '<p>Bruk lenken i e-posten fra SNAR.</p>');
  }
  const id = token.split('.')[0];
  if (!equal(token, verificationToken(id))) return html(res, 400, 'Ugyldig bekreftelseslenke', '');
  if (req.method === 'GET') {
    return html(res, 200, 'Bekreft betapåmeldingen', '<form method="post" action="/api/confirm"><input type="hidden" name="t" value="' + token + '"><button type="submit">Bekreft e-postadressen</button></form>');
  }
  if (req.method !== 'POST' || !sameOrigin(req)) return html(res, 403, 'Åpne bekreftelseslenken på nytt', '');
  try {
    const { registrations } = await store();
    const now = new Date();
    const expiry = new Date(now);
    expiry.setUTCMonth(expiry.getUTCMonth() + 6);
    let entry = await registrations.findOneAndUpdate(
      { _id: id, confirmedAt: { $exists: false }, expiresAt: { $gt: now } },
      { $set: { confirmedAt: now, expiresAt: expiry, 'mail.welcome': { nextAt: now, attempts: 0 }, 'mail.admin': { nextAt: now, attempts: 0 } } },
      { returnDocument: 'after' }
    );
    entry ??= await registrations.findOne({ _id: id, confirmedAt: { $exists: true }, expiresAt: { $gt: now } });
    if (!entry) return html(res, 410, 'Bekreftelseslenken har utløpt', '<p><a href="/">Gå tilbake til påmeldingen</a>.</p>');
    await Promise.all(['welcome', 'admin'].map((kind) => deliver(registrations, entry, kind)));
    return html(res, 200, 'Du står på ventelisten', '<p>Registreringsnummer <strong>SNAR-' + id.toUpperCase() + '</strong></p><p>Vi kontakter deg når vi kan tilby deg tilgang til Oslo-betaen.</p><p><a href="/">Tilbake til SNAR</a></p>');
  } catch {
    return html(res, 503, 'Vi kunne ikke fullføre bekreftelsen', '<p>Prøv igjen om en stund.</p>');
  }
}

export default gateway(confirm);
