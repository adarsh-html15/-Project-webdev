const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_FILE = path.join(ROOT, 'data', 'store.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon'
};

const sessions = new Map();

function send(res, status, data, headers = {}) {
  const isBuffer = Buffer.isBuffer(data);
  const payload = isBuffer ? data : (typeof data === 'string' ? data : JSON.stringify(data));
  res.writeHead(status, {
    'Content-Type': headers['Content-Type'] || (isBuffer ? 'application/octet-stream' : 'application/json; charset=utf-8'),
    ...headers
  });
  res.end(payload);
}

function notFound(res) {
  send(res, 404, { error: 'Not found' });
}

function readData() {
  if (!fs.existsSync(DATA_FILE)) {
    return {
      users: [],
      providerProfiles: [],
      menus: [],
      subscriptions: [],
      orders: [],
      reviews: [],
      categories: [],
      cuisines: [],
      complaints: []
    };
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function writeData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function sanitizeUser(user) {
  const { passwordHash, ...safe } = user;
  return safe;
}

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    if (!['POST', 'PUT', 'PATCH'].includes(req.method)) {
      resolve({});
      return;
    }

    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (_err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function extractAuth(req, data) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token || !sessions.has(token)) return null;

  const userId = sessions.get(token);
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    sessions.delete(token);
    return null;
  }

  return { token, user };
}

function requireAuth(req, res, data) {
  const auth = extractAuth(req, data);
  if (!auth) {
    send(res, 401, { error: 'Unauthorized' });
    return null;
  }
  return auth;
}

function requireRole(res, auth, roles) {
  if (!roles.includes(auth.user.role)) {
    send(res, 403, { error: 'Forbidden' });
    return false;
  }
  return true;
}

function ensureProviderProfile(data, userId) {
  return data.providerProfiles.find((p) => p.userId === userId);
}

function money(n) {
  return Math.round(Number(n) * 100) / 100;
}

function routeMatch(pathname, template) {
  const a = pathname.split('/').filter(Boolean);
  const b = template.split('/').filter(Boolean);
  if (a.length !== b.length) return null;

  const params = {};
  for (let i = 0; i < b.length; i += 1) {
    if (b[i].startsWith(':')) {
      params[b[i].slice(1)] = decodeURIComponent(a[i]);
    } else if (a[i] !== b[i]) {
      return null;
    }
  }
  return params;
}

