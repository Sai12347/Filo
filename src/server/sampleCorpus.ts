import type { ExtractedPage } from '../rag/chunking.ts';
import type { EvalCase } from '../rag/types.ts';

export interface SampleDocSpec {
  id: number;
  filename: string;
  mimeType: string;
  imageAssetPath?: string;
  pages: ExtractedPage[];
}

export const SAMPLE_DOCUMENTS: SampleDocSpec[] = [
  {
    id: -101,
    filename: 'Acme_Cloud_Security_Handbook.txt',
    mimeType: 'text/plain',
    pages: [
      {
        pageNumber: 1,
        content: `ACME CLOUD SECURITY & INCIDENT RESPONSE HANDBOOK (v4.2)
Section 1: Incident Classification and Containment SLAs

Acme Cloud categorizes production security incidents into four severity tiers to guarantee predictable response timelines across all regional clusters.

Severity 1 (Critical): Active data exfiltration, unauthorized administrative access, or production outage impacting more than 10% of enterprise tenants. Containment SLA is strictly 15 minutes from initial alert triage. Executive leadership and the General Counsel must be notified within 45 minutes of declaration, and affected customers receive an initial status bulletin within 60 minutes.

Severity 2 (High): Suspected credential compromise without confirmed exfiltration, isolated tenant misconfiguration, or elevated WAF anomaly blocking legitimate traffic. Containment SLA is 60 minutes, with Engineering VP notification within 4 hours.

Severity 3 (Medium): Non-production vulnerability disclosure or minor policy violation. Remediation window is 5 business days.`,
      },
      {
        pageNumber: 2,
        content: `Section 2: Cryptographic Standards and Key Management

All customer data stored in Acme Cloud databases and object buckets must be encrypted at rest using AES-256-GCM with customer-isolated data encryption keys (DEKs). Key Encryption Keys (KEKs) are managed inside Hardware Security Modules (HSMs) and follow a mandatory 90-day automatic rotation schedule.

All service-to-service traffic inside production Kubernetes namespaces requires mutual TLS (mTLS) using TLS 1.3 with short-lived SPIFFE certificates that expire every 24 hours. Plaintext internal HTTP connections are blocked at the service mesh level by default.

Emergency break-glass access to production PostgreSQL instances requires dual-party approval from two Staff Security Engineers and automatically revokes after 2 hours.`,
      },
      {
        pageNumber: 3,
        content: `Section 3: Compliance, Audits, and Data Retention

Acme Cloud maintains continuous SOC 2 Type II and ISO 27001 certification, audited annually by Grant & Mercer LLP in October. Audit logs capturing authentication events, document deletions, and schema changes are immutable and retained in WORM (Write-Once-Read-Many) storage for exactly 7 years.

When an enterprise customer terminates their contract, all tenant documents, vector embeddings, and conversation records are cryptographically purged from primary databases within 30 calendar days and purged from encrypted cold backups within 90 calendar days.`,
      },
    ],
  },
  {
    id: -102,
    filename: 'Meridian_Q4_Operations_Report.txt',
    mimeType: 'text/plain',
    pages: [
      {
        pageNumber: 1,
        content: `MERIDIAN SYSTEMS — Q4 FINANCIAL & OPERATIONS REPORT
Executive Highlights

Meridian Systems closed Q4 with Annual Recurring Revenue (ARR) of $48.2 million, representing 34% year-over-year growth compared to $36.0 million in Q4 of the prior fiscal year.

Net Dollar Retention (NDR) across enterprise accounts reached 124%, driven by multi-department expansion of the Compliance Copilot module. Overall gross margin improved by 210 basis points to 81.4%, primarily due to inference batching optimizations and tiered vector index caching.

Total enterprise customers paying more than $50,000 annually grew to 312 organizations, including 41 net-new enterprise logos signed during Q4.`,
      },
      {
        pageNumber: 2,
        content: `Regional Performance and Expansion

North America contributed 64% of total Q4 revenue ($30.8M ARR), while EMEA accounted for 23% ($11.1M ARR). Asia-Pacific was our fastest-growing theater at 58% YoY growth, reaching $6.3M ARR following the launch of our Singapore data residency region in October and our Tokyo sales hub in November.

Average enterprise sales cycle length shortened from 74 days in Q3 to 61 days in Q4 after introducing automated security questionnaire workflows and pre-built SOC 2 evidence packages.`,
      },
      {
        pageNumber: 3,
        content: `Operating Expenses and Q1 Outlook

Quarterly Research & Development expenditure totaled $9.6 million (20% of revenue), focused on hybrid retrieval quality, PDF layout parsing, and low-latency streaming infrastructure. Sales & Marketing spend was $11.4 million, yielding a magic number of 1.08.

Cash and marketable securities stood at $72.5 million at quarter end with zero long-term debt. Management projects Q1 ARR to reach between $51.5 million and $52.8 million while maintaining free cash flow breakeven.`,
      },
    ],
  },
  {
    id: -103,
    filename: 'Aurora_RAG_Architecture_Spec.txt',
    mimeType: 'text/plain',
    pages: [
      {
        pageNumber: 1,
        content: `AURORA SOURCE-CITED RAG ARCHITECTURE SPECIFICATION
1. Ingestion and Chunking Pipeline

Uploaded PDF, DOCX, and TXT files undergo page-preserving text extraction so every chunk retains its exact document ID, 1-based page number, and sequential chunk index.

Extracted text is segmented into overlapping windows targeting 600 tokens per chunk with a 100-token overlap (~16.7% overlap ratio). Boundary heuristics prefer double-newline paragraph breaks and sentence-ending punctuation before falling back to word boundaries so factual statements are rarely severed mid-claim.`,
      },
      {
        pageNumber: 2,
        content: `2. Hybrid Vector + Lexical Retrieval Engine

Each chunk is embedded into a 1536-dimensional vector stored in PostgreSQL using the pgvector extension and indexed via an HNSW index with vector_cosine_ops.

At query time, Aurora executes a hybrid retrieval pass combining cosine similarity (weighted at 72%) with normalized BM25-style lexical term overlap (weighted at 28%). Combining semantic embeddings with exact keyword matching significantly improves recall for acronyms, error codes, SLA numbers, and proper nouns.

By default, retrieval returns the Top-5 chunks whose combined score meets or exceeds the minimum similarity threshold of 0.35. If zero chunks satisfy the threshold, the pipeline short-circuits and refuses to speculate.`,
      },
      {
        pageNumber: 3,
        content: `3. Grounded Generation and Citation Verification

Retrieved chunks are numbered [1] through [K] and passed into a strict system prompt instructing the model to rely exclusively on the provided context and attach inline [n] markers to every factual claim.

Post-generation, the Citation Service parses all bracketed references, discards any out-of-range indices, maps valid markers to their source filename, page number, and highlighted snippet, and computes an overall confidence score derived from the mean relevance score of the cited evidence chunks.`,
      },
    ],
  },
  {
    id: -104,
    filename: 'Aurora_RAG_Pipeline_Diagram.jpg',
    mimeType: 'image/jpeg',
    imageAssetPath: 'src/assets/images/aurora_rag_diagram_1795857001362.jpg',
    pages: [
      {
        pageNumber: 1,
        content: `IMAGE VISUAL & OCR INDEX — Aurora_RAG_Pipeline_Diagram.jpg
Title: AURORA HYBRID RAG PIPELINE
Visual Layout: Left-to-right 4-stage technical architecture flowchart on archival cream background with dark charcoal boxes and amber directional arrows.

Stage 1 Box: "PDF & Image Ingestion (Page Extraction + OCR)"
Stage 2 Box: "Gemini Embedding 2 (1536-dim Multimodal Vectors)"
Stage 3 Box: "Hybrid Search (pgvector Cosine + BM25 Lexical)"
Stage 4 Box: "Grounded Answer ([1][2] Exact Citations + Refusal Guard)"

Summary: Architecture diagram illustrating how Aurora ingests PDF documents and images via page extraction and OCR, generates 1536-dimensional multimodal embeddings with Gemini Embedding 2, performs hybrid pgvector cosine and BM25 lexical search, and produces grounded answers with [1][2] exact citations and refusal guardrails.`,
      },
    ],
  },
  {
    id: -105,
    filename: 'Probability_and_Statistics_Notes.txt',
    mimeType: 'text/plain',
    pages: [
      {
        pageNumber: 1,
        content: `PROBABILITY & STATISTICS REFERENCE NOTES (STAT-201)
Chapter 1: Normal Distribution and Empirical Rule

In the Fall Engineering Probability Midterm (N = 240 students), exam scores closely followed a Normal (Gaussian) distribution X ~ N(μ = 72, σ = 8), with mean μ = 72 points and standard deviation σ = 8 points.

Key Probability Intervals:
- Within 1 standard deviation [64, 80]: P(64 ≤ X ≤ 80) ≈ 68.27%
- Within 2 standard deviations [56, 88]: P(56 ≤ X ≤ 88) ≈ 95.45%
- Distinction threshold (X ≥ 84, z = +1.5): P(X ≥ 84) ≈ 6.68%

Score Frequency Histogram (Class Intervals):
- 48–56: 6 students
- 56–64: 32 students
- 64–72: 82 students
- 72–80: 81 students
- 80–88: 33 students
- 88–96: 6 students`,
      },
      {
        pageNumber: 2,
        content: `Chapter 2: Discrete Probability Distributions (Binomial & Poisson)

1. Binomial Distribution — Sensor Quality Control:
A production line tests batches of n = 10 micro-sensors where each sensor has an independent defect probability p = 0.35, modeled by X ~ Binomial(n = 10, p = 0.35). Expected defects per batch μ = np = 3.5 with standard deviation σ = 1.508. The probability of observing at most 3 defects is P(X ≤ 3) ≈ 51.38%.

2. Poisson Distribution — Cloud Gateway Request Arrivals:
During steady-state operation, API error alerts arrive at an average rate of λ = 4 alerts per hour, modeled by Y ~ Poisson(λ = 4). Mean μ = 4, variance σ² = 4, standard deviation σ = 2.0. The probability of 6 or more alerts in an hour is P(Y ≥ 6) ≈ 21.49%.`,
      },
      {
        pageNumber: 3,
        content: `Chapter 3: Linear Regression & Exponential Waiting Times

1. Study Hours (x) vs. Midterm Score (y) Scatter Dataset:
Paired observations from 8 randomly sampled students:
(x = 2, y = 54), (x = 3, y = 60), (x = 4, y = 65), (x = 5, y = 70), (x = 6, y = 74), (x = 7, y = 81), (x = 8, y = 85), (x = 9, y = 91).
Ordinary Least Squares (OLS) regression shows a strong positive linear relationship between weekly study hours and exam score.

2. Exponential Waiting Time Distribution:
Time between consecutive help-desk tickets follows an Exponential distribution T ~ Exponential(λ = 0.5 per minute), giving a mean inter-arrival time of 1/λ = 2.0 minutes and P(T ≤ 2) = 1 - e^(-1) ≈ 63.21%.`,
      },
    ],
  },
];

