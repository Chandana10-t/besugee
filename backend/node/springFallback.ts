import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_FILE = path.join(DATA_DIR, 'besuge_v1_store.json');
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const MAX_AUTO_COLLEGE_PEERS = 100;
const MAX_GROUP_MEMBERS = 100;

const COLLEGE_ALIASES: Record<string, string> = {
  vemana: 'vemana institute of technology',
  'vemana institute of technology': 'vemana institute of technology',
  'vemana college': 'vemana institute of technology',
  'vemana it': 'vemana institute of technology',
  'vemana inst of tech': 'vemana institute of technology',
  vkit: 'vemana institute of technology',
};

export function normalizeCollegeKey(collegeName?: string | null): string {
  const cleaned = (collegeName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  return COLLEGE_ALIASES[cleaned] || cleaned;
}

export function areSameCollege(a?: string | null, b?: string | null): boolean {
  const ka = normalizeCollegeKey(a);
  const kb = normalizeCollegeKey(b);
  return Boolean(ka && kb && ka === kb);
}

export function canonicalCollegeDisplay(collegeName?: string | null): string {
  const raw = (collegeName || '').trim();
  if (!raw) return 'Besuge Campus';
  if (normalizeCollegeKey(raw) === 'vemana institute of technology') {
    return 'Vemana Institute of Technology';
  }
  return raw;
}

const JWT_SIGNING_SECRET = (() => {
  const envSecret = (process.env.JWT_SECRET || '').trim();
  if (envSecret.length >= 32) return envSecret;
  const keyFile = path.join(DATA_DIR, 'v1_jwt_secret');
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf-8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch {
    // Ignore read error and fall back to runtime secret
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(keyFile, generated, { encoding: 'utf-8', mode: 0o600 });
  } catch {
    // Ephemeral fallback if filesystem is read-only
  }
  return generated;
})();

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signJwt(userId: number, email: string, username: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const payload = Buffer.from(JSON.stringify({ sub: String(userId), email, username, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SIGNING_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function verifyJwt(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', JWT_SIGNING_SECRET).update(`${header}.${payload}`).digest('base64url');
  if (sig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as { sub?: string; exp?: number };
    if (!data.sub || !data.exp || data.exp * 1000 < Date.now()) return null;
    const id = Number(data.sub);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

interface StoredUser {
  id: number;
  username: string;
  email: string;
  passwordHash: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  collegeName: string;
  gradYear: string;
  department: string;
  mfaEnabled: boolean;
  isPublic: boolean;
  createdAt: string;
}

interface StoredFollow {
  followerId: number;
  targetId: number;
  createdAt: string;
}

interface StoredPost {
  id: number;
  authorId: number;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  caption: string;
  likedByIds: number[];
  createdAt: string;
}

interface StoredComment {
  id: number;
  postId: number;
  authorId: number;
  text: string;
  createdAt: string;
}

interface StoredMoment {
  id: number;
  authorId: number;
  title: string;
  story: string;
  mood: string;
  memoryDate: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  reactionsByUser: Record<string, string>;
  createdAt: string;
}

interface StoredMessage {
  id: number;
  conversationKey: string;
  senderId: number;
  recipientId: number;
  text: string;
  mediaUrl: string | null;
  createdAt: string;
}

interface StoredGroup {
  id: number;
  name: string;
  description: string;
  collegeName: string;
  createdBy: number;
  memberRoles: Record<string, 'admin' | 'member'>;
  leftUserIds: number[];
  lastMessage: string;
  lastSenderId: number | null;
  lastSenderName: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredGroupMessage {
  id: number;
  groupId: number;
  senderId: number;
  text: string;
  createdAt: string;
}

interface StoredGameMatch {
  id: number;
  roomCode: string;
  gameType: string;
  hostId: number;
  winnerName: string;
  playerCount: number;
  topScore: number;
  createdAt: string;
}

interface StoreState {
  nextId: number;
  users: StoredUser[];
  follows: StoredFollow[];
  posts: StoredPost[];
  comments: StoredComment[];
  moments: StoredMoment[];
  messages: StoredMessage[];
  groups: StoredGroup[];
  groupMessages: StoredGroupMessage[];
  gameMatches: StoredGameMatch[];
}

function buildSeedStore(): StoreState {
  const now = Date.now();
  const iso = (offsetMin: number) => new Date(now - offsetMin * 60_000).toISOString();
  const demoPassHash = hashPassword('besuge-campus-demo-2026');

  const users: StoredUser[] = [
    {
      id: 1,
      username: 'ananya.rao',
      email: 'ananya@vemana.edu',
      passwordHash: demoPassHash,
      displayName: 'Ananya Rao',
      avatarUrl: './assets/images/besuge_rooftop_hangout_1795669288170.jpg',
      bio: 'CSE junior at Vemana · UI sketches, iced filter coffee & Ludo nights.',
      collegeName: 'Vemana Institute of Technology',
      gradYear: '2026',
      department: 'Computer Science',
      mfaEnabled: false,
      isPublic: true,
      createdAt: iso(420),
    },
    {
      id: 2,
      username: 'kabir.m',
      email: 'kabir@vemana.edu',
      passwordHash: demoPassHash,
      displayName: 'Kabir Mehta',
      avatarUrl: './assets/images/besuge_post_campus_sunset_1795542969513.jpg',
      bio: 'Golden-hour photography & Word Hunt speedrunner at Vemana.',
      collegeName: 'Vemana Institute of Technology',
      gradYear: '2026',
      department: 'Information Science',
      mfaEnabled: false,
      isPublic: true,
      createdAt: iso(380),
    },
    {
      id: 3,
      username: 'maya.lin',
      email: 'maya@vemana.edu',
      passwordHash: demoPassHash,
      displayName: 'Maya Lin',
      avatarUrl: './assets/images/besuge_bookshop_desk_1795669288020.jpg',
      bio: 'Sketchbook collector · Always down for Sketch & Guess.',
      collegeName: 'Vemana Institute of Technology',
      gradYear: '2027',
      department: 'Electronics & Comm',
      mfaEnabled: false,
      isPublic: true,
      createdAt: iso(340),
    },
    {
      id: 4,
      username: 'rohan.v',
      email: 'rohan@vemana.edu',
      passwordHash: demoPassHash,
      displayName: 'Rohan Verma',
      avatarUrl: './assets/images/besuge_neon_concert_1795669288992.jpg',
      bio: 'Acoustic guitar, coastal drives & 3x3 sliding puzzle sprints.',
      collegeName: 'Vemana Institute of Technology',
      gradYear: '2025',
      department: 'Mechanical Engineering',
      mfaEnabled: false,
      isPublic: true,
      createdAt: iso(300),
    },
    {
      id: 5,
      username: 'sofia.chen',
      email: 'sofia@vemana.edu',
      passwordHash: demoPassHash,
      displayName: 'Sofia Chen',
      avatarUrl: './assets/images/besuge_vinyl_picnic_1795669290022.jpg',
      bio: 'Data club coordinator & Emoji Trivia champion.',
      collegeName: 'Vemana Institute of Technology',
      gradYear: '2026',
      department: 'AI & Data Science',
      mfaEnabled: false,
      isPublic: true,
      createdAt: iso(260),
    },
  ];

  const follows: StoredFollow[] = [];
  for (const a of users) {
    for (const b of users) {
      if (a.id !== b.id) {
        follows.push({ followerId: a.id, targetId: b.id, createdAt: iso(250) });
      }
    }
  }

  const posts: StoredPost[] = [
    {
      id: 101,
      authorId: 1,
      mediaUrl: './assets/images/besuge_post_campus_sunset_1795542969513.jpg',
      mediaType: 'image',
      caption: 'Golden hour right above the Vemana quad after project reviews.',
      likedByIds: [2, 3, 5],
      createdAt: iso(110),
    },
    {
      id: 102,
      authorId: 2,
      mediaUrl: './assets/images/besuge_post_coffee_studio_1795542969305.jpg',
      mediaType: 'image',
      caption: 'Filter coffee + debugging sprint before our evening Ludo room opens.',
      likedByIds: [1, 4],
      createdAt: iso(75),
    },
    {
      id: 103,
      authorId: 3,
      mediaUrl: './assets/images/besuge_bookshop_desk_1795669288020.jpg',
      mediaType: 'image',
      caption: 'Quiet sketchbook corner on campus before the afternoon lecture.',
      likedByIds: [1, 2, 4, 5],
      createdAt: iso(40),
    },
  ];

  const comments: StoredComment[] = [
    {
      id: 201,
      postId: 101,
      authorId: 2,
      text: 'The lighting on the quad was unreal today!',
      createdAt: iso(90),
    },
  ];

  const moments: StoredMoment[] = [
    {
      id: 301,
      authorId: 4,
      title: 'Fest Night Encore',
      story: 'Stage lights, acoustic encores, and the entire Vemana batch singing along.',
      mood: 'Campus Fest',
      memoryDate: new Date().toISOString().slice(0, 10),
      mediaUrl: './assets/images/besuge_moment_fest_night_1795542969924.jpg',
      mediaType: 'image',
      reactionsByUser: { '1': '🔥', '2': '🥳', '5': '✨' },
      createdAt: iso(140),
    },
    {
      id: 302,
      authorId: 5,
      title: 'Coastal Highway Run',
      story: 'Spontaneous sunrise drive with playlists blasting all the way to the coast.',
      mood: 'Road Trip',
      memoryDate: new Date().toISOString().slice(0, 10),
      mediaUrl: './assets/images/besuge_moment_roadtrip_1795542971289.jpg',
      mediaType: 'image',
      reactionsByUser: { '1': '💛', '3': '🔥' },
      createdAt: iso(85),
    },
  ];

  const groups: StoredGroup[] = [
    {
      id: 401,
      name: 'Vemana Campus Hangout',
      description: 'Official classmate circle — new Vemana students join automatically.',
      collegeName: 'Vemana Institute of Technology',
      createdBy: 1,
      memberRoles: { '1': 'admin', '2': 'member', '3': 'member', '4': 'member', '5': 'member' },
      leftUserIds: [],
      lastMessage: 'Welcome to Vemana Campus Hangout! Drop game codes or notes anytime.',
      lastSenderId: 1,
      lastSenderName: 'Ananya Rao',
      createdAt: iso(200),
      updatedAt: iso(25),
    },
  ];

  const groupMessages: StoredGroupMessage[] = [
    {
      id: 501,
      groupId: 401,
      senderId: 1,
      text: 'Welcome to Vemana Campus Hangout! Drop game codes or notes anytime.',
      createdAt: iso(25),
    },
    {
      id: 502,
      groupId: 401,
      senderId: 2,
      text: 'Who is down for Word Hunt or Ludo tonight? Join BSG-482A whenever!',
      createdAt: iso(15),
    },
  ];

  const gameMatches: StoredGameMatch[] = [
    {
      id: 601,
      roomCode: 'BSG-482A',
      gameType: 'word-hunt',
      hostId: 2,
      winnerName: 'Kabir Mehta',
      playerCount: 3,
      topScore: 280,
      createdAt: iso(180),
    },
  ];

  return {
    nextId: 1000,
    users,
    follows,
    posts,
    comments,
    moments,
    messages: [],
    groups,
    groupMessages,
    gameMatches,
  };
}

function loadStore(): StoreState {
  try {
    if (fs.existsSync(STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf-8')) as StoreState;
      if (parsed && Array.isArray(parsed.users) && parsed.users.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Rebuild seed store if corrupted
  }
  const seed = buildSeedStore();
  saveStore(seed);
  return seed;
}

function saveStore(store: StoreState): void {
  try {
    fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), 'utf-8');
  } catch {
    // Ignore storage write error
  }
}

function syncCollegeForUser(store: StoreState, user: StoredUser): void {
  if (!normalizeCollegeKey(user.collegeName)) return;

  const samePeers = store.users
    .filter((u) => u.id !== user.id && areSameCollege(u.collegeName, user.collegeName))
    .slice(0, MAX_AUTO_COLLEGE_PEERS);

  for (const peer of samePeers) {
    if (!store.follows.some((f) => f.followerId === user.id && f.targetId === peer.id)) {
      store.follows.push({ followerId: user.id, targetId: peer.id, createdAt: new Date().toISOString() });
    }
    if (!store.follows.some((f) => f.followerId === peer.id && f.targetId === user.id)) {
      store.follows.push({ followerId: peer.id, targetId: user.id, createdAt: new Date().toISOString() });
    }
  }

  for (const group of store.groups) {
    if (!areSameCollege(group.collegeName, user.collegeName)) continue;
    const key = String(user.id);
    if (group.memberRoles[key]) continue;
    if (group.leftUserIds.includes(user.id)) continue;
    if (Object.keys(group.memberRoles).length >= MAX_GROUP_MEMBERS) continue;
    group.memberRoles[key] = 'member';
  }
}

function toUserDto(store: StoreState, u: StoredUser) {
  const followersCount = store.follows.filter((f) => f.targetId === u.id).length;
  const followingCount = store.follows.filter((f) => f.followerId === u.id).length;
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    avatarUrl: u.avatarUrl || '',
    bio: u.bio || '',
    collegeName: u.collegeName,
    gradYear: u.gradYear || '',
    department: u.department || '',
    mfaEnabled: u.mfaEnabled,
    isPublic: u.isPublic,
    followersCount,
    followingCount,
    createdAt: u.createdAt,
  };
}

function toGroupDto(g: StoredGroup, currentUserId: number) {
  const memberIds = Object.keys(g.memberRoles).map(Number);
  return {
    id: g.id,
    name: g.name,
    description: g.description,
    collegeName: g.collegeName,
    createdBy: g.createdBy,
    memberIds,
    memberCount: memberIds.length,
    myRole: g.memberRoles[String(currentUserId)] || 'member',
    lastMessage: g.lastMessage,
    lastSenderId: g.lastSenderId,
    lastSenderName: g.lastSenderName,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
  };
}

const ALLOWED_MIME_MAP: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

const uploadMiddleware = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const ext = ALLOWED_MIME_MAP[file.mimetype] || '.bin';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME_MAP[file.mimetype]) cb(null, true);
    else cb(new Error('Unsupported media format. Use JPG, PNG, WebP, GIF, MP4, or WebM.'));
  },
});

export function createSpringFallbackRouter(): express.Router {
  const router = express.Router();

  interface FallbackReq extends express.Request {
    currentUser?: StoredUser;
    store?: StoreState;
  }

  function requireAuth(req: FallbackReq, res: express.Response, next: express.NextFunction) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const userId = token ? verifyJwt(token) : null;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized: valid sign-in required' });
      return;
    }
    const store = loadStore();
    const user = store.users.find((u) => u.id === userId);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized: user not found' });
      return;
    }
    req.store = store;
    req.currentUser = user;
    next();
  }

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'besuge-api-node-fallback' });
  });

  router.get('/uploads/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
      res.status(400).end();
      return;
    }
    const resolved = path.resolve(UPLOADS_DIR, filename);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolved);
  });

  router.post('/uploads', requireAuth, (req, res) => {
    uploadMiddleware.single('media')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No media file provided.' });
        return;
      }
      const mediaType = req.file.mimetype.startsWith('video/') ? 'video' : 'image';
      res.status(201).json({
        url: `/api/v1/uploads/${req.file.filename}`,
        mediaType,
        size: req.file.size,
      });
    });
  });

  router.post('/auth/register', (req, res) => {
    const body = (req.body || {}) as {
      username?: string;
      email?: string;
      password?: string;
      displayName?: string;
      collegeName?: string;
      department?: string;
      gradYear?: string;
    };
    const email = String(body.email || '').trim().toLowerCase();
    const username = String(body.username || '').trim().toLowerCase().replace(/[^a-z0-9_.]/g, '');
    const password = String(body.password || '');
    const displayName = String(body.displayName || '').trim();
    const collegeName = canonicalCollegeDisplay(String(body.collegeName || ''));

    if (!email.includes('@') || username.length < 2 || password.length < 6 || !displayName) {
      res.status(400).json({ error: 'Valid username, email, displayName, and 6+ char password are required.' });
      return;
    }

    const store = loadStore();
    if (store.users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'Email already registered.' });
      return;
    }
    if (store.users.some((u) => u.username === username)) {
      res.status(409).json({ error: 'Username already taken.' });
      return;
    }

    const user: StoredUser = {
      id: ++store.nextId,
      username: username.slice(0, 32),
      email: email.slice(0, 254),
      passwordHash: hashPassword(password),
      displayName: displayName.slice(0, 64),
      avatarUrl: '',
      bio: '',
      collegeName: collegeName.slice(0, 120),
      gradYear: String(body.gradYear || '').trim().slice(0, 12),
      department: String(body.department || '').trim().slice(0, 80),
      mfaEnabled: false,
      isPublic: true,
      createdAt: new Date().toISOString(),
    };

    store.users.unshift(user);
    syncCollegeForUser(store, user);
    saveStore(store);

    const token = signJwt(user.id, user.email, user.username);
    res.status(201).json({ token, user: toUserDto(store, user) });
  });

  router.post('/auth/login', (req, res) => {
    const body = (req.body || {}) as { email?: string; password?: string };
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    const store = loadStore();
    const user = store.users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    syncCollegeForUser(store, user);
    saveStore(store);

    const token = signJwt(user.id, user.email, user.username);
    res.json({ token, user: toUserDto(store, user) });
  });

  router.get('/auth/me', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const user = req.currentUser!;
    syncCollegeForUser(store, user);
    saveStore(store);
    res.json(toUserDto(store, user));
  });

  router.put('/users/me', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const user = req.currentUser!;
    const body = (req.body || {}) as {
      displayName?: string;
      bio?: string;
      department?: string;
      gradYear?: string;
      collegeName?: string;
      avatarUrl?: string;
    };
    if (body.displayName && body.displayName.trim()) user.displayName = body.displayName.trim().slice(0, 64);
    if (body.bio !== undefined) user.bio = String(body.bio).trim().slice(0, 280);
    if (body.department !== undefined) user.department = String(body.department).trim().slice(0, 80);
    if (body.gradYear !== undefined) user.gradYear = String(body.gradYear).trim().slice(0, 12);
    if (body.collegeName && body.collegeName.trim().length >= 2) {
      user.collegeName = canonicalCollegeDisplay(body.collegeName);
    }
    if (body.avatarUrl !== undefined) user.avatarUrl = String(body.avatarUrl).trim().slice(0, 1024);

    syncCollegeForUser(store, user);
    saveStore(store);
    res.json(toUserDto(store, user));
  });

  router.get('/users', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const peers = store.users
      .filter((u) => u.isPublic && areSameCollege(me.collegeName, u.collegeName))
      .map((u) => toUserDto(store, u));
    res.json(peers);
  });

  router.post('/users/connect-college', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    syncCollegeForUser(store, me);
    saveStore(store);
    const peers = store.users
      .filter((u) => u.isPublic && areSameCollege(me.collegeName, u.collegeName))
      .map((u) => toUserDto(store, u));
    res.json(peers);
  });

  router.get('/users/:id', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const id = Number(req.params.id);
    const user = store.users.find((u) => u.id === id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json(toUserDto(store, user));
  });

  router.get('/users/:id/followers', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const id = Number(req.params.id);
    const list = store.follows
      .filter((f) => f.targetId === id)
      .map((f) => store.users.find((u) => u.id === f.followerId))
      .filter((u): u is StoredUser => Boolean(u))
      .map((u) => toUserDto(store, u));
    res.json(list);
  });

  router.get('/users/:id/following', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const id = Number(req.params.id);
    const list = store.follows
      .filter((f) => f.followerId === id)
      .map((f) => store.users.find((u) => u.id === f.targetId))
      .filter((u): u is StoredUser => Boolean(u))
      .map((u) => toUserDto(store, u));
    res.json(list);
  });

  router.post('/users/:targetId/follow', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const targetId = Number(req.params.targetId);
    if (me.id === targetId) {
      res.status(400).json({ error: 'You cannot follow yourself.' });
      return;
    }
    const target = store.users.find((u) => u.id === targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const idx = store.follows.findIndex((f) => f.followerId === me.id && f.targetId === targetId);
    let following: boolean;
    if (idx !== -1) {
      store.follows.splice(idx, 1);
      following = false;
    } else {
      store.follows.push({ followerId: me.id, targetId, createdAt: new Date().toISOString() });
      following = true;
    }
    saveStore(store);
    res.json({
      following,
      followersCount: store.follows.filter((f) => f.targetId === targetId).length,
      followingCount: store.follows.filter((f) => f.followerId === me.id).length,
    });
  });

  // Posts
  function mapPostDto(store: StoreState, p: StoredPost, viewerId: number) {
    const author = store.users.find((u) => u.id === p.authorId);
    const commentsCount = store.comments.filter((c) => c.postId === p.id).length;
    return {
      id: p.id,
      authorId: p.authorId,
      authorName: author?.displayName || 'Campus Member',
      authorUsername: author?.username || 'member',
      authorAvatar: author?.avatarUrl || '',
      authorCollege: author?.collegeName || 'Besuge Campus',
      mediaUrl: p.mediaUrl,
      mediaType: p.mediaType,
      caption: p.caption,
      likesCount: p.likedByIds.length,
      commentsCount,
      likedByMe: p.likedByIds.includes(viewerId),
      createdAt: p.createdAt,
    };
  }

  router.get('/posts', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const list = [...store.posts]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((p) => mapPostDto(store, p, me.id));
    res.json(list);
  });

  router.post('/posts', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const body = (req.body || {}) as { mediaUrl?: string; mediaType?: string; caption?: string };
    const mediaUrl = String(body.mediaUrl || '').trim();
    if (!mediaUrl) {
      res.status(400).json({ error: 'mediaUrl is required.' });
      return;
    }
    const post: StoredPost = {
      id: ++store.nextId,
      authorId: me.id,
      mediaUrl: mediaUrl.slice(0, 2048),
      mediaType: body.mediaType === 'video' ? 'video' : 'image',
      caption: String(body.caption || '').trim().slice(0, 1000),
      likedByIds: [],
      createdAt: new Date().toISOString(),
    };
    store.posts.unshift(post);
    saveStore(store);
    res.status(201).json(mapPostDto(store, post, me.id));
  });

  router.post('/posts/:postId/like', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const postId = Number(req.params.postId);
    const post = store.posts.find((p) => p.id === postId);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    const idx = post.likedByIds.indexOf(me.id);
    let liked: boolean;
    if (idx !== -1) {
      post.likedByIds.splice(idx, 1);
      liked = false;
    } else {
      post.likedByIds.push(me.id);
      liked = true;
    }
    saveStore(store);
    res.json({ liked, likesCount: post.likedByIds.length });
  });

  router.get('/posts/:postId/comments', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const postId = Number(req.params.postId);
    const list = store.comments
      .filter((c) => c.postId === postId)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .map((c) => {
        const author = store.users.find((u) => u.id === c.authorId);
        return {
          id: c.id,
          authorId: c.authorId,
          authorName: author?.displayName || 'Member',
          authorUsername: author?.username || 'member',
          authorAvatar: author?.avatarUrl || '',
          text: c.text,
          createdAt: c.createdAt,
        };
      });
    res.json(list);
  });

  router.post('/posts/:postId/comments', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const postId = Number(req.params.postId);
    const post = store.posts.find((p) => p.id === postId);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    const text = String((req.body as { text?: string })?.text || '').trim();
    if (!text) {
      res.status(400).json({ error: 'Comment text is required.' });
      return;
    }
    const comment: StoredComment = {
      id: ++store.nextId,
      postId,
      authorId: me.id,
      text: text.slice(0, 500),
      createdAt: new Date().toISOString(),
    };
    store.comments.push(comment);
    saveStore(store);
    res.status(201).json({
      id: comment.id,
      authorId: me.id,
      authorName: me.displayName,
      authorUsername: me.username,
      authorAvatar: me.avatarUrl || '',
      text: comment.text,
      createdAt: comment.createdAt,
    });
  });

  router.delete('/posts/:postId', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const postId = Number(req.params.postId);
    const idx = store.posts.findIndex((p) => p.id === postId);
    if (idx === -1) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    if (store.posts[idx].authorId !== me.id) {
      res.status(403).json({ error: 'Only the post author can delete it.' });
      return;
    }
    store.posts.splice(idx, 1);
    store.comments = store.comments.filter((c) => c.postId !== postId);
    saveStore(store);
    res.json({ deleted: true });
  });

  // Moments
  function mapMomentDto(store: StoreState, m: StoredMoment, viewerId: number) {
    const author = store.users.find((u) => u.id === m.authorId);
    const counts: Record<string, number> = {};
    for (const emoji of Object.values(m.reactionsByUser)) {
      counts[emoji] = (counts[emoji] || 0) + 1;
    }
    return {
      id: m.id,
      authorId: m.authorId,
      authorName: author?.displayName || 'Member',
      authorUsername: author?.username || 'member',
      authorAvatar: author?.avatarUrl || '',
      authorCollege: author?.collegeName || 'Besuge Campus',
      title: m.title,
      story: m.story,
      mood: m.mood,
      memoryDate: m.memoryDate,
      mediaUrl: m.mediaUrl,
      mediaType: m.mediaType,
      reactions: counts,
      reactionsCount: Object.keys(m.reactionsByUser).length,
      myReaction: m.reactionsByUser[String(viewerId)] || null,
      createdAt: m.createdAt,
    };
  }

  router.get('/moments', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const list = [...store.moments]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((m) => mapMomentDto(store, m, me.id));
    res.json(list);
  });

  router.post('/moments', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const body = (req.body || {}) as {
      title?: string;
      story?: string;
      mood?: string;
      memoryDate?: string;
      mediaUrl?: string;
      mediaType?: string;
    };
    const title = String(body.title || '').trim();
    const mediaUrl = String(body.mediaUrl || '').trim();
    if (!title || !mediaUrl) {
      res.status(400).json({ error: 'title and mediaUrl are required.' });
      return;
    }
    const moment: StoredMoment = {
      id: ++store.nextId,
      authorId: me.id,
      title: title.slice(0, 140),
      story: String(body.story || '').trim().slice(0, 600),
      mood: String(body.mood || 'Daily Glow').trim().slice(0, 40),
      memoryDate: String(body.memoryDate || new Date().toISOString().slice(0, 10)).slice(0, 24),
      mediaUrl: mediaUrl.slice(0, 2048),
      mediaType: body.mediaType === 'video' ? 'video' : 'image',
      reactionsByUser: {},
      createdAt: new Date().toISOString(),
    };
    store.moments.unshift(moment);
    saveStore(store);
    res.status(201).json(mapMomentDto(store, moment, me.id));
  });

  router.post('/moments/:momentId/react', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const momentId = Number(req.params.momentId);
    const moment = store.moments.find((m) => m.id === momentId);
    if (!moment) {
      res.status(404).json({ error: 'Moment not found.' });
      return;
    }
    const emoji = String((req.body as { emoji?: string })?.emoji || '').trim().slice(0, 16);
    if (!emoji) {
      res.status(400).json({ error: 'emoji is required.' });
      return;
    }
    const key = String(me.id);
    let resultEmoji: string | null;
    if (moment.reactionsByUser[key] === emoji) {
      delete moment.reactionsByUser[key];
      resultEmoji = null;
    } else {
      moment.reactionsByUser[key] = emoji;
      resultEmoji = emoji;
    }
    saveStore(store);
    res.json({
      emoji: resultEmoji,
      reactionsCount: Object.keys(moment.reactionsByUser).length,
    });
  });

  router.delete('/moments/:momentId', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const momentId = Number(req.params.momentId);
    const idx = store.moments.findIndex((m) => m.id === momentId);
    if (idx === -1) {
      res.status(404).json({ error: 'Moment not found.' });
      return;
    }
    if (store.moments[idx].authorId !== me.id) {
      res.status(403).json({ error: 'Only the moment author can delete it.' });
      return;
    }
    store.moments.splice(idx, 1);
    saveStore(store);
    res.json({ deleted: true });
  });

  // Direct Messages
  function convKey(a: number, b: number): string {
    return `${Math.min(a, b)}_${Math.max(a, b)}`;
  }

  router.get('/messages/conversations', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const list = store.messages
      .filter((m) => m.senderId === me.id || m.recipientId === me.id)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    res.json(list);
  });

  router.get('/messages/with/:peerId', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const peerId = Number(req.params.peerId);
    const key = convKey(me.id, peerId);
    const list = store.messages
      .filter((m) => m.conversationKey === key)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    res.json(list);
  });

  router.post('/messages', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const body = (req.body || {}) as { recipientId?: number; text?: string; mediaUrl?: string };
    const recipientId = Number(body.recipientId);
    const text = String(body.text || '').trim().slice(0, 1000);
    const mediaUrl = body.mediaUrl ? String(body.mediaUrl).trim().slice(0, 2048) : null;
    if (!recipientId || (!text && !mediaUrl)) {
      res.status(400).json({ error: 'recipientId and text or mediaUrl are required.' });
      return;
    }
    const recipient = store.users.find((u) => u.id === recipientId);
    if (!recipient) {
      res.status(404).json({ error: 'Recipient not found.' });
      return;
    }
    const msg: StoredMessage = {
      id: ++store.nextId,
      conversationKey: convKey(me.id, recipientId),
      senderId: me.id,
      recipientId,
      text,
      mediaUrl,
      createdAt: new Date().toISOString(),
    };
    store.messages.push(msg);
    saveStore(store);
    res.status(201).json(msg);
  });

  // Campus Group Chats
  router.get('/groups', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    syncCollegeForUser(store, me);
    saveStore(store);
    const myGroups = store.groups
      .filter((g) => Boolean(g.memberRoles[String(me.id)]))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .map((g) => toGroupDto(g, me.id));
    res.json(myGroups);
  });

  router.post('/groups', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const body = (req.body || {}) as {
      name?: string;
      description?: string;
      memberIds?: number[];
      selectAllCollege?: boolean;
    };
    const name = String(body.name || '').trim();
    if (name.length < 2) {
      res.status(400).json({ error: 'Group name must be at least 2 characters.' });
      return;
    }
    const college = canonicalCollegeDisplay(me.collegeName);
    const now = new Date().toISOString();
    const memberRoles: Record<string, 'admin' | 'member'> = { [String(me.id)]: 'admin' };

    const candidateIds = new Set<number>();
    if (body.selectAllCollege) {
      for (const u of store.users) {
        if (u.id !== me.id && areSameCollege(college, u.collegeName)) {
          candidateIds.add(u.id);
        }
      }
    }
    if (Array.isArray(body.memberIds)) {
      for (const id of body.memberIds) candidateIds.add(Number(id));
    }

    for (const uid of candidateIds) {
      if (Object.keys(memberRoles).length >= MAX_GROUP_MEMBERS) break;
      const peer = store.users.find((u) => u.id === uid);
      if (peer && peer.id !== me.id && areSameCollege(college, peer.collegeName)) {
        memberRoles[String(peer.id)] = 'member';
      }
    }

    const group: StoredGroup = {
      id: ++store.nextId,
      name: name.slice(0, 80),
      description: String(body.description || '').trim().slice(0, 240),
      collegeName: college,
      createdBy: me.id,
      memberRoles,
      leftUserIds: [],
      lastMessage: `${me.displayName} created "${name.slice(0, 80)}"`,
      lastSenderId: me.id,
      lastSenderName: me.displayName,
      createdAt: now,
      updatedAt: now,
    };
    store.groups.unshift(group);
    store.groupMessages.push({
      id: ++store.nextId,
      groupId: group.id,
      senderId: me.id,
      text: group.lastMessage,
      createdAt: now,
    });
    saveStore(store);
    res.status(201).json(toGroupDto(group, me.id));
  });

  router.get('/groups/:groupId/members', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const groupId = Number(req.params.groupId);
    const group = store.groups.find((g) => g.id === groupId);
    if (!group || !group.memberRoles[String(me.id)]) {
      res.status(403).json({ error: 'You are not a member of this group.' });
      return;
    }
    const members = Object.entries(group.memberRoles)
      .map(([uidStr, role]) => {
        const u = store.users.find((x) => x.id === Number(uidStr));
        if (!u) return null;
        return {
          id: u.id,
          groupId: group.id,
          userId: u.id,
          displayName: u.displayName,
          username: u.username,
          avatarUrl: u.avatarUrl || '',
          collegeName: u.collegeName,
          role,
          joinedAt: group.createdAt,
        };
      })
      .filter(Boolean);
    res.json(members);
  });

  router.get('/groups/:groupId/messages', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const groupId = Number(req.params.groupId);
    const group = store.groups.find((g) => g.id === groupId);
    if (!group || !group.memberRoles[String(me.id)]) {
      res.status(403).json({ error: 'You are not a member of this group.' });
      return;
    }
    const list = store.groupMessages
      .filter((m) => m.groupId === groupId)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .map((m) => {
        const sender = store.users.find((u) => u.id === m.senderId);
        return {
          id: m.id,
          groupId: m.groupId,
          senderId: m.senderId,
          senderName: sender?.displayName || 'Member',
          senderAvatar: sender?.avatarUrl || '',
          text: m.text,
          createdAt: m.createdAt,
        };
      });
    res.json(list);
  });

  router.post('/groups/:groupId/messages', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const groupId = Number(req.params.groupId);
    const group = store.groups.find((g) => g.id === groupId);
    if (!group) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (!group.memberRoles[String(me.id)]) {
      res.status(403).json({ error: 'You are not a member of this group.' });
      return;
    }
    const text = String((req.body as { text?: string })?.text || '').trim().slice(0, 1000);
    if (!text) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }
    const now = new Date().toISOString();
    const msg: StoredGroupMessage = {
      id: ++store.nextId,
      groupId,
      senderId: me.id,
      text,
      createdAt: now,
    };
    store.groupMessages.push(msg);
    group.lastMessage = text;
    group.lastSenderId = me.id;
    group.lastSenderName = me.displayName;
    group.updatedAt = now;
    saveStore(store);

    res.status(201).json({
      id: msg.id,
      groupId: msg.groupId,
      senderId: me.id,
      senderName: me.displayName,
      senderAvatar: me.avatarUrl || '',
      text: msg.text,
      createdAt: msg.createdAt,
    });
  });

  router.post('/groups/:groupId/members', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const groupId = Number(req.params.groupId);
    const group = store.groups.find((g) => g.id === groupId);
    if (!group) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (!group.memberRoles[String(me.id)]) {
      res.status(403).json({ error: 'Only group members can add classmates.' });
      return;
    }
    const body = (req.body || {}) as {
      memberIds?: number[];
      identifiers?: string[];
      selectAllCollege?: boolean;
    };
    const candidateIds = new Set<number>();
    if (body.selectAllCollege) {
      for (const u of store.users) {
        if (areSameCollege(group.collegeName, u.collegeName)) candidateIds.add(u.id);
      }
    }
    if (Array.isArray(body.memberIds)) {
      for (const id of body.memberIds) candidateIds.add(Number(id));
    }
    if (Array.isArray(body.identifiers)) {
      for (const rawIdent of body.identifiers) {
        const cleaned = String(rawIdent || '').trim().toLowerCase().replace(/^@/, '');
        if (!cleaned) continue;
        const found = store.users.find(
          (u) =>
            areSameCollege(group.collegeName, u.collegeName) &&
            (u.username.toLowerCase() === cleaned || u.email.toLowerCase() === cleaned)
        );
        if (found) candidateIds.add(found.id);
      }
    }

    let added = 0;
    for (const uid of candidateIds) {
      if (Object.keys(group.memberRoles).length >= MAX_GROUP_MEMBERS) break;
      const peer = store.users.find((u) => u.id === uid);
      if (peer && areSameCollege(group.collegeName, peer.collegeName) && !group.memberRoles[String(peer.id)]) {
        group.memberRoles[String(peer.id)] = 'member';
        group.leftUserIds = group.leftUserIds.filter((x) => x !== peer.id);
        added++;
      }
    }
    group.updatedAt = new Date().toISOString();
    saveStore(store);
    res.json({ added, memberCount: Object.keys(group.memberRoles).length });
  });

  router.patch('/groups/:groupId', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const groupId = Number(req.params.groupId);
    const group = store.groups.find((g) => g.id === groupId);
    if (!group) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (group.memberRoles[String(me.id)] !== 'admin') {
      res.status(403).json({ error: 'Only group admins can edit group details.' });
      return;
    }
    const body = (req.body || {}) as { name?: string; description?: string };
    if (body.name && body.name.trim().length >= 2) {
      group.name = body.name.trim().slice(0, 80);
    }
    if (body.description !== undefined) {
      group.description = String(body.description).trim().slice(0, 240);
    }
    group.updatedAt = new Date().toISOString();
    saveStore(store);
    res.json(toGroupDto(group, me.id));
  });

  router.post('/groups/:groupId/leave', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const groupId = Number(req.params.groupId);
    const idx = store.groups.findIndex((g) => g.id === groupId);
    if (idx === -1) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    const group = store.groups[idx];
    const wasAdmin = group.memberRoles[String(me.id)] === 'admin';
    delete group.memberRoles[String(me.id)];
    if (!group.leftUserIds.includes(me.id)) group.leftUserIds.push(me.id);

    const remainingIds = Object.keys(group.memberRoles);
    if (remainingIds.length === 0) {
      store.groups.splice(idx, 1);
      store.groupMessages = store.groupMessages.filter((m) => m.groupId !== groupId);
      saveStore(store);
      res.json({ left: true, deleted: true });
      return;
    }
    if (wasAdmin) {
      group.memberRoles[remainingIds[0]] = 'admin';
    }
    group.updatedAt = new Date().toISOString();
    saveStore(store);
    res.json({ left: true, deleted: false });
  });

  router.delete('/groups/:groupId', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const groupId = Number(req.params.groupId);
    const idx = store.groups.findIndex((g) => g.id === groupId);
    if (idx === -1) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (store.groups[idx].memberRoles[String(me.id)] !== 'admin') {
      res.status(403).json({ error: 'Only group admins can delete this group.' });
      return;
    }
    store.groups.splice(idx, 1);
    store.groupMessages = store.groupMessages.filter((m) => m.groupId !== groupId);
    saveStore(store);
    res.json({ deleted: true });
  });

  // Game matches leaderboard
  router.get('/games/matches', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const gameType = typeof req.query.gameType === 'string' ? req.query.gameType.trim() : '';
    const matches = gameType
      ? store.gameMatches
          .filter((m) => m.gameType === gameType)
          .sort((a, b) => b.topScore - a.topScore)
          .slice(0, 25)
      : [...store.gameMatches]
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
          .slice(0, 50);
    res.json(matches);
  });

  router.post('/games/matches', requireAuth, (req: FallbackReq, res) => {
    const store = req.store!;
    const me = req.currentUser!;
    const body = (req.body || {}) as {
      roomCode?: string;
      gameType?: string;
      winnerName?: string;
      playerCount?: number;
      topScore?: number;
    };
    const roomCode = String(body.roomCode || '').trim().toUpperCase().slice(0, 16);
    const gameType = String(body.gameType || '').trim().slice(0, 32);
    const winnerName = String(body.winnerName || '').trim().slice(0, 64);
    if (!roomCode || !gameType || !winnerName) {
      res.status(400).json({ error: 'roomCode, gameType, and winnerName are required.' });
      return;
    }
    const match: StoredGameMatch = {
      id: ++store.nextId,
      roomCode,
      gameType,
      hostId: me.id,
      winnerName,
      playerCount: Math.max(1, Math.min(5, Number(body.playerCount || 2))),
      topScore: Math.max(0, Number(body.topScore || 0)),
      createdAt: new Date().toISOString(),
    };
    store.gameMatches.unshift(match);
    saveStore(store);
    res.status(201).json(match);
  });

  return router;
}
