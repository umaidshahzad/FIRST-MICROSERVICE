# Postman Route-by-Route Testing Guide

Complete step-by-step playbook to test every service, route, header, Redis cache behavior, Saga rollback, idempotency check, timeout/retry, circuit breaker, and Dead Letter Queue (DLQ) in **MERN Microservices Shop**.

---

## Before You Start (Clean Startup Checklist)

1. Close any old terminals and clear lingering Node processes (Windows PowerShell):
   ```powershell
   taskkill /F /IM node.exe
   ```
2. Start all 5 backend services in separate terminals (wait until each logs `running on port 400X`):
   ```powershell
   cd auth-service; npm run dev         # Port 4001
   cd product-service; npm run dev      # Port 4002
   cd order-service; npm run dev        # Port 4003
   cd notification-service; npm run dev # Port 4004
   cd api-gateway; npm run dev          # Port 4000
   ```
3. All normal client requests go through **API Gateway (`http://localhost:4000`)**.
4. For every JSON body in Postman: select **Body → raw → JSON** (this automatically sets `Content-Type: application/json`).

---

## Phase 1 — Health & Service Pulse Checks

### 1.1 Gateway Health Check
* **When:** First check after starting `api-gateway`.
* **Request:** `GET http://localhost:4000/health`
* **Auth:** None
* **Expected Response (`200 OK`):**
  ```json
  {
    "service": "api-gateway",
    "status": "UP"
  }
  ```

### 1.2 Aggregated All-Services Health Check
* **When:** Verify all 4 downstream microservices (`4001–4004`) are connected to MongoDB and listening.
* **Request:** `GET http://localhost:4000/health/all`
* **Auth:** None
* **Expected Response (`200 OK` when all up, `503 Service Unavailable` if any service is down):**
  ```json
  {
    "gateway": "UP",
    "overall": "HEALTHY",
    "correlationId": "<uuid>",
    "services": [
      { "service": "auth-service", "status": "UP", "latencyMs": 12 },
      { "service": "product-service", "status": "UP", "latencyMs": 10 },
      { "service": "order-service", "status": "UP", "latencyMs": 11 },
      { "service": "notification-service", "status": "UP", "latencyMs": 9 }
    ]
  }
  ```
* **Direct per-service health URLs (optional):**
  * `GET http://localhost:4001/health` → `{ "service": "auth-service", "status": "UP" }`
  * `GET http://localhost:4002/health` → `{ "service": "Product-Service", "status": "UP" }`
  * `GET http://localhost:4003/health` → `{ "service": "order-service", "status": "UP" }`
  * `GET http://localhost:4004/health` → `{ "service": "notification-service", "status": "UP" }`

---

## Phase 2 — Authentication (`auth-service` via Gateway)

### 2.1 Register a User
* **When:** Before logging in for the first time.
* **Request:** `POST http://localhost:4000/api/auth/register`
* **Auth:** None
* **Body (JSON):**
  ```json
  {
    "name": "Umaid",
    "email": "umaid@test.com",
    "password": "password123"
  }
  ```
* **Expected Responses:**
  * **1st time (`201 Created`):**
    ```json
    {
      "message": "User registered",
      "user": {
        "id": "<userId>",
        "name": "Umaid",
        "email": "umaid@test.com",
        "role": "customer"
      }
    }
    ```
  * **2nd time with same email (`409 Conflict`):** `{ "message": "Email already registered" }`
  * **Missing field (`400 Bad Request`):** `{ "message": "Name, email, and password are required" }`

### 2.2 Login & Get JWT Token
* **When:** To get a Bearer token required for creating products, placing orders, and viewing notifications.
* **Request:** `POST http://localhost:4000/api/auth/login`
* **Auth:** None
* **Body (JSON):**
  ```json
  {
    "email": "umaid@test.com",
    "password": "password123"
  }
  ```
* **Expected Responses:**
  * **Valid credentials (`200 OK`):**
    ```json
    {
      "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.<payload>.<signature>",
      "user": {
        "id": "<userId>",
        "name": "Umaid",
        "email": "umaid@test.com",
        "role": "customer"
      }
    }
    ```
  * **Wrong password (`401 Unauthorized`):** `{ "message": "Invalid email or password" }`
