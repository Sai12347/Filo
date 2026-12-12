import path from 'node:path';
import mammoth from 'mammoth';
import { splitPlainTextIntoPages, type ExtractedPage } from '../../rag/chunking.ts';

export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

export const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.txt',
  '.md',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
]);

export const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

export const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/octet-stream', // fallback when browser omits mime; validated by extension
]);

export function isImageFile(filename: string, mimeType?: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) return true;
  return Boolean(mimeType && mimeType.toLowerCase().startsWith('image/'));
}

export function resolveImageMimeType(filename: string, mimeType?: string): string {
  const normalized = (mimeType ?? '').toLowerCase();
  if (normalized === 'image/png' || normalized === 'image/webp' || normalized === 'image/gif') {
    return normalized;
  }
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') {
    return 'image/jpeg';
  }
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

export function validateUploadedFile(filename: string, mimeType: string, size: number): void {
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(
      'Unsupported file type. Please upload PDF, DOCX, TXT, MD, or image files (PNG, JPG, WEBP, GIF).'
    );
  }
  if (size <= 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (size > MAX_FILE_SIZE_BYTES) {
    throw new Error('File exceeds the 25 MB size limit.');
  }
  if (mimeType && !ALLOWED_MIME_TYPES.has(mimeType.toLowerCase())) {
    throw new Error(`Unsupported MIME type (${mimeType}).`);
  }
}

async function extractPdfPages(buffer: Buffer): Promise<ExtractedPage[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
  });

  const pdfDoc = await loadingTask.promise;
  const pages: ExtractedPage[] = new Array(pdfDoc.numPages);
  const PAGE_CONCURRENCY = 8;

  try {
    for (let start = 1; start <= pdfDoc.numPages; start += PAGE_CONCURRENCY) {
      const end = Math.min(start + PAGE_CONCURRENCY - 1, pdfDoc.numPages);
      const batchPageNums: number[] = [];
      for (let p = start; p <= end; p++) batchPageNums.push(p);

      await Promise.all(
        batchPageNums.map(async (pageNum) => {
          const page = await pdfDoc.getPage(pageNum);
          try {
            const textContent = await page.getTextContent();
            const lines: string[] = [];
            let currentLine = '';
            let lastY: number | null = null;

            for (const item of textContent.items) {
              if (!('str' in item)) continue;
              const text = item.str;
              const transform = item.transform as number[] | undefined;
              const y = transform ? Math.round(transform[5]) : null;

              if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
                if (currentLine.trim()) lines.push(currentLine.trim());
                currentLine = text;
              } else {
                currentLine += currentLine && text && !currentLine.endsWith(' ') ? ` ${text}` : text;
              }
              lastY = y;
            }
            if (currentLine.trim()) lines.push(currentLine.trim());

            const pageText = lines.join('\n').trim();
            pages[pageNum - 1] = {
              pageNumber: pageNum,
              content: pageText || `[Page ${pageNum} contains no extractable text]`,
            };
          } finally {
            page.cleanup();
          }
        })
      );
    }
  } finally {
    await loadingTask.destroy();
  }

  return pages;
}

async function extractDocxPages(buffer: Buffer): Promise<ExtractedPage[]> {
  const result = await mammoth.extractRawText({ buffer });
  const text = result.value?.trim() ?? '';
  if (!text) {
    throw new Error('No readable text could be extracted from this DOCX file.');
  }
  return splitPlainTextIntoPages(text, 450);
}

/**
 * Extracts text page-by-page from PDF, DOCX, TXT, or MD buffers.
 */
export async function parseDocumentToPages(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<ExtractedPage[]> {
  validateUploadedFile(filename, mimeType, buffer.length);
  const ext = path.extname(filename).toLowerCase();

  if (ext === '.pdf') {
    const pages = await extractPdfPages(buffer);
    if (!pages.length) {
      throw new Error('Could not extract any pages from this PDF.');
    }
    return pages;
  }

  if (ext === '.docx') {
    return extractDocxPages(buffer);
  }

  // .txt or .md
  const text = buffer.toString('utf8').trim();
  if (!text) {
    throw new Error('The text file contains no readable content.');
  }
  return splitPlainTextIntoPages(text, 450);
}
