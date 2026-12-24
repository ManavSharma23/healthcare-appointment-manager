/**
 * API client keeping access tokens and elevated superadmin tokens strictly IN MEMORY.
 * Refresh tokens ride in httpOnly + SameSite=Lax cookies managed by the backend.
 */
let accessToken = null;
let superAdminToken = null;
let currentUser = null;
let refreshPromise = null;

export function getAuthState() {
  return {
    user: currentUser,
    hasAccessToken: Boolean(accessToken),
    hasSuperAdminToken: Boolean(superAdminToken),
  };
}

export function setSession(user, token) {
  currentUser = user;
  accessToken = token;
}

export function setSuperAdminToken(token) {
  superAdminToken = token;
}

export function clearSession() {
  currentUser = null;
  accessToken = null;
  superAdminToken = null;
}

async function tryRefresh() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch('/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        clearSession();
        return false;
      }
      const data = await res.json();
      accessToken = data.accessToken;
      currentUser = data.user;
      return true;
    } catch {
      clearSession();
      return false;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function restoreSession() {
  return tryRefresh();
}

export async function apiFetch(url, options = {}) {
  const {
    method = 'GET',
    body,
    useSuperAdmin = false,
    retryOn401 = true,
  } = options;

  const headers = { ...(options.headers || {}) };
  if (body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const token = useSuperAdmin ? superAdminToken : accessToken;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers,
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });

  if (res.status === 401 && retryOn401 && !useSuperAdmin && !url.startsWith('/auth/')) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      return apiFetch(url, { ...options, retryOn401: false });
    }
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const message =
      (data && typeof data === 'object' && data.error) ||
      `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.details = data && typeof data === 'object' ? data.details : undefined;
    throw err;
  }

  return data;
}

export async function downloadAuthenticatedFile(url, filename, { useSuperAdmin = false } = {}) {
  const token = useSuperAdmin ? superAdminToken : accessToken;
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
}
