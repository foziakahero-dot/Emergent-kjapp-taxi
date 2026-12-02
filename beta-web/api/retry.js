import { gateway } from '../lib/gateway.js';
import { equal, json, ready } from '../lib/shared.js';
import { deliver, mailReady } from '../lib/mail.js';
import { store } from '../lib/store.js';

async function retry(req, res) {
  if (req.method !== 'GET' || !process.env.CRON_SECRET || !equal(req.headers.authorization, 'Bearer ' + process.env.CRON_SECRET)) {
    return json(res, 401, {});
  }
  if (!ready()) return json(res, 503, {});
  if (!(await mailReady())) return json(res, 202, { queued: true });
  const { registrations } = await store();
  const now = new Date();
  for (const kind of ['verify', 'welcome', 'admin']) {
    const path = 'mail.' + kind;
    const entries = await registrations.find({
      expiresAt: { $gt: now }, confirmedAt: { $exists: kind !== 'verify' },
      [path + '.sentAt']: { $exists: false }, [path + '.nextAt']: { $lte: now }, [path + '.attempts']: { $lt: 5 }
    }).sort({ createdAt: 1 }).limit(15).toArray();
    for (let i = 0; i < entries.length; i += 5) {
      await Promise.all(entries.slice(i, i + 5).map((entry) => deliver(registrations, entry, kind)));
    }
  }
  return json(res, 200, { ok: true });
}

export default gateway(retry);
