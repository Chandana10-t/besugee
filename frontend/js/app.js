import {
  api,
  escapeHtml,
  formatRelativeTime,
  getAuthToken,
  getInitials,
  getWebSocketUrl,
  safeMediaUrl,
  setAuthToken,
} from './api.js';
import {
  areSameCollege,
  BESUGE_PRESET_MEDIA,
  canonicalCollegeDisplay,
  COLLEGES_DIRECTORY,
  MOMENT_MOODS,
  MOMENT_REACTION_EMOJIS,
} from './config.js';
import { renderGamesView } from './games.js';
import { besugeLogoSvg, iconSvg } from './icons.js';

const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
const invitedCollegeParam = urlParams ? canonicalCollegeDisplay(urlParams.get('college') || '') : '';

const state = {
  currentUser: null,
  activeTab: 'feed',
  darkMode: false,
  authMode: 'register',
  invitedCollege: invitedCollegeParam,
  authError: '',
  authSuccess: '',
  prefillEmail: '',
  authDraft: { displayName: '', username: '', collegeName: '', department: '', gradYear: '' },
  authBusy: false,

  users: [],
  posts: [],
  moments: [],
  groups: [],
  matches: [],
  peerSearchQuery: '',

  feedFilter: 'all',
  feedViewMode: 'feed',
  openCommentsPostId: null,
  commentsByPost: {},
  momentMoodFilter: 'All',
  seenMomentIds: new Set(),

  // Messages state
  chatKind: 'group', // 'group' | 'dm'
  activeGroupId: null,
  activePeerId: null,
  groupMessages: [],
  groupMembers: [],
  dmMessages: [],

  // WebSocket & Games state
  ws: null,
  wsConnected: false,
  publicRooms: [],
  activeRoom: null,
  gameError: '',
};

let liveSyncTimer = null;

const appEl = document.getElementById('app');
const modalRoot = document.getElementById('modal-root');

function setDarkMode(enabled) {
  state.darkMode = enabled;
  document.documentElement.classList.toggle('dark', enabled);
}

function renderAvatarHtml(url, name, sizeClass = 'avatar-md', extraClass = '') {
  const safe = safeMediaUrl(url);
  if (safe) {
    return `<img class="avatar ${sizeClass} ${extraClass}" src="${escapeHtml(safe)}" alt="${escapeHtml(name)}" referrerpolicy="no-referrer" />`;
  }
  return `<div class="avatar ${sizeClass} ${extraClass}" aria-hidden="true">${escapeHtml(getInitials(name))}</div>`;
}

async function hydrateWorkspace() {
  if (!state.currentUser) return;
  const [users, posts, moments, groups, matches] = await Promise.all([
    api.listSameCollegeUsers().catch(() => []),
    api.listPosts().catch(() => []),
    api.listMoments().catch(() => []),
    api.listGroups().catch(() => []),
    api.listMatches().catch(() => []),
  ]);
  state.users = users;
  state.posts = posts;
  state.moments = moments;
  state.groups = groups;
  state.matches = matches;

  if (state.chatKind === 'group' && !state.activeGroupId && groups.length > 0) {
    state.activeGroupId = groups[0].id;
  }
  if (state.activeGroupId) {
    await loadGroupConversation(state.activeGroupId);
  } else if (state.activePeerId) {
    await loadDmConversation(state.activePeerId);
  }
}

async function loadGroupConversation(groupId) {
  state.activeGroupId = groupId;
  state.chatKind = 'group';
  const [msgs, members] = await Promise.all([
    api.listGroupMessages(groupId).catch(() => []),
    api.listGroupMembers(groupId).catch(() => []),
  ]);
  state.groupMessages = msgs;
  state.groupMembers = members;
}

async function loadDmConversation(peerId) {
  state.activePeerId = peerId;
  state.chatKind = 'dm';
  state.dmMessages = await api.listThread(peerId).catch(() => []);
}

function getFilteredClassmates(query = state.peerSearchQuery) {
  const me = state.currentUser;
  if (!me) return [];
  const q = String(query || '').trim().toLowerCase();
  return state.users.filter((u) => {
    if (u.id === me.id || !areSameCollege(u.collegeName, me.collegeName)) return false;
    if (!q) return true;
    return (
      (u.displayName || '').toLowerCase().includes(q) ||
      (u.username || '').toLowerCase().includes(q) ||
      (u.department || '').toLowerCase().includes(q)
    );
  });
}

function getCampusInviteUrl() {
  if (typeof window === 'undefined' || !state.currentUser) return '';
  return `${window.location.origin}/?college=${encodeURIComponent(state.currentUser.collegeName)}`;
}

function startLiveSync() {
  stopLiveSync();
  liveSyncTimer = window.setInterval(async () => {
    if (!state.currentUser || document.visibilityState !== 'visible') return;
    if (modalRoot && modalRoot.innerHTML.trim() !== '') return;
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;

    try {
      const [users, groups] = await Promise.all([
        api.listSameCollegeUsers().catch(() => null),
        api.listGroups().catch(() => null),
      ]);
      let changed = false;
      if (users && users.length !== state.users.length) {
        state.users = users;
        changed = true;
      } else if (users) {
        state.users = users;
      }
      if (groups) {
        const prevSig = state.groups.map((g) => `${g.id}:${g.memberCount}:${g.lastMessage}`).join('|');
        const nextSig = groups.map((g) => `${g.id}:${g.memberCount}:${g.lastMessage}`).join('|');
        state.groups = groups;
        if (prevSig !== nextSig) changed = true;
      }
      if (state.activeTab === 'messages') {
        if (state.chatKind === 'group' && state.activeGroupId) {
          const msgs = await api.listGroupMessages(state.activeGroupId).catch(() => null);
          if (msgs && msgs.length !== state.groupMessages.length) {
            state.groupMessages = msgs;
            changed = true;
          }
        } else if (state.chatKind === 'dm' && state.activePeerId) {
          const msgs = await api.listThread(state.activePeerId).catch(() => null);
          if (msgs && msgs.length !== state.dmMessages.length) {
            state.dmMessages = msgs;
            changed = true;
          }
        }
      }
      if (changed) render();
    } catch {
      // Ignore background sync errors
    }
  }, 5000);
}

function stopLiveSync() {
  if (liveSyncTimer !== null) {
    window.clearInterval(liveSyncTimer);
    liveSyncTimer = null;
  }
}

let wsAuthed = false;
let pendingWsQueue = [];

function connectWebSocket() {
  if (!state.currentUser || !getAuthToken()) return;
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  wsAuthed = false;
  try {
    const ws = new WebSocket(getWebSocketUrl());
    state.ws = ws;
    ws.addEventListener('open', () => {
      ws.send(
        JSON.stringify({
          type: 'auth',
          token: getAuthToken(),
          uid: `spring-${state.currentUser.id}`,
          name: state.currentUser.displayName,
          username: state.currentUser.username,
          avatarUrl: state.currentUser.avatarUrl || '',
        })
      );
    });
    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'auth:ok') {
          wsAuthed = true;
          state.wsConnected = true;
          state.gameError = '';
          const queued = pendingWsQueue;
          pendingWsQueue = [];
          queued.forEach((p) => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(p));
          });
          if (state.activeTab === 'games') render();
          return;
        }
        if (msg.type === 'auth:error' || msg.type === 'error') {
          state.wsConnected = false;
          state.gameError = msg.error || 'Game server authentication failed.';
          if (state.activeTab === 'games') render();
          return;
        }
        if (msg.type === 'game:rooms_list' || msg.type === 'game:rooms') {
          state.publicRooms = msg.rooms || [];
        } else if (msg.type === 'game:room_state' || msg.type === 'game:state') {
          state.activeRoom = msg.room || null;
          state.gameError = '';
        } else if (msg.type === 'game:left_room') {
          state.activeRoom = null;
          state.gameError = '';
        } else if (msg.type === 'game:error') {
          state.gameError = msg.error || 'Game action failed.';
        } else if (msg.type === 'game:sketch_stroke' && state.activeRoom && msg.stroke) {
          state.activeRoom.sketchStrokes = state.activeRoom.sketchStrokes || [];
          state.activeRoom.sketchStrokes.push(msg.stroke);
          const canvas = document.querySelector('#sketch-canvas');
          if (canvas) {
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.strokeStyle = msg.stroke.color || '#171221';
              ctx.lineWidth = msg.stroke.size || 5;
              ctx.lineCap = 'round';
              ctx.beginPath();
              ctx.moveTo(msg.stroke.x0 * canvas.width, msg.stroke.y0 * canvas.height);
              ctx.lineTo(msg.stroke.x1 * canvas.width, msg.stroke.y1 * canvas.height);
              ctx.stroke();
            }
            return;
          }
        } else {
          return;
        }
        if (state.activeTab === 'games') render();
      } catch {
        // Ignore malformed WS packets
      }
    });
    ws.addEventListener('close', () => {
      wsAuthed = false;
      state.wsConnected = false;
      state.ws = null;
      if (state.activeTab === 'games') render();
    });
    ws.addEventListener('error', () => {
      wsAuthed = false;
      state.wsConnected = false;
    });
  } catch {
    wsAuthed = false;
    state.wsConnected = false;
  }
}

function sendWs(payload) {
  if (!state.currentUser || !getAuthToken()) return;
  if (state.ws && state.ws.readyState === WebSocket.OPEN && wsAuthed) {
    state.ws.send(JSON.stringify(payload));
    return;
  }
  pendingWsQueue.push(payload);
  connectWebSocket();
}

function render() {
  if (!state.currentUser) {
    renderAuthView();
    return;
  }
  renderMainWorkspace();
}

