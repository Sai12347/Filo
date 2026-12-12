import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { buildContextPrompt, RAG_SYSTEM_PROMPT } from '../../rag/citations.ts';
import {
  correctQueryWithVocabulary,
  hasMeaningfulQueryChange,
  queryLikelyNeedsSpellCheck,
  type RankedChunk,
} from '../../rag/retrieval.ts';

let cachedClient: GoogleGenAI | null = null;
const queryEmbeddingCache = new Map<string, number[]>();
const MAX_QUERY_EMBED_CACHE = 128;

function getGenAI(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export const EMBEDDING_MODEL = 'gemini-embedding-2';
export const EMBEDDING_DIMENSIONS = 1536;
export const GENERATION_MODEL = 'gemini-4-hydrogen';
export const LITE_MODEL = 'gemini-3.1-flash-lite';

function isQuotaExceededError(error: unknown): boolean {
  const status = (error as { status?: number })?.status;
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return status === 429 || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota');
}

function isTransientUnavailableError(error: unknown): boolean {
  const status = (error as { status?: number })?.status;
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    status === 503 ||
    status === 500 ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('Service Unavailable')
  );
}

function isFallbackEligibleError(error: unknown): boolean {
  return isQuotaExceededError(error) || isTransientUnavailableError(error);
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error: unknown) {
      lastError = error;
      const status = (error as { status?: number })?.status;
      if (status === 400 || status === 401 || status === 403 || status === 404 || isQuotaExceededError(error)) {
        throw error;
      }
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 400 * Math.pow(2, attempt - 1)));
      }
    }
  }
  throw lastError;
}

/**
 * Generates 1536-dimensional embeddings using Gemini Embedding 2.
 * Each text is embedded individually (in bounded parallel batches) because
 * gemini-embedding-2 treats an array in `contents` as multimodal parts of one item.
 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = getGenAI();
  const vectors: number[][] = new Array(texts.length);
  let concurrency = 16;

  for (let i = 0; i < texts.length; ) {
    const batchSize = Math.min(concurrency, texts.length - i);
    const slice = texts.slice(i, i + batchSize);
    try {
      const batchVectors = await Promise.all(
        slice.map(async (text) => {
          const result = await withRetry(() =>
            ai.models.embedContent({
              model: EMBEDDING_MODEL,
              contents: text,
              config: {
                outputDimensionality: EMBEDDING_DIMENSIONS,
              },
            })
          );
          const emb = result.embeddings?.[0];
          if (!emb?.values || emb.values.length !== EMBEDDING_DIMENSIONS) {
            throw new Error(
              `Unexpected embedding dimension: expected ${EMBEDDING_DIMENSIONS}, received ${emb?.values?.length ?? 0}.`
            );
          }
          return emb.values;
        })
      );
      batchVectors.forEach((vec, offset) => {
        vectors[i + offset] = vec;
      });
      i += batchSize;
    } catch (error: unknown) {
      if (isQuotaExceededError(error) && concurrency > 4) {
        concurrency = 4;
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }
      throw error;
    }
  }

  return vectors;
}

export async function embedQuery(text: string): Promise<number[]> {
  const key = text.trim().toLowerCase();
  const cached = queryEmbeddingCache.get(key);
  if (cached) {
    // Refresh LRU order
    queryEmbeddingCache.delete(key);
    queryEmbeddingCache.set(key, cached);
    return cached;
  }
  const [vector] = await embedTexts([text]);
  if (queryEmbeddingCache.size >= MAX_QUERY_EMBED_CACHE) {
    const oldestKey = queryEmbeddingCache.keys().next().value;
    if (oldestKey !== undefined) {
      queryEmbeddingCache.delete(oldestKey);
    }
  }
  queryEmbeddingCache.set(key, vector);
  return vector;
}

export interface MultimodalImagePart {
  citationIndex: number;
  filename: string;
  mimeType: string;
  data: string; // base64
}

/**
 * Generates a 1536-dimensional multimodal embedding combining image pixels and visual/OCR text
 * using Gemini Embedding 2 so text queries retrieve matching images in the shared vector space.
 */
