const { rateLimit } = require('express-rate-limit');

const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute window
  limit: 60,           // Max 10 requests per IP per minute
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    message: 'Too many requests from this IP. Please try again after 1 minute.',
  },
});

module.exports = apiLimiter;