function renderAuthView() {
  const isRegister = state.authMode === 'register';
  appEl.innerHTML = `
    <div class="auth-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <button type="button" class="brand-lockup" aria-label="Besuge">
            ${besugeLogoSvg(32)}
            <span class="brand-wordmark">Besuge<span>.</span></span>
          </button>
          <div class="nav-links" aria-hidden="true">
            <span class="meta-line" style="font-size:14px">Campus Feed</span>
            <span class="meta-line" style="font-size:14px">Moments</span>
            <span class="meta-line" style="font-size:14px">Group Circles</span>
            <span class="meta-line" style="font-size:14px">Squad Games</span>
          </div>
          <div class="topbar-actions">
            <button type="button" id="btn-theme-auth" class="btn btn-secondary btn-sm" aria-label="Toggle theme">
              ${iconSvg(state.darkMode ? 'sun' : 'moon', 15)}
              <span>${state.darkMode ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>
      </header>

      <main class="auth-main">
        <div>
          <p class="auth-kicker">Campus Social · Same-College Circles · Live Games</p>
          <h1 class="auth-title">Where <em>campus moments</em>, circles, and game nights live together.</h1>
          <p class="auth-subtitle">
            Sign in with your college account to automatically connect with classmates from your campus, join existing campus group chats immediately, share photos, and play live 2–5 player games.
          </p>

          <div class="auth-collage">
            <div class="collage-tile tall">
              <img src="./assets/images/besuge_rooftop_hangout_1795669288170.jpg" alt="Rooftop Golden Hour" referrerpolicy="no-referrer" />
              <div class="collage-scrim">
                <span class="collage-label">Rooftop Golden Hour</span>
                <span class="collage-meta">Campus Circle · Just now</span>
              </div>
            </div>
            <div class="collage-tile">
              <img src="./assets/images/besuge_moment_fest_night_1795542969924.jpg" alt="Campus Fest Night" referrerpolicy="no-referrer" />
              <div class="collage-scrim">
                <span class="collage-label">Fest Night</span>
                <span class="collage-meta">Live Moments</span>
              </div>
            </div>
            <div class="collage-tile">
              <img src="./assets/images/besuge_vinyl_picnic_1795669290022.jpg" alt="Lawn Picnic &amp; Music" referrerpolicy="no-referrer" />
              <div class="collage-scrim">
                <span class="collage-label">Squad Hangouts</span>
                <span class="collage-meta">Direct Campus Groups</span>
              </div>
            </div>
          </div>

          <div class="auth-features-row">
            <div class="auth-feature-item">
              <span class="auth-feature-icon">${iconSvg('users', 16)}</span>
              <div>
                <h3>Auto-Connect</h3>
                <p>Same-college classmates link up immediately on login.</p>
              </div>
            </div>
            <div class="auth-feature-item">
              <span class="auth-feature-icon">${iconSvg('messages', 16)}</span>
              <div>
                <h3>Direct Groups</h3>
                <p>Join existing campus group chats without waiting.</p>
              </div>
            </div>
            <div class="auth-feature-item">
              <span class="auth-feature-icon">${iconSvg('games', 16)}</span>
              <div>
                <h3>Squad Arena</h3>
                <p>Play Ludo, Word Hunt &amp; Sketch live with friends.</p>
              </div>
            </div>
          </div>
        </div>

        <section class="auth-card stack-md">
          <div class="row-between">
            <div class="segmented" role="tablist">
              <button type="button" class="segmented-btn ${isRegister ? 'active' : ''}" data-auth-mode="register">Create Account</button>
              <button type="button" class="segmented-btn ${!isRegister ? 'active' : ''}" data-auth-mode="login">Sign In</button>
            </div>
          </div>

          ${
            isRegister && state.invitedCollege
              ? `<div class="alert-success">Joining <strong>${escapeHtml(state.invitedCollege)}</strong> — classmates and campus groups connect automatically.</div>`
              : ''
          }
          ${state.authSuccess ? `<div class="alert-success">${escapeHtml(state.authSuccess)}</div>` : ''}
          ${state.authError ? `<div class="alert-error">${escapeHtml(state.authError)}</div>` : ''}

          <form id="auth-form" class="stack-md">
            ${
              isRegister
                ? (() => {
                    const preCollege = state.authDraft.collegeName || state.invitedCollege || COLLEGES_DIRECTORY[0];
                    const inDirectory = COLLEGES_DIRECTORY.includes(preCollege);
                    return `
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
                  <label class="field">
                    <span class="field-label">Full Name</span>
                    <input class="input" id="auth-display-name" required maxlength="64" value="${escapeHtml(state.authDraft.displayName)}" placeholder="Priya Sharma" />
                  </label>
                  <label class="field">
                    <span class="field-label">Username</span>
                    <input class="input" id="auth-username" required minlength="2" maxlength="32" value="${escapeHtml(state.authDraft.username)}" placeholder="priya.s" />
                  </label>
                </div>
                <label class="field">
                  <span class="field-label">College</span>
                  <select class="select" id="auth-college">
                    ${COLLEGES_DIRECTORY.map((c) => `<option value="${escapeHtml(c)}" ${inDirectory && preCollege === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
                    <option value="__custom__" ${!inDirectory ? 'selected' : ''}>Other College...</option>
                  </select>
                </label>
                <label class="field" id="auth-custom-college-wrap" style="display:${!inDirectory ? 'flex' : 'none'}">
                  <span class="field-label">Enter College Name</span>
                  <input class="input" id="auth-custom-college" maxlength="120" value="${escapeHtml(!inDirectory ? preCollege : '')}" placeholder="Your college name" />
                </label>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
                  <label class="field">
                    <span class="field-label">Department (optional)</span>
                    <input class="input" id="auth-dept" maxlength="80" value="${escapeHtml(state.authDraft.department)}" placeholder="CSE" />
                  </label>
                  <label class="field">
                    <span class="field-label">Batch Year (optional)</span>
                    <input class="input" id="auth-grad" maxlength="12" value="${escapeHtml(state.authDraft.gradYear)}" placeholder="2026" />
                  </label>
                </div>`;
                  })()
                : ''
            }
            <label class="field">
              <span class="field-label">Email</span>
              <input class="input" id="auth-email" type="email" required value="${escapeHtml(state.prefillEmail)}" placeholder="you@vemana.edu" />
            </label>
            <label class="field">
              <span class="field-label">Password</span>
              <input class="input" id="auth-password" type="password" required minlength="6" placeholder="Minimum 6 characters" />
            </label>
            <button type="submit" class="btn btn-primary" ${state.authBusy ? 'disabled' : ''}>
              ${state.authBusy ? 'Please wait...' : isRegister ? 'Create Campus Account' : 'Sign In'}
            </button>
          </form>
        </section>
      </main>
    </div>
  `;

  appEl.querySelector('#btn-theme-auth')?.addEventListener('click', () => {
    setDarkMode(!state.darkMode);
    render();
  });

  appEl.querySelectorAll('[data-auth-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.authMode = btn.getAttribute('data-auth-mode');
      state.authError = '';
      if (state.authMode === 'register') state.authSuccess = '';
      render();
    });
  });

  const collegeSelect = appEl.querySelector('#auth-college');
  collegeSelect?.addEventListener('change', () => {
    const customWrap = appEl.querySelector('#auth-custom-college-wrap');
    if (customWrap) {
      customWrap.style.display = collegeSelect.value === '__custom__' ? 'flex' : 'none';
    }
  });

  appEl.querySelector('#auth-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = appEl.querySelector('#auth-email')?.value.trim() || '';
    const password = appEl.querySelector('#auth-password')?.value || '';
    const displayName = appEl.querySelector('#auth-display-name')?.value.trim() || '';
    const username = appEl.querySelector('#auth-username')?.value.trim() || '';
    const selectedCollege = appEl.querySelector('#auth-college')?.value || COLLEGES_DIRECTORY[0];
    const customCollege = appEl.querySelector('#auth-custom-college')?.value.trim() || '';
    const collegeName = selectedCollege === '__custom__' ? customCollege : selectedCollege;
    const department = appEl.querySelector('#auth-dept')?.value.trim() || '';
    const gradYear = appEl.querySelector('#auth-grad')?.value.trim() || '';

    state.authError = '';
    state.authSuccess = '';
    state.prefillEmail = email;
    if (state.authMode === 'register') {
      state.authDraft = { displayName, username, collegeName, department, gradYear };
    }
    state.authBusy = true;
    render();

    try {
      if (state.authMode === 'register') {
        if (!collegeName || collegeName.length < 2) {
          throw new Error('Please enter your college name.');
        }
        await api.register({
          displayName,
          username,
          email,
          password,
          collegeName,
          department,
          gradYear,
        });
        setAuthToken(null);
        state.authDraft = { displayName: '', username: '', collegeName: '', department: '', gradYear: '' };
        state.authMode = 'login';
        state.prefillEmail = email;
        state.authSuccess = `Account created for ${displayName}! Now sign in with your email and password.`;
      } else {
        const authRes = await api.login({ email, password });
        state.prefillEmail = '';
        state.authSuccess = '';
        state.currentUser = authRes.user;
        await hydrateWorkspace();
        connectWebSocket();
        startLiveSync();
      }
    } catch (err) {
      state.authError = err instanceof Error ? err.message : 'Unable to sign in.';
    } finally {
      state.authBusy = false;
      render();
    }
  });
}

function renderMainWorkspace() {
  const showSidebar = state.activeTab === 'feed' || state.activeTab === 'moments';
  const navItems = [
    { id: 'feed', label: 'Feed', icon: 'feed' },
    { id: 'moments', label: 'Moments', icon: 'moments' },
    { id: 'messages', label: 'Messages', icon: 'messages', count: state.groups.length },
    { id: 'games', label: 'Games', icon: 'games' },
  ];

  appEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <button type="button" id="btn-brand" class="brand-lockup" aria-label="Besuge Home">
          ${besugeLogoSvg(32)}
          <span class="brand-wordmark">Besuge<span>.</span></span>
        </button>
        <nav class="nav-links" aria-label="Main navigation">
          ${navItems
            .map(
              (t) =>
                `<button type="button" class="nav-link ${state.activeTab === t.id ? 'active' : ''}" data-nav="${t.id}">
                  ${iconSvg(t.icon, 16)}
                  <span>${t.label}</span>
                  ${t.count ? `<span class="nav-count">${t.count}</span>` : ''}
                </button>`
            )
            .join('')}
        </nav>
        <div class="topbar-actions">
          <button type="button" id="btn-open-create" class="btn btn-primary btn-sm">
            ${iconSvg('plus', 15)} Create
          </button>
          <button type="button" id="btn-theme" class="btn btn-secondary btn-icon" aria-label="Toggle dark mode" title="${state.darkMode ? 'Light mode' : 'Dark mode'}">
            ${iconSvg(state.darkMode ? 'sun' : 'moon', 16)}
          </button>
          <button type="button" id="btn-open-profile" class="profile-chip-btn">
            ${renderAvatarHtml(state.currentUser.avatarUrl, state.currentUser.displayName, 'avatar-xs')}
            <span>${escapeHtml(state.currentUser.displayName.split(' ')[0])}</span>
          </button>
        </div>
      </div>
    </header>

    <main class="workspace-container ${showSidebar ? '' : 'full-width'}">
      <section id="main-content-slot"></section>
      ${showSidebar ? '<aside id="campus-rail-slot" class="stack-md"></aside>' : ''}
    </main>

    <nav class="mobile-nav" aria-label="Mobile navigation">
      ${navItems
        .map(
          (t) =>
            `<button type="button" class="mobile-nav-btn ${state.activeTab === t.id ? 'active' : ''}" data-nav="${t.id}">
              ${iconSvg(t.icon, 16)}
              <span>${t.label}</span>
            </button>`
        )
        .join('')}
    </nav>
  `;

  appEl.querySelector('#btn-brand')?.addEventListener('click', () => {
    state.activeTab = 'feed';
    render();
  });
  appEl.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.getAttribute('data-nav');
      state.activeTab = next;
      if (next === 'messages') {
        state.groups = await api.listGroups().catch(() => state.groups);
        if (state.chatKind === 'group' && state.activeGroupId) {
          await loadGroupConversation(state.activeGroupId);
        }
      } else if (next === 'games') {
        connectWebSocket();
        state.matches = await api.listMatches().catch(() => state.matches);
      }
      render();
    });
  });
  appEl.querySelector('#btn-theme')?.addEventListener('click', () => {
    setDarkMode(!state.darkMode);
    render();
  });
  appEl.querySelector('#btn-open-create')?.addEventListener('click', () => openCreateModal('post'));
  appEl.querySelector('#btn-open-profile')?.addEventListener('click', () => openProfileModal());

  const contentSlot = appEl.querySelector('#main-content-slot');
  if (state.activeTab === 'feed') renderFeedView(contentSlot);
  else if (state.activeTab === 'moments') renderMomentsView(contentSlot);
  else if (state.activeTab === 'messages') renderMessagesView(contentSlot);
  else if (state.activeTab === 'games') renderGamesView(contentSlot, state, sendWs);

  if (showSidebar) {
    renderCampusRail(appEl.querySelector('#campus-rail-slot'));
  }
}

