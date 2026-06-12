import type { NoiseRecord, Evidence } from '@/types';
import { WebRTCConnection } from './webrtc';
import type {
  SyncMode,
  SyncProgress,
  SyncStats,
  SyncResult,
  SyncMessage,
  SyncHandshake,
  SyncRequest,
  SyncDataChunk,
  SyncComplete,
  SyncCompleteAck,
  SyncPhase,
} from './types';
import {
  getDeviceId,
  getDeviceName,
  getLatestUpdatedAt,
  filterRecordsSince,
  filterEvidenceSince,
  createEmptyStats,
  chunkArray,
  mergeRemoteRecords,
  mergeRemoteEvidence,
  validateRecord,
  validateEvidence,
  CHUNK_SIZE,
} from './utils';

type ProgressCallback = (progress: SyncProgress) => void;
type ResultCallback = (result: SyncResult) => void;

type SendState = 'idle' | 'sending' | 'completed';
type ReceiveState = 'idle' | 'receiving' | 'merging' | 'completed';

export class SyncEngine {
  private connection: WebRTCConnection;
  private mode: SyncMode = 'bidirectional';
  private onProgress?: ProgressCallback;
  private onResult?: ResultCallback;

  private localRecords: NoiseRecord[] = [];
  private localEvidence: Evidence[] = [];
  private remoteHandshake: SyncHandshake | null = null;
  private hasSentHandshake: boolean = false;

  private receivedChunks: {
    records: Map<number, Array<NoiseRecord | Evidence>>;
    evidence: Map<number, Array<NoiseRecord | Evidence>>;
    recordsTotal: number;
    evidenceTotal: number;
  } = {
    records: new Map(),
    evidence: new Map(),
    recordsTotal: 0,
    evidenceTotal: 0,
  };

  private stats: SyncStats = createEmptyStats();
  private startTime: number = 0;

  private sendState: SendState = 'idle';
  private receiveState: ReceiveState = 'idle';
  private isInitiator: boolean = false;
  private expectsToReceive: boolean = false;

  private onApplyData?: (records: NoiseRecord[], evidence: Evidence[]) => Promise<void>;
  private onGetLocalData?: () => { records: NoiseRecord[]; evidence: Evidence[] };

  constructor(connection: WebRTCConnection) {
    this.connection = connection;
    this.setupMessageHandlers();
  }

  setOnProgress(cb: ProgressCallback) {
    this.onProgress = cb;
  }

  setOnResult(cb: ResultCallback) {
    this.onResult = cb;
  }

  setOnApplyData(cb: (records: NoiseRecord[], evidence: Evidence[]) => Promise<void>) {
    this.onApplyData = cb;
  }

  setOnGetLocalData(cb: () => { records: NoiseRecord[]; evidence: Evidence[] }) {
    this.onGetLocalData = cb;
  }

  private emitProgress(phase: SyncPhase, current: number, total: number, message: string) {
    this.onProgress?.({ phase, current, total, message });
  }

  private setupMessageHandlers() {
    this.connection.setOnMessage((msg: SyncMessage) => {
      this.handleMessage(msg).catch((err) => {
        console.error('[SyncEngine] Message handling error:', err);
        this.emitProgress('error', 0, 0, `错误: ${err.message}`);
        this.onResult?.({
          success: false,
          mode: this.mode,
          stats: { ...this.stats, durationMs: Date.now() - this.startTime },
          error: err.message,
        });
      });
    });
  }

  private async handleMessage(msg: SyncMessage) {
    switch (msg.type) {
      case 'handshake':
        await this.handleHandshake(msg);
        break;
      case 'request':
        await this.handleRequest(msg);
        break;
      case 'data':
        await this.handleDataChunk(msg);
        break;
      case 'progress_ack':
        this.emitProgress(msg.phase, msg.processed, msg.total, '正在传输数据...');
        break;
      case 'complete':
        await this.handleComplete(msg);
        break;
      case 'complete_ack':
        await this.handleCompleteAck(msg);
        break;
      case 'error':
        this.emitProgress('error', 0, 0, msg.message);
        this.onResult?.({
          success: false,
          mode: this.mode,
          stats: { ...this.stats, durationMs: Date.now() - this.startTime },
          error: msg.message,
        });
        break;
    }
  }