export async function embedMultimodalImage(
  buffer: Buffer,
  mimeType: string,
  captionText: string
): Promise<number[]> {
  const ai = getGenAI();
  try {
    const result = await withRetry(() =>
      ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: [
          {
            inlineData: {
              data: buffer.toString('base64'),
              mimeType,
            },
          },
          captionText,
        ],
        config: {
          outputDimensionality: EMBEDDING_DIMENSIONS,
        },
      })
    );
    const emb = result.embeddings?.[0];
    if (emb?.values && emb.values.length === EMBEDDING_DIMENSIONS) {
      return emb.values;
    }
  } catch (err) {
    console.warn('Multimodal image embedding fallback to caption text embedding:', err);
  }
  const [textVector] = await embedTexts([captionText]);
  return textVector;
}

/**
 * Uses Gemini Vision (gemini-3.1-flash-lite) to extract a rich visual summary, layout/objects,
 * and verbatim OCR text from an uploaded image so it is searchable and citable.
 */
export async function analyzeImageForIndex(
  buffer: Buffer,
  mimeType: string,
  filename: string
): Promise<string> {
  const fallback = `IMAGE VISUAL & OCR INDEX — ${filename}\nUploaded image file (${mimeType}, ${Math.max(1, Math.round(buffer.length / 1024))} KB).`;
  if (!process.env.GEMINI_API_KEY) {
    return fallback;
  }

  try {
    const ai = getGenAI();
    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model: LITE_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: buffer.toString('base64'),
                },
              },
              {
                text: `Analyze this uploaded image ("${filename}") for a document & image retrieval index. Output plain text with:\n1. Title / Subject: concise title of what the image shows.\n2. Visual Description: key objects, diagrams, charts, colors, layout, people/scenes, and relationships.\n3. Extracted Text (OCR): transcribe all readable text, headings, numbers, labels, tables, and captions verbatim. If there is no text, write "None".\n4. Keywords: 8-12 concise search keywords describing the image.`,
              },
            ],
          },
          config: {
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.MINIMAL,
            },
          },
        }),
      2
    );

    const analyzed = (response.text ?? '').trim();
    if (!analyzed) return fallback;
    return `IMAGE VISUAL & OCR INDEX — ${filename}\n${analyzed}`;
  } catch (err) {
    console.warn('Gemini Vision image indexing fallback:', err);
    return fallback;
  }
}

/**
 * Normalizes spelling errors, typos, phonetic misspellings, and shorthand into the user's
 * nearest intended meaning without altering out-of-scope topics into in-scope ones.
 */
