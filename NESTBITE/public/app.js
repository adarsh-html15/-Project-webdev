const TOKEN_KEY = 'nb_token';
const USER_KEY = 'nb_user';
const LEGACY_TOKEN_KEY = 'hf_token';
const LEGACY_USER_KEY = 'hf_user';

const initialToken = localStorage.getItem(TOKEN_KEY) || localStorage.getItem(LEGACY_TOKEN_KEY) || '';
const initialUserRaw = localStorage.getItem(USER_KEY) || localStorage.getItem(LEGACY_USER_KEY) || 'null';

if (initialToken && initialUserRaw !== 'null') {
  localStorage.setItem(TOKEN_KEY, initialToken);
  localStorage.setItem(USER_KEY, initialUserRaw);
}

const state = {
  token: initialToken,
  user: JSON.parse(initialUserRaw)
};

const $ = (id) => document.getElementById(id);

function notify(message, isError = false) {
  const el = $('toast');
  el.textContent = message;
  el.className = isError ? 'error' : 'ok';
  el.style.display = 'block';
  setTimeout(() => {
    el.style.display = 'none';
  }, 2500);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;

  const response = await fetch(path, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Request failed');
  }
  return data;
}

function clearAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(LEGACY_TOKEN_KEY);
  localStorage.removeItem(LEGACY_USER_KEY);
}

function renderAuthState() {
  $('authState').textContent = state.user ? `${state.user.name} (${state.user.role})` : 'Not logged in';
  $('providerPanel').hidden = !state.user || state.user.role !== 'provider';
  $('adminPanel').hidden = !state.user || state.user.role !== 'admin';
}

function providerCard(provider) {
  const menuHtml = provider.menuPreview.map((m) => `<div>${m.dishName} - Rs.${m.price}</div>`).join('');
  return `
    <article class="card">
      <h3>${provider.displayName}</h3>
      <div class="meta">Owner: ${provider.ownerName} | Rating: ${provider.rating} (${provider.reviewCount})</div>
      <div class="meta">Meal: ${provider.mealTypes.join(', ')} | Plans: ${provider.plans.join(', ')}</div>
      <div class="meta">Area: ${provider.serviceArea.join(', ')} | Base price: Rs.${provider.basePrice}</div>
      <p class="menu">${provider.bio}</p>
      <div class="menu">${menuHtml || 'No menu preview available.'}</div>
      <div class="stack">
        <button onclick="subscribeProvider('${provider.id}')">Subscribe</button>
        <button class="ghost" onclick="quickOrder('${provider.id}')">Quick Order (first dish)</button>
      </div>
    </article>
  `;
}

async function loadProviders() {
  try {
    const params = new URLSearchParams();
    const q = $('q').value.trim();
    const mealType = $('fMealType').value;
    const plan = $('fPlan').value;
    const cuisine = $('fCuisine').value.trim();
    const city = $('fCity').value.trim();
    const maxPrice = $('fMaxPrice').value;

    if (q) params.set('q', q);
    if (mealType) params.set('mealType', mealType);
    if (plan) params.set('plan', plan);
    if (cuisine) params.set('cuisine', cuisine);
    if (city) params.set('city', city);
    if (maxPrice) params.set('maxPrice', maxPrice);

    const { providers } = await api(`/api/providers?${params.toString()}`);
    $('providers').innerHTML = providers.length
      ? providers.map(providerCard).join('')
      : '<div class="card">No providers found for selected filters.</div>';
  } catch (err) {
    notify(err.message, true);
  }
}

async function subscribeProvider(providerId) {
  if (!state.user || state.user.role !== 'customer') {
    notify('Login as customer to subscribe', true);
    return;
  }

  const planType = prompt('Plan type? daily / weekly / monthly', 'weekly');
  if (!planType) return;

  try {
    await api('/api/subscriptions', {
      method: 'POST',
      body: JSON.stringify({ providerId, planType, startDate: new Date().toISOString().slice(0, 10) })
    });
    notify('Subscription request submitted');
    loadMySubscriptions();
  } catch (err) {
    notify(err.message, true);
  }
}

async function quickOrder(providerId) {
  if (!state.user || state.user.role !== 'customer') {
    notify('Login as customer to place orders', true);
    return;
  }

  try {
    const details = await api(`/api/providers/${providerId}`);
    const first = details.menu.find((m) => m.availability);
    if (!first) throw new Error('No available menu item for this provider');

    await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ providerId, menuId: first.id, quantity: 1 })
    });
    notify(`Order placed: ${first.dishName}`);
    loadMyOrders();
  } catch (err) {
    notify(err.message, true);
  }
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch (_err) {
  }
  clearAuth();
  window.location.href = '/login';
}

