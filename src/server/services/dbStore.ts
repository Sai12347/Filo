import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { and, cosineDistance, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db, isEmbeddedLocalDb } from '../../db/index.ts';
import { chunks, conversations, documentPages, documents, messages } from '../../db/schema.ts';
import { chunkPages, getAdaptiveChunkOptions, type ExtractedPage } from '../../rag/chunking.ts';
import {
  cosineSimilarity,
  extractRequestedPageNumbers,
  extractSearchKeywords,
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
import { analyzeImageForIndex, embedMultimodalImage, embedTexts } from './gemini.ts';
import { isImageFile, parseDocumentToPages, resolveImageMimeType } from './parser.ts';
import { SAMPLE_DOCUMENTS } from '../sampleCorpus.ts';

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

async function ensureUploadsDir(): Promise<void> {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
}

function safeResolveUploadPath(storedFilename: string): string {
  const cleanName = path.basename(storedFilename);
  const resolved = path.resolve(UPLOADS_DIR, cleanName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid file path boundary.');
  }
  return resolved;
}

function serializeDocument(row: typeof documents.$inferSelect): DocumentRecord {
  const imageFlag = isImageFile(row.filename, row.mimeType);
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    status: row.status as DocumentStatus,
    errorMessage: row.errorMessage,
    pageCount: row.pageCount,
    chunkCount: row.chunkCount,
    uploadedAt: row.uploadedAt.toISOString(),
    hasPdfBinary: Boolean(row.filePath && row.mimeType === 'application/pdf'),
    isImage: imageFlag,
  };
}

function parseCitationsJson(raw: string | null): CitationDto[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function listUserDocuments(userId: number): Promise<DocumentRecord[]> {
  try {
    const rows = await db
      .select()
      .from(documents)
      .where(eq(documents.userId, userId))
      .orderBy(desc(documents.uploadedAt));
    return rows.map(serializeDocument);
  } catch (error) {
    console.error('Database query failed in listUserDocuments:', error);
    throw new Error('Failed to load documents.', { cause: error });
  }
}

export async function getUserDocumentById(
  userId: number,
  docId: number
): Promise<typeof documents.$inferSelect | null> {
  try {
    const rows = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, docId), eq(documents.userId, userId)))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in getUserDocumentById:', error);
    throw new Error('Failed to retrieve document.', { cause: error });
  }
}

export async function getUserDocumentPages(
  userId: number,
  docId: number
): Promise<{ document: DocumentRecord; pages: DocumentPageRecord[] } | null> {
  try {
    const doc = await getUserDocumentById(userId, docId);
    if (!doc) return null;

    const pageRows = await db
      .select({
        pageNumber: documentPages.pageNumber,
        content: documentPages.content,
      })
      .from(documentPages)
      .where(eq(documentPages.documentId, doc.id))
      .orderBy(documentPages.pageNumber);

    return {
      document: serializeDocument(doc),
      pages: pageRows,
    };
  } catch (error) {
    console.error('Database query failed in getUserDocumentPages:', error);
    throw new Error('Failed to load document pages.', { cause: error });
  }
}

export async function getUserDocumentPdfPath(userId: number, docId: number): Promise<string | null> {
  const fileInfo = await getUserDocumentFile(userId, docId);
  if (!fileInfo || fileInfo.mimeType !== 'application/pdf') return null;
  return fileInfo.fullPath;
}

export async function getUserDocumentFile(
  userId: number,
  docId: number
): Promise<{ fullPath: string; mimeType: string; filename: string } | null> {
  const doc = await getUserDocumentById(userId, docId);
  if (!doc || !doc.filePath) {
    return null;
  }
  const fullPath = safeResolveUploadPath(doc.filePath);
  try {
    await fs.access(fullPath);
    return { fullPath, mimeType: doc.mimeType, filename: doc.filename };
  } catch {
    return null;
  }
}