* **Important:** Copy the **entire** `token` string (all 3 dot-separated parts starting with `eyJhbG...`, without quotes). For all protected routes below, set Postman **Authorization → Type: Bearer Token → Token: `<paste token>`**.

---

## Phase 3 — Product Catalog & Redis Caching (`product-service` via Gateway)

### 3.1 Verify Protected Write Without Token (Negative Test)
* **When:** Confirm `api-gateway` blocks unauthenticated writes.
* **Request:** `POST http://localhost:4000/api/products`
* **Auth:** **No Auth**
* **Body (JSON):** `{ "name": "Test Item", "price": 1000, "stock": 5 }`
* **Expected Response (`401 Unauthorized`):**
  ```json
  { "message": "Access denied. No token provided." }
  ```

### 3.2 Create a Normal Product
* **When:** Create a product you will buy and test Saga rollback on.
* **Request:** `POST http://localhost:4000/api/products`
* **Auth:** **Bearer Token**
* **Body (JSON):**
  ```json
  {
    "name": "Amplifier",
    "price": 4500,
    "stock": 20,
    "category": "Electronics"
  }
  ```
* **Expected Response (`201 Created`):**
  ```json
  {
    "_id": "<PRODUCT_ID>",
    "name": "Amplifier",
    "price": 4500,
    "stock": 20,
    "category": "Electronics",
    "createdBy": "<yourUserId>",
    "deductedOrderIds": [],
    "restoredOrderIds": [],
    "createdAt": "...",
    "updatedAt": "..."
  }
  ```
* **Save `<PRODUCT_ID>`** from `_id` for all order tests below.
* **What happens behind the scenes:** `product-service` invalidates `products:all` in Redis.

### 3.3 Create a DLQ Trigger Product *(For Phase 7.3)*
* **When:** Optional — create a product whose name contains `FAIL` so `notification-service` simulates an Email/WhatsApp outage and sends the job to the Dead Letter Queue.
* **Request:** `POST http://localhost:4000/api/products`
* **Auth:** **Bearer Token**
* **Body (JSON):**
  ```json
  {
    "name": "FAIL Demo Laptop",
    "price": 50000,
    "stock": 10,
    "category": "General"
  }
  ```
* **Expected Response (`201 Created`)** — Save `<FAIL_PRODUCT_ID>`.

### 3.4 List All Products (Test Redis Cache `MISS` → `HIT`)
* **When:** Right after creating a product.
* **Request:** `GET http://localhost:4000/api/products`
* **Auth:** None (public `GET`)
* **Expected Behavior:**
  * **1st request (`200 OK`):** Check Postman **Headers** tab → `X-Cache: MISS` (fetched from MongoDB, saved in Redis for 60s).
  * **2nd request within 60s (`200 OK`):** Check **Headers** tab → `X-Cache: HIT` (served directly from Redis).
  * **Force live DB read:** `GET http://localhost:4000/api/products?fresh=true` → `X-Cache: MISS` (bypasses Redis read and refreshes cache from MongoDB).

### 3.5 Get Single Product by ID
* **When:** Check exact stock of a specific product before/after orders.
* **Request:** `GET http://localhost:4000/api/products/<PRODUCT_ID>`
* **Auth:** None (public `GET`)
* **Expected Responses:**
  * **1st call (`200 OK`):** Single product JSON, header `X-Cache: MISS`.
  * **2nd call within 60s (`200 OK`):** Same JSON, header `X-Cache: HIT`.
  * **Non-existent 24-hex ObjectId (`404 Not Found`):** `{ "message": "Product not found" }`.

---

## Phase 4 — Normal Order Flow (Sync Stock Deduct + Async Notification)

### 4.1 Place a Confirmed Order (Happy Path)
* **When:** With Amplifier stock at `20`.
* **Request:** `POST http://localhost:4000/api/orders`
* **Auth:** **Bearer Token**
* **Headers:** Do **not** set `x-test-delay` or an already-used `Idempotency-Key`.
* **Body (JSON):**
  ```json
  {
    "productId": "<PRODUCT_ID>",
    "quantity": 2
  }
  ```
