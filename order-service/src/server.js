require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const orderRoutes = require('./routes/orderRoutes');

const app = express();

app.use(cors());
app.use(express.json());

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
    app.listen(PORT, () => console.log(`order-service running on port ${PORT}`));
  })
  .catch((err) => {
    console.error('order-service DB connection failed:', err.message);
    process.exit(1);
  });