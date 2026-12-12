export type DocumentStatus = 'processing' | 'ready' | 'failed';

export interface DocumentRecord {
  id: number;
  filename: string;
  mimeType: string;
  fileSize: number;
  status: DocumentStatus;
  errorMessage?: string | null;
  pageCount: number;
  chunkCount: number;
  uploadedAt: string;
  hasPdfBinary?: boolean;
  isImage?: boolean;
  isSample?: boolean;
}

export interface DocumentPageRecord {
  pageNumber: number;
  content: string;
}

export interface CitationDto {
  index: number; // 1-based citation number matching [n]
  docId: number;
  filename: string;
  page: number;
  chunkIndex: number;
  snippet: string;
  score: number; // Combined score 0..1
  semanticScore: number;
  keywordScore: number;
  isImage?: boolean;
  hasPdfBinary?: boolean;
}

export interface ConversationRecord {
  id: number;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface MessageRecord {
  id: number;
  conversationId: number;
  role: 'user' | 'assistant';
  content: string;
  citations: CitationDto[];
  confidenceScore: number | null;
  interpretedQuery?: string | null;
  createdAt: string;
}

export interface RetrievalOptions {
  topK: number;
  minScore: number;
  hybrid: boolean;
}

export interface AskRequest {
  conversationId?: number | null;
  question: string;
  documentIds?: number[];
  topK?: number;
  minScore?: number;
  hybrid?: boolean;
}

export interface AskResponse {
  conversationId: number;
  conversationTitle: string;
  userMessage: MessageRecord;
  assistantMessage: MessageRecord;
  answer: string;
  citations: CitationDto[];
  confidenceScore: number;
  interpretedQuery?: string | null;
}

export interface EvalCase {
  id: string;
  question: string;
  expectedFilename?: string;
  expectedPage?: number;
  expectedKeywords: string[];
  expectRefusal: boolean;
  category: string;
}

export interface EvalResult {
  caseId: string;
  question: string;
  answer: string;
  citations: CitationDto[];
  confidenceScore: number;
  passed: boolean;
  checks: {
    refusalCheck: boolean;
    citationCheck: boolean;
    keywordCheck: boolean;
    sourceMatchCheck: boolean;
  };
  latencyMs: number;
}
