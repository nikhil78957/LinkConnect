const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 8080);

// Map<deskId, { ws, deskId, alias, unattendedEnabled, unattendedHash }>
const peers = new Map();

function normalizeId(id) {
  return String(id || '').replace(/\D/g, '');
}

function generateDeskId() {
  for (let i = 0; i < 20; i++) {
    const num = Math.floor(100000000 + Math.random() * 900000000);
    const id = String(num);
    if (!peers.has(id)) return id;
  }
  return String(Date.now()).slice(-9);
}

function send(ws, msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

const DOWNLOAD_URL =
  process.env.DOWNLOAD_URL ||
  'https://github.com/nikhil78957/LinkConnect/releases/latest/download/DeskLink-Portable.exe';

function renderLandingPage(activePeers) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DeskLink — Portable Remote Desktop</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Segoe UI', system-ui, sans-serif; }
    body { background: #0f1117; color: #eef1f7; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
    .card { max-width: 640px; width: 100%; background: #181b24; border: 1px solid #2e3446; border-radius: 16px; padding: 36px; }
    .badge { display: inline-flex; align-items: center; gap: 8px; background: #222634; border: 1px solid #2e3446; padding: 6px 12px; border-radius: 999px; font-size: 12px; margin-bottom: 18px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 8px rgba(34,197,94,0.7); }
    h1 { font-size: 32px; margin-bottom: 10px; }
    p { color: #939bb0; line-height: 1.6; margin-bottom: 24px; }
    .cta { display: inline-block; background: #ef4444; color: #fff; text-decoration: none; font-weight: 700; padding: 14px 26px; border-radius: 10px; font-size: 16px; transition: background 0.15s; }
    .cta:hover { background: #dc2626; }
    .meta { margin-top: 12px; font-size: 12px; color: #939bb0; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-top: 28px; }
    .feat { background: #222634; border: 1px solid #2e3446; border-radius: 10px; padding: 14px; font-size: 13px; }
    .feat strong { display: block; margin-bottom: 4px; color: #fff; }
    .feat span { color: #939bb0; font-size: 12px; }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge"><span class="dot"></span> Signaling Server Online &bull; ${activePeers} Active Desk(s)</div>
    <h1>DeskLink Remote Desktop</h1>
    <p>Download and run a single portable <code>.exe</code> to share your screen or control another Windows PC from anywhere—no installation or extra software required.</p>
    <a class="cta" href="/download">Download DeskLink-Portable.exe</a>
    <div class="meta">Windows 10 / 11 (64-bit) &bull; Portable Single Executable (~78 MB)</div>
    <div class="grid">
      <div class="feat"><strong>9-Digit Desk ID</strong><span>Instant pairing with Accept/Reject or unattended password.</span></div>
      <div class="feat"><strong>Remote Control</strong><span>Low-latency WebRTC video with native mouse &amp; keyboard.</span></div>
      <div class="feat"><strong>Files &amp; Clipboard</strong><span>Drag-and-drop file transfer &amp; 1-click clipboard sync.</span></div>
    </div>
  </main>
</body>
</html>`;
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderLandingPage(peers.size));
    return;
  }
  if (urlPath === '/download') {
    res.writeHead(302, { Location: DOWNLOAD_URL });
    res.end();
    return;
  }
  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'desklink-signaling', peers: peers.size }));
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.deskId = null;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    const { type } = msg;

    if (type === 'register') {
      let requestedId = normalizeId(msg.deskId);
      if (requestedId.length !== 9 || (peers.has(requestedId) && peers.get(requestedId).ws !== ws)) {
        requestedId = generateDeskId();
      }
      if (ws.deskId && ws.deskId !== requestedId) {
        peers.delete(ws.deskId);
      }
      ws.deskId = requestedId;
      peers.set(requestedId, {
        ws,
        deskId: requestedId,
        alias: String(msg.alias || 'Windows PC').slice(0, 40),
        unattendedEnabled: Boolean(msg.unattendedEnabled),
        unattendedHash: msg.unattendedHash || null,
      });
      send(ws, { type: 'registered', deskId: requestedId });
      return;
    }

    if (!ws.deskId || !peers.has(ws.deskId)) {
      send(ws, { type: 'error', message: 'Not registered with signaling server.' });
      return;
    }

    const sender = peers.get(ws.deskId);

    if (type === 'update-settings') {
      if (msg.alias !== undefined) sender.alias = String(msg.alias).slice(0, 40);
      if (msg.unattendedEnabled !== undefined) sender.unattendedEnabled = Boolean(msg.unattendedEnabled);
      if (msg.unattendedHash !== undefined) sender.unattendedHash = msg.unattendedHash || null;
      return;
    }

    if (type === 'connect-request') {
      const targetId = normalizeId(msg.targetId);
      const target = peers.get(targetId);

      if (!target || target.ws.readyState !== WebSocket.OPEN) {
        send(ws, { type: 'connect-error', message: 'Remote desk is offline or ID does not exist.' });
        return;
      }
      if (targetId === sender.deskId) {
        send(ws, { type: 'connect-error', message: 'Cannot connect to your own Desk ID.' });
        return;
      }

      // Check unattended password if provided
      if (msg.passwordHash) {
        if (target.unattendedEnabled && target.unattendedHash && msg.passwordHash === target.unattendedHash) {
          const permissions = { control: true, clipboard: true, file: true };
          send(ws, {
            type: 'connect-accepted',
            fromId: target.deskId,
            fromAlias: target.alias,
            permissions,
            unattended: true,
          });
          send(target.ws, {
            type: 'session-started-unattended',
            fromId: sender.deskId,
            fromAlias: sender.alias,
            permissions,
          });
          return;
        }
        send(ws, { type: 'connect-error', message: 'Incorrect unattended access password.' });
        return;
      }

      send(target.ws, {
        type: 'incoming-request',
        fromId: sender.deskId,
        fromAlias: sender.alias,
        unattendedAvailable: Boolean(target.unattendedEnabled && target.unattendedHash),
      });
      return;
    }

    if (type === 'connect-response') {
      const targetId = normalizeId(msg.targetId);
      const target = peers.get(targetId);
      if (!target) return;

      if (msg.accepted) {
        send(target.ws, {
          type: 'connect-accepted',
          fromId: sender.deskId,
          fromAlias: sender.alias,
          permissions: msg.permissions || { control: true, clipboard: true, file: true },
        });
      } else {
        send(target.ws, {
          type: 'connect-rejected',
          fromId: sender.deskId,
          reason: msg.reason || 'Connection declined by remote user.',
        });
      }
      return;
    }

    if (type === 'signal') {
      const targetId = normalizeId(msg.targetId);
      const target = peers.get(targetId);
      if (!target) return;
      send(target.ws, {
        type: 'signal',
        fromId: sender.deskId,
        payload: msg.payload,
      });
      return;
    }

    if (type === 'disconnect-session') {
      const targetId = normalizeId(msg.targetId);
      const target = peers.get(targetId);
      if (target) {
        send(target.ws, { type: 'peer-disconnected', fromId: sender.deskId });
      }
    }
  });

  ws.on('close', () => {
    if (ws.deskId && peers.get(ws.deskId)?.ws === ws) {
      peers.delete(ws.deskId);
    }
  });
});

// Clean up dead connections every 30s
const heartbeat = setInterval(() => {
  for (const [id, peer] of peers.entries()) {
    if (!peer.ws.isAlive) {
      peer.ws.terminate();
      peers.delete(id);
      continue;
    }
    peer.ws.isAlive = false;
    peer.ws.ping();
  }
}, 30000);

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`DeskLink Signaling Server listening on ws://0.0.0.0:${PORT}`);
});
