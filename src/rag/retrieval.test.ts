import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkContainsStatisticalOrGraphCue,
  computeKeywordScore,
  correctQueryWithVocabulary,
  cosineSimilarity,
  damerauLevenshtein,
  extractRequestedPageNumbers,
  extractSearchKeywords,
  extractVocabularyTerms,
  findFuzzyTermSimilarity,
  hasMeaningfulQueryChange,
  isGraphIntentQuery,
  isImageIntentQuery,
  isSummaryIntentQuery,
  queryLikelyNeedsSpellCheck,
  rankHybridCandidates,
  type RetrievalCandidate,
} from './retrieval';

test('cosineSimilarity returns 1 for identical vectors and 0 for orthogonal vectors', () => {
  assert.equal(Number(cosineSimilarity([1, 0, 0], [1, 0, 0]).toFixed(4)), 1);
  assert.equal(Number(cosineSimilarity([1, 0, 0], [0, 1, 0]).toFixed(4)), 0);
  assert.ok(cosineSimilarity([1, 1], [1, 0.5]) > 0.9);
});

test('computeKeywordScore rewards relevant keyword overlap and returns 0 on unrelated text', () => {
  const relevant = computeKeywordScore(
    'What is the Severity 1 incident containment SLA?',
    'For Severity 1 incidents, the containment SLA is 15 minutes with immediate PagerDuty escalation.'
  );
  const unrelated = computeKeywordScore(
    'What is the recipe for chocolate souffle?',
    'For Severity 1 incidents, the containment SLA is 15 minutes with immediate PagerDuty escalation.'
  );

  assert.ok(relevant > 0.5, `Expected relevant score > 0.5, got ${relevant}`);
  assert.equal(unrelated, 0);
});

test('damerauLevenshtein and fuzzy keyword scoring recover misspelled queries while rejecting unrelated typos', () => {
  assert.equal(damerauLevenshtein('sevrity', 'severity'), 1);
  assert.equal(damerauLevenshtein('contanment', 'containment'), 1);
  assert.equal(damerauLevenshtein('semntic', 'semantic'), 1);
  assert.ok(findFuzzyTermSimilarity('notifcation', 'notification') >= 0.85);
  assert.equal(findFuzzyTermSimilarity('choclate', 'severity'), 0);

  const misspelledRelevant = computeKeywordScore(
    'wat is sevrity 1 contanment sla and exective notifcation?',
    'Severity 1 (Critical): Containment SLA is strictly 15 minutes from initial alert triage. Executive leadership must be notified within 45 minutes notification window.'
  );
  assert.ok(
    misspelledRelevant >= 0.5,
    `Expected fuzzy score >= 0.5 for misspelled in-scope query, got ${misspelledRelevant}`
  );

  const misspelledUnrelated = computeKeywordScore(
    'how to bke choclate soufle recpe?',
    'Severity 1 (Critical): Containment SLA is strictly 15 minutes from initial alert triage.'
  );
  assert.equal(misspelledUnrelated, 0);
});

test('correctQueryWithVocabulary snaps domain typos to nearest corpus terms without altering clean or unrelated words', () => {
  const vocab = extractVocabularyTerms([
    'Meridian Systems Q4 Operations Report: Annual Recurring Revenue and gross margin reached 78.4%.',
    'Aurora RAG Architecture combines semantic vector search with lexical scoring and pgvector.',
  ]);

  const corrected = correctQueryWithVocabulary(
    'what was meridien Q4 revnue and grss mrgin?',
    vocab
  );
  assert.equal(corrected.wasCorrected, true);
  assert.match(corrected.resolvedQuery, /Meridian/);
  assert.match(corrected.resolvedQuery, /Revenue/i);
  assert.match(corrected.resolvedQuery, /margin/i);

  const clean = correctQueryWithVocabulary('What is Meridian gross margin?', vocab);
  assert.equal(clean.wasCorrected, false);

  assert.equal(hasMeaningfulQueryChange('What is the SLA?', 'what is the sla'), false);
  assert.equal(hasMeaningfulQueryChange('wat is sevrity sla', 'What is severity SLA?'), true);
});

