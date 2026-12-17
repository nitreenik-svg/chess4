// node tools/serve.js [port] [signalPort] — раздаёт папку сайта для проверки.
// Если указан signalPort, адрес /peerjs/ пробрасывается на свой сервер соединений
// (server/server.js) — так же, как это делает nginx из README.
const http = require('http'), net = require('net'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..'), port = +process.argv[2] || 8714, signalPort = +process.argv[3] || 0;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const PREFIX = '/peerjs/';

const server = http.createServer((req, res) => {
  if (signalPort && req.url.startsWith(PREFIX)) {
    const p = http.request({ host: '127.0.0.1', port: signalPort, method: req.method, path: '/' + req.url.slice(PREFIX.length), headers: req.headers }, r => {
      res.writeHead(r.statusCode, r.headers); r.pipe(res);
    });
    p.on('error', () => { res.writeHead(502); res.end('502'); });
    return req.pipe(p);
  }
  let f = decodeURIComponent(req.url.split('?')[0]); if (f.endsWith('/')) f += 'index.html';
  const file = path.join(root, f);
  if (!file.startsWith(root) || /[\\/](server|node_modules)[\\/]/.test(file.slice(root.length))) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, d) => { if (e) { res.writeHead(404); return res.end('404'); } res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); res.end(d); });
});

// WebSocket сервера соединений
server.on('upgrade', (req, sock, head) => {
  if (!signalPort || !req.url.startsWith(PREFIX)) return sock.destroy();
  const up = net.connect(signalPort, '127.0.0.1', () => {
    const lines = [`${req.method} /${req.url.slice(PREFIX.length)} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(req.rawHeaders[i] + ': ' + req.rawHeaders[i + 1]);
    up.write(lines.join('\r\n') + '\r\n\r\n'); up.write(head);
    sock.pipe(up).pipe(sock);
  });
  up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy());
});

server.listen(port, () => console.log('http://localhost:' + port + (signalPort ? ' (/peerjs/ → :' + signalPort + ')' : '')));
