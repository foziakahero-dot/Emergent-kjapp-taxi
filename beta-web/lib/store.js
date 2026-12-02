import { MongoClient } from 'mongodb';

let connection;
export async function store() {
  if (!connection) {
    connection = initialize().catch((error) => {
      connection = undefined;
      throw error;
    });
  }
  return connection;
}

async function initialize() {
  const client = new MongoClient(process.env.BETA_MONGODB_URI, {
    tls: process.env.NODE_ENV !== "test", maxPoolSize: 5, minPoolSize: 0, serverSelectionTimeoutMS: 5000
  });
  try {
    const db = client.db('snar_beta');
    const registrations = db.collection('registrations');
    const limits = db.collection('limits');
    const campaign = db.collection('campaign');
    await Promise.all([
      registrations.createIndexes([
        { key: { email: 1 }, unique: true },
        { key: { phone: 1 }, unique: true },
        { key: { expiresAt: 1 }, expireAfterSeconds: 0 }
      ]),
      limits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      campaign.updateOne({ _id: 'founding-500' }, { $setOnInsert: { count: 0 } }, { upsert: true })
    ]);
    return { client, registrations, limits, campaign };
  } catch (error) {
    await client.close();
    throw error;
  }
}

export async function limited(limits, key, max, windowMs) {
  const now = Date.now();
  const start = Math.floor(now / windowMs) * windowMs;
  const record = await limits.findOneAndUpdate(
    { _id: key + ':' + start },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(start + windowMs) } },
    { upsert: true, returnDocument: 'after' }
  );
  return record.count > max;
}

export async function confirmRegistration(database, id) {
  const { client, registrations, campaign } = database;
  const now = new Date();
  const expiry = new Date(now);
  expiry.setUTCDate(expiry.getUTCDate() + 180);
  return client.withSession((session) => session.withTransaction(async () => {
    const existing = await registrations.findOne({ _id: id, expiresAt: { $gt: now } }, { session });
    if (!existing || existing.confirmedAt) return existing;
    const allocation = await campaign.findOneAndUpdate({ _id: 'founding-500', count: { $lt: 500 } },
      { $inc: { count: 1 } }, { session, returnDocument: 'after' });
    const set = {
      confirmedAt: now, expiresAt: expiry, foundingPosition: allocation?.count ?? null,
      'mail.welcome': { nextAt: now, attempts: 0 }, 'mail.admin': { nextAt: now, attempts: 0 }
    };
    if (existing.marketing) set.marketingConsentedAt = now;
    return registrations.findOneAndUpdate({ _id: id }, { $set: set },
      { session, returnDocument: 'after' });
  }));
}