export async function createDocumentAndIngest(
  userId: number,
  filename: string,
  mimeType: string,
  buffer: Buffer
): Promise<DocumentRecord> {
  let storedFileKey: string | null = null;
  const imageUpload = isImageFile(filename, mimeType);
  const cleanMimeType = imageUpload ? resolveImageMimeType(filename, mimeType) : mimeType;

  if (imageUpload || cleanMimeType === 'application/pdf' || filename.toLowerCase().endsWith('.pdf')) {
    await ensureUploadsDir();
    const ext = path.extname(filename).toLowerCase() || (imageUpload ? '.jpg' : '.pdf');
    storedFileKey = `${crypto.randomUUID()}${ext}`;
    const targetPath = safeResolveUploadPath(storedFileKey);
    await fs.writeFile(targetPath, buffer);
  }

  let created: typeof documents.$inferSelect;
  try {
    const inserted = await db
      .insert(documents)
      .values({
        userId,
        filename,
        mimeType: cleanMimeType,
        fileSize: buffer.length,
        filePath: storedFileKey,
        status: 'processing',
        pageCount: 0,
        chunkCount: 0,
      })
      .returning();
    created = inserted[0];
  } catch (error) {
    console.error('Database insert failed in createDocumentAndIngest:', error);
    throw new Error('Failed to create document record.', { cause: error });
  }

  // Trigger asynchronous ingestion pipeline: extract -> chunk -> embed -> store in pgvector
  void runIngestionPipeline(created.id, filename, cleanMimeType, buffer);

  return serializeDocument(created);
}

async function ingestExtractedPages(
  docId: number,
  pages: ExtractedPage[],
  imageData?: { buffer: Buffer; mimeType: string }
): Promise<void> {
  const textChunks = chunkPages(pages, getAdaptiveChunkOptions(pages.length));
  if (textChunks.length === 0) {
    throw new Error('Document did not contain any indexable text.');
  }

  let embeddings: Array<number[] | null> = textChunks.map(() => null);
  try {
    embeddings = imageData
      ? [await embedMultimodalImage(imageData.buffer, imageData.mimeType, textChunks[0].content)]
      : await embedTexts(textChunks.map((c) => c.content));
  } catch (embedErr) {
    console.warn(
      'Embedding generation unavailable; indexing chunks for lexical retrieval:',
      embedErr instanceof Error ? embedErr.message : embedErr
    );
    embeddings = textChunks.map(() => null);
  }

  const INSERT_BATCH_SIZE = 100;
  for (let i = 0; i < pages.length; i += INSERT_BATCH_SIZE) {
    const slice = pages.slice(i, i + INSERT_BATCH_SIZE);
    await db.insert(documentPages).values(
      slice.map((p) => ({
        documentId: docId,
        pageNumber: p.pageNumber,
        content: p.content,
      }))
    );
  }

  for (let i = 0; i < textChunks.length; i += INSERT_BATCH_SIZE) {
    const slice = textChunks.slice(i, i + INSERT_BATCH_SIZE);
    await db.insert(chunks).values(
      slice.map((c, offset) => ({
        documentId: docId,
        pageNumber: c.pageNumber,
        chunkIndex: c.chunkIndex,
        tokenCount: c.tokenCount,
        content: c.content,
        embedding: embeddings[Math.min(i + offset, embeddings.length - 1)] ?? null,
      }))
    );
  }

  await db
    .update(documents)
    .set({
      status: 'ready',
      errorMessage: null,
      pageCount: pages.length,
      chunkCount: textChunks.length,
    })
    .where(eq(documents.id, docId));
}

