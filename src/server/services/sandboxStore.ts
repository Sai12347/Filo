import fs from 'node:fs';
import path from 'node:path';
import { chunkPages, getAdaptiveChunkOptions, type ExtractedPage } from '../../rag/chunking.ts';
import {
  extractVocabularyTerms,
  rankHybridCandidates,
  type RankedChunk,
  type RetrievalCandidate,
} from '../../rag/retrieval.ts';
import type {
  CitationDto,
  ConversationRecord,
  DocumentPageRecord,
  DocumentRecord,
  DocumentStatus,
  MessageRecord,
} from '../../rag/types.ts';
import { SAMPLE_DOCUMENTS } from '../sampleCorpus.ts';
import { analyzeImageForIndex, embedMultimodalImage, embedTexts } from './gemini.ts';
import { isImageFile, parseDocumentToPages, resolveImageMimeType } from './parser.ts';

interface SandboxChunk {
  id: number;
  documentId: number;
  filename: string;
  pageNumber: number;
  chunkIndex: number;
  tokenCount: number;
  content: string;
  embedding: number[] | null;
  isImage: boolean;
}

interface SandboxDocument {
  id: number;
  filename: string;
  mimeType: string;
  fileSize: number;
  status: DocumentStatus;
  errorMessage: string | null;
  pageCount: number;
  chunkCount: number;
  uploadedAt: string;
  pages: ExtractedPage[];
  pdfBuffer: Buffer | null;
  imageBuffer: Buffer | null;
  isImage: boolean;
  isSample: boolean;
}

interface SandboxConversation {
  id: number;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: MessageRecord[];
}

interface SandboxSession {
  documents: Map<number, SandboxDocument>;
  chunks: SandboxChunk[];
  conversations: Map<number, SandboxConversation>;
  nextDocId: number;
  nextChunkId: number;
  nextConvId: number;
  nextMsgId: number;
  lastTouched: number;
}

const sessions = new Map<string, SandboxSession>();
const sampleEmbeddingsCache = new Map<string, number[]>();
const SESSION_TTL_MS = 1000 * 60 * 90;

function cleanupExpiredSessions() {
  const now = Date.now();
  for (const [key, sess] of sessions.entries()) {
    if (now - sess.lastTouched > SESSION_TTL_MS) {
      sessions.delete(key);
    }
  }
}

function createInitialSession(): SandboxSession {
  const session: SandboxSession = {
    documents: new Map(),
    chunks: [],
    conversations: new Map(),
    nextDocId: 1,
    nextChunkId: 1,
    nextConvId: 1,
    nextMsgId: 1,
    lastTouched: Date.now(),
  };

  for (const sample of SAMPLE_DOCUMENTS) {
    const rawText = sample.pages.map((p) => p.content).join('\f');
    const docId = session.nextDocId++;
    const textChunks = chunkPages(sample.pages, { targetTokens: 600, overlapTokens: 100 });
    const sampleIsImage = isImageFile(sample.filename, sample.mimeType);
    let sampleImageBuf: Buffer | null = null;
    if (sampleIsImage && sample.imageAssetPath) {
      try {
        sampleImageBuf = fs.readFileSync(path.resolve(process.cwd(), sample.imageAssetPath));
      } catch (err) {
        console.warn(`Could not read sample image asset ${sample.imageAssetPath}:`, err);
      }
    }

    const doc: SandboxDocument = {
      id: docId,
      filename: sample.filename,
      mimeType: sample.mimeType,
      fileSize: sampleImageBuf ? sampleImageBuf.length : Buffer.byteLength(rawText, 'utf8'),
      status: 'ready',
      errorMessage: null,
      pageCount: sample.pages.length,
      chunkCount: textChunks.length,
      uploadedAt: new Date(Date.now() - (5 - docId) * 3600_000).toISOString(),
      pages: sample.pages,
      pdfBuffer: null,
      imageBuffer: sampleImageBuf,
      isImage: sampleIsImage,
      isSample: true,
    };

    session.documents.set(docId, doc);
    for (const c of textChunks) {
      const cacheKey = `${sample.filename}::${c.pageNumber}::${c.chunkIndex}`;
      session.chunks.push({
        id: session.nextChunkId++,
        documentId: docId,
        filename: doc.filename,
        pageNumber: c.pageNumber,
        chunkIndex: c.chunkIndex,
        tokenCount: c.tokenCount,
        content: c.content,
        embedding: sampleEmbeddingsCache.get(cacheKey) ?? null,
        isImage: sampleIsImage,
      });
    }
  }

  return session;
}

