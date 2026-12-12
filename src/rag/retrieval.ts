export interface RetrievalCandidate {
  id: number;
  documentId: number;
  filename: string;
  pageNumber: number;
  chunkIndex: number;
  content: string;
  semanticScore?: number; // Precomputed by pgvector or cosineSimilarity
  embedding?: number[] | null;
  isImage?: boolean;
  hasPdfBinary?: boolean;
}

export interface RankedChunk {
  id: number;
  documentId: number;
  filename: string;
  pageNumber: number;
  chunkIndex: number;
  content: string;
  semanticScore: number;
  keywordScore: number;
  score: number;
  isImage?: boolean;
  hasPdfBinary?: boolean;
}

export interface RankOptions {
  topK?: number;
  minScore?: number;
  hybrid?: boolean;
  semanticWeight?: number;
  documentIds?: number[];
}

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'could', 'did', 'do',
  'does', 'for', 'from', 'had', 'has', 'have', 'how', 'i', 'if', 'in', 'into',
  'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our', 'should', 'so', 'that',
  'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'to', 'us',
  'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will',
  'with', 'would', 'you', 'your', 'about', 'tell', 'explain', 'give', 'list',
]);

// Generic request / document wrapper words that dilute lexical coverage on specific PDF queries
const QUERY_META_WORDS = new Set([
  'pdf', 'doc', 'docs', 'document', 'documents', 'file', 'files', 'text',
  'specific', 'specifically', 'content', 'contents', 'detail', 'details',
  'detailed', 'info', 'information', 'please', 'show', 'find', 'get',
  'extract', 'write', 'provide', 'need', 'want', 'page', 'pages', 'pg',
  'mention', 'mentioned', 'mentions', 'say', 'says', 'stated', 'states',
  'regarding', 'according', 'based', 'exact', 'exactly', 'verbatim',
  'passage', 'passages', 'part', 'parts', 'uploaded', 'attached',
]);

const SUMMARY_INTENT_WORDS = new Set([
  'summarize', 'summarise', 'summary', 'overview', 'highlights', 'highlight',
  'takeaways', 'takeaway', 'tldr', 'brief', 'short', 'quick', 'full',
  'main', 'key', 'points', 'point', 'overall', 'outline',
]);

const COMMON_QUERY_WORDS = new Set([
  ...STOP_WORDS,
  'all', 'also', 'any', 'are', 'based', 'between', 'both', 'brief', 'briefly',
  'clauses', 'compare', 'comparison', 'conclusion', 'content', 'contents',
  'cost', 'costs', 'data', 'date', 'dates', 'deadline', 'deadlines', 'define',
  'definition', 'describe', 'detail', 'details', 'difference', 'differences',
  'doc', 'docs', 'document', 'documents', 'does', 'each', 'end', 'example',
  'examples', 'extract', 'file', 'files', 'find', 'first', 'five', 'following',
  'full', 'get', 'highlights', 'important', 'include', 'included', 'includes',
  'information', 'key', 'last', 'limit', 'limits', 'long', 'main', 'many',
  'mention', 'mentioned', 'mentions', 'more', 'most', 'much', 'name', 'names',
  'need', 'new', 'next', 'no', 'not', 'note', 'notes', 'number', 'numbers',
  'only', 'other', 'out', 'outline', 'over', 'overall', 'overview', 'page',
  'pages', 'part', 'parts', 'pdf', 'percent', 'percentage', 'period', 'plan',
  'please', 'point', 'points', 'policy', 'policies', 'price', 'process',
  'provide', 'purpose', 'question', 'quote', 'rate', 'rates', 'read', 'reason',
  'reasons', 'report', 'require', 'required', 'requirement', 'requirements',
  'response', 'result', 'results', 'return', 'review', 'risk', 'risks', 'role',
  'rule', 'rules', 'same', 'say', 'says', 'scope', 'section', 'sections',
  'security', 'see', 'service', 'services', 'set', 'short', 'show', 'since',
  'size', 'some', 'source', 'sources', 'specific', 'standard', 'start', 'state',
  'stated', 'states', 'status', 'step', 'steps', 'strict', 'summarize',
  'summary', 'support', 'system', 'systems', 'table', 'takeaways', 'target',
  'term', 'terms', 'text', 'than', 'three', 'time', 'timeline', 'title',
  'topic', 'topics', 'total', 'two', 'type', 'types', 'under', 'update', 'use',
  'used', 'user', 'users', 'using', 'value', 'values', 'version', 'very',
  'way', 'ways', 'well', 'whole', 'within', 'without', 'word', 'words', 'work',
  'works', 'year', 'years', 'yes',
]);

