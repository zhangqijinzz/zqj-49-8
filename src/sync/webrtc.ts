import type {
  ConnectionRole,
  SyncMessage,
  PeerDevice,
} from './types';
import {
  DEFAULT_WEBRTC_CONFIG,
  getDeviceId,
  getDeviceName,
  estimateBytes,
} from './utils';

type ConnectionStateCallback = (connected: boolean) => void;
type MessageCallback = (msg: SyncMessage) => void;
type PeerCallback = (peer: PeerDevice | null) => void;
type BytesCallback = (bytes: number) => void;

const DATA_CHANNEL_LABEL = 'noise-sync-channel';

export interface SignalingData {
  type: 'offer' | 'answer' | 'ice';
  data: string;
  timestamp: string;
}

export class WebRTCConnection {
  private peerConnection: RTCPeerConnection | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private role: ConnectionRole | null = null;
  private peerDevice: PeerDevice | null = null;
  private messageQueue: SyncMessage[] = [];

  private onConnectionStateChange?: ConnectionStateCallback;
  private onMessage?: MessageCallback;
  private onPeerChange?: PeerCallback;
  private onBytesSent?: BytesCallback;
  private onBytesReceived?: BytesCallback;

  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private isReadyForIce: boolean = false;

  constructor() {}

  setOnConnectionStateChange(cb: ConnectionStateCallback) {
    this.onConnectionStateChange = cb;
  }

  setOnMessage(cb: MessageCallback) {
    this.onMessage = cb;
  }

  setOnPeerChange(cb: PeerCallback) {
    this.onPeerChange = cb;
  }

  setOnBytesSent(cb: BytesCallback) {
    this.onBytesSent = cb;
  }

  setOnBytesReceived(cb: BytesCallback) {
    this.onBytesReceived = cb;
  }

