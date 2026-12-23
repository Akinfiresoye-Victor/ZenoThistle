/**
 * Shared TypeScript types for ZenoThistle Desktop, Mobile Companion, and Sync Protocol.
 */

import type { ThemeId } from './tokens';

export type ProviderId =
  | 'Gemini'
  | 'Anthropic Claude'
  | 'OpenRouter'
  | 'OpenAI'
  | 'Groq'
  | 'Ollama';

export type ThinkingLevel = 'Auto' | 'Basic' | 'Medium' | 'Expert';
export type ConnectionMode = 'api' | 'ollama';

export type ToolRiskLevel = 'read_only' | 'writes_data' | 'sends_outside';

export interface ToolCallRecord {
  id: string;
  toolName: string;
  args: Record<string, any>;
  riskLevel: ToolRiskLevel;
  status: 'pending_approval' | 'approved' | 'cancelled' | 'executed' | 'unavailable' | 'error';
  resultSummary?: string;
  resultData?: any;
  originDeviceId: string;
  executedAt: number;
}

export interface MobileAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sha256?: string;
  localUri?: string;
  extractedText?: string;
  base64?: string;
  source: 'picked' | 'camera' | 'shared' | 'tool_output' | 'synced';
  projectId?: string | null;
  threadId?: string | null;
  createdAt: number;
  updatedAt: number;
  deviceId: string;
  deleted?: boolean;
}

export interface SyncableMessage {
  id: string; // UUID primary key
  threadId: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  timestamp: string;
  createdAt: number; // ms epoch (adjusted to laptop reference clock on sync)
  updatedAt: number;
  deviceId: string;
  deleted?: boolean;
  attachments?: MobileAttachment[];
  toolCall?: ToolCallRecord;
  toolsUsed?: string[];
  tokens?: { input: number; output: number };
}

export interface SyncableThread {
  id: string; // UUID primary key
  title: string;
  model: string;
  projectId?: string | null;
  source?: 'assistant' | 'study' | 'mobile';
  createdAt: number;
  updatedAt: number;
  lastActivity: number;
  deviceId: string;
  deleted?: boolean;
  messages: SyncableMessage[];
}

export interface SyncableProject {
  id: string; // UUID
  name: string;
  description: string;
  icon: string;
  color: string;
  instructions: string;
  starred: boolean;
  archived: boolean;
  defaultModel?: string;
  createdAt: number;
  updatedAt: number;
  deviceId: string;
  deleted?: boolean;
}

export interface SyncableKnowledgeItem {
  id: string; // UUID
  projectId: string;
  name: string;
  kind: 'file' | 'snippet' | 'url';
  size: number;
  contentHash: string;
  extractedText?: string;
  localUri?: string;
  createdAt: number;
  updatedAt: number;
  deviceId: string;
  deleted?: boolean;
}

export interface SyncableMemoryLobe {
  id: string; // e.g. 'personal' | 'work' | 'projects' | 'preferences' | 'instructions'
  title: string;
  content: string;
  createdAt: number;
  updatedAt: number;
  deviceId: string;
  deleted?: boolean;
}

/**
 * Safe settings that may sync between laptop and phone.
 * API keys and secrets are NEVER included here.
 */
export interface SafeSettings {
  theme: ThemeId;
  defaultModel: string;
  thinkingLevel: ThinkingLevel;
  connectionMode: ConnectionMode;
  ollamaHost: string;
  ollamaAutoOptimize: boolean;
  syncMaxFileSizeMb: number;
  updatedAt: number;
  deviceId: string;
}

export interface DeviceApiKeys {
  Gemini: string;
  'Anthropic Claude': string;
  OpenRouter: string;
  OpenAI: string;
  Groq: string;
}

export interface PairedDevice {
  deviceId: string;
  deviceName: string;
  pairedAt: number;
  lastSyncAt: number | null;
  lastCursor: number;
  lastKnownIp?: string;
  lastKnownPort?: number;
}

export interface PairingQrPayload {
  v: 1;
  ip: string;
  port: number;
  hostname: string;
  token: string;
  pubkey: string;
  fingerprint: string;
  expiresAt: number;
}

export interface SyncChangeset {
  threads: SyncableThread[];
  messages: SyncableMessage[];
  projects: SyncableProject[];
  knowledgeItems: SyncableKnowledgeItem[];
  memoryLobes: SyncableMemoryLobe[];
  safeSettings: SafeSettings | null;
}

export interface SyncExchangeRequest {
  cursor: number;
  clockOffsetMs: number;
  batchIndex: number;
  changes: SyncChangeset;
}

export interface SyncExchangeResponse {
  ok: boolean;
  newCursor: number;
  serverTimeMs: number;
  hasMore: boolean;
  batchIndex: number;
  changes: SyncChangeset;
  skippedLargeFiles: { id: string; name: string; sizeBytes: number; reason: string }[];
  filesToPull: { id: string; name: string; sizeBytes: number; sha256: string; projectId?: string }[];
  filesToPush: { id: string; name: string; sizeBytes: number; sha256: string }[];
}

export interface SyncBatchResult {
  ok: boolean;
  error?: string;
  clientIsolationHint?: boolean;
  threadsSynced: number;
  messagesSynced: number;
  projectsSynced: number;
  memoryLobesSynced: number;
  filesTransferred: number;
  skippedLargeFiles: { id: string; name: string; sizeBytes: number; reason: string }[];
  completedAt: number;
  newCursor: number;
}

export interface UpdateManifest {
  version: string;
  buildNumber: number;
  apkFilename: string;
  sha256: string;
  size: number;
  releaseNotes: string;
  publishedAt?: string;
}
