import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCitationsFromAnswer,
  buildContextPrompt,
  extractCitedIndices,
  isNotFoundAnswer,
  NOT_FOUND_RESPONSE,
  parseAnswerSegments,
} from './citations';
import type { RankedChunk } from './retrieval';

const sampleChunks: RankedChunk[] = [
  {
    id: 1,
    documentId: 101,
    filename: 'security-handbook.pdf',
    pageNumber: 2,
    chunkIndex: 1,
    content: 'Severity 1 incidents require containment within 15 minutes.',
    semanticScore: 0.88,
    keywordScore: 0.76,
    score: 0.85,
  },
  {
    id: 2,
    documentId: 102,
    filename: 'q4-report.pdf',
    pageNumber: 1,
    chunkIndex: 0,
    content: 'Q4 ARR grew to $48.2M.',
    semanticScore: 0.72,
    keywordScore: 0.5,
    score: 0.66,
  },
];

test('extractCitedIndices extracts single and comma-separated citations within bounds', () => {
  assert.deepEqual(extractCitedIndices('Containment is 15 minutes [1] and ARR is $48.2M [1, 2].', 2), [1, 2]);
  assert.deepEqual(extractCitedIndices('Ignore out-of-range [9] but keep [2].', 2), [2]);
});

test('buildCitationsFromAnswer returns empty citations on refusal response', () => {
  const result = buildCitationsFromAnswer(NOT_FOUND_RESPONSE, sampleChunks);
  assert.equal(isNotFoundAnswer(NOT_FOUND_RESPONSE), true);
  assert.deepEqual(result.citations, []);
  assert.equal(result.confidenceScore, 0);
});

test('buildCitationsFromAnswer maps cited indices with accurate metadata and confidence score', () => {
  const result = buildCitationsFromAnswer('Containment takes 15 minutes [1].', sampleChunks);
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0].index, 1);
  assert.equal(result.citations[0].filename, 'security-handbook.pdf');
  assert.equal(result.citations[0].page, 2);
  assert.equal(result.confidenceScore, 0.85);
});

test('parseAnswerSegments cleanly separates text and inline citation badges while preserving math intervals', () => {
  const segments = parseAnswerSegments('Claim A [1] and claim B [1, 2].', 5);
  assert.deepEqual(segments, [
    { type: 'text', text: 'Claim A ' },
    { type: 'citation', index: 1 },
    { type: 'text', text: ' and claim B ' },
    { type: 'citation', index: 1 },
    { type: 'citation', index: 2 },
    { type: 'text', text: '.' },
  ]);

  const intervalSegments = parseAnswerSegments('Interval [64, 80] and [0, 10] hold [1].', 3);
  assert.deepEqual(intervalSegments, [
    { type: 'text', text: 'Interval ' },
    { type: 'text', text: '[64, 80]' },
    { type: 'text', text: ' and ' },
    { type: 'text', text: '[0, 10]' },
    { type: 'text', text: ' hold ' },
    { type: 'citation', index: 1 },
    { type: 'text', text: '.' },
  ]);
});

test('buildContextPrompt and buildCitationsFromAnswer preserve isImage metadata for image sources', () => {
  const imageChunks: RankedChunk[] = [
    {
      id: 10,
      documentId: 205,
      filename: 'Aurora_RAG_Pipeline_Diagram.jpg',
      pageNumber: 1,
      chunkIndex: 0,
      content: 'Visual diagram showing 4 stages of the Aurora Hybrid RAG Pipeline.',
      isImage: true,
      semanticScore: 0.91,
      keywordScore: 0.82,
      score: 0.88,
    },
  ];

  const prompt = buildContextPrompt(imageChunks, 'Show me the pipeline diagram');
  assert.match(prompt, /\[1\] Source: Aurora_RAG_Pipeline_Diagram\.jpg \(Image, Chunk 1\)/);

  const built = buildCitationsFromAnswer('The diagram outlines four pipeline stages [1].', imageChunks);
  assert.equal(built.citations.length, 1);
  assert.equal(built.citations[0].isImage, true);
  assert.equal(built.citations[0].filename, 'Aurora_RAG_Pipeline_Diagram.jpg');
});
