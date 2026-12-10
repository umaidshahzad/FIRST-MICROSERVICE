# MERN E-Commerce Microservices Shop

A Node.js / Express 5 microservices backend demonstrating **API Gateway reverse proxying**, **JWT authentication & header propagation**, **Database-per-Service isolation (MongoDB)**, **synchronous inter-service REST calls**, and **asynchronous background job processing with Redis + BullMQ**.

---

## 1. High-Level System Overview

The system consists of **5 independent Node.js services**, **4 isolated MongoDB databases**, and **1 shared Redis message broker**:

| Service | Port | Role | Database / Storage | Key Libraries |
| :--- | :--- | :--- | :--- | :--- |
| **`api-gateway`** | `4000` | Single public entry point, Reverse Proxy, Rate Limiter, JWT Verifier | *Stateless (None)* | `express`, `http-proxy-middleware`, `express-rate-limit`, `jsonwebtoken` |
| **`auth-service`** | `4001` | User registration, password hashing, login, JWT issuance | MongoDB (`auth_db`) | `express`, `mongoose`, `bcryptjs`, `jsonwebtoken` |
| **`product-service`** | `4002` | Product catalog queries, product creation, atomic stock deduction | MongoDB (`product_db`) | `express`, `mongoose` |
| **`order-service`** | `4003` | Order creation, sync stock check/deduction, async job producer | MongoDB (`order_db`) + Redis Producer | `express`, `mongoose`, `axios`, `bullmq`, `ioredis` |
| **`notification-service`** | `4004` | Background queue worker (simulated alert sender) + notification history API | MongoDB (`notification_db`) + Redis Worker | `express`, `mongoose`, `bullmq`, `ioredis` |

---

## 2. Monorepo Directory Structure

```text
mern-microservices-shop/
├── .gitignore
├── README.md
├── api-gateway/                  # Port 4000 — Reverse Proxy & Security Perimeter
│   ├── package.json
│   └── src/
│       ├── server.js             # Express app, /health, proxy factory & route mounts
│       └── middleware/
│           ├── authMiddleware.js # createAuthMiddleware({ allowPublicGet }) — JWT check + header injection
│           └── rateLimiter.js    # 10 requests / 60s window per IP on /api/*
│
├── auth-service/                 # Port 4001 — Identity & JWT Issuer
│   ├── package.json
│   └── src/
│       ├── server.js             # Express app, /health, connects to auth_db
│       ├── models/
│       │   └── User.js           # User schema (name, email, password, role)
│       └── routes/
│           └── authRoutes.js     # POST /register, POST /login
│
├── product-service/              # Port 4002 — Catalog & Inventory
│   ├── package.json
│   └── src/
│       ├── server.js             # Express app, /health, connects to product_db
│       ├── models/
│       │   └── Product.js        # Product schema (name, price, stock, category, createdBy)
│       └── routes/
│           └── productRoutes.js  # POST /, GET /, GET /:id, PATCH /:id/deduct-stock
│
├── order-service/                # Port 4003 — Order Orchestrator & Queue Producer
│   ├── package.json
│   └── src/
│       ├── server.js             # Express app, /health, connects to order_db
│       ├── config/
│       │   └── queue.js          # BullMQ Queue("order-notifications") via ioredis
│       ├── models/
│       │   └── Order.js          # Order schema (userId, productId, quantity, totalPrice, status)
│       └── routes/
│           └── orderRoutes.js    # POST / (sync axios + Mongo save + async queue), GET /
│
└── notification-service/         # Port 4004 — Queue Consumer Worker & Notification Log API
    ├── package.json
    └── src/
        ├── server.js             # Express app, /health, GET /api/notifications, starts worker
        ├── worker.js             # BullMQ Worker("order-notifications") — 2s delay + saves Notification
        └── models/
            └── Notification.js   # Notification schema (orderId, userId, message, status)
```

---

## 3. Architecture Diagram (Mermaid)

