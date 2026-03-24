import { getStore } from '@netlify/blobs'
import crypto from 'node:crypto'

const SECRET = Netlify.env.get('SESSION_SECRET') || 'nestbite-demo-secret-2026'

const SEED_DATA = {
  users: [
    {
      id: 'u-admin-1',
      name: 'System Admin',
      email: 'admin@nestbite.local',
      passwordHash: 'ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f',
      role: 'admin',
      city: 'Bangalore',
      createdAt: '2026-03-02T00:00:00.000Z',
      approved: true
    },
    {
      id: 'u-customer-1',
      name: 'Priya Sharma',
      email: 'user@nestbite.local',
      passwordHash: 'ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f',
      role: 'customer',
      city: 'Bangalore',
      createdAt: '2026-03-02T00:00:00.000Z',
      approved: true
    },
    {
      id: 'u-provider-1',
      name: 'Anita Rao',
      email: 'cook@nestbite.local',
      passwordHash: 'ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f',
      role: 'provider',
      city: 'Bangalore',
      createdAt: '2026-03-02T00:00:00.000Z',
      approved: true
    }
  ],
  providerProfiles: [
    {
      id: 'p-1',
      userId: 'u-provider-1',
      displayName: "Anita's Kitchen",
      bio: 'Fresh homemade South Indian meals with daily rotating menu.',
      cuisines: ['South Indian', 'North Indian'],
      mealTypes: ['Veg', 'Non-Veg'],
      serviceArea: ['Bangalore'],
      deliverySlots: ['Lunch', 'Dinner'],
      plans: ['daily', 'weekly', 'monthly'],
      rating: 4.7,
      reviewCount: 2,
      isApproved: true,
      basePrice: 120
    }
  ],
  menus: [
    { id: 'm-1', providerId: 'p-1', dishName: 'Veg Thali', mealType: 'Veg', cuisine: 'North Indian', price: 120, availability: true, deliveryTime: '12:30 PM' },
    { id: 'm-2', providerId: 'p-1', dishName: 'Chicken Curry Meal', mealType: 'Non-Veg', cuisine: 'South Indian', price: 160, availability: true, deliveryTime: '8:00 PM' },
    { id: 'm-3', providerId: 'p-1', dishName: 'Biryani', mealType: 'Veg', cuisine: 'North Indian', price: 123, availability: true, deliveryTime: '12:00 PM' }
  ],
  subscriptions: [],
  orders: [],
  reviews: [
    { id: 'r-1', providerId: 'p-1', userId: 'u-customer-1', rating: 5, comment: 'Tasty food and on-time delivery.', createdAt: '2026-03-02T00:00:00.000Z' },
    { id: 'r-2', providerId: 'p-1', userId: 'u-customer-1', rating: 4, comment: 'Good quantity and hygienic packaging.', createdAt: '2026-03-02T00:00:00.000Z' }
  ],
  categories: ['Tiffin', 'Homemade Meals', 'Special Diet'],
  cuisines: ['South Indian', 'North Indian', 'Bengali', 'Punjabi'],
  complaints: []
}

function json(data, status = 200) {
  return Response.json(data, { status })
}

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex')
}

function sanitizeUser(user) {
  const { passwordHash, ...safe } = user
  return safe
}

function createToken(userId) {
  const payload = JSON.stringify({ sub: userId, iat: Date.now() })
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('hex')
  return Buffer.from(payload).toString('base64url') + '.' + sig
}

function verifyToken(token) {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  try {
    const [b64, sig] = parts
    const payload = Buffer.from(b64, 'base64url').toString()
    const expected = crypto.createHmac('sha256', SECRET).update(payload).digest('hex')
    if (sig !== expected) return null
    return JSON.parse(payload)
  } catch {
    return null
  }
}

function routeMatch(pathname, template) {
  const a = pathname.split('/').filter(Boolean)
  const b = template.split('/').filter(Boolean)
  if (a.length !== b.length) return null
  const params = {}
  for (let i = 0; i < b.length; i++) {
    if (b[i].startsWith(':')) {
      params[b[i].slice(1)] = decodeURIComponent(a[i])
    } else if (a[i] !== b[i]) {
      return null
    }
  }
  return params
}

function money(n) {
  return Math.round(Number(n) * 100) / 100
}