const SHORTHAND_TOKENS = new Set([
  'wat', 'wut', 'wht', 'hw', 'pls', 'plz', 'thx', 'u', 'ur', 'r', 'b4',
  'abt', 'cn', 'giv', 'sumry', 'summry', 'smry', 'info', 'expln', 'tll',
  'wats', 'whr', 'whn', 'becuz', 'bcz', 'shld', 'wld', 'cld', 'diff',
]);

/**
 * Returns true if the query is asking for a broad summary/overview of the indexed document(s).
 */
export function isSummaryIntentQuery(query: string): boolean {
  const normalized = query.toLowerCase().trim();
  if (!normalized) return false;
  return /\b(summari[sz]e|summary|overview|key\s+points?|key\s+takeaways?|main\s+points?|highlights?|tldr|tl;dr|brief\s+of|what\s+is\s+this\s+(doc|document|file|pdf|report)\s+about|give\s+(me\s+)?(a|the)\s+(brief|short|quick|full)?\s*(summary|overview))\b/i.test(
    normalized
  );
}

/**
 * Returns true if the query explicitly asks to retrieve or inspect an image, diagram, chart, figure, or screenshot.
 */
export function isImageIntentQuery(query: string): boolean {
  const normalized = query.toLowerCase().trim();
  if (!normalized) return false;
  return /\b(image|images|picture|pictures|photo|photos|diagram|diagrams|flowchart|chart|charts|graph|graphs|figure|figures|screenshot|screenshots|visual|visuals|illustration|blueprint|architecture\s+diagram)\b/i.test(
    normalized
  );
}

/**
 * Returns true if the query asks for a graph, plot, chart, curve, histogram, or probability/statistics visualization.
 */
export function isGraphIntentQuery(query: string): boolean {
  const normalized = query.toLowerCase().trim();
  if (!normalized) return false;
  return /\b(graph|graphs|plot|plots|plotting|chart|charts|curve|curves|bell\s+curve|histogram|histograms|distribution|distributions|normal\s+distribution|gaussian|binomial|poisson|exponential|uniform\s+distribution|chi[- ]?square|t[- ]?distribution|student'?s?\s*t|pmf|cdf|pdf\s+curve|density\s+curve|probability\s+(mass|density|curve|graph|plot|chart|distribution)|scatter\s*plot|scatter|regression\s*(line|plot|graph|chart)?|box\s*plot|bar\s*chart|line\s*chart|frequency\s*(distribution|table|graph|chart|histogram)|visuali[sz]e|sketch|draw\s+(the\s+)?(graph|curve|plot|chart|distribution)|figure|fig\.)\b/i.test(
    normalized
  );
}

/**
 * Returns true if a passage contains statistical distributions, numerical data tables, or figure/graph cues.
 */