function serveStatic(req, res, pathname) {
  const routeMap = {
    '/': 'login.html',
    '/login': 'login.html',
    '/register': 'register.html',
    '/app': 'app.html'
  };

  const resolvedPath = routeMap[pathname] || pathname.replace(/^\/+/, '');
  let filePath = path.join(PUBLIC_DIR, resolvedPath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    send(res, 403, { error: 'Forbidden' });
    return true;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    const fallback = path.join(PUBLIC_DIR, 'index.html');
    if (!fs.existsSync(fallback)) {
      send(res, 404, 'Missing frontend', { 'Content-Type': 'text/plain; charset=utf-8' });
      return true;
    }
    const content = fs.readFileSync(fallback);
    send(res, 200, content, { 'Content-Type': 'text/html; charset=utf-8' });
    return true;
  }

  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const content = fs.readFileSync(filePath);
  send(res, 200, content, { 'Content-Type': type });
  return true;
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsed.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      send(res, 200, { ok: true, service: 'NESTBITE API (no dependencies)' });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/register') {
      const body = await parseBody(req);
      const { name, email, password, role = 'customer', city = '' } = body;
      if (!name || !email || !password) {
        send(res, 400, { error: 'name, email, password are required' });
        return;
      }
      if (!['customer', 'provider'].includes(role)) {
        send(res, 400, { error: 'role must be customer or provider' });
        return;
      }

      const data = readData();
      const exists = data.users.find((u) => u.email.toLowerCase() === String(email).toLowerCase());
      if (exists) {
        send(res, 409, { error: 'Email already registered' });
        return;
      }

      const user = {
        id: crypto.randomUUID(),
        name,
        email,
        passwordHash: hashPassword(password),
        role,
        city,
        createdAt: new Date().toISOString(),
        approved: role === 'provider' ? false : true
      };

      data.users.push(user);
      if (role === 'provider') {
        data.providerProfiles.push({
          id: crypto.randomUUID(),
          userId: user.id,
          displayName: `${name}'s Kitchen`,
          bio: 'Fresh homemade meals.',
          cuisines: [],
          mealTypes: ['Veg'],
          serviceArea: city ? [city] : [],
          deliverySlots: ['Lunch', 'Dinner'],
          plans: ['daily', 'weekly', 'monthly'],
          rating: 0,
          reviewCount: 0,
          isApproved: false,
          basePrice: 120
        });
      }

      writeData(data);
      send(res, 201, { user: sanitizeUser(user) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const body = await parseBody(req);
      const { email, password } = body;
      if (!email || !password) {
        send(res, 400, { error: 'email and password are required' });
        return;
      }

      const data = readData();
      const user = data.users.find((u) => u.email.toLowerCase() === String(email).toLowerCase());
      if (!user || user.passwordHash !== hashPassword(password)) {
        send(res, 401, { error: 'Invalid credentials' });
        return;
      }
      if (user.role === 'provider' && !user.approved) {
        send(res, 403, { error: 'Provider pending admin approval' });
        return;
      }

      const token = crypto.randomBytes(24).toString('hex');
      sessions.set(token, user.id);
      send(res, 200, { token, user: sanitizeUser(user) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      sessions.delete(auth.token);
      send(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/providers') {
      const data = readData();
      const mealType = parsed.searchParams.get('mealType');
      const cuisine = parsed.searchParams.get('cuisine');
      const plan = parsed.searchParams.get('plan');
      const city = parsed.searchParams.get('city');
      const q = parsed.searchParams.get('q');
      const maxPrice = parsed.searchParams.get('maxPrice');

      let providers = data.providerProfiles
        .filter((p) => p.isApproved)
        .map((p) => {
          const owner = data.users.find((u) => u.id === p.userId);
          const menus = data.menus.filter((m) => m.providerId === p.id && m.availability);
          return {
            ...p,
            ownerName: owner ? owner.name : 'Unknown',
            city: owner ? owner.city : '',
            menuPreview: menus.slice(0, 3)
          };
        });

      if (mealType) providers = providers.filter((p) => p.mealTypes.includes(mealType));
      if (cuisine) providers = providers.filter((p) => p.cuisines.includes(cuisine));
      if (plan) providers = providers.filter((p) => p.plans.includes(plan));
      if (city) providers = providers.filter((p) => p.serviceArea.includes(city) || p.city === city);
      if (maxPrice) providers = providers.filter((p) => Number(p.basePrice) <= Number(maxPrice));
      if (q) {
        const query = String(q).toLowerCase();
        providers = providers.filter(
          (p) =>
            p.displayName.toLowerCase().includes(query) ||
            p.ownerName.toLowerCase().includes(query) ||
            p.bio.toLowerCase().includes(query)
        );
      }

      send(res, 200, { providers });
      return;
    }

    const providerDetailParams = routeMatch(pathname, '/api/providers/:id');
    if (req.method === 'GET' && providerDetailParams) {
      const data = readData();
      const provider = data.providerProfiles.find((p) => p.id === providerDetailParams.id && p.isApproved);
      if (!provider) {
        send(res, 404, { error: 'Provider not found' });
        return;
      }
      const owner = data.users.find((u) => u.id === provider.userId);
      const menu = data.menus.filter((m) => m.providerId === provider.id);
      const reviews = data.reviews.filter((r) => r.providerId === provider.id);
      send(res, 200, {
        provider: {
          ...provider,
          ownerName: owner ? owner.name : 'Unknown',
          city: owner ? owner.city : ''
        },
        menu,
        reviews
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/orders') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['customer'])) return;

      const body = await parseBody(req);
      const { providerId, menuId, quantity = 1 } = body;
      const provider = data.providerProfiles.find((p) => p.id === providerId && p.isApproved);
      if (!provider) {
        send(res, 404, { error: 'Provider unavailable' });
        return;
      }
      const item = data.menus.find((m) => m.id === menuId && m.providerId === providerId && m.availability);
      if (!item) {
        send(res, 404, { error: 'Menu item unavailable' });
        return;
      }

      const order = {
        id: crypto.randomUUID(),
        userId: auth.user.id,
        providerId,
        menuId,
        quantity: Number(quantity),
        totalPrice: money(Number(item.price) * Number(quantity)),
        status: 'pending',
        createdAt: new Date().toISOString()
      };

      data.orders.push(order);
      writeData(data);
      send(res, 201, { order });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/orders/my') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['customer'])) return;

      const orders = data.orders
        .filter((o) => o.userId === auth.user.id)
        .map((o) => {
          const provider = data.providerProfiles.find((p) => p.id === o.providerId);
          const menu = data.menus.find((m) => m.id === o.menuId);
          return {
            ...o,
            providerName: provider ? provider.displayName : 'Unknown',
            dishName: menu ? menu.dishName : 'Unavailable'
          };
        });

      send(res, 200, { orders });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/subscriptions') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['customer'])) return;

      const body = await parseBody(req);
      const { providerId, planType, startDate, notes = '' } = body;
      if (!providerId || !planType || !startDate) {
        send(res, 400, { error: 'providerId, planType, startDate are required' });
        return;
      }

      const provider = data.providerProfiles.find((p) => p.id === providerId && p.isApproved);
      if (!provider) {
        send(res, 404, { error: 'Provider unavailable' });
        return;
      }
      if (!provider.plans.includes(planType)) {
        send(res, 400, { error: 'Selected plan is not supported by provider' });
        return;
      }

      const multiplier = planType === 'daily' ? 1 : planType === 'weekly' ? 7 : 30;
      const subscription = {
        id: crypto.randomUUID(),
        userId: auth.user.id,
        providerId,
        planType,
        startDate,
        notes,
        totalPrice: money(Number(provider.basePrice) * multiplier),
        status: 'pending',
        createdAt: new Date().toISOString()
      };

      data.subscriptions.push(subscription);
      writeData(data);
      send(res, 201, { subscription });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/subscriptions/my') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['customer'])) return;

      const subscriptions = data.subscriptions
        .filter((s) => s.userId === auth.user.id)
        .map((s) => {
          const provider = data.providerProfiles.find((p) => p.id === s.providerId);
          return {
            ...s,
            providerName: provider ? provider.displayName : 'Unknown'
          };
        });

      send(res, 200, { subscriptions });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/provider/dashboard') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['provider'])) return;

      const profile = ensureProviderProfile(data, auth.user.id);
      if (!profile) {
        send(res, 404, { error: 'Provider profile not found' });
        return;
      }

      const orders = data.orders.filter((o) => o.providerId === profile.id);
      const subscriptions = data.subscriptions.filter((s) => s.providerId === profile.id);
      const earnings = orders.reduce((sum, o) => sum + Number(o.totalPrice), 0);

      send(res, 200, {
        profile,
        stats: {
          totalOrders: orders.length,
          activeSubscriptions: subscriptions.filter((s) => s.status === 'accepted').length,
          pendingRequests: subscriptions.filter((s) => s.status === 'pending').length,
          earnings: money(earnings)
        }
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/provider/menu') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['provider'])) return;

      const profile = ensureProviderProfile(data, auth.user.id);
      if (!profile) {
        send(res, 404, { error: 'Provider profile not found' });
        return;
      }

      const body = await parseBody(req);
      const { dishName, mealType, cuisine, price, availability = true, deliveryTime } = body;
      if (!dishName || !mealType || !cuisine || !price || !deliveryTime) {
        send(res, 400, { error: 'dishName, mealType, cuisine, price, deliveryTime are required' });
        return;
      }

      const item = {
        id: crypto.randomUUID(),
        providerId: profile.id,
        dishName,
        mealType,
        cuisine,
        price: Number(price),
        availability: Boolean(availability),
        deliveryTime
      };

      data.menus.push(item);
      writeData(data);
      send(res, 201, { item });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/provider/requests') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['provider'])) return;

      const profile = ensureProviderProfile(data, auth.user.id);
      if (!profile) {
        send(res, 404, { error: 'Provider profile not found' });
        return;
      }

      const requests = data.subscriptions
        .filter((s) => s.providerId === profile.id)
        .map((s) => {
          const user = data.users.find((u) => u.id === s.userId);
          return {
            ...s,
            customerName: user ? user.name : 'Unknown'
          };
        });

      send(res, 200, { requests });
      return;
    }

    const providerRequestParams = routeMatch(pathname, '/api/provider/requests/:id');
    if (req.method === 'PATCH' && providerRequestParams) {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['provider'])) return;

      const profile = ensureProviderProfile(data, auth.user.id);
      if (!profile) {
        send(res, 404, { error: 'Provider profile not found' });
        return;
      }

      const body = await parseBody(req);
      const status = body.status;
      if (!['accepted', 'rejected'].includes(status)) {
        send(res, 400, { error: 'status must be accepted or rejected' });
        return;
      }

      const request = data.subscriptions.find((s) => s.id === providerRequestParams.id && s.providerId === profile.id);
      if (!request) {
        send(res, 404, { error: 'Subscription request not found' });
        return;
      }

      request.status = status;
      writeData(data);
      send(res, 200, { request });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/admin/users') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['admin'])) return;

      const role = parsed.searchParams.get('role');
      let users = data.users.map(sanitizeUser);
      if (role) users = users.filter((u) => u.role === role);
      send(res, 200, { users });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/admin/providers/pending') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['admin'])) return;

      const pending = data.providerProfiles
        .filter((p) => !p.isApproved)
        .map((p) => {
          const user = data.users.find((u) => u.id === p.userId);
          return {
            ...p,
            ownerName: user ? user.name : 'Unknown',
            ownerEmail: user ? user.email : 'Unknown'
          };
        });

      send(res, 200, { pending });
      return;
    }

    const providerApproveParams = routeMatch(pathname, '/api/admin/providers/:id/approve');
    if (req.method === 'PATCH' && providerApproveParams) {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;
      if (!requireRole(res, auth, ['admin'])) return;

      const profile = data.providerProfiles.find((p) => p.id === providerApproveParams.id);
      if (!profile) {
        send(res, 404, { error: 'Provider not found' });
        return;
      }

      profile.isApproved = true;
      const user = data.users.find((u) => u.id === profile.userId);
      if (user) user.approved = true;

      writeData(data);
      send(res, 200, { profile });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/complaints') {
      const data = readData();
      const auth = requireAuth(req, res, data);
      if (!auth) return;

      const body = await parseBody(req);
      const { title, description } = body;
      if (!title || !description) {
        send(res, 400, { error: 'title and description are required' });
        return;
      }

      const complaint = {
        id: crypto.randomUUID(),
        userId: auth.user.id,
        title,
        description,
        status: 'open',
        createdAt: new Date().toISOString()
      };
      data.complaints.push(complaint);
      writeData(data);
      send(res, 201, { complaint });
      return;
    }

    if (pathname.startsWith('/api/')) {
      notFound(res);
      return;
    }

    serveStatic(req, res, pathname);
  } catch (err) {
    send(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`NESTBITE running at http://${HOST}:${PORT}`);
});
