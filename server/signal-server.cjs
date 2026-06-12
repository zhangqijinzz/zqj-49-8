import { WebSocketServer, WebSocket } from 'ws';
import { networkInterfaces } from 'os';

const PORT = process.env.SYNC_PORT ? parseInt(process.env.SYNC_PORT, 10) : 56789;

const ROOM_PREFIX = 'noise-sync-room:';

function getLocalIPs() {
  const interfaces = networkInterfaces();
  const ips = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

const wss = new WebSocketServer({ port: PORT });

const clients = new Map();

function getRoomPeers(roomId) {
  const peers = [];
  for (const [clientId, client] of clients.entries()) {
    if (client.roomId === roomId) {
      peers.push({
        id: clientId,
        deviceId: client.deviceId,
        deviceName: client.deviceName,
        lastSeen: client.lastSeen,
      });
    }
  }
  return peers;
}

function broadcastToRoom(roomId, senderId, message) {
  for (const [clientId, client] of clients.entries()) {
    if (client.roomId === roomId && clientId !== senderId && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(JSON.stringify(message));
    }
  }
}

function sendToOne(targetClientId, message) {
  const target = clients.get(targetClientId);
  if (target && target.ws.readyState === WebSocket.OPEN) {
    target.ws.send(JSON.stringify(message));
  }
}

function broadcastPeerList(roomId) {
  const peers = getRoomPeers(roomId);
  for (const [clientId, client] of clients.entries()) {
    if (client.roomId === roomId && client.ws.readyState === WebSocket.OPEN) {
      const others = peers.filter((p) => p.id !== clientId);
      client.ws.send(
        JSON.stringify({
          type: 'peer_list',
          peers: others,
        }),
      );
    }
  }
}

console.log('\n╔════════════════════════════════════════════════════════════╗');
console.log('║         噪音记录同步 - 局域网信令服务器已启动                ║');
console.log('╚════════════════════════════════════════════════════════════╝\n');
console.log(`  监听端口: ${PORT}`);
console.log('  本机 IP 地址:');
for (const ip of getLocalIPs()) {
  console.log(`    - http://${ip}:${PORT}`);
}
console.log('\n  使用方式:');
console.log('    手机/电脑打开局域网同步页面，输入上面的地址和端口即可');
console.log('    两台设备设置相同的房间号即可互相发现\n');

wss.on('connection', (ws, req) => {
  const clientId = `conn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  console.log(`[+] 客户端连接: ${clientId}`);

  clients.set(clientId, {
    ws,
    roomId: null,
    deviceId: null,
    deviceName: null,
    lastSeen: Date.now(),
  });

  ws.on('message', (data) => {
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch (e) {
      console.error(`[!] 解析消息失败: ${clientId}`, e);
      return;
    }

    const client = clients.get(clientId);
    if (!client) return;

    client.lastSeen = Date.now();

    switch (message.type) {
      case 'join': {
        const { roomId, deviceId, deviceName } = message;
        client.roomId = `${ROOM_PREFIX}${roomId || 'default'}`;
        client.deviceId = deviceId;
        client.deviceName = deviceName;
        console.log(`[*] ${clientId} (${deviceName}) 加入房间: ${client.roomId}`);
        ws.send(
          JSON.stringify({
            type: 'joined',
            roomId: client.roomId,
            clientId,
          }),
        );
        broadcastPeerList(client.roomId);
        break;
      }

      case 'ping': {
        ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
        break;
      }

      case 'announce': {
        if (client.roomId) {
          broadcastPeerList(client.roomId);
        }
        break;
      }

      case 'signal': {
        const { targetClientId, payload } = message;
        console.log(`[>] ${clientId} -> ${targetClientId}: ${payload?.type || 'data'}`);
        sendToOne(targetClientId, {
          type: 'signal',
          fromClientId: clientId,
          fromDeviceId: client.deviceId,
          fromDeviceName: client.deviceName,
          payload,
        });
        break;
      }

      case 'leave': {
        console.log(`[-] ${clientId} 主动离开`);
        const leftRoom = client.roomId;
        client.roomId = null;
        if (leftRoom) {
          broadcastPeerList(leftRoom);
        }
        break;
      }

      default:
        console.warn(`[?] 未知消息类型: ${message.type}`);
    }
  });

  ws.on('close', () => {
    console.log(`[-] 客户端断开: ${clientId}`);
    const leftRoom = clients.get(clientId)?.roomId;
    clients.delete(clientId);
    if (leftRoom) {
      broadcastPeerList(leftRoom);
    }
  });

  ws.on('error', (err) => {
    console.error(`[!] 客户端错误: ${clientId}`, err.message);
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [clientId, client] of clients.entries()) {
    if (now - client.lastSeen > 60000) {
      console.log(`[!] 超时移除: ${clientId}`);
      try {
        client.ws.close();
      } catch {
        // ignore
      }
      const leftRoom = client.roomId;
      clients.delete(clientId);
      if (leftRoom) {
        broadcastPeerList(leftRoom);
      }
    }
  }
}, 10000);

process.on('SIGINT', () => {
  console.log('\n\n正在关闭服务器...');
  for (const [, client] of clients) {
    try {
      client.ws.close();
    } catch {
      // ignore
    }
  }
  wss.close(() => {
    console.log('服务器已停止');
    process.exit(0);
  });
});
