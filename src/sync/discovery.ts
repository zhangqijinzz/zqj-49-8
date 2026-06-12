import { getDeviceId, getDeviceName } from './utils';

export interface DiscoveredDevice {
  id: string;
  name: string;
  lastSeen: number;
  isSameBrowser: boolean;
}

type DeviceListCallback = (devices: DiscoveredDevice[]) => void;
type ConnectionRequestCallback = (fromDevice: DiscoveredDevice, offer: string) => void;
type ConnectionAnswerCallback = (fromDevice: string, answer: string) => void;

const BROADCAST_CHANNEL_NAME = 'noise-sync-discovery';
const HEARTBEAT_INTERVAL = 2000;
const DEVICE_TIMEOUT = 6000;

export interface DiscoveryMessage {
  type: 'discover' | 'announce' | 'bye' | 'connect_request' | 'connect_answer';
  deviceId: string;
  deviceName: string;
  timestamp: number;
  payload?: string;
  targetDeviceId?: string;
}

export class LanDiscovery {
  private channel: BroadcastChannel | null = null;
  private devices: Map<string, DiscoveredDevice> = new Map();
  private onDeviceListChange?: DeviceListCallback;
  private onConnectionRequest?: ConnectionRequestCallback;
  private onConnectionAnswer?: ConnectionAnswerCallback;
  private heartbeatTimer: number | null = null;
  private cleanupTimer: number | null = null;
  private isRunning = false;

  start() {
    if (this.isRunning) return;

    try {
      this.channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      this.channel.addEventListener('message', this.handleMessage.bind(this));
      this.isRunning = true;

      this.announce();

      this.heartbeatTimer = window.setInterval(() => {
        this.announce();
      }, HEARTBEAT_INTERVAL);

      this.cleanupTimer = window.setInterval(() => {
        this.cleanupStaleDevices();
      }, HEARTBEAT_INTERVAL);

      return true;
    } catch (e) {
      console.warn('[LanDiscovery] BroadcastChannel not supported:', e);
      return false;
    }
  }

  stop() {
    if (this.channel) {
      this.sendBye();
      this.channel.close();
      this.channel = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.isRunning = false;
    this.devices.clear();
    this.notifyDeviceList();
  }

  setOnDeviceListChange(cb: DeviceListCallback) {
    this.onDeviceListChange = cb;
  }

  setOnConnectionRequest(cb: ConnectionRequestCallback) {
    this.onConnectionRequest = cb;
  }

  setOnConnectionAnswer(cb: ConnectionAnswerCallback) {
    this.onConnectionAnswer = cb;
  }

  getDevices(): DiscoveredDevice[] {
    return Array.from(this.devices.values()).sort((a, b) => b.lastSeen - a.lastSeen);
  }

  private announce() {
    const msg: DiscoveryMessage = {
      type: 'announce',
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
      timestamp: Date.now(),
    };
    this.broadcast(msg);
  }

  private sendBye() {
    const msg: DiscoveryMessage = {
      type: 'bye',
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
      timestamp: Date.now(),
    };
    this.broadcast(msg);
  }

  sendConnectionRequest(targetDeviceId: string, offerSdp: string) {
    const msg: DiscoveryMessage = {
      type: 'connect_request',
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
      timestamp: Date.now(),
      targetDeviceId,
      payload: offerSdp,
    };
    this.broadcast(msg);
  }

  sendConnectionAnswer(targetDeviceId: string, answerSdp: string) {
    const msg: DiscoveryMessage = {
      type: 'connect_answer',
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
      timestamp: Date.now(),
      targetDeviceId,
      payload: answerSdp,
    };
    this.broadcast(msg);
  }

  private broadcast(msg: DiscoveryMessage) {
    if (!this.channel) return;
    try {
      this.channel.postMessage(msg);
    } catch (e) {
      console.warn('[LanDiscovery] Broadcast failed:', e);
    }
  }

  private handleMessage(event: MessageEvent<DiscoveryMessage>) {
    const msg = event.data;
    if (!msg || !msg.deviceId) return;
    if (msg.deviceId === getDeviceId()) return;

    switch (msg.type) {
      case 'announce':
        this.handleAnnounce(msg);
        break;
      case 'bye':
        this.handleBye(msg);
        break;
      case 'connect_request':
        this.handleConnectRequest(msg);
        break;
      case 'connect_answer':
        this.handleConnectAnswer(msg);
        break;
    }
  }

  private handleAnnounce(msg: DiscoveryMessage) {
    const device: DiscoveredDevice = {
      id: msg.deviceId,
      name: msg.deviceName,
      lastSeen: msg.timestamp,
      isSameBrowser: true,
    };
    this.devices.set(msg.deviceId, device);
    this.notifyDeviceList();
  }

  private handleBye(msg: DiscoveryMessage) {
    this.devices.delete(msg.deviceId);
    this.notifyDeviceList();
  }

  private handleConnectRequest(msg: DiscoveryMessage) {
    if (msg.targetDeviceId && msg.targetDeviceId !== getDeviceId()) return;
    if (!msg.payload) return;

    const fromDevice: DiscoveredDevice = {
      id: msg.deviceId,
      name: msg.deviceName,
      lastSeen: msg.timestamp,
      isSameBrowser: true,
    };
    this.onConnectionRequest?.(fromDevice, msg.payload);
  }

  private handleConnectAnswer(msg: DiscoveryMessage) {
    if (msg.targetDeviceId && msg.targetDeviceId !== getDeviceId()) return;
    if (!msg.payload) return;

    this.onConnectionAnswer?.(msg.deviceId, msg.payload);
  }

  private cleanupStaleDevices() {
    const now = Date.now();
    let changed = false;
    for (const [id, device] of this.devices.entries()) {
      if (now - device.lastSeen > DEVICE_TIMEOUT) {
        this.devices.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.notifyDeviceList();
    }
  }

  private notifyDeviceList() {
    this.onDeviceListChange?.(this.getDevices());
  }
}

export default LanDiscovery;