export function chunkContainsStatisticalOrGraphCue(content: string): boolean {
  return /\b(figure|fig\.|graph|chart|plot|histogram|distribution|normal|gaussian|binomial|poisson|exponential|uniform|chi[- ]?square|variance|standard\s+deviation|regression|scatter|frequency|pmf|cdf|probability)\b|[μσλχ²]|p\s*\(\s*x\b/i.test(
    content
  );
}

/**
 * Fast heuristic to decide whether a query needs an LLM spell-normalization round-trip.
 * Clean queries whose tokens are standard English or exact matches in the document vocabulary
 * bypass the extra LLM call (saving ~500-900ms per answer), while typos/shorthand still invoke it.
 */
export function queryLikelyNeedsSpellCheck(query: string, vocabulary: string[] = []): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;

  const vocabSet = new Set(vocabulary.map((v) => v.toLowerCase()));
  const tokens = trimmed.toLowerCase().match(/[a-z][a-z0-9'-]*/g) ?? [];
  if (tokens.length === 0) return false;

  for (const rawToken of tokens) {
    const token = rawToken.replace(/^'+|'+$/g, '');
    if (!token) continue;
    if (SHORTHAND_TOKENS.has(token)) return true;
    // Allow numbers/codes/acronyms like q4, s1, 2fa, sla, arr, yoy
    if (/\d/.test(token)) continue;
    if (token.length <= 2) {
      if (!COMMON_QUERY_WORDS.has(token) && !vocabSet.has(token)) {
        return true;
      }
      continue;
    }
    if (COMMON_QUERY_WORDS.has(token) || vocabSet.has(token)) continue;
    // Allow simple plural/past-tense forms of known words (e.g., summaries/margins/deadlines)
    if (
      (token.endsWith('s') && (COMMON_QUERY_WORDS.has(token.slice(0, -1)) || vocabSet.has(token.slice(0, -1)))) ||
      (token.endsWith('es') && (COMMON_QUERY_WORDS.has(token.slice(0, -2)) || vocabSet.has(token.slice(0, -2)))) ||
      (token.endsWith('ed') && (COMMON_QUERY_WORDS.has(token.slice(0, -2)) || vocabSet.has(token.slice(0, -2)))) ||
      (token.endsWith('ing') && (COMMON_QUERY_WORDS.has(token.slice(0, -3)) || vocabSet.has(token.slice(0, -3))))
    ) {
      continue;
    }
    // Unknown word — may be misspelled or domain shorthand, so let LLM normalize it
    return true;
  }

  return false;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

/**
 * Extracts explicitly referenced page numbers from a user query (e.g. "page 7", "pages 4-6", "p. 12", "pg 3").
 */
export function extractRequestedPageNumbers(query: string): number[] {
  const pages = new Set<number>();
  const rangeRegex = /\b(?:pages?|pg\.?|p\.)\s*(\d{1,4})\s*(?:-|to|–)\s*(\d{1,4})\b/gi;
  let match: RegExpExecArray | null;
  while ((match = rangeRegex.exec(query)) !== null) {
    const start = Number.parseInt(match[1], 10);
    const end = Number.parseInt(match[2], 10);
    if (start >= 1 && end >= start && end - start <= 15) {
      for (let p = start; p <= end; p++) pages.add(p);
    }
  }

  const singleRegex = /\b(?:pages?|pg\.?|p\.)\s*(\d{1,4})\b/gi;
  while ((match = singleRegex.exec(query)) !== null) {
    const num = Number.parseInt(match[1], 10);
    if (num >= 1 && num <= 5000) {
      pages.add(num);
    }
  }

  return Array.from(pages).sort((a, b) => a - b);
}

export function tokenizeQuery(text: string): string[] {
  // Strip explicit "page N" references so bare page numbers don't act as noise tokens in keyword coverage
  const withoutPageRefs = text.replace(/\b(?:pages?|pg\.?|p\.)\s*\d{1,4}(?:\s*(?:-|to|–)\s*\d{1,4})?\b/gi, ' ');
  const baseTokens = withoutPageRefs
    .toLowerCase()
    .replace(/[^a-z0-9.\s-]/g, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^\.+|\.+$/g, ''))
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));

  const uniqueBase = Array.from(new Set(baseTokens));
  const specificTokens = uniqueBase.filter((token) => !QUERY_META_WORDS.has(token));
  return specificTokens.length > 0 ? specificTokens : uniqueBase;
}

/**
 * Returns the highest-signal search keywords for SQL lexical recall (ILIKE) across large PDFs.
 */
export function extractSearchKeywords(query: string, limit = 8): string[] {
  const tokens = tokenizeQuery(query).filter(
    (token) => token.length >= 3 && !SUMMARY_INTENT_WORDS.has(token)
  );
  // Prioritize longer / more specific technical terms and section identifiers (e.g. "3.2", "eigenvalue")
  return [...tokens]
    .sort((a, b) => {
      const aHasDigit = /\d/.test(a) ? 1 : 0;
      const bHasDigit = /\d/.test(b) ? 1 : 0;
      if (bHasDigit !== aHasDigit) return bHasDigit - aHasDigit;
      return b.length - a.length;
    })
    .slice(0, limit);
}