* **Expected Response (`201 Created`):**
  ```json
  {
    "message": "Order placed successfully!",
    "order": {
      "_id": "<ORDER_ID>",
      "userId": "<yourUserId>",
      "productId": "<PRODUCT_ID>",
      "productName": "Amplifier",
      "quantity": 2,
      "unitPrice": 4500,
      "totalPrice": 9000,
      "status": "CONFIRMED",
      "failureReason": null,
      "sagaSteps": [
        "1_ORDER_PENDING",
        "2_STOCK_DEDUCTED",
        "3_PAYMENT_SUCCEEDED",
        "4_ORDER_CONFIRMED"
      ]
    }
  }
  ```
* **Verify:** Call `GET http://localhost:4000/api/products?fresh=true` → Amplifier stock is now **`18`** (`20 - 2`).

### 4.2 View Your Order History
* **Request:** `GET http://localhost:4000/api/orders`
* **Auth:** **Bearer Token**
* **Expected Response (`200 OK`):** Array of your orders, newest first.

### 4.3 View Async Notifications
* **When:** Wait **2 seconds** after step 4.1 (worker simulates 1s delay).
* **Request:** `GET http://localhost:4000/api/notifications`
* **Auth:** **Bearer Token**
* **Expected Response (`200 OK`):** Array containing:
  ```json
  {
    "orderId": "<ORDER_ID>",
    "userId": "<yourUserId>",
    "message": "Order #<ORDER_ID> confirmed: 2x Amplifier (Total: Rs. 9000)",
    "status": "SENT"
  }
  ```

### 4.4 Out-of-Stock Test (Negative Test)
* **When:** Request more items than available (`stock` is `18`).
* **Request:** `POST http://localhost:4000/api/orders`
* **Auth:** **Bearer Token**
* **Body (JSON):**
  ```json
  {
    "productId": "<PRODUCT_ID>",
    "quantity": 99
  }
  ```
* **Expected Response (`400 Bad Request`):**
  ```json
  {
    "message": "Not enough stock. Only 18 left.",
    "order": {
      "status": "CANCELLED",
      "failureReason": "Stock deduction failed: Not enough stock. Only 18 left.",
      "sagaSteps": ["1_ORDER_PENDING", "2_STOCK_FAILED", "ORDER_CANCELLED"]
    }
  }
  ```

---

## Phase 5 — Idempotency Test (Double-Click Protection)

### 5.1 First Request with `Idempotency-Key`
* **Request:** `POST http://localhost:4000/api/orders`
* **Auth:** **Bearer Token**
* **Extra Header:** `Idempotency-Key: postman-idem-001` *(must be a brand-new key)*
* **Body (JSON):**
  ```json
  {
    "productId": "<PRODUCT_ID>",
    "quantity": 1
  }
  ```
* **Expected Response (`201 Created`):** Order created, Amplifier stock drops **`18 → 17`**.

### 5.2 Duplicate Request with Same `Idempotency-Key`
* **When:** Click **Send** again with the **exact same header** `Idempotency-Key: postman-idem-001`.
* **Expected Response (`200 OK`):**
  * **Header:** `X-Idempotent-Replay: true`
  * **Body:**
    ```json
    {
      "message": "Duplicate request ignored — returning existing order",
      "replayed": true,
      "order": { "...same order from 5.1..." }
    }
    ```
* **Verify:** Call `GET http://localhost:4000/api/products?fresh=true` → stock is **still `17`** (NOT deducted twice).
* **Important:** **Uncheck/remove `Idempotency-Key`** before moving to Phase 6!

---

## Phase 6 — Saga Rollback Test (Failed Payment → Automatic Restock)

