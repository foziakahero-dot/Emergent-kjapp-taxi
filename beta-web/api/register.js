import { gateway } from '../lib/gateway.js';
import { randomBytes } from 'node:crypto';
import { body, formTokenValid, json, keyFor, normalize, ready, sameOrigin, sign } from '../lib/shared.js';
import { limited, store } from '../lib/store.js';
import { deliver, mailReady } from '../lib/mail.js';

async function register(req, res) {
  if (!ready()) return json(res, 503, { error: 'Påmeldingen er midlertidig stengt.' });
  if (req.method === 'GET') {
    const time = Date.now();
    return json(res, 200, { token: time + '.' + sign('form:' + time) });
  }
  if (req.method !== 'POST') return json(res, 405, {});
  if (!sameOrigin(req)) return json(res, 403, { error: 'Last inn skjemaet på nytt.' });
  const data = body(req);
  const fields = normalize(data);
  if (!fields || !formTokenValid(data.token) || data.website !== '') {
    return json(res, 400, { error: 'Kontroller opplysningene og prøv igjen.' });
  }
  try {
    const { registrations, limits } = await store();
    if (await limited(limits, keyFor(req, 'register'), 8, 60 * 60000)) {
      return json(res, 429, { error: 'For mange forsøk. Prøv igjen om en stund.' });
    }
    const now = new Date();
    const entry = {
      _id: randomBytes(10).toString('hex'),
      ...fields,
      privacyVersion: '2026-12-03',
      createdAt: now,
      expiresAt: new Date(now.getTime() + 14 * 24 * 60 * 60000),
      mail: { verify: { nextAt: now, attempts: 0 } }
    };
    const identity = { $or: [{ email: fields.email }, { phone: fields.phone }] };
    if (await registrations.findOne(identity, { projection: { _id: 1 } })) return json(res, 202, { ok: true });
    try {
      await registrations.insertOne(entry);
    } catch (error) {
      if (error.code === 11000) return json(res, 202, { ok: true });
      throw error;
    }
    if (await mailReady()) {
      try {
        await deliver(registrations, entry, 'verify');
      } catch {
        console.warn('Beta verification delivery could not be recorded');
      }
    }
    return json(res, 202, { ok: true });
  } catch {
    return json(res, 503, { error: 'Påmeldingen kunne ikke fullføres akkurat nå. Prøv igjen senere.' });
  }
}

export default gateway(register);