```mermaid
flowchart TB
    Client["Client (Postman / Frontend)"]

    subgraph Gateway["API Gateway (:4000)"]
        RL["Rate Limiter (10 req/min on /api)"]
        AuthMW["JWT Auth Middleware\nStrips & injects x-user-id, x-user-role"]
        Proxy["Reverse Proxy\n(http-proxy-middleware)"]
        RL --> AuthMW --> Proxy
    end

    subgraph Services["Backend Microservices"]
        AuthSvc["auth-service (:4001)"]
        ProdSvc["product-service (:4002)"]
        OrderSvc["order-service (:4003)"]
        NotifSvc["notification-service (:4004)\nExpress API + BullMQ Worker"]
    end

    subgraph DataLayer["Isolated Data & Messaging Layer"]
        AuthDB[("MongoDB\nauth_db")]
        ProdDB[("MongoDB\nproduct_db")]
        OrderDB[("MongoDB\norder_db")]
        RedisQ[["Redis BullMQ Queue\n'order-notifications'"]]
        NotifDB[("MongoDB\nnotification_db")]
    end

    Client -->|"HTTP :4000/api/*"| RL

    Proxy -->|"/api/auth (Public)"| AuthSvc
    Proxy -->|"/api/products (GET public, Writes JWT)"| ProdSvc
    Proxy -->|"/api/orders (JWT required)"| OrderSvc
    Proxy -->|"/api/notifications (JWT required)"| NotifSvc

    AuthSvc --> AuthDB
    ProdSvc --> ProdDB
    OrderSvc --> OrderDB

    OrderSvc -->|"1. SYNC HTTP PATCH\n/api/products/:id/deduct-stock"| ProdSvc
    OrderSvc -.->|"2. ASYNC Job 'order-confirmed'\nnotificationQueue.add()"| RedisQ
    RedisQ -.->|"3. Worker consumes job\n(2s simulated send)"| NotifSvc
    NotifSvc --> NotifDB
```

---

## 4. Core Architectural Patterns Used

### A. API Gateway & Reverse Proxy (`api-gateway`)
Clients only communicate with `http://localhost:4000`. They never call ports `4001–4004` directly.
1. **Rate Limiting (`rateLimiter.js`):** Mounted at `app.use('/api', apiLimiter)`. Caps each IP at **10 requests per 60-second window** (`429 Too Many Requests` when exceeded).
2. **Header Anti-Spoofing & JWT Verification (`authMiddleware.js`):**
   - `createAuthMiddleware({ allowPublicGet })` first **deletes** `req.headers['x-user-id']` and `req.headers['x-user-role']` on every incoming request so an external client cannot spoof another user's identity.
   - If `allowPublicGet === true` and `req.method === 'GET'`, the request passes straight through without requiring a token.
   - Otherwise, it checks `Authorization: Bearer <token>`, verifies it with `JWT_SECRET`, and injects trusted headers onto the proxied request:
     - `x-user-id: decoded.userId`
     - `x-user-role: decoded.role`
3. **Reverse Proxy & Fault Isolation (`server.js`):**
   - Uses `http-proxy-middleware` (`makeProxy(targetURL, serviceName)`).
   - Notice `express.json()` is intentionally **not** used in `api-gateway` so raw request body streams pipe directly into downstream services.
   - If a target microservice is down, the proxy `on.error` listener catches connection errors and returns a clean `503 Service Unavailable` JSON response instead of crashing the gateway.

### B. Synchronous vs. Asynchronous Inter-Service Communication
When placing an order (`POST /api/orders`), `order-service` combines both communication styles:
1. **Synchronous HTTP ("Phone Call") — Stock Verification & Deduction:**
   - `order-service` calls `product-service` directly via `axios.patch('http://127.0.0.1:4002/api/products/:productId/deduct-stock', { quantity })`.
   - **Why synchronous?** The order **must not** be confirmed unless stock actually exists right now.
   - **Concurrency safety:** `product-service` uses a single atomic MongoDB operation:
     `Product.findOneAndUpdate({ _id: id, stock: { $gte: quantity } }, { $inc: { stock: -quantity } }, { returnDocument: 'after' })`.
     Even if two users buy the last item simultaneously, MongoDB guarantees only one succeeds.