export function getSandboxSession(sessionId: string): SandboxSession {
  cleanupExpiredSessions();
  const cleanId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'default';
  let session = sessions.get(cleanId);
  if (!session) {
    session = createInitialSession();
    sessions.set(cleanId, session);
  }
  session.lastTouched = Date.now();
  return session;
}

function serializeSandboxDoc(doc: SandboxDocument): DocumentRecord {
  return {
    id: doc.id,
    filename: doc.filename,
    mimeType: doc.mimeType,
    fileSize: doc.fileSize,
    status: doc.status,
    errorMessage: doc.errorMessage,
    pageCount: doc.pageCount,
    chunkCount: doc.chunkCount,
    uploadedAt: doc.uploadedAt,
    hasPdfBinary: Boolean(doc.pdfBuffer),
    isImage: doc.isImage,
    isSample: doc.isSample,
  };
}

export function listSandboxDocuments(sessionId: string): DocumentRecord[] {
  const session = getSandboxSession(sessionId);
  return Array.from(session.documents.values())
    .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime())
    .map(serializeSandboxDoc);
}

export function getSandboxDocumentStatus(sessionId: string, docId: number): DocumentRecord | null {
  const session = getSandboxSession(sessionId);
  const doc = session.documents.get(docId);
  return doc ? serializeSandboxDoc(doc) : null;
}

export function getSandboxDocumentPages(
  sessionId: string,
  docId: number
): { document: DocumentRecord; pages: DocumentPageRecord[] } | null {
  const session = getSandboxSession(sessionId);
  const doc = session.documents.get(docId);
  if (!doc) return null;
  return {
    document: serializeSandboxDoc(doc),
    pages: doc.pages,
  };
}

export function getSandboxDocumentPdfBuffer(sessionId: string, docId: number): Buffer | null {
  const session = getSandboxSession(sessionId);
  return session.documents.get(docId)?.pdfBuffer ?? null;
}

export function getSandboxDocumentFile(
  sessionId: string,
  docId: number
): { buffer: Buffer; mimeType: string; filename: string } | null {
  const session = getSandboxSession(sessionId);
  const doc = session.documents.get(docId);
  if (!doc) return null;
  if (doc.imageBuffer) {
    return { buffer: doc.imageBuffer, mimeType: doc.mimeType, filename: doc.filename };
  }
  if (doc.pdfBuffer) {
    return { buffer: doc.pdfBuffer, mimeType: 'application/pdf', filename: doc.filename };
  }
  return null;
}