function renderPeerRowsHtml(peers) {
  if (!peers.length) {
    return '<p class="meta-line" style="margin:6px 0">No matching classmates from your college yet. Share your campus link to bring them in!</p>';
  }
  return peers
    .map(
      (peer) => `
      <div class="peer-row">
        <div class="row-center" style="min-width:0">
          ${renderAvatarHtml(peer.avatarUrl, peer.displayName, 'avatar-sm')}
          <div style="min-width:0">
            <div style="font-weight:600;font-size:13px" class="truncate">${escapeHtml(peer.displayName)}</div>
            <div class="meta-line truncate">@${escapeHtml(peer.username)} · ${escapeHtml(peer.department || peer.collegeName)}</div>
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-dm-peer="${peer.id}">
          ${iconSvg('messages', 13)} Chat
        </button>
      </div>`
    )
    .join('');
}

function wireRailPeerChatButtons(scope) {
  scope.querySelectorAll('[data-dm-peer]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const peerId = Number(btn.getAttribute('data-dm-peer'));
      state.activeTab = 'messages';
      await loadDmConversation(peerId);
      render();
    });
  });
}

function renderCampusRail(rail) {
  const me = state.currentUser;
  const allClassmates = getFilteredClassmates('');
  const filteredClassmates = getFilteredClassmates();
  const myPostsCount = state.posts.filter((p) => p.authorId === me.id).length;

  rail.innerHTML = `
    <div class="card profile-card">
      <div class="profile-banner"></div>
      <div class="profile-body">
        ${renderAvatarHtml(me.avatarUrl, me.displayName, 'avatar-lg', 'profile-avatar-lift')}
        <div style="font-weight:700;font-size:16px" class="truncate">${escapeHtml(me.displayName)}</div>
        <div class="meta-line truncate">@${escapeHtml(me.username)} · ${escapeHtml(me.department || 'Campus Member')}</div>
        <div class="meta-line truncate" style="margin-top:2px;color:var(--accent-violet);font-weight:600">${escapeHtml(me.collegeName)}</div>
        ${me.bio ? `<p style="margin:10px 0 0;font-size:13px;color:var(--text-secondary)">${escapeHtml(me.bio)}</p>` : ''}
        <div class="profile-stats-grid">
          <div>
            <div class="profile-stat-val">${allClassmates.length}</div>
            <div class="profile-stat-lbl">Classmates</div>
          </div>
          <div>
            <div class="profile-stat-val">${myPostsCount}</div>
            <div class="profile-stat-lbl">Posts</div>
          </div>
          <div>
            <div class="profile-stat-val">${state.groups.length}</div>
            <div class="profile-stat-lbl">Groups</div>
          </div>
        </div>
      </div>
    </div>

    <div class="card stack-md">
      <div class="row-between">
        <div>
          <h3 class="display-font" style="margin:0;font-size:16px">Campus Circle</h3>
          <span class="meta-line mono">${allClassmates.length} connected</span>
        </div>
        <button type="button" id="btn-invite-rail" class="btn btn-primary btn-sm">
          ${iconSvg('userPlus', 14)} Add / Invite
        </button>
      </div>
      <p class="meta-line" style="margin:0">
        Same-college classmates connect automatically on login.
      </p>
      <div class="search-wrap">
        ${iconSvg('search', 14)}
        <input
          type="search"
          id="rail-peer-search"
          class="input input-compact"
          placeholder="Search classmates..."
          value="${escapeHtml(state.peerSearchQuery)}"
        />
      </div>
      <div id="rail-peers-list" class="peer-list-scroll">
        ${renderPeerRowsHtml(filteredClassmates)}
      </div>
    </div>
  `;

  rail.querySelector('#btn-invite-rail')?.addEventListener('click', () => openInviteModal());
  rail.querySelector('#rail-peer-search')?.addEventListener('input', (e) => {
    state.peerSearchQuery = e.target.value;
    const listEl = rail.querySelector('#rail-peers-list');
    if (listEl) {
      listEl.innerHTML = renderPeerRowsHtml(getFilteredClassmates());
      wireRailPeerChatButtons(listEl);
    }
  });
  wireRailPeerChatButtons(rail);
}