/**
 * Optimal String Alignment (Damerau-Levenshtein) edit distance supporting
 * insertions, deletions, substitutions, and adjacent character transpositions.
 */
export function damerauLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const lenA = a.length;
  const lenB = b.length;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;

  const dp: number[][] = Array.from({ length: lenA + 1 }, () => new Array(lenB + 1).fill(0));
  for (let i = 0; i <= lenA; i++) dp[i][0] = i;
  for (let j = 0; j <= lenB; j++) dp[0][j] = j;

  for (let i = 1; i <= lenA; i++) {
    for (let j = 1; j <= lenB; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1, // deletion
        dp[i][j - 1] + 1, // insertion
        dp[i - 1][j - 1] + cost // substitution
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1); // transposition
      }
      dp[i][j] = val;
    }
  }
  return dp[lenA][lenB];
}

export function maxAllowedTypoDistance(wordLength: number): number {
  if (wordLength <= 3) return 0;
  if (wordLength <= 5) return 1;
  if (wordLength <= 9) return 2;
  return 3;
}

/**
 * Returns a bounded fuzzy similarity in [0, 1] if two tokens are within safe typo edit distance,
 * or 0 if they are unrelated.
 */
export function findFuzzyTermSimilarity(queryToken: string, candidateToken: string): number {
  const a = queryToken.toLowerCase();
  const b = candidateToken.toLowerCase();
  if (a === b) return 1;

  const maxLen = Math.max(a.length, b.length);
  const minLen = Math.min(a.length, b.length);
  if (minLen < 4) return 0;

  const maxDist = maxAllowedTypoDistance(maxLen);
  if (maxDist === 0 || Math.abs(a.length - b.length) > maxDist) return 0;

  // Avoid false collisions on short 4-5 letter words with completely different starts/ends
  if (maxLen <= 5 && a[0] !== b[0] && a[a.length - 1] !== b[b.length - 1]) {
    return 0;
  }

  const dist = damerauLevenshtein(a, b);
  if (dist > maxDist) return 0;

  const similarity = 1 - dist / maxLen;
  return similarity >= 0.65 ? Number(similarity.toFixed(4)) : 0;
}

/**
 * Extracts salient domain terms from document texts and filenames to aid spell-correction.
 */
export function extractVocabularyTerms(texts: string[], limit = 250): string[] {
  const counts = new Map<string, { display: string; count: number }>();
  for (const text of texts) {
    const matches = text.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) ?? [];
    for (const raw of matches) {
      const lower = raw.toLowerCase();
      if (STOP_WORDS.has(lower) || lower.length < 3) continue;
      const existing = counts.get(lower);
      if (existing) {
        existing.count += 1;
        // Prefer capitalized / domain-cased display form (e.g., "Meridian", "SLA", "PagerDuty")
        if (existing.display === lower && raw !== lower) {
          existing.display = raw;
        }
      } else {
        counts.set(lower, { display: raw, count: 1 });
      }
    }
  }

  return Array.from(counts.values())
    .sort((a, b) => {
      const aProper = a.display !== a.display.toLowerCase() ? 1 : 0;
      const bProper = b.display !== b.display.toLowerCase() ? 1 : 0;
      if (bProper !== aProper) return bProper - aProper;
      return b.count - a.count;
    })
    .slice(0, limit)
    .map((entry) => entry.display);
}

/**
 * Checks whether a corrected query meaningfully changed spelling/wording compared to original
 * (ignoring casing, punctuation, and extra whitespace).
 */
export function hasMeaningfulQueryChange(original: string, corrected: string): boolean {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const a = norm(original);
  const b = norm(corrected);
  return Boolean(b) && a !== b;
}

/**
 * Deterministic local fallback that snaps misspelled tokens to the nearest matching term
 * in the indexed corpus vocabulary when within safe Damerau-Levenshtein distance.
 */
