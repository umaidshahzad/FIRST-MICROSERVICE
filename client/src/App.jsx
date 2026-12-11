import { Fragment, useCallback, useEffect, useState } from 'react';
import api from './api';
import './App.css';

const STEP_LABELS = {
  '1_ORDER_PENDING': { label: 'PENDING', tone: '' },
  '2_STOCK_DEDUCTED': { label: 'DEDUCTED', tone: '' },
  '2_STOCK_FAILED': { label: 'STOCK_FAILED', tone: 'step-danger' },
  '3_PAYMENT_SUCCEEDED': { label: 'PAID', tone: '' },
  '3_PAYMENT_FAILED': { label: 'FAILED', tone: 'step-danger' },
  '4_ORDER_CONFIRMED': { label: 'CONFIRMED', tone: 'step-success' },
  COMPENSATE_STOCK_RESTORED: { label: 'RESTORED', tone: '' },
  COMPENSATE_STOCK_FAILED_NEEDS_REVIEW: { label: 'ROLLBACK_ERR', tone: 'step-danger' },
  COMPENSATE_ORDER_CANCELLED: { label: 'CANCELLED', tone: 'step-danger' },
  ORDER_CANCELLED: { label: 'CANCELLED', tone: 'step-danger' },
};

function formatRelativeTime(iso) {
  if (!iso) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(iso).toLocaleDateString();
}

function formatPrice(val) {
  return `Rs. ${Number(val || 0).toLocaleString('en-IN')}`;
}