function renderFeedView(container) {
  const me = state.currentUser;
  const filteredPosts = state.posts.filter((p) => {
    if (state.feedFilter === 'college') return areSameCollege(p.authorCollege, me.collegeName);
    if (state.feedFilter === 'following') return areSameCollege(p.authorCollege, me.collegeName) || p.authorId === me.id;
    return true;
  });

  const sortedMoments = [...state.moments].sort(
    (a, b) => (state.seenMomentIds.has(a.id) ? 1 : 0) - (state.seenMomentIds.has(b.id) ? 1 : 0)
  );

  container.innerHTML = `
    <div class="stack-lg">
      <section class="card stack-md">
        <div class="row-between">
          <h2 class="display-font" style="margin:0;font-size:16px">Campus Moments</h2>
          <span class="meta-line mono">${state.moments.length} stories</span>
        </div>
        <div class="stories-strip">
          <button type="button" id="btn-add-story" class="story-item">
            <span class="story-add-circle">${iconSvg('plus', 24)}</span>
            <span class="story-title">Add Moment</span>
          </button>
          ${sortedMoments
            .slice(0, 12)
            .map((m) => {
              const seen = state.seenMomentIds.has(m.id);
              return `
                <button type="button" class="story-item" data-view-moment="${m.id}">
                  <div class="story-ring-wrap ${seen ? 'seen' : ''}">
                    <div class="story-ring-inner">
                      ${renderAvatarHtml(m.mediaType === 'image' ? m.mediaUrl : m.authorAvatar, m.authorName, 'avatar-lg', '')}
                    </div>
                  </div>
                  <span class="story-title">${escapeHtml(m.title)}</span>
                  <span class="meta-line">${seen ? 'Seen' : 'New'}</span>
                </button>`;
            })
            .join('')}
        </div>
      </section>

      <div class="row-between" style="flex-wrap:wrap">
        <div class="row-center" style="flex-wrap:wrap">
          <div class="segmented">
            ${[
              { id: 'all', label: 'All Feed' },
              { id: 'college', label: 'My College' },
              { id: 'following', label: 'Classmates' },
            ]
              .map(
                (f) =>
                  `<button type="button" class="segmented-btn ${state.feedFilter === f.id ? 'active' : ''}" data-feed-filter="${f.id}">${f.label}</button>`
              )
              .join('')}
          </div>
          <div class="segmented">
            <button type="button" class="segmented-btn ${state.feedViewMode === 'feed' ? 'active' : ''}" data-feed-view="feed">
              ${iconSvg('list', 14)} Feed
            </button>
            <button type="button" class="segmented-btn ${state.feedViewMode === 'grid' ? 'active' : ''}" data-feed-view="grid">
              ${iconSvg('grid', 14)} Grid
            </button>
          </div>
        </div>
        <button type="button" id="btn-new-post" class="btn btn-primary btn-sm">${iconSvg('plus', 14)} New Post</button>
      </div>

      ${
        filteredPosts.length === 0
          ? `<div class="card" style="text-align:center;padding:44px">
              <h3 class="display-font" style="margin:0 0 8px">No posts yet</h3>
              <p class="meta-line" style="margin:0 0 16px">Share the first photo or video with your campus circle.</p>
              <button type="button" id="btn-empty-post" class="btn btn-primary">${iconSvg('plus', 15)} Create Post</button>
            </div>`
          : state.feedViewMode === 'grid'
          ? `<div class="feed-grid-3">
              ${filteredPosts
                .map((p) => {
                  const media = safeMediaUrl(p.mediaUrl);
                  return `<button type="button" class="feed-grid-tile" data-open-post="${p.id}">
                    ${
                      p.mediaType === 'video'
                        ? `<video src="${escapeHtml(media)}" muted playsinline></video>`
                        : `<img src="${escapeHtml(media)}" alt="${escapeHtml(p.caption || p.authorName)}" referrerpolicy="no-referrer" />`
                    }
                    <div class="feed-grid-overlay">
                      <span class="truncate">${escapeHtml(p.authorName.split(' ')[0])}</span>
                      <span style="display:inline-flex;align-items:center;gap:4px">${iconSvg('heart', 12, true)} ${Number(p.likesCount)}</span>
                    </div>
                  </button>`;
                })
                .join('')}
            </div>`
          : `<div class="stack-lg">${filteredPosts.map((p) => renderPostCardHtml(p, me)).join('')}</div>`
      }
    </div>
  `;

  container.querySelector('#btn-add-story')?.addEventListener('click', () => openCreateModal('moment'));
  container.querySelector('#btn-new-post')?.addEventListener('click', () => openCreateModal('post'));
  container.querySelector('#btn-empty-post')?.addEventListener('click', () => openCreateModal('post'));

  container.querySelectorAll('[data-feed-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.feedFilter = btn.getAttribute('data-feed-filter');
      render();
    });
  });
  container.querySelectorAll('[data-feed-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.feedViewMode = btn.getAttribute('data-feed-view');
      render();
    });
  });
  container.querySelectorAll('[data-view-moment]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openMomentModal(Number(btn.getAttribute('data-view-moment')));
    });
  });
  container.querySelectorAll('[data-open-post]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.feedViewMode = 'feed';
      render();
    });
  });

  wirePostCardHandlers(container);
}

function renderPostCardHtml(post, me) {
  const media = safeMediaUrl(post.mediaUrl);
  const isCommentsOpen = state.openCommentsPostId === post.id;
  const comments = state.commentsByPost[post.id] || [];

  return `
    <article class="card">
      <div class="row-between">
        <div class="row-center" style="min-width:0">
          ${renderAvatarHtml(post.authorAvatar, post.authorName, 'avatar-md')}
          <div style="min-width:0">
            <div style="font-weight:700;font-size:14px" class="truncate">
              ${escapeHtml(post.authorName)}
              <span class="meta-line" style="font-weight:400">@${escapeHtml(post.authorUsername)}</span>
            </div>
            <div class="meta-line truncate">${escapeHtml(post.authorCollege)} · ${formatRelativeTime(post.createdAt)}</div>
          </div>
        </div>
        <div class="row-center">
          ${post.authorId !== me.id ? `<button type="button" class="btn btn-secondary btn-sm" data-dm-author="${post.authorId}">${iconSvg('send', 13)} Message</button>` : ''}
          ${post.authorId === me.id ? `<button type="button" class="btn btn-danger btn-sm" data-delete-post="${post.id}">${iconSvg('trash', 13)} Delete</button>` : ''}
        </div>
      </div>

      <div class="post-media">
        ${
          post.mediaType === 'video'
            ? `<video src="${escapeHtml(media)}" controls playsinline></video>`
            : `<img src="${escapeHtml(media)}" alt="${escapeHtml(post.caption || post.authorName)}" referrerpolicy="no-referrer" />`
        }
      </div>

      ${post.caption ? `<p class="post-caption">${escapeHtml(post.caption)}</p>` : ''}

      <div class="post-actions">
        <div class="row-center">
          <button type="button" class="btn ${post.likedByMe ? 'btn-like-active' : 'btn-secondary'} btn-sm" data-like-post="${post.id}">
            ${iconSvg('heart', 15, Boolean(post.likedByMe))}
            <span>${post.likedByMe ? 'Liked' : 'Like'}</span>
            <span class="mono">${Number(post.likesCount)}</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-toggle-comments="${post.id}">
            ${iconSvg('comment', 15)}
            <span>Comments</span>
            <span class="mono">${Number(post.commentsCount)}</span>
          </button>
        </div>
      </div>

      ${
        isCommentsOpen
          ? `<div class="comments-panel">
              ${
                comments.length
                  ? comments
                      .map(
                        (c) => `
                        <div class="comment-row">
                          ${renderAvatarHtml(c.authorAvatar, c.authorName, 'avatar-sm')}
                          <div style="min-width:0">
                            <div style="font-size:12px">
                              <strong>${escapeHtml(c.authorName)}</strong>
                              <span class="meta-line"> · ${formatRelativeTime(c.createdAt)}</span>
                            </div>
                            <div style="font-size:13px">${escapeHtml(c.text)}</div>
                          </div>
                        </div>`
                      )
                      .join('')
                  : '<p class="meta-line" style="margin:0">No comments yet.</p>'
              }
              <form class="row-center" data-comment-form="${post.id}">
                <input class="input" placeholder="Write a comment..." maxlength="500" required />
                <button type="submit" class="btn btn-violet btn-sm">Post</button>
              </form>
            </div>`
          : ''
      }
    </article>
  `;
}

function wirePostCardHandlers(container) {
  container.querySelectorAll('[data-like-post]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const postId = Number(btn.getAttribute('data-like-post'));
      try {
        const res = await api.togglePostLike(postId);
        state.posts = state.posts.map((p) =>
          p.id === postId ? { ...p, likedByMe: res.liked, likesCount: res.likesCount } : p
        );
        render();
      } catch {
        // Ignore transient failure
      }
    });
  });

  container.querySelectorAll('[data-toggle-comments]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const postId = Number(btn.getAttribute('data-toggle-comments'));
      if (state.openCommentsPostId === postId) {
        state.openCommentsPostId = null;
        render();
        return;
      }
      state.openCommentsPostId = postId;
      state.commentsByPost[postId] = await api.listComments(postId).catch(() => []);
      render();
    });
  });

  container.querySelectorAll('[data-comment-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const postId = Number(form.getAttribute('data-comment-form'));
      const input = form.querySelector('input');
      const text = input?.value.trim();
      if (!text) return;
      try {
        const comment = await api.addComment(postId, text);
        state.commentsByPost[postId] = [...(state.commentsByPost[postId] || []), comment];
        state.posts = state.posts.map((p) =>
          p.id === postId ? { ...p, commentsCount: p.commentsCount + 1 } : p
        );
        render();
      } catch {
        // Ignore comment error
      }
    });
  });

  container.querySelectorAll('[data-delete-post]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const postId = Number(btn.getAttribute('data-delete-post'));
      await api.deletePost(postId).catch(() => {});
      state.posts = state.posts.filter((p) => p.id !== postId);
      render();
    });
  });

  container.querySelectorAll('[data-dm-author]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const peerId = Number(btn.getAttribute('data-dm-author'));
      state.activeTab = 'messages';
      await loadDmConversation(peerId);
      render();
    });
  });
}

function renderMomentsView(container) {
  const moods = ['All', ...MOMENT_MOODS];
  const filtered =
    state.momentMoodFilter === 'All'
      ? state.moments
      : state.moments.filter((m) => m.mood === state.momentMoodFilter);

  container.innerHTML = `
    <div class="stack-lg">
      <div class="row-between" style="flex-wrap:wrap">
        <div>
          <h2 class="display-font" style="margin:0;font-size:24px">Campus Moments</h2>
          <p class="meta-line" style="margin:4px 0 0">Preserve college memories and react with classmates.</p>
        </div>
        <button type="button" id="btn-create-moment" class="btn btn-primary btn-sm">
          ${iconSvg('plus', 14)} Add Moment
        </button>
      </div>

      <div class="segmented" style="flex-wrap:wrap">
        ${moods
          .map(
            (mood) =>
              `<button type="button" class="segmented-btn ${state.momentMoodFilter === mood ? 'active' : ''}" data-mood="${escapeHtml(mood)}">${escapeHtml(mood)}</button>`
          )
          .join('')}
      </div>

      ${
        filtered.length
          ? `<div class="moments-grid">
              ${filtered
                .map((m) => {
                  const media = safeMediaUrl(m.mediaUrl);
                  return `
                    <article class="card moment-card">
                      <div class="moment-cover" data-open-moment="${m.id}" style="cursor:pointer">
                        ${
                          m.mediaType === 'video'
                            ? `<video src="${escapeHtml(media)}" muted playsinline></video>`
                            : `<img src="${escapeHtml(media)}" alt="${escapeHtml(m.title)}" referrerpolicy="no-referrer" />`
                        }
                        <div class="moment-cover-scrim">
                          <div class="moment-cover-meta">${escapeHtml(m.mood)} · ${escapeHtml(m.memoryDate)}</div>
                          <div class="moment-cover-title">${escapeHtml(m.title)}</div>
                        </div>
                      </div>
                      <div class="moment-body">
                        <p style="margin:0;font-size:13px;color:var(--text-secondary)">${escapeHtml(m.story || 'Shared with campus circle')}</p>
                        <div class="row-between" style="margin-top:auto;padding-top:8px">
                          <div class="row-center" style="min-width:0;gap:7px">
                            ${renderAvatarHtml(m.authorAvatar, m.authorName, 'avatar-xs')}
                            <span class="meta-line truncate">${escapeHtml(m.authorName)}</span>
                          </div>
                          <button type="button" class="btn btn-secondary btn-sm" data-open-moment="${m.id}">
                            ${iconSvg('moments', 13)} React · <span class="mono">${Number(m.reactionsCount || 0)}</span>
                          </button>
                        </div>
                      </div>
                    </article>`;
                })
                .join('')}
            </div>`
          : `<div class="card" style="text-align:center;padding:40px">
              <p class="meta-line">No moments found for this mood yet.</p>
            </div>`
      }
    </div>
  `;

  container.querySelector('#btn-create-moment')?.addEventListener('click', () => openCreateModal('moment'));
  container.querySelectorAll('[data-mood]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.momentMoodFilter = btn.getAttribute('data-mood');
      render();
    });
  });
  container.querySelectorAll('[data-open-moment]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openMomentModal(Number(btn.getAttribute('data-open-moment')));
    });
  });
}