2. **Asynchronous Queue ("Drop in Inbox & Move On") — Order Notifications:**
   - After saving the `Order` in `order_db`, `order-service` calls `notificationQueue.add('order-confirmed', payload)` to push a job into Redis (`order-notifications` queue) and **immediately returns `201 Created`** to the user.
   - **Why asynchronous?** Sending an email/SMS/WhatsApp takes seconds (`worker.js` simulates a `2000ms` delay). The customer gets an instant checkout response, and if `notification-service` is temporarily down, jobs stay safely queued in Redis until the worker comes back online.

---

## 5. Complete API Route Reference

### 5.1 Public Gateway Routes (`http://localhost:4000`)

| Method | Client URL (`:4000`) | Auth Policy at Gateway | Downstream Target | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public (not rate-limited) | Handled by `api-gateway` | Gateway health pulse check |
| `POST` | `/api/auth/register` | Public | `auth-service` (`:4001/api/auth/register`) | Register a new user |
| `POST` | `/api/auth/login` | Public | `auth-service` (`:4001/api/auth/login`) | Authenticate & receive 7-day JWT |
| `GET` | `/api/products` | Public (`allowPublicGet: true`) | `product-service` (`:4002/api/products`) | List all products (newest first) |
| `GET` | `/api/products/:id` | Public (`allowPublicGet: true`) | `product-service` (`:4002/api/products/:id`) | Get single product by MongoDB ID |
| `POST` | `/api/products` | **JWT Required** | `product-service` (`:4002/api/products`) | Create a new product (`createdBy` = `x-user-id`) |
| `PATCH` | `/api/products/:id/deduct-stock` | **JWT Required** (via Gateway) / Internal via `:4002` | `product-service` (`:4002/api/products/:id/deduct-stock`) | Atomically check & decrement product stock |
| `POST` | `/api/orders` | **JWT Required** (`allowPublicGet: false`) | `order-service` (`:4003/api/orders`) | Place an order (sync stock deduct + async notify) |
| `GET` | `/api/orders` | **JWT Required** (`allowPublicGet: false`) | `order-service` (`:4003/api/orders`) | List logged-in user's own orders |
| `GET` | `/api/notifications` | **JWT Required** (`allowPublicGet: false`) | `notification-service` (`:4004/api/notifications`) | List logged-in user's sent notifications |

### 5.2 Internal Direct Health Endpoints (Per Service)
Every service exposes `GET /health` returning `200 OK`:
* `http://127.0.0.1:4000/health` → `{ "service": "api-gateway", "status": "UP" }`
* `http://127.0.0.1:4001/health` → `{ "service": "auth-service", "status": "UP" }`
* `http://127.0.0.1:4002/health` → `{ "service": "Product-Service", "status": "UP" }`
* `http://127.0.0.1:4003/health` → `{ "service": "order-service", "status": "UP" }`
* `http://127.0.0.1:4004/health` → `{ "service": "notification-service", "status": "UP" }`

---

## 6. Detailed Endpoint Payloads & Responses

### Auth Service (`auth-service` — `:4001`)

#### `POST /api/auth/register`
* **Body:** `{ "name": "Umaid", "email": "umaid@test.com", "password": "password123" }`
* **Behavior:** Validates required fields → checks duplicate email → hashes password (`bcrypt.hash(password, 10)`) → creates `User` with default `role: "customer"`.
* **Responses:**
  * `201 Created`: `{ "message": "User registered", "user": { "id", "name", "email", "role" } }`
  * `400 Bad Request`: Missing `name`, `email`, or `password`
  * `409 Conflict`: `{ "message": "Email already registered" }`

#### `POST /api/auth/login`
* **Body:** `{ "email": "umaid@test.com", "password": "password123" }`
* **Behavior:** Finds user by email → compares bcrypt hash → signs JWT (`{ userId: user._id, role: user.role }`, `expiresIn: '7d'`).
* **Responses:**
  * `200 OK`: `{ "token": "<JWT>", "user": { "id", "name", "email", "role" } }`
  * `401 Unauthorized`: `{ "message": "Invalid email or password" }`

---

### Product Service (`product-service` — `:4002`)

