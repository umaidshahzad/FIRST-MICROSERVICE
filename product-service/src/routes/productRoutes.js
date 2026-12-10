const express = require('express');
const Product = require('../models/Product');
const { getCache, setCache, deleteCache } = require('../config/redis');

const router = express.Router();

const ALL_PRODUCTS_KEY = 'products:all';
const productKey = (id) => `products:${id}`;

// POST /api/products (Write -> Invalidate list cache)
router.post('/', async (req, res) => {
  const { name, price, stock, category } = req.body;
  const createdBy = req.headers['x-user-id'] || 'system';

  if (!name || price === undefined) {
    return res.status(400).json({ message: 'Name and price are required' });
  }

  const product = await Product.create({ name, price, stock, category, createdBy });

  // Clear old catalog list so the new product appears immediately
  await deleteCache(ALL_PRODUCTS_KEY);
  console.log('[Cache INVALIDATED] Cleared products:all after creating product');

  res.status(201).json(product);
});

// GET /api/products (Read -> Cache-Aside; pass ?fresh=true to bypass stale cache)
router.get('/', async (req, res) => {
  const start = Date.now();
  const bypassCache = req.query.fresh === 'true';

  // 1. Check Redis first (unless fresh read requested)
  if (!bypassCache) {
    const cachedProducts = await getCache(ALL_PRODUCTS_KEY);
    if (cachedProducts) {
      console.log(`[Cache HIT]  GET /api/products (${Date.now() - start} ms)`);
      res.set('X-Cache', 'HIT');
      return res.json(cachedProducts);
    }
  }

  // 2. Cache MISS -> Fetch from MongoDB Atlas
  const products = await Product.find().sort({ createdAt: -1 });

  // 3. Save in Redis for 60 seconds
  await setCache(ALL_PRODUCTS_KEY, products, 60);
  console.log(`[Cache MISS] GET /api/products (${Date.now() - start} ms) -> Saved to Redis`);

  res.set('X-Cache', 'MISS');
  res.json(products);
});

// GET /api/products/:id (Read single product -> Cache-Aside)
router.get('/:id', async (req, res) => {
  const start = Date.now();
  const key = productKey(req.params.id);

  // 1. Check Redis first
  const cachedProduct = await getCache(key);
  if (cachedProduct) {
    console.log(`[Cache HIT]  GET /api/products/${req.params.id} (${Date.now() - start} ms)`);
    res.set('X-Cache', 'HIT');
    return res.json(cachedProduct);
  }

  // 2. Cache MISS -> Fetch from MongoDB Atlas
  const product = await Product.findById(req.params.id);
  if (!product) {
    return res.status(404).json({ message: 'Product not found' });
  }

  // 3. Save in Redis for 60 seconds
  await setCache(key, product, 60);
  console.log(`[Cache MISS] GET /api/products/${req.params.id} (${Date.now() - start} ms)`);

  res.set('X-Cache', 'MISS');
  res.json(product);
});

// PATCH /api/products/:id/deduct-stock (Write -> Idempotent by orderId + Invalidate cache)
router.patch('/:id/deduct-stock', async (req, res) => {
  let clientDisconnected = false;
  res.on('close', () => {
    if (!res.writableFinished) {
      clientDisconnected = true;
    }
  });

  const testDelay = Number(req.headers['x-test-delay']);
  if (testDelay > 0) {
    console.log(`[product-service] Simulating slow response (${testDelay}ms)...`);
    await new Promise((resolve) => setTimeout(resolve, testDelay));
  }

  if (clientDisconnected) {
    console.log('[product-service] Client disconnected before stock deduction — aborting');
    return;
  }

  const { quantity, orderId } = req.body;
  const qty = Number(quantity);

  if (!Number.isInteger(qty) || qty < 1) {
    return res.status(400).json({ message: 'Quantity must be at least 1' });
  }

  const filter = orderId
    ? { _id: req.params.id, stock: { $gte: qty }, deductedOrderIds: { $ne: orderId } }
    : { _id: req.params.id, stock: { $gte: qty } };

  const update = orderId
    ? { $inc: { stock: -qty }, $addToSet: { deductedOrderIds: orderId } }
    : { $inc: { stock: -qty } };

  const product = await Product.findOneAndUpdate(filter, update, { returnDocument: 'after' });

  if (!product) {
    const exists = await Product.findById(req.params.id);
    if (!exists) {
      return res.status(404).json({ message: 'Product not found' });
    }
    if (orderId && exists.deductedOrderIds?.includes(orderId)) {
      console.log(`[product-service] Stock already deducted for Order ${orderId} (Idempotent skip)`);
      return res.json({
        productId: exists._id,
        name: exists.name,
        price: exists.price,
        remainingStock: exists.stock,
        alreadyDeducted: true,
      });
    }
    return res.status(400).json({
      message: `Not enough stock. Only ${exists.stock} left.`,
    });
  }

  // CRITICAL: Clear both the full list AND this specific product's cache
  await deleteCache(ALL_PRODUCTS_KEY, productKey(req.params.id));
  console.log(`[Cache INVALIDATED] Cleared products:all & products:${req.params.id} after stock deduction`);

  res.json({
    productId: product._id,
    name: product.name,
    price: product.price,
    remainingStock: product.stock,
  });
});

// PATCH /api/products/:id/restore-stock (Saga Compensating Transaction - Idempotent)
router.patch('/:id/restore-stock', async (req, res) => {
  const { quantity, orderId, onlyIfDeducted = false } = req.body;
  const qty = Number(quantity);

  if (!Number.isInteger(qty) || qty < 1 || !orderId) {
    return res.status(400).json({ message: 'valid numeric quantity and orderId are required' });
  }

  // Atomic & idempotent: ONLY add stock back if this orderId hasn't been restored yet
  const filter = onlyIfDeducted
    ? { _id: req.params.id, deductedOrderIds: orderId, restoredOrderIds: { $ne: orderId } }
    : { _id: req.params.id, restoredOrderIds: { $ne: orderId } };

  const product = await Product.findOneAndUpdate(
    filter,
    {
      $inc: { stock: qty },
      $addToSet: { restoredOrderIds: orderId },
    },
    { returnDocument: 'after' }
  );

  if (!product) {
    const exists = await Product.findById(req.params.id);
    if (!exists) {
      return res.status(404).json({ message: 'Product not found' });
    }
    if (onlyIfDeducted && !exists.deductedOrderIds?.includes(orderId)) {
      return res.json({
        productId: exists._id,
        stock: exists.stock,
        restored: false,
        reason: 'Order never deducted stock',
      });
    }
    // Already restored earlier -> return 200 OK without adding stock twice!
    console.log(`[Saga Compensation] Stock already restored for Order ${orderId} (Idempotent skip)`);
    return res.json({
      productId: exists._id,
      stock: exists.stock,
      alreadyRestored: true,
    });
  }

  // Clear stale Redis cache so shoppers immediately see the restored stock
  await deleteCache(ALL_PRODUCTS_KEY, productKey(req.params.id));
  console.log(
    `[Saga Compensation] Restored +${qty} stock for "${product.name}" (Order ${orderId}). Stock is now ${product.stock}`
  );

  res.json({
    productId: product._id,
    name: product.name,
    stock: product.stock,
    alreadyRestored: false,
  });
});

module.exports = router;