function renderMsgPeerButtonsHtml(peers) {
  if (!peers.length) {
    return '<p class="meta-line" style="padding:6px">No matching classmates yet.</p>';
  }
  return peers
    .map(
      (peer) => `
      <button type="button" class="thread-btn ${state.chatKind === 'dm' && state.activePeerId === peer.id ? 'active' : ''}" data-select-peer="${peer.id}">
        ${renderAvatarHtml(peer.avatarUrl, peer.displayName, 'avatar-sm')}
        <div style="min-width:0;flex:1">
          <div style="font-weight:600;font-size:13px" class="truncate">${escapeHtml(peer.displayName)}</div>
          <div class="meta-line truncate">@${escapeHtml(peer.username)} · ${escapeHtml(peer.department || peer.collegeName)}</div>
        </div>
      </button>`
    )
    .join('');
}

function renderMessagesView(container) {
  const me = state.currentUser;
  const allClassmates = getFilteredClassmates('');
  const classmates = getFilteredClassmates();
  const activeGroup = state.groups.find((g) => g.id === state.activeGroupId) || null;
  const activePeer = allClassmates.find((u) => u.id === state.activePeerId) || null;

  const groupsHtml = state.groups.length
    ? state.groups
        .map(
          (g) => `
          <button type="button" class="thread-btn ${state.chatKind === 'group' && state.activeGroupId === g.id ? 'active' : ''}" data-select-group="${g.id}">
            <div class="avatar avatar-sm group-avatar" aria-hidden="true">${escapeHtml(getInitials(g.name))}</div>
            <div style="min-width:0;flex:1">
              <div class="row-between">
                <span style="font-weight:700;font-size:13px" class="truncate">${escapeHtml(g.name)}</span>
                <span class="meta-line mono">${Number(g.memberCount)}</span>
              </div>
              <div class="meta-line truncate">${escapeHtml(g.lastMessage || g.collegeName)}</div>
            </div>
          </button>`
        )
        .join('')
    : '<p class="meta-line" style="padding:6px">No campus groups yet. Create one below!</p>';

  const peersHtml = renderMsgPeerButtonsHtml(classmates);

  let chatPanelHtml = `
    <div class="card chat-panel" style="align-items:center;justify-content:center;text-align:center;padding:32px">
      <h3 class="display-font" style="margin:0 0 8px">Select a Campus Group or Classmate</h3>
      <p class="meta-line" style="margin:0 0 16px">New logins from ${escapeHtml(me.collegeName)} join existing college groups automatically.</p>
      <div class="row-center">
        <button type="button" id="btn-empty-new-group" class="btn btn-primary btn-sm">${iconSvg('plus', 14)} Create Group Chat</button>
        <button type="button" id="btn-empty-invite" class="btn btn-secondary btn-sm">${iconSvg('userPlus', 14)} Invite Classmates</button>
      </div>
    </div>`;

  if (state.chatKind === 'group' && activeGroup) {
    chatPanelHtml = `
      <div class="card chat-panel">
        <div class="chat-header">
          <div class="row-center" style="min-width:0">
            <div class="avatar avatar-sm group-avatar" aria-hidden="true">${escapeHtml(getInitials(activeGroup.name))}</div>
            <div style="min-width:0">
              <div style="font-weight:700;font-size:16px" class="truncate">${escapeHtml(activeGroup.name)}</div>
              <div class="meta-line truncate">${escapeHtml(activeGroup.collegeName)} · <span class="mono">${Number(activeGroup.memberCount)}/100</span> members</div>
            </div>
          </div>
          <div class="row-center">
            <button type="button" id="btn-group-members" class="btn btn-secondary btn-sm">${iconSvg('users', 14)} Members</button>
            <button type="button" id="btn-leave-group" class="btn btn-danger btn-sm">Leave</button>
          </div>
        </div>
        <div class="chat-messages" id="chat-scroll-box">
          ${
            state.groupMessages.length
              ? state.groupMessages
                  .map((m) => {
                    const mine = m.senderId === me.id;
                    return `
                      <div class="bubble-wrap ${mine ? 'mine' : 'theirs'}">
                        <span class="meta-line" style="margin-bottom:3px">${escapeHtml(mine ? 'You' : m.senderName)} · ${formatRelativeTime(m.createdAt)}</span>
                        <div class="bubble">${escapeHtml(m.text)}</div>
                      </div>`;
                  })
                  .join('')
              : '<p class="meta-line">Say hello to the group!</p>'
          }
        </div>
        <form id="group-msg-form" class="chat-composer">
          <input class="input" id="group-msg-input" placeholder="Message ${escapeHtml(activeGroup.name)}..." maxlength="1000" required />
          <button type="submit" class="btn btn-violet btn-sm">${iconSvg('send', 14)} Send</button>
        </form>
      </div>`;
  } else if (state.chatKind === 'dm' && activePeer) {
    chatPanelHtml = `
      <div class="card chat-panel">
        <div class="chat-header">
          <div class="row-center" style="min-width:0">
            ${renderAvatarHtml(activePeer.avatarUrl, activePeer.displayName, 'avatar-sm')}
            <div style="min-width:0">
              <div style="font-weight:700;font-size:15px" class="truncate">${escapeHtml(activePeer.displayName)}</div>
              <div class="meta-line truncate">${escapeHtml(activePeer.collegeName)}</div>
            </div>
          </div>
        </div>
        <div class="chat-messages" id="chat-scroll-box">
          ${
            state.dmMessages.length
              ? state.dmMessages
                  .map((m) => {
                    const mine = m.senderId === me.id;
                    return `
                      <div class="bubble-wrap ${mine ? 'mine' : 'theirs'}">
                        <span class="meta-line" style="margin-bottom:3px">${formatRelativeTime(m.createdAt)}</span>
                        <div class="bubble">${escapeHtml(m.text)}</div>
                      </div>`;
                  })
                  .join('')
              : `<p class="meta-line">Start a private conversation with ${escapeHtml(activePeer.displayName)}.</p>`
          }
        </div>
        <form id="dm-msg-form" class="chat-composer">
          <input class="input" id="dm-msg-input" placeholder="Message ${escapeHtml(activePeer.displayName)}..." maxlength="1000" required />
          <button type="submit" class="btn btn-violet btn-sm">${iconSvg('send', 14)} Send</button>
        </form>
      </div>`;
  }

  container.innerHTML = `
    <div class="messages-layout">
      <aside class="card stack-md">
        <div class="row-between">
          <h2 class="display-font" style="margin:0;font-size:18px">Campus Groups</h2>
          <button type="button" id="btn-new-group" class="btn btn-primary btn-sm">${iconSvg('plus', 14)} Group</button>
        </div>
        <div class="thread-list" style="max-height:200px">${groupsHtml}</div>

        <div class="stack-md" style="border-top:1px solid var(--border-hairline);padding-top:12px">
          <div class="row-between">
            <h3 class="display-font" style="margin:0;font-size:15px">Classmates (<span class="mono">${allClassmates.length}</span>)</h3>
            <button type="button" id="btn-invite-messages" class="btn btn-secondary btn-sm">${iconSvg('userPlus', 14)} Invite</button>
          </div>
          <div class="search-wrap">
            ${iconSvg('search', 14)}
            <input
              type="search"
              id="msg-peer-search"
              class="input input-compact"
              placeholder="Find classmate..."
              value="${escapeHtml(state.peerSearchQuery)}"
            />
          </div>
          <div id="msg-peers-list" class="thread-list" style="max-height:220px">${peersHtml}</div>
        </div>
      </aside>

      <section>${chatPanelHtml}</section>
    </div>
  `;

  const scrollBox = container.querySelector('#chat-scroll-box');
  if (scrollBox) scrollBox.scrollTop = scrollBox.scrollHeight;

  container.querySelector('#btn-new-group')?.addEventListener('click', () => openCreateGroupModal());
  container.querySelector('#btn-empty-new-group')?.addEventListener('click', () => openCreateGroupModal());
  container.querySelector('#btn-invite-messages')?.addEventListener('click', () => openInviteModal());
  container.querySelector('#btn-empty-invite')?.addEventListener('click', () => openInviteModal());

  const wirePeerSelection = (scope) => {
    scope.querySelectorAll('[data-select-peer]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await loadDmConversation(Number(btn.getAttribute('data-select-peer')));
        render();
      });
    });
  };

  container.querySelector('#msg-peer-search')?.addEventListener('input', (e) => {
    state.peerSearchQuery = e.target.value;
    const listEl = container.querySelector('#msg-peers-list');
    if (listEl) {
      listEl.innerHTML = renderMsgPeerButtonsHtml(getFilteredClassmates());
      wirePeerSelection(listEl);
    }
  });

  container.querySelectorAll('[data-select-group]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await loadGroupConversation(Number(btn.getAttribute('data-select-group')));
      render();
    });
  });

  wirePeerSelection(container);

  container.querySelector('#group-msg-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = container.querySelector('#group-msg-input');
    const text = input?.value.trim();
    if (!text || !activeGroup) return;
    const sent = await api.sendGroupMessage(activeGroup.id, text);
    state.groupMessages = [...state.groupMessages, sent];
    state.groups = state.groups.map((g) =>
      g.id === activeGroup.id ? { ...g, lastMessage: text, lastSenderName: me.displayName } : g
    );
    render();
  });

  container.querySelector('#dm-msg-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = container.querySelector('#dm-msg-input');
    const text = input?.value.trim();
    if (!text || !activePeer) return;
    const sent = await api.sendMessage({ recipientId: activePeer.id, text });
    state.dmMessages = [...state.dmMessages, sent];
    render();
  });

  container.querySelector('#btn-group-members')?.addEventListener('click', () => {
    if (activeGroup) openGroupMembersModal(activeGroup);
  });

  container.querySelector('#btn-leave-group')?.addEventListener('click', async () => {
    if (!activeGroup) return;
    await api.leaveGroup(activeGroup.id).catch(() => {});
    state.groups = state.groups.filter((g) => g.id !== activeGroup.id);
    state.activeGroupId = state.groups[0]?.id || null;
    if (state.activeGroupId) await loadGroupConversation(state.activeGroupId);
    render();
  });
}

