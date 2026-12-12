import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkPages, estimateTokenCount, splitPlainTextIntoPages } from './chunking';

test('estimateTokenCount returns positive count for non-empty text and 0 for whitespace', () => {
  assert.equal(estimateTokenCount(''), 0);
  assert.equal(estimateTokenCount('   \n\t '), 0);
  const count = estimateTokenCount('PostgreSQL with pgvector enables fast cosine similarity search.');
  assert.ok(count >= 8 && count <= 20);
});

test('chunkPages preserves page numbers, sequential indices, and overlap across chunks', () => {
  const longParagraphs = Array.from({ length: 12 }, (_, i) =>
    `Paragraph ${i + 1}: Security incident response requires immediate containment within 15 minutes and executive notification within 60 minutes for Severity 1 events across all production clusters.`
  ).join('\n\n');

  const chunks = chunkPages(
    [
      { pageNumber: 1, content: longParagraphs },
      { pageNumber: 2, content: 'Page two contains financial revenue figures: Q4 ARR reached $48.2M.' },
    ],
    { targetTokens: 120, overlapTokens: 30 }
  );

  assert.ok(chunks.length >= 3, `Expected at least 3 chunks, got ${chunks.length}`);
  // Sequential chunk indices
  chunks.forEach((chunk, idx) => {
    assert.equal(chunk.chunkIndex, idx);
    assert.ok(chunk.tokenCount > 0);
  });

  // Page 1 chunks overlap with previous chunk text
  const page1Chunks = chunks.filter((c) => c.pageNumber === 1);
  assert.ok(page1Chunks.length >= 2);
  const overlapCheck = page1Chunks[1].content.includes('Paragraph');
  assert.equal(overlapCheck, true);

  // Page 2 metadata preserved
  const page2Chunks = chunks.filter((c) => c.pageNumber === 2);
  assert.equal(page2Chunks.length, 1);
  assert.match(page2Chunks[0].content, /\$48\.2M/);
});

test('chunkPages skips empty pages safely', () => {
  const chunks = chunkPages([
    { pageNumber: 1, content: '   ' },
    { pageNumber: 2, content: 'Valid content on page two.' },
  ]);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].pageNumber, 2);
  assert.equal(chunks[0].chunkIndex, 0);
});

test('splitPlainTextIntoPages splits on form feed characters when present', () => {
  const pages = splitPlainTextIntoPages('First page text.\fSecond page text.\fThird page text.');
  assert.equal(pages.length, 3);
  assert.equal(pages[0].pageNumber, 1);
  assert.equal(pages[2].pageNumber, 3);
  assert.equal(pages[1].content, 'Second page text.');
});

test('getAdaptiveChunkOptions scales chunk targets for large documents', async () => {
  const { getAdaptiveChunkOptions } = await import('./chunking');
  assert.deepEqual(getAdaptiveChunkOptions(10), { targetTokens: 600, overlapTokens: 100 });
  assert.deepEqual(getAdaptiveChunkOptions(45), { targetTokens: 900, overlapTokens: 120 });
  assert.deepEqual(getAdaptiveChunkOptions(120), { targetTokens: 1200, overlapTokens: 150 });
});
