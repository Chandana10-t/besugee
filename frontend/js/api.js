// Pure JavaScript REST client for Besuge Spring Boot + MySQL API (/api/v1/*)
// Keeps the JWT Bearer token strictly in memory (never localStorage or sessionStorage).

let authToken = null;

export function setAuthToken(token) {
  authToken = token && String(token).trim() ? String(token).trim() : null;
}

export function getAuthToken() {
  return authToken;
}

export function getApiBaseUrl() {
  if (typeof window === 'undefined') return '/api/v1';
  if (window.BESUGE_API_BASE) {
    return String(window.BESUGE_API_BASE).replace(/\/+$/, '');
  }
  const port = window.location.port;
  // When opened via VS Code Live Server (5500/5501), point directly to Spring Boot on 8080
  if (port === '5500' || port === '5501') {
    return 'http://localhost:8080/api/v1';
  }
  return '/api/v1';
}

export function getWebSocketUrl() {
  if (typeof window === 'undefined') return 'ws://localhost:3000/ws';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeMediaUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (raw.startsWith('/uploads/') || raw.startsWith('/api/v1/uploads/') || raw.startsWith('./assets/') || raw.startsWith('/assets/') || raw.startsWith('/src/assets/')) {
    const base = getApiBaseUrl();
    if (raw.startsWith('/api/v1/uploads/') && base.startsWith('http')) {
      return `${base.replace(/\/api\/v1$/, '')}${raw}`;
    }
    return raw;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return '';
  }
  return '';
}

export function formatRelativeTime(iso) {
  if (!iso) return 'Just now';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function getInitials(name) {
  const parts = String(name || 'B').trim().split(/\s+/);
  return parts.slice(0, 2).map((p) => p[0] || '').join('').toUpperCase() || 'B';
}

async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...options,
    headers,
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload;
}

export const api = {
  health: () => apiRequest('/health'),
  register: async (input) => {
    const data = await apiRequest('/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    setAuthToken(data.token);
    return data;
  },
  login: async (input) => {
    const data = await apiRequest('/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    setAuthToken(data.token);
    return data;
  },
  me: () => apiRequest('/auth/me'),
  listSameCollegeUsers: () => apiRequest('/users'),
  connectCollege: () => apiRequest('/users/connect-college', { method: 'POST' }),
  updateProfile: (input) =>
    apiRequest('/users/me', { method: 'PUT', body: JSON.stringify(input) }),
  listFollowers: (userId) => apiRequest(`/users/${userId}/followers`),
  listFollowing: (userId) => apiRequest(`/users/${userId}/following`),
  toggleFollow: (userId) => apiRequest(`/users/${userId}/follow`, { method: 'POST' }),

  listPosts: () => apiRequest('/posts'),
  createPost: (input) =>
    apiRequest('/posts', { method: 'POST', body: JSON.stringify(input) }),
  togglePostLike: (postId) =>
    apiRequest(`/posts/${postId}/like`, { method: 'POST' }),
  listComments: (postId) => apiRequest(`/posts/${postId}/comments`),
  addComment: (postId, text) =>
    apiRequest(`/posts/${postId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  deletePost: (postId) => apiRequest(`/posts/${postId}`, { method: 'DELETE' }),

  listMoments: () => apiRequest('/moments'),
  createMoment: (input) =>
    apiRequest('/moments', { method: 'POST', body: JSON.stringify(input) }),
  reactMoment: (momentId, emoji) =>
    apiRequest(`/moments/${momentId}/react`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    }),
  deleteMoment: (momentId) =>
    apiRequest(`/moments/${momentId}`, { method: 'DELETE' }),

  listConversations: () => apiRequest('/messages/conversations'),
  listThread: (peerId) => apiRequest(`/messages/with/${peerId}`),
  sendMessage: (input) =>
    apiRequest('/messages', { method: 'POST', body: JSON.stringify(input) }),

  listGroups: () => apiRequest('/groups'),
  createGroup: (input) =>
    apiRequest('/groups', { method: 'POST', body: JSON.stringify(input) }),
  listGroupMembers: (groupId) => apiRequest(`/groups/${groupId}/members`),
  listGroupMessages: (groupId) => apiRequest(`/groups/${groupId}/messages`),
  sendGroupMessage: (groupId, text) =>
    apiRequest(`/groups/${groupId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  addGroupMembers: (groupId, input) =>
    apiRequest(`/groups/${groupId}/members`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateGroup: (groupId, input) =>
    apiRequest(`/groups/${groupId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  leaveGroup: (groupId) => apiRequest(`/groups/${groupId}/leave`, { method: 'POST' }),
  deleteGroup: (groupId) => apiRequest(`/groups/${groupId}`, { method: 'DELETE' }),

  listMatches: (gameType) => {
    const qs = gameType ? `?gameType=${encodeURIComponent(gameType)}` : '';
    return apiRequest(`/games/matches${qs}`);
  },
  recordMatch: (input) =>
    apiRequest('/games/matches', { method: 'POST', body: JSON.stringify(input) }),

  uploadMedia: (file) => {
    const fd = new FormData();
    fd.append('media', file);
    return apiRequest('/uploads', { method: 'POST', body: fd });
  },
};
