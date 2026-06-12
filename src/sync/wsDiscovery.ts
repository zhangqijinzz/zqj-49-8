import { getDeviceId, getDeviceName } from './utils';

export interface WsDiscoveredDevice {
  clientId: string;
  deviceId: string;
  deviceName: string;
  lastSeen: number;
}

type DeviceListCallback = (devices: WsDiscoveredDevice[]) => void;
type ConnectionRequestCallback = (fromDevice: WsDiscoveredDevice, payload: string) => void;
type SignalPayload = unknown;
type ConnectionStatusCallback = (connected: boolean, error?: string) => void;

interface ServerJoinMessage {
  type: 'joined';
  roomId: string;
  clientId: string;
}

interface ServerPeerListMessage {
  type: 'peer_list';
  peers: Array<{
    id: string;
    deviceId: string;
    deviceName: string;
    lastSeen: number;
  }>;
}

interface ServerSignalMessage {
  type: 'signal';
  fromClientId: string;
  fromDeviceId: string;
  fromDeviceName: string;
  payload: SignalPayload;
}

interface ServerPongMessage {
  type: 'pong';
  timestamp: number;
}

type ServerMessage =
  | ServerJoinMessage
  | ServerPeerListMessage
  | ServerSignalMessage
  | ServerPongMessage;

const DEFAULT_ROOM = 'noise-sync-default';
const HEARTBEAT_INTERVAL = 15000;
const CONNECT_TIMEOUT_MS = 5000;

export class WsLanDiscovery {
  private ws: WebSocket | null = null;
  private clientId: string | null = null;
  private roomId: string = DEFAULT_ROOM;
  private serverUrl: string | null = null;

  private devices: Map<string, WsDiscoveredDevice> = new Map();
  private onDeviceListChange?: DeviceListCallback;
  private onConnectionRequest?: ConnectionRequestCallback;
  private onConnectionStatusChange?: ConnectionStatusCallback;

  private heartbeatTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 3;

  private isManuallyStopped: boolean = false;

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  get currentRoom(): string {
    return this.roomId;
  }

  get connectedServerUrl(): string | null {
    return this.serverUrl;
  }

  setOnDeviceListChange(cb: DeviceListCallback) {
    this.onDeviceListChange = cb;
    this.notifyDeviceList();
  }

  setOnConnectionRequest(cb: ConnectionRequestCallback) {
    this.onConnectionRequest = cb;
  }

  setOnConnectionStatusChange(cb: ConnectionStatusCallback) {
    this.onConnectionStatusChange = cb;
  }

  async connect(serverUrl: string, roomId: string = DEFAULT_ROOM): Promise<void> {
    this.isManuallyStopped = false;
    this.roomId = roomId;
    this.serverUrl = serverUrl;
    this.reconnectAttempts = 0;

    await this.attemptConnect(serverUrl);
  }

  private async attemptConnect(serverUrl: string): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        const ws = new WebSocket(serverUrl);
        this.ws = ws;

