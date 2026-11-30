require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const Notification = require('./models/Notification');
const { startNotificationWorker } = require('./worker');

const app = express();

app.use(cors());
app.use(express.json());

app.get('/health', (req, res) => {
  res.json({ service: 'notification-service', status: 'UP' });
});

// GET /api/notifications -> lets us check sent notifications in Postman
app.get('/api/notifications', async (req, res) => {
  const userId = req.headers['x-user-id'];
  const notifications = await Notification.find({ userId }).sort({ createdAt: -1 });
  res.json(notifications);
});

const PORT = process.env.PORT || 4004;

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    console.log('notification-service connected to notification_db');
    startNotificationWorker();
    app.listen(PORT, () => console.log(`notification-service running on port ${PORT}`));
  })
  .catch((err) => {
    console.error('notification-service DB connection failed:', err.message);
    process.exit(1);
  });