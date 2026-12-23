import { GoogleGenAI } from '@google/genai';

export interface AiProviderStatus {
  configured: boolean;
  provider: 'gemini';
  model: string;
}

export class AiProviderError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 502, code = 'AI_PROVIDER_ERROR') {
    super(message);
    this.name = 'AiProviderError';
    this.status = status;
    this.code = code;
  }
}

const DEFAULT_MODEL = process.env['MERIDIAN_AI_MODEL']?.trim() || 'gemini-helium';

const SECRET_FIELD_PATTERN =
  /password|passwd|secret|token|apikey|api_key|ciphertext|cipher_text|authtag|auth_tag|privatekey|private_key|connectionstring|connection_string|credential/i;

/**
 * Recursively strips sensitive credential fields before any object is sent to an AI provider.
 */
export function sanitizeForAiPrompt<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForAiPrompt(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_FIELD_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeForAiPrompt(v);
      }
    }
    return out as T;
  }
  return value;
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiProviderError(
      'AI provider is not configured on the server. Set GEMINI_API_KEY in Settings > Secrets to enable Meridian AI reasoning.',
      503,
      'AI_KEY_MISSING',
    );
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

export function getAiProviderStatus(): AiProviderStatus {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  return {
    configured: Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY'),
    provider: 'gemini',
    model: DEFAULT_MODEL,
  };
}

function mapProviderError(err: unknown): AiProviderError {
  if (err instanceof AiProviderError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|INVALID_ARGUMENT.*key|401/i.test(msg)) {
    return new AiProviderError(
      'The configured Gemini API key was rejected. Please verify it in Settings > Secrets.',
      400,
      'API_KEY_INVALID',
    );
  }
  if (/PERMISSION_DENIED|403/i.test(msg)) {
    return new AiProviderError(
      'Access denied by the AI provider. Please check your key permissions in Settings > Secrets.',
      403,
      'PERMISSION_DENIED',
    );
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(msg)) {
    return new AiProviderError(
      'AI provider rate limit or quota exceeded. Retry shortly or check your billing tier in Settings > Secrets.',
      429,
      'RESOURCE_EXHAUSTED',
    );
  }
  return new AiProviderError(`AI provider request failed: ${msg}`, 502, 'UPSTREAM_ERROR');
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const retryable = /503|502|500|429|timeout|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
      if (!retryable || attempt === maxRetries) break;
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    }
  }
  throw mapProviderError(lastErr);
}

export async function generateAiText(params: {
  prompt: string;
  systemInstruction: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}): Promise<{ text: string; model: string }> {
  const client = getGeminiClient();
  const interaction = await withRetry(() =>
    client.interactions.create({
      model: DEFAULT_MODEL,
      input: params.prompt,
      system_instruction: params.systemInstruction,
      generation_config: params.thinkingLevel ? { thinking_level: params.thinkingLevel } : undefined,
      store: false,
    }),
  );
  return {
    text: interaction.output_text?.trim() ?? '',
    model: DEFAULT_MODEL,
  };
}

export async function generateAiJson<T>(params: {
  prompt: string;
  systemInstruction: string;
  schema: Record<string, unknown>;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}): Promise<{ data: T; model: string }> {
  const client = getGeminiClient();
  const interaction = await withRetry(() =>
    client.interactions.create({
      model: DEFAULT_MODEL,
      input: params.prompt,
      system_instruction: params.systemInstruction,
      generation_config: params.thinkingLevel ? { thinking_level: params.thinkingLevel } : undefined,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: params.schema,
      },
    }),
  );
  const raw = interaction.output_text?.trim() ?? '{}';
  try {
    return {
      data: JSON.parse(raw) as T,
      model: DEFAULT_MODEL,
    };
  } catch {
    throw new AiProviderError('AI provider returned malformed JSON output.', 502, 'MALFORMED_JSON');
  }
}
