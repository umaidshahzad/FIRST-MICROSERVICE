const { randomUUID } = require('crypto');

function correlationMiddleware(req, res, next) {
  // Reuse incoming tracking ID if provided, otherwise generate a fresh UUID
  const correlationId = req.headers['x-correlation-id'] || randomUUID();

  req.correlationId = correlationId;
  req.headers['x-correlation-id'] = correlationId;
  res.setHeader('X-Correlation-Id', correlationId);

  const start = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - start;
    console.log(
      `[${correlationId.slice(0, 8)}] [api-gateway] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${ms}ms)`
    );
  });

  next();
}

module.exports = correlationMiddleware;