async function getData() {
  const store = getStore({ name: 'nestbite', consistency: 'strong' })
  let data = await store.get('store', { type: 'json' })
  if (!data) {
    data = SEED_DATA
    await store.setJSON('store', data)
  }
  return { store, data }
}

async function saveData(store, data) {
  await store.setJSON('store', data)
}

function getAuth(req, data) {
  const authHeader = req.headers.get('authorization') || ''
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null
  if (!token) return null
  const decoded = verifyToken(token)
  if (!decoded) return null
  const user = data.users.find(u => u.id === decoded.sub)
  if (!user) return null
  return { token, user }
}

export default async (req) => {
  const url = new URL(req.url)
  const pathname = url.pathname
  const method = req.method

  try {
    // Health
    if (method === 'GET' && pathname === '/api/health') {
      return json({ ok: true, service: 'NESTBITE API' })
    }

    // Register
    if (method === 'POST' && pathname === '/api/auth/register') {
      const body = await req.json()
      const { name, email, password, role = 'customer', city = '' } = body
      if (!name || !email || !password) {
        return json({ error: 'name, email, password are required' }, 400)
      }
      if (!['customer', 'provider'].includes(role)) {
        return json({ error: 'role must be customer or provider' }, 400)
      }

      const { store, data } = await getData()
      if (data.users.find(u => u.email.toLowerCase() === String(email).toLowerCase())) {
        return json({ error: 'Email already registered' }, 409)
      }

      const user = {
        id: crypto.randomUUID(),
        name,
        email,
        passwordHash: hashPassword(password),
        role,
        city,
        createdAt: new Date().toISOString(),
        approved: role !== 'provider'
      }

      data.users.push(user)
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
        })
      }

      await saveData(store, data)
      return json({ user: sanitizeUser(user) }, 201)
    }

    // Login
    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await req.json()
      const { email, password } = body
      if (!email || !password) {
        return json({ error: 'email and password are required' }, 400)
      }

      const { data } = await getData()
      const user = data.users.find(u => u.email.toLowerCase() === String(email).toLowerCase())
      if (!user || user.passwordHash !== hashPassword(password)) {
        return json({ error: 'Invalid credentials' }, 401)
      }
      if (user.role === 'provider' && !user.approved) {
        return json({ error: 'Provider pending admin approval' }, 403)
      }

      const token = createToken(user.id)
      return json({ token, user: sanitizeUser(user) })
    }

    // Logout
    if (method === 'POST' && pathname === '/api/auth/logout') {
      return json({ ok: true })
    }

    // Get providers (public)
    if (method === 'GET' && pathname === '/api/providers') {
      const { data } = await getData()
      const mealType = url.searchParams.get('mealType')
      const cuisine = url.searchParams.get('cuisine')
      const plan = url.searchParams.get('plan')
      const city = url.searchParams.get('city')
      const q = url.searchParams.get('q')
      const maxPrice = url.searchParams.get('maxPrice')

      let providers = data.providerProfiles
        .filter(p => p.isApproved)
        .map(p => {
          const owner = data.users.find(u => u.id === p.userId)
          const menus = data.menus.filter(m => m.providerId === p.id && m.availability)
          return {
            ...p,
            ownerName: owner ? owner.name : 'Unknown',
            city: owner ? owner.city : '',
            menuPreview: menus.slice(0, 3)
          }
        })

      if (mealType) providers = providers.filter(p => p.mealTypes.includes(mealType))
      if (cuisine) providers = providers.filter(p => p.cuisines.includes(cuisine))
      if (plan) providers = providers.filter(p => p.plans.includes(plan))
      if (city) providers = providers.filter(p => p.serviceArea.includes(city) || p.city === city)
      if (maxPrice) providers = providers.filter(p => Number(p.basePrice) <= Number(maxPrice))
      if (q) {
        const query = String(q).toLowerCase()
        providers = providers.filter(p =>
          p.displayName.toLowerCase().includes(query) ||
          p.ownerName.toLowerCase().includes(query) ||
          p.bio.toLowerCase().includes(query)
        )
      }

      return json({ providers })
    }

    // Provider detail
    const providerDetailParams = routeMatch(pathname, '/api/providers/:id')
    if (method === 'GET' && providerDetailParams) {
      const { data } = await getData()
      const provider = data.providerProfiles.find(p => p.id === providerDetailParams.id && p.isApproved)
      if (!provider) return json({ error: 'Provider not found' }, 404)
      const owner = data.users.find(u => u.id === provider.userId)
      const menu = data.menus.filter(m => m.providerId === provider.id)
      const reviews = data.reviews.filter(r => r.providerId === provider.id)
      return json({
        provider: { ...provider, ownerName: owner ? owner.name : 'Unknown', city: owner ? owner.city : '' },
        menu,
        reviews
      })
    }

    // Create order
    if (method === 'POST' && pathname === '/api/orders') {
      const { store, data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'customer') return json({ error: 'Forbidden' }, 403)

      const body = await req.json()
      const { providerId, menuId, quantity = 1 } = body
      const provider = data.providerProfiles.find(p => p.id === providerId && p.isApproved)
      if (!provider) return json({ error: 'Provider unavailable' }, 404)
      const item = data.menus.find(m => m.id === menuId && m.providerId === providerId && m.availability)
      if (!item) return json({ error: 'Menu item unavailable' }, 404)

      const order = {
        id: crypto.randomUUID(),
        userId: auth.user.id,
        providerId,
        menuId,
        quantity: Number(quantity),
        totalPrice: money(Number(item.price) * Number(quantity)),
        status: 'pending',
        createdAt: new Date().toISOString()
      }

      data.orders.push(order)
      await saveData(store, data)
      return json({ order }, 201)
    }

    // My orders
    if (method === 'GET' && pathname === '/api/orders/my') {
      const { data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'customer') return json({ error: 'Forbidden' }, 403)

      const orders = data.orders
        .filter(o => o.userId === auth.user.id)
        .map(o => {
          const provider = data.providerProfiles.find(p => p.id === o.providerId)
          const menuItem = data.menus.find(m => m.id === o.menuId)
          return { ...o, providerName: provider ? provider.displayName : 'Unknown', dishName: menuItem ? menuItem.dishName : 'Unavailable' }
        })

      return json({ orders })
    }

    // Create subscription
    if (method === 'POST' && pathname === '/api/subscriptions') {
      const { store, data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'customer') return json({ error: 'Forbidden' }, 403)

      const body = await req.json()
      const { providerId, planType, startDate, notes = '' } = body
      if (!providerId || !planType || !startDate) {
        return json({ error: 'providerId, planType, startDate are required' }, 400)
      }

      const provider = data.providerProfiles.find(p => p.id === providerId && p.isApproved)
      if (!provider) return json({ error: 'Provider unavailable' }, 404)
      if (!provider.plans.includes(planType)) {
        return json({ error: 'Selected plan is not supported by provider' }, 400)
      }

      const multiplier = planType === 'daily' ? 1 : planType === 'weekly' ? 7 : 30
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
      }

      data.subscriptions.push(subscription)
      await saveData(store, data)
      return json({ subscription }, 201)
    }

    // My subscriptions
    if (method === 'GET' && pathname === '/api/subscriptions/my') {
      const { data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'customer') return json({ error: 'Forbidden' }, 403)

      const subscriptions = data.subscriptions
        .filter(s => s.userId === auth.user.id)
        .map(s => {
          const provider = data.providerProfiles.find(p => p.id === s.providerId)
          return { ...s, providerName: provider ? provider.displayName : 'Unknown' }
        })

      return json({ subscriptions })
    }

    // Provider dashboard
    if (method === 'GET' && pathname === '/api/provider/dashboard') {
      const { data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'provider') return json({ error: 'Forbidden' }, 403)

      const profile = data.providerProfiles.find(p => p.userId === auth.user.id)
      if (!profile) return json({ error: 'Provider profile not found' }, 404)

      const orders = data.orders.filter(o => o.providerId === profile.id)
      const subs = data.subscriptions.filter(s => s.providerId === profile.id)
      const earnings = orders.reduce((sum, o) => sum + Number(o.totalPrice), 0)

      return json({
        profile,
        stats: {
          totalOrders: orders.length,
          activeSubscriptions: subs.filter(s => s.status === 'accepted').length,
          pendingRequests: subs.filter(s => s.status === 'pending').length,
          earnings: money(earnings)
        }
      })
    }

    // Add menu item
    if (method === 'POST' && pathname === '/api/provider/menu') {
      const { store, data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'provider') return json({ error: 'Forbidden' }, 403)

      const profile = data.providerProfiles.find(p => p.userId === auth.user.id)
      if (!profile) return json({ error: 'Provider profile not found' }, 404)

      const body = await req.json()
      const { dishName, mealType, cuisine, price, availability = true, deliveryTime } = body
      if (!dishName || !mealType || !cuisine || !price || !deliveryTime) {
        return json({ error: 'dishName, mealType, cuisine, price, deliveryTime are required' }, 400)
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
      }

      data.menus.push(item)
      await saveData(store, data)
      return json({ item }, 201)
    }

    // Provider subscription requests
    if (method === 'GET' && pathname === '/api/provider/requests') {
      const { data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'provider') return json({ error: 'Forbidden' }, 403)

      const profile = data.providerProfiles.find(p => p.userId === auth.user.id)
      if (!profile) return json({ error: 'Provider profile not found' }, 404)

      const requests = data.subscriptions
        .filter(s => s.providerId === profile.id)
        .map(s => {
          const user = data.users.find(u => u.id === s.userId)
          return { ...s, customerName: user ? user.name : 'Unknown' }
        })

      return json({ requests })
    }

    // Update subscription request status
    const providerRequestParams = routeMatch(pathname, '/api/provider/requests/:id')
    if (method === 'PATCH' && providerRequestParams) {
      const { store, data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'provider') return json({ error: 'Forbidden' }, 403)

      const profile = data.providerProfiles.find(p => p.userId === auth.user.id)
      if (!profile) return json({ error: 'Provider profile not found' }, 404)

      const body = await req.json()
      if (!['accepted', 'rejected'].includes(body.status)) {
        return json({ error: 'status must be accepted or rejected' }, 400)
      }

      const request = data.subscriptions.find(s => s.id === providerRequestParams.id && s.providerId === profile.id)
      if (!request) return json({ error: 'Subscription request not found' }, 404)

      request.status = body.status
      await saveData(store, data)
      return json({ request })
    }

    // Admin: list users
    if (method === 'GET' && pathname === '/api/admin/users') {
      const { data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'admin') return json({ error: 'Forbidden' }, 403)

      const role = url.searchParams.get('role')
      let users = data.users.map(sanitizeUser)
      if (role) users = users.filter(u => u.role === role)
      return json({ users })
    }

    // Admin: pending providers
    if (method === 'GET' && pathname === '/api/admin/providers/pending') {
      const { data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'admin') return json({ error: 'Forbidden' }, 403)

      const pending = data.providerProfiles
        .filter(p => !p.isApproved)
        .map(p => {
          const user = data.users.find(u => u.id === p.userId)
          return { ...p, ownerName: user ? user.name : 'Unknown', ownerEmail: user ? user.email : 'Unknown' }
        })

      return json({ pending })
    }

    // Admin: approve provider
    const providerApproveParams = routeMatch(pathname, '/api/admin/providers/:id/approve')
    if (method === 'PATCH' && providerApproveParams) {
      const { store, data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)
      if (auth.user.role !== 'admin') return json({ error: 'Forbidden' }, 403)

      const profile = data.providerProfiles.find(p => p.id === providerApproveParams.id)
      if (!profile) return json({ error: 'Provider not found' }, 404)

      profile.isApproved = true
      const user = data.users.find(u => u.id === profile.userId)
      if (user) user.approved = true

      await saveData(store, data)
      return json({ profile })
    }

    // Submit complaint
    if (method === 'POST' && pathname === '/api/complaints') {
      const { store, data } = await getData()
      const auth = getAuth(req, data)
      if (!auth) return json({ error: 'Unauthorized' }, 401)

      const body = await req.json()
      const { title, description } = body
      if (!title || !description) {
        return json({ error: 'title and description are required' }, 400)
      }

      const complaint = {
        id: crypto.randomUUID(),
        userId: auth.user.id,
        title,
        description,
        status: 'open',
        createdAt: new Date().toISOString()
      }
      data.complaints.push(complaint)
      await saveData(store, data)
      return json({ complaint }, 201)
    }

    return json({ error: 'Not found' }, 404)
  } catch (err) {
    return json({ error: err.message || 'Internal server error' }, 500)
  }
}

export const config = {
  path: '/api/*'
}
