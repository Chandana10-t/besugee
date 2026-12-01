import { api, escapeHtml, formatRelativeTime } from './api.js';
import { SQUAD_COMPANIONS } from './config.js';
import { iconSvg } from './icons.js';

export const GAME_CATALOG = [
  {
    id: 'word-hunt',
    name: 'Word Hunt',
    desc: 'Find hidden campus words on a shared 10x10 grid.',
    icon: 'search',
    accent: 'linear-gradient(135deg, #6d28d9 0%, #4c1d95 100%)',
  },
  {
    id: 'ludo',
    name: 'Ludo Squad',
    desc: 'Roll dice, race 4 tokens home, capture rivals.',
    icon: 'dice',
    accent: 'linear-gradient(135deg, #ea580c 0%, #d97706 100%)',
  },
  {
    id: 'sliding-puzzle',
    name: 'Sliding Puzzle',
    desc: 'Race teammates to solve the 3x3 number board.',
    icon: 'puzzle',
    accent: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
  },
  {
    id: 'memory-match',
    name: 'Memory Flip',
    desc: 'Flip emoji cards and collect matching campus pairs.',
    icon: 'grid',
    accent: 'linear-gradient(135deg, #db2777 0%, #9333ea 100%)',
  },
  {
    id: 'sketch-guess',
    name: 'Sketch & Guess',
    desc: 'Draw secret words live while friends guess.',
    icon: 'palette',
    accent: 'linear-gradient(135deg, #059669 0%, #0d9488 100%)',
  },
  {
    id: 'word-chain',
    name: 'Word Chain',
    desc: 'Take turns linking words by ending letters.',
    icon: 'refresh',
    accent: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
  },
  {
    id: 'emoji-trivia',
    name: 'Emoji Trivia',
    desc: 'Fast-finger emoji clue quizzes across 5 rounds.',
    icon: 'moments',
    accent: 'linear-gradient(135deg, #7c3aed 0%, #ea580c 100%)',
  },
];

const LUDO_COLORS = ['#ea580c', '#6d28d9', '#16a34a', '#2563eb', '#db2777'];
const SKETCH_COLORS = ['#171221', '#7C3AED', '#F97316', '#10B981', '#EAB308', '#EF4444'];
let activeBrushColor = '#171221';
let activeBrushSize = 5;
const savedMatchKeys = new Set();

function getMatchSaveKey(room, winner) {
  if (!room || !winner) return '';
  const scoresSig = (room.players || [])
    .map((p) => `${p.uid}:${p.score}`)
    .sort()
    .join('|');
  return `${room.code}:${room.gameType}:${scoresSig}`;
}

