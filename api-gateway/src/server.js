require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createProxyMiddleware } = require('http-proxy-middleware');
const apiLimiter = require('./middleware/rateLimiter');
const createAuthMiddleware = require('./middleware/authMiddleware');
const correlationMiddleware = require('./middleware/correlationId');

const app = express();
app.set('trust proxy', 1); // Trust 1 reverse-proxy hop in cloud hosting (Render, Nginx, etc.)

// Expose custom headers so our React frontend (Axios) can read them
app.use(
  cors({
    exposedHeaders: ['X-Correlation-Id', 'X-Cache', 'X-Idempotent-Replay'],
  })
);

// 1. Stamp every request with a Correlation ID at the front door
app.use(correlationMiddleware);

// Pulse check for the gateway itself
app.get('/health', (req, res) => {
  res.json({ service: 'api-gateway', status: 'UP' });
});

// Aggregated health check: pings all 4 microservices in parallel
app.get('/health/all', async (req, res) => {
  const targets = [
    { name: 'auth-service', url: `${process.env.AUTH_SERVICE_URL}/health` },
    { name: 'product-service', url: `${process.env.PRODUCT_SERVICE_URL}/health` },
    { name: 'order-service', url: `${process.env.ORDER_SERVICE_URL}/health` },
    { name: 'notification-service', url: `${process.env.NOTIFICATION_SERVICE_URL}/health` },
  ];

  const results = await Promise.all(
    targets.map(async (service) => {
      const start = Date.now();
      try {
        const response = await fetch(service.url, {
          signal: AbortSignal.timeout(2000),
          headers: { 'x-correlation-id': req.correlationId },
        });
        return {
          service: service.name,
          status: response.ok ? 'UP' : 'DOWN',
          latencyMs: Date.now() - start,
        };
      } catch (err) {
        return {
          service: service.name,
          status: 'DOWN',
          latencyMs: Date.now() - start,
        };
      }
    })
  );

  const allUp = results.every((item) => item.status === 'UP');
  res.status(allUp ? 200 : 503).json({
    gateway: 'UP',
    overall: allUp ? 'HEALTHY' : 'DEGRADED',
    correlationId: req.correlationId,
    services: results,
  });
});

// 2. Apply rate limiting to all /api traffic
app.use('/api', apiLimiter);

function makeProxy(targetUrl, serviceName) {
  return createProxyMiddleware({
    target: targetUrl,
    changeOrigin: true,
    agent:false,
    on: {
      proxyReq: (proxyReq, req) => {
        if (req.correlationId) {
          proxyReq.setHeader('x-correlation-id', req.correlationId);
        }
      },
      error: (err, req, res) => {
        console.error(
          `[${req.correlationId?.slice(0, 8)}] [Gateway] ${serviceName} unreachable:`,
          err.message
        );
        if (!res.headersSent) {
          res.status(503).json({
            message: `${serviceName} is currently unavailable. Please try again shortly.`,
            correlationId: req.correlationId,
          });
        }
      },
    },
  });
}

// 3. Public route -> Auth Service (4001)
app.use(
  '/api/auth',
  makeProxy(`${process.env.AUTH_SERVICE_URL}/api/auth`, 'auth-service')
);

// 4. Public GET, Protected Writes -> Product Service (4002)
app.use(
  '/api/products',
  createAuthMiddleware({ allowPublicGet: true }),
  makeProxy(`${process.env.PRODUCT_SERVICE_URL}/api/products`, 'product-service')
);

// 5. Fully Protected -> Order Service (4003)
app.use(
  '/api/orders',
  createAuthMiddleware({ allowPublicGet: false }),
  makeProxy(`${process.env.ORDER_SERVICE_URL}/api/orders`, 'order-service')
);

// 6. Fully Protected -> Notification Service (4004)
app.use(
  '/api/notifications',
  createAuthMiddleware({ allowPublicGet: false }),
  makeProxy(`${process.env.NOTIFICATION_SERVICE_URL}/api/notifications`, 'notification-service')
);

app.use((err, req, res, next) => {
  if (res.headersSent) return;
  console.error('[api-gateway error]:', err.message);
  res.status(500).json({ message: 'Internal server error in api-gateway' });
});

const PORT = process.env.PORT || 4000;
const server = app.listen(PORT, () => {
  console.log(`api-gateway running on port ${PORT}`);
});
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;