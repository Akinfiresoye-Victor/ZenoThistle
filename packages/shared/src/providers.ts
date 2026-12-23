/**
 * Shared Provider Routing & Function-Calling Adapter for ZenoThistle.
 * Supports Gemini, Anthropic Claude, OpenRouter, OpenAI, Groq, and local Ollama.
 */

import type { DeviceApiKeys, ProviderId } from './types';

export const PROVIDER_MODELS: Record<Exclude<ProviderId, 'Ollama'>, string[]> = {
  Gemini: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
  'Anthropic Claude': [
    'claude-3-5-sonnet-20241022',
    'claude-3-5-haiku-20241022',
    'claude-3-opus-20240229',
  ],
  OpenRouter: [
    'openrouter/google/gemini-2.5-flash',
    'openrouter/anthropic/claude-3.5-sonnet',
    'openrouter/meta-llama/llama-3.3-70b-instruct',
  ],
  OpenAI: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
  Groq: ['llama-3.3-70b-versatile', 'mixtral-8x7b-32768'],
};

export interface ToolSchemaForModel {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
  };
}

export interface ChatTurnMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  imageBase64?: string;
  imageMimeType?: string;
  toolCallId?: string;
  toolName?: string;
}

export interface ModelToolCallRequest {
  id: string;
  name: string;
  args: Record<string, any>;
}

export interface ProviderChatResponse {
  text: string;
  toolCalls: ModelToolCallRequest[];
  toolCallingSupported: boolean;
  toolNotice?: string;
  tokens?: { input: number; output: number };
}

export function sanitizeApiKey(raw: string | undefined | null): string {
  let k = String(raw || '').trim();
  // Strip accidental surrounding quotes
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    k = k.slice(1, -1).trim();
  }
  // Strip accidental "Bearer " prefix
  if (/^bearer\s+/i.test(k)) {
    k = k.replace(/^bearer\s+/i, '').trim();
  }
  // Strip accidental ENV_VAR= prefix (e.g. GEMINI_API_KEY=AIza...)
  if (/^[A-Z0-9_]+_API_KEY\s*=/i.test(k)) {
    k = k.replace(/^[A-Z0-9_]+_API_KEY\s*=\s*/i, '').trim();
    if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
      k = k.slice(1, -1).trim();
    }
  }
  // Remove any stray internal newlines/carriage returns
  return k.replace(/[\r\n]+/g, '');
}

export function normalizeModelId(model: string | undefined | null): string {
  const m = String(model || '').trim();
  if (!m || m.toLowerCase() === 'auto') {
    return 'gemini-3.5-flash-lite';
  }
  return m;
}

export function detectProvider(model: string): ProviderId {
  const m = normalizeModelId(model).toLowerCase();
  if (m.startsWith('ollama:')) return 'Ollama';
  if (m.startsWith('claude-')) return 'Anthropic Claude';
  if (m.startsWith('openrouter/')) return 'OpenRouter';
  if (m.startsWith('gpt-') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4')) {
    return 'OpenAI';
  }
  if (m.includes('versatile') || m.includes('mixtral') || m.startsWith('groq/')) {
    return 'Groq';
  }
  return 'Gemini';
}

/**
 * Determine whether a model supports function calling / tool use.
 * Small local Ollama models (e.g., <3B, phi, tinydolphin, or unknown older tags)
 * often reject or hallucinate tool calls; we detect known tool-capable families.
 */
export function supportsToolCalling(model: string): boolean {
  const provider = detectProvider(model);
  if (provider !== 'Ollama') {
    // Cloud providers (Gemini, Claude, OpenAI, OpenRouter, Groq) support tools
    // except reasoning-only o1/o3-mini edge cases.
    return !model.toLowerCase().startsWith('o3-mini');
  }
  const tag = model.replace(/^ollama:/i, '').toLowerCase();
  const toolCapableFamilies = [
    'llama3.1',
    'llama3.2',
    'llama3.3',
    'qwen2.5',
    'qwen3',
    'mistral',
    'mixtral',
    'command-r',
    'firefunction',
    'hermes',
    'gemma3',
  ];
  const isTiny = /:(0\.5b|1b|1\.5b|2b)\b/.test(tag) || tag.includes('tiny');
  if (isTiny) return false;
  return toolCapableFamilies.some((fam) => tag.includes(fam));
}

