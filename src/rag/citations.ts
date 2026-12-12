import type { CitationDto } from './types.ts';
import { isGraphIntentQuery, type RankedChunk } from './retrieval.ts';
import { GRAPH_PROMPT_INSTRUCTIONS, parseAnswerWithGraphs } from './graphing.ts';

export const NOT_FOUND_RESPONSE = "I couldn't find this in the uploaded documents.";

export const RAG_SYSTEM_PROMPT =
  "You are a precision source-cited document assistant. Answer the EXACT specific question the user asked using ONLY the numbered context below—extract the exact facts, definitions, formulas, steps, numbers, tables, or verbatim details that answer their question. Do NOT give a broad summary or overview of the entire document unless the user explicitly asked for a summary or overview. Ignore unrelated context chunks. If the user's question has spelling mistakes, typos, or shorthand, interpret the nearest intended meaning. Cite every factual claim with [n]. If the specific answer requested is not in the context, reply verbatim: 'I couldn't find this in the uploaded documents.' Never use outside knowledge.";

export function buildContextPrompt(
  chunks: RankedChunk[],
  question: string,
  interpretedQuery?: string | null
): string {
  const numberedContext = chunks
    .map(
      (chunk, idx) =>
        `[${idx + 1}] Source: ${chunk.filename} (${chunk.isImage ? 'Image' : `Page ${chunk.pageNumber}`}, Chunk ${chunk.chunkIndex + 1})\n${chunk.content}`
    )
    .join('\n\n---\n\n');

  const questionBlock =
    interpretedQuery && interpretedQuery.trim() && interpretedQuery.trim() !== question.trim()
      ? `ORIGINAL USER QUESTION (may contain spelling mistakes):\n${question}\n\nRESOLVED NEAREST MEANING:\n${interpretedQuery}`
      : `USER QUESTION:\n${question}`;

  const wantsGraph =
    isGraphIntentQuery(question) || (interpretedQuery ? isGraphIntentQuery(interpretedQuery) : false);
  const graphAddon = wantsGraph ? `\n${GRAPH_PROMPT_INSTRUCTIONS}` : '';

  return `NUMBERED CONTEXT:\n\n${numberedContext}\n\n${questionBlock}\n\nINSTRUCTIONS:\n- Answer the user's EXACT specific question directly using ONLY the relevant passage(s) from the numbered context above.\n- Provide the specific requested details (exact wording, numbers, formulas, steps, or items) rather than a generic summary of the whole document, unless the user explicitly asked for a summary.\n- Ignore context chunks that do not address the user's specific question.\n- Attach inline citations like [1] or [2] immediately after every factual claim.\n- If the context does not directly contain the specific answer requested, respond verbatim with: "${NOT_FOUND_RESPONSE}"${graphAddon}`;
}

export function isNotFoundAnswer(answer: string): boolean {
  const normalized = answer.trim().toLowerCase();
  return (
    normalized.includes("couldn't find this in the uploaded documents") ||
    normalized.includes('could not find this in the uploaded documents')
  );
}

/**
 * Extracts unique 1-based citation numbers referenced in an answer,
 * supporting [1], [2], [1, 2], [1, 3, 4], etc.
 */
export function extractCitedIndices(answer: string, maxIndex: number): number[] {
  const indices = new Set<number>();
  const bracketRegex = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
  let match: RegExpExecArray | null;

  while ((match = bracketRegex.exec(answer)) !== null) {
    const nums = match[1].split(',').map((part) => Number.parseInt(part.trim(), 10));
    if (nums.length > 0 && nums.every((n) => !Number.isNaN(n) && n >= 1 && n <= maxIndex)) {
      for (const n of nums) {
        indices.add(n);
      }
    }
  }

  return Array.from(indices).sort((a, b) => a - b);
}

export function buildSnippet(content: string, maxLength = 340): string {
  const compact = content.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLength) return compact;
  const sliced = compact.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}...`;
}

/**
 * Maps retrieved chunks and cited markers in the final LLM answer to structured CitationDto items
 * and computes an honest groundedness confidence score based on the cited chunks' retrieval scores.
 */
export function buildCitationsFromAnswer(
  answer: string,
  retrievedChunks: RankedChunk[]
): { citations: CitationDto[]; confidenceScore: number } {
  const { cleanText, graphs } = parseAnswerWithGraphs(answer);
  if (!retrievedChunks.length || isNotFoundAnswer(cleanText)) {
    return { citations: [], confidenceScore: 0 };
  }

  const citedIndicesSet = new Set(extractCitedIndices(cleanText, retrievedChunks.length));
  for (const g of graphs) {
    if (
      typeof g.citationIndex === 'number' &&
      g.citationIndex >= 1 &&
      g.citationIndex <= retrievedChunks.length
    ) {
      citedIndicesSet.add(g.citationIndex);
    }
  }
  const citedIndices = Array.from(citedIndicesSet).sort((a, b) => a - b);
  const targetIndices =
    citedIndices.length > 0 ? citedIndices : retrievedChunks.slice(0, 3).map((_, idx) => idx + 1);

  const citations: CitationDto[] = targetIndices.map((oneBasedIdx) => {
    const chunk = retrievedChunks[oneBasedIdx - 1];
    return {
      index: oneBasedIdx,
      docId: chunk.documentId,
      filename: chunk.filename,
      page: chunk.pageNumber,
      chunkIndex: chunk.chunkIndex,
      snippet: buildSnippet(chunk.content),
      score: chunk.score,
      semanticScore: chunk.semanticScore,
      keywordScore: chunk.keywordScore,
      isImage: chunk.isImage,
      hasPdfBinary: chunk.hasPdfBinary,
    };
  });

  const avgScore =
    citations.reduce((sum, c) => sum + c.score, 0) / Math.max(1, citations.length);
  const citationCoverageFactor = citedIndices.length > 0 ? 1 : 0.78;
  const confidenceScore = Number(Math.min(0.99, avgScore * citationCoverageFactor).toFixed(2));

  return { citations, confidenceScore };
}

export type AnswerSegment =
  | { type: 'text'; text: string }
  | { type: 'citation'; index: number };

/**
 * Parses an assistant answer into safe plain-text and clickable citation marker segments.
 */
export function parseAnswerSegments(answer: string, maxCitationIndex = 12): AnswerSegment[] {
  const segments: AnswerSegment[] = [];
  const regex = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(answer)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ type: 'text', text: answer.slice(lastIdx, match.index) });
    }
    const nums = match[1].split(',').map((s) => Number.parseInt(s.trim(), 10));
    const isCitationGroup =
      nums.length > 0 && nums.every((n) => !Number.isNaN(n) && n >= 1 && n <= maxCitationIndex);

    if (isCitationGroup) {
      for (const num of nums) {
        segments.push({ type: 'citation', index: num });
      }
    } else {
      segments.push({ type: 'text', text: match[0] });
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < answer.length) {
    segments.push({ type: 'text', text: answer.slice(lastIdx) });
  }

  return segments;
}
