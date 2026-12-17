// Свой сервер соединений для «Шахмат на четверых».
//  • PeerJS Server — знакомит браузеры игроков друг с другом (за nginx по адресу /peerjs/).
//  • TURN (UDP 3478) — пересылает данные, если браузеры не могут связаться напрямую
//    (мобильный интернет, строгие роутеры, виртуальные сети вроде Radmin VPN / ZeroTier).
//  • GET /ice — настройки TURN для сайта (сайт подставляет в них свой адрес).
// Запуск: npm install && npm start
// Переменные: PORT (9000), HOST (127.0.0.1), TURN=0 — выключить TURN,
//             TURN_PORT (3478), TURN_MIN/TURN_MAX — порты пересылки (49160–49259).
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { ExpressPeerServer } = require('peer');

const port = Number(process.env.PORT) || 9000;
const host = process.env.HOST || '127.0.0.1';
const turnOn = process.env.TURN !== '0';
const turnPort = Number(process.env.TURN_PORT) || 3478;
const turnMin = Number(process.env.TURN_MIN) || 49160;
const turnMax = Number(process.env.TURN_MAX) || 49259;
const turnUser = 'chess4';
const turnPass = process.env.TURN_PASS || crypto.randomBytes(9).toString('base64url');

const log = (...a) => console.log(new Date().toISOString(), ...a);
const app = express();
const server = http.createServer(app);

app.get('/ice', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(turnOn ? {
    iceServers: [
      { urls: `stun:{host}:${turnPort}` },
      { urls: `turn:{host}:${turnPort}?transport=udp`, username: turnUser, credential: turnPass },
    ],
  } : { iceServers: [] });
});

const peer = ExpressPeerServer(server, { path: '/', proxied: true, allow_discovery: false, alive_timeout: 60000 });
peer.on('connection', c => log('подключился', c.getId()));
peer.on('disconnect', c => log('отключился', c.getId()));
app.use('/', peer);

server.listen(port, host, () => log(`Сервер соединений: http://${host}:${port}/`));

if (turnOn) {
  const Turn = require('node-turn');
  const turn = new Turn({
    listeningPort: turnPort,
    minPort: turnMin,
    maxPort: turnMax,
    authMech: 'long-term',
    credentials: { [turnUser]: turnPass },
    realm: 'chess4',
    debugLevel: 'ERROR',
  });
  turn.start();
  log(`TURN: UDP ${turnPort}, пересылка UDP ${turnMin}–${turnMax}`);
}