#### `POST /api/products` *(Requires Bearer Token at Gateway)*
* **Headers injected by Gateway:** `x-user-id`, `x-user-role`
* **Body:** `{ "name": "Gaming Mouse", "price": 3500, "stock": 15, "category": "Accessories" }`
* **Responses:**
  * `201 Created`: Full `Product` document (`createdBy` set from `x-user-id` or `"system"`)
  * `400 Bad Request`: `{ "message": "Name and price are required" }`

#### `GET /api/products` *(Public)*
* **Responses:** `200 OK` — Array of `Product` documents sorted by `createdAt: -1`.

#### `GET /api/products/:id` *(Public)*
* **Responses:**
  * `200 OK` — Single `Product` document
  * `404 Not Found` — `{ "message": "Product not found" }`

#### `PATCH /api/products/:id/deduct-stock` *(Called internally by `order-service`)*
* **Body:** `{ "quantity": 2 }`
* **Behavior:**
  1. Validates `quantity >= 1`.
  2. Runs atomic `Product.findOneAndUpdate({ _id: req.params.id, stock: { $gte: quantity } }, { $inc: { stock: -quantity } }, { returnDocument: "after" })`.
  3. If null, checks `await Product.findById(req.params.id)` to distinguish missing product vs. insufficient stock.
* **Responses:**
  * `200 OK`: `{ "productId", "name", "price", "remainingStock" }`
  * `400 Bad Request`: `{ "message": "Quantity must be at least 1" }`
  * `400 Bad Request`: `{ "message": "Product does not exist" }`
  * `400 Bad Request`: `{ "message": "Not enough stock. Only <stock> left." }`

---

### Order Service (`order-service` — `:4003`)

#### `POST /api/orders` *(Requires Bearer Token at Gateway)*
* **Headers injected by Gateway:** `x-user-id`
* **Body:** `{ "productId": "<mongoObjectId>", "quantity": 2 }`
* **Responses:**
  * `201 Created`: `{ "message": "Order placed successfully!", "order": { ... } }`
  * `400 Bad Request`: Invalid payload, non-existent product, or insufficient stock (forwarded directly from `product-service`)
  * `401 Unauthorized`: Missing `x-user-id` (or missing/invalid JWT at gateway)
  * `503 Service Unavailable`: `{ "message": "Could not reach product-service to verify stock." }`

#### `GET /api/orders` *(Requires Bearer Token at Gateway)*
* **Headers injected by Gateway:** `x-user-id`
* **Responses:** `200 OK` — Array of `Order` documents belonging to `userId`, sorted by `createdAt: -1`.

---

### Notification Service (`notification-service` — `:4004`)

#### `GET /api/notifications` *(Requires Bearer Token at Gateway)*
* **Headers injected by Gateway:** `x-user-id`
* **Responses:** `200 OK` — Array of `Notification` documents belonging to `userId`, sorted by `createdAt: -1`.

---

## 7. End-to-End Request Flows (Sequence Diagrams)

### Flow A: Authentication & Protected Product Creation

```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant GW as api-gateway (:4000)
    participant Auth as auth-service (:4001)
    participant AuthDB as MongoDB (auth_db)
    participant Prod as product-service (:4002)
    participant ProdDB as MongoDB (product_db)

    Client->>GW: POST /api/auth/login { email, password }
    GW->>Auth: Proxy POST /api/auth/login
    Auth->>AuthDB: User.findOne({ email }) + bcrypt.compare()
    Auth-->>GW: 200 OK { token (JWT: userId, role), user }
    GW-->>Client: 200 OK { token, user }

    Client->>GW: POST /api/products (Authorization: Bearer <token>)
    Note over GW: Strip spoofed x-user-* headers<br/>jwt.verify(token, JWT_SECRET)<br/>Inject x-user-id & x-user-role
    GW->>Prod: Proxy POST /api/products (+ x-user-id header)
    Prod->>ProdDB: Product.create({ name, price, stock, createdBy: x-user-id })
    Prod-->>GW: 201 Created (Product JSON)
    GW-->>Client: 201 Created (Product JSON)
```

### Flow B: Placing an Order (Sync Stock Deduction + Async Redis Notification)

