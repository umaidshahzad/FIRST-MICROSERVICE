const IORedis = require('ioredis');

const redis = new IORedis(process.env.REDIS_URL, {
  maxRetriesPerRequest: 1,
  connectTimeout: 3000,
  commandTimeout: 2500,
  enableOfflineQueue: false,
});

redis.on('connect', () => {
  console.log('product-service connected to Redis (Cache)');
});

redis.on('error', (err) => {
  console.error('[product-service Redis warning]:', err.message);
});

// Safe GET: returns parsed JSON or null (never crashes the route)
async function getCache(key) {
  try {
    const data = await redis.get(key);
    return data ? JSON.parse(data) : null;
  } catch (err) {
    console.error('[Cache GET skipped]:', err.message);
    return null;
  }
}

// Safe SET: stores JSON string with a TTL in seconds (default 60s)
async function setCache(key, value, ttlSeconds = 60) {
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);//ex for expiry in sec and PX for msec 
  } catch (err) {
    console.error('[Cache SET skipped]:', err.message);
  }
}

// Safe DEL: deletes one or more outdated cache keys
async function deleteCache(...keys) {//spread opearote unpacks the array back into separate arguments 
  try {
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  } catch (err) {
    console.error('[Cache DEL skipped]:', err.message);
  }
}

module.exports = { getCache, setCache, deleteCache };