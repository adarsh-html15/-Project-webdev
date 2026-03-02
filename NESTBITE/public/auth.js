const $ = (id) => document.getElementById(id);
const TOKEN_KEY = 'nb_token';
const USER_KEY = 'nb_user';
const LEGACY_TOKEN_KEY = 'hf_token';
const LEGACY_USER_KEY = 'hf_user';

function notify(message, isError = false) {
  const el = $('toast');
  if (!el) return;
  el.textContent = message;
  el.className = isError ? 'error' : 'ok';
  el.style.display = 'block';
  setTimeout(() => {
    el.style.display = 'none';
  }, 2500);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const response = await fetch(path, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Request failed');
  }
  return data;
}

async function login() {
  try {
    const email = $('loginEmail').value.trim();
    const password = $('loginPassword').value;
    const { token, user } = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });

    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    localStorage.removeItem(LEGACY_TOKEN_KEY);
    localStorage.removeItem(LEGACY_USER_KEY);
    window.location.href = '/app';
  } catch (err) {
    notify(err.message, true);
  }
}

async function register() {
  try {
    await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: $('regName').value.trim(),
        email: $('regEmail').value.trim(),
        password: $('regPassword').value,
        city: $('regCity').value.trim(),
        role: $('regRole').value
      })
    });
    notify('Registration successful. Redirecting to login.');
    setTimeout(() => {
      window.location.href = '/login';
    }, 700);
  } catch (err) {
    notify(err.message, true);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const token = localStorage.getItem(TOKEN_KEY) || localStorage.getItem(LEGACY_TOKEN_KEY);
  const user = localStorage.getItem(USER_KEY) || localStorage.getItem(LEGACY_USER_KEY);

  // One-time migration from old key names.
  if (token && user) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, user);
  }

  if (token && user && window.location.pathname !== '/register') {
    window.location.href = '/app';
    return;
  }

  const loginBtn = $('loginBtn');
  const registerBtn = $('registerBtn');

  if (loginBtn) loginBtn.addEventListener('click', login);
  if (registerBtn) registerBtn.addEventListener('click', register);
});
