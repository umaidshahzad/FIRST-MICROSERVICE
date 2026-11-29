require("dotenv").config()
const express=require("express")
const cors=require("cors")
const verifyToken=require("./middleware/authMiddleware")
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

app.use("/api/auth",makeProxy(`${process.env.AUTH_SERVICE_URL}/api/auth`,"auth-service"))//public route
app.use("/api/products",verifyToken,makeProxy(`${process.env.PRODUCT_SERVICE_URL}/api/products`,"product-service"))//protected , we need to verify first
const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`api-gateway running on port ${PORT}`);
});