export function uploadSandboxDocument(
  sessionId: string,
  filename: string,
  mimeType: string,
  buffer: Buffer
): DocumentRecord {
  const session = getSandboxSession(sessionId);
  const docId = session.nextDocId++;
  const imageUpload = isImageFile(filename, mimeType);
  const cleanMimeType = imageUpload ? resolveImageMimeType(filename, mimeType) : mimeType;

  const doc: SandboxDocument = {
    id: docId,
    filename,
    mimeType: cleanMimeType,
    fileSize: buffer.length,
    status: 'processing',
    errorMessage: null,
    pageCount: 0,
    chunkCount: 0,
    uploadedAt: new Date().toISOString(),
    pages: [],
    pdfBuffer:
      !imageUpload && (cleanMimeType === 'application/pdf' || filename.toLowerCase().endsWith('.pdf'))
        ? buffer
        : null,
    imageBuffer: imageUpload ? buffer : null,
    isImage: imageUpload,
    isSample: false,
  };
  session.documents.set(docId, doc);

  // Fast ingestion: parse + chunk (or Gemini Vision OCR for images) -> immediately mark ready,
  // then populate multimodal/text embeddings progressively in the background.
  void (async () => {
    try {
      let pages: ExtractedPage[];
      if (imageUpload) {
        const visualDescription = await analyzeImageForIndex(buffer, cleanMimeType, filename);
        pages = [{ pageNumber: 1, content: visualDescription }];
      } else {
        pages = await parseDocumentToPages(buffer, filename, cleanMimeType);
      }

      const chunkOptions = getAdaptiveChunkOptions(pages.length);
      const textChunks = chunkPages(pages, chunkOptions);
      if (textChunks.length === 0) {
        throw new Error('Document contains no extractable text.');
      }

      if (!session.documents.has(docId)) {
        return;
      }

      const insertedChunks: SandboxChunk[] = [];
      for (let i = 0; i < textChunks.length; i++) {
        const c = textChunks[i];
        const chunkObj: SandboxChunk = {
          id: session.nextChunkId++,
          documentId: docId,
          filename: doc.filename,
          pageNumber: c.pageNumber,
          chunkIndex: c.chunkIndex,
          tokenCount: c.tokenCount,
          content: c.content,
          embedding: null,
          isImage: imageUpload,
        };
        session.chunks.push(chunkObj);
        insertedChunks.push(chunkObj);
      }

      doc.pages = pages;
      doc.pageCount = pages.length;
      doc.chunkCount = textChunks.length;
      doc.status = 'ready';
      doc.errorMessage = null;

      // Progressive background semantic / multimodal embedding (never blocks document readiness or chat)
      if (process.env.GEMINI_API_KEY && insertedChunks.length > 0) {
        void (async () => {
          if (imageUpload) {
            try {
              const vec = await embedMultimodalImage(
                buffer,
                cleanMimeType,
                insertedChunks[0].content
              );
              if (session.documents.has(docId)) {
                insertedChunks[0].embedding = vec;
              }
            } catch (err) {
              console.warn('Background multimodal image embedding skipped:', err);
            }
            return;
          }

          const BATCH_SIZE = 16;
          for (let i = 0; i < insertedChunks.length; i += BATCH_SIZE) {
            if (!session.documents.has(docId)) return;
            const batch = insertedChunks.slice(i, i + BATCH_SIZE);
            try {
              const vectors = await embedTexts(batch.map((c) => c.content));
              batch.forEach((chunkObj, idx) => {
                chunkObj.embedding = vectors[idx] ?? null;
              });
            } catch (err) {
              console.warn('Background sandbox embedding paused, lexical fallback active:', err);
              return;
            }
          }
        })();
      }
    } catch (error: unknown) {
      doc.status = 'failed';
      doc.errorMessage = error instanceof Error ? error.message : 'Failed to parse document.';
    }
  })();

  return serializeSandboxDoc(doc);
}

export function deleteSandboxDocument(sessionId: string, docId: number): boolean {
  const session = getSandboxSession(sessionId);
  if (!session.documents.has(docId)) return false;
  session.documents.delete(docId);
  session.chunks = session.chunks.filter((c) => c.documentId !== docId);
  return true;
}

export function getSandboxVocabularyHints(sessionId: string, documentIds?: number[]): string[] {
  const session = getSandboxSession(sessionId);
  const readyDocIds = new Set(
    Array.from(session.documents.values())
      .filter((d) => d.status === 'ready')
      .map((d) => d.id)
  );
  const texts: string[] = [];
  for (const doc of session.documents.values()) {
    if (!readyDocIds.has(doc.id)) continue;
    if (documentIds && documentIds.length > 0 && !documentIds.includes(doc.id)) continue;
    texts.push(doc.filename.replace(/[_.-]+/g, ' '));
  }

  const scopedChunks = session.chunks.filter((chunk) => {
    if (!readyDocIds.has(chunk.documentId)) return false;
    if (documentIds && documentIds.length > 0 && !documentIds.includes(chunk.documentId)) return false;
    return true;
  });

  // Sample up to 40 evenly distributed chunks so huge documents never slow down query startup
  const maxSampled = 40;
  const step = Math.max(1, Math.floor(scopedChunks.length / maxSampled));
  for (let i = 0; i < scopedChunks.length && texts.length < maxSampled + 10; i += step) {
    texts.push(scopedChunks[i].content);
  }
  return extractVocabularyTerms(texts, 80);
}

