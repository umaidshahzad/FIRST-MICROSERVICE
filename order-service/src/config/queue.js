const { Queue } = require('bullmq');
const IORedis = require('ioredis');

const connection = new IORedis(process.env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

connection.on('connect', () => console.log('order-service connected to Redis'));
connection.on('error', (err) => console.error('order-service Redis error:', err.message));

const notificationQueue = new Queue('order-notifications', { connection });

module.exports = { notificationQueue };