### 6.1 Simulated Bank Failure (`simulatePaymentFail: true`)
* **When:** Note Amplifier stock first via `GET http://localhost:4000/api/products?fresh=true` (e.g., `17`).
* **Request:** `POST http://localhost:4000/api/orders`
* **Auth:** **Bearer Token**
* **Headers:** Make sure `Idempotency-Key` and `x-test-delay` are **unchecked/removed**.
* **Body (JSON):**
  ```json
  {
    "productId": "<PRODUCT_ID>",
    "quantity": 3,
    "simulatePaymentFail": true
  }
  ```
* **Expected Response (`402 Payment Required`):**
  ```json
  {
    "message": "Payment failed — stock restored to 17 and order cancelled.",
    "stockRestored": true,
    "restoredStock": 17,
    "order": {
      "status": "CANCELLED",
      "failureReason": "Payment declined by bank (simulated failure)",
      "sagaSteps": [
        "1_ORDER_PENDING",
        "2_STOCK_DEDUCTED",
        "3_PAYMENT_FAILED",
        "COMPENSATE_STOCK_RESTORED",
        "COMPENSATE_ORDER_CANCELLED"
      ]
    }
  }
  ```
* **Verify:**
  1. Check `product-service` terminal → shows stock deducted (`17 → 14`) and then `[Saga Compensation] Restored +3 stock for "Amplifier" ... Stock is now 17`.
  2. Call `GET http://localhost:4000/api/products?fresh=true` → Amplifier stock is **`17`** (unchanged!).
  3. Call `GET http://localhost:4000/api/notifications` → **no** confirmation notification was sent for this cancelled order.

### 6.2 Automatic Payment Limit Failure (`totalPrice > 100000`)
* **When:** Test real payment rule in `paymentSimulator.js` without `simulatePaymentFail`.
* **Request:** `POST http://localhost:4000/api/orders`
* **Auth:** **Bearer Token**
* **Body (JSON):** (using `<FAIL_PRODUCT_ID>` priced at `50000` × `3` = `150000 > 100000`)
  ```json
  {
    "productId": "<FAIL_PRODUCT_ID>",
    "quantity": 3
  }
  ```
* **Expected Response (`402 Payment Required`):**
  * `order.failureReason`: `"Payment declined: Exceeds Rs. 100,000 single-order limit"`
  * `stockRestored: true`, stock restored back to `10`.

---

## Phase 7 — Resilience Tests (Timeout, Retries, Circuit Breaker, DLQ)

### 7.1 Timeout + Exponential Retries (`x-test-delay`)
* **When:** Verify `order-service` times out at 3s, retries twice (500ms, 1000ms), and does **not** lose stock.
* **Request:** `POST http://localhost:4000/api/orders`
* **Auth:** **Bearer Token**
* **Extra Header:** `x-test-delay: 4000`
* **Body (JSON):**
  ```json
  {
    "productId": "<PRODUCT_ID>",
    "quantity": 1
  }
  ```
* **Expected Behavior (~10.5 seconds total):**
  * `order-service` terminal logs:
    * `[Retry] Attempt 1 failed (ECONNABORTED). Retrying in 500ms...`
    * `[Retry] Attempt 2 failed (ECONNABORTED). Retrying in 1000ms...`
    * `[CircuitBreaker:product-service] Failure 1/3`
  * `product-service` terminal logs: `Client disconnected before stock deduction — aborting`.
  * **Postman Response (`504 Gateway Timeout`):** `{ "message": "product-service timed out.", "order": { ... } }`
  * Stock remains **`17`**!
* **Important:** **Remove `x-test-delay`** after this test!

### 7.2 Circuit Breaker (Open → Cooldown → Half-Open → Closed)
* **When:** Stop `product-service` (`Ctrl+C` in its terminal).
* **Step A:** Send `POST http://localhost:4000/api/orders` (with `{ "productId": "<PRODUCT_ID>", "quantity": 1 }`) **3 times**.
  * Each returns `503 Could not reach product-service.`
  * On the 3rd failure, `order-service` logs: `[CircuitBreaker:product-service] TRIPPED OPEN for 15s!`
* **Step B:** Immediately send a **4th** request (within 15 seconds):
  * Returns **instantly** (`503 Service Unavailable`):
    ```json
    {
      "message": "Circuit Breaker OPEN for product-service. Skipping call (12s cooldown left).",
      "order": { ... }
    }
    ```