export function renderGamesView(container, state, sendWs) {
  const { currentUser, wsConnected, publicRooms, activeRoom, gameError, matches } = state;
  const myUid = `spring-${currentUser.id}`;

  if (activeRoom) {
    renderActiveRoom(container, state, myUid, sendWs);
    return;
  }

  const roomsHtml = publicRooms.length
    ? publicRooms
        .map(
          (r) => `
          <div class="peer-row">
            <div style="min-width:0">
              <div style="font-weight:600;font-size:14px">${escapeHtml(r.title)}</div>
              <div class="meta-line">${escapeHtml(r.gameType)} · <span class="mono">${escapeHtml(r.code)}</span> · <span class="mono">${r.playerCount}/${r.maxPlayers}</span> players · Host ${escapeHtml(r.hostName)}</div>
            </div>
            <button type="button" class="btn btn-violet btn-sm" data-join-room="${escapeHtml(r.code)}">Join</button>
          </div>`
        )
        .join('')
    : '<p class="meta-line">No public rooms open right now. Create one above to start playing.</p>';

  const matchesHtml = matches.length
    ? matches
        .slice(0, 10)
        .map(
          (m, idx) => `
          <div class="peer-row">
            <div class="row-center" style="min-width:0">
              <span class="mono" style="font-weight:700;font-size:12px;color:var(--accent-orange)">#${idx + 1}</span>
              <div style="min-width:0">
                <div style="font-weight:600;font-size:13px" class="truncate">${escapeHtml(m.winnerName)}</div>
                <div class="meta-line truncate">${escapeHtml(m.gameType)} · <span class="mono">${escapeHtml(m.roomCode)}</span> · ${formatRelativeTime(m.createdAt)}</div>
              </div>
            </div>
            <div class="mono" style="font-weight:700;font-size:13px">${Number(m.topScore)} pts</div>
          </div>`
        )
        .join('')
    : '<p class="meta-line">Finish a match to record scores to the MySQL leaderboard.</p>';

  container.innerHTML = `
    <div class="stack-lg">
      <section class="games-hero">
        <img class="games-hero-img" src="./assets/images/besuge_game_banner_1795542970933.jpg" alt="Besuge Campus Game Night" referrerpolicy="no-referrer" />
        <div class="games-hero-scrim">
          <div>
            <div style="font-size:12px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#fdba74;margin-bottom:4px">
              2–5 Player Real-Time Arena · ${wsConnected ? 'Live Server Ready' : 'Connecting...'}
            </div>
            <h2 class="display-font" style="margin:0;font-size:28px;line-height:1.15">Campus Games Night</h2>
            <p style="margin:6px 0 0;font-size:14px;color:rgba(255,255,255,0.84)">
              Launch a private room for your college squad or fill empty seats with instant companions.
            </p>
          </div>
          <form id="join-code-form" class="row-center">
            <input class="input mono" id="join-room-code" placeholder="BSG-XXXX" maxlength="10" style="width:136px;text-transform:uppercase" />
            <button type="submit" class="btn btn-primary btn-sm">Join Code</button>
          </form>
        </div>
      </section>

      ${gameError ? `<div class="alert-error">${escapeHtml(gameError)}</div>` : ''}

      <section class="games-catalog">
        ${GAME_CATALOG.map(
          (g) => `
          <div class="card game-card">
            <div class="stack-md" style="gap:12px">
              <div class="row-between">
                <div class="game-icon-badge" style="background:${g.accent}">
                  ${iconSvg(g.icon, 20)}
                </div>
                <span class="meta-line mono">2–5 Players</span>
              </div>
              <div>
                <h3 class="display-font" style="margin:0 0 4px;font-size:16px">${escapeHtml(g.name)}</h3>
                <p class="meta-line" style="margin:0;line-height:1.4">${escapeHtml(g.desc)}</p>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-create-game="${escapeHtml(g.id)}" data-game-title="${escapeHtml(g.name)}">
              ${iconSvg('play', 14, true)} Create Room
            </button>
          </div>`
        ).join('')}
      </section>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:20px">
        <section class="card stack-md">
          <div class="row-between">
            <h3 class="display-font" style="margin:0;font-size:16px">Open Rooms</h3>
            <span class="meta-line mono">${publicRooms.length} live</span>
          </div>
          <div>${roomsHtml}</div>
        </section>
        <section class="card stack-md">
          <div class="row-between">
            <h3 class="display-font" style="margin:0;font-size:16px;display:flex;align-items:center;gap:7px">
              ${iconSvg('trophy', 16)} Campus Leaderboard
            </h3>
            <span class="meta-line">Top Scores</span>
          </div>
          <div>${matchesHtml}</div>
        </section>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-create-game]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gameType = btn.getAttribute('data-create-game');
      const title = btn.getAttribute('data-game-title') || 'Besuge Match';
      sendWs({ type: 'game:create_room', gameType, title, maxPlayers: 5 });
    });
  });

  container.querySelectorAll('[data-join-room]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.getAttribute('data-join-room');
      if (code) sendWs({ type: 'game:join_room', code });
    });
  });

  const joinForm = container.querySelector('#join-code-form');
  joinForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = container.querySelector('#join-room-code')?.value.trim().toUpperCase();
    if (code) sendWs({ type: 'game:join_room', code });
  });
}

function renderActiveRoom(container, state, myUid, sendWs) {
  const { activeRoom, gameError } = state;
  const isHost = activeRoom.hostUid === myUid;

  const playersHtml = activeRoom.players
    .map(
      (p, idx) => `
      <div class="peer-row">
        <div class="row-center" style="min-width:0">
          <span style="width:10px;height:10px;border-radius:999px;background:${LUDO_COLORS[idx % LUDO_COLORS.length]};flex-shrink:0"></span>
          <div style="min-width:0">
            <div style="font-weight:600;font-size:13px" class="truncate">${escapeHtml(p.name)}</div>
            <div class="meta-line">${escapeHtml(p.uid === activeRoom.hostUid ? 'Host' : p.isBot ? 'Companion' : 'Player')}</div>
          </div>
        </div>
        <div class="row-center">
          <span class="mono" style="font-weight:700;font-size:13px">${Number(p.score)} pts</span>
          ${isHost && activeRoom.status === 'LOBBY' && p.isBot ? `<button type="button" class="btn btn-ghost btn-sm" data-remove-bot="${escapeHtml(p.uid)}">Remove</button>` : ''}
        </div>
      </div>`
    )
    .join('');

  let boardHtml = '';
  if (activeRoom.status === 'LOBBY') {
    boardHtml = `
      <div class="stack-md">
        <p style="margin:0;font-size:14px;color:var(--text-secondary)">
          Share room code <strong class="mono">${escapeHtml(activeRoom.code)}</strong> with classmates, or add instant companions so you can start right away.
        </p>
        ${
          isHost
            ? `<div class="row-center" style="flex-wrap:wrap">
                <button type="button" id="btn-fill-bots" class="btn btn-secondary btn-sm">Add Squad Companions</button>
                <button type="button" id="btn-start-game" class="btn btn-primary">${iconSvg('play', 14, true)} Start Game</button>
              </div>`
            : '<p class="meta-line">Waiting for host to start the match...</p>'
        }
      </div>`;
  } else if (activeRoom.status === 'ROUND_SUMMARY') {
    const sorted = [...activeRoom.players].sort((a, b) => b.score - a.score);
    const winner = sorted[0];
    const isSaved = Boolean(winner && savedMatchKeys.has(getMatchSaveKey(activeRoom, winner)));
    boardHtml = `
      <div class="stack-md">
        <h3 class="display-font" style="margin:0;font-size:20px;display:flex;align-items:center;gap:8px">
          ${iconSvg('trophy', 20)} Match Complete — ${escapeHtml(winner?.name || 'Winner')} Wins!
        </h3>
        <div>
          ${sorted
            .map(
              (p, idx) => `
              <div class="peer-row">
                <span style="font-weight:600">#${idx + 1} ${escapeHtml(p.name)}</span>
                <span class="mono" style="font-weight:700">${Number(p.score)} pts</span>
              </div>`
            )
            .join('')}
        </div>
        <div class="row-center">
          ${isHost ? '<button type="button" id="btn-play-again" class="btn btn-primary">Play Again</button>' : ''}
          ${
            isHost && winner
              ? `<button type="button" id="btn-save-match" class="btn btn-violet" ${isSaved ? 'disabled' : ''}>${
                  isSaved ? 'Saved to MySQL' : 'Save Result to MySQL'
                }</button>`
              : ''
          }
        </div>
      </div>`;
  } else {
    boardHtml = renderGamePlayBoard(activeRoom, myUid);
  }

  const chatHtml = (activeRoom.chat || [])
    .slice(-20)
    .map(
      (c) => `
      <div style="font-size:13px">
        <strong>${escapeHtml(c.senderName)}:</strong> ${escapeHtml(c.text)}
      </div>`
    )
    .join('');

  container.innerHTML = `
    <div class="stack-lg">
      <div class="card row-between" style="flex-wrap:wrap">
        <div>
          <h2 class="display-font" style="margin:0;font-size:20px">${escapeHtml(activeRoom.title)}</h2>
          <div class="meta-line">Room <span class="mono">${escapeHtml(activeRoom.code)}</span> · ${escapeHtml(activeRoom.gameType)} · ${escapeHtml(activeRoom.status)}</div>
        </div>
        <button type="button" id="btn-leave-room" class="btn btn-danger btn-sm">Leave Room</button>
      </div>

      ${gameError ? `<div class="alert-error">${escapeHtml(gameError)}</div>` : ''}

      <div style="display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px;align-items:start">
        <section class="card stack-md" id="game-board-host">${boardHtml}</section>

        <aside class="stack-md">
          <div class="card stack-md">
            <h3 style="margin:0;font-size:15px">Players (${activeRoom.players.length}/${activeRoom.maxPlayers})</h3>
            <div>${playersHtml}</div>
            ${
              isHost && activeRoom.status === 'LOBBY' && activeRoom.players.length < activeRoom.maxPlayers
                ? `<div class="row-center" style="flex-wrap:wrap">
                    ${SQUAD_COMPANIONS.map(
                      (b) =>
                        `<button type="button" class="btn btn-secondary btn-sm" data-add-bot="${escapeHtml(b.uid)}">+ ${escapeHtml(b.name.split(' ')[0])}</button>`
                    ).join('')}
                  </div>`
                : ''
            }
          </div>

          <div class="card stack-md">
            <h3 style="margin:0;font-size:15px">Room Chat</h3>
            <div style="max-height:200px;overflow-y:auto;display:flex;flex-direction:column;gap:6px">${chatHtml || '<p class="meta-line">No messages yet.</p>'}</div>
            <form id="room-chat-form" class="row-center">
              <input class="input input-compact" id="room-chat-input" placeholder="Say something..." maxlength="200" />
              <button type="submit" class="btn btn-violet btn-sm">Send</button>
            </form>
          </div>
        </aside>
      </div>
    </div>
  `;

  container.querySelector('#btn-leave-room')?.addEventListener('click', () => {
    sendWs({ type: 'game:leave_room' });
  });
  container.querySelector('#btn-fill-bots')?.addEventListener('click', () => {
    sendWs({ type: 'game:fill_bots', code: activeRoom.code });
  });
  container.querySelector('#btn-start-game')?.addEventListener('click', () => {
    sendWs({ type: 'game:start', code: activeRoom.code });
  });
  container.querySelector('#btn-play-again')?.addEventListener('click', () => {
    sendWs({ type: 'game:start', code: activeRoom.code });
  });
  container.querySelector('#btn-save-match')?.addEventListener('click', async (e) => {
    const saveBtn = e.currentTarget;
    if (!(saveBtn instanceof HTMLButtonElement) || saveBtn.disabled) return;
    const sorted = [...activeRoom.players].sort((a, b) => b.score - a.score);
    const winner = sorted[0];
    if (!winner) return;
    const matchKey = getMatchSaveKey(activeRoom, winner);
    if (savedMatchKeys.has(matchKey)) return;

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
    try {
      await api.recordMatch({
        roomCode: activeRoom.code,
        gameType: activeRoom.gameType,
        winnerName: winner.name,
        playerCount: activeRoom.players.length,
        topScore: winner.score,
      });
      savedMatchKeys.add(matchKey);
      state.gameError = '';
      const updatedMatches = await api.listMatches().catch(() => state.matches);
      state.matches = updatedMatches;
      if (saveBtn.isConnected) {
        saveBtn.textContent = 'Saved to MySQL';
        saveBtn.disabled = true;
      }
    } catch (err) {
      state.gameError = err instanceof Error ? err.message : 'Unable to save match result.';
      if (saveBtn.isConnected) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Result to MySQL';
      }
      const existingAlert = container.querySelector('.alert-error');
      if (existingAlert) {
        existingAlert.textContent = state.gameError;
      } else {
        const headerCard = container.querySelector('#btn-leave-room')?.closest('.card');
        if (headerCard) {
          const alertEl = document.createElement('div');
          alertEl.className = 'alert-error';
          alertEl.textContent = state.gameError;
          headerCard.insertAdjacentElement('afterend', alertEl);
        }
      }
    }
  });

  container.querySelectorAll('[data-add-bot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendWs({ type: 'game:add_bot', code: activeRoom.code, botUid: btn.getAttribute('data-add-bot') });
    });
  });
  container.querySelectorAll('[data-remove-bot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendWs({ type: 'game:remove_bot', code: activeRoom.code, botUid: btn.getAttribute('data-remove-bot') });
    });
  });

  container.querySelector('#room-chat-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = container.querySelector('#room-chat-input');
    const text = input?.value.trim();
    if (text) {
      sendWs({ type: 'game:chat', code: activeRoom.code, text });
      input.value = '';
    }
  });

  wirePlayBoardHandlers(container, activeRoom, myUid, sendWs);
}

function renderGamePlayBoard(room, myUid) {
  if (room.gameType === 'word-hunt' && room.grid) {
    const foundCoords = new Set();
    for (const w of room.words || []) {
      if (w.foundByUid) {
        for (let i = 0; i < w.word.length; i++) {
          foundCoords.add(`${w.row + w.dr * i},${w.col + w.dc * i}`);
        }
      }
    }
    return `
      <div class="stack-md">
        <div class="row-between">
          <strong>Theme: ${escapeHtml(room.themeName || 'Campus Life')}</strong>
          <span class="meta-line">Click first letter, then click last letter</span>
        </div>
        <div class="word-grid" id="word-hunt-grid">
          ${room.grid
            .map((row, r) =>
              row
                .map((ch, c) => {
                  const isFound = foundCoords.has(`${r},${c}`);
                  return `<button type="button" class="word-cell ${isFound ? 'found' : ''}" data-r="${r}" data-c="${c}">${escapeHtml(ch)}</button>`;
                })
                .join('')
            )
            .join('')}
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;font-size:12px">
          ${(room.words || [])
            .map((w) =>
              `<span class="mono" style="${w.foundByUid ? 'text-decoration:line-through;color:var(--text-muted)' : 'font-weight:700'}">${escapeHtml(w.word)}</span>`
            )
            .join('')}
        </div>
      </div>`;
  }

  if (room.gameType === 'sliding-puzzle' && room.puzzleBoards) {
    const myBoard = room.puzzleBoards[myUid] || [1, 2, 3, 4, 5, 6, 7, 8, 0];
    const moves = room.puzzleMoves?.[myUid] || 0;
    return `
      <div class="stack-md">
        <div class="row-between">
          <strong>Sliding Puzzle 3x3</strong>
          <span class="mono meta-line">Moves: ${moves}</span>
        </div>
        <div class="puzzle-grid">
          ${myBoard
            .map((val, idx) =>
              `<button type="button" class="puzzle-tile ${val === 0 ? 'blank' : ''}" data-tile-idx="${idx}">${val === 0 ? '' : val}</button>`
            )
            .join('')}
        </div>
      </div>`;
  }

  if (room.gameType === 'memory-match' && room.memoryCards) {
    const turnPlayer = room.players.find((p) => p.uid === room.currentTurnUid);
    return `
      <div class="stack-md">
        <div class="row-between">
          <strong>Memory Flip Duel</strong>
          <span class="meta-line">Turn: ${escapeHtml(turnPlayer?.name || 'Player')}</span>
        </div>
        <div class="memory-grid">
          ${room.memoryCards
            .map((c, idx) => {
              const revealed = c.flipped || c.matchedByUid;
              return `<button type="button" class="memory-card ${revealed ? 'open' : ''}" data-card-idx="${idx}">${revealed ? escapeHtml(c.symbol) : '?'}</button>`;
            })
            .join('')}
        </div>
      </div>`;
  }

  if (room.gameType === 'ludo' && room.ludoTokens) {
    const turnPlayer = room.players.find((p) => p.uid === room.currentTurnUid);
    const isMyTurn = room.currentTurnUid === myUid;
    const myTokens = room.ludoTokens[myUid] || [-1, -1, -1, -1];
    const dice = room.ludoDice;

    const lanesHtml = room.players
      .map((p, idx) => {
        const color = LUDO_COLORS[idx % LUDO_COLORS.length];
        const tokens = room.ludoTokens[p.uid] || [-1, -1, -1, -1];
        const avgPct = Math.round(
          (tokens.reduce((acc, pos) => acc + (pos < 0 ? 0 : Math.min(43, pos)), 0) / (4 * 43)) * 100
        );
        return `
          <div class="ludo-lane-card">
            <div class="row-between">
              <strong style="font-size:13px;color:${color}" class="truncate">${escapeHtml(p.name)}</strong>
              <span class="mono meta-line">${avgPct}%</span>
            </div>
            <div class="ludo-progress-track">
              <div class="ludo-progress-fill" style="width:${avgPct}%;background:${color}"></div>
            </div>
            <div style="display:flex;gap:6px;margin-top:8px">
              ${tokens
                .map(
                  (pos, ti) =>
                    `<span class="mono" style="font-size:11px;font-weight:700;color:${pos === 43 ? '#16a34a' : color}">T${ti + 1}:${pos === -1 ? 'B' : pos === 43 ? 'H' : pos}</span>`
                )
                .join('')}
            </div>
          </div>`;
      })
      .join('');

    return `
      <div class="stack-md">
        <div class="row-between">
          <strong>Ludo Squad</strong>
          <span class="meta-line">${escapeHtml(room.ludoLastEvent || '')}</span>
        </div>
        <div class="ludo-board-grid">${lanesHtml}</div>
        <div class="row-center" style="flex-wrap:wrap">
          <span>Current Turn: <strong>${escapeHtml(turnPlayer?.name || '')}</strong></span>
          ${dice ? `<span class="mono" style="font-weight:700;padding:4px 10px;border-radius:8px;background:var(--bg-muted)">Dice: ${dice}</span>` : ''}
          ${
            isMyTurn && room.ludoPhase === 'ROLL'
              ? `<button type="button" id="btn-ludo-roll" class="btn btn-primary btn-sm">${iconSvg('dice', 15)} Roll Dice</button>`
              : ''
          }
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px">
          ${myTokens
            .map((pos, idx) => {
              const canMove =
                isMyTurn &&
                room.ludoPhase === 'MOVE' &&
                dice &&
                ((pos === -1 && dice === 6) || (pos >= 0 && pos < 43 && pos + dice <= 43));
              return `
                <button type="button" class="btn ${canMove ? 'btn-primary' : 'btn-secondary'}" data-ludo-token="${idx}" ${canMove ? '' : 'disabled'}>
                  Token ${idx + 1}: ${pos === -1 ? 'Base' : pos === 43 ? 'Home' : `Step ${pos}`}
                </button>`;
            })
            .join('')}
        </div>
      </div>`;
  }

  if (room.gameType === 'word-chain' && room.chainWords) {
    const turnPlayer = room.players.find((p) => p.uid === room.currentTurnUid);
    const isMyTurn = room.currentTurnUid === myUid;
    const lastWord = room.chainWords[room.chainWords.length - 1]?.word || 'CAMPUS';
    const needed = lastWord[lastWord.length - 1];
    return `
      <div class="stack-md">
        <div class="row-between">
          <strong>Word Chain</strong>
          <span class="meta-line">Turn: ${escapeHtml(turnPlayer?.name || '')}</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px">
          ${room.chainWords
            .map((w) => `<span class="mono" style="padding:4px 8px;background:var(--bg-muted);border-radius:6px;font-size:12px">${escapeHtml(w.word)}</span>`)
            .join('')}
        </div>
        <form id="word-chain-form" class="row-center">
          <input class="input mono" id="word-chain-input" placeholder="Word starting with ${escapeHtml(needed)}" ${isMyTurn ? '' : 'disabled'} />
          <button type="submit" class="btn btn-primary btn-sm" ${isMyTurn ? '' : 'disabled'}>Submit</button>
        </form>
      </div>`;
  }

  if (room.gameType === 'emoji-trivia' && room.triviaQuestions) {
    const q = room.triviaQuestions[room.triviaIndex || 0];
    if (!q) return '<p>Loading question...</p>';
    const roundKey = String(room.triviaIndex || 0);
    const answered = (room.triviaAnsweredByRound?.[roundKey] || []).includes(myUid);
    return `
      <div class="stack-md">
        <div class="row-between">
          <strong>Emoji Trivia · Round ${(room.triviaIndex || 0) + 1}/${room.triviaQuestions.length}</strong>
          <span class="meta-line">${escapeHtml(q.category)}</span>
        </div>
        <div style="font-size:42px;letter-spacing:6px">${escapeHtml(q.emojis)}</div>
        <p style="margin:0;font-weight:600">${escapeHtml(q.prompt)}</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          ${q.options
            .map(
              (opt, idx) =>
                `<button type="button" class="btn btn-secondary" data-trivia-opt="${idx}" ${answered ? 'disabled' : ''}>${escapeHtml(opt)}</button>`
            )
            .join('')}
        </div>
      </div>`;
  }

  if (room.gameType === 'sketch-guess') {
    const isArtist = room.sketchArtistUid === myUid;
    return `
      <div class="stack-md">
        <div class="row-between">
          <strong>Sketch &amp; Guess · Round ${room.sketchRound || 1}/${room.sketchTotalRounds || 3}</strong>
          <span class="mono" style="font-weight:700;color:var(--accent-violet)">${escapeHtml(isArtist && room.sketchSecretWord ? room.sketchSecretWord : room.sketchWordMask || '_ _ _')}</span>
        </div>
        <canvas id="sketch-canvas" width="520" height="300" style="width:100%;border:1px solid var(--border-hairline);border-radius:12px;background:#ffffff;touch-action:none"></canvas>
        ${
          isArtist
            ? `<div class="row-between" style="flex-wrap:wrap">
                <div class="row-center" style="flex-wrap:wrap">
                  ${SKETCH_COLORS.map(
                    (c) =>
                      `<button type="button" class="sketch-swatch ${activeBrushColor === c ? 'active' : ''}" data-brush-color="${c}" style="background:${c}" aria-label="Color ${c}"></button>`
                  ).join('')}
                  ${[3, 5, 9]
                    .map(
                      (sz) =>
                        `<button type="button" class="btn ${activeBrushSize === sz ? 'btn-violet' : 'btn-secondary'} btn-sm" data-brush-size="${sz}">${sz === 3 ? 'Thin' : sz === 5 ? 'Med' : 'Bold'}</button>`
                    )
                    .join('')}
                </div>
                <div class="row-center">
                  <button type="button" id="btn-sketch-clear" class="btn btn-secondary btn-sm">Clear</button>
                  <button type="button" id="btn-sketch-skip" class="btn btn-ghost btn-sm">Skip</button>
                </div>
              </div>`
            : `<form id="sketch-guess-form" class="row-center">
                <input class="input" id="sketch-guess-input" placeholder="Type your guess..." />
                <button type="submit" class="btn btn-primary btn-sm">Guess</button>
              </form>`
        }
      </div>`;
  }

  return '<p class="meta-line">Game active.</p>';
}

let wordHuntAnchor = null;

function wirePlayBoardHandlers(container, room, myUid, sendWs) {
  wordHuntAnchor = null;
  if (room.gameType === 'word-hunt') {
    container.querySelectorAll('#word-hunt-grid .word-cell').forEach((cell) => {
      cell.addEventListener('click', () => {
        const r = Number(cell.getAttribute('data-r'));
        const c = Number(cell.getAttribute('data-c'));
        if (!wordHuntAnchor) {
          wordHuntAnchor = { r, c };
          cell.classList.add('selected');
          return;
        }
        const start = wordHuntAnchor;
        wordHuntAnchor = null;
        container.querySelectorAll('.word-cell.selected').forEach((el) => el.classList.remove('selected'));
        const dr = Math.sign(r - start.r);
        const dc = Math.sign(c - start.c);
        const lenR = Math.abs(r - start.r);
        const lenC = Math.abs(c - start.c);
        if ((dr === 0 && dc === 0) || (lenR !== 0 && lenC !== 0 && lenR !== lenC)) {
          return;
        }
        const steps = Math.max(lenR, lenC) + 1;
        let letters = '';
        for (let i = 0; i < steps; i++) {
          letters += room.grid[start.r + dr * i][start.c + dc * i];
        }
        sendWs({
          type: 'game:claim_word',
          code: room.code,
          word: letters,
          startRow: start.r,
          startCol: start.c,
          endRow: r,
          endCol: c,
        });
      });
    });
  }

  container.querySelectorAll('[data-tile-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendWs({ type: 'game:puzzle_move', code: room.code, tileIndex: Number(btn.getAttribute('data-tile-idx')) });
    });
  });

  container.querySelectorAll('[data-card-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendWs({ type: 'game:flip_card', code: room.code, cardIndex: Number(btn.getAttribute('data-card-idx')) });
    });
  });

  container.querySelector('#btn-ludo-roll')?.addEventListener('click', () => {
    sendWs({ type: 'game:ludo_roll', code: room.code });
  });
  container.querySelectorAll('[data-ludo-token]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendWs({ type: 'game:ludo_move', code: room.code, tokenIndex: Number(btn.getAttribute('data-ludo-token')) });
    });
  });

  container.querySelector('#word-chain-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = container.querySelector('#word-chain-input')?.value.trim();
    if (val) sendWs({ type: 'game:submit_chain_word', code: room.code, word: val });
  });

  container.querySelectorAll('[data-trivia-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendWs({ type: 'game:answer_trivia', code: room.code, optionIndex: Number(btn.getAttribute('data-trivia-opt')) });
    });
  });

  container.querySelectorAll('[data-brush-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeBrushColor = btn.getAttribute('data-brush-color') || '#171221';
      container.querySelectorAll('[data-brush-color]').forEach((el) => {
        el.classList.toggle('active', el.getAttribute('data-brush-color') === activeBrushColor);
      });
    });
  });

  container.querySelectorAll('[data-brush-size]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeBrushSize = Number(btn.getAttribute('data-brush-size')) || 5;
      container.querySelectorAll('[data-brush-size]').forEach((el) => {
        const active = Number(el.getAttribute('data-brush-size')) === activeBrushSize;
        el.className = `btn ${active ? 'btn-violet' : 'btn-secondary'} btn-sm`;
      });
    });
  });

  const canvas = container.querySelector('#sketch-canvas');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    const drawStroke = (s) => {
      ctx.strokeStyle = s.color || '#171221';
      ctx.lineWidth = s.size || 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(s.x0 * canvas.width, s.y0 * canvas.height);
      ctx.lineTo(s.x1 * canvas.width, s.y1 * canvas.height);
      ctx.stroke();
    };
    (room.sketchStrokes || []).forEach(drawStroke);

    if (room.sketchArtistUid === myUid) {
      let drawing = false;
      let lastPt = null;
      const toNorm = (ev) => {
        const rect = canvas.getBoundingClientRect();
        const w = rect.width || 1;
        const h = rect.height || 1;
        return {
          x: Math.max(0, Math.min(1, (ev.clientX - rect.left) / w)),
          y: Math.max(0, Math.min(1, (ev.clientY - rect.top) / h)),
        };
      };
      const stopDrawing = () => {
        drawing = false;
        lastPt = null;
      };
      canvas.addEventListener('pointerdown', (ev) => {
        drawing = true;
        lastPt = toNorm(ev);
        if (typeof canvas.setPointerCapture === 'function') {
          try {
            canvas.setPointerCapture(ev.pointerId);
          } catch {
            // Ignore synthetic pointer capture errors
          }
        }
      });
      canvas.addEventListener('pointermove', (ev) => {
        if (!drawing || !lastPt) return;
        const pt = toNorm(ev);
        const stroke = {
          x0: lastPt.x,
          y0: lastPt.y,
          x1: pt.x,
          y1: pt.y,
          color: activeBrushColor,
          size: activeBrushSize,
        };
        drawStroke(stroke);
        sendWs({ type: 'game:draw_stroke', code: room.code, stroke });
        lastPt = pt;
      });
      canvas.addEventListener('pointerup', stopDrawing);
      canvas.addEventListener('pointercancel', stopDrawing);
    }
    container.querySelector('#btn-sketch-clear')?.addEventListener('click', () => {
      sendWs({ type: 'game:clear_canvas', code: room.code });
    });
    container.querySelector('#btn-sketch-skip')?.addEventListener('click', () => {
      sendWs({ type: 'game:sketch_skip', code: room.code });
    });
    container.querySelector('#sketch-guess-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = container.querySelector('#sketch-guess-input')?.value.trim();
      if (val) sendWs({ type: 'game:guess_sketch', code: room.code, guess: val });
    });
  }
}