export const SAMPLE_EVAL_CASES: EvalCase[] = [
  {
    id: 'eval-sev1-sla',
    category: 'Security Policy',
    question: 'What is the Severity 1 containment SLA and executive notification deadline?',
    expectedFilename: 'Acme_Cloud_Security_Handbook.txt',
    expectedPage: 1,
    expectedKeywords: ['15 minutes', '45 minutes'],
    expectRefusal: false,
  },
  {
    id: 'eval-key-rotation',
    category: 'Cryptography',
    question: 'How often are HSM Key Encryption Keys rotated and how long do SPIFFE certificates last?',
    expectedFilename: 'Acme_Cloud_Security_Handbook.txt',
    expectedPage: 2,
    expectedKeywords: ['90', '24 hours'],
    expectRefusal: false,
  },
  {
    id: 'eval-q4-arr',
    category: 'Financials',
    question: 'What was Meridian Systems Q4 ARR, YoY growth rate, and gross margin?',
    expectedFilename: 'Meridian_Q4_Operations_Report.txt',
    expectedPage: 1,
    expectedKeywords: ['48.2', '34%', '81.4%'],
    expectRefusal: false,
  },
  {
    id: 'eval-hybrid-weights',
    category: 'Architecture',
    question: 'What semantic and lexical weights does Aurora use for hybrid retrieval, and what is the default chunk size?',
    expectedFilename: 'Aurora_RAG_Architecture_Spec.txt',
    expectedPage: 2,
    expectedKeywords: ['72%', '28%', '600'],
    expectRefusal: false,
  },
  {
    id: 'eval-refusal-out-of-scope',
    category: 'Hallucination Guard',
    question: 'What is the traditional French recipe for baking a chocolate souffle at home?',
    expectedKeywords: [],
    expectRefusal: true,
  },
];