export function supportsVision(model: string): boolean {
  const m = model.toLowerCase();
  if (m.includes('gemini')) return true;
  if (m.includes('claude-3')) return true;
  if (m.includes('gpt-4o')) return true;
  if (m.includes('llava') || m.includes('vision') || m.includes('qwen2.5vl') || m.includes('gemma3')) {
    return true;
  }
  return false;
}

export async function testProviderApiKey(
  provider: Exclude<ProviderId, 'Ollama'>,
  rawKey: string,
  fetchImpl?: typeof fetch
): Promise<{ ok: boolean; message: string }> {
  const fetchFn = fetchImpl || fetch;
  const apiKey = sanitizeApiKey(rawKey);
  if (!apiKey) {
    return { ok: false, message: `Enter a ${provider} API key first.` };
  }

  try {
    if (provider === 'Gemini') {
      const res = await fetchFn(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
      );
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          message: data?.error?.message || `Gemini rejected key (HTTP ${res.status})`,
        };
      }
      return { ok: true, message: 'Gemini API key is valid.' };
    }

    if (provider === 'Anthropic Claude') {
      const res = await fetchFn('https://api.anthropic.com/v1/models', {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          message: data?.error?.message || `Anthropic rejected key (HTTP ${res.status})`,
        };
      }
      return { ok: true, message: 'Anthropic API key is valid.' };
    }

    const urlMap: Record<'OpenAI' | 'OpenRouter' | 'Groq', string> = {
      OpenAI: 'https://api.openai.com/v1/models',
      OpenRouter: 'https://openrouter.ai/api/v1/models',
      Groq: 'https://api.groq.com/openai/v1/models',
    };
    const res = await fetchFn(urlMap[provider], {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        message: data?.error?.message || `${provider} rejected key (HTTP ${res.status})`,
      };
    }
    return { ok: true, message: `${provider} API key is valid.` };
  } catch (err: any) {
    return { ok: false, message: err?.message || `Could not reach ${provider}.` };
  }
}

