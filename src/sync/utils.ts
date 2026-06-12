import type { NoiseRecord, Evidence } from '@/types';
import type { SyncStats } from './types';
import { generateShortId } from '@/utils/idUtils';

const DEVICE_ID_KEY = 'sync_device_id';
const DEVICE_NAME_KEY = 'sync_device_name';

export const CHUNK_SIZE = 50;

export const DEFAULT_WEBRTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function getDeviceId(): string {
  let deviceId = localStorage.getItem(DEVICE_ID_KEY);
  if (!deviceId) {
    deviceId = `dev_${generateShortId()}_${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_ID_KEY, deviceId);
  }
  return deviceId;
}

export function getDeviceName(): string {
  let deviceName = localStorage.getItem(DEVICE_NAME_KEY);
  if (!deviceName) {
    const randomName = `设备-${generateShortId().slice(0, 4).toUpperCase()}`;
    deviceName = randomName;
    localStorage.setItem(DEVICE_NAME_KEY, deviceName);
  }
  return deviceName;
}

export function setDeviceName(name: string): void {
  localStorage.setItem(DEVICE_NAME_KEY, name);
}

export function getLatestUpdatedAt(records: NoiseRecord[]): string | null {
  if (records.length === 0) return null;
  return records.reduce((latest, record) => {
    return record.updatedAt > latest ? record.updatedAt : latest;
  }, records[0].updatedAt);
}

export function filterRecordsSince(
  records: NoiseRecord[],
  since: string | null,
): NoiseRecord[] {
  if (!since) return records;
  return records.filter((r) => r.updatedAt > since);
}

export function filterEvidenceSince(
  evidence: Evidence[],
  since: string | null,
): Evidence[] {
  if (!since) return evidence;
  return evidence.filter((e) => e.createdAt > since);
}

export function createEmptyStats(): SyncStats {
  return {
    recordsAdded: 0,
    recordsUpdated: 0,
    recordsSkipped: 0,
    recordsConflicted: 0,
    evidenceAdded: 0,
    evidenceUpdated: 0,
    evidenceSkipped: 0,
    bytesTransferred: 0,
    durationMs: 0,
  };
}

export function chunkArray<T>(arr: T[], size: number = CHUNK_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

export function estimateBytes(obj: unknown): number {
  try {
    return new Blob([JSON.stringify(obj)]).size;
  } catch {
    return JSON.stringify(obj).length * 2;
  }
}

export interface MergeResult {
  mergedRecords: NoiseRecord[];
  mergedEvidence: Evidence[];
  stats: SyncStats;
}

export function mergeRemoteRecords(
  localRecords: NoiseRecord[],
  remoteRecords: NoiseRecord[],
): { merged: NoiseRecord[]; stats: Pick<SyncStats, 'recordsAdded' | 'recordsUpdated' | 'recordsSkipped' | 'recordsConflicted'> } {
  const localMap = new Map(localRecords.map((r) => [r.id, r]));
  const stats = {
    recordsAdded: 0,
    recordsUpdated: 0,
    recordsSkipped: 0,
    recordsConflicted: 0,
  };
  const merged: NoiseRecord[] = [...localRecords];

  for (const remote of remoteRecords) {
    const local = localMap.get(remote.id);
    if (!local) {
      merged.push(remote);
      stats.recordsAdded++;
    } else if (remote.updatedAt > local.updatedAt) {
      const idx = merged.findIndex((r) => r.id === remote.id);
      if (idx !== -1) {
        merged[idx] = remote;
        stats.recordsUpdated++;
      }
    } else if (remote.updatedAt === local.updatedAt) {
      stats.recordsSkipped++;
    } else {
      stats.recordsConflicted++;
      stats.recordsSkipped++;
    }
  }

  return { merged, stats };
}

export function mergeRemoteEvidence(
  localEvidence: Evidence[],
  remoteEvidence: Evidence[],
): { merged: Evidence[]; stats: Pick<SyncStats, 'evidenceAdded' | 'evidenceUpdated' | 'evidenceSkipped'> } {
  const localMap = new Map(localEvidence.map((e) => [e.id, e]));
  const stats = {
    evidenceAdded: 0,
    evidenceUpdated: 0,
    evidenceSkipped: 0,
  };
  const merged: Evidence[] = [...localEvidence];

  for (const remote of remoteEvidence) {
    const local = localMap.get(remote.id);
    if (!local) {
      merged.push(remote);
      stats.evidenceAdded++;
    } else if (remote.createdAt > local.createdAt) {
      const idx = merged.findIndex((e) => e.id === remote.id);
      if (idx !== -1) {
        merged[idx] = remote;
        stats.evidenceUpdated++;
      }
    } else {
      stats.evidenceSkipped++;
    }
  }

  return { merged, stats };
}

export function validateRecord(record: unknown): record is NoiseRecord {
  if (!record || typeof record !== 'object') return false;
  const r = record as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.title === 'string' &&
    typeof r.date === 'string' &&
    typeof r.startTime === 'string' &&
    typeof r.endTime === 'string' &&
    typeof r.durationMinutes === 'number' &&
    typeof r.noiseType === 'string' &&
    typeof r.intensity === 'number' &&
    typeof r.description === 'string' &&
    typeof r.location === 'string' &&
    Array.isArray(r.impactTagIds) &&
    Array.isArray(r.evidenceIds) &&
    typeof r.createdAt === 'string' &&
    typeof r.updatedAt === 'string'
  );
}

export function validateEvidence(evidence: unknown): evidence is Evidence {
  if (!evidence || typeof evidence !== 'object') return false;
  const e = evidence as Record<string, unknown>;
  return (
    typeof e.id === 'string' &&
    typeof e.recordId === 'string' &&
    (e.type === 'image' || e.type === 'audio' || e.type === 'text') &&
    typeof e.name === 'string' &&
    typeof e.dataUrl === 'string' &&
    typeof e.mimeType === 'string' &&
    typeof e.sizeKB === 'number' &&
    typeof e.createdAt === 'string'
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${minutes} 分 ${secs} 秒`;
}
