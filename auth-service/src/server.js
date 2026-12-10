require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const authRoutes = require('./routes/authRoutes');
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
      `[${correlationId.slice(0, 8)}] auth-service ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms)`
    );
  });
  next();
});

// Pulse check endpoint
app.get('/health', (req, res) => {
  res.json({ service: 'auth-service', status: 'UP' });
});

app.use('/api/auth', authRoutes);

// Catches any unexpected errors safely
app.use((err, req, res, next) => {//forward error to middleware automatically
  console.error('[auth-service error]:', err.message);
  res.status(500).json({ message: 'Internal server error in auth-service' });
});

const PORT = process.env.PORT || 4001;

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    console.log('auth-service connected to auth_db');
    const server = app.listen(PORT, () => console.log(`auth-service running on port ${PORT}`));
    server.keepAliveTimeout = 65000;
    server.headersTimeout = 66000;
  })
  .catch((err) => {
    console.error('auth-service DB connection failed:', err.message);
    process.exit(1);
  });