```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant GW as api-gateway (:4000)
    participant Order as order-service (:4003)
    participant Prod as product-service (:4002)
    participant ProdDB as MongoDB (product_db)
    participant OrderDB as MongoDB (order_db)
    participant Redis as Redis Queue (order-notifications)
    participant Worker as notification-service Worker (:4004)
    participant NotifDB as MongoDB (notification_db)

    Client->>GW: POST /api/orders { productId, quantity } + Bearer JWT
    Note over GW: Rate limit check (10/min)<br/>Verify JWT -> set x-user-id
    GW->>Order: Proxy POST /api/orders (x-user-id)

    rect rgb(230, 245, 255)
        Note over Order,ProdDB: STEP 1 — Synchronous HTTP Call (Blocks until stock verified)
        Order->>Prod: PATCH /api/products/:productId/deduct-stock { quantity }
        Prod->>ProdDB: findOneAndUpdate({ _id, stock: { $gte: qty } }, { $inc: { stock: -qty } })
        alt Enough Stock
            ProdDB-->>Prod: Updated Product
            Prod-->>Order: 200 OK { productId, name, price, remainingStock }
        else Insufficient Stock or Missing Product
            Prod-->>Order: 400 Bad Request { message: "Not enough stock..." }
            Order-->>GW: 400 Bad Request
            GW-->>Client: 400 Bad Request
        end
    end

    rect rgb(235, 255, 235)
        Note over Order,OrderDB: STEP 2 — Persist Order in order_db
        Order->>OrderDB: Order.create({ userId, productId, productName, quantity, unitPrice, totalPrice, status: "CONFIRMED" })
        OrderDB-->>Order: Saved Order document
    end

    rect rgb(255, 245, 230)
        Note over Order,NotifDB: STEP 3 — Asynchronous BullMQ Event (Non-blocking!)
        Order--)Redis: notificationQueue.add("order-confirmed", { orderId, userId, productName, quantity, totalPrice })
        Order-->>GW: 201 Created { message: "Order placed successfully!", order }
        GW-->>Client: 201 Created (Instant response — does NOT wait 2s!)

        Redis--)Worker: Deliver job "order-confirmed"
        Note over Worker: Simulate Email/WhatsApp API (2000ms delay)
        Worker->>NotifDB: Notification.create({ orderId, userId, message, status: "SENT" })
    end
```

---

## 8. Database Schemas & Queue Payload Shapes

### 1. `auth_db` → `users` (`auth-service/src/models/User.js`)
| Field | Type | Rules / Defaults |
| :--- | :--- | :--- |
| `name` | `String` | `required: true`, `trim: true` |
| `email` | `String` | `required: true`, `unique: true`, `lowercase: true` |
| `password` | `String` | `required: true` (bcrypt hash, 10 rounds) |
| `role` | `String` | `enum: ['customer', 'admin']`, `default: 'customer'` |
| `createdAt` / `updatedAt` | `Date` | Auto-managed via `timestamps: true` |

### 2. `product_db` → `products` (`product-service/src/models/Product.js`)
| Field | Type | Rules / Defaults |
| :--- | :--- | :--- |
| `name` | `String` | `required: true`, `trim: true` |
| `price` | `Number` | `required: true`, `min: 0` |
| `stock` | `Number` | `required: true`, `min: 0`, `default: 0` |
| `category` | `String` | `default: 'General'` |
| `createdBy` | `String` | `default: 'system'` (`x-user-id` from Gateway) |
| `createdAt` / `updatedAt` | `Date` | Auto-managed via `timestamps: true` |

### 3. `order_db` → `orders` (`order-service/src/models/Order.js`)
| Field | Type | Rules / Defaults |
| :--- | :--- | :--- |
| `userId` | `String` | `required: true` (`x-user-id` from Gateway) |
| `productId` | `String` | `required: true` |
| `productName` | `String` | `required: true` (snapshot from `product-service`) |
| `quantity` | `Number` | `required: true`, `min: 1` |
| `unitPrice` | `Number` | `required: true` (snapshot from `product-service`) |
| `totalPrice` | `Number` | `required: true` (`unitPrice * quantity`) |
| `status` | `String` | `enum: ['PENDING', 'CONFIRMED', 'CANCELLED']`, `default: 'CONFIRMED'` |
| `createdAt` / `updatedAt` | `Date` | Auto-managed via `timestamps: true` |

