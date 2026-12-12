import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { ensureDatabaseReady, getDatabaseLocationLabel } from './src/db/index.ts';
import {
  createUserSession,
  findUserRecordByEmail,
  registerPasswordUser,
  revokeUserSessionToken,
} from './src/db/users.ts';
import {
  hashPassword,
  SESSION_TOKEN_PREFIX,
  verifyPassword,
} from './src/server/services/passwordAuth.ts';
import { MAX_FILE_SIZE_BYTES, validateUploadedFile } from './src/server/services/parser.ts';
import { buildProjectExportZip } from './src/server/services/projectZip.ts';
import {
  embedQuery,
  generateRagAnswer,
  normalizeQueryIntent,
  streamRagAnswer,
  type MultimodalImagePart,
} from './src/server/services/gemini.ts';
import {
  buildCitationsFromAnswer,
  isNotFoundAnswer,
  NOT_FOUND_RESPONSE,
} from './src/rag/citations.ts';
import type { RankedChunk } from './src/rag/retrieval.ts';
import type { EvalResult } from './src/rag/types.ts';
import { SAMPLE_EVAL_CASES } from './src/server/sampleCorpus.ts';
import {
  createDocumentAndIngest,
  createOrVerifyConversation,
  deleteUserConversation,
  deleteUserDocument,
  getUserConversationMessages,
  getUserDocumentById,
  getUserDocumentFile,
  getUserDocumentPages,
  getUserVocabularyHints,
  listUserConversations,
  listUserDocuments,
  retrieveUserChunks,
  saveConversationMessage,
  seedSampleDocumentsForUser,
} from './src/server/services/dbStore.ts';
import {
  addSandboxMessage,
  createOrGetSandboxConversation,
  deleteSandboxConversation,
  deleteSandboxDocument,
  getSandboxConversationMessages,
  getSandboxDocumentFile,
  getSandboxDocumentPages,
  getSandboxDocumentStatus,
  getSandboxVocabularyHints,
  listSandboxConversations,
  listSandboxDocuments,
  retrieveSandboxChunks,
  uploadSandboxDocument,
} from './src/server/services/sandboxStore.ts';

const PORT = Number(process.env.PORT || 3000);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
});

const askSchema = z.object({
  conversationId: z.number().int().positive().nullable().optional(),
  question: z.string().trim().min(1, 'Question cannot be empty.').max(2000),
  documentIds: z.array(z.number().int().positive()).max(100).optional(),
  topK: z.number().int().min(1).max(12).optional().default(5),
  minScore: z.number().min(0.1).max(0.95).optional().default(0.35),
  hybrid: z.boolean().optional().default(true),
  stream: z.boolean().optional().default(true),
});

const registerSchema = z.object({
  fullName: z.string().trim().min(1, 'Please enter your full name.').max(80, 'Name is too long.'),
  email: z.string().trim().email('Please enter a valid email address.').max(160),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long.')
    .max(128, 'Password cannot exceed 128 characters.'),
});

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(160),
  password: z.string().min(1, 'Please enter your password.').max(128),
});

const evalRunSchema = z.object({
  caseIds: z.array(z.string()).max(20).optional(),
  topK: z.number().int().min(1).max(12).optional().default(5),
  minScore: z.number().min(0.1).max(0.95).optional().default(0.35),
  hybrid: z.boolean().optional().default(true),
});

function parseIdParam(raw: string): number | null {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0 || String(n) !== raw.trim()) return null;
  return n;
}

function getSandboxSessionId(req: Request): string {
  const header = req.headers['x-sandbox-session'];
  if (typeof header === 'string' && header.trim()) {
    return header.trim();
  }
  return 'default-preview';
}

