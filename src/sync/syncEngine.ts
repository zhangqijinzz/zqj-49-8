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

interface ReceivedData {
  records: NoiseRecord[];
  evidence: Evidence[];
}

export class SyncEngine {
  private connection: WebRTCConnection;
  private mode: SyncMode = 'bidirectional';
  private onProgress?: ProgressCallback;
  private onResult?: ResultCallback;

  private localRecords: NoiseRecord[] = [];
  private localEvidence: Evidence[] = [];
  private remoteHandshake: SyncHandshake | null = null;

  private receivedData: ReceivedData = {
    records: [],
    evidence: [],
  };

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
  }

  async startSync(mode: SyncMode) {
    this.mode = mode;
    this.startTime = Date.now();
    this.stats = createEmptyStats();
    this.receivedData = { records: [], evidence: [] };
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

    const handshake: SyncHandshake = {
      type: 'handshake',
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
      recordCount: this.localRecords.length,
      evidenceCount: this.localEvidence.length,
      latestUpdatedAt: getLatestUpdatedAt(this.localRecords),
    };
    this.connection.sendMessage(handshake);

    this.emitProgress('negotiating', 2, 3, '等待对方响应...');

    const maxWait = 10000;
    const started = Date.now();
    while (!this.remoteHandshake && Date.now() - started < maxWait) {
      await new Promise((r) => setTimeout(r, 100));
    }

    if (!this.remoteHandshake) {
      throw new Error('等待对方响应超时');
    }

    this.emitProgress('negotiating', 3, 3, '协商完成');

    const request: SyncRequest = {
      type: 'request',
      mode,
      sinceTimestamp: mode === 'bidirectional' || mode === 'unilateral_pull'
        ? getLatestUpdatedAt(this.localRecords)
        : null,
    };
    this.connection.sendMessage(request);

    if (mode === 'unilateral_push' || mode === 'bidirectional') {
      await this.sendLocalData(request.sinceTimestamp);
    }
  }

  private async handleRequest(msg: SyncRequest) {
    this.mode = msg.mode;
    const localData = this.onGetLocalData?.() ?? { records: [], evidence: [] };
    this.localRecords = localData.records;
    this.localEvidence = localData.evidence;

    if (msg.mode === 'unilateral_pull' || msg.mode === 'bidirectional') {
      await this.sendLocalData(msg.sinceTimestamp);
    }
  }

  private async sendLocalData(since: string | null) {
    this.emitProgress('transferring', 0, 100, '正在准备数据...');

    const recordsToSend = filterRecordsSince(this.localRecords, since);
    const evidenceToSend = filterEvidenceSince(this.localEvidence, since);

    const totalItems = recordsToSend.length + evidenceToSend.length;

    if (totalItems === 0) {
      this.emitProgress('transferring', 100, 100, '无增量数据需要传输');
      this.sendComplete();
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

    this.sendComplete();
  }

  private async handleDataChunk(msg: SyncDataChunk) {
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

    if (
      this.receivedChunks.records.size >= this.receivedChunks.recordsTotal &&
      this.receivedChunks.evidence.size >= this.receivedChunks.evidenceTotal &&
      totalExpected > 0
    ) {
      await this.assembleAndMergeData();
    }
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

    this.emitProgress('merging', 30, 100, `接收到 ${records.length} 条记录和 ${evidence.length} 条证据`);

    if (this.mode === 'unilateral_pull' || this.mode === 'bidirectional') {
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
    }

    this.emitProgress('merging', 100, 100, '合并完成');
  }

  private sendComplete() {
    const finalStats: SyncStats = {
      ...this.stats,
      durationMs: Date.now() - this.startTime,
    };
    const completeMsg: SyncComplete = {
      type: 'complete',
      stats: finalStats,
    };
    this.connection.sendMessage(completeMsg);
  }

  private async handleComplete(msg: SyncComplete) {
    const finalStats: SyncStats = {
      ...this.stats,
      ...msg.stats,
      durationMs: Date.now() - this.startTime,
    };

    this.emitProgress('completed', 100, 100, '同步完成');

    this.onResult?.({
      success: true,
      mode: this.mode,
      stats: finalStats,
    });
  }

  getStats(): SyncStats {
    return { ...this.stats, durationMs: Date.now() - this.startTime };
  }
}
