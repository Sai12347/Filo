export interface ExtractedPage {
  pageNumber: number;
  content: string;
}

export interface TextChunk {
  pageNumber: number;
  chunkIndex: number;
  tokenCount: number;
  content: string;
}

export interface ChunkingOptions {
  targetTokens?: number;
  overlapTokens?: number;
  minChunkTokens?: number;
}

/**
 * Selects chunk sizing based on document page count so large documents generate
 * fewer chunks and index significantly faster while keeping exact page citations.
 */
export function getAdaptiveChunkOptions(pageCount: number): ChunkingOptions {
  if (pageCount > 80) {
    return { targetTokens: 1200, overlapTokens: 150 };
  }
  if (pageCount > 25) {
    return { targetTokens: 900, overlapTokens: 120 };
  }
  return { targetTokens: 600, overlapTokens: 100 };
}

const CHARS_PER_TOKEN = 4;

export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const words = trimmed.split(/\s+/).length;
  const charEstimate = Math.ceil(trimmed.length / CHARS_PER_TOKEN);
  return Math.max(1, Math.round((words * 1.3 + charEstimate) / 2));
}

function normalizePageText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitIntoUnits(text: string): string[] {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const units: string[] = [];
  for (const para of paragraphs) {
    if (estimateTokenCount(para) <= 180) {
      units.push(para);
      continue;
    }
    const sentences = para.match(/[^.!?\n]+(?:[.!?]+["']?|\n|$)/g);
    if (!sentences || sentences.length <= 1) {
      units.push(para);
    } else {
      for (const s of sentences) {
        const cleaned = s.trim();
        if (cleaned) units.push(cleaned);
      }
    }
  }
  return units;
}

function sliceLongUnit(unit: string, maxChars: number, overlapChars: number): string[] {
  const slices: string[] = [];
  let start = 0;
  const safeOverlap = Math.min(overlapChars, Math.floor(maxChars / 2));

  while (start < unit.length) {
    let end = Math.min(start + maxChars, unit.length);
    if (end < unit.length) {
      const lastSpace = unit.lastIndexOf(' ', end);
      if (lastSpace > start + Math.floor(maxChars * 0.5)) {
        end = lastSpace;
      }
    }
    const slice = unit.slice(start, end).trim();
    if (slice) slices.push(slice);
    if (end >= unit.length) break;
    start = Math.max(end - safeOverlap, start + 1);
  }
  return slices;
}

/**
 * Splits page-extracted document text into ~600-token overlapping chunks
 * while preserving exact page numbers and sequential chunk indices.
 */
export function chunkPages(pages: ExtractedPage[], options: ChunkingOptions = {}): TextChunk[] {
  const targetTokens = options.targetTokens ?? 600;
  const overlapTokens = Math.min(options.overlapTokens ?? 100, Math.floor(targetTokens / 2));
  const maxChars = targetTokens * CHARS_PER_TOKEN;
  const overlapChars = overlapTokens * CHARS_PER_TOKEN;

  const chunks: TextChunk[] = [];
  let globalChunkIndex = 0;

  for (const page of pages) {
    const normalized = normalizePageText(page.content);
    if (!normalized) continue;

    const rawUnits = splitIntoUnits(normalized);
    const units: string[] = [];
    for (const unit of rawUnits) {
      if (unit.length > maxChars) {
        units.push(...sliceLongUnit(unit, maxChars, overlapChars));
      } else {
        units.push(unit);
      }
    }

    let currentUnits: string[] = [];
    let currentTokens = 0;

    const flush = () => {
      const content = currentUnits.join('\n\n').trim();
      if (!content) return;
      chunks.push({
        pageNumber: page.pageNumber,
        chunkIndex: globalChunkIndex++,
        tokenCount: estimateTokenCount(content),
        content,
      });
    };

    for (const unit of units) {
      const unitTokens = estimateTokenCount(unit);
      if (currentUnits.length > 0 && currentTokens + unitTokens > targetTokens) {
        flush();

        // Build overlap tail from the end of currentUnits
        const overlapUnits: string[] = [];
        let accOverlap = 0;
        for (let i = currentUnits.length - 1; i >= 0; i--) {
          const candidate = currentUnits[i];
          const candTokens = estimateTokenCount(candidate);
          if (accOverlap + candTokens > overlapTokens && overlapUnits.length > 0) {
            break;
          }
          overlapUnits.unshift(candidate);
          accOverlap += candTokens;
          if (accOverlap >= overlapTokens) break;
        }

        // If the trailing unit alone was larger than overlapTokens, slice its tail characters
        if (overlapUnits.length === 1 && estimateTokenCount(overlapUnits[0]) > overlapTokens * 1.4) {
          const tail = overlapUnits[0].slice(-overlapChars).trim();
          const firstSpace = tail.indexOf(' ');
          const cleanTail = firstSpace > 0 ? tail.slice(firstSpace + 1).trim() : tail;
          currentUnits = cleanTail ? [cleanTail] : [];
          currentTokens = cleanTail ? estimateTokenCount(cleanTail) : 0;
        } else {
          currentUnits = overlapUnits;
          currentTokens = accOverlap;
        }
      }

      currentUnits.push(unit);
      currentTokens += unitTokens;
    }

    if (currentUnits.length > 0) {
      flush();
    }
  }

  return chunks;
}

/**
 * Splits plain text into logical pages (using form-feeds if present, otherwise ~450-word pages).
 */
export function splitPlainTextIntoPages(text: string, wordsPerPage = 450): ExtractedPage[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  if (cleaned.includes('\f')) {
    return cleaned
      .split('\f')
      .map((page, idx) => ({ pageNumber: idx + 1, content: page.trim() }))
      .filter((p) => p.content.length > 0);
  }

  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const pages: ExtractedPage[] = [];
  let buffer: string[] = [];
  let wordCount = 0;

  for (const para of paragraphs) {
    const paraWords = para.split(/\s+/).length;
    if (buffer.length > 0 && wordCount + paraWords > wordsPerPage) {
      pages.push({ pageNumber: pages.length + 1, content: buffer.join('\n\n') });
      buffer = [];
      wordCount = 0;
    }
    buffer.push(para);
    wordCount += paraWords;
  }

  if (buffer.length > 0) {
    pages.push({ pageNumber: pages.length + 1, content: buffer.join('\n\n') });
  }

  return pages;
}
