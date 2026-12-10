const { Worker, Queue } = require('bullmq');
const IORedis = require('ioredis');
const Notification = require('./models/Notification');

// Separate Redis connection for the Dead Letter Queue (DLQ)
const dlqConnection = new IORedis(process.env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

const dlqQueue = new Queue('order-notifications-dlq', {
  connection: dlqConnection,
});

function startNotificationWorker() {
  const workerConnection = new IORedis(process.env.REDIS_URL, {
    maxRetriesPerRequest: null,
  });

  const worker = new Worker(
    'order-notifications',
    async (job) => {
const { correlationId = 'no-cid', orderId, userId, productName, quantity, totalPrice } = job.data;
const shortCid = correlationId.slice(0, 8);
const attemptNum = job.attemptsMade + 1;

console.log(
  `[${shortCid}] [notification-service] Job #${job.id} for Order ${orderId} (Attempt ${attemptNum}/${job.opts.attempts || 1})`
);

      // Test trigger: simulate an Email/WhatsApp API crash for products named "FAIL..."
      if (productName && productName.toUpperCase().includes('FAIL')) {
        throw new Error('Simulated Email/WhatsApp API outage (503)');
      }

      await new Promise((resolve) => setTimeout(resolve, 1000));

      const text = `Order #${orderId} confirmed: ${quantity}x ${productName} (Total: Rs. ${totalPrice})`;

      await Notification.create({
        orderId,
        userId,
        message: text,
        status: 'SENT',
      });

      console.log(`[${shortCid}] [notification-service] ALERT SENT -> ${text}`);
    },
    { connection: workerConnection }
  );

  worker.on('failed', async (job, err) => {
    if (!job) return;

    const maxAttempts = job.opts.attempts || 1;
    console.error(
      `[notification-service] Job #${job.id} failed (${job.attemptsMade}/${maxAttempts}): ${err.message}`
    );

    // All retries exhausted -> move permanently failed job to the Dead Letter Queue!
    if (job.attemptsMade >= maxAttempts) {
      await dlqQueue.add('dead-notification', {
        originalJobId: job.id,
        payload: job.data,
        failedReason: err.message,
        failedAt: new Date().toISOString(),
      });
      console.log(`[DLQ] Job #${job.id} moved to "order-notifications-dlq" for manual review!`);
    }
  });

  console.log('notification-service Worker & DLQ ready');
}

module.exports = { startNotificationWorker, dlqQueue };