export default function App() {
  // Layout & modal states
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeNav, setActiveNav] = useState('catalog');
  const [notifTab, setNotifTab] = useState('sent');
  const [showAddModal, setShowAddModal] = useState(false);

  // Health & telemetry
  const [health, setHealth] = useState(null);
  const [lastTrace, setLastTrace] = useState({
    action: 'GET /api/products',
    correlationId: '-',
    cache: '-',
    replayed: false,
    status: '-',
  });
  const [banner, setBanner] = useState(null);

  // Auth state
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('user');
    return saved ? JSON.parse(saved) : null;
  });
  const [isRegisterMode, setIsRegisterMode] = useState(false);
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });

  // Data state
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [dlqJobs, setDlqJobs] = useState([]);
  const [productForm, setProductForm] = useState({
    name: '',
    category: 'Electronics',
    price: '6500',
    stock: '15',
  });

  // Idempotency key, search & action lock
  const [demoIdempotencyKey, setDemoIdempotencyKey] = useState('ui-demo-key-1');
  const [searchQuery, setSearchQuery] = useState('');
  const [busy, setBusy] = useState(false);

  const captureTrace = useCallback((action, resOrErr) => {
    const headers = resOrErr?.headers || resOrErr?.response?.headers || {};
    const status = resOrErr?.status || resOrErr?.response?.status || 'ERR';
    setLastTrace({
      action,
      correlationId: headers['x-correlation-id'] || '-',
      cache: headers['x-cache'] || '-',
      replayed: headers['x-idempotent-replay'] === 'true',
      status,
    });
  }, []);

  const showBanner = useCallback((type, text) => {
    setBanner({ type, text });
  }, []);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await api.get('/health/all');
      setHealth(res.data);
    } catch (err) {
      if (err.response?.data) {
        setHealth(err.response.data);
      } else {
        setHealth({ gateway: 'DOWN', overall: 'DOWN', services: [] });
      }
    }
  }, []);

  const fetchProducts = useCallback(
    async (silent = false) => {
      try {
        const url = silent === true ? '/api/products?fresh=true' : '/api/products';
        const res = await api.get(url);
        setProducts(res.data);
        if (silent !== true) captureTrace('GET /api/products', res);
      } catch (err) {
        if (silent !== true) {
          captureTrace('GET /api/products', err);
          showBanner('error', err.response?.data?.message || 'Failed to load products');
        }
      }
    },
    [captureTrace, showBanner]
  );

  const fetchUserData = useCallback(async () => {
    if (!localStorage.getItem('token')) return;
    const [ordersRes, notifRes, dlqRes] = await Promise.allSettled([
      api.get('/api/orders'),
      api.get('/api/notifications'),
      api.get('/api/notifications/dlq'),
    ]);
    if (ordersRes.status === 'fulfilled') setOrders(ordersRes.value.data);
    if (notifRes.status === 'fulfilled') setNotifications(notifRes.value.data);
    if (dlqRes.status === 'fulfilled') setDlqJobs(dlqRes.value.data?.jobs || []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadInitial() {
      await Promise.all([
        fetchHealth(),
        fetchProducts(),
        user ? fetchUserData() : Promise.resolve(),
      ]);
      if (cancelled) return;
    }
    loadInitial();
    return () => {
      cancelled = true;
    };
  }, [user, fetchHealth, fetchProducts, fetchUserData]);

  async function handleAuthSubmit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setBanner(null);
    try {
      if (isRegisterMode) {
        const res = await api.post('/api/auth/register', authForm);
        captureTrace('POST /api/auth/register', res);
        showBanner('success', 'Account registered — sign in to manage products and orders.');
        setIsRegisterMode(false);
      } else {
        const res = await api.post('/api/auth/login', {
          email: authForm.email,
          password: authForm.password,
        });
        captureTrace('POST /api/auth/login', res);
        localStorage.setItem('token', res.data.token);
        localStorage.setItem('user', JSON.stringify(res.data.user));
        setUser(res.data.user);
        setAuthForm({ name: '', email: '', password: '' });
        showBanner('success', `Signed in as ${res.data.user.name}.`);
      }
    } catch (err) {
      captureTrace('POST /api/auth', err);
      showBanner('error', err.response?.data?.message || 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

  function handleLogout() {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setUser(null);
    setOrders([]);
    setNotifications([]);
    setDlqJobs([]);
    showBanner('success', 'Signed out.');
  }

  async function handleCreateProduct(e) {
    e.preventDefault();
    if (!user) {
      showBanner('error', 'Please sign in first to add products.');
      return;
    }
    if (busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await api.post('/api/products', {
        name: productForm.name.trim(),
        category: productForm.category.trim() || 'General',
        price: Number(productForm.price),
        stock: Number(productForm.stock),
      });
      captureTrace('POST /api/products', res);
      setShowAddModal(false);
      setProductForm({ name: '', category: 'Electronics', price: '6500', stock: '15' });
      showBanner('success', `Product "${res.data.name}" added — Redis catalog cache invalidated.`);
      await fetchProducts(true);
    } catch (err) {
      captureTrace('POST /api/products', err);
      showBanner('error', err.response?.data?.message || 'Could not create product');
    } finally {
      setBusy(false);
    }
  }

  async function handleOrder(productId, { simulatePaymentFail = false, useIdempotency = false } = {}) {
    if (!user) {
      showBanner('error', 'Please sign in first to place an order.');
      return;
    }
    if (busy) return;
    setBusy(true);
    setBanner(null);

    const headers = {};
    if (useIdempotency && demoIdempotencyKey.trim()) {
      headers['Idempotency-Key'] = demoIdempotencyKey.trim();
    }

    try {
      const res = await api.post(
        '/api/orders',
        { productId, quantity: 1, simulatePaymentFail },
        { headers }
      );
      captureTrace('POST /api/orders', res);

      if (res.data.replayed) {
        showBanner(
          'warning',
          `Idempotent replay for key "${demoIdempotencyKey.trim()}" — duplicate order blocked.`
        );
      } else {
        showBanner('success', 'Order confirmed — stock updated and async notification queued.');
      }

      await Promise.all([fetchProducts(true), fetchUserData()]);
      setTimeout(fetchUserData, 2200);
    } catch (err) {
      captureTrace('POST /api/orders', err);
      showBanner('error', err.response?.data?.message || 'Order failed');
      await Promise.all([fetchProducts(true), fetchUserData()]);
    } finally {
      setBusy(false);
    }
  }

  function handleCopyTrace() {
    if (!lastTrace.correlationId || lastTrace.correlationId === '-') return;
    navigator.clipboard?.writeText(lastTrace.correlationId).catch(() => {});
    showBanner('success', `Copied trace ID ${lastTrace.correlationId.slice(0, 8)} to clipboard.`);
  }

  function handleNavClick(sectionId) {
    setActiveNav(sectionId);
    setSidebarOpen(false);
    document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
  }

  const shortTrace =
    lastTrace.correlationId && lastTrace.correlationId !== '-'
      ? lastTrace.correlationId.slice(0, 8)
      : '--------';

  const statusTone =
    lastTrace.status === 201 || (lastTrace.status === 200 && !lastTrace.replayed)
      ? 'dot-success'
      : lastTrace.replayed
        ? 'dot-warning'
        : lastTrace.status === '-'
          ? 'dot-muted'
          : 'dot-danger';

  const serviceList = health?.services?.length
    ? health.services
    : [
        { service: 'auth-service', status: '...', latencyMs: null },
        { service: 'product-service', status: '...', latencyMs: null },
        { service: 'order-service', status: '...', latencyMs: null },
        { service: 'notification-service', status: '...', latencyMs: null },
      ];

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredProducts = normalizedQuery
    ? products.filter(
        (p) =>
          p.name?.toLowerCase().includes(normalizedQuery) ||
          p.category?.toLowerCase().includes(normalizedQuery)
      )
    : products;

  return (
    <div className="app-shell">
      {sidebarOpen && (
        <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} aria-hidden="true" />
      )}

      {/* 1. LEFT SIDEBAR */}
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div>
          <div className="sidebar-brand">
            <div className="brand-lockup">
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <rect x="2" y="2" width="7" height="7" rx="1.5" fill="currentColor" />
                <rect x="11" y="2" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="2" y="11" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
                <rect x="11" y="11" width="7" height="7" rx="1.5" fill="currentColor" />
              </svg>
              <div className="brand-text">
                <span className="brand-name">ShopMesh</span>
                <span className="brand-meta">v1.0 · Gateway :4000</span>
              </div>
            </div>
            <button
              type="button"
              className="icon-btn mobile-only"
              aria-label="Close navigation"
              onClick={() => setSidebarOpen(false)}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>

          <nav aria-label="Primary navigation" className="sidebar-nav">
            <button
              type="button"
              className={`nav-item ${activeNav === 'catalog' ? 'active' : ''}`}
              onClick={() => handleNavClick('catalog')}
            >
              <span className="nav-item-left">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="2" width="5" height="5" rx="1" />
                  <rect x="9" y="2" width="5" height="5" rx="1" />
                  <rect x="2" y="9" width="5" height="5" rx="1" />
                  <rect x="9" y="9" width="5" height="5" rx="1" />
                </svg>
                <span>Catalog &amp; Checkout</span>
              </span>
              <span className="nav-count tabular">{products.length}</span>
            </button>

            <button
              type="button"
              className={`nav-item ${activeNav === 'orders' ? 'active' : ''}`}
              onClick={() => handleNavClick('orders')}
            >
              <span className="nav-item-left">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 4h10M3 8h10M3 12h6" />
                </svg>
                <span>Orders &amp; Saga Log</span>
              </span>
              <span className="nav-count tabular">{orders.length}</span>
            </button>

            <button
              type="button"
              className={`nav-item ${activeNav === 'notifications' ? 'active' : ''}`}
              onClick={() => handleNavClick('notifications')}
            >
              <span className="nav-item-left">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 6a4 4 0 1 0-8 0c0 4-1.5 5-1.5 5h11S12 10 12 6z" />
                  <path d="M6.8 13a1.3 1.3 0 0 0 2.4 0" />
                </svg>
                <span>Notifications &amp; DLQ</span>
              </span>
              <span className="nav-count tabular">{notifications.length}</span>
            </button>
          </nav>
        </div>

        <div className="sidebar-bottom">
          {/* Service Health */}
          <section aria-label="Service Health" className="health-section">
            <div className="health-header">
              <h2 className="overline-label">Service Health</h2>
              <button
                type="button"
                className="icon-btn"
                onClick={fetchHealth}
                aria-label="Refresh service health"
                title="Refresh service health"
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7" />
                  <path d="M13.5 2.5v2.8h-2.8" />
                </svg>
              </button>
            </div>
            <ul className="health-list">
              <li className="health-row">
                <span className="health-name">
                  <span className={`dot ${health?.gateway === 'UP' ? 'dot-success' : 'dot-danger'}`} />
                  <span>api-gateway</span>
                </span>
                <span className={`health-val tabular ${health?.gateway === 'UP' ? 'up' : 'down'}`}>
                  {health?.gateway || '...'}
                </span>
              </li>
              {serviceList.map((s) => {
                const isUp = s.status === 'UP';
                const label = s.service === 'notification-service' ? 'notification-svc' : s.service;
                return (
                  <li key={s.service} className="health-row">
                    <span className="health-name">
                      <span className={`dot ${isUp ? 'dot-success' : s.status === '...' ? 'dot-muted' : 'dot-danger'}`} />
                      <span>{label}</span>
                    </span>
                    <span className={`health-val tabular ${isUp ? '' : s.status === '...' ? '' : 'down'}`}>
                      {isUp && s.latencyMs !== null ? `${s.latencyMs}ms` : s.status}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* User Footer */}
          <div className="sidebar-user">
            {user ? (
              <>
                <div className="user-info">
                  <div className="user-avatar">{(user.name || 'U')[0].toUpperCase()}</div>
                  <div className="user-meta">
                    <span className="user-name">{user.name}</span>
                    <span className="user-email">{user.email}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={handleLogout}
                  aria-label="Sign out"
                  title="Sign out"
                >
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M6 14H3.5A1.5 1.5 0 0 1 2 12.5v-9A1.5 1.5 0 0 1 3.5 2H6" />
                    <path d="M10.5 11.5L14 8l-3.5-3.5" />
                    <path d="M14 8H6" />
                  </svg>
                </button>
              </>
            ) : (
              <span className="user-email">Not signed in</span>
            )}
          </div>
        </div>
      </aside>

      {/* 2. MAIN COLUMN */}
      <div className="main-col">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-only"
              aria-label="Open navigation"
              onClick={() => setSidebarOpen(true)}
            >
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M3 5h12M3 9h12M3 13h12" />
              </svg>
            </button>
            <h1 className="page-title">Product Catalog</h1>
          </div>

          <div className="topbar-right">
            <div className="telemetry-inline tabular">
              <span className="telemetry-item">
                <span className={`dot ${statusTone}`} />
                <span>
                  {lastTrace.action} · {lastTrace.status}
                </span>
              </span>
              <span className="telemetry-sep" aria-hidden="true" />
              <span>
                Cache:{' '}
                <span
                  className={
                    lastTrace.replayed
                      ? 'text-warning'
                      : lastTrace.cache === 'HIT'
                        ? 'text-success'
                        : lastTrace.cache === 'MISS'
                          ? 'text-warning'
                          : ''
                  }
                >
                  {lastTrace.replayed ? 'REPLAY' : lastTrace.cache}
                </span>
              </span>
              <span className="telemetry-sep" aria-hidden="true" />
              <span className="telemetry-item">
                <span>Trace: {shortTrace}</span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={handleCopyTrace}
                  aria-label="Copy trace ID"
                  title="Copy full Correlation ID"
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="5" y="5" width="9" height="9" rx="1.5" />
                    <path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" />
                  </svg>
                </button>
              </span>
            </div>

            {user && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => setShowAddModal(true)}
                disabled={busy}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
                  <path d="M8 3v10M3 8h10" />
                </svg>
                <span>Add Product</span>
              </button>
            )}
          </div>
        </header>

        {/* 3. MAIN WORKSPACE */}
        <main className="workspace">
          <div className="workspace-inner">
            {banner && (
              <div className={`status-toast ${banner.type}`} role="status">
                <div className="toast-left">
                  <span
                    className={`dot ${
                      banner.type === 'success'
                        ? 'dot-success'
                        : banner.type === 'warning'
                          ? 'dot-warning'
                          : 'dot-danger'
                    }`}
                  />
                  <p className="toast-msg">{banner.text}</p>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setBanner(null)}
                  aria-label="Dismiss notification"
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <path d="M4 4l8 8M12 4l-8 8" />
                  </svg>
                </button>
              </div>
            )}

            {/* Toolbar Row */}
            <div className="toolbar-row">
              <div className="key-control">
                <div className="search-wrap">
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="search-icon"
                    aria-hidden="true"
                  >
                    <circle cx="7" cy="7" r="4.5" />
                    <path d="M10.5 10.5L14 14" />
                  </svg>
                  <input
                    type="search"
                    aria-label="Search products"
                    className="input-field search-input"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search products by name or category..."
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      className="icon-btn search-clear"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                    >
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                        <path d="M4 4l8 8M12 4l-8 8" />
                      </svg>
                    </button>
                  )}
                </div>
                {normalizedQuery && (
                  <span className="search-count tabular">
                    {filteredProducts.length}/{products.length}
                  </span>
                )}
              </div>

              <div className="toolbar-controls">
                <div className="key-control">
                  <label htmlFor="idempotency-key-input" className="key-label">
                    Idempotency Key
                  </label>
                  <input
                    id="idempotency-key-input"
                    type="text"
                    className="input-field input-key"
                    value={demoIdempotencyKey}
                    onChange={(e) => setDemoIdempotencyKey(e.target.value)}
                    placeholder="ui-demo-key-1"
                  />
                </div>
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  onClick={() => fetchProducts(false)}
                  disabled={busy}
                >
                  Refresh Cache
                </button>
              </div>
            </div>

            {/* Auth Card when Logged Out */}
            {!user && (
              <section className="auth-card" aria-label="Authentication">
                <div className="auth-header">
                  <div>
                    <h2 className="auth-title">
                      {isRegisterMode ? 'Create an Account' : 'Sign in to ShopMesh'}
                    </h2>
                    <p className="auth-subtitle">
                      Sign in via auth-service (:4001) to add products, place orders, and view Saga logs.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={() => setIsRegisterMode(!isRegisterMode)}
                  >
                    {isRegisterMode ? 'Have an account? Sign in' : 'Create account'}
                  </button>
                </div>
                <form onSubmit={handleAuthSubmit} className="auth-form">
                  {isRegisterMode && (
                    <label className="field-group">
                      <span className="field-label">Name</span>
                      <input
                        className="input-field"
                        placeholder="Umaid"
                        value={authForm.name}
                        onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                        required
                      />
                    </label>
                  )}
                  <label className="field-group">
                    <span className="field-label">Email</span>
                    <input
                      type="email"
                      className="input-field"
                      placeholder="umaid@test.com"
                      value={authForm.email}
                      onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                      required
                    />
                  </label>
                  <label className="field-group">
                    <span className="field-label">Password</span>
                    <input
                      type="password"
                      className="input-field"
                      placeholder="••••••••"
                      value={authForm.password}
                      onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                      required
                    />
                  </label>
                  <button type="submit" className="btn-primary" disabled={busy}>
                    {busy ? 'Working...' : isRegisterMode ? 'Register' : 'Sign in'}
                  </button>
                </form>
              </section>
            )}

            {/* Product Catalog Grid */}
            <section id="catalog" aria-label="Product Catalog">
              {products.length === 0 ? (
                <div className="empty-state">
                  No products found yet. Sign in and click <strong>Add Product</strong> to create one.
                </div>
              ) : filteredProducts.length === 0 ? (
                <div className="empty-state">
                  <p style={{ margin: '0 0 12px' }}>
                    No products match <strong>&quot;{searchQuery.trim()}&quot;</strong>.
                  </p>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={() => setSearchQuery('')}
                  >
                    Clear search
                  </button>
                </div>
              ) : (
                <div className="product-grid">
                  {filteredProducts.map((p) => {
                    const stockDot =
                      p.stock === 0 ? 'dot-danger' : p.stock <= 4 ? 'dot-warning' : 'dot-success';
                    return (
                      <article key={p._id} className="product-card">
                        <header className="product-head">
                          <div className="product-meta-row">
                            <span className="overline-label">{p.category || 'GENERAL'}</span>
                            <span className="stock-pill tabular">
                              <span className={`dot ${stockDot}`} />
                              <span>{p.stock} in stock</span>
                            </span>
                          </div>
                          <h2 className="product-title">{p.name}</h2>
                          <p className="product-price tabular">{formatPrice(p.price)}</p>
                        </header>
                        <footer className="product-actions">
                          <button
                            type="button"
                            className="btn-primary"
                            disabled={busy || p.stock < 1}
                            onClick={() => handleOrder(p._id)}
                          >
                            Buy 1
                          </button>
                          <button
                            type="button"
                            className="btn-danger-outline"
                            disabled={busy || p.stock < 1}
                            onClick={() => handleOrder(p._id, { simulatePaymentFail: true })}
                            title="Places an order with simulated bank failure to trigger automatic Saga restock"
                          >
                            Fail Payment
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={busy || p.stock < 1}
                            onClick={() => handleOrder(p._id, { useIdempotency: true })}
                            title="Sends Idempotency-Key header to prevent duplicate charges on double-click"
                          >
                            Buy w/ Key
                          </button>
                        </footer>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Bottom Two-Column Split: Orders & Saga Trace + Async Notifications & DLQ */}
            {user && (
              <section className="bottom-split">
                {/* Left: Orders */}
                <article id="orders" className="panel-card">
                  <header className="panel-header">
                    <h2 className="panel-title">Recent Orders &amp; Saga Trace</h2>
                    <div className="panel-meta tabular">
                      <span>order-service · {orders.length} total</span>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={fetchUserData}
                        aria-label="Refresh orders"
                        title="Refresh orders"
                      >
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7" />
                          <path d="M13.5 2.5v2.8h-2.8" />
                        </svg>
                      </button>
                    </div>
                  </header>

                  <div className="panel-list">
                    {orders.length === 0 ? (
                      <p className="panel-empty">No orders yet. Click Buy 1 on any product above.</p>
                    ) : (
                      orders.map((o) => {
                        const statusClass =
                          o.status === 'CONFIRMED'
                            ? 'confirmed'
                            : o.status === 'CANCELLED'
                              ? 'cancelled'
                              : 'pending';
                        const statusDot =
                          o.status === 'CONFIRMED'
                            ? 'dot-success'
                            : o.status === 'CANCELLED'
                              ? 'dot-danger'
                              : 'dot-warning';
                        const statusLabel =
                          o.status === 'CONFIRMED'
                            ? 'Confirmed'
                            : o.status === 'CANCELLED'
                              ? 'Cancelled'
                              : 'Pending';

                        return (
                          <div key={o._id} className="order-row">
                            <div className="order-top">
                              <div className="order-title-group">
                                <span className="order-summary tabular">
                                  {o.quantity}x {o.productName} · {formatPrice(o.totalPrice)}
                                </span>
                                <span className="order-id tabular">#{o._id.slice(-6)}</span>
                              </div>
                              <span className={`order-status ${statusClass}`}>
                                <span className={`dot ${statusDot}`} />
                                <span>{statusLabel}</span>
                              </span>
                            </div>

                            {o.failureReason && <p className="order-reason">{o.failureReason}</p>}

                            {o.sagaSteps?.length > 0 && (
                              <div className="saga-stepper">
                                {o.sagaSteps.map((step, idx) => {
                                  const meta = STEP_LABELS[step] || { label: step, tone: '' };
                                  return (
                                    <Fragment key={`${o._id}-${idx}`}>
                                      {idx > 0 && (
                                        <span className="saga-arrow" aria-hidden="true">
                                          →
                                        </span>
                                      )}
                                      <span className={`saga-step ${meta.tone}`}>{meta.label}</span>
                                    </Fragment>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </article>

                {/* Right: Notifications & DLQ */}
                <article id="notifications" className="panel-card">
                  <header className="panel-header-tabbed">
                    <div className="panel-title-row">
                      <h2 className="panel-title">Async Notifications</h2>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={fetchUserData}
                        aria-label="Refresh notifications"
                        title="Refresh notifications & DLQ"
                      >
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7" />
                          <path d="M13.5 2.5v2.8h-2.8" />
                        </svg>
                      </button>
                    </div>

                    <div role="tablist" aria-label="Notification queues" className="tab-list">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={notifTab === 'sent'}
                        className={`tab-btn tabular ${notifTab === 'sent' ? 'active' : ''}`}
                        onClick={() => setNotifTab('sent')}
                      >
                        Sent ({notifications.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={notifTab === 'dlq'}
                        className={`tab-btn tabular ${notifTab === 'dlq' ? 'active' : ''}`}
                        onClick={() => setNotifTab('dlq')}
                      >
                        Dead Letter Queue ({dlqJobs.length})
                      </button>
                    </div>
                  </header>

                  <div className="panel-list">
                    {notifTab === 'sent' ? (
                      notifications.length === 0 ? (
                        <p className="panel-empty">No alerts dispatched yet.</p>
                      ) : (
                        notifications.map((n) => (
                          <div key={n._id} className="notif-row">
                            <div className="notif-body">
                              <p className="notif-text">{n.message}</p>
                              <span className="notif-meta tabular">
                                {formatRelativeTime(n.createdAt)} · BullMQ order-notifications
                              </span>
                            </div>
                            <span className="notif-tag">
                              <span className="dot dot-success" />
                              <span>Sent</span>
                            </span>
                          </div>
                        ))
                      )
                    ) : dlqJobs.length === 0 ? (
                      <p className="panel-empty">
                        No dead-letter jobs. Order a product named &quot;FAIL ...&quot; to test DLQ routing.
                      </p>
                    ) : (
                      dlqJobs.map((job) => (
                        <div key={job.dlqJobId} className="notif-row">
                          <div className="notif-body">
                            <p className="notif-text">
                              {job.failedReason || 'Notification delivery failed'} (
                              {job.payload?.productName || 'Order'} #{job.payload?.orderId?.slice(-6)})
                            </p>
                            <span className="notif-meta danger tabular">
                              {formatRelativeTime(job.failedAt)} · order-notifications-dlq
                            </span>
                          </div>
                          <span className="notif-tag text-danger">
                            <span className="dot dot-danger" />
                            <span>Failed</span>
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </article>
              </section>
            )}
          </div>
        </main>
      </div>

      {/* Add Product Modal */}
      {showAddModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-product-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAddModal(false);
          }}
        >
          <div className="modal-card">
            <div className="modal-header">
              <h2 id="add-product-title" className="panel-title">
                Add Product
              </h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowAddModal(false)}
                aria-label="Close modal"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>
            </div>
            <form onSubmit={handleCreateProduct} className="modal-form">
              <label className="field-group">
                <span className="field-label">Product Name</span>
                <input
                  type="text"
                  className="input-field"
                  required
                  placeholder="e.g. Studio Condenser Mic"
                  value={productForm.name}
                  onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Category</span>
                <input
                  type="text"
                  className="input-field"
                  required
                  value={productForm.category}
                  onChange={(e) => setProductForm({ ...productForm, category: e.target.value })}
                />
              </label>
              <div className="field-grid-2">
                <label className="field-group">
                  <span className="field-label">Price (Rs.)</span>
                  <input
                    type="number"
                    className="input-field mono"
                    required
                    min="1"
                    value={productForm.price}
                    onChange={(e) => setProductForm({ ...productForm, price: e.target.value })}
                  />
                </label>
                <label className="field-group">
                  <span className="field-label">Stock</span>
                  <input
                    type="number"
                    className="input-field mono"
                    required
                    min="0"
                    value={productForm.stock}
                    onChange={(e) => setProductForm({ ...productForm, stock: e.target.value })}
                  />
                </label>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowAddModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={busy}>
                  {busy ? 'Saving...' : 'Save Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