export async function normalizeQueryIntent(
  rawQuestion: string,
  vocabularyHints: string[] = []
): Promise<{ resolvedQuery: string; wasCorrected: boolean }> {
  const trimmed = rawQuestion.trim();
  if (!trimmed) {
    return { resolvedQuery: trimmed, wasCorrected: false };
  }

  // Fast path: skip the extra LLM round-trip when every token is clean standard English
  // or an exact match in the indexed document vocabulary.
  if (!queryLikelyNeedsSpellCheck(trimmed, vocabularyHints)) {
    return { resolvedQuery: trimmed, wasCorrected: false };
  }

  if (!process.env.GEMINI_API_KEY) {
    return correctQueryWithVocabulary(trimmed, vocabularyHints);
  }

  try {
    const ai = getGenAI();
    const hintsLine =
      vocabularyHints.length > 0
        ? `\nDocument domain terms (use ONLY if a misspelled word closely resembles one of these): ${vocabularyHints.slice(0, 75).join(', ')}`
        : '';

    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model: LITE_MODEL,
          contents: `User question: "${trimmed}"${hintsLine}`,
          config: {
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.MINIMAL,
            },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                correctedQuestion: {
                  type: Type.STRING,
                  description:
                    'The question with spelling mistakes, typos, phonetic misspellings, or shorthand fixed to its nearest clear English meaning, or the exact original question if already clear.',
                },
                hadSpellingOrIntentFix: {
                  type: Type.BOOLEAN,
                  description:
                    'True only if spelling mistakes, typos, or unclear shorthand were actually fixed.',
                },
              },
              required: ['correctedQuestion', 'hadSpellingOrIntentFix'],
            },
            systemInstruction:
              'You are a strict spell-checker and query intent normalizer for a document Q&A system. Fix spelling errors, typos, phonetic misspellings, and shorthand (e.g. "wat is sevrity 1 contanment sla" -> "What is the Severity 1 containment SLA?"). NEVER answer the question. NEVER change an unrelated/out-of-scope topic into a document topic (e.g. "choclate soufle recpe" must become "chocolate souffle recipe"). If the question is already properly spelled and clear, return it unchanged with hadSpellingOrIntentFix=false.',
          },
        }),
      2
    );

    const rawText = (response.text ?? '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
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
    console.warn('Query spell-normalization fallback to local fuzzy matcher:', err);
    return correctQueryWithVocabulary(trimmed, vocabularyHints);
  }
}

function buildGenerationContents(
  prompt: string,
  imageParts?: MultimodalImagePart[]
): string | { parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> } {
  if (!imageParts || imageParts.length === 0) {
    return prompt;
  }
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  for (const img of imageParts.slice(0, 3)) {
    parts.push({ text: `Visual source [${img.citationIndex}] (${img.filename}):` });
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data,
      },
    });
  }
  parts.push({ text: prompt });
  return { parts };
}

export async function streamRagAnswer(
  chunks: RankedChunk[],
  question: string,
  onDelta: (deltaText: string) => void,
  interpretedQuery?: string | null,
  imageParts?: MultimodalImagePart[]
): Promise<string> {
  const ai = getGenAI();
  const prompt = buildContextPrompt(chunks, question, interpretedQuery);
  const contents = buildGenerationContents(prompt, imageParts);

  const runStreamWithModel = async (model: string, maxAttempts: number): Promise<string> => {
    const thinkingLevel = model === LITE_MODEL ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
    const stream = await withRetry(
      () =>
        ai.models.generateContentStream({
          model,
          contents,
          config: {
            systemInstruction: RAG_SYSTEM_PROMPT,
            thinkingConfig: { thinkingLevel },
          },
        }),
      maxAttempts
    );

    let fullText = '';
    for await (const chunk of stream) {
      const piece = chunk.text ?? '';
      if (piece) {
        fullText += piece;
        onDelta(piece);
      }
    }
    return fullText.trim();
  };

  try {
    return await runStreamWithModel(GENERATION_MODEL, 1);
  } catch (err) {
    if (isFallbackEligibleError(err)) {
      return await runStreamWithModel(LITE_MODEL, 2);
    }
    throw err;
  }
}

export async function generateRagAnswer(
  chunks: RankedChunk[],
  question: string,
  interpretedQuery?: string | null,
  imageParts?: MultimodalImagePart[]
): Promise<string> {
  const ai = getGenAI();
  const prompt = buildContextPrompt(chunks, question, interpretedQuery);
  const contents = buildGenerationContents(prompt, imageParts);

  const runWithModel = async (model: string, maxAttempts: number): Promise<string> => {
    const thinkingLevel = model === LITE_MODEL ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction: RAG_SYSTEM_PROMPT,
            thinkingConfig: { thinkingLevel },
          },
        }),
      maxAttempts
    );
    return (response.text ?? '').trim();
  };

  try {
    return await runWithModel(GENERATION_MODEL, 1);
  } catch (err) {
    if (isFallbackEligibleError(err)) {
      return await runWithModel(LITE_MODEL, 2);
    }
    throw err;
  }
}
