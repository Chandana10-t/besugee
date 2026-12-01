import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import { createSpringFallbackRouter } from './backend/node/springFallback.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), '.data');
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

interface VerifiedUser {
  uid: string;
  email: string;
  name: string;
}

const SPRING_INTERNAL_BASE = (process.env.SPRING_API_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
let springReachableCache: { ok: boolean; checkedAt: number } = { ok: false, checkedAt: 0 };

async function isSpringBootAvailable(): Promise<boolean> {
  const now = Date.now();
  if (now - springReachableCache.checkedAt < 5000) {
    return springReachableCache.ok;
  }
  try {
    const resp = await fetch(`${SPRING_INTERNAL_BASE}/api/v1/health`, {
      signal: AbortSignal.timeout(400),
    });
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!resp.ok || !ct.includes('application/json')) {
      springReachableCache = { ok: false, checkedAt: now };
      return false;
    }
    const data = (await resp.json()) as { service?: string };
    const isSpring = data?.service === 'besuge-spring-boot-api';
    springReachableCache = { ok: isSpring, checkedAt: now };
    return isSpring;
  } catch {
    springReachableCache = { ok: false, checkedAt: now };
    return false;
  }
}

async function verifySpringToken(token: string): Promise<VerifiedUser | null> {
  if (!token || typeof token !== 'string' || token.split('.').length !== 3) return null;
  const springUp = await isSpringBootAvailable();
  const endpoints = springUp
    ? [`${SPRING_INTERNAL_BASE}/api/v1/auth/me`, `http://127.0.0.1:${PORT}/api/v1/auth/me`]
    : [`http://127.0.0.1:${PORT}/api/v1/auth/me`];
  for (const url of endpoints) {
    try {
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(2500),
      });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!resp.ok || !ct.includes('application/json')) continue;
      const data = (await resp.json()) as { id?: number; displayName?: string; username?: string };
      if (!data || typeof data.id !== 'number') continue;
      return {
        uid: `spring-${data.id}`,
        email: '',
        name: data.displayName || data.username || 'Besuge Member',
      };
    } catch {
      // Try next endpoint
    }
  }
  return null;
}

// --- Express Setup ---
const app = express();
app.use(express.json({ limit: '2mb' }));

// Allow local dev and VS Code Live Server origins safely without wildcarding credentials
const LOCAL_ALLOWED_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5500',
  'http://127.0.0.1:5500',
  'http://localhost:5501',
  'http://127.0.0.1:5501',
]);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && LOCAL_ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-mfa-token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
  }
  next();
});

// Static serving of uploaded user photos/videos with safe headers
app.use(
  '/uploads',
  (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  },
  express.static(UPLOADS_DIR)
);

// --- Server-Authoritative Multiplayer Gaming Engine (2-5 Players) ---
type PlayerColor = 'orange' | 'purple' | 'gold' | 'emerald' | 'sky';
type GameType =
  | 'ludo'
  | 'word-hunt'
  | 'sliding-puzzle'
  | 'memory-match'
  | 'sketch-guess'
  | 'word-chain'
  | 'emoji-trivia';
type RoomStatus = 'LOBBY' | 'PLAYING' | 'ROUND_SUMMARY';

interface RoomPlayer {
  uid: string;
  name: string;
  username: string;
  avatarUrl: string;
  score: number;
  color: PlayerColor;
  friendCode?: string;
  isBot?: boolean;
}

interface WordPlacement {
  word: string;
  row: number;
  col: number;
  dr: number;
  dc: number;
  foundByUid: string | null;
  foundByName: string | null;
}

interface EmojiQuestion {
  id: string;
  emojis: string;
  category: string;
  prompt: string;
  options: string[];
  answerIndex: number;
}

interface SketchStroke {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  color: string;
  size: number;
}

interface MemoryCard {
  id: number;
  symbol: string;
  label: string;
  flipped: boolean;
  matchedByUid: string | null;
}

interface RoomChatMsg {
  id: string;
  senderName: string;
  text: string;
  ts: number;
}

interface GameRoom {
  code: string;
  title: string;
  gameType: GameType;
  hostUid: string;
  status: RoomStatus;
  maxPlayers: number;
  players: RoomPlayer[];
  chat: RoomChatMsg[];
  // Word Hunt State
  grid?: string[][];
  words?: WordPlacement[];
  themeName?: string;
  // Word Chain State
  chainWords?: { word: string; byUid: string; byName: string }[];
  currentTurnUid?: string;
  turnDeadline?: number;
  // Emoji Trivia State
  triviaIndex?: number;
  triviaQuestions?: EmojiQuestion[];
  triviaAnsweredByRound?: Record<string, string[]>;
  // Sketch & Guess State
  sketchRound?: number;
  sketchTotalRounds?: number;
  sketchArtistUid?: string;
  sketchWordMask?: string;
  sketchSecretWord?: string;
  sketchStrokes?: SketchStroke[];
  sketchGuessedUids?: string[];
  // Memory Flip Duel State
  memoryCards?: MemoryCard[];
  memoryOpenIndices?: number[];
  memoryLocked?: boolean;
  // Ludo State
  ludoTokens?: Record<string, number[]>;
  ludoStartOffsets?: Record<string, number>;
  ludoDice?: number | null;
  ludoPhase?: 'ROLL' | 'MOVE';
  ludoLastEvent?: string;
  // Sliding Puzzle State
  puzzleBoards?: Record<string, number[]>;
  puzzleMoves?: Record<string, number>;
  createdAt: number;
}

const WORD_THEMES: Record<string, string[]> = {
  'Campus Life': ['CAMPUS', 'LECTURE', 'LIBRARY', 'HOSTEL', 'COFFEE', 'GRADUATE', 'PROJECT', 'NOTEBOOK', 'FRIENDS', 'FESTIVAL'],
  'Creative & Tech': ['CAMERA', 'DESIGN', 'CODING', 'PUZZLE', 'SYNTAX', 'CANVAS', 'STUDIO', 'PIXEL', 'NETWORK', 'BESUGE'],
  'Road Trip & Vibes': ['SUNSET', 'HIGHWAY', 'BEACH', 'MUSIC', 'BONFIRE', 'MEMORY', 'SNAPSHOT', 'HORIZON', 'COMPASS', 'ADVENTURE'],
};

const EMOJI_TRIVIA_BANK: EmojiQuestion[] = [
  {
    id: 'eq1',
    emojis: '☕📚🌙💻',
    category: 'Campus Life',
    prompt: 'Classic college ritual before finals week:',
    options: ['All-Nighter Study', 'Morning Jog', 'Spring Break', 'Art Exhibition'],
    answerIndex: 0,
  },
  {
    id: 'eq2',
    emojis: '🎸🎤✨🎆',
    category: 'Events',
    prompt: 'Biggest annual night on the college quad:',
    options: ['Library Orientation', 'Campus Music Fest', 'Lab Practical', 'Chess Club'],
    answerIndex: 1,
  },
  {
    id: 'eq3',
    emojis: '🚗🌊🌅📸',
    category: 'Memories',
    prompt: 'Spontaneous weekend plan with friends:',
    options: ['Coastal Road Trip', 'Calculus Seminar', 'Laundry Day', 'Dorm Inspection'],
    answerIndex: 0,
  },
  {
    id: 'eq4',
    emojis: '🧩🔤🏆👥',
    category: 'Social Play',
    prompt: 'What 3 friends do together in Besuge Games:',
    options: ['Word Hunt Squad', 'Silent Reading', 'Solo Solitaire', 'Tax Filing'],
    answerIndex: 0,
  },
  {
    id: 'eq5',
    emojis: '🍕🎮🛋️😂',
    category: 'Hangout',
    prompt: 'Friday night dorm room energy:',
    options: ['Morning Assembly', 'Game Night Hangout', 'Dentist Visit', 'Gym Cardio'],
    answerIndex: 1,
  },
  {
    id: 'eq6',
    emojis: '🎓📜💐🥳',
    category: 'Milestone',
    prompt: 'The final walk across the campus stage:',
    options: ['Freshman Welcome', 'Midterm Week', 'Graduation Day', 'Club Fair'],
    answerIndex: 2,
  },
];

const PLAYER_COLORS: PlayerColor[] = ['orange', 'purple', 'gold', 'emerald', 'sky'];

const LUDO_TRACK_LEN = 40;
const LUDO_GOAL_POS = 43;
const LUDO_STAR_SQUARES = new Set([5, 13, 21, 29, 37]);
const SOLVED_SLIDING_PUZZLE = [1, 2, 3, 4, 5, 6, 7, 8, 0];

function getLudoMovableTokens(tokens: number[], dice: number): number[] {
  const movable: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const pos = tokens[i];
    if (pos === -1) {
      if (dice === 6) movable.push(i);
    } else if (pos < LUDO_GOAL_POS && pos + dice <= LUDO_GOAL_POS) {
      movable.push(i);
    }
  }
  return movable;
}

function createSolvableSlidingPuzzle(): number[] {
  const board = [...SOLVED_SLIDING_PUZZLE];
  let blankIdx = 8;
  let prevBlankIdx = -1;
  for (let step = 0; step < 90; step++) {
    const r = Math.floor(blankIdx / 3);
    const c = blankIdx % 3;
    const neighbors: number[] = [];
    if (r > 0) neighbors.push(blankIdx - 3);
    if (r < 2) neighbors.push(blankIdx + 3);
    if (c > 0) neighbors.push(blankIdx - 1);
    if (c < 2) neighbors.push(blankIdx + 1);
    const choices = neighbors.filter((n) => n !== prevBlankIdx);
    const pick = choices[Math.floor(Math.random() * choices.length)] ?? neighbors[0];
    board[blankIdx] = board[pick];
    board[pick] = 0;
    prevBlankIdx = blankIdx;
    blankIdx = pick;
  }
  if (board.every((v, i) => v === SOLVED_SLIDING_PUZZLE[i])) {
    board[8] = board[7];
    board[7] = 0;
  }
  return board;
}

const SKETCH_WORDS = [
  'CAMERA',
  'GUITAR',
  'BACKPACK',
  'COFFEE',
  'TROPHY',
  'BONFIRE',
  'SUNSET',
  'HEADPHONES',
  'LAPTOP',
  'PIZZA',
  'NOTEBOOK',
  'BICYCLE',
  'MICROSCOPE',
  'SKATEBOARD',
];