export function correctQueryWithVocabulary(
  query: string,
  vocabulary: string[]
): { resolvedQuery: string; wasCorrected: boolean } {
  if (!query.trim() || vocabulary.length === 0) {
    return { resolvedQuery: query.trim(), wasCorrected: false };
  }

  const vocabLower = new Map<string, string>();
  for (const term of vocabulary) {
    const lower = term.toLowerCase();
    if (!vocabLower.has(lower)) {
      vocabLower.set(lower, term);
    }
  }

  const resolvedQuery = query.replace(/[A-Za-z][A-Za-z0-9-]*/g, (token) => {
    const lower = token.toLowerCase();
    if (lower.length < 4 || STOP_WORDS.has(lower) || vocabLower.has(lower)) {
      return token;
    }

    let bestTerm: string | null = null;
    let bestSim = 0;
    for (const [candLower, candDisplay] of vocabLower.entries()) {
      const sim = findFuzzyTermSimilarity(lower, candLower);
      if (sim > bestSim) {
        bestSim = sim;
        bestTerm = candDisplay;
      }
    }

    return bestTerm && bestSim >= 0.72 ? bestTerm : token;
  });

  const trimmed = resolvedQuery.trim();
  return {
    resolvedQuery: trimmed,
    wasCorrected: hasMeaningfulQueryChange(query, trimmed),
  };
}

/**
 * Computes a bounded lexical relevance score in [0, 1] combining IDF-weighted query term coverage,
 * term frequency saturation (BM25-style), fuzzy typo resilience, and verbatim phrase bonus.
 */
