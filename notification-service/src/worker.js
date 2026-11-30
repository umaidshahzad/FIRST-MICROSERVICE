const { Worker } = require('bullmq');
const IORedis = require('ioredis');
const Notification = require('./models/Notification');

function startNotificationWorker() {
  const connection = new IORedis(process.env.REDIS_URL, {
    maxRetriesPerRequest: null,
  });

  const worker = new Worker(
    'order-notifications',
    async (job) => {
      const { orderId, userId, productName, quantity, totalPrice } = job.data;//fetch from queue which order service sent
      console.log(`[notification-service] Picked up job #${job.id} for Order ${orderId}...`);

      // Simulate slow Email / WhatsApp API taking 2 seconds
      await new Promise((resolve) => setTimeout(resolve, 2000));

      const text = `Order #${orderId} confirmed: ${quantity}x ${productName} (Total: Rs. ${totalPrice})`;

      await Notification.create({
        orderId,
        userId,
        message: text,
        status: 'SENT',
      });

      console.log(`[notification-service] ALERT SENT -> ${text}`);
    },
    { connection }
  );

  worker.on('failed', (job, err) => {
    console.error(`[notification-service] Job #${job?.id} failed:`, err.message);
  });

  console.log('notification-service Worker listening on "order-notifications" queue');
}

module.exports = { startNotificationWorker };