const MEMORY_CARD_PAIRS: Array<{ symbol: string; label: string }> = [
  { symbol: '☕', label: 'Coffee' },
  { symbol: '📷', label: 'Camera' },
  { symbol: '🎸', label: 'Guitar' },
  { symbol: '🎒', label: 'Backpack' },
  { symbol: '🏆', label: 'Trophy' },
  { symbol: '🔥', label: 'Bonfire' },
  { symbol: '🎧', label: 'Music' },
  { symbol: '📚', label: 'Books' },
];

function createShuffledMemoryDeck(): MemoryCard[] {
  const doubled = [...MEMORY_CARD_PAIRS, ...MEMORY_CARD_PAIRS];
  for (let i = doubled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = doubled[i];
    doubled[i] = doubled[j];
    doubled[j] = tmp;
  }
  return doubled.map((item, idx) => ({
    id: idx,
    symbol: item.symbol,
    label: item.label,
    flipped: false,
    matchedByUid: null,
  }));
}

function pickSketchWord(exclude?: string): string {
  const pool = SKETCH_WORDS.filter((w) => w !== exclude);
  return pool[Math.floor(Math.random() * pool.length)] || 'CAMERA';
}

function generateWordHuntBoard(themeKey: string): {
  grid: string[][];
  words: WordPlacement[];
  themeName: string;
} {
  const size = 10;
  const grid: string[][] = Array.from({ length: size }, () => Array(size).fill(''));
  const pool = [...(WORD_THEMES[themeKey] || WORD_THEMES['Campus Life'])];
  // Pick 8 words that fit cleanly inside 10x10
  const selected = pool.filter((w) => w.length <= size).slice(0, 8);
  const dirs = [
    [0, 1],  // horizontal
    [1, 0],  // vertical
    [1, 1],  // diagonal down-right
  ];

  const placed: WordPlacement[] = [];
  for (const word of selected) {
    let success = false;
    for (let attempt = 0; attempt < 80 && !success; attempt++) {
      const [dr, dc] = dirs[Math.floor(Math.random() * dirs.length)];
      const row = Math.floor(Math.random() * size);
      const col = Math.floor(Math.random() * size);
      const endR = row + dr * (word.length - 1);
      const endC = col + dc * (word.length - 1);
      if (endR < 0 || endR >= size || endC < 0 || endC >= size) continue;

      let canPlace = true;
      for (let i = 0; i < word.length; i++) {
        const ch = grid[row + dr * i][col + dc * i];
        if (ch !== '' && ch !== word[i]) {
          canPlace = false;
          break;
        }
      }
      if (!canPlace) continue;

      for (let i = 0; i < word.length; i++) {
        grid[row + dr * i][col + dc * i] = word[i];
      }
      placed.push({
        word,
        row,
        col,
        dr,
        dc,
        foundByUid: null,
        foundByName: null,
      });
      success = true;
    }
  }

  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!grid[r][c]) {
        grid[r][c] = letters[Math.floor(Math.random() * letters.length)];
      }
    }
  }

  return { grid, words: placed, themeName: themeKey };
}

const SQUAD_BOTS = [
  { uid: 'bot-ananya', name: 'Ananya Rao', username: 'ananya.rao', friendCode: 'AN42' },
  { uid: 'bot-kabir', name: 'Kabir Mehta', username: 'kabir.m', friendCode: 'KB79' },
  { uid: 'bot-maya', name: 'Maya Lin', username: 'maya.lin', friendCode: 'MY15' },
  { uid: 'bot-rohan', name: 'Rohan Verma', username: 'rohan.v', friendCode: 'RV64' },
  { uid: 'bot-sofia', name: 'Sofia Chen', username: 'sofia.chen', friendCode: 'SC88' },
];

function isBotUid(uid?: string | null): boolean {
  return Boolean(uid && uid.startsWith('bot-'));
}

const BOT_CHAIN_WORDS = [
  'APPLE', 'ANCHOR', 'BESUGE', 'BREEZE', 'CAMPUS', 'COFFEE', 'DESIGN', 'DREAM', 'ENERGY', 'ECHO',
  'FRIEND', 'FESTIVAL', 'GUITAR', 'GALAXY', 'HOSTEL', 'HORIZON', 'ISLAND', 'ICONIC', 'JUNGLE', 'JOURNAL',
  'KETTLE', 'KNIGHT', 'LECTURE', 'LIBRARY', 'MEMORY', 'MUSIC', 'NOTEBOOK', 'NEON', 'ORANGE', 'ORBIT',
  'PUZZLE', 'PIXEL', 'QUEST', 'QUARTZ', 'RHYTHM', 'ROCKET', 'SUNSET', 'SKETCH', 'TROPHY', 'TRAVEL',
  'UMBRELLA', 'UNIVERSE', 'VIBRANT', 'VALLEY', 'WONDER', 'WINDOW', 'XENON', 'XYLEM', 'YELLOW', 'YOUTH',
  'ZENITH', 'ZEPHYR', 'ARCADE', 'BRIDGE', 'CAMERA', 'DANCER', 'EMERALD', 'FLAME', 'GARDEN', 'HARBOR',
  'INDIGO', 'JESTER', 'KARMA', 'LANTERN', 'MIRAGE', 'NEXUS', 'OASIS', 'PRISM', 'QUIVER', 'RIPPLE',
  'SPARK', 'TEMPO', 'UTILITY', 'VELVET', 'WHISPER', 'XYLOPHONE', 'YOGURT', 'ZODIAC',
];

const BOT_CHAT_REPLIES = [
  'Nice move!',
  'Good luck everyone!',
  'Wait for my next turn!',
  'This round is close!',
  'Let’s go squad!',
  'I am coming for first place!',
];

const BOT_DRAW_SHAPES: SketchStroke[] = [
  { x0: 0.25, y0: 0.35, x1: 0.75, y1: 0.35, color: '#171221', size: 6 },
  { x0: 0.75, y0: 0.35, x1: 0.75, y1: 0.72, color: '#171221', size: 6 },
  { x0: 0.75, y0: 0.72, x1: 0.25, y1: 0.72, color: '#171221', size: 6 },
  { x0: 0.25, y0: 0.72, x1: 0.25, y1: 0.35, color: '#171221', size: 6 },
  { x0: 0.42, y0: 0.45, x1: 0.58, y1: 0.45, color: '#F97316', size: 6 },
  { x0: 0.58, y0: 0.45, x1: 0.58, y1: 0.62, color: '#F97316', size: 6 },
  { x0: 0.58, y0: 0.62, x1: 0.42, y1: 0.62, color: '#F97316', size: 6 },
  { x0: 0.42, y0: 0.62, x1: 0.42, y1: 0.45, color: '#F97316', size: 6 },
  { x0: 0.34, y0: 0.28, x1: 0.66, y1: 0.28, color: '#7C3AED', size: 6 },
];

const STARTER_ROOM_SPECS: Array<{
  code: string;
  title: string;
  gameType: GameType;
  botIndices: number[];
}> = [
  { code: 'BSG-482A', title: 'Hostel Ludo Night', gameType: 'ludo', botIndices: [0, 1] },
  { code: 'BSG-91C4', title: 'Word Hunt Squad', gameType: 'word-hunt', botIndices: [2, 3] },
  { code: 'BSG-7F3E', title: 'Puzzle Sprint', gameType: 'sliding-puzzle', botIndices: [4, 0] },
];

const gameRooms = new Map<string, GameRoom>();
const roomSecretWords = new Map<string, string>();
const roomMemoryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const roomTurnTimers = new Map<string, ReturnType<typeof setTimeout>>();
const roomBotTimers = new Map<string, ReturnType<typeof setTimeout>>();
const roomBotMemory = new Map<string, Map<number, string>>();
const roomBotSketchIdx = new Map<string, number>();
const userSockets = new Map<string, Set<WebSocket>>();
const socketMeta = new Map<WebSocket, { uid: string; name: string; roomCode?: string }>();

function makeBotRoomPlayer(
  bot: (typeof SQUAD_BOTS)[number],
  color: PlayerColor
): RoomPlayer {
  return {
    uid: bot.uid,
    name: bot.name,
    username: bot.username,
    avatarUrl: '',
    score: 0,
    color,
    friendCode: bot.friendCode,
    isBot: true,
  };
}

function buildStarterRoom(spec: (typeof STARTER_ROOM_SPECS)[number]): GameRoom {
  const players = spec.botIndices.map((idx, slot) =>
    makeBotRoomPlayer(SQUAD_BOTS[idx], PLAYER_COLORS[slot])
  );
  return {
    code: spec.code,
    title: spec.title,
    gameType: spec.gameType,
    hostUid: players[0].uid,
    status: 'LOBBY',
    maxPlayers: 5,
    players,
    chat: [
      {
        id: crypto.randomUUID(),
        senderName: 'Besuge Arena',
        text: `Room ${spec.code} open — ${players.map((p) => `${p.name.split(' ')[0]} (${p.friendCode})`).join(' & ')} ready!`,
        ts: Date.now(),
      },
    ],
    createdAt: Date.now(),
  };
}

for (const spec of STARTER_ROOM_SPECS) {
  gameRooms.set(spec.code, buildStarterRoom(spec));
}

function serializePublicRooms() {
  return Array.from(gameRooms.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 20)
    .map((r) => ({
      code: r.code,
      title: r.title,
      gameType: r.gameType,
      status: r.status,
      playerCount: r.players.length,
      maxPlayers: r.maxPlayers,
      hostName: r.players[0]?.name || 'Host',
      players: r.players.map((p) => ({ uid: p.uid, name: p.name, avatarUrl: p.avatarUrl, color: p.color })),
    }));
}