export function computeKeywordScore(
  query: string,
  chunkText: string,
  precomputedTokens?: string[],
  idfMap?: Map<string, number>
): number {
  const queryTokens = precomputedTokens ?? tokenizeQuery(query);
  if (queryTokens.length === 0) return 0;

  const lowerChunk = chunkText.toLowerCase();
  const words = lowerChunk
    .replace(/[^a-z0-9.\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
  if (words.length === 0) return 0;

  const tfMap = new Map<string, number>();
  for (const w of words) {
    tfMap.set(w, (tfMap.get(w) ?? 0) + 1);
  }

  let matchedWeight = 0;
  let totalWeight = 0;
  let tfScoreSum = 0;
  const k1 = 1.5;

  for (const qt of queryTokens) {
    const termWeight = idfMap?.get(qt) ?? 1;
    totalWeight += termWeight;

    let freq = tfMap.get(qt) ?? 0;
    // Exact dotted section / code / hyphenated substring fallback (e.g. "3.2", "iso-27001")
    if (freq === 0 && (qt.includes('.') || qt.includes('-')) && lowerChunk.includes(qt)) {
      freq = 1.25;
    }
    // Partial stem / prefix match fallback for plurals & technical terms (length >= 4)
    if (freq === 0 && qt.length >= 4) {
      for (const [w, count] of tfMap.entries()) {
        if (w.startsWith(qt) || (w.length >= 4 && qt.startsWith(w))) {
          freq += count * 0.65;
        }
      }
    }
    // Fuzzy Damerau-Levenshtein typo tolerance for misspelled words (length >= 4)
    if (freq === 0 && qt.length >= 4) {
      let bestSim = 0;
      let bestCount = 0;
      for (const [w, count] of tfMap.entries()) {
        const sim = findFuzzyTermSimilarity(qt, w);
        if (sim > bestSim) {
          bestSim = sim;
          bestCount = count;
        }
      }
      if (bestSim >= 0.65 && bestCount > 0) {
        freq = bestCount * bestSim * 0.82;
      }
    }

    if (freq > 0) {
      matchedWeight += termWeight;
      tfScoreSum += termWeight * ((freq * (k1 + 1)) / (freq + k1));
    }
  }

  if (matchedWeight === 0 || totalWeight === 0) return 0;

  const coverage = matchedWeight / totalWeight;
  const saturatedTf = tfScoreSum / (totalWeight * (k1 + 1));

  // Bonus if a 2-word or 3-word phrase from the query appears verbatim in the chunk
  let phraseBonus = 0;
  if (queryTokens.length >= 2) {
    let matchedBigrams = 0;
    for (let i = 0; i < queryTokens.length - 1; i++) {
      const bigram = `${queryTokens[i]} ${queryTokens[i + 1]}`;
      if (lowerChunk.includes(bigram)) {
        matchedBigrams += 1;
      }
    }
    if (matchedBigrams >= 2) {
      phraseBonus = 0.18;
    } else if (matchedBigrams === 1) {
      phraseBonus = 0.12;
    }
  }

  return Math.min(1, coverage * 0.62 + saturatedTf * 0.3 + phraseBonus);
}

/**
 * Ranks retrieval candidates using semantic cosine similarity optionally fused with
 * IDF-weighted lexical BM25 scoring, page-number targeting, and threshold gating.
 */
export function rankHybridCandidates(
  candidates: RetrievalCandidate[],
  query: string,
  queryEmbedding: number[] | null,
  options: RankOptions = {}
): RankedChunk[] {
  const topK = Math.max(1, Math.min(20, options.topK ?? 5));
  const minScore = options.minScore ?? 0.35;
  const hybrid = options.hybrid ?? true;
  const semanticWeight = options.semanticWeight ?? 0.72;
  const keywordWeight = 1 - semanticWeight;

  const allowedDocIds =
    options.documentIds && options.documentIds.length > 0 ? new Set(options.documentIds) : null;

  const precomputedTokens = tokenizeQuery(query);
  const requestedPages = extractRequestedPageNumbers(query);
  const requestedPageSet = new Set(requestedPages);
  const imageIntent = isImageIntentQuery(query);
  const graphIntent = isGraphIntentQuery(query);

  const scopedCandidates: RetrievalCandidate[] = [];
  for (const candidate of candidates) {
    if (allowedDocIds && !allowedDocIds.has(candidate.documentId)) {
      continue;
    }
    scopedCandidates.push(candidate);
  }

  // Compute corpus-scoped IDF weights so rare, specific terms outweigh ubiquitous document words
  const idfMap = new Map<string, number>();
  if (scopedCandidates.length > 1 && precomputedTokens.length > 0) {
    const N = scopedCandidates.length;
    const lowerContents = scopedCandidates.map((c) => c.content.toLowerCase());
    for (const qt of precomputedTokens) {
      let df = 0;
      for (const lc of lowerContents) {
        if (lc.includes(qt)) df += 1;
      }
      // Smooth BM25 IDF bounded cleanly >= 0.45 so common terms still count partially
      const idf = Math.max(0.45, Math.log((N + 1) / (df + 0.5)) + 0.5);
      idfMap.set(qt, idf);
    }
  }

  const scored: RankedChunk[] = [];

  for (const candidate of scopedCandidates) {
    const hasExplicitSemanticScore =
      candidate.semanticScore !== undefined && candidate.semanticScore > 0;
    const hasComputableEmbedding = Boolean(
      queryEmbedding &&
        queryEmbedding.length > 0 &&
        candidate.embedding &&
        candidate.embedding.length > 0
    );
    const hasSemantic = hasExplicitSemanticScore || hasComputableEmbedding;

    let semanticScore = hasExplicitSemanticScore ? (candidate.semanticScore ?? 0) : 0;
    if (!hasExplicitSemanticScore && hasComputableEmbedding && queryEmbedding && candidate.embedding) {
      semanticScore = cosineSimilarity(queryEmbedding, candidate.embedding);
    }

    const keywordScore = computeKeywordScore(query, candidate.content, precomputedTokens, idfMap);

    let combinedScore: number;
    if (!hasSemantic) {
      // Pure lexical BM25 fallback when embeddings are unavailable (e.g. local mode without Gemini key)
      combinedScore = keywordScore;
    } else if (hybrid) {
      combinedScore = semanticScore * semanticWeight + keywordScore * keywordWeight;
      // Ensure strong specific lexical matches aren't buried under vague overview/summary pages
      if (keywordScore >= 0.45) {
        combinedScore = Math.max(combinedScore, keywordScore * 0.78 + semanticScore * 0.22);
      }
      // Boost strong exact keyword matches that also have reasonable semantic support
      if (keywordScore >= 0.55 && semanticScore >= 0.3) {
        combinedScore = Math.min(1, combinedScore + 0.06);
      }
    } else {
      combinedScore = semanticScore;
    }

    // Direct boost when the user explicitly asks about a specific page number (e.g. "page 9")
    if (requestedPageSet.size > 0 && requestedPageSet.has(candidate.pageNumber)) {
      const hasTopicTokens = precomputedTokens.some((t) => !SUMMARY_INTENT_WORDS.has(t));
      const pageFloor = hasTopicTokens
        ? Math.max(minScore + 0.15, 0.58 + keywordScore * 0.35)
        : 0.88;
      combinedScore = Math.min(1, Math.max(combinedScore + 0.25, pageFloor));
    }

    // Boost relevant image sources when the user explicitly requests a diagram/image/visual
    if (imageIntent && candidate.isImage && (keywordScore >= 0.12 || semanticScore >= 0.25)) {
      combinedScore = Math.min(1, combinedScore + 0.14);
    }

    // Boost statistical/figure passages when the user requests a probability/statistics graph or plot
    if (
      graphIntent &&
      !candidate.isImage &&
      chunkContainsStatisticalOrGraphCue(candidate.content) &&
      (keywordScore >= 0.18 || semanticScore >= 0.34)
    ) {
      combinedScore = Math.min(1, combinedScore + 0.1);
    }

    if (combinedScore >= minScore) {
      scored.push({
        id: candidate.id,
        documentId: candidate.documentId,
        filename: candidate.filename,
        pageNumber: candidate.pageNumber,
        chunkIndex: candidate.chunkIndex,
        content: candidate.content,
        semanticScore: Number(semanticScore.toFixed(4)),
        keywordScore: Number(keywordScore.toFixed(4)),
        score: Number(combinedScore.toFixed(4)),
        isImage: candidate.isImage,
        hasPdfBinary: candidate.hasPdfBinary,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const topRanked = scored.slice(0, topK);

  // Broad whole-document summary fallback: ONLY run when the user asked for a general
  // document summary (not a narrow topic-specific summary that already matched specific chunks).
  const hasSpecificTopicTokens = precomputedTokens.some((t) => !SUMMARY_INTENT_WORDS.has(t));
  const shouldSampleWholeDocSummary =
    isSummaryIntentQuery(query) &&
    scopedCandidates.length > 0 &&
    requestedPageSet.size === 0 &&
    (topRanked.length === 0 || (!hasSpecificTopicTokens && topRanked.length < Math.min(2, topK)));

  if (shouldSampleWholeDocSummary) {
    const ordered = [...scopedCandidates].sort((a, b) =>
      a.documentId !== b.documentId ? a.documentId - b.documentId : a.chunkIndex - b.chunkIndex
    );
    const chosenIds = new Set(topRanked.map((c) => c.id));
    const needed = topK - topRanked.length;
    const step = Math.max(1, Math.floor(ordered.length / Math.max(1, needed)));
    for (let i = 0; i < ordered.length && topRanked.length < topK; i += step) {
      const cand = ordered[i];
      if (chosenIds.has(cand.id)) continue;
      chosenIds.add(cand.id);
      topRanked.push({
        id: cand.id,
        documentId: cand.documentId,
        filename: cand.filename,
        pageNumber: cand.pageNumber,
        chunkIndex: cand.chunkIndex,
        content: cand.content,
        semanticScore: Number((cand.semanticScore ?? 0.65).toFixed(4)),
        keywordScore: 0.5,
        score: Number(Math.max(minScore, 0.62).toFixed(4)),
        isImage: cand.isImage,
      });
    }
  }

  // If user explicitly asks generically for images ("show all images", "retrieve images") and
  // there are indexed images in scope, include matching/available images even with generic wording.
  if (
    imageIntent &&
    !topRanked.some((c) => c.isImage) &&
    /\b(all|show|list|retrieve|display|get|uploaded|my)\s+(the\s+)?(images?|pictures?|photos?|diagrams?|visuals?)\b/i.test(
      query
    )
  ) {
    const imageCandidates = scopedCandidates.filter((c) => c.isImage);
    const chosenIds = new Set(topRanked.map((c) => c.id));
    for (const cand of imageCandidates.slice(0, topK)) {
      if (chosenIds.has(cand.id)) continue;
      topRanked.unshift({
        id: cand.id,
        documentId: cand.documentId,
        filename: cand.filename,
        pageNumber: cand.pageNumber,
        chunkIndex: cand.chunkIndex,
        content: cand.content,
        semanticScore: Number((cand.semanticScore ?? 0.72).toFixed(4)),
        keywordScore: 0.6,
        score: Number(Math.max(minScore, 0.72).toFixed(4)),
        isImage: true,
      });
    }
    return topRanked.slice(0, topK);
  }

  return topRanked;
}