test('rankHybridCandidates respects documentIds filter, threshold gating, and hybrid re-ranking', () => {
  const candidates: RetrievalCandidate[] = [
    {
      id: 1,
      documentId: 10,
      filename: 'security.pdf',
      pageNumber: 2,
      chunkIndex: 1,
      content: 'Severity 1 containment SLA is strictly 15 minutes.',
      semanticScore: 0.82,
    },
    {
      id: 2,
      documentId: 20,
      filename: 'finance.pdf',
      pageNumber: 4,
      chunkIndex: 0,
      content: 'Q4 revenue reached $48.2M with 124% net dollar retention.',
      semanticScore: 0.21,
    },
    {
      id: 3,
      documentId: 10,
      filename: 'security.pdf',
      pageNumber: 5,
      chunkIndex: 4,
      content: 'Key rotation occurs every 90 days using KMS.',
      semanticScore: 0.45,
    },
  ];

  const ranked = rankHybridCandidates(candidates, 'Severity 1 containment SLA', [0.1], {
    topK: 5,
    minScore: 0.4,
    hybrid: true,
    documentIds: [10],
  });

  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].id, 1);
  assert.equal(ranked[0].filename, 'security.pdf');
  assert.ok(ranked[0].score > 0.75);

  // Out-of-scope query fails threshold gating -> empty result triggers refusal
  const outOfScope = rankHybridCandidates(
    candidates.map((c) => ({ ...c, semanticScore: 0.12 })),
    'How to bake sourdough bread?',
    [0.1],
    { topK: 5, minScore: 0.38, hybrid: true }
  );
  assert.equal(outOfScope.length, 0);

  // Candidate without embedding falls back cleanly to lexical scoring instead of zeroing semantic weight
  const unembeddedCandidates: RetrievalCandidate[] = [
    {
      id: 99,
      documentId: 10,
      filename: 'security.pdf',
      pageNumber: 1,
      chunkIndex: 0,
      content: 'Severity 1 containment SLA is strictly 15 minutes with executive notification in 45 minutes.',
      embedding: null,
    },
  ];
  const lexicalFallback = rankHybridCandidates(
    unembeddedCandidates,
    'What is the Severity 1 containment SLA?',
    [0.1, 0.2],
    { topK: 5, minScore: 0.35, hybrid: true }
  );
  assert.equal(lexicalFallback.length, 1);
  assert.ok(lexicalFallback[0].score >= 0.5);
});

test('queryLikelyNeedsSpellCheck skips clean queries and flags typos or shorthand', () => {
  const vocab = ['Severity', 'containment', 'SLA', 'Meridian', 'Aurora', 'pgvector'];
  assert.equal(queryLikelyNeedsSpellCheck('give the summary', vocab), false);
  assert.equal(queryLikelyNeedsSpellCheck('What is the Severity 1 containment SLA?', vocab), false);
  assert.equal(queryLikelyNeedsSpellCheck('wat is sevrity 1 contanment sla?', vocab), true);
  assert.equal(queryLikelyNeedsSpellCheck('giv me a sumry of this pdf', vocab), true);
});

test('isSummaryIntentQuery and rankHybridCandidates return representative passages for summary prompts on unembedded docs', () => {
  assert.equal(isSummaryIntentQuery('give the summary'), true);
  assert.equal(isSummaryIntentQuery('Summarize this document'), true);
  assert.equal(isSummaryIntentQuery('What is the containment SLA?'), false);

  const largeUnembedded: RetrievalCandidate[] = Array.from({ length: 12 }, (_, idx) => ({
    id: idx + 1,
    documentId: 50,
    filename: 'large_policy.pdf',
    pageNumber: idx + 1,
    chunkIndex: idx,
    content: `Section ${idx + 1}: Operational guidelines for cloud cluster deployment and audit logging.`,
    embedding: null,
  }));

  const summaryChunks = rankHybridCandidates(largeUnembedded, 'give the summary', null, {
    topK: 4,
    minScore: 0.35,
    hybrid: true,
    documentIds: [50],
  });
  assert.equal(summaryChunks.length, 4);
  assert.equal(summaryChunks[0].pageNumber, 1);
  assert.ok(summaryChunks[summaryChunks.length - 1].pageNumber > 1);
});

