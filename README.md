# ShopMesh — MERN E-Commerce Microservices Architecture

> A production-style, containerized **5-microservice + React SPA** e-commerce platform demonstrating **API Gateway reverse proxying**, **JWT anti-spoofing**, **Database-per-Service isolation**, **Redis Cache-Aside**, **Orchestrated Saga rollbacks**, **Idempotency**, **Circuit Breakers & Retries**, **BullMQ async workers with Dead Letter Queue (DLQ)**, and **end-to-end Correlation ID tracing**.

---

## Technology Stack & Icons

### Core Runtime & Backend
![Node.js](https://img.shields.io/badge/Node.js-26_Alpine-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-5.3-000000?style=for-the-badge&logo=express&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-CommonJS_%2F_ESM-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![JWT](https://img.shields.io/badge/JWT-Auth_HS256-000000?style=for-the-badge&logo=jsonwebtokens&logoColor=white)
![Axios](https://img.shields.io/badge/Axios-Sync_HTTP-5A29E4?style=for-the-badge&logo=axios&logoColor=white)

### Databases, Caching & Messaging
![MongoDB](https://img.shields.io/badge/MongoDB-Atlas_(4_DBs)-47A248?style=for-the-badge&logo=mongodb&logoColor=white)
![Mongoose](https://img.shields.io/badge/Mongoose-9.13-880000?style=for-the-badge&logo=mongoose&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-Cache_%26_Broker-DC382D?style=for-the-badge&logo=redis&logoColor=white)
![BullMQ](https://img.shields.io/badge/BullMQ-6.7_Queues_%26_DLQ-E53935?style=for-the-badge&logo=redis&logoColor=white)

### Frontend & Reverse Proxy
![React](https://img.shields.io/badge/React-19.3-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-8.4-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Nginx](https://img.shields.io/badge/Nginx-Stable_Alpine-009639?style=for-the-badge&logo=nginx&logoColor=white)

### Containers, Security & Testing
![Docker](https://img.shields.io/badge/Docker-Multi--Stage-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Docker Compose](https://img.shields.io/badge/Docker_Compose-shop--net-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Postman](https://img.shields.io/badge/Postman-API_Testing-FF6C37?style=for-the-badge&logo=postman&logoColor=white)
![ESLint](https://img.shields.io/badge/ESLint-10.15-4B32C3?style=for-the-badge&logo=eslint&logoColor=white)

### Architecture & Engineering Tags
`#microservices` `#mern-stack` `#api-gateway` `#reverse-proxy` `#database-per-service` `#saga-pattern` `#compensating-transactions` `#idempotency` `#redis-cache-aside` `#bullmq` `#dead-letter-queue` `#circuit-breaker` `#exponential-backoff` `#distributed-tracing` `#correlation-id` `#rate-limiting` `#jwt-auth` `#docker-compose` `#nginx`

---

## 1. Service-by-Service & Icon Mapping

Every container runs inside an isolated Docker bridge network (`shop-net`). Only **`client`** (`:3000`) and **`api-gateway`** (`:4000`) are exposed to the host; internal microservices communicate over Docker DNS names (`auth-service`, `product-service`, `order-service`, `notification-service`).

| Service / Layer | Icon / Logo | Port (Host / Internal) | Technologies Used | Data Store / Broker | Core Responsibility |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`client`** | React + Vite + Nginx | `3000` → `80` (Docker) / `5173` (Dev) | React 19, Vite 8, Axios, Nginx | Browser `localStorage` (JWT) | Clean Stripe/Vercel-style storefront & observability UI (`ShopMesh`) |
| **`api-gateway`** | Express + Shield / Proxy | `4000` → `4000` | Express 5, `http-proxy-middleware` 4, `express-rate-limit` 8, `jsonwebtoken`, `cors` | Stateless (None) | Reverse proxy, 60 req/min rate limiter, JWT verification, header anti-spoofing, `X-Correlation-Id`, `/health/all` |
| **`auth-service`** | Node.js + Key / JWT | Internal `4001` | Express 5, Mongoose 9, `bcryptjs`, `jsonwebtoken` | MongoDB (`auth_db`) | User registration (bcrypt 10 rounds), login, 7-day JWT issuance (`{ userId, role }`) |
| **`product-service`** | Node.js + Box / Redis | Internal `4002` | Express 5, Mongoose 9, `ioredis` 6 | MongoDB (`product_db`) + Redis Cache | Product CRUD, Cache-Aside reads (60s TTL, `?fresh=true`), atomic & idempotent `deduct-stock` / `restore-stock` |
| **`order-service`** | Node.js + Workflow / Saga | Internal `4003` | Express 5, Mongoose 9, Axios, BullMQ 6, `ioredis` 6 | MongoDB (`order_db`) + Redis Producer | Orchestrated Saga controller, `Idempotency-Key` replay, Circuit Breaker + retries, payment simulator, BullMQ job publisher |
| **`notification-service`** | Node.js + Bell / Queue | Internal `4004` | Express 5, Mongoose 9, BullMQ 6, `ioredis` 6 | MongoDB (`notification_db`) + Redis Worker & DLQ | Async BullMQ worker (3 exponential retries), Dead Letter Queue (`order-notifications-dlq`), notification history & DLQ APIs |

---

## 2. Full System Architecture Diagram (Mermaid)

```mermaid
flowchart TB
    User["👤 User / Browser / Postman"]

    subgraph Frontend["Frontend Container (Nginx :3000 → :80)"]
        UI["⚛️ React 19 + Vite SPA\n(ShopMesh UI • Axios)"]
    end

    subgraph DockerNet["🐳 Docker Bridge Network: shop-net"]
        subgraph Gateway["🚪 API Gateway (:4000)"]
            CORS["CORS\n(Exposes X-Correlation-Id,\nX-Cache, X-Idempotent-Replay)"]
            CID["🔍 Correlation ID\nMiddleware (UUID)"]
            RL["⏱️ Rate Limiter\n(60 req / 60s on /api)"]
            AUTHMW["🔐 JWT Auth Middleware\nStrips & injects x-user-id / x-user-role"]
            PROXY["🔀 Reverse Proxy\n(http-proxy-middleware, agent: false)"]
            HEALTH["💓 /health/all\n(Parallel fetch to 4 services)"]
            CORS --> CID --> RL --> AUTHMW --> PROXY
        end

        subgraph Microservices["Backend Microservices (Node.js 26 Alpine + Express 5)"]
            AuthSvc["🔑 auth-service\n(http://auth-service:4001)"]
            ProdSvc["📦 product-service\n(http://product-service:4002)"]
            OrderSvc["🧾 order-service\n(http://order-service:4003)\nSaga + Circuit Breaker + Retries"]
            NotifSvc["🔔 notification-service\n(http://notification-service:4004)\nHTTP API + BullMQ Worker"]
        end
    end

    subgraph ExternalData["☁️ Cloud Data & Messaging Layer (Database-per-Service)"]
        AuthDB[("🍃 MongoDB\nauth_db")]
        ProdDB[("🍃 MongoDB\nproduct_db")]
        OrderDB[("🍃 MongoDB\norder_db")]
        NotifDB[("🍃 MongoDB\nnotification_db")]
        RedisCache[("⚡ Redis Cache\nproducts:all / products:id\n(60s TTL)")]
        RedisQueue[["📨 Redis BullMQ Queue\norder-notifications"]]
        RedisDLQ[["☠️ Redis Dead Letter Queue\norder-notifications-dlq"]]
    end

    User -->|"HTTP :3000"| UI
    UI -->|"HTTP :4000/api/* & /health/all"| CORS
    User -.->|"Direct API Testing :4000"| CORS

    PROXY -->|"/api/auth (Public)"| AuthSvc
    PROXY -->|"/api/products (GET public, Writes JWT)"| ProdSvc
    PROXY -->|"/api/orders (JWT required)"| OrderSvc
    PROXY -->|"/api/notifications (JWT required)"| NotifSvc

    AuthSvc --> AuthDB
    ProdSvc --> ProdDB
    ProdSvc <-->|"Cache-Aside GET/SET/DEL"| RedisCache
    OrderSvc --> OrderDB

    OrderSvc ==>|"1. SYNC HTTP PATCH\n/deduct-stock (Atomic + Idempotent)"| ProdSvc
    OrderSvc -.->|"2. COMPENSATING PATCH\n/restore-stock (On Payment Fail)"| ProdSvc
    OrderSvc -.->|"3. ASYNC BullMQ Job\n'order-confirmed' (3 retries)"| RedisQueue
    RedisQueue -.->|"Worker consumes job"| NotifSvc
    NotifSvc -->|"Saves SENT alert"| NotifDB
    NotifSvc -.->|"After 3/3 failed attempts"| RedisDLQ
```

---

## 3. End-to-End Request & Event Flows

### Flow 1: Authentication & Zero-Trust Identity Propagation
1. **Register (`POST /api/auth/register`):** Public route proxied by `api-gateway` → `auth-service`. Hashes password with `bcryptjs` (10 salt rounds) and saves `User` (`role: "customer"`) in `auth_db`. Returns `409` on duplicate email.
2. **Login (`POST /api/auth/login`):** Validates bcrypt hash and signs an HS256 JWT (`{ userId, role }`, `expiresIn: "7d"`) using `JWT_SECRET`.
3. **Zero-Trust Header Propagation (Every Protected Request):**
   * `api-gateway`'s `createAuthMiddleware` **deletes** any client-supplied `x-user-id` and `x-user-role` headers first (prevents identity spoofing).
   * Verifies `Authorization: Bearer <token>` using the shared `JWT_SECRET`.
   * Injects trusted `x-user-id` and `x-user-role` headers onto the proxied request before forwarding to `product-service`, `order-service`, or `notification-service`.

---

### Flow 2: Product Catalog & Redis Cache-Aside Pattern
1. **Cache Read (`GET /api/products` & `GET /api/products/:id`):**
   * `product-service` checks **Redis** first (`products:all` or `products:<id>`, guarded by `commandTimeout: 2500ms` and `enableOfflineQueue: false` so Redis lag never crashes routes).
   * **Cache HIT:** Returns cached JSON immediately with response header `X-Cache: HIT`.
   * **Cache MISS** (or `?fresh=true` query flag): Queries **MongoDB (`product_db`)**, stores result in Redis with **`EX 60`** (60-second TTL), and returns `X-Cache: MISS`.
2. **Cache Invalidation (On Every Write):**
   * Creating a product (`POST /api/products`) deletes `products:all`.
   * Deducting or restoring stock (`PATCH /deduct-stock`, `PATCH /restore-stock`) deletes **both** `products:all` and `products:<id>` in a single `redis.del(...keys)` call.

---

### Flow 3: Orchestrated Saga Order Flow (Sync + Async + Rollback + Resilience)

```mermaid
sequenceDiagram
    autonumber
    actor Client as ⚛️ React UI / Postman
    participant GW as 🚪 api-gateway (:4000)
    participant Order as 🧾 order-service (:4003)
    participant Prod as 📦 product-service (:4002)
    participant Redis as ⚡ Redis (Cache + BullMQ)
    participant Notif as 🔔 notification-service (:4004)

    Client->>GW: POST /api/orders (+ Bearer JWT, optional Idempotency-Key)
    Note over GW: Stamp X-Correlation-Id<br/>Rate Limit (60/min)<br/>Verify JWT → inject x-user-id
    GW->>Order: Proxy POST /api/orders

    Note over Order: STEP 0: Idempotency Check<br/>If Idempotency-Key exists in order_db →<br/>return 200 + X-Idempotent-Replay: true

    Note over Order: STEP 1: Create Order (status: PENDING)<br/>sagaSteps: [1_ORDER_PENDING]

    rect rgb(235, 248, 255)
        Note over Order,Prod: STEP 2: Sync Stock Deduction (CircuitBreaker + Exponential Retry + Timeout)
        Order->>Prod: PATCH /api/products/:id/deduct-stock { quantity, orderId }
        Note over Prod: Atomic MongoDB update:<br/>stock >= qty AND orderId not in deductedOrderIds<br/>$inc stock: -qty, $addToSet deductedOrderIds
        Prod->>Redis: DEL products:all & products:id
        Prod-->>Order: 200 OK { productId, name, price, remainingStock }
    end

    Note over Order: STEP 3: Simulated Payment (400ms)<br/>Fails if simulatePaymentFail=true OR totalPrice > Rs. 100,000

    alt Payment Succeeds
        Note over Order: STEP 4: Save Order (CONFIRMED)<br/>sagaSteps: [..., 3_PAYMENT_SUCCEEDED, 4_ORDER_CONFIRMED]
        Order--)Redis: BullMQ queue.add("order-confirmed", payload, attempts: 3)
        Order-->>GW: 201 Created (Instant checkout response!)
        GW-->>Client: 201 Created

        Redis--)Notif: Worker picks up job (1s simulated send)
        alt Normal Product
            Note over Notif: Saves Notification (SENT) to notification_db
        else Product name contains "FAIL"
            Note over Notif: Throws 503 outage → retries 3/3 (1s, 2s)<br/>Moves job to order-notifications-dlq
            Notif--)Redis: Add to Dead Letter Queue (DLQ)
        end
    else Payment Fails (Saga Rollback!)
        rect rgb(255, 238, 240)
            Note over Order,Prod: COMPENSATE: Reverse Step 2 & Step 1
            Order->>Prod: PATCH /api/products/:id/restore-stock { quantity, orderId } (with retries)
            Note over Prod: Idempotent MongoDB update:<br/>orderId not in restoredOrderIds<br/>$inc stock: +qty, $addToSet restoredOrderIds
            Prod->>Redis: DEL products:all & products:id
            Prod-->>Order: 200 OK { stock, alreadyRestored }
            Note over Order: Save Order (CANCELLED)<br/>sagaSteps: [..., 3_PAYMENT_FAILED, COMPENSATE_STOCK_RESTORED, COMPENSATE_ORDER_CANCELLED]
            Order-->>GW: 402 Payment Required { stockRestored: true, restoredStock, order }
            GW-->>Client: 402 Payment Required
        end
    end
```

### Flow 4: Resilience & Failure-Handling Mechanisms
* **Idempotent Stock Operations:** Both `deduct-stock` (`deductedOrderIds`) and `restore-stock` (`restoredOrderIds`) use atomic MongoDB `$ne` + `$addToSet` guards so network retries never double-deduct or double-restore stock.
* **Client-Disconnect Protection:** `deduct-stock` tracks `res.on('close')` before `res.writableFinished`, aborting stock deduction if the caller already timed out (e.g., during `x-test-delay` tests).
* **Step-2 Timeout Safety Net:** If `deduct-stock` fails due to a network timeout (no HTTP response), `order-service` fires a guarded `restore-stock` with `onlyIfDeducted: true` so stock is rolled back *only* if that exact `orderId` actually deducted it.
* **Exponential Backoff Retries (`callWithRetry`):** Retries transient 5xx/network errors up to 2 extra times (`500ms` → `1000ms`), while skipping retries on 4xx client errors (like out-of-stock).
* **Circuit Breaker (`CircuitBreaker`):** Protects `order-service → product-service` calls (`failureThreshold: 3`, `cooldownMs: 15000`). Transitions `CLOSED → OPEN` (instant `503` fast-fail) → `HALF_OPEN` (single recovery probe) → `CLOSED`.
* **Keep-Alive & Proxy Stability:** `api-gateway` uses `agent: false` on `http-proxy-middleware` to prevent stale keep-alive `ECONNRESET` errors, while all 5 Node servers set `keepAliveTimeout = 65000` and `headersTimeout = 66000` for cloud load balancers.

### Flow 5: Distributed Tracing & Aggregated Health
* Every request entering `api-gateway` gets stamped with a UUID `X-Correlation-Id` (or reuses an incoming one).
* That ID flows through HTTP headers (`api-gateway` → `order-service` → `product-service`) **and** inside BullMQ job payloads (`order-service` → Redis → `notification-service` worker), prefixed onto every terminal log line (`[207a8fac]`).
* `GET /health/all` pings all 4 services in parallel with a `2000ms` `AbortSignal.timeout` and returns per-service `UP`/`DOWN` status and latency in milliseconds.

---

## 4. Complete API Route Reference

All client traffic goes through **`http://localhost:4000`** (`api-gateway`):

| Method | Route (`:4000`) | Auth Policy | Target Service | Key Headers / Notes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public (unthrottled) | `api-gateway` | Gateway pulse check |
| `GET` | `/health/all` | Public (unthrottled) | All 4 services | Aggregated health + latency (`200` / `503`) |
| `POST` | `/api/auth/register` | Public | `auth-service` (`:4001`) | Returns `201` / `400` / `409` |
| `POST` | `/api/auth/login` | Public | `auth-service` (`:4001`) | Returns 7-day JWT (`200` / `401`) |
| `GET` | `/api/products` | Public | `product-service` (`:4002`) | `X-Cache: HIT/MISS`; `?fresh=true` bypasses cache |
| `GET` | `/api/products/:id` | Public | `product-service` (`:4002`) | `X-Cache: HIT/MISS`; `404` if not found |
| `POST` | `/api/products` | **Bearer JWT** | `product-service` (`:4002`) | Sets `createdBy` from `x-user-id`; invalidates cache |
| `POST` | `/api/orders` | **Bearer JWT** | `order-service` (`:4003`) | Supports `Idempotency-Key`, `x-test-delay`, `simulatePaymentFail` |
| `GET` | `/api/orders` | **Bearer JWT** | `order-service` (`:4003`) | User's orders + `sagaSteps` timeline |
| `GET` | `/api/notifications` | **Bearer JWT** | `notification-service` (`:4004`) | User's async `SENT` notifications |
| `GET` | `/api/notifications/dlq` | **Bearer JWT** | `notification-service` (`:4004`) | Inspect failed jobs in `order-notifications-dlq` |
| `PATCH` | `/api/products/:id/deduct-stock` | Internal (`:4002`) | `product-service` (`:4002`) | Called by `order-service` (atomic + idempotent by `orderId`) |
| `PATCH` | `/api/products/:id/restore-stock` | Internal (`:4002`) | `product-service` (`:4002`) | Saga compensation (idempotent by `orderId`, supports `onlyIfDeducted`) |

---

## 5. Data Models & Redis Keys

### MongoDB Schemas (4 Isolated Databases)
1. **`auth_db.users`** (`auth-service/src/models/User.js`): `name`, `email` (unique, lowercase), `password` (bcrypt hash), `role` (`customer` | `admin`), timestamps.
2. **`product_db.products`** (`product-service/src/models/Product.js`): `name`, `price` (`>= 0`), `stock` (`>= 0`), `category`, `createdBy`, `deductedOrderIds: [String]`, `restoredOrderIds: [String]`, timestamps.
3. **`order_db.orders`** (`order-service/src/models/Order.js`): `userId`, `productId`, `productName`, `quantity` (`>= 1`), `unitPrice`, `totalPrice`, `status` (`PENDING` | `CONFIRMED` | `CANCELLED`), `failureReason`, `sagaSteps: [String]`, `idempotencyKey` (unique, sparse), timestamps.
4. **`notification_db.notifications`** (`notification-service/src/models/Notification.js`): `orderId`, `userId`, `message`, `status` (`SENT`), timestamps.

### Redis Keys & BullMQ Queues
* **Cache Keys:** `products:all` (TTL `60s`), `products:<productId>` (TTL `60s`).
* **Main Queue:** `order-notifications` → Job `'order-confirmed'` (`{ correlationId, orderId, userId, productName, quantity, totalPrice }`, 3 attempts, exponential backoff `1000ms`).
* **Dead Letter Queue:** `order-notifications-dlq` → Job `'dead-notification'` (`{ originalJobId, payload, failedReason, failedAt }`).

---

## 6. Project Structure

```text
mern-microservices-shop/
├── compose.yaml                  # 6-container orchestration + shop-net + healthchecks
├── POSTMAN_TESTING_GUIDE.md      # Step-by-step route-by-route Postman test playbook
├── README.md
├── client/                       # React 19 + Vite 8 + Nginx multi-stage SPA (Port 3000)
│   ├── Dockerfile & nginx.conf
│   └── src/ (App.jsx, App.css, index.css, api.js)
├── api-gateway/                  # Express 5 Reverse Proxy & Security Perimeter (Port 4000)
│   ├── Dockerfile
│   └── src/ (server.js, middleware/authMiddleware.js, rateLimiter.js, correlationId.js)
├── auth-service/                 # JWT Auth & Bcrypt Identity Service (Port 4001)
│   ├── Dockerfile
│   └── src/ (server.js, models/User.js, routes/authRoutes.js)
├── product-service/              # Catalog, Redis Cache & Atomic Inventory (Port 4002)
│   ├── Dockerfile
│   └── src/ (server.js, config/redis.js, models/Product.js, routes/productRoutes.js)
├── order-service/                # Saga Orchestrator, Retries & Circuit Breaker (Port 4003)
│   ├── Dockerfile
│   └── src/ (server.js, config/queue.js, models/Order.js, routes/orderRoutes.js, utils/resilientClient.js, paymentSimulator.js)
└── notification-service/         # BullMQ Worker, DLQ & Notification API (Port 4004)
    ├── Dockerfile
    └── src/ (server.js, worker.js, models/Notification.js)
```

---

## 7. Quick Start (Docker Compose or Local Dev)

### Environment Variables (`.env` Templates)
```ini
# api-gateway/.env
PORT=4000
JWT_SECRET=your_shared_jwt_secret
AUTH_SERVICE_URL=http://127.0.0.1:4001
PRODUCT_SERVICE_URL=http://127.0.0.1:4002
ORDER_SERVICE_URL=http://127.0.0.1:4003
NOTIFICATION_SERVICE_URL=http://127.0.0.1:4004

# auth-service/.env
PORT=4001
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/auth_db?retryWrites=true&w=majority
JWT_SECRET=your_shared_jwt_secret

# product-service/.env
PORT=4002
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/product_db?retryWrites=true&w=majority
REDIS_URL=redis://default:<password>@<redis-host>:<port>

# order-service/.env
PORT=4003
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/order_db?retryWrites=true&w=majority
PRODUCT_SERVICE_URL=http://127.0.0.1:4002
REDIS_URL=redis://default:<password>@<redis-host>:<port>

# notification-service/.env
PORT=4004
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/notification_db?retryWrites=true&w=majority
REDIS_URL=redis://default:<password>@<redis-host>:<port>

# client/.env
VITE_API_URL=http://localhost:4000
```

### Option A: Run Everything in Docker (Recommended)
`compose.yaml` automatically overrides service URLs to internal Docker DNS names (`http://product-service:4002`, etc.) and starts `api-gateway` only after all 4 microservices pass their `/health` checks:

```powershell
docker compose up --build -d
docker compose ps
```
* **Frontend UI (Nginx):** `http://localhost:3000`
* **API Gateway Health:** `http://localhost:4000/health/all`

### Option B: Run Locally Without Docker
Start each folder in a separate terminal:
```powershell
cd auth-service && npm run dev
cd product-service && npm run dev
cd order-service && npm run dev
cd notification-service && npm run dev
cd api-gateway && npm run dev
cd client && npm run dev
```

For full step-by-step API verification (including Cache HIT/MISS, Saga rollback, Idempotency replay, Timeout/Retries, Circuit Breaker, and DLQ), see **[POSTMAN_TESTING_GUIDE.md](./POSTMAN_TESTING_GUIDE.md)**.

---

## 8. Gemini Visual Icon-Wise Architecture Diagram Specification

Paste this entire `README.md` into **Gemini** with the prompt below to generate a clean, high-resolution, icon-wise visual architecture & flow diagram:

### Node Icon Legend (Use Official Tech Logos)
* **Client Container:** `React` + `Vite` + `Nginx` logos (`:3000 → :80`)
* **API Gateway:** `Express` + `Shield / JWT` + `Reverse Proxy` icons (`:4000`)
* **Auth Service:** `Node.js` + `Express` + `JWT Key` (`:4001`) → `MongoDB` (`auth_db`)
* **Product Service:** `Node.js` + `Express` + `Inventory Box` (`:4002`) → `MongoDB` (`product_db`) + `Redis` Cache (`60s TTL`)
* **Order Service:** `Node.js` + `Express` + `Axios` + `Circuit Breaker` (`:4003`) → `MongoDB` (`order_db`)
* **Notification Service:** `Node.js` + `Express` + `BullMQ Worker` (`:4004`) → `MongoDB` (`notification_db`)
* **Message Broker:** `Redis` + `BullMQ` (`order-notifications` queue + `order-notifications-dlq` Dead Letter Queue)
* **Outer Container Boundary:** `Docker Compose` (`shop-net` bridge network)

### Arrow Color & Line Style Legend
* **Solid Blue Arrow:** Client & Gateway HTTP Reverse Proxy (`JWT`, `X-Correlation-Id`, `Idempotency-Key`)
* **Solid Green Arrow:** Synchronous Inter-Service HTTP (`order-service` → `PATCH /deduct-stock` on `product-service`)
* **Dashed Red Arrow:** Saga Compensating Rollback (`order-service` → `PATCH /restore-stock` on payment failure)
* **Dashed Orange Arrow:** Asynchronous Event Queue (`order-service` → `Redis BullMQ` → `notification-service` → `DLQ`)
* **Dotted Purple Arrow:** Redis Cache-Aside (`GET / SET EX 60 / DEL` from `product-service`)
* **Solid Dark-Green Arrow:** Isolated MongoDB persistence (`auth_db`, `product_db`, `order_db`, `notification_db`)

### Copy-Paste Prompt for Gemini
> *"Using the exact services, ports, Docker network (`shop-net`), official technology icons/logos, databases, Redis cache/queues, and arrow color legend documented in this README, create a clean, executive-ready, icon-wise visual architecture diagram (light background, crisp typography, zero overlapping labels) showing the full flow of ShopMesh: React/Vite/Nginx Client → API Gateway (Rate Limiter, Correlation ID, JWT Anti-Spoofing, Reverse Proxy) → all 4 Node/Express microservices → 4 isolated MongoDB databases + Redis Cache + BullMQ Queue + Dead Letter Queue, clearly highlighting the Sync Stock Deduction, Saga Compensation Rollback, and Async Notification/DLQ paths."*
