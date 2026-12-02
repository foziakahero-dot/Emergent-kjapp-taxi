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
    await Promise.all([
      registrations.createIndexes([
        { key: { email: 1 }, unique: true },
        { key: { phone: 1 }, unique: true },
        { key: { expiresAt: 1 }, expireAfterSeconds: 0 }
      ]),
      limits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    ]);
    return { registrations, limits };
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