        const timeoutTimer = setTimeout(() => {
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new Error('连接信令服务器超时'));
          this.onConnectionStatusChange?.(false, '连接超时');
        }, CONNECT_TIMEOUT_MS);

        ws.addEventListener('open', () => {
          clearTimeout(timeoutTimer);
          console.debug('[WsDiscovery] WebSocket 已连接');
          this.reconnectAttempts = 0;
          this.onConnectionStatusChange?.(true);

          this.send({
            type: 'join',
            roomId: this.roomId,
            deviceId: getDeviceId(),
            deviceName: getDeviceName(),
          });

          this.startHeartbeat();
          resolve();
        });

        ws.addEventListener('error', (event) => {
          clearTimeout(timeoutTimer);
          console.error('[WsDiscovery] WebSocket 错误:', event);
          this.onConnectionStatusChange?.(false, '连接错误');
          if (this.clientId === null) {
            reject(new Error('无法连接到信令服务器'));
          }
          this.scheduleReconnect();
        });

        ws.addEventListener('close', () => {
          clearTimeout(timeoutTimer);
          console.debug('[WsDiscovery] WebSocket 已关闭');
          this.clientId = null;
          this.devices.clear();
          this.notifyDeviceList();
          this.stopHeartbeat();
          this.onConnectionStatusChange?.(false);
          this.scheduleReconnect();
        });

        ws.addEventListener('message', (event) => {
          this.handleMessage(event.data as string);
        });
      } catch (e) {
        reject(e instanceof Error ? e : new Error('连接失败'));
      }
    });
  }

  disconnect() {
    this.isManuallyStopped = true;
    this.stopReconnect();

    if (this.ws) {
      try {
        this.send({ type: 'leave' });
      } catch {
        // ignore
      }
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    this.clientId = null;
    this.devices.clear();
    this.notifyDeviceList();
    this.stopHeartbeat();
  }

  sendSignal(targetClientId: string, payload: SignalPayload) {
    this.send({
      type: 'signal',
      targetClientId,
      payload,
    });
  }

  private send(message: unknown) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket 未连接');
    }
    this.ws.send(JSON.stringify(message));
  }

  private handleMessage(data: string) {
    let message: ServerMessage;
    try {
      message = JSON.parse(data) as ServerMessage;
    } catch (e) {
      console.warn('[WsDiscovery] 无法解析消息:', e);
      return;
    }

    switch (message.type) {
      case 'joined':
        this.handleJoined(message);
        break;
      case 'peer_list':
        this.handlePeerList(message);
        break;
      case 'signal':
        this.handleSignal(message);
        break;
      case 'pong':
        break;
    }
  }

  private handleJoined(msg: ServerJoinMessage) {
    this.clientId = msg.clientId;
    console.debug(`[WsDiscovery] 已加入房间 ${msg.roomId}, 客户端ID ${msg.clientId}`);
  }

  private handlePeerList(msg: ServerPeerListMessage) {
    this.devices.clear();
    for (const peer of msg.peers) {
      this.devices.set(peer.id, {
        clientId: peer.id,
        deviceId: peer.deviceId,
        deviceName: peer.deviceName,
        lastSeen: peer.lastSeen,
      });
    }
    this.notifyDeviceList();
  }

  private handleSignal(msg: ServerSignalMessage) {
    const fromDevice: WsDiscoveredDevice = {
      clientId: msg.fromClientId,
      deviceId: msg.fromDeviceId,
      deviceName: msg.fromDeviceName,
      lastSeen: Date.now(),
    };
    this.onConnectionRequest?.(fromDevice, JSON.stringify(msg.payload));
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      try {
        this.send({ type: 'ping' });
      } catch {
        // ignore
      }
    }, HEARTBEAT_INTERVAL);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect() {
    if (this.isManuallyStopped) return;
    if (this.serverUrl === null) return;

    this.stopReconnect();
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.warn('[WsDiscovery] 达到最大重连次数，停止重连');
      return;
    }

    this.reconnectAttempts++;
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts - 1), 8000);
    console.debug(`[WsDiscovery] ${delay}ms 后进行第 ${this.reconnectAttempts} 次重连`);

    this.reconnectTimer = window.setTimeout(() => {
      this.attemptConnect(this.serverUrl!).catch((err) => {
        console.warn('[WsDiscovery] 重连失败:', err);
      });
    }, delay);
  }

  private stopReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private notifyDeviceList() {
    const list = this.getDevices();
    this.onDeviceListChange?.(list);
  }

  getDevices(): WsDiscoveredDevice[] {
    return Array.from(this.devices.values()).sort((a, b) => b.lastSeen - a.lastSeen);
  }
}

export function buildWsServerUrl(host: string, port: number): string {
  const hostClean = host.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return `ws://${hostClean}:${port}`;
}

export { DEFAULT_ROOM };