async function runIngestionPipeline(
  docId: number,
  filename: string,
  mimeType: string,
  buffer: Buffer
): Promise<void> {
  try {
    if (isImageFile(filename, mimeType)) {
      const cleanMime = resolveImageMimeType(filename, mimeType);
      const visualDescription = await analyzeImageForIndex(buffer, cleanMime, filename);
      await ingestExtractedPages(docId, [{ pageNumber: 1, content: visualDescription }], {
        buffer,
        mimeType: cleanMime,
      });
    } else {
      const pages = await parseDocumentToPages(buffer, filename, mimeType);
      await ingestExtractedPages(docId, pages);
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Document ingestion failed.';
    console.error(`Ingestion failed for document ${docId}:`, error);
    try {
      await db
        .update(documents)
        .set({
          status: 'failed',
          errorMessage: message.slice(0, 400),
        })
        .where(eq(documents.id, docId));
    } catch (updateErr) {
      console.error('Failed to mark document as failed:', updateErr);
    }
  }
}

export async function seedSampleDocumentsForUser(userId: number): Promise<DocumentRecord[]> {
  const existing = await listUserDocuments(userId);
  const existingNames = new Set(existing.map((d) => d.filename));
  const createdDocs: DocumentRecord[] = [];

  for (const sample of SAMPLE_DOCUMENTS) {
    if (existingNames.has(sample.filename)) continue;
    const rawText = sample.pages.map((p) => p.content).join('\f');
    let byteSize = Buffer.byteLength(rawText, 'utf8');
    let storedFileKey: string | null = null;
    let imageData: { buffer: Buffer; mimeType: string } | undefined;

    if (sample.imageAssetPath) {
      try {
        const assetBuf = await fs.readFile(path.resolve(process.cwd(), sample.imageAssetPath));
        await ensureUploadsDir();
        const ext = path.extname(sample.filename).toLowerCase() || '.jpg';
        storedFileKey = `${crypto.randomUUID()}${ext}`;
        await fs.writeFile(safeResolveUploadPath(storedFileKey), assetBuf);
        byteSize = assetBuf.length;
        imageData = { buffer: assetBuf, mimeType: sample.mimeType };
      } catch (err) {
        console.warn(`Failed to copy sample image ${sample.imageAssetPath}:`, err);
      }
    }

    const inserted = await db
      .insert(documents)
      .values({
        userId,
        filename: sample.filename,
        mimeType: sample.mimeType,
        fileSize: byteSize,
        filePath: storedFileKey,
        status: 'processing',
        pageCount: sample.pages.length,
        chunkCount: 0,
      })
      .returning();

    const doc = inserted[0];
    try {
      await ingestExtractedPages(doc.id, sample.pages, imageData);
      const updated = await getUserDocumentById(userId, doc.id);
      if (updated) createdDocs.push(serializeDocument(updated));
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Sample ingestion failed.';
      await db
        .update(documents)
        .set({ status: 'failed', errorMessage: msg })
        .where(eq(documents.id, doc.id));
      const failed = await getUserDocumentById(userId, doc.id);
      if (failed) createdDocs.push(serializeDocument(failed));
    }
  }

  return createdDocs;
}

export async function deleteUserDocument(userId: number, docId: number): Promise<boolean> {
  try {
    const doc = await getUserDocumentById(userId, docId);
    if (!doc) return false;

    await db.delete(documents).where(and(eq(documents.id, docId), eq(documents.userId, userId)));

    if (doc.filePath) {
      const fullPath = safeResolveUploadPath(doc.filePath);
      await fs.unlink(fullPath).catch(() => undefined);
    }
    return true;
  } catch (error) {
    console.error('Database delete failed in deleteUserDocument:', error);
    throw new Error('Failed to delete document.', { cause: error });
  }
}

export async function getUserVocabularyHints(
  userId: number,
  documentIds?: number[]
): Promise<string[]> {
  try {
    const conditions = [eq(documents.userId, userId), eq(documents.status, 'ready')];
    if (documentIds && documentIds.length > 0) {
      conditions.push(inArray(documents.id, documentIds));
    }

    const rows = await db
      .select({
        filename: documents.filename,
        content: chunks.content,
      })
      .from(chunks)
      .innerJoin(documents, eq(chunks.documentId, documents.id))
      .where(and(...conditions))
      .limit(35);

    const texts: string[] = [];
    const seenFiles = new Set<string>();
    for (const row of rows) {
      if (!seenFiles.has(row.filename)) {
        seenFiles.add(row.filename);
        texts.push(row.filename.replace(/[_.-]+/g, ' '));
      }
      texts.push(row.content);
    }

    return extractVocabularyTerms(texts, 80);
  } catch (error) {
    console.warn('Failed to fetch user vocabulary hints:', error);
    return [];
  }
}

/**
 * Executes pgvector cosine similarity search scoped strictly to the authenticated user's ready documents,
 * followed by hybrid semantic + lexical BM25 re-ranking and threshold gating.
 */
function escapeSqlLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&');
}