  private async handleHandshake(msg: SyncHandshake) {
    this.remoteHandshake = msg;
    this.connection.setPeerDevice({
      id: msg.deviceId,
      name: msg.deviceName,
      lastSeen: new Date().toISOString(),
    });
    this.emitProgress('connected', 1, 1, `已连接到 ${msg.deviceName}`);

    if (!this.hasSentHandshake) {
      await this.sendHandshake();
    }
  }

  private async sendHandshake() {
    const localData = this.onGetLocalData?.() ?? { records: [], evidence: [] };

    const handshake: SyncHandshake = {
      type: 'handshake',
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
      recordCount: localData.records.length,
      evidenceCount: localData.evidence.length,
      latestUpdatedAt: getLatestUpdatedAt(localData.records),
    };
    this.connection.sendMessage(handshake);
    this.hasSentHandshake = true;
  }

  async startSync(mode: SyncMode) {
    this.isInitiator = true;
    this.mode = mode;
    this.startTime = Date.now();
    this.stats = createEmptyStats();
    this.sendState = 'idle';
    this.receiveState = 'idle';
    this.hasSentHandshake = false;
    this.receivedChunks = {
      records: new Map(),
      evidence: new Map(),
      recordsTotal: 0,
      evidenceTotal: 0,
    };

    const localData = this.onGetLocalData?.() ?? { records: [], evidence: [] };
    this.localRecords = localData.records;
    this.localEvidence = localData.evidence;

    this.emitProgress('negotiating', 1, 3, '正在协商同步参数...');

    await this.sendHandshake();

    this.emitProgress('negotiating', 2, 3, '等待对方响应...');

    const maxWait = 10000;
    const started = Date.now();
    while (!this.remoteHandshake && Date.now() - started < maxWait) {
      await new Promise((r) => setTimeout(r, 100));
    }

    if (!this.remoteHandshake) {
      throw new Error('等待对方响应超时，请确保对方设备也已进入同步页面并点击开始同步');
    }

    this.emitProgress('negotiating', 3, 3, '协商完成');

    const sinceTimestamp = this.getSinceTimestampForSend();
    const request: SyncRequest = {
      type: 'request',
      mode,
      sinceTimestamp,
    };
    this.connection.sendMessage(request);

    if (this.shouldSendData()) {
      this.sendState = 'sending';
      await this.sendLocalData(sinceTimestamp);
    } else {
      this.sendState = 'completed';
    }

    if (this.mode === 'unilateral_pull' || this.mode === 'bidirectional') {
      this.expectsToReceive = true;
    }

    this.checkAllDone();
  }

  private getSinceTimestampForSend(): string | null {
    if (this.mode === 'unilateral_push') {
      return null;
    }
    return getLatestUpdatedAt(this.localRecords);
  }

  private shouldSendData(): boolean {
    return this.mode === 'unilateral_push' || this.mode === 'bidirectional';
  }

  private async handleRequest(msg: SyncRequest) {
    this.mode = msg.mode;
    this.startTime = Date.now();
    this.stats = createEmptyStats();
    this.sendState = 'idle';
    this.receiveState = 'idle';
    this.receivedChunks = {
      records: new Map(),
      evidence: new Map(),
      recordsTotal: 0,
      evidenceTotal: 0,
    };

    const localData = this.onGetLocalData?.() ?? { records: [], evidence: [] };
    this.localRecords = localData.records;
    this.localEvidence = localData.evidence;

    this.emitProgress('transferring', 0, 100, '准备接收数据...');

    const needSend = msg.mode === 'unilateral_pull' || msg.mode === 'bidirectional';
    this.expectsToReceive = msg.mode === 'unilateral_push' || msg.mode === 'bidirectional';

    if (needSend) {
      this.sendState = 'sending';
      await this.sendLocalData(msg.sinceTimestamp);
    } else {
      this.sendState = 'completed';
    }

    this.checkAllDone();
  }