function closeModal() {
  modalRoot.innerHTML = '';
}

function openCreateModal(initialMode = 'post') {
  let mode = initialMode;
  let selectedMediaUrl = BESUGE_PRESET_MEDIA[0].url;
  let selectedMediaType = 'image';
  let errorText = '';

  const draw = () => {
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="create-backdrop">
        <div class="modal-panel stack-md">
          <div class="row-between">
            <h2 class="display-font" style="margin:0;font-size:20px">${mode === 'post' ? 'Create Campus Post' : 'Share Campus Moment'}</h2>
            <button type="button" id="modal-close" class="btn btn-ghost btn-icon" aria-label="Close">${iconSvg('close', 16)}</button>
          </div>

          <div class="segmented">
            <button type="button" class="segmented-btn ${mode === 'post' ? 'active' : ''}" data-c-mode="post">Post</button>
            <button type="button" class="segmented-btn ${mode === 'moment' ? 'active' : ''}" data-c-mode="moment">Moment</button>
          </div>

          ${errorText ? `<div class="alert-error">${escapeHtml(errorText)}</div>` : ''}

          <form id="create-form" class="stack-md">
            <label class="field">
              <span class="field-label">Upload Photo or Video (stored on server)</span>
              <input type="file" id="create-file" accept="image/*,video/*" class="input" />
            </label>

            <div class="field">
              <span class="field-label">Or Pick Campus Preset Photo</span>
              <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">
                ${BESUGE_PRESET_MEDIA.slice(0, 8)
                  .map(
                    (item) => `
                    <button type="button" data-preset-url="${escapeHtml(item.url)}" style="border:2px solid ${selectedMediaUrl === item.url ? 'var(--accent-orange)' : 'transparent'};border-radius:8px;padding:0;overflow:hidden;aspect-ratio:1/1;background:#000">
                      <img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.label)}" style="width:100%;height:100%;object-fit:cover" />
                    </button>`
                  )
                  .join('')}
              </div>
            </div>

            ${
              mode === 'moment'
                ? `
                <label class="field">
                  <span class="field-label">Title</span>
                  <input class="input" id="create-title" required maxlength="140" placeholder="Late night fest rehearsal" />
                </label>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
                  <label class="field">
                    <span class="field-label">Mood</span>
                    <select class="select" id="create-mood">
                      ${MOMENT_MOODS.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('')}
                    </select>
                  </label>
                  <label class="field">
                    <span class="field-label">Date</span>
                    <input class="input" id="create-date" type="date" value="${new Date().toISOString().slice(0, 10)}" required />
                  </label>
                </div>
                <label class="field">
                  <span class="field-label">Story</span>
                  <textarea class="textarea" id="create-story" maxlength="600" placeholder="What made this moment unforgettable?"></textarea>
                </label>`
                : `
                <label class="field">
                  <span class="field-label">Caption</span>
                  <textarea class="textarea" id="create-caption" maxlength="1000" placeholder="Write a caption for your campus feed..."></textarea>
                </label>`
            }

            <div class="row-between">
              <button type="button" id="modal-cancel" class="btn btn-secondary">Cancel</button>
              <button type="submit" class="btn btn-primary">${mode === 'post' ? 'Publish Post' : 'Share Moment'}</button>
            </div>
          </form>
        </div>
      </div>
    `;

    modalRoot.querySelector('#create-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'create-backdrop') closeModal();
    });
    modalRoot.querySelector('#modal-close')?.addEventListener('click', closeModal);
    modalRoot.querySelector('#modal-cancel')?.addEventListener('click', closeModal);

    modalRoot.querySelectorAll('[data-c-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mode = btn.getAttribute('data-c-mode');
        errorText = '';
        draw();
      });
    });

    modalRoot.querySelectorAll('[data-preset-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedMediaUrl = btn.getAttribute('data-preset-url');
        selectedMediaType = 'image';
        draw();
      });
    });

    modalRoot.querySelector('#create-file')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const uploaded = await api.uploadMedia(file);
        selectedMediaUrl = uploaded.url;
        selectedMediaType = uploaded.mediaType;
        errorText = '';
      } catch (err) {
        errorText = err instanceof Error ? err.message : 'Upload failed.';
      }
      draw();
    });

    modalRoot.querySelector('#create-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        if (mode === 'post') {
          const caption = modalRoot.querySelector('#create-caption')?.value.trim() || '';
          const created = await api.createPost({
            mediaUrl: selectedMediaUrl,
            mediaType: selectedMediaType,
            caption,
          });
          state.posts = [created, ...state.posts];
          state.activeTab = 'feed';
        } else {
          const title = modalRoot.querySelector('#create-title')?.value.trim() || '';
          const mood = modalRoot.querySelector('#create-mood')?.value || 'Daily Glow';
          const memoryDate = modalRoot.querySelector('#create-date')?.value || new Date().toISOString().slice(0, 10);
          const story = modalRoot.querySelector('#create-story')?.value.trim() || '';
          const created = await api.createMoment({
            title,
            mood,
            memoryDate,
            story,
            mediaUrl: selectedMediaUrl,
            mediaType: selectedMediaType,
          });
          state.moments = [created, ...state.moments];
        }
        closeModal();
        render();
      } catch (err) {
        errorText = err instanceof Error ? err.message : 'Unable to save.';
        draw();
      }
    });
  };
  draw();
}

function openMomentModal(momentId) {
  const m = state.moments.find((x) => x.id === momentId);
  if (!m) return;
  state.seenMomentIds.add(m.id);
  const media = safeMediaUrl(m.mediaUrl);

  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="moment-backdrop">
      <div class="modal-panel stack-md">
        <div class="row-between">
          <div>
            <h2 class="display-font" style="margin:0;font-size:20px">${escapeHtml(m.title)}</h2>
            <div class="meta-line">${escapeHtml(m.authorName)} · ${escapeHtml(m.mood)} · ${escapeHtml(m.memoryDate)}</div>
          </div>
          <button type="button" id="modal-close" class="btn btn-ghost btn-icon" aria-label="Close">${iconSvg('close', 16)}</button>
        </div>

        <div class="post-media" style="margin-top:0">
          ${
            m.mediaType === 'video'
              ? `<video src="${escapeHtml(media)}" controls playsinline></video>`
              : `<img src="${escapeHtml(media)}" alt="${escapeHtml(m.title)}" referrerpolicy="no-referrer" />`
          }
        </div>

        ${m.story ? `<p style="margin:0;font-size:14px">${escapeHtml(m.story)}</p>` : ''}

        <div class="row-between" style="flex-wrap:wrap">
          <div class="row-center" style="flex-wrap:wrap">
            ${MOMENT_REACTION_EMOJIS.map((em) => {
              const count = Number(m.reactions?.[em] || 0);
              const active = m.myReaction === em;
              return `<button type="button" class="btn ${active ? 'btn-primary' : 'btn-secondary'} btn-sm" data-react-emoji="${escapeHtml(em)}">${escapeHtml(em)} <span class="mono">${count}</span></button>`;
            }).join('')}
          </div>
          ${m.authorId === state.currentUser.id ? `<button type="button" id="btn-del-moment" class="btn btn-danger btn-sm">Delete</button>` : ''}
        </div>
      </div>
    </div>
  `;

  modalRoot.querySelector('#moment-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'moment-backdrop') {
      closeModal();
      render();
    }
  });
  modalRoot.querySelector('#modal-close')?.addEventListener('click', () => {
    closeModal();
    render();
  });

  modalRoot.querySelectorAll('[data-react-emoji]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const emoji = btn.getAttribute('data-react-emoji');
      await api.reactMoment(m.id, emoji);
      state.moments = await api.listMoments().catch(() => state.moments);
      openMomentModal(m.id);
    });
  });

  modalRoot.querySelector('#btn-del-moment')?.addEventListener('click', async () => {
    await api.deleteMoment(m.id).catch(() => {});
    state.moments = state.moments.filter((x) => x.id !== m.id);
    closeModal();
    render();
  });
}

