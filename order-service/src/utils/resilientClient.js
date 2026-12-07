async function callWithRetry(action, retries = 2, baseDelaysMs = 500) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await action();
    } catch (err) {
      const isClientError = err.response && err.response.status < 500;
      if (isClientError || attempt === retries) {
        throw err;
      }

      const waitMs = baseDelaysMs * Math.pow(2, attempt);
      console.log(
        `[Retry] Attempt ${attempt + 1} failed (${err.code || err.message}). Retrying in ${waitMs}ms...`
      );
      await new Promise((res) => setTimeout(res, waitMs));
    }
  }
}



class CircuitBreaker {
  constructor({ name, failureThreshold = 3, cooldownMs = 15000 }) {
    this.name = name;
    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.state = 'CLOSED'; // Normal operation
    this.failureCount = 0;
    this.nextAttempt = 0;//next attempt in xyz secconds
  }

  async execute(action) {
    // If breaker is OPEN, check if the 15-second cooldown has finished
    if (this.state === 'OPEN') {
      if (Date.now() < this.nextAttempt) {
        const secondsLeft = Math.ceil((this.nextAttempt - Date.now()) / 1000);
        const err = new Error(
          `Circuit Breaker OPEN for ${this.name}. Skipping call (${secondsLeft}s cooldown left).`
        );
        err.isCircuitOpen = true;
        throw err;
      }

      // Cooldown finished -> let 1 test request through
      this.state = 'HALF_OPEN';
      console.log(`[CircuitBreaker:${this.name}] State -> HALF_OPEN (Testing recovery...)`);
    }

    try {
      const result = await action();

      // Call succeeded -> heal the circuit back to CLOSED
      if (this.state !== 'CLOSED' || this.failureCount > 0) {
        console.log(`[CircuitBreaker:${this.name}] State -> CLOSED (Service recovered!)`);
      }
      this.state = 'CLOSED';
      this.failureCount = 0;
      return result;
    } catch (err) {
      // Again, 4xx errors are NOT server crashes -> don't trip the breaker
      const isClientError = err.response && err.response.status < 500;
      if (isClientError) {
        throw err;
      }

      this.failureCount += 1;
      console.log(
        `[CircuitBreaker:${this.name}] Failure ${this.failureCount}/${this.failureThreshold}`
      );

      if (this.failureCount >= this.failureThreshold) {
        this.state = 'OPEN';
        this.nextAttempt = Date.now() + this.cooldownMs;
        console.log(
          `[CircuitBreaker:${this.name}] TRIPPED OPEN for ${this.cooldownMs / 1000}s!`
        );
      }

      throw err;
    }
  }
}

module.exports = { callWithRetry, CircuitBreaker };