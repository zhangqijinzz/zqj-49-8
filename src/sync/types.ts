import type { NoiseRecord, Evidence } from '@/types';

export type SyncMode = 'unilateral_push' | 'unilateral_pull' | 'bidirectional';

export type ConnectionRole = 'host' | 'client';

export type SyncPhase =
  | 'idle'
  | 'pairing'
  | 'connected'
  | 'negotiating'
  | 'transferring'
  | 'merging'
  | 'completed'
  | 'error';

export interface PeerDevice {
  id: string;
  name: string;
  lastSeen: string;
}

export interface SyncProgress {
  phase: SyncPhase;
  current: number;
  total: number;
  message: string;
}

export interface SyncStats {
  recordsAdded: number;
  recordsUpdated: number;
  recordsSkipped: number;
  recordsConflicted: number;
  evidenceAdded: number;
  evidenceUpdated: number;
  evidenceSkipped: number;
  bytesTransferred: number;
  durationMs: number;
}

export interface SyncResult {
  success: boolean;
  mode: SyncMode;
  stats: SyncStats;
  error?: string;
}

export interface DataBundle {
  records: NoiseRecord[];
  evidence: Evidence[];
  deviceId: string;
  timestamp: string;
}

export interface SyncHandshake {
  type: 'handshake';
  deviceId: string;
  deviceName: string;
  recordCount: number;
  evidenceCount: number;
  latestUpdatedAt: string | null;
}

export interface SyncRequest {
  type: 'request';
  mode: SyncMode;
  sinceTimestamp: string | null;
}

export interface SyncDataChunk {
  type: 'data';
  isRecords: boolean;
  items: Array<NoiseRecord | Evidence>;
  chunkIndex: number;
  totalChunks: number;
}

export interface SyncProgressAck {
  type: 'progress_ack';
  phase: SyncPhase;
  processed: number;
  total: number;
}

export interface SyncComplete {
  type: 'complete';
  stats: SyncStats;
  isSender: boolean;
}

export interface SyncCompleteAck {
  type: 'complete_ack';
  stats: SyncStats;
}

export interface SyncErrorMessage {
  type: 'error';
  message: string;
}

export type SyncMessage =
  | SyncHandshake
  | SyncRequest
  | SyncDataChunk
  | SyncProgressAck
  | SyncComplete
  | SyncCompleteAck
  | SyncErrorMessage;

export interface WebRTCConfig {
  iceServers: RTCIceServer[];
}

export interface ConnectionState {
  isConnected: boolean;
  peerDevice: PeerDevice | null;
  role: ConnectionRole | null;
  dataChannel: RTCDataChannel | null;
}
