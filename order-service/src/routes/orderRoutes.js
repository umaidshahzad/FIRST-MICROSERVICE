const express = require('express');
const axios = require('axios');
const Order = require('../models/Order');
const { notificationQueue } = require('../config/queue');

const router = express.Router();

// POST /api/orders
router.post('/', async (req, res) => {
  const userId = req.headers['x-user-id'];
  const { productId, quantity } = req.body;

  if (!userId) {
    return res.status(401).json({ message: 'Unauthorized: missing user identity' });
  }
  if (!productId || !quantity || quantity < 1) {
    return res.status(400).json({ message: 'productId and valid quantity are required' });
  }

  // STEP 1: SYNCHRONOUS "PHONE CALL" -> Ask product-service to check & deduct stock
  let productData;
  try {
    const response = await axios.patch(
      `${process.env.PRODUCT_SERVICE_URL}/api/products/${productId}/deduct-stock`,
      { quantity }
    );
    productData = response.data;
  } catch (err) {
    // If product-service replied with 400/404, pass its exact message to the user
    if (err.response) {
      return res.status(err.response.status).json(err.response.data);
    }
    return res.status(503).json({
      message: 'Could not reach product-service to verify stock.',
    });
  }

  // STEP 2: Save the order in order-service's own database (order_db)
  const totalPrice = productData.price * quantity;
  const order = await Order.create({
    userId,
    productId,
    productName: productData.name,
    quantity,
    unitPrice: productData.price,
    totalPrice,
    status: 'CONFIRMED',
  });

  // STEP 3: ASYNCHRONOUS "WHATSAPP MESSAGE" -> Drop job into Redis Queue & move on!
  await notificationQueue.add('order-confirmed', {
    orderId: order._id.toString(),
    userId,
    productName: order.productName,
    quantity: order.quantity,
    totalPrice: order.totalPrice,
  });

  console.log(`[order-service] Order ${order._id} created & queued for notification`);

  // Respond immediately — we do NOT wait for notification-service!
  res.status(201).json({
    message: 'Order placed successfully!',
    order,
  });
});

// GET /api/orders (Get logged-in user's own orders)
router.get('/', async (req, res) => {
  const userId = req.headers['x-user-id'];
  const orders = await Order.find({ userId }).sort({ createdAt: -1 });
  res.json(orders);
});

module.exports = router;