  private async sendLocalData(since: string | null) {
    this.emitProgress('transferring', 0, 100, '正在准备数据...');

    const recordsToSend = filterRecordsSince(this.localRecords, since);
    const evidenceToSend = filterEvidenceSince(this.localEvidence, since);

    const totalItems = recordsToSend.length + evidenceToSend.length;

    if (totalItems === 0) {
      this.emitProgress('transferring', 100, 100, '无增量数据需要传输');
      this.sendComplete(true);
      this.sendState = 'completed';
      return;
    }

    this.emitProgress('transferring', 0, totalItems, `准备传输 ${recordsToSend.length} 条记录和 ${evidenceToSend.length} 条证据`);

    const recordChunks = chunkArray(recordsToSend, CHUNK_SIZE);
    const evidenceChunks = chunkArray(evidenceToSend, CHUNK_SIZE);

    let processed = 0;

    for (let i = 0; i < recordChunks.length; i++) {
      const chunk: SyncDataChunk = {
        type: 'data',
        isRecords: true,
        items: recordChunks[i],
        chunkIndex: i,
        totalChunks: recordChunks.length,
      };
      this.connection.sendMessage(chunk);
      processed += recordChunks[i].length;
      this.emitProgress('transferring', processed, totalItems, `已发送 ${processed}/${totalItems} 项`);
      await new Promise((r) => setTimeout(r, 50));
    }

    for (let i = 0; i < evidenceChunks.length; i++) {
      const chunk: SyncDataChunk = {
        type: 'data',
        isRecords: false,
        items: evidenceChunks[i],
        chunkIndex: i,
        totalChunks: evidenceChunks.length,
      };
      this.connection.sendMessage(chunk);
      processed += evidenceChunks[i].length;
      this.emitProgress('transferring', processed, totalItems, `已发送 ${processed}/${totalItems} 项`);
      await new Promise((r) => setTimeout(r, 50));
    }

    this.sendComplete(true);
    this.sendState = 'completed';
  }

  private async handleDataChunk(msg: SyncDataChunk) {
    if (this.receiveState === 'idle') {
      this.receiveState = 'receiving';
    }

    const targetMap = msg.isRecords ? this.receivedChunks.records : this.receivedChunks.evidence;
    if (msg.isRecords) {
      this.receivedChunks.recordsTotal = msg.totalChunks;
    } else {
      this.receivedChunks.evidenceTotal = msg.totalChunks;
    }
    targetMap.set(msg.chunkIndex, msg.items);

    const totalExpected = this.receivedChunks.recordsTotal + this.receivedChunks.evidenceTotal;
    const totalReceived = this.receivedChunks.records.size + this.receivedChunks.evidence.size;

    this.emitProgress(
      'transferring',
      totalReceived,
      totalExpected,
      `接收数据块 ${totalReceived}/${totalExpected}`,
    );
  }

  private async handleComplete(msg: SyncComplete) {
    if (msg.isSender) {
      this.receiveState = 'merging';
      await this.assembleAndMergeData();
      this.receiveState = 'completed';

      const ack: SyncCompleteAck = {
        type: 'complete_ack',
        stats: { ...this.stats },
      };
      this.connection.sendMessage(ack);

      this.checkAllDone();
    }
  }