test('isImageIntentQuery detects visual retrieval prompts and rankHybridCandidates boosts matching images', () => {
  assert.equal(isImageIntentQuery('Show me the Aurora Hybrid RAG pipeline diagram'), true);
  assert.equal(isImageIntentQuery('Retrieve uploaded images'), true);
  assert.equal(isImageIntentQuery('What is the Severity 1 containment SLA?'), false);

  const mixedCandidates: RetrievalCandidate[] = [
    {
      id: 1,
      documentId: 10,
      filename: 'Aurora_Architecture.txt',
      pageNumber: 1,
      chunkIndex: 0,
      content: 'Aurora Hybrid RAG Pipeline consists of four stages: Ingestion, Vector Search, Re-ranking, Grounded Q&A.',
      isImage: false,
      semanticScore: 0.72,
    },
    {
      id: 2,
      documentId: 20,
      filename: 'Aurora_RAG_Pipeline_Diagram.jpg',
      pageNumber: 1,
      chunkIndex: 0,
      content: 'Diagram of the Aurora Hybrid RAG Pipeline showing four stages from Document Upload to Grounded Citations.',
      isImage: true,
      semanticScore: 0.70,
    },
  ];

  const rankedDiagram = rankHybridCandidates(
    mixedCandidates,
    'Show me the Aurora Hybrid RAG pipeline diagram',
    [0.1],
    { topK: 5, minScore: 0.35, hybrid: true }
  );
  assert.equal(rankedDiagram.length, 2);
  assert.equal(rankedDiagram[0].isImage, true);
  assert.equal(rankedDiagram[0].filename, 'Aurora_RAG_Pipeline_Diagram.jpg');

  // Generic image listing prompt retrieves indexed images even without topical keywords
  const genericImageList = rankHybridCandidates(
    mixedCandidates.map((c) => ({ ...c, semanticScore: 0.15 })),
    'Show me all uploaded images',
    [0.1],
    { topK: 5, minScore: 0.35, hybrid: true }
  );
  assert.equal(genericImageList.length, 1);
  assert.equal(genericImageList[0].isImage, true);

  // Specific out-of-scope image query still refuses cleanly (returns 0 results)
  const outOfScopeImage = rankHybridCandidates(
    mixedCandidates.map((c) => ({ ...c, semanticScore: 0.12 })),
    'Show me a photo of a red Ferrari in Tokyo',
    [0.1],
    { topK: 5, minScore: 0.38, hybrid: true }
  );
  assert.equal(outOfScopeImage.length, 0);
});

test('isGraphIntentQuery and chunkContainsStatisticalOrGraphCue boost statistical chunks while preserving out-of-scope refusal', () => {
  assert.equal(isGraphIntentQuery('Plot the Normal distribution graph N(72, 8)'), true);
  assert.equal(isGraphIntentQuery('Show me the regression scatter plot and R^2'), true);
  assert.equal(isGraphIntentQuery('Draw the Binomial PMF histogram from the stats PDF'), true);
  assert.equal(isGraphIntentQuery('What is the Severity 1 containment SLA?'), false);

  assert.equal(
    chunkContainsStatisticalOrGraphCue(
      'Normal Distribution N(mean = 72, standard deviation = 8) with histogram bins.'
    ),
    true
  );
  assert.equal(
    chunkContainsStatisticalOrGraphCue('Executive leadership is notified within 45 minutes.'),
    false
  );

  const statCandidates: RetrievalCandidate[] = [
    {
      id: 1,
      documentId: 100,
      filename: 'General_Overview.txt',
      pageNumber: 1,
      chunkIndex: 0,
      content: 'Midterm exam scores were reviewed by the faculty committee in October.',
      semanticScore: 0.68,
    },
    {
      id: 2,
      documentId: 200,
      filename: 'Probability_and_Statistics_Notes.pdf',
      pageNumber: 1,
      chunkIndex: 0,
      content:
        'Midterm exam scores follow a Normal distribution N(mean = 72, stdDev = 8) with empirical histogram frequencies.',
      hasPdfBinary: true,
      semanticScore: 0.66,
    },
  ];

  const rankedGraph = rankHybridCandidates(
    statCandidates,
    'Plot the Normal distribution graph for midterm exam scores',
    [0.1],
    { topK: 5, minScore: 0.35, hybrid: true }
  );
  assert.equal(rankedGraph.length, 2);
  assert.equal(rankedGraph[0].documentId, 200);
  assert.equal(rankedGraph[0].hasPdfBinary, true);

  // Out-of-scope graph query refuses cleanly (0 chunks)
  const outOfScopeGraph = rankHybridCandidates(
    statCandidates.map((c) => ({ ...c, semanticScore: 0.14 })),
    'Plot the quantum chromodynamics gluon coupling graph for Mars',
    [0.1],
    { topK: 5, minScore: 0.35, hybrid: true }
  );
  assert.equal(outOfScopeGraph.length, 0);
});