async function loadMyOrders() {
  if (!state.user || state.user.role !== 'customer') return;
  try {
    const { orders } = await api('/api/orders/my');
    $('myOrders').innerHTML = orders.length
      ? orders.map((o) => `<li>${o.dishName} from ${o.providerName} - Rs.${o.totalPrice} (${o.status})</li>`).join('')
      : '<li>No orders yet.</li>';
  } catch (err) {
    notify(err.message, true);
  }
}

async function loadMySubscriptions() {
  if (!state.user || state.user.role !== 'customer') return;
  try {
    const { subscriptions } = await api('/api/subscriptions/my');
    $('mySubscriptions').innerHTML = subscriptions.length
      ? subscriptions.map((s) => `<li>${s.providerName} - ${s.planType} - Rs.${s.totalPrice} (${s.status})</li>`).join('')
      : '<li>No subscriptions yet.</li>';
  } catch (err) {
    notify(err.message, true);
  }
}

async function loadProviderDashboard() {
  if (!state.user || state.user.role !== 'provider') return;
  try {
    const dashboard = await api('/api/provider/dashboard');
    $('providerStats').textContent = JSON.stringify(dashboard.stats, null, 2);

    const requests = await api('/api/provider/requests');
    $('providerRequests').innerHTML = requests.requests.length
      ? requests.requests.map((r) => `<li>${r.customerName} - ${r.planType} - ${r.status} ${r.status === 'pending' ? `<button onclick="updateRequest('${r.id}','accepted')">Accept</button> <button class="ghost" onclick="updateRequest('${r.id}','rejected')">Reject</button>` : ''}</li>`).join('')
      : '<li>No subscription requests.</li>';
  } catch (err) {
    notify(err.message, true);
  }
}

async function addMenuItem() {
  if (!state.user || state.user.role !== 'provider') return;
  try {
    await api('/api/provider/menu', {
      method: 'POST',
      body: JSON.stringify({
        dishName: $('dishName').value.trim(),
        mealType: $('dishMealType').value,
        cuisine: $('dishCuisine').value.trim(),
        price: Number($('dishPrice').value),
        deliveryTime: $('dishDelivery').value.trim(),
        availability: true
      })
    });
    notify('Menu item added');
    loadProviders();
  } catch (err) {
    notify(err.message, true);
  }
}

async function updateRequest(id, status) {
  try {
    await api(`/api/provider/requests/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    notify(`Request ${status}`);
    loadProviderDashboard();
  } catch (err) {
    notify(err.message, true);
  }
}

async function loadAdminData() {
  if (!state.user || state.user.role !== 'admin') return;
  try {
    const users = await api('/api/admin/users');
    $('adminUsers').innerHTML = users.users.map((u) => `<li>${u.name} - ${u.email} (${u.role})</li>`).join('');

    const pending = await api('/api/admin/providers/pending');
    $('pendingProviders').innerHTML = pending.pending.length
      ? pending.pending.map((p) => `<li>${p.displayName} (${p.ownerEmail}) <button onclick="approveProvider('${p.id}')">Approve</button></li>`).join('')
      : '<li>No pending providers.</li>';
  } catch (err) {
    notify(err.message, true);
  }
}

async function approveProvider(id) {
  try {
    await api(`/api/admin/providers/${id}/approve`, { method: 'PATCH' });
    notify('Provider approved');
    loadAdminData();
  } catch (err) {
    notify(err.message, true);
  }
}

async function submitComplaint() {
  try {
    await api('/api/complaints', {
      method: 'POST',
      body: JSON.stringify({ title: $('complaintTitle').value.trim(), description: $('complaintDescription').value.trim() })
    });
    notify('Complaint submitted');
    $('complaintTitle').value = '';
    $('complaintDescription').value = '';
  } catch (err) {
    notify(err.message, true);
  }
}

window.subscribeProvider = subscribeProvider;
window.quickOrder = quickOrder;
window.updateRequest = updateRequest;
window.approveProvider = approveProvider;

document.addEventListener('DOMContentLoaded', () => {
  if (!state.token || !state.user) {
    window.location.href = '/login';
    return;
  }

  renderAuthState();
  loadProviders();

  $('logoutBtnTop').addEventListener('click', logout);
  $('searchBtn').addEventListener('click', loadProviders);
  $('loadHistoryBtn').addEventListener('click', () => {
    loadMyOrders();
    loadMySubscriptions();
  });
  $('loadProviderBtn').addEventListener('click', loadProviderDashboard);
  $('addMenuBtn').addEventListener('click', addMenuItem);
  $('loadAdminBtn').addEventListener('click', loadAdminData);
  $('complaintBtn').addEventListener('click', submitComplaint);

  if (state.user.role === 'customer') {
    loadMyOrders();
    loadMySubscriptions();
  }
  if (state.user.role === 'provider') loadProviderDashboard();
  if (state.user.role === 'admin') loadAdminData();
});
