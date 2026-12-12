import type {
  AskRequest,
  AskResponse,
  ConversationRecord,
  DocumentPageRecord,
  DocumentRecord,
  DocumentStatus,
  EvalCase,
  EvalResult,
  MessageRecord,
} from '../rag/types';

export interface ApiClientConfig {
  isAuthenticated: boolean;
  getIdToken: () => Promise<string | null>;
  sandboxSessionId: string;
}

export interface StreamCallbacks {
  onMeta?: (meta: {
    conversationId: number;
    conversationTitle: string;
    userMessage: MessageRecord;
    retrievedCount: number;
    interpretedQuery?: string | null;
  }) => void;
  onDelta?: (deltaText: string) => void;
  onDone?: (payload: AskResponse) => void;
  onError?: (errorMessage: string) => void;
}

async function buildHeaders(
  cfg: ApiClientConfig,
  extra?: Record<string, string>
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extra };
  if (cfg.isAuthenticated) {
    const token = await cfg.getIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } else {
    headers['X-Sandbox-Session'] = cfg.sandboxSessionId;
  }
  return headers;
}

function resolvePythonApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_PYTHON_API_URL ?? '').trim().replace(/\/+$/, '');
  if (!raw || !/^https?:\/\//i.test(raw)) {
    return '';
  }
  try {
    const parsed = new URL(raw);
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

const PYTHON_API_URL = resolvePythonApiBaseUrl();

function apiPrefix(cfg: ApiClientConfig): string {
  const pathPrefix = cfg.isAuthenticated ? '/api' : '/api/demo';
  return PYTHON_API_URL ? `${PYTHON_API_URL}${pathPrefix}` : pathPrefix;
}

async function parseError(res: Response): Promise<string> {
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      const data = await res.json();
      if (typeof data?.error === 'string' && data.error) return data.error;
    } catch {
      // ignore JSON parse failure
    }
  }
  return `Request failed (${res.status})`;
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  if (!contentType.includes('application/json') && rawText.trimStart().startsWith('<')) {
    throw new Error('Backend API returned HTML instead of JSON. Make sure the backend server is running.');
  }
  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new Error('Received an invalid JSON response from the backend API.');
  }
}

async function fetchJsonWithRetry<T>(
  url: string,
  init: RequestInit,
  retries = 2
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, init);
      if (!res.ok) {
        const errMsg = await parseError(res);
        // Retry transient 502/503/504 gateway errors during dev server restarts
        if (attempt < retries && (res.status === 502 || res.status === 503 || res.status === 504)) {
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
          continue;
        }
        throw new Error(errMsg);
      }
      return await parseJsonResponse<T>(res);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : '';
      const isTransientHtmlOrNet =
        msg.includes('returned HTML instead of JSON') || msg.includes('Failed to fetch');
      if (attempt < retries && isTransientHtmlOrNet) {
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

export async function listDocuments(cfg: ApiClientConfig): Promise<DocumentRecord[]> {
  const data = await fetchJsonWithRetry<{ documents?: DocumentRecord[] }>(
    `${apiPrefix(cfg)}/documents`,
    { headers: await buildHeaders(cfg, { Accept: 'application/json' }) }
  );
  return data.documents ?? [];
}

export async function uploadDocument(
  cfg: ApiClientConfig,
  file: File,
  onProgress?: (percent: number) => void
): Promise<DocumentRecord> {
  const headers = await buildHeaders(cfg);
  const url = `${apiPrefix(cfg)}/documents`;

  return new Promise<DocumentRecord>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && parsed.document) {
          resolve(parsed.document as DocumentRecord);
        } else {
          reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading file.'));

    const formData = new FormData();
    formData.append('file', file);
    xhr.send(formData);
  });
}