export async function callProviderChat(params: {
  model: string;
  messages: ChatTurnMessage[];
  apiKeys: DeviceApiKeys;
  ollamaHost?: string;
  tools?: ToolSchemaForModel[];
  systemPrompt?: string;
  fetchImpl?: typeof fetch;
}): Promise<ProviderChatResponse> {
  const fetchFn = params.fetchImpl || fetch;
  const resolvedModel = normalizeModelId(params.model);
  const provider = detectProvider(resolvedModel);
  const canUseTools = Boolean(params.tools?.length) && supportsToolCalling(resolvedModel);
  const activeTools = canUseTools ? params.tools! : [];
  const toolNotice =
    Boolean(params.tools?.length) && !canUseTools
      ? `Model "${resolvedModel}" does not support tool calling; running in plain chat mode.`
      : undefined;

  if (provider === 'Gemini') {
    const apiKey = sanitizeApiKey(params.apiKeys.Gemini);
    if (!apiKey) throw new Error('Gemini API key is not configured on this device.');
    return callGemini(resolvedModel, apiKey, params.messages, activeTools, params.systemPrompt, toolNotice, fetchFn);
  }

  if (provider === 'Anthropic Claude') {
    const apiKey = sanitizeApiKey(params.apiKeys['Anthropic Claude']);
    if (!apiKey) throw new Error('Anthropic Claude API key is not configured on this device.');
    return callAnthropic(resolvedModel, apiKey, params.messages, activeTools, params.systemPrompt, toolNotice, fetchFn);
  }

  if (provider === 'Ollama') {
    const host = (params.ollamaHost || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    const modelName = resolvedModel.replace(/^ollama:/i, '');
    return callOllama(modelName, host, params.messages, activeTools, params.systemPrompt, toolNotice, fetchFn);
  }

  // OpenAI, OpenRouter, Groq all use OpenAI-compatible chat/completions
  const endpointMap: Record<'OpenAI' | 'OpenRouter' | 'Groq', { url: string; key: string }> = {
    OpenAI: { url: 'https://api.openai.com/v1/chat/completions', key: sanitizeApiKey(params.apiKeys.OpenAI) },
    OpenRouter: {
      url: 'https://openrouter.ai/api/v1/chat/completions',
      key: sanitizeApiKey(params.apiKeys.OpenRouter),
    },
    Groq: {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: sanitizeApiKey(params.apiKeys.Groq),
    },
  };
  const cfg = endpointMap[provider];
  if (!cfg.key) throw new Error(`${provider} API key is not configured on this device.`);
  const cleanModel = provider === 'OpenRouter' ? resolvedModel.replace(/^openrouter\//i, '') : resolvedModel;
  return callOpenAiCompat(
    cfg.url,
    cfg.key,
    cleanModel,
    params.messages,
    activeTools,
    params.systemPrompt,
    toolNotice,
    fetchFn
  );
}

const GEMINI_FALLBACK_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
];

async function callGemini(
  model: string,
  apiKey: string,
  messages: ChatTurnMessage[],
  tools: ToolSchemaForModel[],
  systemPrompt: string | undefined,
  toolNotice: string | undefined,
  fetchFn: typeof fetch
): Promise<ProviderChatResponse> {
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const parts: any[] = [];
      if (m.content) parts.push({ text: m.content });
      if (m.imageBase64) {
        parts.push({
          inlineData: {
            mimeType: m.imageMimeType || 'image/jpeg',
            data: m.imageBase64,
          },
        });
      }
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: parts.length ? parts : [{ text: ' ' }],
      };
    });

  const body: any = { contents };
  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }
  if (tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      },
    ];
  }

  const candidates = [model, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== model)];
  let data: any = {};
  let lastStatus = 0;

  for (let i = 0; i < candidates.length; i++) {
    const candidateModel = candidates[i];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    data = await res.json().catch(() => ({}));
    lastStatus = res.status;
    if (res.ok) {
      break;
    }
    const errMsg = String(data?.error?.message || '');
    const isModelNotFound =
      res.status === 404 ||
      data?.error?.status === 'NOT_FOUND' ||
      /not found|not supported for generateContent/i.test(errMsg);
    if (isModelNotFound && i + 1 < candidates.length) {
      continue;
    }
    if (/api[_ ]?key.*not valid|api_key_invalid/i.test(errMsg)) {
      throw new Error(
        `Gemini rejected the API key for ${candidateModel}: ${errMsg}. Check Settings → API keys and test your key.`
      );
    }
    throw new Error(errMsg || `Gemini request failed (HTTP ${lastStatus})`);
  }

  const candidate = data?.candidates?.[0];
  const parts: any[] = candidate?.content?.parts || [];
  let text = '';
  const toolCalls: ModelToolCallRequest[] = [];
  for (const part of parts) {
    if (typeof part.text === 'string') text += part.text;
    if (part.functionCall) {
      toolCalls.push({
        id: `fc-${Date.now()}-${toolCalls.length}`,
        name: part.functionCall.name,
        args: part.functionCall.args || {},
      });
    }
  }
  return {
    text: text.trim(),
    toolCalls,
    toolCallingSupported: tools.length > 0,
    toolNotice,
    tokens: data?.usageMetadata
      ? {
          input: data.usageMetadata.promptTokenCount || 0,
          output: data.usageMetadata.candidatesTokenCount || 0,
        }
      : undefined,
  };
}