  private async handleCompleteAck(msg: SyncCompleteAck) {
    if (this.sendState === 'sending') {
      this.sendState = 'completed';
    }
    if (msg.stats) {
      this.stats.recordsAdded = Math.max(this.stats.recordsAdded, msg.stats.recordsAdded);
      this.stats.recordsUpdated = Math.max(this.stats.recordsUpdated, msg.stats.recordsUpdated);
      this.stats.recordsSkipped = Math.max(this.stats.recordsSkipped, msg.stats.recordsSkipped);
      this.stats.recordsConflicted = Math.max(this.stats.recordsConflicted, msg.stats.recordsConflicted);
      this.stats.evidenceAdded = Math.max(this.stats.evidenceAdded, msg.stats.evidenceAdded);
      this.stats.evidenceUpdated = Math.max(this.stats.evidenceUpdated, msg.stats.evidenceUpdated);
      this.stats.evidenceSkipped = Math.max(this.stats.evidenceSkipped, msg.stats.evidenceSkipped);
    }
    this.checkAllDone();
  }

  private async assembleAndMergeData() {
    this.emitProgress('merging', 0, 100, '正在合并数据...');

    const records: NoiseRecord[] = [];
    for (let i = 0; i < this.receivedChunks.recordsTotal; i++) {
      const chunk = this.receivedChunks.records.get(i) || [];
      for (const item of chunk) {
        if (validateRecord(item)) {
          records.push(item as NoiseRecord);
        }
      }
    }

    const evidence: Evidence[] = [];
    for (let i = 0; i < this.receivedChunks.evidenceTotal; i++) {
      const chunk = this.receivedChunks.evidence.get(i) || [];
      for (const item of chunk) {
        if (validateEvidence(item)) {
          evidence.push(item as Evidence);
        }
      }
    }

    const totalItems = records.length + evidence.length;
    if (totalItems === 0) {
      this.emitProgress('merging', 100, 100, '无数据需要合并');
      return;
    }

    this.emitProgress('merging', 30, 100, `接收到 ${records.length} 条记录和 ${evidence.length} 条证据`);

    const localData = this.onGetLocalData?.() ?? { records: [], evidence: [] };

    this.emitProgress('merging', 50, 100, '正在合并记录数据...');
    const recordMerge = mergeRemoteRecords(localData.records, records);

    this.emitProgress('merging', 75, 100, '正在合并证据数据...');
    const evidenceMerge = mergeRemoteEvidence(localData.evidence, evidence);

    this.stats.recordsAdded = recordMerge.stats.recordsAdded;
    this.stats.recordsUpdated = recordMerge.stats.recordsUpdated;
    this.stats.recordsSkipped = recordMerge.stats.recordsSkipped;
    this.stats.recordsConflicted = recordMerge.stats.recordsConflicted;
    this.stats.evidenceAdded = evidenceMerge.stats.evidenceAdded;
    this.stats.evidenceUpdated = evidenceMerge.stats.evidenceUpdated;
    this.stats.evidenceSkipped = evidenceMerge.stats.evidenceSkipped;

    this.emitProgress('merging', 90, 100, '正在保存合并结果...');
    await this.onApplyData?.(recordMerge.merged, evidenceMerge.merged);

    this.emitProgress('merging', 100, 100, '合并完成');
  }

  private sendComplete(isSender: boolean) {
    const completeMsg: SyncComplete = {
      type: 'complete',
      stats: { ...this.stats },
      isSender,
    };
    this.connection.sendMessage(completeMsg);
  }

  private checkAllDone() {
    const sendDone = this.sendState === 'completed';

    let receiveDone: boolean;
    if (!this.expectsToReceive) {
      receiveDone = true;
    } else {
      receiveDone = this.receiveState === 'completed';
    }

    const allDone = sendDone && receiveDone;

    if (allDone) {
      this.emitProgress('completed', 100, 100, '同步完成');
      this.onResult?.({
        success: true,
        mode: this.mode,
        stats: {
          ...this.stats,
          durationMs: Date.now() - this.startTime,
        },
      });
    }
  }

  getStats(): SyncStats {
    return { ...this.stats, durationMs: Date.now() - this.startTime };
  }
}
