// Интерфейс и сеть. Хозяин комнаты хранит партию и проверяет ходы,
// остальные подключаются к нему напрямую через WebRTC (PeerJS).
(function () {
  'use strict';
  const E = window.Chess4;
  const { COLORS, NAMES, N } = E;
  const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
  const CVAR = { red: 'var(--red)', blue: 'var(--blue)', yellow: 'var(--yellow)', green: 'var(--green)', dead: 'var(--dead)' };
  const PEER_PREFIX = 'chess4-ru-room-';
  const app = document.getElementById('app');

  // ---------- Личность игрока (без регистрации) ----------
  // ?p=2 — отдельная личность во вкладке (чтобы проверить игру с самим собой)
  const NS = (new URLSearchParams(location.search).get('p') || '').replace(/[^a-z0-9]/gi, '').slice(0, 8);
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(NS + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(NS + k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { localStorage.removeItem(NS + k); } catch (e) {} },
  };
  const rnd = (n, abc) => Array.from({ length: n }, () => abc[(Math.random() * abc.length) | 0]).join('');
  let myId = ls.get('c4id', null);
  if (!myId) { myId = rnd(12, 'abcdefghijklmnopqrstuvwxyz0123456789'); ls.set('c4id', myId); }
  let myName = ls.get('c4name', '');

  // ---------- Состояние ----------
  const S = {
    screen: 'home', // home | net | local
    code: null,
    isHost: false,
    room: null,
    peer: null,
    conn: null,
    conns: new Map(), // у хозяина: id → соединение
    net: 'idle', // idle | connecting | ok | lost
    netMsg: '',
    sel: null, // [x, y]
    targets: [],
    lastTurnSeen: null,
    flip: ls.get('c4flip', true),
  };

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function toast(text) {
    const t = document.getElementById('toast');
    t.textContent = text; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------- Комната (логика хозяина; в игре на одном устройстве — та же) ----------
  function newRoom(code) {
    return { code, mode: 'ffa', players: {}, seats: { red: null, blue: null, yellow: null, green: null }, game: null, chat: [], host: myId, round: 0 };
  }
  const seatOf = (room, id) => COLORS.find(c => room.seats[c] === id) || null;

  function hostHandle(room, from, msg) {
    const p = room.players[from];
    if (!p && msg.t !== 'hello') return 'Сначала представьтесь';
    switch (msg.t) {
      case 'hello': {
        const name = String(msg.name || '').trim().slice(0, 24) || 'Игрок';
        room.players[from] = Object.assign(room.players[from] || {}, { name, online: true });
        if (!room.game && !seatOf(room, from)) {
          const free = COLORS.find(c => !room.seats[c]);
          if (free) room.seats[free] = from;
        }
        return;
      }
      case 'sit': {
        if (room.game && !room.game.winner) return 'Партия уже идёт';
        const c = msg.color;
        if (c && !COLORS.includes(c)) return;
        if (c && room.seats[c] && room.seats[c] !== from) return 'Место занято';
        COLORS.forEach(k => { if (room.seats[k] === from) room.seats[k] = null; });
        if (c) room.seats[c] = from;
        return;
      }
      case 'mode':
        if (from !== room.host || room.game) return;
        room.mode = msg.mode === 'teams' ? 'teams' : 'ffa';
        return;
      case 'kick':
        if (from !== room.host || room.game) return;
        COLORS.forEach(k => { if (room.seats[k] === msg.id) room.seats[k] = null; });
        return;
      case 'start': {
        if (from !== room.host) return 'Начать может только хозяин комнаты';
        const seated = COLORS.filter(c => room.seats[c]);
        if (seated.length < 2) return 'Нужно хотя бы два игрока';
        if (room.mode === 'teams' && seated.length < 4) return 'Для игры 2 на 2 нужны все четыре места';
        let g = E.newGame({ mode: room.mode });
        // пустые места выбывают сразу, их фигуры остаются серыми препятствиями
        COLORS.forEach(c => { if (!room.seats[c]) g = E.resign(g, c); });
        g.history = [];
        g.out = Object.fromEntries(Object.entries(g.out).map(([c]) => [c, 'нет игрока']));
        room.game = g;
        room.round++;
        return;
      }
      case 'move': {
        const g = room.game;
        if (!g) return 'Партия не начата';
        const c = S.screen === 'local' ? COLORS[g.turn] : seatOf(room, from);
        if (!c) return 'Вы зритель';
        try { room.game = E.play(g, c, msg.mv); } catch (e) { return e.message; }
        return;
      }
      case 'resign': {
        const g = room.game;
        if (!g || g.winner) return;
        const c = msg.color && (from === room.host || S.screen === 'local') ? msg.color : seatOf(room, from);
        if (!c) return;
        room.game = E.resign(g, c);
        return;
      }
      case 'lobby':
        if (from !== room.host) return;
        room.game = null;
        return;
      case 'chat': {
        const text = String(msg.text || '').trim().slice(0, 300);
        if (!text) return;
        room.chat.push({ id: from, name: p.name, c: seatOf(room, from), text });
        if (room.chat.length > 60) room.chat.shift();
        return;
      }
    }
  }

  // ---------- Сеть ----------
  // Свой сервер соединений: если рядом с сайтом по адресу peerjs/ отвечает PeerJS Server
  // (так настроено в nginx из README), используем его. Иначе — общий бесплатный 0.peerjs.com.
  let SIGNAL = null;
  const signalReady = (async () => {
    try {
      const u = new URL('peerjs/', location.href);
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 2500);
      const r = await fetch(u, { signal: ctl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (!r.ok) return;
      const j = await r.json();
      if (j && j.name === 'PeerJS Server') {
        const secure = u.protocol === 'https:';
        SIGNAL = { host: u.hostname, port: Number(u.port) || (secure ? 443 : 80), path: u.pathname, secure };
      }
    } catch (e) { /* своего сервера нет — работаем через общий */ }
  })();
  function peerOpts() { return Object.assign({ debug: 1 }, SIGNAL || {}); }
  function signalLabel() { return SIGNAL ? 'свой сервер соединений' : 'общий сервер соединений PeerJS'; }

  function startHost(code, saved) {
    S.screen = 'net'; S.code = code; S.isHost = true;
    S.room = saved || newRoom(code);
    S.room.host = myId;
    // после перезагрузки остальные считаются не в сети, пока не переподключатся
    Object.keys(S.room.players).forEach(id => { if (id !== myId && !id.startsWith('local-')) S.room.players[id].online = false; });
    hostHandle(S.room, myId, { t: 'hello', name: myName });
    saveHost();
    location.hash = 'r=' + code;
    openHostPeer();
    render();
  }

  function openHostPeer() {
    if (!openHostPeer.ready) { signalReady.then(() => { openHostPeer.ready = true; openHostPeer(); }); return; }
    if (S.peer) { try { S.peer.destroy(); } catch (e) {} }
    S.net = 'connecting'; S.netMsg = 'Открываю комнату…';
    if (typeof Peer === 'undefined') { S.net = 'lost'; S.netMsg = 'Не загрузилась библиотека связи (PeerJS). Проверьте интернет и обновите страницу.'; render(); return; }
    const peer = new Peer(PEER_PREFIX + S.code, peerOpts());
    S.peer = peer;
    peer.on('open', () => { S.net = 'ok'; S.netMsg = ''; render(); });
    peer.on('connection', conn => {
      let cid = null;
      conn.on('data', msg => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.t === 'hello') {
          cid = String(msg.id || '').slice(0, 40);
          if (!cid) return;
          const old = S.conns.get(cid);
          if (old && old !== conn) { try { old.close(); } catch (e) {} }
          S.conns.set(cid, conn);
        }
        if (!cid) return;
        const err = hostHandle(S.room, cid, msg);
        if (err) conn.send({ t: 'err', text: err });
        hostChanged();
      });
      conn.on('close', () => {
        if (cid && S.conns.get(cid) === conn) {
          S.conns.delete(cid);
          if (S.room.players[cid]) S.room.players[cid].online = false;
          hostChanged();
        }
      });
    });
    peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => { try { peer.reconnect(); } catch (e) {} }, 1500); });
    peer.on('error', e => {
      if (e.type === 'unavailable-id') {
        // старая вкладка хозяина ещё держит имя комнаты — ждём, пока сервер его освободит
        S.net = 'connecting'; S.netMsg = 'Комната ещё занята прошлым подключением, повторяю…';
        render();
        setTimeout(openHostPeer, 4000);
      } else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error' || e.type === 'socket-closed') {
        S.net = 'lost'; S.netMsg = 'Нет связи с сервером соединений, повторяю…';
        render();
        setTimeout(openHostPeer, 5000);
      } else console.warn('peer error', e.type, e);
    });
  }

  function hostChanged() {
    saveHost();
    const payload = { t: 'room', room: S.room };
    S.conns.forEach(c => { if (c.open) try { c.send(payload); } catch (e) {} });
    onRoomUpdate();
    render();
  }
  function saveHost() { if (S.isHost && S.code) ls.set('c4host:' + S.code, { room: S.room, at: Date.now() }); }

  function joinRoom(code) {
    S.screen = 'net'; S.code = code; S.isHost = false; S.room = null;
    if (typeof Peer === 'undefined') { S.net = 'lost'; S.netMsg = 'Не загрузилась библиотека связи (PeerJS). Проверьте интернет и обновите страницу.'; render(); return; }
    S.net = 'connecting'; S.netMsg = 'Подключаюсь к комнате…';
    render();
    signalReady.then(() => { if (S.code === code && !S.isHost) openGuestPeer(); });
  }

  function openGuestPeer() {
    const peer = new Peer(peerOpts());
    S.peer = peer;
    peer.on('open', connectToHost);
    peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => { try { peer.reconnect(); } catch (e) {} }, 1500); });
    peer.on('error', e => {
      if (e.type === 'peer-unavailable') {
        S.net = 'lost'; S.netMsg = 'Хозяин комнаты не в сети. Жду, когда он вернётся…';
        render();
        setTimeout(connectToHost, 4000);
      } else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error') {
        S.net = 'lost'; S.netMsg = 'Нет связи с сервером соединений, повторяю…';
        render();
      } else console.warn('peer error', e.type, e);
    });
  }

  function connectToHost() {
    if (!S.peer || S.peer.destroyed || S.isHost) return;
    if (S.peer.disconnected) { try { S.peer.reconnect(); } catch (e) {} return; }
    if (S.conn && S.conn.open) return;
    const conn = S.peer.connect(PEER_PREFIX + S.code, { reliable: true });
    S.conn = conn;
    let opened = false;
    const timer = setTimeout(() => { if (!opened) { try { conn.close(); } catch (e) {} retry(); } }, 12000);
    function retry() { if (S.conn === conn) { S.conn = null; setTimeout(connectToHost, 2500); } }
    conn.on('open', () => {
      opened = true; clearTimeout(timer);
      S.net = 'ok'; S.netMsg = '';
      conn.send({ t: 'hello', id: myId, name: myName });
      render();
    });
    conn.on('data', msg => {
      if (!msg) return;
      if (msg.t === 'room') { S.room = msg.room; onRoomUpdate(); render(); }
      else if (msg.t === 'err') toast(msg.text);
    });
    conn.on('close', () => {
      clearTimeout(timer);
      if (S.conn !== conn) return;
      S.net = 'lost'; S.netMsg = 'Связь с хозяином потеряна, переподключаюсь…';
      render(); retry();
    });
    conn.on('error', () => {});
  }

  function send(msg) {
    if (S.screen === 'local' || S.isHost) {
      const err = hostHandle(S.room, myId, msg);
      if (err) toast(err);
      if (S.isHost) hostChanged(); else render();
      return;
    }
    if (S.conn && S.conn.open) S.conn.send(msg);
    else toast('Нет связи с комнатой');
  }

  // ---------- Сигнал «ваш ход» ----------
  let actx = null;
  function beep() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = 660; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, actx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.15, actx.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + 0.35);
      o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.4);
    } catch (e) {}
  }
  function onRoomUpdate() {
    const g = S.room && S.room.game;
    const mine = S.room && seatOf(S.room, myId);
    const key = g ? S.room.round + ':' + g.ply + ':' + g.turn : null;
    const myTurn = g && !g.winner && mine && COLORS[g.turn] === mine;
    if (myTurn && S.lastTurnSeen !== key && S.screen === 'net') beep();
    S.lastTurnSeen = key;
    document.title = myTurn ? '● Ваш ход — Шахматы на четверых' : 'Шахматы на четверых';
    if (S.sel) { // выделение могло устареть
      const p = g && E.at(g, S.sel[0], S.sel[1]);
      if (!p || !myTurn) { S.sel = null; S.targets = []; }
    }
  }

  // ---------- Экраны ----------
  function render() {
    if (S.screen === 'home') return renderHome();
    if (!S.room) return renderWaiting();
    if (S.room.game) return renderGame();
    return renderLobby();
  }

  function renderHome() {
    app.innerHTML = `
      <div class="home">
        <div class="logo" aria-hidden="true">♞</div>
        <h1>Шахматы на четверых</h1>
        <p class="muted">Без регистрации. Создайте комнату, отправьте ссылку друзьям — и играйте вчетвером, каждый со своего устройства.</p>
        <div class="card stack">
          <div>
            <label for="nm">Ваше имя</label>
            <input id="nm" type="text" maxlength="24" placeholder="Например, Аня" value="${esc(myName)}" autocomplete="nickname">
          </div>
          <button class="primary" id="create" style="width:100%">Создать комнату</button>
          <button id="local" style="width:100%">Играть на одном устройстве</button>
        </div>
        <div class="card stack small muted">
          <h2 style="color:var(--text)">Правила</h2>
          <p>Доска 14×14 без углов. Ходят по кругу: красные, синие, жёлтые, зелёные. Фигуры ходят как в обычных шахматах; пешка превращается в ферзя на 8-й горизонтали (середина доски).</p>
          <p><b>Каждый сам за себя</b>: получил мат или пат — выбываешь, твои фигуры становятся серыми препятствиями (их можно брать). Если король остался под ударом из-за чужого хода, его можно съесть. Побеждает последний оставшийся.</p>
          <p style="margin:0"><b>2 на 2</b>: красные с жёлтыми против синих с зелёными, союзников бить нельзя. Мат любому — победа команды соперников.</p>
        </div>
      </div>`;
    const nm = app.querySelector('#nm');
    const saveName = () => { myName = nm.value.trim().slice(0, 24); ls.set('c4name', myName); };
    nm.addEventListener('input', saveName);
    app.querySelector('#create').onclick = () => {
      saveName();
      if (!myName) { nm.focus(); toast('Впишите имя — его увидят друзья'); return; }
      startHost(rnd(6, 'abcdefghjkmnpqrstuvwxyz23456789'));
    };
    app.querySelector('#local').onclick = () => {
      S.screen = 'local';
      S.room = newRoom('local');
      COLORS.forEach(c => { S.room.players['local-' + c] = { name: NAMES[c], online: true }; S.room.seats[c] = 'local-' + c; });
      S.room.players[myId] = { name: myName || 'Я', online: true };
      hostHandle(S.room, myId, { t: 'start' });
      render();
    };
  }

  function renderWaiting() {
    app.innerHTML = `
      <div class="lobby">
        <h1>Комната ${esc(S.code)}</h1>
        <div class="card stack">
          <p class="status-net ${S.net === 'lost' ? 'bad' : ''}" style="margin:0">${esc(S.netMsg || 'Подключаюсь…')}</p>
          <p class="small muted" style="margin:0">Если долго не подключается: хозяин комнаты должен держать её открытой. Иногда мешают строгие сети (рабочий Wi-Fi, VPN) — попробуйте мобильный интернет.</p>
          <button id="home">На главную</button>
        </div>
      </div>`;
    app.querySelector('#home').onclick = goHome;
  }

  function shareLink() { return location.origin + location.pathname + '#r=' + S.code; }

  function renderLobby() {
    const room = S.room;
    const iAmHost = room.host === myId;
    const seated = COLORS.filter(c => room.seats[c]).length;
    const canStart = seated >= 2 && (room.mode !== 'teams' || seated === 4);
    const spectators = Object.entries(room.players).filter(([id]) => !seatOf(room, id));
    app.innerHTML = `
      <div class="lobby">
        <h1>Комната ${esc(room.code)}</h1>
        <p class="muted">${iAmHost ? 'Вы хозяин комнаты — не закрывайте эту вкладку, пока идёт игра.' : 'Ждём, пока хозяин начнёт партию.'}</p>
        <div class="card stack">
          <h2>Позовите друзей</h2>
          <div class="row">
            <input class="grow linkbox" type="text" readonly value="${esc(shareLink())}" id="lnk" aria-label="Ссылка на комнату">
            <button class="primary" id="copy">Скопировать ссылку</button>
          </div>
          <p class="status-net ${S.net === 'lost' ? 'bad' : ''}" style="margin:0">${S.net === 'ok' ? 'Комната открыта · ' + signalLabel() : esc(S.netMsg)}</p>
        </div>
        <div class="card stack">
          <h2>Места</h2>
          <div class="seats">
            ${COLORS.map(c => {
              const id = room.seats[c], pl = id && room.players[id];
              return `<div class="seat" style="--c:${CVAR[c]}">
                <div class="small muted">${NAMES[c]}${room.mode === 'teams' ? (E.TEAM[c] === 0 ? ' · команда 1' : ' · команда 2') : ''}</div>
                <div class="who">${pl ? esc(pl.name) + (id === myId ? ' (вы)' : '') + (pl.online ? '' : ' · не в сети') : '<span class="muted">свободно</span>'}</div>
                ${!id ? `<button data-sit="${c}">Сесть сюда</button>` : id === myId ? `<button data-sit="">Встать</button>` : iAmHost ? `<button class="link" data-kick="${esc(id)}">Освободить место</button>` : ''}
              </div>`;
            }).join('')}
          </div>
          ${spectators.length ? `<p class="small muted" style="margin:0">Зрители: ${spectators.map(([id, p]) => esc(p.name) + (id === myId ? ' (вы)' : '')).join(', ')}</p>` : ''}
        </div>
        <div class="card stack">
          <h2>Режим</h2>
          <div class="seg" role="group" aria-label="Режим игры">
            <button data-mode="ffa" aria-pressed="${room.mode === 'ffa'}" ${iAmHost ? '' : 'disabled'}>Каждый сам за себя</button>
            <button data-mode="teams" aria-pressed="${room.mode === 'teams'}" ${iAmHost ? '' : 'disabled'}>2 на 2</button>
          </div>
          ${iAmHost ? `<button class="primary" id="start" ${canStart ? '' : 'disabled'}>Начать партию</button>
            <p class="small muted" style="margin:0">${canStart ? (seated < 4 ? 'Пустые места выбудут сразу, их фигуры останутся серыми препятствиями.' : 'Все на местах.') : room.mode === 'teams' ? 'Для игры 2 на 2 нужны все четыре игрока.' : 'Нужно хотя бы два игрока.'}</p>` : ''}
        </div>
        ${chatHtml()}
        <button class="link" id="home">Выйти из комнаты</button>
      </div>`;
    app.querySelector('#copy').onclick = () => copyLink();
    app.querySelectorAll('[data-sit]').forEach(b => b.onclick = () => send({ t: 'sit', color: b.dataset.sit || null }));
    app.querySelectorAll('[data-kick]').forEach(b => b.onclick = () => send({ t: 'kick', id: b.dataset.kick }));
    app.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => send({ t: 'mode', mode: b.dataset.mode }));
    const st = app.querySelector('#start'); if (st) st.onclick = () => send({ t: 'start' });
    app.querySelector('#home').onclick = goHome;
    bindChat();
  }

  function copyLink() {
    const text = shareLink();
    const done = () => toast('Ссылка скопирована — отправьте её друзьям');
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const i = app.querySelector('#lnk'); if (i) { i.select(); try { document.execCommand('copy'); done(); } catch (e) { toast('Выделите ссылку и скопируйте вручную'); } }
  }

  function chatHtml() {
    if (S.screen === 'local') return '';
    const msgs = S.room.chat.map(m => `<div style="--c:${m.c ? CVAR[m.c] : 'var(--text)'}"><b>${esc(m.name)}:</b> ${esc(m.text)}</div>`).join('');
    return `<div class="chat">
      <div class="msgs" id="msgs">${msgs || '<span class="muted">Сообщений пока нет</span>'}</div>
      <form id="chatf"><input type="text" id="chati" maxlength="300" placeholder="Сообщение" aria-label="Сообщение в чат" autocomplete="off"><button>Отправить</button></form>
    </div>`;
  }
  let chatDraft = '';
  function bindChat() {
    const f = app.querySelector('#chatf'); if (!f) return;
    const i = app.querySelector('#chati');
    i.value = chatDraft;
    i.oninput = () => { chatDraft = i.value; };
    if (bindChat.focus) { i.focus(); bindChat.focus = false; }
    i.onfocus = () => { bindChat.hasFocus = true; };
    i.onblur = () => { bindChat.hasFocus = false; };
    if (bindChat.hasFocus) i.focus();
    f.onsubmit = e => { e.preventDefault(); if (!i.value.trim()) return; send({ t: 'chat', text: i.value }); chatDraft = ''; i.value = ''; bindChat.focus = true; };
    const m = app.querySelector('#msgs'); if (m) m.scrollTop = m.scrollHeight;
  }

  // ---------- Игра ----------
  function viewRot() {
    if (S.screen === 'local' || !S.flip) return 0;
    const mine = seatOf(S.room, myId);
    return mine ? COLORS.indexOf(mine) : 0;
  }
  // экранная клетка (столбец vx, строка сверху vy) → клетка доски
  function viewToBoard(vx, vy, k) {
    let x = vx, y = N - 1 - vy;
    // поворачиваем по часовой стрелке k раз (обратно к повороту доски против часовой)
    for (let i = 0; i < k; i++) { const nx = y; y = N - 1 - x; x = nx; }
    return [x, y];
  }

  function statusOf(g, c) {
    if (!g.alive[c]) return g.out[c] || 'выбыл';
    if (COLORS[g.turn] === c && !g.winner) return E.inCheck(g, c) ? 'ходит · шах' : 'ходит';
    return E.inCheck(g, c) ? 'шах' : '';
  }

  function winnerText(g) {
    if (g.winner === 'draw') return 'Ничья';
    if (g.winner.includes('+')) {
      const [a, b] = g.winner.split('+');
      return `Победила команда: ${NAMES[a]} и ${NAMES[b]}`;
    }
    const id = S.room.seats[g.winner], pl = id && S.room.players[id];
    return `Победили ${NAMES[g.winner]}${pl && S.screen !== 'local' ? ' — ' + pl.name : ''}`;
  }

  function renderGame() {
    const room = S.room, g = room.game;
    const mine = S.screen === 'local' ? COLORS[g.turn] : seatOf(room, myId);
    const turnC = COLORS[g.turn];
    const myTurn = !g.winner && mine === turnC;
    const iAmHost = room.host === myId;
    const k = viewRot();
    const checks = new Set();
    COLORS.forEach(c => { if (g.alive[c] && E.inCheck(g, c)) { const kp = E.findKing(g, c); if (kp) checks.add(kp[0] + ',' + kp[1]); } });
    const tset = new Set(S.targets.map(m => m.tx + ',' + m.ty));

    let cells = '';
    for (let vy = 0; vy < N; vy++) for (let vx = 0; vx < N; vx++) {
      const [x, y] = viewToBoard(vx, vy, k);
      if (!E.onBoard(x, y)) { cells += '<div class="sq void"></div>'; continue; }
      const p = E.at(g, x, y);
      const key = x + ',' + y;
      const cls = ['sq'];
      if ((x + y) % 2 === 1) cls.push('dark');
      if (g.last && ((g.last.fx === x && g.last.fy === y) || (g.last.tx === x && g.last.ty === y))) cls.push('last');
      if (S.sel && S.sel[0] === x && S.sel[1] === y) cls.push('sel');
      if (checks.has(key)) cls.push('check');
      const label = E.sq(x, y) + (p ? ', ' + ({ K: 'король', Q: 'ферзь', R: 'ладья', B: 'слон', N: 'конь', P: 'пешка' }[p.t]) + ' — ' + (p.c === 'dead' ? 'выбывшие' : NAMES[p.c].toLowerCase()) : '');
      cells += `<button class="${cls.join(' ')}" data-x="${x}" data-y="${y}" aria-label="${label}">` +
        (p ? `<span class="pc${p.c === 'dead' ? ' dead' : ''}" style="--pc:${CVAR[p.c]}">${GLYPH[p.t]}︎</span>` : '') +
        (tset.has(key) ? (p ? '<span class="ring"></span>' : '<span class="dot"></span>') : '') +
        '</button>';
    }

    let banner;
    if (g.winner) banner = `<div class="banner you">${esc(winnerText(g))}</div>`;
    else if (S.screen === 'local') banner = `<div class="banner you" style="background:${CVAR[turnC]};color:${turnC === 'yellow' ? '#1b1405' : '#fff'}">Ходят ${NAMES[turnC]}</div>`;
    else if (myTurn) banner = `<div class="banner you">Ваш ход</div>`;
    else if (!mine) banner = `<div class="banner">Вы зритель · ходят ${NAMES[turnC]}</div>`;
    else if (!g.alive[mine]) banner = `<div class="banner">Вы выбыли · ходят ${NAMES[turnC]}</div>`;
    else banner = `<div class="banner">Ходят ${NAMES[turnC]}</div>`;

    const players = COLORS.map(c => {
      const id = room.seats[c], pl = id && room.players[id];
      const name = S.screen === 'local' ? NAMES[c] : pl ? pl.name + (id === myId ? ' (вы)' : '') : '—';
      const off = S.screen !== 'local' && pl && !pl.online && g.alive[c] ? ' · не в сети' : '';
      const cls = ['pl'];
      if (!g.winner && turnC === c) cls.push('turn');
      if (!g.alive[c]) cls.push('outp');
      const canKickOut = iAmHost && S.screen !== 'local' && id && id !== myId && g.alive[c] && !g.winner && pl && !pl.online;
      return `<div class="${cls.join(' ')}" style="--c:${CVAR[c]}">
        <span class="chip" aria-hidden="true"></span>
        <span class="nm">${esc(name)}${room.mode === 'teams' ? ` <span class="muted small">· к${E.TEAM[c] + 1}</span>` : ''}</span>
        <span class="st">${esc(statusOf(g, c) + off)}</span>
        ${canKickOut ? `<button class="link" data-resign-for="${c}" title="Игрок отключился — засчитать сдачу">Снять</button>` : ''}
      </div>`;
    }).join('');

    const hist = g.history.slice().reverse().slice(0, 80).map((h, i) =>
      `<div class="h" style="--c:${CVAR[h.c]}"><i></i><span>${g.history.length - i}. ${esc(h.s)}</span></div>`).join('');

    const canResign = !g.winner && mine && g.alive[mine];
    app.innerHTML = `
      <div class="game">
        <div class="board-wrap"><div class="board" id="board">${cells}</div></div>
        <aside class="side">
          ${banner}
          ${S.net !== 'ok' && S.screen === 'net' ? `<div class="status-net bad">${esc(S.netMsg)}</div>` : ''}
          <div class="players">${players}</div>
          <div class="row">
            ${canResign ? `<button class="danger" id="resign">${S.screen === 'local' ? 'Сдаться за ' + NAMES[mine].toLowerCase() : 'Сдаться'}</button>` : ''}
            ${(iAmHost || S.screen === 'local') && g.winner ? `<button class="primary" id="again">Новая партия</button>` : ''}
            ${S.screen === 'net' ? `<button id="copy">Ссылка на комнату</button>` : ''}
            ${S.screen === 'net' && mine ? `<button class="link" id="flip">${S.flip ? 'Не поворачивать доску' : 'Мой цвет снизу'}</button>` : ''}
          </div>
          <div class="history" aria-label="Ходы">${hist || '<span class="muted">Ходов пока нет</span>'}</div>
          ${chatHtml()}
          <button class="link" id="home" style="align-self:flex-start">${S.screen === 'local' ? 'На главную' : 'Выйти из комнаты'}</button>
        </aside>
      </div>
      <input type="text" id="lnk" value="${esc(S.screen === 'net' ? shareLink() : '')}" style="position:absolute;left:-9999px" aria-hidden="true" tabindex="-1">`;

    app.querySelector('#board').onclick = e => {
      const b = e.target.closest('.sq'); if (!b || !b.dataset.x) return;
      onSquare(+b.dataset.x, +b.dataset.y, mine, myTurn);
    };
    const r = app.querySelector('#resign');
    if (r) r.onclick = () => { if (confirm(S.screen === 'local' ? `${NAMES[mine]} сдаются?` : 'Сдаться? Вы выбудете из партии.')) send({ t: 'resign', color: mine }); };
    app.querySelectorAll('[data-resign-for]').forEach(b => b.onclick = () => {
      const c = b.dataset.resignFor;
      if (confirm(`Засчитать сдачу игроку ${NAMES[c]}? Он не в сети.`)) send({ t: 'resign', color: c });
    });
    const a = app.querySelector('#again');
    if (a) a.onclick = () => { if (S.screen === 'local') { send({ t: 'start' }); } else send({ t: 'lobby' }); S.sel = null; S.targets = []; };
    const cp = app.querySelector('#copy'); if (cp) cp.onclick = copyLink;
    const fl = app.querySelector('#flip'); if (fl) fl.onclick = () => { S.flip = !S.flip; ls.set('c4flip', S.flip); render(); };
    app.querySelector('#home').onclick = goHome;
    bindChat();
  }

  function onSquare(x, y, mine, myTurn) {
    const g = S.room.game;
    if (!myTurn) {
      if (!g.winner) toast(mine ? (g.alive[mine] ? 'Сейчас ходят ' + NAMES[COLORS[g.turn]] : 'Вы выбыли из партии') : 'Вы зритель');
      return;
    }
    const mv = S.targets.find(m => m.tx === x && m.ty === y);
    if (mv) {
      S.sel = null; S.targets = [];
      send({ t: 'move', mv: { fx: mv.fx, fy: mv.fy, tx: mv.tx, ty: mv.ty } });
      return;
    }
    const p = E.at(g, x, y);
    if (p && p.c === mine) {
      if (S.sel && S.sel[0] === x && S.sel[1] === y) { S.sel = null; S.targets = []; }
      else {
        S.sel = [x, y]; S.targets = E.legalMovesFrom(g, x, y);
        if (!S.targets.length) toast('Этой фигуре некуда ходить');
      }
    } else { S.sel = null; S.targets = []; }
    render();
  }

  function goHome() {
    if (S.screen === 'net' && S.isHost && S.room && S.room.game && !S.room.game.winner &&
      !confirm('Вы хозяин комнаты. Если уйти, партия остановится у всех. Выйти?')) return;
    if (S.isHost && S.code) ls.del('c4host:' + S.code);
    if (S.peer) { try { S.peer.destroy(); } catch (e) {} }
    S.peer = null; S.conn = null; S.conns.clear();
    S.screen = 'home'; S.room = null; S.code = null; S.isHost = false; S.sel = null; S.targets = [];
    document.title = 'Шахматы на четверых';
    history.replaceState(null, '', location.pathname + location.search);
    render();
  }

  // ---------- Запуск ----------
  function boot() {
    const m = location.hash.match(/r=([a-z0-9]{4,12})/);
    if (!m) { S.screen = 'home'; render(); return; }
    const code = m[1];
    const saved = ls.get('c4host:' + code, null);
    if (saved && Date.now() - saved.at < 7 * 24 * 3600 * 1000) { startHost(code, saved.room); return; }
    if (!myName) {
      // пришли по ссылке впервые — спросим имя
      app.innerHTML = `
        <div class="home">
          <div class="logo" aria-hidden="true">♞</div>
          <h1>Вас позвали сыграть</h1>
          <p class="muted">Шахматы на четверых, комната ${esc(code)}. Регистрация не нужна — только имя.</p>
          <form class="card stack" id="f">
            <div><label for="nm">Ваше имя</label><input id="nm" type="text" maxlength="24" placeholder="Например, Аня" autocomplete="nickname" required></div>
            <button class="primary" style="width:100%">Войти в комнату</button>
          </form>
        </div>`;
      const nm = app.querySelector('#nm'); nm.focus();
      app.querySelector('#f').onsubmit = e => {
        e.preventDefault();
        myName = nm.value.trim().slice(0, 24); if (!myName) return;
        ls.set('c4name', myName); joinRoom(code);
      };
      return;
    }
    joinRoom(code);
  }
  window.addEventListener('hashchange', () => {
    const m = location.hash.match(/r=([a-z0-9]{4,12})/);
    if (m && m[1] !== S.code) { if (S.peer) try { S.peer.destroy(); } catch (e) {} S.peer = null; S.conn = null; S.conns.clear(); boot(); }
  });
  // для отладки и автотестов
  window.__chess4 = { S, render, hostHandle, send };
  boot();
})();
