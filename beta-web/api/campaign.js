import { gateway } from '../lib/gateway.js';
import { json, ready } from '../lib/shared.js';
import { store } from '../lib/store.js';

async function campaignStatus(req, res) {
  if (req.method !== 'GET') return json(res, 405, {});
  if (!ready()) return json(res, 503, {});
  try {
    const { campaign } = await store();
    const allocation = await campaign.findOne({ _id: 'founding-500' }, { projection: { count: 1 } });
    const claimed = allocation?.count;
    if (!Number.isInteger(claimed) || claimed < 0 || claimed > 500) return json(res, 503, {});
    return json(res, 200, { claimed, limit: 500 });
  } catch {
    return json(res, 503, {});
  }
}

export default gateway(campaignStatus);
