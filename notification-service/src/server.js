require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const Notification = require('./models/Notification');
const { startNotificationWorker, dlqQueue } = require('./worker');
const { randomUUID } = require('crypto');

const app = express();

app.use(cors());
app.use(express.json());

app.use((req, res, next) => {
  const correlationId = req.headers['x-correlation-id'] || randomUUID();
  req.correlationId = correlationId;
  res.setHeader('X-Correlation-Id', correlationId);

  const start = Date.now();
  res.on('finish', () => {
    console.log(
      `[${correlationId.slice(0, 8)}] notification-service ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms)`
    );
  });
  next();
});

app.get('/health', (req, res) => {
  res.json({ service: 'notification-service', status: 'UP' });
});

// GET /api/notifications -> lets us check sent notifications in Postman
app.get('/api/notifications', async (req, res) => {
  const userId = req.headers['x-user-id'];
  const notifications = await Notification.find({ userId }).sort({ createdAt: -1 });
  res.json(notifications);
});
// GET /api/notifications/dlq -> Inspect dead-lettered jobs in Postman
app.get('/api/notifications/dlq', async (req, res) => {
  const deadJobs = await dlqQueue.getJobs(['waiting', 'delayed', 'failed']);
  res.json({
    count: deadJobs.length,
    jobs: deadJobs.map((job) => ({
      dlqJobId: job.id,
      ...job.data,
    })),
  });
});

const PORT = process.env.PORT || 4004;

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    console.log('notification-service connected to notification_db');
    startNotificationWorker();
    const server = app.listen(PORT, () => console.log(`notification-service running on port ${PORT}`));
    server.keepAliveTimeout = 65000;
    server.headersTimeout = 66000;
  })
  .catch((err) => {
    console.error('notification-service DB connection failed:', err.message);
    process.exit(1);
  });