function openCreateGroupModal() {
  const me = state.currentUser;
  const classmates = state.users.filter(
    (u) => u.id !== me.id && areSameCollege(u.collegeName, me.collegeName)
  );
  let selectAllCollege = true;
  const selectedIds = new Set(classmates.map((c) => c.id));
  let errorText = '';

  const draw = () => {
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="group-backdrop">
        <div class="modal-panel stack-md">
          <div class="row-between">
            <h2 class="display-font" style="margin:0;font-size:20px">Create Campus Group</h2>
            <button type="button" id="modal-close" class="btn btn-ghost btn-icon" aria-label="Close">${iconSvg('close', 16)}</button>
          </div>
          <p class="meta-line" style="margin:0">
            Any new student signing in from ${escapeHtml(me.collegeName)} joins this group directly without permission. Max 100 members.
          </p>
          ${errorText ? `<div class="alert-error">${escapeHtml(errorText)}</div>` : ''}

          <form id="new-group-form" class="stack-md">
            <label class="field">
              <span class="field-label">Group Name</span>
              <input class="input" id="group-name-input" required minlength="2" maxlength="80" placeholder="Vemana Hackathon Squad" />
            </label>
            <label class="field">
              <span class="field-label">Description (optional)</span>
              <input class="input" id="group-desc-input" maxlength="240" placeholder="Notes, events & game nights" />
            </label>

            <label class="row-center" style="cursor:pointer;font-size:13px;font-weight:600">
              <input type="checkbox" id="chk-select-all" ${selectAllCollege ? 'checked' : ''} />
              Select All ${escapeHtml(me.collegeName)} Classmates (${classmates.length})
            </label>

            <div style="max-height:180px;overflow-y:auto;border:1px solid var(--border-hairline);border-radius:12px;padding:8px 12px">
              ${
                classmates.length
                  ? classmates
                      .map(
                        (c) => `
                        <label class="row-between" style="padding:6px 0;cursor:pointer;font-size:13px">
                          <span>${escapeHtml(c.displayName)} <span class="meta-line">@${escapeHtml(c.username)}</span></span>
                          <input type="checkbox" data-peer-chk="${c.id}" ${selectedIds.has(c.id) ? 'checked' : ''} />
                        </label>`
                      )
                      .join('')
                  : '<p class="meta-line">You are the first member — future classmates join automatically!</p>'
              }
            </div>

            <div class="row-between">
              <button type="button" id="modal-cancel" class="btn btn-secondary">Cancel</button>
              <button type="submit" class="btn btn-primary">Create Group</button>
            </div>
          </form>
        </div>
      </div>
    `;

    modalRoot.querySelector('#group-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'group-backdrop') closeModal();
    });
    modalRoot.querySelector('#modal-close')?.addEventListener('click', closeModal);
    modalRoot.querySelector('#modal-cancel')?.addEventListener('click', closeModal);

    modalRoot.querySelector('#chk-select-all')?.addEventListener('change', (e) => {
      selectAllCollege = e.target.checked;
      selectedIds.clear();
      if (selectAllCollege) classmates.forEach((c) => selectedIds.add(c.id));
      draw();
    });

    modalRoot.querySelectorAll('[data-peer-chk]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const id = Number(chk.getAttribute('data-peer-chk'));
        if (chk.checked) selectedIds.add(id);
        else {
          selectedIds.delete(id);
          selectAllCollege = false;
        }
      });
    });

    modalRoot.querySelector('#new-group-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const name = modalRoot.querySelector('#group-name-input')?.value.trim() || '';
        const description = modalRoot.querySelector('#group-desc-input')?.value.trim() || '';
        const created = await api.createGroup({
          name,
          description,
          memberIds: Array.from(selectedIds),
          selectAllCollege,
        });
        state.groups = [created, ...state.groups];
        await loadGroupConversation(created.id);
        closeModal();
        render();
      } catch (err) {
        errorText = err instanceof Error ? err.message : 'Unable to create group.';
        draw();
      }
    });
  };
  draw();
}

function openInviteModal() {
  const me = state.currentUser;
  const inviteUrl = getCampusInviteUrl();
  let query = '';
  let selectedGroupId = state.activeGroupId || state.groups[0]?.id || '';
  let statusMsg = '';
  let errorMsg = '';

  const renderPeerMatches = () => {
    const matches = getFilteredClassmates(query);
    if (!matches.length) {
      return `<p class="meta-line" style="margin:8px 0">No matching classmates from ${escapeHtml(me.collegeName)}. Share the invite link above so they join automatically.</p>`;
    }
    return matches
      .map(
        (u) => `
        <div class="peer-row">
          <div class="row-center" style="min-width:0">
            ${renderAvatarHtml(u.avatarUrl, u.displayName, 'avatar-sm')}
            <div style="min-width:0">
              <div style="font-weight:600;font-size:13px" class="truncate">${escapeHtml(u.displayName)}</div>
              <div class="meta-line truncate">@${escapeHtml(u.username)} · ${escapeHtml(u.department || u.collegeName)}</div>
            </div>
          </div>
          <div class="row-center">
            ${
              selectedGroupId
                ? `<button type="button" class="btn btn-secondary btn-sm" data-invite-add-group="${u.id}">Add to Group</button>`
                : ''
            }
            <button type="button" class="btn btn-violet btn-sm" data-invite-chat="${u.id}">Chat</button>
          </div>
        </div>`
      )
      .join('');
  };

  const wireMatchHandlers = () => {
    modalRoot.querySelectorAll('[data-invite-chat]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const peerId = Number(btn.getAttribute('data-invite-chat'));
        closeModal();
        state.activeTab = 'messages';
        await loadDmConversation(peerId);
        render();
      });
    });
    modalRoot.querySelectorAll('[data-invite-add-group]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!selectedGroupId) return;
        const uid = Number(btn.getAttribute('data-invite-add-group'));
        try {
          const res = await api.addGroupMembers(Number(selectedGroupId), { memberIds: [uid] });
          state.groups = await api.listGroups().catch(() => state.groups);
          statusMsg = res.added > 0 ? 'Added classmate to the group.' : 'Classmate is already in this group.';
          errorMsg = '';
          draw();
        } catch (err) {
          errorMsg = err instanceof Error ? err.message : 'Unable to add member.';
          draw();
        }
      });
    });
  };

  const draw = () => {
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="invite-backdrop">
        <div class="modal-panel stack-md">
          <div class="row-between">
            <h2 class="display-font" style="margin:0;font-size:20px">Add &amp; Connect ${escapeHtml(me.collegeName)}</h2>
            <button type="button" id="modal-close" class="btn btn-ghost btn-icon" aria-label="Close">${iconSvg('close', 16)}</button>
          </div>

          <p class="meta-line" style="margin:0">
            Share this link with friends at ${escapeHtml(me.collegeName)}. When they sign up or log in, they automatically connect with all classmates and join campus groups.
          </p>

          <div class="invite-link-row">
            <input type="text" class="input" id="invite-url-input" readonly value="${escapeHtml(inviteUrl)}" />
            <button type="button" id="btn-copy-invite" class="btn btn-primary btn-sm">${iconSvg('copy', 14)} Copy Link</button>
          </div>

          ${statusMsg ? `<div class="alert-success">${escapeHtml(statusMsg)}</div>` : ''}
          ${errorMsg ? `<div class="alert-error">${escapeHtml(errorMsg)}</div>` : ''}

          <div class="stack-md" style="border-top:1px solid var(--border-hairline);padding-top:12px">
            <div class="row-between" style="flex-wrap:wrap">
              <strong style="font-size:13px">Connect or Add to Group</strong>
              <button type="button" id="btn-sync-peers" class="btn btn-secondary btn-sm">${iconSvg('refresh', 13)} Sync Classmates</button>
            </div>

            ${
              state.groups.length
                ? `<label class="field">
                    <span class="field-label">Target Group</span>
                    <select class="select input-compact" id="invite-target-group">
                      ${state.groups
                        .map(
                          (g) => `<option value="${g.id}" ${Number(selectedGroupId) === g.id ? 'selected' : ''}>${escapeHtml(g.name)} (${Number(g.memberCount)}/100)</option>`
                        )
                        .join('')}
                    </select>
                  </label>
                  <form id="invite-ident-form" class="row-center">
                    <input class="input input-compact" id="invite-ident-input" placeholder="Add by @username or college email..." required />
                    <button type="submit" class="btn btn-secondary btn-sm">Add</button>
                  </form>`
                : ''
            }

            <input type="search" class="input input-compact" id="invite-peer-search" placeholder="Search ${escapeHtml(me.collegeName)} classmates..." value="${escapeHtml(query)}" />
            <div id="invite-peer-results" style="max-height:200px;overflow-y:auto">
              ${renderPeerMatches()}
            </div>
          </div>

          <div class="row-between" style="border-top:1px solid var(--border-hairline);padding-top:12px">
            <button type="button" id="btn-invite-new-group" class="btn btn-secondary btn-sm">Create Campus Group</button>
            <button type="button" id="modal-done" class="btn btn-ghost btn-sm">Done</button>
          </div>
        </div>
      </div>
    `;

    modalRoot.querySelector('#invite-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'invite-backdrop') closeModal();
    });
    modalRoot.querySelector('#modal-close')?.addEventListener('click', closeModal);
    modalRoot.querySelector('#modal-done')?.addEventListener('click', closeModal);

    modalRoot.querySelector('#btn-copy-invite')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(inviteUrl);
        statusMsg = 'Invite link copied. Send it to any Vemana classmate!';
      } catch {
        const input = modalRoot.querySelector('#invite-url-input');
        input?.select();
        statusMsg = 'Link selected — press Ctrl+C / Cmd+C to copy.';
      }
      errorMsg = '';
      draw();
    });

    modalRoot.querySelector('#btn-sync-peers')?.addEventListener('click', async () => {
      try {
        state.users = await api.connectCollege();
        state.groups = await api.listGroups().catch(() => state.groups);
        statusMsg = `Synced ${getFilteredClassmates('').length} classmates from ${me.collegeName}.`;
        errorMsg = '';
        draw();
        render();
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : 'Sync failed.';
        draw();
      }
    });

    modalRoot.querySelector('#invite-target-group')?.addEventListener('change', (e) => {
      selectedGroupId = e.target.value;
      const listEl = modalRoot.querySelector('#invite-peer-results');
      if (listEl) {
        listEl.innerHTML = renderPeerMatches();
        wireMatchHandlers();
      }
    });

    modalRoot.querySelector('#invite-ident-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!selectedGroupId) return;
      const ident = modalRoot.querySelector('#invite-ident-input')?.value.trim() || '';
      if (!ident) return;
      try {
        const res = await api.addGroupMembers(Number(selectedGroupId), { identifiers: [ident] });
        state.groups = await api.listGroups().catch(() => state.groups);
        if (res.added > 0) {
          statusMsg = `Added "${ident}" to the group.`;
          errorMsg = '';
        } else {
          errorMsg = `No new same-college classmate matched "${ident}". Share the invite link if they haven't joined yet.`;
          statusMsg = '';
        }
        draw();
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : 'Unable to add classmate.';
        draw();
      }
    });

    modalRoot.querySelector('#invite-peer-search')?.addEventListener('input', (e) => {
      query = e.target.value;
      const listEl = modalRoot.querySelector('#invite-peer-results');
      if (listEl) {
        listEl.innerHTML = renderPeerMatches();
        wireMatchHandlers();
      }
    });

    modalRoot.querySelector('#btn-invite-new-group')?.addEventListener('click', () => {
      openCreateGroupModal();
    });

    wireMatchHandlers();
  };

  draw();
}

