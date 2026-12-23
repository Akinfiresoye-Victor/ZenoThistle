/**
 * Shared Sync Engine helpers: clock skew adjustment, message union merge,
 * last-write-wins (LWW) conflict resolution, and chunked transfer framing.
 */

import type {
  SafeSettings,
  SyncChangeset,
  SyncableKnowledgeItem,
  SyncableMemoryLobe,
  SyncableMessage,
  SyncableProject,
  SyncableThread,
} from './types';

export const DEFAULT_MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
export const DEFAULT_CHUNK_SIZE_BYTES = 256 * 1024; // 256 KB

/**
 * Compute clock offset (serverMs - clientMidpointMs) during handshake
 * so mobile timestamps can be normalized to laptop reference time.
 */
export function computeClockOffsetMs(
  clientSentMs: number,
  clientRecvMs: number,
  serverTimeMs: number
): number {
  const midpoint = (clientSentMs + clientRecvMs) / 2;
  return Math.round(serverTimeMs - midpoint);
}

/**
 * Adjust a local timestamp into laptop reference time.
 */
export function adjustTimestampMs(localMs: number, clockOffsetMs: number): number {
  return localMs + clockOffsetMs;
}

/**
 * Append-only union merge for messages keyed by UUID.
 */
export function mergeMessagesUnion(
  local: SyncableMessage[],
  incoming: SyncableMessage[]
): SyncableMessage[] {
  const byId = new Map<string, SyncableMessage>();
  for (const m of local) {
    byId.set(m.id, m);
  }
  for (const m of incoming) {
    const existing = byId.get(m.id);
    if (!existing) {
      byId.set(m.id, m);
    } else if (m.deleted && !existing.deleted && m.updatedAt >= existing.updatedAt) {
      byId.set(m.id, m);
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Generic Last-Write-Wins (LWW) merge by updatedAt with deterministic deviceId tie-breaker.
 */
export function mergeRecordLww<T extends { id: string; updatedAt: number; deviceId: string }>(
  local: T[],
  incoming: T[]
): T[] {
  const byId = new Map<string, T>();
  for (const item of local) byId.set(item.id, item);
  for (const inc of incoming) {
    const cur = byId.get(inc.id);
    if (!cur) {
      byId.set(inc.id, inc);
      continue;
    }
    if (
      inc.updatedAt > cur.updatedAt ||
      (inc.updatedAt === cur.updatedAt && inc.deviceId > cur.deviceId)
    ) {
      byId.set(inc.id, inc);
    }
  }
  return Array.from(byId.values());
}

/**
 * Merge full changesets on the client side after receiving a server batch.
 */
export function mergeSyncChangesets(
  local: {
    threads: SyncableThread[];
    projects: SyncableProject[];
    knowledgeItems: SyncableKnowledgeItem[];
    memoryLobes: SyncableMemoryLobe[];
    safeSettings: SafeSettings | null;
  },
  incoming: SyncChangeset
) {
  // Merge thread metadata with LWW, then union-merge messages inside each thread.
  const threadMetaMap = new Map<string, SyncableThread>();
  for (const t of local.threads) threadMetaMap.set(t.id, t);
  for (const inc of incoming.threads) {
    const cur = threadMetaMap.get(inc.id);
    if (!cur) {
      threadMetaMap.set(inc.id, { ...inc, messages: [...(inc.messages || [])] });
    } else {
      const winner =
        inc.updatedAt > cur.updatedAt ||
        (inc.updatedAt === cur.updatedAt && inc.deviceId > cur.deviceId)
          ? inc
          : cur;
      threadMetaMap.set(inc.id, {
        ...winner,
        messages: mergeMessagesUnion(cur.messages || [], inc.messages || []),
      });
    }
  }

  // Also attach any standalone incoming messages to their parent thread
  if (incoming.messages.length > 0) {
    const byThread = new Map<string, SyncableMessage[]>();
    for (const m of incoming.messages) {
      const arr = byThread.get(m.threadId) || [];
      arr.push(m);
      byThread.set(m.threadId, arr);
    }
    for (const [threadId, msgs] of byThread.entries()) {
      const thread = threadMetaMap.get(threadId);
      if (thread) {
        thread.messages = mergeMessagesUnion(thread.messages, msgs);
      }
    }
  }

  const projects = mergeRecordLww(local.projects, incoming.projects);
  const knowledgeItems = mergeRecordLww(local.knowledgeItems, incoming.knowledgeItems);
  const memoryLobes = mergeRecordLww(local.memoryLobes, incoming.memoryLobes);

  let safeSettings = local.safeSettings;
  if (incoming.safeSettings) {
    if (
      !safeSettings ||
      incoming.safeSettings.updatedAt > safeSettings.updatedAt ||
      (incoming.safeSettings.updatedAt === safeSettings.updatedAt &&
        incoming.safeSettings.deviceId > safeSettings.deviceId)
    ) {
      safeSettings = incoming.safeSettings;
    }
  }

  return {
    threads: Array.from(threadMetaMap.values()).sort((a, b) => b.lastActivity - a.lastActivity),
    projects,
    knowledgeItems,
    memoryLobes,
    safeSettings,
  };
}

/**
 * Split a Uint8Array into fixed-size chunks for resumable chunked upload/download.
 */
export function splitIntoChunks(
  data: Uint8Array,
  chunkSize: number = DEFAULT_CHUNK_SIZE_BYTES
): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    chunks.push(data.slice(offset, Math.min(offset + chunkSize, data.length)));
  }
  return chunks;
}