export async function retrieveSandboxChunks(
  sessionId: string,
  query: string,
  queryEmbedding: number[] | null,
  options: { topK: number; minScore: number; hybrid: boolean; documentIds?: number[] }
): Promise<RankedChunk[]> {
  const session = getSandboxSession(sessionId);

  const readyDocIds = new Set(
    Array.from(session.documents.values())
      .filter((d) => d.status === 'ready')
      .map((d) => d.id)
  );

  const activeChunks = session.chunks.filter((c) => {
    if (!readyDocIds.has(c.documentId)) return false;
    if (options.documentIds && options.documentIds.length > 0) {
      return options.documentIds.includes(c.documentId);
    }
    return true;
  });

  // Lazily embed tiny unembedded sets (e.g., the sample chunks) once and cache across sessions.
  // Never block chat on large documents whose embeddings are populating in the background.
  const unembedded = activeChunks.filter((c) => !c.embedding);
  if (unembedded.length > 0 && unembedded.length <= 20 && queryEmbedding && process.env.GEMINI_API_KEY) {
    try {
      const vectors = await Promise.all(
        unembedded.map(async (chunk) => {
          const doc = session.documents.get(chunk.documentId);
          if (chunk.isImage && doc?.imageBuffer) {
            return embedMultimodalImage(doc.imageBuffer, doc.mimeType, chunk.content);
          }
          const [vec] = await embedTexts([chunk.content]);
          return vec;
        })
      );
      unembedded.forEach((chunk, idx) => {
        chunk.embedding = vectors[idx];
        const doc = session.documents.get(chunk.documentId);
        if (doc?.isSample) {
          sampleEmbeddingsCache.set(
            `${chunk.filename}::${chunk.pageNumber}::${chunk.chunkIndex}`,
            vectors[idx]
          );
        }
      });
    } catch (err) {
      console.warn('Lazy sample embedding failed, continuing with lexical scoring:', err);
    }
  }

  const candidates: RetrievalCandidate[] = activeChunks.map((c) => {
    const doc = session.documents.get(c.documentId);
    return {
      id: c.id,
      documentId: c.documentId,
      filename: c.filename,
      pageNumber: c.pageNumber,
      chunkIndex: c.chunkIndex,
      content: c.content,
      embedding: c.embedding,
      isImage: c.isImage,
      hasPdfBinary: Boolean(doc?.pdfBuffer),
    };
  });

  return rankHybridCandidates(candidates, query, queryEmbedding, {
    topK: options.topK,
    minScore: options.minScore,
    hybrid: options.hybrid,
  });
}

export function listSandboxConversations(sessionId: string): ConversationRecord[] {
  const session = getSandboxSession(sessionId);
  return Array.from(session.conversations.values())
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .map((c) => ({
      id: c.id,
      title: c.title,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      messageCount: c.messages.length,
    }));
}

export function createOrGetSandboxConversation(
  sessionId: string,
  conversationId: number | null | undefined,
  fallbackTitle: string
): SandboxConversation {
  const session = getSandboxSession(sessionId);
  if (conversationId && session.conversations.has(conversationId)) {
    const existing = session.conversations.get(conversationId)!;
    existing.updatedAt = new Date().toISOString();
    return existing;
  }
  const now = new Date().toISOString();
  const conv: SandboxConversation = {
    id: session.nextConvId++,
    title: fallbackTitle.trim().slice(0, 72) || 'New Document Chat',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
  session.conversations.set(conv.id, conv);
  return conv;
}

export function getSandboxConversationMessages(
  sessionId: string,
  conversationId: number
): MessageRecord[] | null {
  const session = getSandboxSession(sessionId);
  const conv = session.conversations.get(conversationId);
  return conv ? [...conv.messages] : null;
}

export function addSandboxMessage(
  sessionId: string,
  conversationId: number,
  role: 'user' | 'assistant',
  content: string,
  citations: CitationDto[] = [],
  confidenceScore: number | null = null,
  interpretedQuery: string | null = null
): MessageRecord {
  const session = getSandboxSession(sessionId);
  const conv = session.conversations.get(conversationId);
  if (!conv) {
    throw new Error('Conversation not found.');
  }
  const now = new Date().toISOString();
  const msg: MessageRecord = {
    id: session.nextMsgId++,
    conversationId,
    role,
    content,
    citations,
    confidenceScore,
    interpretedQuery,
    createdAt: now,
  };
  conv.messages.push(msg);
  conv.updatedAt = now;
  return msg;
}

export function deleteSandboxConversation(sessionId: string, conversationId: number): boolean {
  const session = getSandboxSession(sessionId);
  return session.conversations.delete(conversationId);
}