function sendJson(ws: WebSocket, data: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function broadcastToUser(uid: string, data: unknown): void {
  const sockets = userSockets.get(uid);
  if (!sockets) return;
  for (const s of sockets) {
    sendJson(s, data);
  }
}

function broadcastRoomState(room: GameRoom): void {
  const secretWord = roomSecretWords.get(room.code);
  for (const p of room.players) {
    const viewRoom: GameRoom =
      room.gameType === 'sketch-guess'
        ? {
            ...room,
            sketchSecretWord: p.uid === room.sketchArtistUid ? secretWord : undefined,
          }
        : room;
    broadcastToUser(p.uid, { type: 'game:room_state', room: viewRoom });
  }
  broadcastAll({ type: 'game:rooms_list', rooms: serializePublicRooms() });
}

function broadcastAll(data: unknown): void {
  for (const ws of socketMeta.keys()) {
    sendJson(ws, data);
  }
}

function broadcastPresence(): void {
  const onlineUids = Array.from(userSockets.keys());
  broadcastAll({ type: 'presence:update', onlineUids });
}

function clearMemoryTimer(code: string): void {
  const existing = roomMemoryTimers.get(code);
  if (existing) {
    clearTimeout(existing);
    roomMemoryTimers.delete(code);
  }
}

function clearTurnTimer(code: string): void {
  const existing = roomTurnTimers.get(code);
  if (existing) {
    clearTimeout(existing);
    roomTurnTimers.delete(code);
  }
}

function clearBotTimer(code: string): void {
  const existing = roomBotTimers.get(code);
  if (existing) {
    clearTimeout(existing);
    roomBotTimers.delete(code);
  }
}

function addBotToRoom(room: GameRoom, bot: (typeof SQUAD_BOTS)[number]): RoomPlayer | null {
  if (room.players.length >= room.maxPlayers) return null;
  if (room.players.some((p) => p.uid === bot.uid)) return null;
  const usedColors = new Set(room.players.map((p) => p.color));
  const nextColor = PLAYER_COLORS.find((c) => !usedColors.has(c)) || 'sky';
  const botPlayer = makeBotRoomPlayer(bot, nextColor);
  room.players.push(botPlayer);

  if (room.status === 'PLAYING' && room.gameType === 'ludo') {
    if (!room.ludoTokens) room.ludoTokens = {};
    if (!room.ludoStartOffsets) room.ludoStartOffsets = {};
    room.ludoTokens[botPlayer.uid] = [-1, -1, -1, -1];
    const usedOffsets = new Set(Object.values(room.ludoStartOffsets));
    let candidate = Math.floor(
      (LUDO_TRACK_LEN / Math.max(2, room.players.length)) * (room.players.length - 1)
    );
    while (usedOffsets.has(candidate)) {
      candidate = (candidate + 8) % LUDO_TRACK_LEN;
    }
    room.ludoStartOffsets[botPlayer.uid] = candidate;
  } else if (room.status === 'PLAYING' && room.gameType === 'sliding-puzzle') {
    if (!room.puzzleBoards) room.puzzleBoards = {};
    if (!room.puzzleMoves) room.puzzleMoves = {};
    const refBoard = Object.values(room.puzzleBoards)[0] || createSolvableSlidingPuzzle();
    room.puzzleBoards[botPlayer.uid] = [...refBoard];
    room.puzzleMoves[botPlayer.uid] = 0;
  }

  return botPlayer;
}

function puzzleHeuristicDistance(board: number[]): number {
  let dist = 0;
  for (let idx = 0; idx < 9; idx++) {
    const val = board[idx];
    if (val === 0) continue;
    const targetIdx = val - 1;
    dist +=
      Math.abs(Math.floor(idx / 3) - Math.floor(targetIdx / 3)) +
      Math.abs((idx % 3) - (targetIdx % 3));
  }
  return dist;
}

function scheduleBotLoop(code: string, delayMs = 1250): void {
  clearBotTimer(code);
  const room = gameRooms.get(code);
  if (
    !room ||
    room.status !== 'PLAYING' ||
    !room.players.some((p) => isBotUid(p.uid)) ||
    !room.players.some((p) => !isBotUid(p.uid))
  ) {
    return;
  }
  const timer = setTimeout(() => {
    roomBotTimers.delete(code);
    runBotTick(code);
  }, delayMs);
  roomBotTimers.set(code, timer);
}

function runBotTick(code: string): void {
  const room = gameRooms.get(code);
  if (
    !room ||
    room.status !== 'PLAYING' ||
    !room.players.some((p) => isBotUid(p.uid)) ||
    !room.players.some((p) => !isBotUid(p.uid))
  ) {
    return;
  }

  if (room.gameType === 'ludo' && room.ludoTokens && room.ludoStartOffsets) {
    const bot = room.players.find((p) => p.uid === room.currentTurnUid && isBotUid(p.uid));
    if (!bot) {
      scheduleBotLoop(code, 1000);
      return;
    }

    if (room.ludoPhase === 'ROLL') {
      const tokens = room.ludoTokens[bot.uid] || [-1, -1, -1, -1];
      const dice = Math.floor(Math.random() * 6) + 1;
      room.ludoDice = dice;
      const movable = getLudoMovableTokens(tokens, dice);
      if (movable.length === 0) {
        room.ludoPhase = 'MOVE';
        room.ludoLastEvent = `${bot.name} rolled ${dice} — no moves`;
        broadcastRoomState(room);
        clearTurnTimer(room.code);
        const timer = setTimeout(() => {
          roomTurnTimers.delete(room.code);
          const active = gameRooms.get(room.code);
          if (!active || active.status !== 'PLAYING' || active.gameType !== 'ludo') return;
          if (active.players.length > 0) {
            const curIdx = active.players.findIndex((p) => p.uid === active.currentTurnUid);
            const nextPlayer = active.players[(curIdx + 1) % active.players.length];
            active.currentTurnUid = nextPlayer.uid;
            active.ludoLastEvent = `${nextPlayer.name}'s turn`;
          }
          active.ludoDice = null;
          active.ludoPhase = 'ROLL';
          broadcastRoomState(active);
          scheduleBotLoop(active.code, 950);
        }, 850);
        roomTurnTimers.set(room.code, timer);
        return;
      }

      room.ludoPhase = 'MOVE';
      room.ludoLastEvent = `${bot.name} rolled ${dice}`;
      broadcastRoomState(room);
      scheduleBotLoop(code, 850);
      return;
    }

    if (room.ludoPhase === 'MOVE' && room.ludoDice) {
      const tokens = room.ludoTokens[bot.uid];
      const dice = room.ludoDice;
      if (!tokens) return;
      const movable = getLudoMovableTokens(tokens, dice);
      if (movable.length === 0) return;

      const safeSquares = new Set<number>([
        ...LUDO_STAR_SQUARES,
        ...Object.values(room.ludoStartOffsets),
      ]);
      const myOffset = room.ludoStartOffsets[bot.uid] ?? 0;

      let bestIdx = movable[0];
      let bestPriority = -999;
      for (const idx of movable) {
        const curPos = tokens[idx];
        const newPos = curPos === -1 ? 0 : curPos + dice;
        let priority = newPos;
        if (newPos === LUDO_GOAL_POS) priority += 120;
        if (curPos === -1) priority += 45;
        if (newPos >= 0 && newPos < LUDO_TRACK_LEN) {
          const gSq = (myOffset + newPos) % LUDO_TRACK_LEN;
          if (!safeSquares.has(gSq)) {
            const hitsOpp = room.players.some((opp) => {
              if (opp.uid === bot.uid) return false;
              const oppOff = room.ludoStartOffsets![opp.uid] ?? 0;
              return (room.ludoTokens![opp.uid] || []).some(
                (op) => op >= 0 && op < LUDO_TRACK_LEN && (oppOff + op) % LUDO_TRACK_LEN === gSq
              );
            });
            if (hitsOpp) priority += 150;
          }
        }
        if (priority > bestPriority) {
          bestPriority = priority;
          bestIdx = idx;
        }
      }

      const curPos = tokens[bestIdx];
      const newPos = curPos === -1 ? 0 : curPos + dice;
      tokens[bestIdx] = newPos;
      bot.score += curPos === -1 ? 15 : dice * 2;
      if (newPos === LUDO_GOAL_POS) bot.score += 100;

      let capturedCount = 0;
      if (newPos >= 0 && newPos < LUDO_TRACK_LEN) {
        const globalSq = (myOffset + newPos) % LUDO_TRACK_LEN;
        if (!safeSquares.has(globalSq)) {
          for (const opp of room.players) {
            if (opp.uid === bot.uid) continue;
            const oppTokens = room.ludoTokens[opp.uid];
            const oppOffset = room.ludoStartOffsets[opp.uid] ?? 0;
            if (!oppTokens) continue;
            for (let j = 0; j < oppTokens.length; j++) {
              const oppPos = oppTokens[j];
              if (oppPos >= 0 && oppPos < LUDO_TRACK_LEN && (oppOffset + oppPos) % LUDO_TRACK_LEN === globalSq) {
                oppTokens[j] = -1;
                capturedCount += 1;
              }
            }
          }
        }
      }
      if (capturedCount > 0) bot.score += capturedCount * 50;

      if (tokens.every((t) => t === LUDO_GOAL_POS)) {
        bot.score += 200;
        room.status = 'ROUND_SUMMARY';
        room.ludoDice = null;
        room.ludoLastEvent = `${bot.name} won Ludo!`;
        room.chat.push({
          id: crypto.randomUUID(),
          senderName: 'Besuge Arena',
          text: `${bot.name} brought all 4 tokens home!`,
          ts: Date.now(),
        });
        broadcastRoomState(room);
        return;
      }

      const getsBonus = dice === 6 || capturedCount > 0 || newPos === LUDO_GOAL_POS;
      if (getsBonus) {
        room.ludoLastEvent =
          capturedCount > 0
            ? `${bot.name} captured & rolls again!`
            : newPos === LUDO_GOAL_POS
            ? `${bot.name} reached Home & rolls again!`
            : `${bot.name} rolled 6 — bonus roll!`;
      } else {
        const curIdx = room.players.findIndex((p) => p.uid === bot.uid);
        const nextPlayer = room.players[(curIdx + 1) % room.players.length];
        room.currentTurnUid = nextPlayer.uid;
        room.ludoLastEvent = `${nextPlayer.name}'s turn`;
      }
      room.ludoDice = null;
      room.ludoPhase = 'ROLL';
      broadcastRoomState(room);
      scheduleBotLoop(code, 950);
      return;
    }
  }

  if (room.gameType === 'word-hunt' && room.words) {
    const bots = room.players.filter((p) => isBotUid(p.uid));
    const unfound = room.words.filter((w) => w.foundByUid === null);
    if (bots.length > 0 && unfound.length > 0 && Math.random() < 0.28) {
      const bot = bots[Math.floor(Math.random() * bots.length)];
      const wordItem = unfound[Math.floor(Math.random() * unfound.length)];
      wordItem.foundByUid = bot.uid;
      wordItem.foundByName = bot.name;
      const pts = 50 + wordItem.word.length * 10;
      bot.score += pts;
      room.chat.push({
        id: crypto.randomUUID(),
        senderName: 'Besuge Arena',
        text: `${bot.name} spotted ${wordItem.word} (+${pts} pts)!`,
        ts: Date.now(),
      });
      if (room.chat.length > 40) room.chat.shift();
      if (room.words.every((w) => w.foundByUid !== null)) {
        room.status = 'ROUND_SUMMARY';
      }
      broadcastRoomState(room);
    }
    if (room.status === 'PLAYING') {
      scheduleBotLoop(code, 1800);
    }
    return;
  }

  if (room.gameType === 'sliding-puzzle' && room.puzzleBoards && room.puzzleMoves) {
    const bots = room.players.filter((p) => isBotUid(p.uid));
    let anySolved = false;
    for (const bot of bots) {
      const board: number[] | undefined = room.puzzleBoards[bot.uid];
      if (!board) continue;
      const blankIdx = board.indexOf(0);
      if (blankIdx === -1) continue;
      const r = Math.floor(blankIdx / 3);
      const c = blankIdx % 3;
      const neighbors: number[] = [];
      if (r > 0) neighbors.push(blankIdx - 3);
      if (r < 2) neighbors.push(blankIdx + 3);
      if (c > 0) neighbors.push(blankIdx - 1);
      if (c < 2) neighbors.push(blankIdx + 1);

      let chosen = neighbors[Math.floor(Math.random() * neighbors.length)];
      if (Math.random() < 0.72) {
        let bestDist = Infinity;
        for (const n of neighbors) {
          const copy = [...board];
          copy[blankIdx] = copy[n];
          copy[n] = 0;
          const d = puzzleHeuristicDistance(copy);
          if (d < bestDist) {
            bestDist = d;
            chosen = n;
          }
        }
      }

      board[blankIdx] = board[chosen];
      board[chosen] = 0;
      const moves = (room.puzzleMoves[bot.uid] || 0) + 1;
      room.puzzleMoves[bot.uid] = moves;

      let correctCount = 0;
      for (let i = 0; i < 8; i++) {
        if (board[i] === i + 1) correctCount += 1;
      }
      bot.score = correctCount * 15;

      if (board.every((v: number, i: number) => v === SOLVED_SLIDING_PUZZLE[i])) {
        bot.score = 200 + Math.max(0, 100 - moves);
        room.status = 'ROUND_SUMMARY';
        room.chat.push({
          id: crypto.randomUUID(),
          senderName: 'Besuge Arena',
          text: `${bot.name} solved the puzzle in ${moves} moves!`,
          ts: Date.now(),
        });
        anySolved = true;
        break;
      }
    }
    broadcastRoomState(room);
    if (!anySolved && room.status === 'PLAYING') {
      scheduleBotLoop(code, 1750);
    }
    return;
  }

  if (room.gameType === 'memory-match' && room.memoryCards && !room.memoryLocked) {
    const bot = room.players.find((p) => p.uid === room.currentTurnUid && isBotUid(p.uid));
    if (!bot) {
      scheduleBotLoop(code, 1000);
      return;
    }

    if (!roomBotMemory.has(code)) roomBotMemory.set(code, new Map());
    const seen = roomBotMemory.get(code)!;
    const unflipped = room.memoryCards
      .map((c, idx) => (!c.flipped && c.matchedByUid === null ? idx : -1))
      .filter((idx) => idx !== -1);
    if (unflipped.length === 0) return;

    if (!room.memoryOpenIndices) room.memoryOpenIndices = [];
    let pickIdx = unflipped[Math.floor(Math.random() * unflipped.length)];

    if (room.memoryOpenIndices.length === 1) {
      const firstCard = room.memoryCards[room.memoryOpenIndices[0]];
      if (firstCard && Math.random() < 0.55) {
        for (const [memIdx, sym] of seen.entries()) {
          if (sym === firstCard.symbol && memIdx !== room.memoryOpenIndices[0] && unflipped.includes(memIdx)) {
            pickIdx = memIdx;
            break;
          }
        }
      }
    }

    const card = room.memoryCards[pickIdx];
    card.flipped = true;
    seen.set(pickIdx, card.symbol);
    room.memoryOpenIndices.push(pickIdx);

    if (room.memoryOpenIndices.length === 2) {
      const [idxA, idxB] = room.memoryOpenIndices;
      const cardA = room.memoryCards[idxA];
      const cardB = room.memoryCards[idxB];
      if (cardA && cardB && cardA.symbol === cardB.symbol) {
        cardA.matchedByUid = bot.uid;
        cardB.matchedByUid = bot.uid;
        room.memoryOpenIndices = [];
        bot.score += 100;
        room.chat.push({
          id: crypto.randomUUID(),
          senderName: 'Besuge Arena',
          text: `${bot.name} matched ${cardA.symbol} ${cardA.label} (+100 pts, bonus turn)!`,
          ts: Date.now(),
        });
        if (room.memoryCards.every((c) => c.matchedByUid !== null)) {
          room.status = 'ROUND_SUMMARY';
          broadcastRoomState(room);
          return;
        }
        broadcastRoomState(room);
        scheduleBotLoop(code, 1000);
        return;
      } else {
        room.memoryLocked = true;
        broadcastRoomState(room);
        clearMemoryTimer(room.code);
        const timer = setTimeout(() => {
          roomMemoryTimers.delete(room.code);
          const active = gameRooms.get(room.code);
          if (!active || active.status !== 'PLAYING' || !active.memoryCards) return;
          if (active.memoryCards[idxA]) active.memoryCards[idxA].flipped = false;
          if (active.memoryCards[idxB]) active.memoryCards[idxB].flipped = false;
          active.memoryOpenIndices = [];
          active.memoryLocked = false;
          if (active.players.length > 0) {
            const curIdx = active.players.findIndex((p) => p.uid === active.currentTurnUid);
            active.currentTurnUid = active.players[(curIdx + 1) % active.players.length].uid;
          }
          broadcastRoomState(active);
          scheduleBotLoop(active.code, 1000);
        }, 900);
        roomMemoryTimers.set(room.code, timer);
        return;
      }
    }

    broadcastRoomState(room);
    scheduleBotLoop(code, 900);
    return;
  }

  if (room.gameType === 'word-chain' && room.chainWords) {
    const bot = room.players.find((p) => p.uid === room.currentTurnUid && isBotUid(p.uid));
    if (!bot) {
      scheduleBotLoop(code, 1000);
      return;
    }
    const lastWord = room.chainWords[room.chainWords.length - 1].word;
    const neededStart = lastWord[lastWord.length - 1];
    const used = new Set(room.chainWords.map((w) => w.word));
    const candidates = BOT_CHAIN_WORDS.filter((w) => w.startsWith(neededStart) && !used.has(w));
    const pick =
      candidates[Math.floor(Math.random() * candidates.length)] || `${neededStart}EST`;
    room.chainWords.push({ word: pick, byUid: bot.uid, byName: bot.name });
    bot.score += 30 + pick.length * 5;
    const curIdx = room.players.findIndex((p) => p.uid === bot.uid);
    room.currentTurnUid = room.players[(curIdx + 1) % room.players.length].uid;
    room.turnDeadline = Date.now() + 25_000;
    if (room.chainWords.length >= 13) {
      room.status = 'ROUND_SUMMARY';
    }
    broadcastRoomState(room);
    if (room.status === 'PLAYING') scheduleBotLoop(code, 1200);
    return;
  }

  if (
    room.gameType === 'emoji-trivia' &&
    room.triviaQuestions &&
    room.triviaIndex !== undefined
  ) {
    const q = room.triviaQuestions[room.triviaIndex];
    if (q) {
      const roundKey = String(room.triviaIndex);
      if (!room.triviaAnsweredByRound) room.triviaAnsweredByRound = {};
      if (!room.triviaAnsweredByRound[roundKey]) room.triviaAnsweredByRound[roundKey] = [];
      const unansweredBots = room.players.filter(
        (p) => isBotUid(p.uid) && !room.triviaAnsweredByRound![roundKey].includes(p.uid)
      );
      if (unansweredBots.length > 0) {
        const bot = unansweredBots[0];
        room.triviaAnsweredByRound[roundKey].push(bot.uid);
        const correct = Math.random() < 0.72;
        if (correct) {
          const order = room.triviaAnsweredByRound[roundKey].length;
          const pts = order === 1 ? 150 : 100;
          bot.score += pts;
          room.chat.push({
            id: crypto.randomUUID(),
            senderName: 'Besuge Arena',
            text: `${bot.name} nailed it (+${pts} pts)!`,
            ts: Date.now(),
          });
        }
        if (room.triviaAnsweredByRound[roundKey].length >= room.players.length) {
          if (room.triviaIndex + 1 >= room.triviaQuestions.length) {
            room.status = 'ROUND_SUMMARY';
          } else {
            room.triviaIndex += 1;
          }
        }
        broadcastRoomState(room);
      }
    }
    if (room.status === 'PLAYING') scheduleBotLoop(code, 1600);
    return;
  }

  if (room.gameType === 'sketch-guess') {
    const artistIsBot = isBotUid(room.sketchArtistUid);
    if (artistIsBot) {
      const stepIdx = roomBotSketchIdx.get(code) || 0;
      if (stepIdx < BOT_DRAW_SHAPES.length) {
        const stroke = BOT_DRAW_SHAPES[stepIdx];
        if (!room.sketchStrokes) room.sketchStrokes = [];
        room.sketchStrokes.push(stroke);
        roomBotSketchIdx.set(code, stepIdx + 1);
        for (const p of room.players) {
          if (!isBotUid(p.uid)) {
            broadcastToUser(p.uid, { type: 'game:sketch_stroke', code: room.code, stroke });
          }
        }
      }
    } else {
      const strokesLen = room.sketchStrokes?.length || 0;
      if (!room.sketchGuessedUids) room.sketchGuessedUids = [];
      const pendingBots = room.players.filter(
        (p) => isBotUid(p.uid) && p.uid !== room.sketchArtistUid && !room.sketchGuessedUids!.includes(p.uid)
      );
      if (pendingBots.length > 0 && strokesLen >= 10) {
        const bot = pendingBots[0];
        const secret = roomSecretWords.get(room.code) || '';
        if (strokesLen >= 16 && secret && Math.random() < 0.65) {
          const order = room.sketchGuessedUids.length;
          const guesserPts = order === 0 ? 150 : 100;
          bot.score += guesserPts;
          room.sketchGuessedUids.push(bot.uid);
          const artist = room.players.find((p) => p.uid === room.sketchArtistUid);
          if (artist) artist.score += 75;
          room.chat.push({
            id: crypto.randomUUID(),
            senderName: 'Besuge Arena',
            text: `${bot.name} guessed "${secret}" (+${guesserPts} pts)!`,
            ts: Date.now(),
          });
          const requiredGuessers = Math.max(
            1,
            room.players.filter((p) => p.uid !== room.sketchArtistUid).length
          );
          if (room.sketchGuessedUids.length >= requiredGuessers) {
            advanceSketchRound(room);
            roomBotSketchIdx.set(code, 0);
          }
          broadcastRoomState(room);
        } else if (Math.random() < 0.3) {
          const decoy = SKETCH_WORDS.filter((w) => w !== secret)[
            Math.floor(Math.random() * Math.max(1, SKETCH_WORDS.length - 1))
          ];
          room.chat.push({
            id: crypto.randomUUID(),
            senderName: bot.name,
            text: `Is that ${decoy}?`,
            ts: Date.now(),
          });
          if (room.chat.length > 40) room.chat.shift();
          broadcastRoomState(room);
        }
      }
    }
    if (room.status === 'PLAYING') scheduleBotLoop(code, 1350);
  }
}

function advanceSketchRound(room: GameRoom): void {
  const prevWord = roomSecretWords.get(room.code);
  const currentRound = room.sketchRound || 1;
  const totalRounds = room.sketchTotalRounds || 3;
  if (currentRound >= totalRounds) {
    room.status = 'ROUND_SUMMARY';
    roomSecretWords.delete(room.code);
    return;
  }
  room.sketchRound = currentRound + 1;
  const curIdx = room.players.findIndex((p) => p.uid === room.sketchArtistUid);
  room.sketchArtistUid = room.players[(curIdx + 1) % room.players.length].uid;
  const nextWord = pickSketchWord(prevWord);
  roomSecretWords.set(room.code, nextWord);
  room.sketchWordMask = nextWord.split('').map(() => '_').join(' ');
  room.sketchStrokes = [];
  room.sketchGuessedUids = [];
  roomBotSketchIdx.set(room.code, 0);
}

function leaveCurrentRoom(uid: string): void {
  for (const [code, room] of gameRooms.entries()) {
    const idx = room.players.findIndex((p) => p.uid === uid);
    if (idx !== -1) {
      room.players.splice(idx, 1);
      const hasHuman = room.players.some((p) => !isBotUid(p.uid));
      if (!hasHuman) {
        clearMemoryTimer(code);
        clearTurnTimer(code);
        clearBotTimer(code);
        roomBotMemory.delete(code);
        roomBotSketchIdx.delete(code);
        roomSecretWords.delete(code);
        const starterSpec = STARTER_ROOM_SPECS.find((s) => s.code === code);
        if (starterSpec) {
          gameRooms.set(code, buildStarterRoom(starterSpec));
        } else {
          gameRooms.delete(code);
        }
      } else {
        if (room.hostUid === uid) {
          const nextHuman = room.players.find((p) => !isBotUid(p.uid));
          room.hostUid = nextHuman ? nextHuman.uid : room.players[0].uid;
        }
        if (room.currentTurnUid === uid && room.players.length > 0) {
          room.currentTurnUid = room.players[0].uid;
        }
        if (room.sketchArtistUid === uid && room.players.length > 0) {
          room.sketchArtistUid = room.players[0].uid;
        }
        broadcastRoomState(room);
      }
      broadcastAll({ type: 'game:rooms_list', rooms: serializePublicRooms() });
    }
  }
}

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url || '/', `http://${request.headers.host}`);
  if (url.pathname === '/ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws) => {
  ws.on('message', async (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'auth') {
      const token = typeof msg.token === 'string' ? msg.token : '';
      const verified = await verifySpringToken(token);
      if (!verified) {
        sendJson(ws, { type: 'auth:error', error: 'Invalid token' });
        return;
      }
      const displayName = typeof msg.name === 'string' && msg.name ? msg.name : verified.name;
      socketMeta.set(ws, { uid: verified.uid, name: displayName });
      if (!userSockets.has(verified.uid)) {
        userSockets.set(verified.uid, new Set());
      }
      userSockets.get(verified.uid)!.add(ws);
      sendJson(ws, { type: 'auth:ok', uid: verified.uid });
      sendJson(ws, { type: 'game:rooms_list', rooms: serializePublicRooms() });
      broadcastPresence();
      return;
    }

    const meta = socketMeta.get(ws);
    if (!meta) {
      sendJson(ws, { type: 'error', error: 'Authenticate first' });
      return;
    }

    // --- Real-Time Direct Messaging Relay ---
    if (msg.type === 'dm:send') {
      const toUid = typeof msg.toUid === 'string' ? msg.toUid : '';
      const convId = typeof msg.convId === 'string' ? msg.convId : '';
      const text = typeof msg.text === 'string' ? msg.text : '';
      if (toUid && convId && text) {
        broadcastToUser(toUid, {
          type: 'dm:receive',
          convId,
          fromUid: meta.uid,
          text,
          ts: Date.now(),
        });
      }
      return;
    }

    if (msg.type === 'dm:typing') {
      const toUid = typeof msg.toUid === 'string' ? msg.toUid : '';
      const convId = typeof msg.convId === 'string' ? msg.convId : '';
      if (toUid && convId) {
        broadcastToUser(toUid, {
          type: 'dm:typing',
          convId,
          fromUid: meta.uid,
          isTyping: Boolean(msg.isTyping),
        });
      }
      return;
    }

    // --- Real-Time Group Chat Relay ---
    if (msg.type === 'group:send') {
      const groupId = typeof msg.groupId === 'string' ? msg.groupId : '';
      const text = typeof msg.text === 'string' ? msg.text : '';
      const memberUids = Array.isArray(msg.memberUids)
        ? msg.memberUids.filter((u): u is string => typeof u === 'string' && u.length > 0).slice(0, 100)
        : [];
      if (groupId && text && memberUids.length > 0) {
        const ts = Date.now();
        for (const targetUid of memberUids) {
          if (targetUid === meta.uid) continue;
          broadcastToUser(targetUid, {
            type: 'group:receive',
            groupId,
            fromUid: meta.uid,
            fromName: meta.name,
            text,
            ts,
          });
        }
      }
      return;
    }

    if (msg.type === 'group:typing') {
      const groupId = typeof msg.groupId === 'string' ? msg.groupId : '';
      const memberUids = Array.isArray(msg.memberUids)
        ? msg.memberUids.filter((u): u is string => typeof u === 'string' && u.length > 0).slice(0, 100)
        : [];
      if (groupId && memberUids.length > 0) {
        for (const targetUid of memberUids) {
          if (targetUid === meta.uid) continue;
          broadcastToUser(targetUid, {
            type: 'group:typing',
            groupId,
            fromUid: meta.uid,
            fromName: meta.name,
            isTyping: Boolean(msg.isTyping),
          });
        }
      }
      return;
    }

    // --- Multiplayer 2-5 Player Game Events ---
    if (msg.type === 'game:create_room') {
      leaveCurrentRoom(meta.uid);
      const allowedGames = [
        'ludo',
        'word-hunt',
        'sliding-puzzle',
        'memory-match',
        'sketch-guess',
        'word-chain',
        'emoji-trivia',
      ];
      const gameType = (allowedGames.includes(String(msg.gameType))
        ? msg.gameType
        : 'ludo') as GameType;
      const code = `BSG-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const maxPlayers = Math.min(5, Math.max(2, Number(msg.maxPlayers) || 5));
      const player: RoomPlayer = {
        uid: meta.uid,
        name: typeof msg.playerName === 'string' && msg.playerName ? msg.playerName : meta.name,
        username: typeof msg.username === 'string' ? msg.username : 'player',
        avatarUrl: typeof msg.avatarUrl === 'string' ? msg.avatarUrl : '',
        score: 0,
        color: 'orange',
      };
      const room: GameRoom = {
        code,
        title:
          typeof msg.title === 'string' && msg.title.trim()
            ? msg.title.trim().slice(0, 48)
            : `${player.name}'s Squad`,
        gameType,
        hostUid: meta.uid,
        status: 'LOBBY',
        maxPlayers,
        players: [player],
        chat: [
          {
            id: crypto.randomUUID(),
            senderName: 'Besuge Arena',
            text: `Room ${code} opened (max ${maxPlayers} players).`,
            ts: Date.now(),
          },
        ],
        createdAt: Date.now(),
      };
      gameRooms.set(code, room);
      meta.roomCode = code;
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:join_room') {
      let code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
      if (code && !code.startsWith('BSG-') && /^[A-Z0-9]{4}$/.test(code)) {
        code = `BSG-${code}`;
      }
      const room = gameRooms.get(code);
      if (!room) {
        sendJson(ws, { type: 'game:error', error: 'Room not found. Check the room code (e.g., BSG-1A2B).' });
        return;
      }
      const alreadyIn = room.players.find((p) => p.uid === meta.uid);
      if (!alreadyIn) {
        if (room.players.length >= room.maxPlayers) {
          sendJson(ws, { type: 'game:error', error: `Room ${code} is already full (${room.maxPlayers} players max).` });
          return;
        }
        leaveCurrentRoom(meta.uid);
        const usedColors = new Set(room.players.map((p) => p.color));
        const nextColor = PLAYER_COLORS.find((c) => !usedColors.has(c)) || 'sky';
        const player: RoomPlayer = {
          uid: meta.uid,
          name: typeof msg.playerName === 'string' && msg.playerName ? msg.playerName : meta.name,
          username: typeof msg.username === 'string' ? msg.username : 'player',
          avatarUrl: typeof msg.avatarUrl === 'string' ? msg.avatarUrl : '',
          score: 0,
          color: nextColor,
        };
        room.players.push(player);
        if (isBotUid(room.hostUid)) {
          room.hostUid = player.uid;
        }
        if (room.status === 'PLAYING' && room.gameType === 'ludo') {
          if (!room.ludoTokens) room.ludoTokens = {};
          if (!room.ludoStartOffsets) room.ludoStartOffsets = {};
          room.ludoTokens[player.uid] = [-1, -1, -1, -1];
          const usedOffsets = new Set(Object.values(room.ludoStartOffsets));
          let candidate = Math.floor((LUDO_TRACK_LEN / Math.max(2, room.players.length)) * (room.players.length - 1));
          while (usedOffsets.has(candidate)) {
            candidate = (candidate + 8) % LUDO_TRACK_LEN;
          }
          room.ludoStartOffsets[player.uid] = candidate;
        } else if (room.status === 'PLAYING' && room.gameType === 'sliding-puzzle') {
          if (!room.puzzleBoards) room.puzzleBoards = {};
          if (!room.puzzleMoves) room.puzzleMoves = {};
          const refBoard = Object.values(room.puzzleBoards)[0] || createSolvableSlidingPuzzle();
          room.puzzleBoards[player.uid] = [...refBoard];
          room.puzzleMoves[player.uid] = 0;
        }
        room.chat.push({
          id: crypto.randomUUID(),
          senderName: 'Besuge Arena',
          text: `${player.name} joined the squad!`,
          ts: Date.now(),
        });
      }
      meta.roomCode = code;
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:add_bot') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (!room || room.hostUid !== meta.uid) return;
      if (room.players.length >= room.maxPlayers) {
        sendJson(ws, { type: 'game:error', error: `Room is full (${room.maxPlayers} players max).` });
        return;
      }
      const friendCode = typeof msg.friendCode === 'string' ? msg.friendCode.trim().toUpperCase() : '';
      const botUid = typeof msg.botUid === 'string' ? msg.botUid.trim() : '';
      const botSpec = SQUAD_BOTS.find(
        (b) => (friendCode && b.friendCode === friendCode) || (botUid && b.uid === botUid)
      );
      if (!botSpec) {
        sendJson(ws, { type: 'game:error', error: 'Player code not found. Try AN42, KB79, MY15, RV64, or SC88.' });
        return;
      }
      if (room.players.some((p) => p.uid === botSpec.uid)) {
        sendJson(ws, { type: 'game:error', error: `${botSpec.name} is already in this session.` });
        return;
      }
      const added = addBotToRoom(room, botSpec);
      if (added) {
        room.chat.push({
          id: crypto.randomUUID(),
          senderName: 'Besuge Arena',
          text: `${added.name} joined (${added.friendCode})!`,
          ts: Date.now(),
        });
        broadcastRoomState(room);
        if (room.status === 'PLAYING') scheduleBotLoop(room.code, 1000);
      }
      return;
    }

    if (msg.type === 'game:fill_bots') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (!room || room.hostUid !== meta.uid) return;
      const addedNames: string[] = [];
      for (const botSpec of SQUAD_BOTS) {
        if (room.players.length >= room.maxPlayers) break;
        const added = addBotToRoom(room, botSpec);
        if (added) addedNames.push(`${added.name.split(' ')[0]} (${added.friendCode})`);
      }
      if (addedNames.length > 0) {
        room.chat.push({
          id: crypto.randomUUID(),
          senderName: 'Besuge Arena',
          text: `Added ${addedNames.join(', ')} to the session!`,
          ts: Date.now(),
        });
        broadcastRoomState(room);
        if (room.status === 'PLAYING') scheduleBotLoop(room.code, 1000);
      }
      return;
    }

    if (msg.type === 'game:remove_bot') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      const botUid = typeof msg.botUid === 'string' ? msg.botUid : '';
      if (!room || room.hostUid !== meta.uid || room.status !== 'LOBBY' || !isBotUid(botUid)) return;
      const idx = room.players.findIndex((p) => p.uid === botUid);
      if (idx !== -1) {
        room.players.splice(idx, 1);
        broadcastRoomState(room);
      }
      return;
    }

    if (msg.type === 'game:leave_room') {
      leaveCurrentRoom(meta.uid);
      meta.roomCode = undefined;
      sendJson(ws, { type: 'game:left_room' });
      return;
    }

    if (msg.type === 'game:start') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (!room || room.hostUid !== meta.uid) return;

      clearTurnTimer(room.code);
      clearMemoryTimer(room.code);
      clearBotTimer(room.code);
      roomBotMemory.delete(room.code);
      roomBotSketchIdx.delete(room.code);
      room.players.forEach((p) => {
        p.score = 0;
      });
      room.status = 'PLAYING';

      if (room.gameType === 'word-hunt') {
        const themeKey =
          typeof msg.theme === 'string' && WORD_THEMES[msg.theme] ? msg.theme : 'Campus Life';
        const board = generateWordHuntBoard(themeKey);
        room.grid = board.grid;
        room.words = board.words;
        room.themeName = board.themeName;
      } else if (room.gameType === 'word-chain') {
        const starterWords = ['CAMPUS', 'SUNSET', 'BESUGE', 'FRIENDS', 'PUZZLE'];
        const seedWord = starterWords[Math.floor(Math.random() * starterWords.length)];
        room.chainWords = [{ word: seedWord, byUid: 'system', byName: 'Starter' }];
        room.currentTurnUid = room.players[0].uid;
        room.turnDeadline = Date.now() + 25_000;
      } else if (room.gameType === 'emoji-trivia') {
        room.triviaIndex = 0;
        room.triviaQuestions = [...EMOJI_TRIVIA_BANK].sort(() => Math.random() - 0.5).slice(0, 5);
        room.triviaAnsweredByRound = {};
      } else if (room.gameType === 'sketch-guess') {
        const word = pickSketchWord();
        roomSecretWords.set(room.code, word);
        room.sketchRound = 1;
        room.sketchTotalRounds = Math.max(3, room.players.length * 2);
        const firstHuman = room.players.find((p) => !isBotUid(p.uid));
        room.sketchArtistUid = firstHuman ? firstHuman.uid : room.players[0].uid;
        room.sketchWordMask = word.split('').map(() => '_').join(' ');
        room.sketchStrokes = [];
        room.sketchGuessedUids = [];
      } else if (room.gameType === 'memory-match') {
        room.memoryCards = createShuffledMemoryDeck();
        room.memoryOpenIndices = [];
        room.memoryLocked = false;
        room.currentTurnUid = room.players[0].uid;
      } else if (room.gameType === 'ludo') {
        room.ludoTokens = {};
        room.ludoStartOffsets = {};
        const count = Math.max(1, room.players.length);
        room.players.forEach((p, idx) => {
          room.ludoTokens![p.uid] = [-1, -1, -1, -1];
          room.ludoStartOffsets![p.uid] = Math.floor((LUDO_TRACK_LEN / count) * idx);
        });
        room.ludoDice = null;
        room.ludoPhase = 'ROLL';
        room.currentTurnUid = room.players[0].uid;
        room.ludoLastEvent = `${room.players[0].name} rolls first`;
      } else if (room.gameType === 'sliding-puzzle') {
        const starter = createSolvableSlidingPuzzle();
        room.puzzleBoards = {};
        room.puzzleMoves = {};
        room.players.forEach((p) => {
          room.puzzleBoards![p.uid] = [...starter];
          room.puzzleMoves![p.uid] = 0;
        });
      }

      broadcastRoomState(room);
      scheduleBotLoop(room.code, 1200);
      return;
    }

    if (msg.type === 'game:claim_word') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (!room || room.status !== 'PLAYING' || room.gameType !== 'word-hunt' || !room.words) return;

      const selectedWord = typeof msg.word === 'string' ? msg.word.toUpperCase() : '';
      const startRow = Number(msg.startRow);
      const startCol = Number(msg.startCol);
      const endRow = Number(msg.endRow);
      const endCol = Number(msg.endCol);

      const match = room.words.find((w) => {
        if (w.foundByUid !== null) return false;
        const wEndR = w.row + w.dr * (w.word.length - 1);
        const wEndC = w.col + w.dc * (w.word.length - 1);
        const forwardMatch =
          w.word === selectedWord &&
          w.row === startRow &&
          w.col === startCol &&
          wEndR === endRow &&
          wEndC === endCol;
        const reverseMatch =
          w.word.split('').reverse().join('') === selectedWord &&
          wEndR === startRow &&
          wEndC === startCol &&
          w.row === endRow &&
          w.col === endCol;
        return forwardMatch || reverseMatch;
      });

      if (match) {
        const player = room.players.find((p) => p.uid === meta.uid);
        if (player) {
          match.foundByUid = player.uid;
          match.foundByName = player.name;
          player.score += 50 + match.word.length * 10;
          room.chat.push({
            id: crypto.randomUUID(),
            senderName: 'Besuge Arena',
            text: `${player.name} spotted ${match.word} (+${50 + match.word.length * 10} pts)!`,
            ts: Date.now(),
          });
          if (room.words.every((w) => w.foundByUid !== null)) {
            room.status = 'ROUND_SUMMARY';
          }
          broadcastRoomState(room);
        }
      }
      return;
    }

    if (msg.type === 'game:submit_chain_word') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (
        !room ||
        room.status !== 'PLAYING' ||
        room.gameType !== 'word-chain' ||
        !room.chainWords
      ) {
        return;
      }
      if (room.currentTurnUid !== meta.uid) {
        sendJson(ws, { type: 'game:error', error: 'Wait for your turn!' });
        return;
      }
      const rawWord = typeof msg.word === 'string' ? msg.word.trim().toUpperCase() : '';
      if (!/^[A-Z]{3,18}$/.test(rawWord)) {
        sendJson(ws, { type: 'game:error', error: 'Use 3-18 letters (A-Z only).' });
        return;
      }
      const lastWord = room.chainWords[room.chainWords.length - 1].word;
      const neededStart = lastWord[lastWord.length - 1];
      if (!rawWord.startsWith(neededStart)) {
        sendJson(ws, { type: 'game:error', error: `Word must start with "${neededStart}".` });
        return;
      }
      if (room.chainWords.some((item) => item.word === rawWord)) {
        sendJson(ws, { type: 'game:error', error: `"${rawWord}" was already used!` });
        return;
      }

      const player = room.players.find((p) => p.uid === meta.uid);
      if (!player) return;
      room.chainWords.push({ word: rawWord, byUid: player.uid, byName: player.name });
      player.score += 30 + rawWord.length * 5;

      const curIdx = room.players.findIndex((p) => p.uid === meta.uid);
      room.currentTurnUid = room.players[(curIdx + 1) % room.players.length].uid;
      room.turnDeadline = Date.now() + 25_000;

      if (room.chainWords.length >= 13) {
        room.status = 'ROUND_SUMMARY';
      }
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:answer_trivia') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (
        !room ||
        room.status !== 'PLAYING' ||
        room.gameType !== 'emoji-trivia' ||
        !room.triviaQuestions ||
        room.triviaIndex === undefined
      ) {
        return;
      }
      const q = room.triviaQuestions[room.triviaIndex];
      if (!q) return;
      const roundKey = String(room.triviaIndex);
      if (!room.triviaAnsweredByRound) room.triviaAnsweredByRound = {};
      if (!room.triviaAnsweredByRound[roundKey]) room.triviaAnsweredByRound[roundKey] = [];
      if (room.triviaAnsweredByRound[roundKey].includes(meta.uid)) return;

      const optionIndex = Number(msg.optionIndex);
      room.triviaAnsweredByRound[roundKey].push(meta.uid);

      const player = room.players.find((p) => p.uid === meta.uid);
      if (player && optionIndex === q.answerIndex) {
        const order = room.triviaAnsweredByRound[roundKey].length;
        const pts = order === 1 ? 150 : 100;
        player.score += pts;
        room.chat.push({
          id: crypto.randomUUID(),
          senderName: 'Besuge Arena',
          text: `${player.name} nailed it (+${pts} pts)!`,
          ts: Date.now(),
        });
      }

      if (room.triviaAnsweredByRound[roundKey].length >= room.players.length) {
        if (room.triviaIndex + 1 >= room.triviaQuestions.length) {
          room.status = 'ROUND_SUMMARY';
        } else {
          room.triviaIndex += 1;
        }
      }
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:draw_stroke') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (
        !room ||
        room.status !== 'PLAYING' ||
        room.gameType !== 'sketch-guess' ||
        room.sketchArtistUid !== meta.uid
      ) {
        return;
      }
      const rawStroke = msg.stroke as Partial<SketchStroke> | undefined;
      if (!rawStroke || typeof rawStroke !== 'object') return;
      const clamp01 = (v: unknown) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return 0;
        return Math.min(1, Math.max(0, n));
      };
      const allowedColors = new Set(['#F97316', '#7C3AED', '#EAB308', '#171221', '#FFFFFF', '#EF4444', '#10B981']);
      const normalizedColor = typeof rawStroke.color === 'string' ? rawStroke.color.trim().toUpperCase() : '';
      const color = allowedColors.has(normalizedColor) ? normalizedColor : '#171221';
      const size = Math.min(24, Math.max(2, Number(rawStroke.size) || 5));
      const stroke: SketchStroke = {
        x0: clamp01(rawStroke.x0),
        y0: clamp01(rawStroke.y0),
        x1: clamp01(rawStroke.x1),
        y1: clamp01(rawStroke.y1),
        color,
        size,
      };
      if (!room.sketchStrokes) room.sketchStrokes = [];
      if (room.sketchStrokes.length < 1800) {
        room.sketchStrokes.push(stroke);
      }
      for (const p of room.players) {
        if (p.uid !== meta.uid) {
          broadcastToUser(p.uid, { type: 'game:sketch_stroke', code: room.code, stroke });
        }
      }
      return;
    }

    if (msg.type === 'game:clear_canvas') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (
        !room ||
        room.status !== 'PLAYING' ||
        room.gameType !== 'sketch-guess' ||
        room.sketchArtistUid !== meta.uid
      ) {
        return;
      }
      room.sketchStrokes = [];
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:guess_sketch') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (!room || room.status !== 'PLAYING' || room.gameType !== 'sketch-guess') return;
      if (room.players.length > 1 && room.sketchArtistUid === meta.uid) {
        sendJson(ws, { type: 'game:error', error: 'You are the artist this round!' });
        return;
      }
      if (!room.sketchGuessedUids) room.sketchGuessedUids = [];
      if (room.sketchGuessedUids.includes(meta.uid)) return;

      const guess = typeof msg.guess === 'string' ? msg.guess.trim().toUpperCase().slice(0, 32) : '';
      if (!guess) return;

      const player = room.players.find((p) => p.uid === meta.uid);
      if (!player) return;

      const secret = roomSecretWords.get(room.code) || '';
      if (guess === secret) {
        const order = room.sketchGuessedUids.length;
        const guesserPts = order === 0 ? 150 : 100;
        player.score += guesserPts;
        room.sketchGuessedUids.push(meta.uid);

        const artist = room.players.find((p) => p.uid === room.sketchArtistUid);
        if (artist && artist.uid !== player.uid) {
          artist.score += 75;
        }

        room.chat.push({
          id: crypto.randomUUID(),
          senderName: 'Besuge Arena',
          text: `${player.name} guessed the word "${secret}" (+${guesserPts} pts)!`,
          ts: Date.now(),
        });

        const requiredGuessers = Math.max(1, room.players.filter((p) => p.uid !== room.sketchArtistUid).length);
        if (room.sketchGuessedUids.length >= requiredGuessers) {
          advanceSketchRound(room);
        }
      } else {
        room.chat.push({
          id: crypto.randomUUID(),
          senderName: player.name,
          text: `Guessed: ${guess}`,
          ts: Date.now(),
        });
        if (room.chat.length > 40) room.chat.shift();
      }
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:sketch_skip') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (!room || room.status !== 'PLAYING' || room.gameType !== 'sketch-guess') return;
      if (room.sketchArtistUid !== meta.uid && room.hostUid !== meta.uid) return;
      const secret = roomSecretWords.get(room.code);
      if (secret) {
        room.chat.push({
          id: crypto.randomUUID(),
          senderName: 'Besuge Arena',
          text: `Round skipped — the word was "${secret}".`,
          ts: Date.now(),
        });
      }
      advanceSketchRound(room);
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:flip_card') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (
        !room ||
        room.status !== 'PLAYING' ||
        room.gameType !== 'memory-match' ||
        !room.memoryCards ||
        room.memoryLocked
      ) {
        return;
      }
      if (room.currentTurnUid !== meta.uid) {
        sendJson(ws, { type: 'game:error', error: 'Wait for your turn to flip a card!' });
        return;
      }
      const cardIndex = Number(msg.cardIndex);
      if (!Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex >= room.memoryCards.length) return;
      const card = room.memoryCards[cardIndex];
      if (!card || card.flipped || card.matchedByUid) return;

      card.flipped = true;
      if (!room.memoryOpenIndices) room.memoryOpenIndices = [];
      room.memoryOpenIndices.push(cardIndex);

      if (room.memoryOpenIndices.length === 2) {
        const [idxA, idxB] = room.memoryOpenIndices;
        const cardA = room.memoryCards[idxA];
        const cardB = room.memoryCards[idxB];
        const player = room.players.find((p) => p.uid === meta.uid);

        if (cardA && cardB && cardA.symbol === cardB.symbol) {
          cardA.matchedByUid = meta.uid;
          cardB.matchedByUid = meta.uid;
          room.memoryOpenIndices = [];
          if (player) {
            player.score += 100;
            room.chat.push({
              id: crypto.randomUUID(),
              senderName: 'Besuge Arena',
              text: `${player.name} matched ${cardA.symbol} ${cardA.label} (+100 pts, bonus turn)!`,
              ts: Date.now(),
            });
          }
          if (room.memoryCards.every((c) => c.matchedByUid !== null)) {
            room.status = 'ROUND_SUMMARY';
          }
          broadcastRoomState(room);
        } else {
          room.memoryLocked = true;
          broadcastRoomState(room);
          clearMemoryTimer(room.code);
          const timer = setTimeout(() => {
            roomMemoryTimers.delete(room.code);
            const active = gameRooms.get(room.code);
            if (!active || active.status !== 'PLAYING' || !active.memoryCards) return;
            if (active.memoryCards[idxA]) active.memoryCards[idxA].flipped = false;
            if (active.memoryCards[idxB]) active.memoryCards[idxB].flipped = false;
            active.memoryOpenIndices = [];
            active.memoryLocked = false;
            if (active.players.length > 0) {
              const curIdx = active.players.findIndex((p) => p.uid === active.currentTurnUid);
              active.currentTurnUid = active.players[(curIdx + 1) % active.players.length].uid;
            }
            broadcastRoomState(active);
          }, 900);
          roomMemoryTimers.set(room.code, timer);
        }
        return;
      }

      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:ludo_roll') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (
        !room ||
        room.status !== 'PLAYING' ||
        room.gameType !== 'ludo' ||
        !room.ludoTokens
      ) {
        return;
      }
      if (room.currentTurnUid !== meta.uid) {
        sendJson(ws, { type: 'game:error', error: 'Wait for your turn!' });
        return;
      }
      if (room.ludoPhase !== 'ROLL') return;

      const player = room.players.find((p) => p.uid === meta.uid);
      if (!player) return;
      const tokens = room.ludoTokens[meta.uid] || [-1, -1, -1, -1];
      const dice = Math.floor(Math.random() * 6) + 1;
      room.ludoDice = dice;

      const movable = getLudoMovableTokens(tokens, dice);
      if (movable.length === 0) {
        room.ludoPhase = 'MOVE';
        room.ludoLastEvent = `${player.name} rolled ${dice} — no moves`;
        broadcastRoomState(room);
        clearTurnTimer(room.code);
        const timer = setTimeout(() => {
          roomTurnTimers.delete(room.code);
          const active = gameRooms.get(room.code);
          if (!active || active.status !== 'PLAYING' || active.gameType !== 'ludo') return;
          if (active.players.length > 0) {
            const curIdx = active.players.findIndex((p) => p.uid === active.currentTurnUid);
            const nextPlayer = active.players[(curIdx + 1) % active.players.length];
            active.currentTurnUid = nextPlayer.uid;
            active.ludoLastEvent = `${nextPlayer.name}'s turn`;
          }
          active.ludoDice = null;
          active.ludoPhase = 'ROLL';
          broadcastRoomState(active);
        }, 900);
        roomTurnTimers.set(room.code, timer);
        return;
      }

      room.ludoPhase = 'MOVE';
      room.ludoLastEvent = `${player.name} rolled ${dice} — pick a token`;
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:ludo_move') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (
        !room ||
        room.status !== 'PLAYING' ||
        room.gameType !== 'ludo' ||
        !room.ludoTokens ||
        !room.ludoStartOffsets
      ) {
        return;
      }
      if (room.currentTurnUid !== meta.uid || room.ludoPhase !== 'MOVE' || !room.ludoDice) {
        return;
      }

      const tokenIndex = Number(msg.tokenIndex);
      if (!Number.isInteger(tokenIndex) || tokenIndex < 0 || tokenIndex > 3) return;

      const tokens = room.ludoTokens[meta.uid];
      if (!tokens) return;
      const dice = room.ludoDice;
      const movable = getLudoMovableTokens(tokens, dice);
      if (!movable.includes(tokenIndex)) return;

      const player = room.players.find((p) => p.uid === meta.uid);
      if (!player) return;

      const curPos = tokens[tokenIndex];
      const newPos = curPos === -1 ? 0 : curPos + dice;
      tokens[tokenIndex] = newPos;

      player.score += curPos === -1 ? 15 : dice * 2;
      if (newPos === LUDO_GOAL_POS) {
        player.score += 100;
      }

      let capturedCount = 0;
      if (newPos >= 0 && newPos < LUDO_TRACK_LEN) {
        const myOffset = room.ludoStartOffsets[meta.uid] ?? 0;
        const globalSq = (myOffset + newPos) % LUDO_TRACK_LEN;
        const safeSquares = new Set<number>([
          ...LUDO_STAR_SQUARES,
          ...Object.values(room.ludoStartOffsets),
        ]);
        if (!safeSquares.has(globalSq)) {
          for (const opp of room.players) {
            if (opp.uid === meta.uid) continue;
            const oppTokens = room.ludoTokens[opp.uid];
            const oppOffset = room.ludoStartOffsets[opp.uid] ?? 0;
            if (!oppTokens) continue;
            for (let j = 0; j < oppTokens.length; j++) {
              const oppPos = oppTokens[j];
              if (oppPos >= 0 && oppPos < LUDO_TRACK_LEN) {
                const oppGlobal = (oppOffset + oppPos) % LUDO_TRACK_LEN;
                if (oppGlobal === globalSq) {
                  oppTokens[j] = -1;
                  capturedCount += 1;
                }
              }
            }
          }
        }
      }

      if (capturedCount > 0) {
        player.score += capturedCount * 50;
      }

      if (tokens.every((t) => t === LUDO_GOAL_POS)) {
        player.score += 200;
        room.status = 'ROUND_SUMMARY';
        room.ludoDice = null;
        room.ludoLastEvent = `${player.name} won Ludo!`;
        room.chat.push({
          id: crypto.randomUUID(),
          senderName: 'Besuge Arena',
          text: `${player.name} brought all 4 tokens home!`,
          ts: Date.now(),
        });
        broadcastRoomState(room);
        return;
      }

      const getsBonus = dice === 6 || capturedCount > 0 || newPos === LUDO_GOAL_POS;
      if (getsBonus) {
        room.ludoLastEvent =
          capturedCount > 0
            ? `${player.name} captured & rolls again!`
            : newPos === LUDO_GOAL_POS
            ? `${player.name} reached Home & rolls again!`
            : `${player.name} rolled 6 — bonus roll!`;
      } else if (room.players.length > 0) {
        const curIdx = room.players.findIndex((p) => p.uid === meta.uid);
        const nextPlayer = room.players[(curIdx + 1) % room.players.length];
        room.currentTurnUid = nextPlayer.uid;
        room.ludoLastEvent = `${nextPlayer.name}'s turn`;
      }
      room.ludoDice = null;
      room.ludoPhase = 'ROLL';
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:puzzle_move') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      if (
        !room ||
        room.status !== 'PLAYING' ||
        room.gameType !== 'sliding-puzzle' ||
        !room.puzzleBoards ||
        !room.puzzleMoves
      ) {
        return;
      }

      const board = room.puzzleBoards[meta.uid];
      if (!board) return;

      const tileIndex = Number(msg.tileIndex);
      if (!Number.isInteger(tileIndex) || tileIndex < 0 || tileIndex >= 9) return;

      const blankIdx = board.indexOf(0);
      if (blankIdx === -1 || tileIndex === blankIdx) return;

      const r1 = Math.floor(tileIndex / 3);
      const c1 = tileIndex % 3;
      const r2 = Math.floor(blankIdx / 3);
      const c2 = blankIdx % 3;
      if (Math.abs(r1 - r2) + Math.abs(c1 - c2) !== 1) return;

      board[blankIdx] = board[tileIndex];
      board[tileIndex] = 0;

      const moves = (room.puzzleMoves[meta.uid] || 0) + 1;
      room.puzzleMoves[meta.uid] = moves;

      const player = room.players.find((p) => p.uid === meta.uid);
      if (player) {
        let correctCount = 0;
        for (let i = 0; i < 8; i++) {
          if (board[i] === i + 1) correctCount += 1;
        }
        player.score = correctCount * 15;

        if (board.every((v, i) => v === SOLVED_SLIDING_PUZZLE[i])) {
          player.score = 200 + Math.max(0, 100 - moves);
          room.status = 'ROUND_SUMMARY';
          room.chat.push({
            id: crypto.randomUUID(),
            senderName: 'Besuge Arena',
            text: `${player.name} solved the puzzle in ${moves} moves!`,
            ts: Date.now(),
          });
        }
      }

      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'game:chat') {
      const code = typeof msg.code === 'string' ? msg.code : meta.roomCode || '';
      const room = gameRooms.get(code);
      const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 200) : '';
      if (!room || !text) return;
      room.chat.push({
        id: crypto.randomUUID(),
        senderName: meta.name,
        text,
        ts: Date.now(),
      });
      if (room.chat.length > 40) room.chat.shift();
      broadcastRoomState(room);

      const bots = room.players.filter((p) => isBotUid(p.uid));
      if (bots.length > 0) {
        const responder = bots[Math.floor(Math.random() * bots.length)];
        const reply = BOT_CHAT_REPLIES[Math.floor(Math.random() * BOT_CHAT_REPLIES.length)];
        setTimeout(() => {
          const active = gameRooms.get(code);
          if (!active) return;
          active.chat.push({
            id: crypto.randomUUID(),
            senderName: responder.name,
            text: reply,
            ts: Date.now(),
          });
          if (active.chat.length > 40) active.chat.shift();
          broadcastRoomState(active);
        }, 700);
      }
    }
  });

  ws.on('close', () => {
    const meta = socketMeta.get(ws);
    if (meta) {
      const set = userSockets.get(meta.uid);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(meta.uid);
          leaveCurrentRoom(meta.uid);
        }
      }
      socketMeta.delete(ws);
      broadcastPresence();
    }
  });
});

