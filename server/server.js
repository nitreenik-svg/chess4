// Свой сервер соединений для «Шахмат на четверых».
// Он только знакомит браузеры игроков друг с другом; сами ходы идут напрямую между ними.
// Запуск: npm install && npm start   (порт по умолчанию 9000, можно задать PORT=...)
// Слушает только 127.0.0.1 — снаружи к нему ходят через nginx (location /peerjs/).
const { PeerServer } = require('peer');

const port = Number(process.env.PORT) || 9000;
const host = process.env.HOST || '127.0.0.1';

const server = PeerServer({
  port,
  host,
  path: '/',
  proxied: true,          // стоит за nginx
  allow_discovery: false, // не выдавать список подключённых
  alive_timeout: 60000,
});

server.on('connection', c => console.log(new Date().toISOString(), 'подключился', c.getId()));
server.on('disconnect', c => console.log(new Date().toISOString(), 'отключился', c.getId()));
console.log(`Сервер соединений слушает http://${host}:${port}/`);