test('specific PDF content queries outrank generic summary pages and work without embeddings', () => {
  assert.deepEqual(extractRequestedPageNumbers('What is on page 9 of the pdf?'), [9]);
  assert.deepEqual(extractRequestedPageNumbers('Show pages 4-6 and p. 12'), [4, 5, 6, 12]);
  assert.ok(extractSearchKeywords('give me the specific content about Bayes theorem in the pdf').includes('theorem'));
  assert.ok(!extractSearchKeywords('give me the specific content about Bayes theorem in the pdf').includes('pdf'));

  const multiPagePdf: RetrievalCandidate[] = [
    {
      id: 1,
      documentId: 77,
      filename: 'Probability_Textbook.pdf',
      pageNumber: 1,
      chunkIndex: 0,
      content: 'Course overview and document summary covering probability foundations, random variables, and inference.',
      semanticScore: 0.68,
    },
    {
      id: 2,
      documentId: 77,
      filename: 'Probability_Textbook.pdf',
      pageNumber: 9,
      chunkIndex: 8,
      content: 'Section 3.2 Deadlock prevention requires breaking at least one of the four Coffman conditions: mutual exclusion, hold and wait, no preemption, or circular wait.',
      semanticScore: 0.42,
    },
    {
      id: 3,
      documentId: 77,
      filename: 'Probability_Textbook.pdf',
      pageNumber: 14,
      chunkIndex: 13,
      content: 'Bayes Theorem defines posterior probability as P(A|B) = [P(B|A) * P(A)] / P(B), updating prior beliefs with likelihood evidence.',
      semanticScore: 0.58,
    },
  ];

  // 1) With embeddings: exact specific content on page 14 must outrank overview page 1
  const specificWithEmb = rankHybridCandidates(
    multiPagePdf,
    'give me the specific content about Bayes theorem in the pdf',
    [0.1],
    { topK: 3, minScore: 0.35, hybrid: true }
  );
  assert.ok(specificWithEmb.length >= 1);
  assert.equal(specificWithEmb[0].pageNumber, 14);

  // 2) Without embeddings (local ZIP mode without Gemini key): exact page 14 still passes minScore cleanly
  const unembeddedPdf = multiPagePdf.map((c) => ({ ...c, semanticScore: 0, embedding: null }));
  const specificNoEmb = rankHybridCandidates(
    unembeddedPdf,
    'give me the specific content about Bayes theorem in the pdf',
    null,
    { topK: 3, minScore: 0.35, hybrid: true }
  );
  assert.equal(specificNoEmb.length, 1);
  assert.equal(specificNoEmb[0].pageNumber, 14);
  assert.ok(specificNoEmb[0].score >= 0.6);

  // 3) Explicit page request retrieves page 9 first
  const pageTargeted = rankHybridCandidates(
    unembeddedPdf,
    'what is the specific content on page 9 of the pdf?',
    null,
    { topK: 3, minScore: 0.35, hybrid: true }
  );
  assert.ok(pageTargeted.length >= 1);
  assert.equal(pageTargeted[0].pageNumber, 9);

  // 4) Narrow topic summary does NOT pad with unrelated whole-PDF pages
  const topicSummary = rankHybridCandidates(
    unembeddedPdf,
    'give me a brief summary of deadlock prevention',
    null,
    { topK: 5, minScore: 0.35, hybrid: true }
  );
  assert.equal(topicSummary.length, 1);
  assert.equal(topicSummary[0].pageNumber, 9);
});