function openGroupMembersModal(group) {
  const me = state.currentUser;
  const memberIds = new Set(state.groupMembers.map((m) => m.userId));
  const addable = state.users.filter(
    (u) => u.id !== me.id && areSameCollege(u.collegeName, group.collegeName) && !memberIds.has(u.id)
  );
  const isAdmin = group.myRole === 'admin';
  let identNote = '';

  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="gm-backdrop">
      <div class="modal-panel stack-md">
        <div class="row-between">
          <h2 class="display-font" style="margin:0;font-size:20px">${escapeHtml(group.name)} · Members</h2>
          <button type="button" id="modal-close" class="btn btn-ghost btn-icon" aria-label="Close">${iconSvg('close', 16)}</button>
        </div>

        <div style="max-height:220px;overflow-y:auto">
          ${state.groupMembers
            .map(
              (m) => `
              <div class="peer-row">
                <div class="row-center">
                  ${renderAvatarHtml(m.avatarUrl, m.displayName, 'avatar-sm')}
                  <div>
                    <div style="font-weight:600;font-size:13px">${escapeHtml(m.displayName)}</div>
                    <div class="meta-line">@${escapeHtml(m.username)} · ${escapeHtml(m.role)}</div>
                  </div>
                </div>
              </div>`
            )
            .join('')}
        </div>

        <form id="gm-ident-form" class="row-center" style="border-top:1px solid var(--border-hairline);padding-top:12px">
          <input class="input input-compact" id="gm-ident-input" placeholder="Add classmate by @username or email..." required />
          <button type="submit" class="btn btn-secondary btn-sm">Add</button>
        </form>
        <div id="gm-ident-note"></div>

        ${
          addable.length > 0
            ? `<div class="stack-md" style="border-top:1px solid var(--border-hairline);padding-top:12px">
                <div class="row-between">
                  <strong style="font-size:13px">Add Same-College Classmates</strong>
                  <button type="button" id="btn-add-all-college" class="btn btn-violet btn-sm">Add All College</button>
                </div>
                <div style="max-height:140px;overflow-y:auto">
                  ${addable
                    .map(
                      (u) => `
                      <div class="peer-row">
                        <span style="font-size:13px">${escapeHtml(u.displayName)}</span>
                        <button type="button" class="btn btn-secondary btn-sm" data-add-member="${u.id}">Add</button>
                      </div>`
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }

        ${
          isAdmin
            ? `<div style="border-top:1px solid var(--border-hairline);padding-top:12px" class="row-between">
                <span class="meta-line">Admin Actions</span>
                <button type="button" id="btn-delete-group" class="btn btn-danger btn-sm">Delete Group</button>
              </div>`
            : ''
        }
      </div>
    </div>
  `;

  modalRoot.querySelector('#gm-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'gm-backdrop') closeModal();
  });
  modalRoot.querySelector('#modal-close')?.addEventListener('click', closeModal);

  modalRoot.querySelector('#gm-ident-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ident = modalRoot.querySelector('#gm-ident-input')?.value.trim() || '';
    if (!ident) return;
    try {
      const res = await api.addGroupMembers(group.id, { identifiers: [ident] });
      state.groups = await api.listGroups();
      await loadGroupConversation(group.id);
      if (res.added > 0) {
        openGroupMembersModal(state.groups.find((g) => g.id === group.id) || group);
        render();
      } else {
        identNote = `No new classmate from ${group.collegeName} matched "${ident}".`;
        const noteEl = modalRoot.querySelector('#gm-ident-note');
        if (noteEl) noteEl.innerHTML = `<div class="alert-error">${escapeHtml(identNote)}</div>`;
      }
    } catch (err) {
      const noteEl = modalRoot.querySelector('#gm-ident-note');
      if (noteEl) noteEl.innerHTML = `<div class="alert-error">${escapeHtml(err instanceof Error ? err.message : 'Unable to add member.')}</div>`;
    }
  });

  modalRoot.querySelector('#btn-add-all-college')?.addEventListener('click', async () => {
    await api.addGroupMembers(group.id, { selectAllCollege: true });
    state.groups = await api.listGroups();
    await loadGroupConversation(group.id);
    openGroupMembersModal(state.groups.find((g) => g.id === group.id) || group);
    render();
  });

  modalRoot.querySelectorAll('[data-add-member]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const uid = Number(btn.getAttribute('data-add-member'));
      await api.addGroupMembers(group.id, { memberIds: [uid] });
      state.groups = await api.listGroups();
      await loadGroupConversation(group.id);
      openGroupMembersModal(state.groups.find((g) => g.id === group.id) || group);
      render();
    });
  });

  modalRoot.querySelector('#btn-delete-group')?.addEventListener('click', async () => {
    await api.deleteGroup(group.id);
    state.groups = state.groups.filter((g) => g.id !== group.id);
    state.activeGroupId = state.groups[0]?.id || null;
    closeModal();
    if (state.activeGroupId) await loadGroupConversation(state.activeGroupId);
    render();
  });
}

function openProfileModal() {
  const me = state.currentUser;
  let errorText = '';

  const draw = () => {
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="prof-backdrop">
        <div class="modal-panel stack-md">
          <div class="row-between">
            <h2 class="display-font" style="margin:0;font-size:20px">Profile &amp; Account</h2>
            <button type="button" id="modal-close" class="btn btn-ghost btn-icon" aria-label="Close">${iconSvg('close', 16)}</button>
          </div>
          ${errorText ? `<div class="alert-error">${escapeHtml(errorText)}</div>` : ''}
          <form id="profile-form" class="stack-md">
            <label class="field">
              <span class="field-label">Display Name</span>
              <input class="input" id="prof-name" required maxlength="64" value="${escapeHtml(me.displayName)}" />
            </label>
            <label class="field">
              <span class="field-label">College</span>
              <input class="input" id="prof-college" required maxlength="120" value="${escapeHtml(me.collegeName)}" />
            </label>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
              <label class="field">
                <span class="field-label">Department</span>
                <input class="input" id="prof-dept" maxlength="80" value="${escapeHtml(me.department || '')}" />
              </label>
              <label class="field">
                <span class="field-label">Batch Year</span>
                <input class="input" id="prof-grad" maxlength="12" value="${escapeHtml(me.gradYear || '')}" />
              </label>
            </div>
            <label class="field">
              <span class="field-label">Bio</span>
              <textarea class="textarea" id="prof-bio" maxlength="280">${escapeHtml(me.bio || '')}</textarea>
            </label>
            <div class="row-between">
              <button type="button" id="btn-logout" class="btn btn-danger">Sign Out</button>
              <button type="submit" class="btn btn-primary">Save Profile</button>
            </div>
          </form>
        </div>
      </div>
    `;

    modalRoot.querySelector('#prof-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'prof-backdrop') closeModal();
    });
    modalRoot.querySelector('#modal-close')?.addEventListener('click', closeModal);

    modalRoot.querySelector('#btn-logout')?.addEventListener('click', () => {
      stopLiveSync();
      setAuthToken(null);
      wsAuthed = false;
      pendingWsQueue = [];
      state.wsConnected = false;
      state.ws?.close();
      state.currentUser = null;
      state.publicRooms = [];
      state.activeRoom = null;
      state.activeGroupId = null;
      state.activePeerId = null;
      closeModal();
      render();
    });

    modalRoot.querySelector('#profile-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const updated = await api.updateProfile({
          displayName: modalRoot.querySelector('#prof-name')?.value.trim(),
          collegeName: modalRoot.querySelector('#prof-college')?.value.trim(),
          department: modalRoot.querySelector('#prof-dept')?.value.trim(),
          gradYear: modalRoot.querySelector('#prof-grad')?.value.trim(),
          bio: modalRoot.querySelector('#prof-bio')?.value.trim(),
        });
        state.currentUser = updated;
        await hydrateWorkspace();
        closeModal();
        render();
      } catch (err) {
        errorText = err instanceof Error ? err.message : 'Unable to save profile.';
        draw();
      }
    });
  };
  draw();
}

render();