* **Step C:** Restart `product-service` (`npm run dev`), wait 15 seconds, and send `POST /api/orders` again:
  * `order-service` logs `State -> HALF_OPEN (Testing recovery...)` → `State -> CLOSED (Service recovered!)` and returns **`201 Created`**.

### 7.3 Dead Letter Queue (DLQ) Test
* **When:** Verify permanently failing background notification jobs move to `order-notifications-dlq`.
* **Step A:** Place a **successful** order for `FAIL Demo Laptop` (`<FAIL_PRODUCT_ID>`, price `50000`, qty `1`):
  * `POST http://localhost:4000/api/orders` (Auth: Bearer Token)
  * Body: `{ "productId": "<FAIL_PRODUCT_ID>", "quantity": 1 }`
  * Expected: **`201 Created`** (order succeeds immediately!).
* **Step B:** Watch `notification-service` terminal for ~4 seconds:
  * Attempt 1/3 fails → Attempt 2/3 fails → Attempt 3/3 fails (`Simulated Email/WhatsApp API outage (503)`).
  * Logs: `[DLQ] Job #... moved to "order-notifications-dlq" for manual review!`
* **Step C:** Inspect the DLQ in Postman:
  * **Request:** `GET http://localhost:4000/api/notifications/dlq`
  * **Auth:** **Bearer Token**
  * **Expected Response (`200 OK`):**
    ```json
    {
      "count": 1,
      "jobs": [
        {
          "dlqJobId": "1",
          "originalJobId": "...",
          "payload": { "orderId": "...", "productName": "FAIL Demo Laptop", ... },
          "failedReason": "Simulated Email/WhatsApp API outage (503)",
          "failedAt": "..."
        }
      ]
    }
    ```

---

## Phase 8 — Internal Direct Service Routes (Optional Debugging)

These routes are normally called internally by `order-service` → `product-service` on port `4002`, but you can test their idempotency directly:

### 8.1 Direct Stock Deduction (Idempotent by `orderId`)
* **Request:** `PATCH http://localhost:4002/api/products/<PRODUCT_ID>/deduct-stock`
* **Body (JSON):**
  ```json
  {
    "quantity": 1,
    "orderId": "manual-test-order-01"
  }
  ```
* **Expected Responses (`200 OK`):**
  * **1st call:** `{ "productId": "...", "name": "Amplifier", "price": 4500, "remainingStock": 15 }` (stock `-1`)
  * **2nd call with same `orderId`:** `{ ..., "remainingStock": 15, "alreadyDeducted": true }` (stock NOT deducted again!)

### 8.2 Direct Stock Restoration (Idempotent by `orderId`)
* **Request:** `PATCH http://localhost:4002/api/products/<PRODUCT_ID>/restore-stock`
* **Body (JSON):** *(Make sure `:id` in URL is `<PRODUCT_ID>`, NOT `<ORDER_ID>`!)*
  ```json
  {
    "quantity": 1,
    "orderId": "manual-test-order-01"
  }
  ```
* **Expected Responses (`200 OK`):**
  * **1st call:** `{ "productId": "...", "name": "Amplifier", "stock": 16, "alreadyRestored": false }` (stock `+1`)
  * **2nd call with same `orderId`:** `{ "productId": "...", "stock": 16, "alreadyRestored": true }` (stock NOT added twice!)

---

## Phase 9 — Observability & Rate Limiter Checks

1. **Correlation ID Tracing:**
   * Check the `X-Correlation-Id` header on any Postman response (or pass your own `x-correlation-id: my-trace-123` header).
   * Search the first 8 characters (`my-trace`) across `api-gateway`, `order-service`, `product-service`, and `notification-service` terminals to trace one request end-to-end.
2. **Rate Limiter (`429 Too Many Requests`):**
   * `api-gateway` limits `/api/*` to **60 requests per 60 seconds** per IP. Sending >60 requests within a minute returns:
     ```json
     { "message": "Too many requests from this IP. Please try again after 1 minute." }
     ```
