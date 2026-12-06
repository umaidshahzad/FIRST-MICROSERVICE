const express = require('express');
const axios = require('axios');
const Order = require('../models/Order');
const { notificationQueue } = require('../config/queue');
const { callWithRetry, CircuitBreaker } = require('../utils/resilientClient');

const router = express.Router();

// One shared Circuit Breaker protecting calls to product-service
const productBreaker = new CircuitBreaker({
  name: 'product-service',
  failureThreshold: 3,
  cooldownMs: 15000, // 15 seconds so you can test recovery easily
});

// POST /api/orders
router.post('/', async (req, res) => {
  const userId = req.headers['x-user-id'];
  const idempotencyKey = req.headers['idempotency-key'];
  const { productId, quantity } = req.body;

  if (!userId) {
    return res.status(401).json({ message: 'Unauthorized: missing user identity' });
  }
  if (!productId || !quantity || quantity < 1) {
    return res.status(400).json({ message: 'productId and valid quantity are required' });
  }

  // STEP 0: IDEMPOTENCY CHECK (Prevent duplicate orders on double-click/retry)
  if (idempotencyKey) {
    const existingOrder = await Order.findOne({ idempotencyKey, userId });
    if (existingOrder) {
      console.log(`[Idempotency] Replaying existing order for key: ${idempotencyKey}`);
      res.set('X-Idempotent-Replay', 'true');
      return res.status(200).json({
        message: 'Duplicate request ignored — returning existing order',
        replayed: true,
        order: existingOrder,
      });
    }
  }

  // Optional header used only for our Timeout break test in Postman
  const internalHeaders = {};
  if (req.headers['x-test-delay']) {
    internalHeaders['x-test-delay'] = req.headers['x-test-delay'];
  }

  // STEP 1: CIRCUIT BREAKER + RETRY + 3-SECOND TIMEOUT
  let productData;
  try {
    productData = await productBreaker.execute(() =>
      callWithRetry(async () => {
        const response = await axios.patch(
          `${process.env.PRODUCT_SERVICE_URL}/api/products/${productId}/deduct-stock`,
          { quantity },
          {
            timeout: 3000, // Hang up if product-service takes > 3 seconds
            headers: internalHeaders,
          }
        );
        return response.data;
      })
    );
  } catch (err) {
    if (err.isCircuitOpen) {
      return res.status(503).json({ message: err.message });
    }
    if (err.response) {
      return res.status(err.response.status).json(err.response.data);
    }
    if (err.code === 'ECONNABORTED') {
      return res.status(504).json({
        message: 'product-service timed out after retries (took over 3 seconds).',
      });
    }
    return res.status(503).json({
      message: 'Could not reach product-service after retries.',
    });
  }

  // STEP 2: Save order in order_db (attach idempotencyKey only if provided)
  const orderPayload = {
    userId,
    productId,
    productName: productData.name,
    quantity,
    unitPrice: productData.price,
    totalPrice: productData.price * quantity,
    status: 'CONFIRMED',
  };
  if (idempotencyKey) {
    orderPayload.idempotencyKey = idempotencyKey;
  }

  const order = await Order.create(orderPayload);

  // STEP 3: Queue notification with 3 automatic retry attempts (1s, 2s backoff)
  await notificationQueue.add(
    'order-confirmed',
    {
      orderId: order._id.toString(),
      userId,
      productName: order.productName,
      quantity: order.quantity,
      totalPrice: order.totalPrice,
    },
    {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    }
  );

  console.log(`[order-service] Order ${order._id} created & queued`);

  res.status(201).json({
    message: 'Order placed successfully!',
    order,
  });
});

// GET /api/orders
router.get('/', async (req, res) => {
  const userId = req.headers['x-user-id'];
  const orders = await Order.find({ userId }).sort({ createdAt: -1 });
  res.json(orders);
});

module.exports = router;