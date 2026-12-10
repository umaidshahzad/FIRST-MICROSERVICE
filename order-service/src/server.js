require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const orderRoutes = require('./routes/orderRoutes');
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
      `[${correlationId.slice(0, 8)}] order-service ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms)`
    );
  });
  next();
});

app.get('/health', (req, res) => {
  res.json({ service: 'order-service', status: 'UP' });
});

app.use('/api/orders', orderRoutes);

app.use((err, req, res, next) => {
  console.error('[order-service error]:', err.message);
  res.status(500).json({ message: 'Internal server error in order-service' });
});

const PORT = process.env.PORT || 4003;

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    console.log('order-service connected to order_db');
    const server = app.listen(PORT, () => console.log(`order-service running on port ${PORT}`));
    server.keepAliveTimeout = 65000;
    server.headersTimeout = 66000;
  })
  .catch((err) => {
    console.error('order-service DB connection failed:', err.message);
    process.exit(1);
  });