async function callAnthropic(
  model: string,
  apiKey: string,
  messages: ChatTurnMessage[],
  tools: ToolSchemaForModel[],
  systemPrompt: string | undefined,
  toolNotice: string | undefined,
  fetchFn: typeof fetch
): Promise<ProviderChatResponse> {
  const body: any = {
    model,
    max_tokens: 4096,
    messages: messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.imageBase64
          ? [
              { type: 'text', text: m.content || ' ' },
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: m.imageMimeType || 'image/jpeg',
                  data: m.imageBase64,
                },
              },
            ]
          : m.content,
      })),
  };
  if (systemPrompt) body.system = systemPrompt;
  if (tools.length > 0) {
    body.tools = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));
  }

  const res = await fetchFn('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Claude request failed (HTTP ${res.status})`);
  }

  let text = '';
  const toolCalls: ModelToolCallRequest[] = [];
  for (const block of data?.content || []) {
    if (block.type === 'text') text += block.text || '';
    if (block.type === 'tool_use') {
      toolCalls.push({
        id: block.id || `tu-${Date.now()}`,
        name: block.name,
        args: block.input || {},
      });
    }
  }
  return {
    text: text.trim(),
    toolCalls,
    toolCallingSupported: tools.length > 0,
    toolNotice,
    tokens: data?.usage
      ? { input: data.usage.input_tokens || 0, output: data.usage.output_tokens || 0 }
      : undefined,
  };
}

async function callOpenAiCompat(
  url: string,
  apiKey: string,
  model: string,
  messages: ChatTurnMessage[],
  tools: ToolSchemaForModel[],
  systemPrompt: string | undefined,
  toolNotice: string | undefined,
  fetchFn: typeof fetch
): Promise<ProviderChatResponse> {
  const formattedMessages: any[] = [];
  if (systemPrompt) formattedMessages.push({ role: 'system', content: systemPrompt });
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.imageBase64) {
      formattedMessages.push({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: [
          { type: 'text', text: m.content || ' ' },
          {
            type: 'image_url',
            image_url: { url: `data:${m.imageMimeType || 'image/jpeg'};base64,${m.imageBase64}` },
          },
        ],
      });
    } else {
      formattedMessages.push({
        role: m.role === 'tool' ? 'user' : m.role,
        content: m.content,
      });
    }
  }

  const body: any = { model, messages: formattedMessages };
  if (tools.length > 0) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
  }

  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Provider request failed (HTTP ${res.status})`);
  }

  const choice = data?.choices?.[0]?.message || {};
  const toolCalls: ModelToolCallRequest[] = (choice.tool_calls || []).map((tc: any) => {
    let parsedArgs: Record<string, any> = {};
    try {
      parsedArgs = typeof tc.function?.arguments === 'string'
        ? JSON.parse(tc.function.arguments || '{}')
        : tc.function?.arguments || {};
    } catch {
      parsedArgs = {};
    }
    return {
      id: tc.id || `tc-${Date.now()}`,
      name: tc.function?.name || '',
      args: parsedArgs,
    };
  });

  return {
    text: String(choice.content || '').trim(),
    toolCalls,
    toolCallingSupported: tools.length > 0,
    toolNotice,
    tokens: data?.usage
      ? { input: data.usage.prompt_tokens || 0, output: data.usage.completion_tokens || 0 }
      : undefined,
  };
}

async function callOllama(
  model: string,
  host: string,
  messages: ChatTurnMessage[],
  tools: ToolSchemaForModel[],
  systemPrompt: string | undefined,
  toolNotice: string | undefined,
  fetchFn: typeof fetch
): Promise<ProviderChatResponse> {
  const formatted: any[] = [];
  if (systemPrompt) formatted.push({ role: 'system', content: systemPrompt });
  for (const m of messages) {
    if (m.role === 'system') continue;
    const msg: any = { role: m.role === 'tool' ? 'user' : m.role, content: m.content };
    if (m.imageBase64) msg.images = [m.imageBase64];
    formatted.push(msg);
  }

  const body: any = { model, messages: formatted, stream: false };
  if (tools.length > 0) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
  }

  const res = await fetchFn(`${host}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Ollama request failed (HTTP ${res.status})`);
  }

  const msg = data?.message || {};
  const toolCalls: ModelToolCallRequest[] = (msg.tool_calls || []).map((tc: any, idx: number) => ({
    id: `otc-${Date.now()}-${idx}`,
    name: tc.function?.name || '',
    args: tc.function?.arguments || {},
  }));

  return {
    text: String(msg.content || '').trim(),
    toolCalls,
    toolCallingSupported: tools.length > 0,
    toolNotice,
  };
}
