const express = require('express');
const axios = require('axios');
const Order = require('../models/Order');
const { notificationQueue } = require('../config/queue');
const { callWithRetry, CircuitBreaker } = require('../utils/resilientClient');
const { processPayment } = require('../utils/paymentSimulator');

const router = express.Router();

const productBreaker = new CircuitBreaker({
  name: 'product-service',
  failureThreshold: 3,
  cooldownMs: 15000,
});

// POST /api/orders (Orchestrated Saga: PENDING -> Deduct Stock -> Pay -> Confirm OR Rollback)
router.post('/', async (req, res) => {
  const userId = req.headers['x-user-id'];
  const idempotencyKey = req.headers['idempotency-key'];
  const { productId, quantity, simulatePaymentFail = false } = req.body;
  const qty = Number(quantity);

  if (!userId) {
    return res.status(401).json({ message: 'Unauthorized: missing user identity' });
  }
  if (!productId || !Number.isInteger(qty) || qty < 1) {
    return res.status(400).json({ message: 'productId and valid quantity are required' });
  }

  // STEP 0: Idempotency Check (Phase 5)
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

  // STEP 1: Create PENDING order in order_db (gives us an orderId to track the Saga)
  const orderPayload = {
    userId,
    productId,
    quantity: qty,
    status: 'PENDING',
    sagaSteps: ['1_ORDER_PENDING'],
  };
  if (idempotencyKey) {
    orderPayload.idempotencyKey = idempotencyKey;
  }
  const order = await Order.create(orderPayload);

  const internalHeaders = {
  'x-correlation-id': req.correlationId,
};
  if (req.headers['x-test-delay']) {
    internalHeaders['x-test-delay'] = req.headers['x-test-delay'];
  }

  // STEP 2: Deduct Stock in product-service (with Circuit Breaker + Retry + Timeout)
  const requestTimeout = req.headers['x-test-delay'] ? 3000 : 8000;
  let productData;
  try {
    productData = await productBreaker.execute(() =>
      callWithRetry(async () => {
        const response = await axios.patch(
          `${process.env.PRODUCT_SERVICE_URL}/api/products/${productId}/deduct-stock`,
          { quantity: qty, orderId: order._id.toString() },
          { timeout: requestTimeout, headers: internalHeaders }
        );
        return response.data;
      })
    );
  } catch (err) {
    // If timeout/network error happened, attempt safe compensation in case deduction succeeded on server
    if (!err.response && !err.isCircuitOpen) {
      try {
        await axios.patch(
          `${process.env.PRODUCT_SERVICE_URL}/api/products/${productId}/restore-stock`,
          { quantity: qty, orderId: order._id.toString(), onlyIfDeducted: true },
          { timeout: 5000, headers: internalHeaders }
        );
      } catch (_) {
        // Best-effort safety net
      }
    }
    const reason = err.response?.data?.message || err.message;
    order.status = 'CANCELLED';
    order.failureReason = `Stock deduction failed: ${reason}`;
    order.sagaSteps.push('2_STOCK_FAILED', 'ORDER_CANCELLED');
    await order.save();

    if (err.isCircuitOpen) return res.status(503).json({ message: err.message, order });
    if (err.response) return res.status(err.response.status).json({ ...err.response.data, order });
    if (err.code === 'ECONNABORTED') {
      return res.status(504).json({ message: 'product-service timed out.', order });
    }
    return res.status(503).json({ message: 'Could not reach product-service.', order });
  }

  // Save real product details & mark stock as deducted
  order.productName = productData.name;
  order.unitPrice = productData.price;
  order.totalPrice = productData.price * qty;
  order.sagaSteps.push('2_STOCK_DEDUCTED');
  await order.save();

  // STEP 3: Process Payment
  try {
    await processPayment({
      orderId: order._id.toString(),
      totalPrice: order.totalPrice,
      simulatePaymentFail,
    });
    order.sagaSteps.push('3_PAYMENT_SUCCEEDED');
  } catch (paymentErr) {
    // =================================================================
    // SAGA ROLLBACK! Payment failed AFTER stock was already deducted.
    // Run compensating transactions in reverse order!
    // =================================================================
    console.log(`[Saga Rollback] Payment failed for Order ${order._id}: ${paymentErr.message}`);
    order.sagaSteps.push('3_PAYMENT_FAILED');

    // COMPENSATE STEP 2: Restore stock in product-service (with retries!)
    let stockRestored = false;
    let restoredStock = null;
    try {
      const restoreRes = await callWithRetry(async () => {
        const res = await axios.patch(
          `${process.env.PRODUCT_SERVICE_URL}/api/products/${productId}/restore-stock`,
          { quantity: qty, orderId: order._id.toString() },
          { timeout: 8000, headers: internalHeaders }
        );
        return res.data;
      });
      stockRestored = true;
      restoredStock = restoreRes.stock;
      order.sagaSteps.push('COMPENSATE_STOCK_RESTORED');
    } catch (compErr) {
      // Worst-case safety net: flag for manual review if even rollback retries fail
      console.error(
        `[CRITICAL] Stock rollback failed for Order ${order._id}:`,
        compErr.message
      );
      order.sagaSteps.push('COMPENSATE_STOCK_FAILED_NEEDS_REVIEW');
    }

    // COMPENSATE STEP 1: Cancel the order in order_db
    order.status = 'CANCELLED';
    order.failureReason = paymentErr.message;
    order.sagaSteps.push('COMPENSATE_ORDER_CANCELLED');
    await order.save();

    return res.status(402).json({
      message: stockRestored
        ? `Payment failed — stock restored to ${restoredStock} and order cancelled.`
        : 'Payment failed — order cancelled, but stock rollback failed (flagged for review).',
      stockRestored,
      restoredStock,
      order,
    });
  }

  // STEP 4: Confirm Order & Queue Notification (irreversible action ALWAYS runs last!)
  order.status = 'CONFIRMED';
  order.sagaSteps.push('4_ORDER_CONFIRMED');
  await order.save();

  try {
    await notificationQueue.add(
      'order-confirmed',
      {
        correlationId: req.correlationId,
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
    console.log(`[Saga Complete] Order ${order._id} CONFIRMED & queued for notification`);
  } catch (queueErr) {
    console.error(`[order-service] Order ${order._id} CONFIRMED, but notification queue skipped:`, queueErr.message);
  }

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