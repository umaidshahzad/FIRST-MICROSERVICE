require("dotenv").config()
const express=require("express")
const cors=require("cors")
const createAuthMiddleware = require('./middleware/authMiddleware')
const apiLimiter=require("./middleware/rateLimiter")
const {createProxyMiddleware}=require("http-proxy-middleware")
const app=express()

// 1. Apply rate limiting to all /api traffic
app.use('/api', apiLimiter);

// Pulse check for the gateway itself
app.get('/health', (req, res) => {
  res.json({ service: 'api-gateway', status: 'UP' });
});


function makeProxy(targetURL,serviceName){
    return createProxyMiddleware({
        target:targetURL,
        on: {
      error: (err, req, res) => {
        console.error(`[Gateway] ${serviceName} is unreachable:`, err.message);
        if (!res.headersSent) {
          res.status(503).json({
            message: `${serviceName} is currently unavailable. Please try again shortly.`,
          });
        }
      },
    }
    })
}

// app.use("/api/auth",makeProxy(`${process.env.AUTH_SERVICE_URL}/api/auth`,"auth-service"))//public route
// app.use("/api/products",verifyToken,makeProxy(`${process.env.PRODUCT_SERVICE_URL}/api/products`,"product-service"))//protected , we need to verify first




// 2. Public route -> Auth Service (4001)
app.use(
  '/api/auth',
  makeProxy(`${process.env.AUTH_SERVICE_URL}/api/auth`, 'auth-service')
);

// 3. Public GET, Protected Writes -> Product Service (4002)
app.use(
  '/api/products',
  createAuthMiddleware({ allowPublicGet: true }),
  makeProxy(`${process.env.PRODUCT_SERVICE_URL}/api/products`, 'product-service')
);

// 4. Fully Protected -> Order Service (4003)
app.use(
  '/api/orders',
  createAuthMiddleware({ allowPublicGet: false }),
  makeProxy(`${process.env.ORDER_SERVICE_URL}/api/orders`, 'order-service')
);

// 5. Fully Protected -> Notification Service (4004)
app.use(
  '/api/notifications',
  createAuthMiddleware({ allowPublicGet: false }),
  makeProxy(`${process.env.NOTIFICATION_SERVICE_URL}/api/notifications`, 'notification-service')
);



const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`api-gateway running on port ${PORT}`);
});