const springFallbackRouter = createSpringFallbackRouter();

app.use('/api/v1', async (req, res, next) => {
  const springUp = await isSpringBootAvailable();
  if (!springUp) {
    springFallbackRouter(req, res, next);
    return;
  }

  const isMultipart = String(req.headers['content-type'] || '').toLowerCase().includes('multipart/form-data');
  if (isMultipart) {
    const rawChunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => rawChunks.push(chunk));
    req.on('end', async () => {
      try {
        const headers: Record<string, string> = {};
        if (req.headers.authorization) headers.authorization = String(req.headers.authorization);
        if (req.headers['content-type']) headers['content-type'] = String(req.headers['content-type']);
        const upstream = await fetch(`${SPRING_INTERNAL_BASE}${req.originalUrl}`, {
          method: req.method,
          headers,
          body: Buffer.concat(rawChunks),
          signal: AbortSignal.timeout(15000),
        });
        res.status(upstream.status);
        upstream.headers.forEach((v, k) => {
          if (!['transfer-encoding', 'content-encoding'].includes(k.toLowerCase())) {
            res.setHeader(k, v);
          }
        });
        const buf = Buffer.from(await upstream.arrayBuffer());
        res.send(buf);
      } catch {
        res.status(502).json({ error: 'Spring Boot upload proxy failed.' });
      }
    });
    return;
  }

  try {
    const headers: Record<string, string> = {};
    if (req.headers.authorization) headers.authorization = String(req.headers.authorization);
    if (req.headers['content-type']) headers['content-type'] = String(req.headers['content-type']);
    const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
    const upstream = await fetch(`${SPRING_INTERNAL_BASE}${req.originalUrl}`, {
      method: req.method,
      headers,
      body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
      signal: AbortSignal.timeout(2500),
    });
    res.status(upstream.status);
    upstream.headers.forEach((v, k) => {
      if (!['transfer-encoding', 'content-encoding'].includes(k.toLowerCase())) {
        res.setHeader(k, v);
      }
    });
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  } catch {
    springReachableCache = { ok: false, checkedAt: Date.now() };
    springFallbackRouter(req, res, next);
  }
});

// --- Frontend Serving (Vite Dev Middleware or Built Dist) ---
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Besuge server listening on http://localhost:${PORT} (network: http://0.0.0.0:${PORT})`);
  });
}

startServer();