export async function retrieveUserChunks(
  userId: number,
  query: string,
  queryEmbedding: number[] | null,
  options: { topK: number; minScore: number; hybrid: boolean; documentIds?: number[] }
): Promise<RankedChunk[]> {
  try {
    const baseConditions = [eq(documents.userId, userId), eq(documents.status, 'ready')];
    if (options.documentIds && options.documentIds.length > 0) {
      baseConditions.push(inArray(documents.id, options.documentIds));
    }

    const hasQueryVector = Array.isArray(queryEmbedding) && queryEmbedding.length > 0;
    const candidateLimit = Math.max(40, options.topK * 6);
    const searchKeywords = extractSearchKeywords(query, 8);
    const requestedPages = extractRequestedPageNumbers(query);

    const candidateMap = new Map<number, RetrievalCandidate>();

    // 1) Targeted SQL lexical & page-number recall across ALL pages of the user's PDFs
    //    so exact terms, formulas, sections, and page numbers deep in large PDFs are never missed.
    const lexicalFilters = [
      ...searchKeywords.map((kw) => ilike(chunks.content, `%${escapeSqlLikePattern(kw)}%`)),
      ...(requestedPages.length > 0 ? [inArray(chunks.pageNumber, requestedPages)] : []),
    ];

    const lexicalQueryPromise =
      lexicalFilters.length > 0
        ? db
            .select({
              id: chunks.id,
              documentId: chunks.documentId,
              filename: documents.filename,
              mimeType: documents.mimeType,
              filePath: documents.filePath,
              pageNumber: chunks.pageNumber,
              chunkIndex: chunks.chunkIndex,
              content: chunks.content,
              embedding: chunks.embedding,
            })
            .from(chunks)
            .innerJoin(documents, eq(chunks.documentId, documents.id))
            .where(and(...baseConditions, or(...lexicalFilters)))
            .limit(80)
        : Promise.resolve([]);

    if (isEmbeddedLocalDb || !hasQueryVector) {
      const [lexicalRows, generalRows] = await Promise.all([
        lexicalQueryPromise,
        db
          .select({
            id: chunks.id,
            documentId: chunks.documentId,
            filename: documents.filename,
            mimeType: documents.mimeType,
            filePath: documents.filePath,
            pageNumber: chunks.pageNumber,
            chunkIndex: chunks.chunkIndex,
            content: chunks.content,
            embedding: chunks.embedding,
          })
          .from(chunks)
          .innerJoin(documents, eq(chunks.documentId, documents.id))
          .where(and(...baseConditions))
          .limit(500),
      ]);

      for (const r of [...lexicalRows, ...generalRows]) {
        if (candidateMap.has(r.id)) continue;
        const img = isImageFile(r.filename, r.mimeType);
        const isPdf =
          !img && (r.mimeType === 'application/pdf' || r.filename.toLowerCase().endsWith('.pdf'));
        const vec = Array.isArray(r.embedding) ? r.embedding : null;
        const semanticScore =
          hasQueryVector && vec && vec.length === queryEmbedding.length
            ? cosineSimilarity(vec, queryEmbedding)
            : undefined;
        candidateMap.set(r.id, {
          id: r.id,
          documentId: r.documentId,
          filename: r.filename,
          pageNumber: r.pageNumber,
          chunkIndex: r.chunkIndex,
          content: r.content,
          semanticScore,
          isImage: img,
          hasPdfBinary: Boolean(isPdf && r.filePath),
        });
      }
    } else {
      const similarityExpr = sql<number>`1 - (${cosineDistance(chunks.embedding, queryEmbedding)})`;
      const [semanticRows, lexicalRows] = await Promise.all([
        db
          .select({
            id: chunks.id,
            documentId: chunks.documentId,
            filename: documents.filename,
            mimeType: documents.mimeType,
            filePath: documents.filePath,
            pageNumber: chunks.pageNumber,
            chunkIndex: chunks.chunkIndex,
            content: chunks.content,
            semanticScore: similarityExpr,
          })
          .from(chunks)
          .innerJoin(documents, eq(chunks.documentId, documents.id))
          .where(and(...baseConditions))
          .orderBy(desc(similarityExpr))
          .limit(candidateLimit),
        lexicalQueryPromise,
      ]);

      for (const r of semanticRows) {
        const img = isImageFile(r.filename, r.mimeType);
        const isPdf =
          !img && (r.mimeType === 'application/pdf' || r.filename.toLowerCase().endsWith('.pdf'));
        const scoreNum = Number(r.semanticScore);
        candidateMap.set(r.id, {
          id: r.id,
          documentId: r.documentId,
          filename: r.filename,
          pageNumber: r.pageNumber,
          chunkIndex: r.chunkIndex,
          content: r.content,
          semanticScore: Number.isFinite(scoreNum) && scoreNum > 0 ? scoreNum : undefined,
          isImage: img,
          hasPdfBinary: Boolean(isPdf && r.filePath),
        });
      }

      for (const r of lexicalRows) {
        if (candidateMap.has(r.id)) continue;
        const img = isImageFile(r.filename, r.mimeType);
        const isPdf =
          !img && (r.mimeType === 'application/pdf' || r.filename.toLowerCase().endsWith('.pdf'));
        const vec = Array.isArray(r.embedding) ? r.embedding : null;
        const semanticScore =
          vec && vec.length === queryEmbedding.length
            ? cosineSimilarity(vec, queryEmbedding)
            : undefined;
        candidateMap.set(r.id, {
          id: r.id,
          documentId: r.documentId,
          filename: r.filename,
          pageNumber: r.pageNumber,
          chunkIndex: r.chunkIndex,
          content: r.content,
          semanticScore,
          isImage: img,
          hasPdfBinary: Boolean(isPdf && r.filePath),
        });
      }
    }

    return rankHybridCandidates(
      Array.from(candidateMap.values()),
      query,
      hasQueryVector ? queryEmbedding : null,
      {
        topK: options.topK,
        minScore: options.minScore,
        hybrid: options.hybrid,
      }
    );
  } catch (error) {
    console.error('Vector/hybrid retrieval query failed:', error);
    throw new Error('Failed to search document embeddings.', { cause: error });
  }
}