### 4. Redis Queue Job → `order-notifications` (`order-service` → `notification-service`)
* **Queue Name:** `order-notifications`
* **Job Name:** `order-confirmed`
* **Job `data` Payload:**
  ```json
  {
    "orderId": "674b...",
    "userId": "674a...",
    "productName": "Gaming Mouse",
    "quantity": 2,
    "totalPrice": 7000
  }
  ```

### 5. `notification_db` → `notifications` (`notification-service/src/models/Notification.js`)
| Field | Type | Rules / Defaults |
| :--- | :--- | :--- |
| `orderId` | `String` | `required: true` |
| `userId` | `String` | `required: true` |
| `message` | `String` | `required: true` (`Order #<id> confirmed: <qty>x <name> (Total: Rs. <total>)`) |
| `status` | `String` | `default: 'SENT'` |
| `createdAt` / `updatedAt` | `Date` | Auto-managed via `timestamps: true` |

---

## 9. Environment Variables & Running Locally

Create a `.env` file inside each service folder using the templates below:

```ini
# api-gateway/.env
PORT=4000
JWT_SECRET=your_jwt_secret_here
AUTH_SERVICE_URL=http://127.0.0.1:4001
PRODUCT_SERVICE_URL=http://127.0.0.1:4002
ORDER_SERVICE_URL=http://127.0.0.1:4003
NOTIFICATION_SERVICE_URL=http://127.0.0.1:4004

# auth-service/.env
PORT=4001
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/auth_db?retryWrites=true&w=majority
JWT_SECRET=your_jwt_secret_here

# product-service/.env
PORT=4002
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/product_db?retryWrites=true&w=majority

# order-service/.env
PORT=4003
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/order_db?retryWrites=true&w=majority
PRODUCT_SERVICE_URL=http://127.0.0.1:4002
REDIS_URL=redis://default:<password>@<redis-host>:<port>

# notification-service/.env
PORT=4004
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/notification_db?retryWrites=true&w=majority
REDIS_URL=redis://default:<password>@<redis-host>:<port>
```

> **`JWT_SECRET`** must be identical in `api-gateway/.env` and `auth-service/.env`.  
> **`REDIS_URL`** must point to the same Redis instance in `order-service/.env` and `notification-service/.env`.

### Start All 5 Services
Open 5 terminals from the root folder and run:

```powershell
cd auth-service && npm run dev
cd product-service && npm run dev
cd order-service && npm run dev
cd notification-service && npm run dev
cd api-gateway && npm run dev
```

---

## 10. Ready-to-Paste Prompt for Interactive Visual Architecture Diagram

If you want to generate an **interactive, colorful visual diagram / simulator** from this `README.md` in Claude (or another AI tool), paste this `README.md` along with the prompt below:

> **Prompt:**  
> *"Using the exact architecture, ports, routes, middleware, MongoDB databases (`auth_db`, `product_db`, `order_db`, `notification_db`), synchronous HTTP calls, and asynchronous Redis BullMQ queue flows documented in this README, build an interactive, colorful single-page HTML/React visual explorer. Include:*
> 1. *A color-coded architecture map showing the Client, `api-gateway` (:4000 with Rate Limiter + JWT Middleware + Reverse Proxy), `auth-service` (:4001), `product-service` (:4002), `order-service` (:4003), `notification-service` (:4004 + BullMQ Worker), Redis (`order-notifications`), and all 4 MongoDB databases.*
> 2. *Interactive clickable flow buttons (Register/Login, Public GET Products, Protected POST Product, Place Order Happy Path, Place Order Out-of-Stock 400 Path, Downstream Service Down 503 Path, Fetch Notifications) that animate step-by-step packet movement, headers (`Authorization: Bearer`, `x-user-id`, `x-user-role`), sync vs. async paths, and live payload/database state inspection.*
> 3. *A clickable route & schema inspector panel for every microservice."*