export async function seedSampleDocuments(cfg: ApiClientConfig): Promise<DocumentRecord[]> {
  if (!cfg.isAuthenticated) {
    return listDocuments(cfg);
  }
  const res = await fetch('/api/documents/seed-samples', {
    method: 'POST',
    headers: await buildHeaders(cfg, { Accept: 'application/json' }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  const data = await parseJsonResponse<{ documents?: DocumentRecord[] }>(res);
  return data.documents ?? [];
}

export async function getDocumentStatus(
  cfg: ApiClientConfig,
  docId: number
): Promise<{
  id: number;
  status: DocumentStatus;
  pageCount: number;
  chunkCount: number;
  errorMessage?: string | null;
}> {
  return fetchJsonWithRetry(`${apiPrefix(cfg)}/documents/${docId}/status`, {
    headers: await buildHeaders(cfg, { Accept: 'application/json' }),
  });
}

export async function getDocumentPages(
  cfg: ApiClientConfig,
  docId: number
): Promise<{ document: DocumentRecord; pages: DocumentPageRecord[] }> {
  return fetchJsonWithRetry(`${apiPrefix(cfg)}/documents/${docId}/pages`, {
    headers: await buildHeaders(cfg, { Accept: 'application/json' }),
  });
}

export async function fetchDocumentPdfArrayBuffer(
  cfg: ApiClientConfig,
  docId: number
): Promise<ArrayBuffer> {
  const res = await fetch(`${apiPrefix(cfg)}/documents/${docId}/file`, {
    headers: await buildHeaders(cfg),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.arrayBuffer();
}

const imageBlobUrlCache = new Map<string, string>();
const MAX_IMAGE_CACHE = 48;

export async function fetchDocumentImageUrl(
  cfg: ApiClientConfig,
  docId: number
): Promise<string> {
  const scopeKey = cfg.isAuthenticated ? `auth:${docId}` : `demo:${cfg.sandboxSessionId}:${docId}`;
  const cached = imageBlobUrlCache.get(scopeKey);
  if (cached) {
    return cached;
  }

  const res = await fetch(`${apiPrefix(cfg)}/documents/${docId}/file`, {
    headers: await buildHeaders(cfg),
  });
  if (!res.ok) throw new Error(await parseError(res));
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);

  if (imageBlobUrlCache.size >= MAX_IMAGE_CACHE) {
    const oldestKey = imageBlobUrlCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldUrl = imageBlobUrlCache.get(oldestKey);
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      imageBlobUrlCache.delete(oldestKey);
    }
  }
  imageBlobUrlCache.set(scopeKey, objectUrl);
  return objectUrl;
}

export async function deleteDocument(cfg: ApiClientConfig, docId: number): Promise<void> {
  const res = await fetch(`${apiPrefix(cfg)}/documents/${docId}`, {
    method: 'DELETE',
    headers: await buildHeaders(cfg, { Accept: 'application/json' }),
  });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function listConversations(cfg: ApiClientConfig): Promise<ConversationRecord[]> {
  const data = await fetchJsonWithRetry<{ conversations?: ConversationRecord[] }>(
    `${apiPrefix(cfg)}/conversations`,
    { headers: await buildHeaders(cfg, { Accept: 'application/json' }) }
  );
  return data.conversations ?? [];
}

export async function getConversationMessages(
  cfg: ApiClientConfig,
  conversationId: number
): Promise<MessageRecord[]> {
  const data = await fetchJsonWithRetry<{ messages?: MessageRecord[] }>(
    `${apiPrefix(cfg)}/conversations/${conversationId}/messages`,
    { headers: await buildHeaders(cfg, { Accept: 'application/json' }) }
  );
  return data.messages ?? [];
}

export async function deleteConversation(
  cfg: ApiClientConfig,
  conversationId: number
): Promise<void> {
  const res = await fetch(`${apiPrefix(cfg)}/conversations/${conversationId}`, {
    method: 'DELETE',
    headers: await buildHeaders(cfg, { Accept: 'application/json' }),
  });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function askQuestionStream(
  cfg: ApiClientConfig,
  payload: AskRequest,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${apiPrefix(cfg)}/chat/ask`, {
    method: 'POST',
    headers: await buildHeaders(cfg, {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    }),
    body: JSON.stringify({ ...payload, stream: true }),
    signal,
  });

  if (!res.ok) {
    throw new Error(await parseError(res));
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !res.body) {
    const json = await parseJsonResponse<AskResponse>(res);
    callbacks.onDone?.(json);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const rawEvents = buffer.split('\n\n');
    buffer = rawEvents.pop() ?? '';

    for (const rawEvent of rawEvents) {
      const lines = rawEvent.split('\n');
      let eventName = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr);
        if (eventName === 'meta') {
          callbacks.onMeta?.(parsed);
        } else if (eventName === 'delta') {
          callbacks.onDelta?.(parsed.text ?? '');
        } else if (eventName === 'done') {
          callbacks.onDone?.(parsed as AskResponse);
        } else if (eventName === 'error') {
          callbacks.onError?.(parsed.error || 'Streaming failed.');
        }
      } catch {
        // ignore malformed chunk
      }
    }
  }
}

export async function getEvalCases(cfg: ApiClientConfig): Promise<EvalCase[]> {
  const data = await fetchJsonWithRetry<{ cases?: EvalCase[] }>(
    `${apiPrefix(cfg)}/eval/cases`,
    { headers: await buildHeaders(cfg, { Accept: 'application/json' }) }
  );
  return data.cases ?? [];
}

export async function runEvalSuite(
  cfg: ApiClientConfig,
  options: { caseIds?: string[]; topK?: number; minScore?: number; hybrid?: boolean }
): Promise<{ results: EvalResult[]; summary: { total: number; passed: number } }> {
  const res = await fetch(`${apiPrefix(cfg)}/eval/run`, {
    method: 'POST',
    headers: await buildHeaders(cfg, {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }),
    body: JSON.stringify(options),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return parseJsonResponse<{ results: EvalResult[]; summary: { total: number; passed: number } }>(res);
}