export async function listUserConversations(userId: number): Promise<ConversationRecord[]> {
  try {
    const rows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, userId))
      .orderBy(desc(conversations.updatedAt));

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  } catch (error) {
    console.error('Database query failed in listUserConversations:', error);
    throw new Error('Failed to load conversations.', { cause: error });
  }
}

export async function createOrVerifyConversation(
  userId: number,
  conversationId: number | null | undefined,
  fallbackTitle: string
): Promise<{ id: number; title: string }> {
  try {
    if (conversationId) {
      const existing = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
        .limit(1);
      if (existing[0]) {
        await db
          .update(conversations)
          .set({ updatedAt: new Date() })
          .where(eq(conversations.id, existing[0].id));
        return { id: existing[0].id, title: existing[0].title };
      }
    }

    const cleanTitle = fallbackTitle.trim().slice(0, 72) || 'New Document Chat';
    const inserted = await db
      .insert(conversations)
      .values({
        userId,
        title: cleanTitle,
      })
      .returning();

    return { id: inserted[0].id, title: inserted[0].title };
  } catch (error) {
    console.error('Database query failed in createOrVerifyConversation:', error);
    throw new Error('Failed to prepare conversation.', { cause: error });
  }
}

export async function getUserConversationMessages(
  userId: number,
  conversationId: number
): Promise<MessageRecord[] | null> {
  try {
    const conv = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
      .limit(1);

    if (!conv[0]) return null;

    const rows = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(messages.createdAt, messages.id);

    return rows.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      role: m.role as 'user' | 'assistant',
      content: m.content,
      citations: parseCitationsJson(m.citationsJson),
      confidenceScore: m.confidenceScore,
      createdAt: m.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Database query failed in getUserConversationMessages:', error);
    throw new Error('Failed to load conversation messages.', { cause: error });
  }
}

export async function saveConversationMessage(
  conversationId: number,
  role: 'user' | 'assistant',
  content: string,
  citations: CitationDto[] = [],
  confidenceScore: number | null = null
): Promise<MessageRecord> {
  try {
    const inserted = await db
      .insert(messages)
      .values({
        conversationId,
        role,
        content,
        citationsJson: citations.length > 0 ? JSON.stringify(citations) : null,
        confidenceScore,
      })
      .returning();

    await db
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));

    const row = inserted[0];
    return {
      id: row.id,
      conversationId: row.conversationId,
      role: row.role as 'user' | 'assistant',
      content: row.content,
      citations: parseCitationsJson(row.citationsJson),
      confidenceScore: row.confidenceScore,
      createdAt: row.createdAt.toISOString(),
    };
  } catch (error) {
    console.error('Database insert failed in saveConversationMessage:', error);
    throw new Error('Failed to save message.', { cause: error });
  }
}

export async function deleteUserConversation(userId: number, conversationId: number): Promise<boolean> {
  try {
    const deleted = await db
      .delete(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)))
      .returning({ id: conversations.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database delete failed in deleteUserConversation:', error);
    throw new Error('Failed to delete conversation.', { cause: error });
  }
}