  private createPeerConnection(): RTCPeerConnection {
    const pc = new RTCPeerConnection(DEFAULT_WEBRTC_CONFIG);

    pc.addEventListener('icecandidate', (event) => {
      if (event.candidate) {
        this.pendingIceCandidates.push(event.candidate.toJSON());
      }
    });

    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        console.debug('[WebRTC] ICE gathering complete, candidates:', this.pendingIceCandidates.length);
      }
    });

    pc.addEventListener('connectionstatechange', () => {
      console.debug('[WebRTC] Connection state:', pc.connectionState);
      const connected = pc.connectionState === 'connected';
      if (connected) {
        this.isReadyForIce = true;
      }
      this.onConnectionStateChange?.(connected);
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
        this.onPeerChange?.(null);
      }
    });

    pc.addEventListener('datachannel', (event) => {
      console.debug('[WebRTC] Received data channel:', event.channel.label);
      this.setupDataChannel(event.channel);
    });

    return pc;
  }

  private setupDataChannel(channel: RTCDataChannel) {
    this.dataChannel = channel;

    channel.addEventListener('open', () => {
      console.debug('[WebRTC] Data channel opened');
      this.onConnectionStateChange?.(true);
      this.flushMessageQueue();
    });

    channel.addEventListener('close', () => {
      console.debug('[WebRTC] Data channel closed');
      this.onConnectionStateChange?.(false);
      this.dataChannel = null;
    });

    channel.addEventListener('error', (event) => {
      console.error('[WebRTC] Data channel error:', event);
    });

    channel.addEventListener('message', (event) => {
      try {
        const bytes = estimateBytes(event.data);
        this.onBytesReceived?.(bytes);
        const msg: SyncMessage = JSON.parse(event.data);
        this.onMessage?.(msg);
      } catch (e) {
        console.error('[WebRTC] Failed to parse message:', e);
      }
    });
  }

  async createOffer(): Promise<SignalingData> {
    this.role = 'host';
    this.peerConnection = this.createPeerConnection();

    this.dataChannel = this.peerConnection.createDataChannel(DATA_CHANNEL_LABEL, {
      ordered: true,
    });
    this.setupDataChannel(this.dataChannel);

    const offer = await this.peerConnection.createOffer();
    await this.peerConnection.setLocalDescription(offer);

    await this.waitForIceGatheringComplete();

    return {
      type: 'offer',
      data: JSON.stringify({
        sdp: this.peerConnection.localDescription,
        iceCandidates: this.pendingIceCandidates,
      }),
      timestamp: new Date().toISOString(),
    };
  }

  async acceptOffer(offerData: string): Promise<SignalingData> {
    this.role = 'client';
    this.peerConnection = this.createPeerConnection();

    const parsed = JSON.parse(offerData);
    await this.peerConnection.setRemoteDescription(new RTCSessionDescription(parsed.sdp));

    for (const candidate of parsed.iceCandidates || []) {
      await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    }
    this.isReadyForIce = true;

    const answer = await this.peerConnection.createAnswer();
    await this.peerConnection.setLocalDescription(answer);

    await this.waitForIceGatheringComplete();

    return {
      type: 'answer',
      data: JSON.stringify({
        sdp: this.peerConnection.localDescription,
        iceCandidates: this.pendingIceCandidates,
      }),
      timestamp: new Date().toISOString(),
    };
  }

  async acceptAnswer(answerData: string): Promise<void> {
    if (!this.peerConnection) {
      throw new Error('Peer connection not initialized');
    }

    const parsed = JSON.parse(answerData);
    await this.peerConnection.setRemoteDescription(new RTCSessionDescription(parsed.sdp));

    for (const candidate of parsed.iceCandidates || []) {
      await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    }
    this.isReadyForIce = true;
  }

  private waitForIceGatheringComplete(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.peerConnection) {
        resolve();
        return;
      }
      if (this.peerConnection.iceGatheringState === 'complete') {
        resolve();
        return;
      }
      const checkState = () => {
        if (this.peerConnection?.iceGatheringState === 'complete') {
          resolve();
        }
      };
      this.peerConnection.addEventListener('icegatheringstatechange', checkState);
      setTimeout(() => {
        this.peerConnection?.removeEventListener('icegatheringstatechange', checkState);
        resolve();
      }, 3000);
    });
  }

  sendMessage(msg: SyncMessage): void {
    if (this.dataChannel && this.dataChannel.readyState === 'open') {
      const serialized = JSON.stringify(msg);
      const bytes = estimateBytes(serialized);
      this.onBytesSent?.(bytes);
      this.dataChannel.send(serialized);
    } else {
      this.messageQueue.push(msg);
    }
  }

  private flushMessageQueue(): void {
    while (this.messageQueue.length > 0) {
      const msg = this.messageQueue.shift()!;
      this.sendMessage(msg);
    }
  }

  sendHandshake(): void {
    this.sendMessage({
      type: 'handshake',
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
      recordCount: 0,
      evidenceCount: 0,
      latestUpdatedAt: null,
    });
  }

  setPeerDevice(peer: PeerDevice): void {
    this.peerDevice = peer;
    this.onPeerChange?.(peer);
  }

  getPeerDevice(): PeerDevice | null {
    return this.peerDevice;
  }

  getRole(): ConnectionRole | null {
    return this.role;
  }

  isConnected(): boolean {
    return this.dataChannel?.readyState === 'open';
  }

  close(): void {
    if (this.dataChannel) {
      try {
        this.dataChannel.close();
      } catch (e) {
        console.warn('[WebRTC] Error closing data channel:', e);
      }
      this.dataChannel = null;
    }
    if (this.peerConnection) {
      try {
        this.peerConnection.close();
      } catch (e) {
        console.warn('[WebRTC] Error closing peer connection:', e);
      }
      this.peerConnection = null;
    }
    this.peerDevice = null;
    this.role = null;
    this.messageQueue = [];
    this.pendingIceCandidates = [];
    this.isReadyForIce = false;
  }
}
