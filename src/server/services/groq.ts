import { buildContextPrompt, RAG_SYSTEM_PROMPT } from '../../rag/citations.ts';
import {
  correctQueryWithVocabulary,
  hasMeaningfulQueryChange,
  type RankedChunk,
} from '../../rag/retrieval.ts';

const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';

export const GROQ_MODEL = process.env.GROQ_MODEL?.trim() || 'llama-3.3-70b-versatile';
export const GROQ_FAST_MODEL = process.env.GROQ_FAST_MODEL?.trim() || 'llama-3.1-8b-instant';

const PLACEHOLDER_KEYS = new Set([
  'MY_GROQ_API_KEY',
  'YOUR_GROQ_API_KEY',
  'YOUR_KEY_HERE',
  'GROQ_API_KEY',
]);

export function getGroqApiKey(): string | null {
  const raw = (process.env.GROQ_API_KEY ?? '').trim();
  if (!raw || PLACEHOLDER_KEYS.has(raw.toUpperCase())) {
    return null;
  }
  return raw;
}

export function hasGroqApiKey(): boolean {
  return Boolean(getGroqApiKey());
}

function isQuotaOrRateLimit(status: number, bodyText: string): boolean {
  return (
    status === 429 ||
    bodyText.includes('rate_limit_exceeded') ||
    bodyText.toLowerCase().includes('rate limit')
  );
}

/**
 * Extracts text delta from a single OpenAI/Groq Server-Sent Events line.
 */
export function parseGroqSseChunk(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('data:')) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === '[DONE]') return null;
  try {
    const parsed = JSON.parse(payload) as {
      choices?: Array<{ delta?: { content?: string | null } }>;
    };
    const content = parsed.choices?.[0]?.delta?.content;
    return typeof content === 'string' && content.length > 0 ? content : null;
  } catch {
    return null;
  }
}

async function callGroqChat(
  model: string,
  messages: Array<{ role: 'system' | 'user'; content: string }>,
  options: { stream: boolean; jsonMode?: boolean; temperature?: number }
): Promise<Response> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is not configured on the server.');
  }

  const body: Record<string, unknown> = {
    model,
    messages,
    stream: options.stream,
    temperature: options.temperature ?? 0.1,
  };
  if (options.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const response = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const err = new Error(
      `Groq API error (${response.status}): ${errText.slice(0, 300) || response.statusText}`
    ) as Error & { status?: number; isRateLimit?: boolean };
    err.status = response.status;
    err.isRateLimit = isQuotaOrRateLimit(response.status, errText);
    throw err;
  }

  return response;
}

export async function groqNormalizeQueryIntent(
  rawQuestion: string,
  vocabularyHints: string[] = []
): Promise<{ resolvedQuery: string; wasCorrected: boolean }> {
  const trimmed = rawQuestion.trim();
  if (!trimmed) {
    return { resolvedQuery: trimmed, wasCorrected: false };
  }

  const hintsLine =
    vocabularyHints.length > 0
      ? `\nDocument domain terms (use ONLY if a misspelled word closely resembles one of these): ${vocabularyHints.slice(0, 75).join(', ')}`
      : '';

  try {
    const response = await callGroqChat(
      GROQ_FAST_MODEL,
      [
        {
          role: 'system',
          content:
            'You are a strict spell-checker and query intent normalizer for a document Q&A system. Return ONLY JSON with keys {"correctedQuestion": string, "hadSpellingOrIntentFix": boolean}. Fix spelling errors, typos, phonetic misspellings, and shorthand (e.g. "wat is sevrity 1 contanment sla" -> "What is the Severity 1 containment SLA?"). NEVER answer the question. NEVER change an unrelated/out-of-scope topic into a document topic. If the question is already properly spelled and clear, return it unchanged with hadSpellingOrIntentFix=false.',
        },
        {
          role: 'user',
          content: `User question: "${trimmed}"${hintsLine}`,
        },
      ],
      { stream: false, jsonMode: true, temperature: 0 }
    );

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const rawText = (data.choices?.[0]?.message?.content ?? '').trim();
    if (!rawText) {
      return correctQueryWithVocabulary(trimmed, vocabularyHints);
    }

    const parsed = JSON.parse(rawText) as {
      correctedQuestion?: string;
      hadSpellingOrIntentFix?: boolean;
    };
    const candidate = (parsed.correctedQuestion ?? '').trim();
    if (!candidate) {
      return correctQueryWithVocabulary(trimmed, vocabularyHints);
    }

    const meaningfulDiff = hasMeaningfulQueryChange(trimmed, candidate);
    return {
      resolvedQuery: meaningfulDiff ? candidate : trimmed,
      wasCorrected: Boolean(parsed.hadSpellingOrIntentFix && meaningfulDiff),
    };
  } catch (err) {
    console.warn('Groq query spell-normalization fallback to local fuzzy matcher:', err);
    return correctQueryWithVocabulary(trimmed, vocabularyHints);
  }
}

export async function groqStreamRagAnswer(
  chunks: RankedChunk[],
  question: string,
  onDelta: (deltaText: string) => void,
  interpretedQuery?: string | null
): Promise<string> {
  const prompt = buildContextPrompt(chunks, question, interpretedQuery);
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [
    { role: 'system', content: RAG_SYSTEM_PROMPT },
    { role: 'user', content: prompt },
  ];

  const runStream = async (model: string): Promise<string> => {
    const response = await callGroqChat(model, messages, { stream: true, temperature: 0.1 });
    if (!response.body) {
      throw new Error('Groq stream response body is empty.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        const piece = parseGroqSseChunk(line);
        if (piece) {
          fullText += piece;
          onDelta(piece);
        }
        newlineIdx = buffer.indexOf('\n');
      }
    }

    if (buffer.trim()) {
      const piece = parseGroqSseChunk(buffer);
      if (piece) {
        fullText += piece;
        onDelta(piece);
      }
    }

    return fullText.trim();
  };

  try {
    return await runStream(GROQ_MODEL);
  } catch (err: unknown) {
    const rateLimited = (err as { isRateLimit?: boolean })?.isRateLimit;
    if (rateLimited && GROQ_MODEL !== GROQ_FAST_MODEL) {
      return await runStream(GROQ_FAST_MODEL);
    }
    throw err;
  }
}

export async function groqGenerateRagAnswer(
  chunks: RankedChunk[],
  question: string,
  interpretedQuery?: string | null
): Promise<string> {
  const prompt = buildContextPrompt(chunks, question, interpretedQuery);
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [
    { role: 'system', content: RAG_SYSTEM_PROMPT },
    { role: 'user', content: prompt },
  ];

  const runCompletion = async (model: string): Promise<string> => {
    const response = await callGroqChat(model, messages, { stream: false, temperature: 0.1 });
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    return (data.choices?.[0]?.message?.content ?? '').trim();
  };

  try {
    return await runCompletion(GROQ_MODEL);
  } catch (err: unknown) {
    const rateLimited = (err as { isRateLimit?: boolean })?.isRateLimit;
    if (rateLimited && GROQ_MODEL !== GROQ_FAST_MODEL) {
      return await runCompletion(GROQ_FAST_MODEL);
    }
    throw err;
  }
}
