// Правила шахмат на четверых. Работает и в браузере, и в Node (для тестов).
// Доска 14×14, углы 3×3 вырезаны. Координаты: x — столбец 0..13 слева направо,
// y — ряд 0..13 снизу вверх (с точки зрения красных).
(function (root) {
  'use strict';

  const N = 14;
  const COLORS = ['red', 'blue', 'yellow', 'green']; // порядок ходов
  const NAMES = { red: 'Красные', blue: 'Синие', yellow: 'Жёлтые', green: 'Зелёные' };
  // направление «вперёд» для пешек каждого цвета
  const FWD = { red: [0, 1], blue: [1, 0], yellow: [0, -1], green: [-1, 0] };
  const TEAM = { red: 0, yellow: 0, blue: 1, green: 1 };

  function onBoard(x, y) {
    if (x < 0 || y < 0 || x >= N || y >= N) return false;
    const cx = x < 3 || x > 10, cy = y < 3 || y > 10;
    return !(cx && cy);
  }

  // Поворот на 90° против часовой стрелки k раз: красные → синие → жёлтые → зелёные.
  // Красные стоят внизу, синие слева, жёлтые сверху, зелёные справа.
  function rot(x, y, k) {
    for (let i = 0; i < k; i++) { const nx = N - 1 - y; y = x; x = nx; }
    return [x, y];
  }
  // поворот по часовой стрелке (красные внизу → синие слева)
  function rotCW(x, y, k) {
    for (let i = 0; i < k; i++) { const nx = y; y = N - 1 - x; x = nx; }
    return [x, y];
  }

  const BACK = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];

  function newGame(opts) {
    opts = opts || {};
    const board = new Array(N * N).fill(null);
    COLORS.forEach((c, k) => {
      for (let i = 0; i < 8; i++) {
        const [bx, by] = rotCW(3 + i, 0, k);
        const [px, py] = rotCW(3 + i, 1, k);
        board[by * N + bx] = { c, t: BACK[i], m: false };
        board[py * N + px] = { c, t: 'P', m: false };
      }
    });
    return {
      board,
      turn: 0, // индекс в COLORS
      mode: opts.mode === 'teams' ? 'teams' : 'ffa',
      alive: { red: true, blue: true, yellow: true, green: true },
      out: {}, // цвет → причина выбывания
      last: null, // последний ход {from, to}
      history: [],
      winner: null, // цвет, команда ('red+yellow') или 'draw'
      ply: 0,
    };
  }

  const at = (s, x, y) => s.board[y * N + x];

  function isEnemy(s, a, b) {
    // b — фигура на клетке, a — цвет ходящего
    if (!b || b.c === a) return false;
    if (b.c === 'dead') return true;
    if (s.mode === 'teams' && TEAM[a] === TEAM[b.c]) return false;
    return true;
  }

  const DIRS = {
    N: [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]],
    B: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
    R: [[1, 0], [-1, 0], [0, 1], [0, -1]],
  };
  DIRS.Q = DIRS.B.concat(DIRS.R);
  DIRS.K = DIRS.Q;

  // Псевдо-ходы фигуры (без проверки шаха своему королю)
  function pieceMoves(s, x, y, out) {
    const p = at(s, x, y);
    if (!p || p.c === 'dead') return;
    const c = p.c;
    const push = (tx, ty, extra) => out.push(Object.assign({ fx: x, fy: y, tx, ty }, extra || {}));
    if (p.t === 'P') {
      const [dx, dy] = FWD[c];
      const x1 = x + dx, y1 = y + dy;
      if (onBoard(x1, y1) && !at(s, x1, y1)) {
        push(x1, y1);
        const x2 = x1 + dx, y2 = y1 + dy;
        if (!p.m && onBoard(x2, y2) && !at(s, x2, y2)) push(x2, y2);
      }
      // взятия по диагонали вперёд
      const sides = dx === 0 ? [[1, 0], [-1, 0]] : [[0, 1], [0, -1]];
      for (const [sx, sy] of sides) {
        const tx = x + dx + sx, ty = y + dy + sy;
        if (onBoard(tx, ty) && isEnemy(s, c, at(s, tx, ty))) push(tx, ty);
      }
      return;
    }
    const slide = p.t === 'B' || p.t === 'R' || p.t === 'Q';
    for (const [dx, dy] of DIRS[p.t]) {
      let tx = x + dx, ty = y + dy;
      while (onBoard(tx, ty)) {
        const q = at(s, tx, ty);
        if (!q) push(tx, ty);
        else { if (isEnemy(s, c, q)) push(tx, ty); break; }
        if (!slide) break;
        tx += dx; ty += dy;
      }
    }
    if (p.t === 'K' && !p.m) castleMoves(s, x, y, p, push);
  }

  // Атакует ли кто-то из противников клетку (x, y) цвета c
  function attacked(s, x, y, c) {
    for (let i = 0; i < N * N; i++) {
      const q = s.board[i];
      if (!q || q.c === 'dead' || q.c === c || !s.alive[q.c]) continue;
      if (s.mode === 'teams' && TEAM[q.c] === TEAM[c]) continue;
      const qx = i % N, qy = (i / N) | 0;
      if (attacksSquare(s, qx, qy, q, x, y)) return true;
    }
    return false;
  }

  function attacksSquare(s, qx, qy, q, x, y) {
    const dx = x - qx, dy = y - qy;
    if (dx === 0 && dy === 0) return false;
    switch (q.t) {
      case 'P': {
        const [fx, fy] = FWD[q.c];
        if (fx === 0) return dy === fy && Math.abs(dx) === 1;
        return dx === fx && Math.abs(dy) === 1;
      }
      case 'N': return (Math.abs(dx) === 1 && Math.abs(dy) === 2) || (Math.abs(dx) === 2 && Math.abs(dy) === 1);
      case 'K': return Math.abs(dx) <= 1 && Math.abs(dy) <= 1;
      default: {
        const straight = dx === 0 || dy === 0, diag = Math.abs(dx) === Math.abs(dy);
        if (q.t === 'R' && !straight) return false;
        if (q.t === 'B' && !diag) return false;
        if (q.t === 'Q' && !straight && !diag) return false;
        const sx = Math.sign(dx), sy = Math.sign(dy);
        let tx = qx + sx, ty = qy + sy;
        while (tx !== x || ty !== y) {
          if (!onBoard(tx, ty) || at(s, tx, ty)) return false;
          tx += sx; ty += sy;
        }
        return true;
      }
    }
  }

  function castleMoves(s, x, y, k, push) {
    if (attacked(s, x, y, k.c)) return;
    // ладьи стоят на той же линии, что и король (своя последняя горизонталь)
    const [fx, fy] = FWD[k.c];
    const lines = fx === 0 ? [[1, 0], [-1, 0]] : [[0, 1], [0, -1]];
    for (const [dx, dy] of lines) {
      let tx = x + dx, ty = y + dy, n = 1;
      while (onBoard(tx, ty) && !at(s, tx, ty)) { tx += dx; ty += dy; n++; }
      if (!onBoard(tx, ty)) continue;
      const r = at(s, tx, ty);
      if (!r || r.c !== k.c || r.t !== 'R' || r.m || n < 3) continue;
      // король идёт на 2 клетки, клетки на пути не под боем
      if (attacked(s, x + dx, y + dy, k.c) || attacked(s, x + 2 * dx, y + 2 * dy, k.c)) continue;
      push(x + 2 * dx, y + 2 * dy, { castle: { rx: tx, ry: ty, nx: x + dx, ny: y + dy } });
    }
  }

  function findKing(s, c) {
    for (let i = 0; i < N * N; i++) {
      const p = s.board[i];
      if (p && p.c === c && p.t === 'K') return [i % N, (i / N) | 0];
    }
    return null;
  }

  function inCheck(s, c) {
    const k = findKing(s, c);
    return k ? attacked(s, k[0], k[1], c) : false;
  }

  // Пешка превращается, дойдя до 8-й горизонтали от своего края (середина доски, как на chess.com)
  function promoRank(c, x, y) {
    // ряд от собственного края: красные стартуют пешками на y=1, «8-я горизонталь» — y=7
    if (c === 'red') return y === 7;
    if (c === 'yellow') return y === 6;
    if (c === 'blue') return x === 7;
    return x === 6; // green
  }

  function applyRaw(s, mv) {
    const from = mv.fy * N + mv.fx, to = mv.ty * N + mv.tx;
    const p = s.board[from];
    const captured = s.board[to];
    s.board[to] = Object.assign({}, p, { m: true });
    s.board[from] = null;
    if (mv.castle) {
      const c = mv.castle;
      const r = s.board[c.ry * N + c.rx];
      s.board[c.ny * N + c.nx] = Object.assign({}, r, { m: true });
      s.board[c.ry * N + c.rx] = null;
    }
    if (p.t === 'P' && promoRank(p.c, mv.tx, mv.ty)) s.board[to].t = mv.promo && 'QRBN'.includes(mv.promo) ? mv.promo : 'Q';
    return captured;
  }

  function clone(s) {
    return Object.assign({}, s, {
      board: s.board.slice(),
      alive: Object.assign({}, s.alive),
      out: Object.assign({}, s.out),
      history: s.history.slice(),
    });
  }

  function legalMovesFrom(s, x, y) {
    const p = at(s, x, y);
    if (!p || p.c === 'dead') return [];
    const out = [];
    pieceMoves(s, x, y, out);
    return out.filter(mv => {
      const t = clone(s);
      applyRaw(t, mv);
      return !inCheck(t, p.c);
    });
  }

  function legalMoves(s, c) {
    const res = [];
    for (let i = 0; i < N * N; i++) {
      const p = s.board[i];
      if (p && p.c === c) res.push.apply(res, legalMovesFrom(s, i % N, (i / N) | 0));
    }
    return res;
  }

  function hasAnyMove(s, c) {
    for (let i = 0; i < N * N; i++) {
      const p = s.board[i];
      if (p && p.c === c && legalMovesFrom(s, i % N, (i / N) | 0).length) return true;
    }
    return false;
  }

  function eliminate(s, c, why) {
    if (!s.alive[c]) return;
    s.alive[c] = false;
    s.out[c] = why;
    // фигуры выбывшего становятся серыми препятствиями, король убирается
    for (let i = 0; i < N * N; i++) {
      const p = s.board[i];
      if (p && p.c === c) s.board[i] = p.t === 'K' ? null : { c: 'dead', t: p.t, m: true };
    }
  }

  function checkWinner(s) {
    const alive = COLORS.filter(c => s.alive[c]);
    if (s.mode === 'teams') {
      // в командах игра кончается, как только выбыл любой игрок
      const lost = COLORS.filter(c => !s.alive[c]);
      if (lost.length) {
        const why = lost.map(c => s.out[c]);
        if (why.every(w => w === 'пат')) s.winner = 'draw';
        else {
          const loserTeam = TEAM[lost.find(c => s.out[c] !== 'пат')];
          s.winner = loserTeam === 0 ? 'blue+green' : 'red+yellow';
        }
      }
      return;
    }
    if (alive.length === 1) s.winner = alive[0];
    else if (alive.length === 0) s.winner = 'draw';
  }

  // Передать ход следующему живому; выбывают те, у кого нет ходов (мат или пат)
  function advance(s) {
    for (let guard = 0; guard < 8 && !s.winner; guard++) {
      s.turn = (s.turn + 1) % 4;
      const c = COLORS[s.turn];
      if (!s.alive[c]) continue;
      if (hasAnyMove(s, c)) return;
      eliminate(s, c, inCheck(s, c) ? 'мат' : 'пат');
      checkWinner(s);
    }
  }

  // Сделать ход. Возвращает новое состояние или бросает ошибку.
  function play(s, c, mv) {
    if (s.winner) throw new Error('Партия окончена');
    if (COLORS[s.turn] !== c) throw new Error('Сейчас не ваш ход');
    const p = at(s, mv.fx, mv.fy);
    if (!p || p.c !== c) throw new Error('Это не ваша фигура');
    const legal = legalMovesFrom(s, mv.fx, mv.fy).find(m => m.tx === mv.tx && m.ty === mv.ty);
    if (!legal) throw new Error('Так ходить нельзя');
    const t = clone(s);
    const captured = applyRaw(t, Object.assign({}, legal, { promo: mv.promo }));
    t.last = { fx: mv.fx, fy: mv.fy, tx: mv.tx, ty: mv.ty, c };
    t.history.push({ c, s: notation(p, legal, captured) });
    t.ply++;
    // взят король (возможно в игре на четверых: шах поставил другой игрок)
    if (captured && captured.t === 'K' && captured.c !== 'dead') {
      eliminate(t, captured.c, 'король взят');
      checkWinner(t);
    }
    if (!t.winner) advance(t);
    return t;
  }

  function resign(s, c) {
    if (s.winner || !s.alive[c]) return s;
    const t = clone(s);
    t.history.push({ c, s: 'сдались' });
    eliminate(t, c, 'сдался');
    checkWinner(t);
    if (!t.winner && COLORS[t.turn] === c) advance(t);
    return t;
  }

  const FILES = 'abcdefghijklmn';
  function sq(x, y) { return FILES[x] + (y + 1); }
  function notation(p, mv, cap) {
    if (mv.castle) return 'рокировка';
    const L = { K: 'Кр', Q: 'Ф', R: 'Л', B: 'С', N: 'К', P: '' }[p.t];
    return L + sq(mv.fx, mv.fy) + (cap ? '×' : '–') + sq(mv.tx, mv.ty);
  }

  const api = { N, COLORS, NAMES, TEAM, onBoard, newGame, legalMovesFrom, legalMoves, play, resign, inCheck, findKing, sq, at };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Chess4 = api;
})(this);