function sendSseEvent(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function evaluateAnswerAgainstCase(
  evalCase: (typeof SAMPLE_EVAL_CASES)[number],
  answer: string,
  citations: ReturnType<typeof buildCitationsFromAnswer>['citations'],
  confidenceScore: number,
  latencyMs: number
): EvalResult {
  const refused = isNotFoundAnswer(answer);
  const refusalCheck = evalCase.expectRefusal ? refused : !refused;
  const citationCheck = evalCase.expectRefusal ? citations.length === 0 : citations.length > 0;

  const lowerAnswer = answer.toLowerCase();
  const keywordCheck =
    evalCase.expectRefusal || evalCase.expectedKeywords.length === 0
      ? true
      : evalCase.expectedKeywords.every((kw) => lowerAnswer.includes(kw.toLowerCase()));

  const sourceMatchCheck = evalCase.expectRefusal
    ? true
    : !evalCase.expectedFilename ||
      citations.some(
        (c) =>
          c.filename === evalCase.expectedFilename &&
          (!evalCase.expectedPage || c.page === evalCase.expectedPage)
      );

  const passed = refusalCheck && citationCheck && keywordCheck && sourceMatchCheck;

  return {
    caseId: evalCase.id,
    question: evalCase.question,
    answer,
    citations,
    confidenceScore,
    passed,
    checks: {
      refusalCheck,
      citationCheck,
      keywordCheck,
      sourceMatchCheck,
    },
    latencyMs,
  };
}

async function startServer() {
  await ensureDatabaseReady();

  const app = express();

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/project-export.zip', (_req, res, next) => {
    try {
      const zipBuffer = buildProjectExportZip();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="complexity-ai.zip"');
      res.setHeader('Cache-Control', 'no-store');
      res.send(zipBuffer);
    } catch (error) {
      next(error);
    }
  });

  // =========================================================================
  // DATABASE-BACKED REGISTRATION, LOGIN & SESSION ROUTES (CLOUD SQL)
  // =========================================================================

  app.post('/api/auth/register', async (req, res, next) => {
    try {
      const parsed = registerSchema.parse(req.body ?? {});
      const passwordHash = await hashPassword(parsed.password);
      const dbUser = await registerPasswordUser(parsed.email, passwordHash, parsed.fullName);
      const session = await createUserSession(dbUser.id);
      res.status(201).json({
        token: session.rawToken,
        expiresAt: session.expiresAt.toISOString(),
        user: dbUser,
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('already exists')) {
        res.status(409).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const parsed = loginSchema.parse(req.body ?? {});
      const record = await findUserRecordByEmail(parsed.email);
      const valid = await verifyPassword(parsed.password, record?.passwordHash ?? null);
      if (!record || !valid) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      const session = await createUserSession(record.id);
      res.json({
        token: session.rawToken,
        expiresAt: session.expiresAt.toISOString(),
        user: {
          id: record.id,
          uid: record.uid,
          email: record.email,
          displayName: record.displayName,
          authProvider: record.authProvider,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token.startsWith(SESSION_TOKEN_PREFIX)) {
        await revokeUserSessionToken(token);
      }
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // AUTHENTICATED CLOUD SQL POSTGRESQL + PGVECTOR ROUTES
  // =========================================================================

  app.get('/api/me', requireAuth, (req: AuthRequest, res) => {
    res.json({
      id: req.dbUser!.id,
      uid: req.dbUser!.uid,
      email: req.dbUser!.email,
      displayName: req.dbUser!.displayName,
      authProvider: req.dbUser!.authProvider,
    });
  });

  app.get('/api/documents', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const docs = await listUserDocuments(req.dbUser!.id);
      res.json({ documents: docs });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/documents', requireAuth, upload.single('file'), async (req: AuthRequest, res, next) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a PDF, DOCX, TXT, or MD file to upload.' });
        return;
      }
      validateUploadedFile(file.originalname, file.mimetype, file.size);
      const doc = await createDocumentAndIngest(
        req.dbUser!.id,
        file.originalname,
        file.mimetype || 'application/octet-stream',
        file.buffer
      );
      res.status(201).json({ document: doc });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/documents/seed-samples', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const added = await seedSampleDocumentsForUser(req.dbUser!.id);
      const allDocs = await listUserDocuments(req.dbUser!.id);
      res.status(201).json({ addedCount: added.length, documents: allDocs });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/documents/:id/status', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const docId = parseIdParam(String(req.params.id));
      if (!docId) {
        res.status(400).json({ error: 'Invalid document ID.' });
        return;
      }
      const doc = await getUserDocumentById(req.dbUser!.id, docId);
      if (!doc) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }
      res.json({
        id: doc.id,
        status: doc.status,
        pageCount: doc.pageCount,
        chunkCount: doc.chunkCount,
        errorMessage: doc.errorMessage,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/documents/:id/pages', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const docId = parseIdParam(String(req.params.id));
      if (!docId) {
        res.status(400).json({ error: 'Invalid document ID.' });
        return;
      }
      const result = await getUserDocumentPages(req.dbUser!.id, docId);
      if (!result) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/documents/:id/file', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const docId = parseIdParam(String(req.params.id));
      if (!docId) {
        res.status(400).json({ error: 'Invalid document ID.' });
        return;
      }
      const fileInfo = await getUserDocumentFile(req.dbUser!.id, docId);
      if (!fileInfo) {
        res.status(404).json({ error: 'Binary file not available for this document.' });
        return;
      }
      res.setHeader('Content-Type', fileInfo.mimeType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.sendFile(fileInfo.fullPath);
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/documents/:id', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const docId = parseIdParam(String(req.params.id));
      if (!docId) {
        res.status(400).json({ error: 'Invalid document ID.' });
        return;
      }
      const deleted = await deleteUserDocument(req.dbUser!.id, docId);
      if (!deleted) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }
      res.json({ deleted: true, id: docId });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/conversations', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const convs = await listUserConversations(req.dbUser!.id);
      res.json({ conversations: convs });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/conversations/:id/messages', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const convId = parseIdParam(String(req.params.id));
      if (!convId) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const msgs = await getUserConversationMessages(req.dbUser!.id, convId);
      if (!msgs) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      res.json({ messages: msgs });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/conversations/:id', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const convId = parseIdParam(String(req.params.id));
      if (!convId) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const deleted = await deleteUserConversation(req.dbUser!.id, convId);
      if (!deleted) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      res.json({ deleted: true, id: convId });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/chat/ask', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const parsed = askSchema.parse(req.body);
      const userId = req.dbUser!.id;
      const wantsStream =
        parsed.stream !== false &&
        (req.headers.accept?.includes('text/event-stream') || parsed.stream === true);

      const conv = await createOrVerifyConversation(userId, parsed.conversationId, parsed.question);
      const userMsg = await saveConversationMessage(conv.id, 'user', parsed.question);

      const vocabHints = await getUserVocabularyHints(userId, parsed.documentIds);
      const [{ resolvedQuery, wasCorrected }, rawVector] = await Promise.all([
        normalizeQueryIntent(parsed.question, vocabHints),
        embedQuery(parsed.question).catch(() => null),
      ]);
      const interpretedQuery = wasCorrected ? resolvedQuery : null;

      let rankedChunks: RankedChunk[] = [];
      try {
        const queryVector = wasCorrected
          ? await embedQuery(resolvedQuery).catch(() => rawVector)
          : rawVector;
        rankedChunks = await retrieveUserChunks(userId, resolvedQuery, queryVector, {
          topK: parsed.topK,
          minScore: parsed.minScore,
          hybrid: parsed.hybrid,
          documentIds: parsed.documentIds,
        });

        // Safety fallback: if a corrected phrasing returned no chunks, reuse the already-computed rawVector
        if (rankedChunks.length === 0 && wasCorrected) {
          rankedChunks = await retrieveUserChunks(userId, parsed.question, rawVector, {
            topK: parsed.topK,
            minScore: parsed.minScore,
            hybrid: parsed.hybrid,
            documentIds: parsed.documentIds,
          });
        }
      } catch (err) {
        console.error('Embedding/retrieval error in /api/chat/ask:', err);
        throw err;
      }

      const imageParts: MultimodalImagePart[] = [];
      for (let i = 0; i < rankedChunks.length && imageParts.length < 3; i++) {
        const chunk = rankedChunks[i];
        if (!chunk.isImage) continue;
        const fileInfo = await getUserDocumentFile(userId, chunk.documentId);
        if (!fileInfo || !fileInfo.mimeType.startsWith('image/')) continue;
        try {
          const buf = await fs.promises.readFile(fileInfo.fullPath);
          imageParts.push({
            citationIndex: i + 1,
            filename: chunk.filename,
            mimeType: fileInfo.mimeType,
            data: buf.toString('base64'),
          });
        } catch {
          // ignore unreadable image file
        }
      }

      if (wantsStream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();

        sendSseEvent(res, 'meta', {
          conversationId: conv.id,
          conversationTitle: conv.title,
          userMessage: userMsg,
          retrievedCount: rankedChunks.length,
          interpretedQuery,
        });

        try {
          let answer: string;
          if (rankedChunks.length === 0) {
            answer = NOT_FOUND_RESPONSE;
            sendSseEvent(res, 'delta', { text: answer });
          } else {
            answer = await streamRagAnswer(
              rankedChunks,
              parsed.question,
              (delta) => {
                sendSseEvent(res, 'delta', { text: delta });
              },
              interpretedQuery,
              imageParts
            );
            if (!answer) answer = NOT_FOUND_RESPONSE;
          }

          const { citations, confidenceScore } = buildCitationsFromAnswer(answer, rankedChunks);
          const savedAssistantMsg = await saveConversationMessage(
            conv.id,
            'assistant',
            answer,
            citations,
            confidenceScore
          );
          const assistantMsg = { ...savedAssistantMsg, interpretedQuery };

          sendSseEvent(res, 'done', {
            conversationId: conv.id,
            conversationTitle: conv.title,
            userMessage: userMsg,
            assistantMessage: assistantMsg,
            answer,
            citations,
            confidenceScore,
            interpretedQuery,
          });
        } catch (streamErr: unknown) {
          const errMessage =
            streamErr instanceof Error ? streamErr.message : 'Answer generation failed.';
          sendSseEvent(res, 'error', { error: errMessage });
        } finally {
          res.end();
        }
        return;
      }

      // Non-streaming JSON mode
      const answer =
        rankedChunks.length === 0
          ? NOT_FOUND_RESPONSE
          : (await generateRagAnswer(rankedChunks, parsed.question, interpretedQuery, imageParts)) ||
            NOT_FOUND_RESPONSE;
      const { citations, confidenceScore } = buildCitationsFromAnswer(answer, rankedChunks);
      const savedAssistantMsg = await saveConversationMessage(
        conv.id,
        'assistant',
        answer,
        citations,
        confidenceScore
      );
      const assistantMsg = { ...savedAssistantMsg, interpretedQuery };

      res.json({
        conversationId: conv.id,
        conversationTitle: conv.title,
        userMessage: userMsg,
        assistantMessage: assistantMsg,
        answer,
        citations,
        confidenceScore,
        interpretedQuery,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/eval/cases', requireAuth, (_req, res) => {
    res.json({ cases: SAMPLE_EVAL_CASES });
  });

  app.post('/api/eval/run', requireAuth, async (req: AuthRequest, res, next) => {
    try {
      const parsed = evalRunSchema.parse(req.body ?? {});
      const userId = req.dbUser!.id;
      const selectedCases =
        parsed.caseIds && parsed.caseIds.length > 0
          ? SAMPLE_EVAL_CASES.filter((c) => parsed.caseIds!.includes(c.id))
          : SAMPLE_EVAL_CASES;

      const results: EvalResult[] = [];
      for (const evalCase of selectedCases) {
        const started = Date.now();
        const queryVector = await embedQuery(evalCase.question).catch(() => null);
        const rankedChunks = await retrieveUserChunks(userId, evalCase.question, queryVector, {
          topK: parsed.topK,
          minScore: parsed.minScore,
          hybrid: parsed.hybrid,
        });
        const answer =
          rankedChunks.length === 0
            ? NOT_FOUND_RESPONSE
            : (await generateRagAnswer(rankedChunks, evalCase.question)) || NOT_FOUND_RESPONSE;
        const { citations, confidenceScore } = buildCitationsFromAnswer(answer, rankedChunks);
        results.push(
          evaluateAnswerAgainstCase(evalCase, answer, citations, confidenceScore, Date.now() - started)
        );
      }

      res.json({
        results,
        summary: {
          total: results.length,
          passed: results.filter((r) => r.passed).length,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  // =========================================================================
  // EPHEMERAL SANDBOX ROUTES (GUEST PREVIEW — NO CLOUD SQL ACCESS)
  // =========================================================================

  app.get('/api/demo/documents', (req, res) => {
    res.json({ documents: listSandboxDocuments(getSandboxSessionId(req)) });
  });

  app.post('/api/demo/documents', upload.single('file'), (req, res, next) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a PDF, DOCX, TXT, or MD file to upload.' });
        return;
      }
      validateUploadedFile(file.originalname, file.mimetype, file.size);
      const doc = uploadSandboxDocument(
        getSandboxSessionId(req),
        file.originalname,
        file.mimetype || 'application/octet-stream',
        file.buffer
      );
      res.status(201).json({ document: doc });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/demo/documents/:id/status', (req, res) => {
    const docId = parseIdParam(String(req.params.id));
    if (!docId) {
      res.status(400).json({ error: 'Invalid document ID.' });
      return;
    }
    const doc = getSandboxDocumentStatus(getSandboxSessionId(req), docId);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json({
      id: doc.id,
      status: doc.status,
      pageCount: doc.pageCount,
      chunkCount: doc.chunkCount,
      errorMessage: doc.errorMessage,
    });
  });

  app.get('/api/demo/documents/:id/pages', (req, res) => {
    const docId = parseIdParam(String(req.params.id));
    if (!docId) {
      res.status(400).json({ error: 'Invalid document ID.' });
      return;
    }
    const result = getSandboxDocumentPages(getSandboxSessionId(req), docId);
    if (!result) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json(result);
  });

  app.get('/api/demo/documents/:id/file', (req, res) => {
    const docId = parseIdParam(String(req.params.id));
    if (!docId) {
      res.status(400).json({ error: 'Invalid document ID.' });
      return;
    }
    const fileInfo = getSandboxDocumentFile(getSandboxSessionId(req), docId);
    if (!fileInfo) {
      res.status(404).json({ error: 'Binary file not available for this document.' });
      return;
    }
    res.setHeader('Content-Type', fileInfo.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(fileInfo.buffer);
  });

  app.delete('/api/demo/documents/:id', (req, res) => {
    const docId = parseIdParam(String(req.params.id));
    if (!docId) {
      res.status(400).json({ error: 'Invalid document ID.' });
      return;
    }
    const deleted = deleteSandboxDocument(getSandboxSessionId(req), docId);
    if (!deleted) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json({ deleted: true, id: docId });
  });

  app.get('/api/demo/conversations', (req, res) => {
    res.json({ conversations: listSandboxConversations(getSandboxSessionId(req)) });
  });

  app.get('/api/demo/conversations/:id/messages', (req, res) => {
    const convId = parseIdParam(String(req.params.id));
    if (!convId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const msgs = getSandboxConversationMessages(getSandboxSessionId(req), convId);
    if (!msgs) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ messages: msgs });
  });

  app.delete('/api/demo/conversations/:id', (req, res) => {
    const convId = parseIdParam(String(req.params.id));
    if (!convId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const deleted = deleteSandboxConversation(getSandboxSessionId(req), convId);
    if (!deleted) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ deleted: true, id: convId });
  });

  app.post('/api/demo/chat/ask', async (req, res, next) => {
    try {
      const parsed = askSchema.parse(req.body);
      const sessionId = getSandboxSessionId(req);
      const wantsStream =
        parsed.stream !== false &&
        (req.headers.accept?.includes('text/event-stream') || parsed.stream === true);

      const conv = createOrGetSandboxConversation(sessionId, parsed.conversationId, parsed.question);
      const userMsg = addSandboxMessage(sessionId, conv.id, 'user', parsed.question);

      const vocabHints = getSandboxVocabularyHints(sessionId, parsed.documentIds);
      const [{ resolvedQuery, wasCorrected }, rawVector] = await Promise.all([
        normalizeQueryIntent(parsed.question, vocabHints),
        process.env.GEMINI_API_KEY
          ? embedQuery(parsed.question).catch((err) => {
              console.warn('Sandbox query embedding fallback to lexical search:', err);
              return null;
            })
          : Promise.resolve(null),
      ]);
      const interpretedQuery = wasCorrected ? resolvedQuery : null;

      let queryVector: number[] | null = rawVector;
      if (wasCorrected && process.env.GEMINI_API_KEY) {
        try {
          queryVector = await embedQuery(resolvedQuery);
        } catch (err) {
          console.warn('Sandbox corrected query embedding fallback:', err);
        }
      }

      let rankedChunks = await retrieveSandboxChunks(sessionId, resolvedQuery, queryVector, {
        topK: parsed.topK,
        minScore: parsed.minScore,
        hybrid: parsed.hybrid,
        documentIds: parsed.documentIds,
      });

      if (rankedChunks.length === 0 && wasCorrected) {
        rankedChunks = await retrieveSandboxChunks(sessionId, parsed.question, rawVector, {
          topK: parsed.topK,
          minScore: parsed.minScore,
          hybrid: parsed.hybrid,
          documentIds: parsed.documentIds,
        });
      }

      const imageParts: MultimodalImagePart[] = [];
      for (let i = 0; i < rankedChunks.length && imageParts.length < 3; i++) {
        const chunk = rankedChunks[i];
        if (!chunk.isImage) continue;
        const fileInfo = getSandboxDocumentFile(sessionId, chunk.documentId);
        if (!fileInfo || !fileInfo.mimeType.startsWith('image/')) continue;
        imageParts.push({
          citationIndex: i + 1,
          filename: chunk.filename,
          mimeType: fileInfo.mimeType,
          data: fileInfo.buffer.toString('base64'),
        });
      }

      if (wantsStream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();

        sendSseEvent(res, 'meta', {
          conversationId: conv.id,
          conversationTitle: conv.title,
          userMessage: userMsg,
          retrievedCount: rankedChunks.length,
          interpretedQuery,
        });

        try {
          let answer: string;
          if (rankedChunks.length === 0) {
            answer = NOT_FOUND_RESPONSE;
            sendSseEvent(res, 'delta', { text: answer });
          } else {
            answer = await streamRagAnswer(
              rankedChunks,
              parsed.question,
              (delta) => {
                sendSseEvent(res, 'delta', { text: delta });
              },
              interpretedQuery,
              imageParts
            );
            if (!answer) answer = NOT_FOUND_RESPONSE;
          }

          const { citations, confidenceScore } = buildCitationsFromAnswer(answer, rankedChunks);
          const assistantMsg = addSandboxMessage(
            sessionId,
            conv.id,
            'assistant',
            answer,
            citations,
            confidenceScore,
            interpretedQuery
          );

          sendSseEvent(res, 'done', {
            conversationId: conv.id,
            conversationTitle: conv.title,
            userMessage: userMsg,
            assistantMessage: assistantMsg,
            answer,
            citations,
            confidenceScore,
            interpretedQuery,
          });
        } catch (streamErr: unknown) {
          const errMessage =
            streamErr instanceof Error ? streamErr.message : 'Answer generation failed.';
          sendSseEvent(res, 'error', { error: errMessage });
        } finally {
          res.end();
        }
        return;
      }

      const answer =
        rankedChunks.length === 0
          ? NOT_FOUND_RESPONSE
          : (await generateRagAnswer(rankedChunks, parsed.question, interpretedQuery, imageParts)) ||
            NOT_FOUND_RESPONSE;
      const { citations, confidenceScore } = buildCitationsFromAnswer(answer, rankedChunks);
      const assistantMsg = addSandboxMessage(
        sessionId,
        conv.id,
        'assistant',
        answer,
        citations,
        confidenceScore,
        interpretedQuery
      );

      res.json({
        conversationId: conv.id,
        conversationTitle: conv.title,
        userMessage: userMsg,
        assistantMessage: assistantMsg,
        answer,
        citations,
        confidenceScore,
        interpretedQuery,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/demo/eval/cases', (_req, res) => {
    res.json({ cases: SAMPLE_EVAL_CASES });
  });

  app.post('/api/demo/eval/run', async (req, res, next) => {
    try {
      const parsed = evalRunSchema.parse(req.body ?? {});
      const sessionId = getSandboxSessionId(req);
      const selectedCases =
        parsed.caseIds && parsed.caseIds.length > 0
          ? SAMPLE_EVAL_CASES.filter((c) => parsed.caseIds!.includes(c.id))
          : SAMPLE_EVAL_CASES;

      const results: EvalResult[] = [];
      for (const evalCase of selectedCases) {
        const started = Date.now();
        let queryVector: number[] | null = null;
        if (process.env.GEMINI_API_KEY) {
          try {
            queryVector = await embedQuery(evalCase.question);
          } catch {
            queryVector = null;
          }
        }
        const rankedChunks = await retrieveSandboxChunks(sessionId, evalCase.question, queryVector, {
          topK: parsed.topK,
          minScore: parsed.minScore,
          hybrid: parsed.hybrid,
        });
        const answer =
          rankedChunks.length === 0
            ? NOT_FOUND_RESPONSE
            : (await generateRagAnswer(rankedChunks, evalCase.question)) || NOT_FOUND_RESPONSE;
        const { citations, confidenceScore } = buildCitationsFromAnswer(answer, rankedChunks);
        results.push(
          evaluateAnswerAgainstCase(evalCase, answer, citations, confidenceScore, Date.now() - started)
        );
      }

      res.json({
        results,
        summary: {
          total: results.length,
          passed: results.filter((r) => r.passed).length,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  // Catch-all JSON 404 for unknown /api routes so they never fall through to Vite SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global API Error Handler
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'File exceeds the 15 MB size limit.' });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }

    if (err instanceof z.ZodError) {
      const firstIssue = err.issues[0];
      res.status(400).json({ error: firstIssue?.message || 'Invalid request payload.' });
      return;
    }

    const message = err instanceof Error ? err.message : 'An unexpected server error occurred.';
    const status =
      message.includes('Unsupported file type') ||
      message.includes('exceeds the 15 MB') ||
      message.includes('empty') ||
      message.includes('Unsupported MIME')
        ? 400
        : 500;

    console.error('API Error:', err);
    res.status(status).json({ error: message });
  });

  // Frontend serving (Vite dev middleware in dev, static dist in production)
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Complexity.ai server running on http://0.0.0.0:${PORT}`);
    console.log(`Database mode: ${getDatabaseLocationLabel()}`);
  });
}

void startServer();
