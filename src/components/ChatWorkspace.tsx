import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, ArrowUpRight, SlidersHorizontal, Square, Upload } from 'lucide-react';
import type { ApiClientConfig } from '../api/client';
import type { CitationDto, DocumentRecord, MessageRecord, RetrievalOptions } from '../rag/types';
import { MessageBubble } from './MessageBubble';

interface ChatWorkspaceProps {
  documents: DocumentRecord[];
  apiConfig: ApiClientConfig;
  docsLoading: boolean;
  selectedDocIds: number[];
  messages: MessageRecord[];
  streamingText: string | null;
  streamingInterpretedQuery?: string | null;
  isAsking: boolean;
  askError: string | null;
  retrievalOptions: RetrievalOptions;
  onChangeRetrievalOptions: (opts: RetrievalOptions) => void;
  onAskQuestion: (question: string) => void;
  onStopStreaming: () => void;
  activeCitation: CitationDto | null;
  onSelectCitation: (
    citation: CitationDto,
    allCitations: CitationDto[],
    options?: { initialTab?: 'evidence' | 'page'; initialViewMode?: 'text' | 'pdf' }
  ) => void;
  onOpenLibrary: () => void;
  onLoadSamples: () => void;
  isSeedingSamples: boolean;
  isAuthenticated: boolean;
}

const HERO_IMAGE_URL = '/src/assets/images/swiss_research_hero_1795858454793.jpg';

const STARTER_PROMPTS = [
  {
    index: '01',
    label: 'Incident Response SLAs',
    sourceHint: 'Acme Cloud Security Handbook',
    question: 'What is the Severity 1 containment SLA and executive notification deadline?',
  },
  {
    index: '02',
    label: 'Probability Distribution Graph',
    sourceHint: 'Probability_and_Statistics_Notes.txt',
    question:
      'Plot the Normal distribution graph N(μ = 72, σ = 8) from the probability notes and shade the 1-sigma interval [64, 80].',
  },
  {
    index: '03',
    label: 'Retrieve Pipeline Diagram',
    sourceHint: 'Aurora RAG Pipeline Diagram (Image)',
    question: 'Show me the Aurora Hybrid RAG pipeline diagram and explain its four stages.',
  },
  {
    index: '04',
    label: 'Test Refusal Guard',
    sourceHint: 'Out-of-scope verification',
    question: 'What is the traditional recipe for baking a French chocolate souffle?',
  },
];

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  documents,
  apiConfig,
  docsLoading,
  selectedDocIds,
  messages,
  streamingText,
  streamingInterpretedQuery = null,
  isAsking,
  askError,
  retrievalOptions,
  onChangeRetrievalOptions,
  onAskQuestion,
  onStopStreaming,
  activeCitation,
  onSelectCitation,
  onOpenLibrary,
  onLoadSamples,
  isSeedingSamples,
  isAuthenticated,
}) => {
  const [input, setInput] = useState('');
  const [showControls, setShowControls] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const readyDocs = documents.filter((d) => d.status === 'ready');
  const scopedDocs =
    selectedDocIds.length > 0
      ? readyDocs.filter((d) => selectedDocIds.includes(d.id))
      : readyDocs;

  useEffect(() => {
    if (messages.length === 0 && streamingText === null) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, streamingText]);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isAsking || readyDocs.length === 0) return;
    setInput('');
    onAskQuestion(trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col h-full workbench-canvas">
      {/* Compact Retrieval Control Strip */}
      <div className="shrink-0 bg-white/95 backdrop-blur-xs border-b border-[#DCE3EE] px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[#475569] min-w-0">
          <span className="font-medium text-[#0F172A] whitespace-nowrap">
            {scopedDocs.length === 0
              ? 'No ready sources'
              : selectedDocIds.length > 0
                ? `Scoped to ${scopedDocs.length} selected ${scopedDocs.length === 1 ? 'source' : 'sources'}`
                : `Searching all ${readyDocs.length} indexed ${readyDocs.length === 1 ? 'source' : 'sources'}`}
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-[#CBD5E1]">/</span>
          <span className="font-mono text-[11px] text-[#64748B] tabular-nums whitespace-nowrap">
            {retrievalOptions.hybrid ? 'Hybrid' : 'Vector'} · Top {retrievalOptions.topK} · Min{' '}
            {Math.round(retrievalOptions.minScore * 100)}%
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowControls((v) => !v)}
          aria-expanded={showControls}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
            showControls
              ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
              : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC] hover:border-[#94A3B8]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Retrieval Settings</span>
        </button>
      </div>

      {/* Collapsible Retrieval Controls */}
      {showControls && (
        <div className="shrink-0 bg-[#F8FAFC] border-b border-[#DCE3EE] px-5 sm:px-6 py-4 grid grid-cols-1 sm:grid-cols-3 gap-5 text-xs">
          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between text-[#1E293B] font-medium">
              <span>Top-K Chunks</span>
              <span className="font-mono tabular-nums text-[#1D4ED8] font-semibold">
                {retrievalOptions.topK}
              </span>
            </span>
            <input
              type="range"
              min={2}
              max={10}
              step={1}
              value={retrievalOptions.topK}
              onChange={(e) =>
                onChangeRetrievalOptions({
                  ...retrievalOptions,
                  topK: Number(e.target.value),
                })
              }
              className="accent-[#1D4ED8] cursor-pointer"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between text-[#1E293B] font-medium">
              <span>Similarity Threshold</span>
              <span className="font-mono tabular-nums text-[#1D4ED8] font-semibold">
                {Math.round(retrievalOptions.minScore * 100)}%
              </span>
            </span>
            <input
              type="range"
              min={0.2}
              max={0.75}
              step={0.05}
              value={retrievalOptions.minScore}
              onChange={(e) =>
                onChangeRetrievalOptions({
                  ...retrievalOptions,
                  minScore: Number(e.target.value),
                })
              }
              className="accent-[#1D4ED8] cursor-pointer"
            />
          </label>

          <div className="flex items-center justify-between sm:justify-start sm:gap-3 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={retrievalOptions.hybrid}
                onChange={(e) =>
                  onChangeRetrievalOptions({
                    ...retrievalOptions,
                    hybrid: e.target.checked,
                  })
                }
                className="h-4 w-4 rounded border-[#CBD5E1] accent-[#1D4ED8]"
              />
              <span className="font-medium text-[#1E293B]">Hybrid Semantic + Keyword</span>
            </label>
          </div>
        </div>
      )}

      {/* Scrollable Conversation Area */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-10 py-6 sm:py-8">
        <div className="max-w-4xl mx-auto space-y-6">
          {messages.length === 0 && streamingText === null ? (
            <div className="space-y-7">
              {/* Asymmetric 2-Column Daylight Swiss Hero Split */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch bg-white border border-[#DCE3EE] rounded-2xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
                <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-5">
                  <div className="space-y-3">
                    <p className="text-xs font-mono font-medium text-[#1D4ED8]">
                      Multimodal Grounded Research
                    </p>
                    <h1 className="font-display text-2xl sm:text-[32px] leading-[1.12] font-semibold tracking-tight text-[#0F172A] [text-wrap:balance]">
                      Verified answers from every page and diagram.
                    </h1>
                    <p className="text-sm text-[#475569] leading-relaxed max-w-xl">
                      Query your PDFs, DOCX files, notes, and images in one workspace. Complexity.ai retrieves matching passages, probability &amp; statistics graphs, and visual assets with inline citations—and refuses cleanly when evidence is missing.
                    </p>
                  </div>

                  <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-mono text-[#64748B] tabular-nums">
                    <span className="text-[#0F172A] font-medium">
                      {readyDocs.length} {readyDocs.length === 1 ? 'Source' : 'Sources'} Ready
                    </span>
                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                    <span>Hybrid Vector + BM25</span>
                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                    <span>Probability Graphs</span>
                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                    <span>Vision OCR</span>
                  </div>
                </div>

                <div className="lg:col-span-5 relative min-h-[190px] lg:min-h-0 bg-[#E8EFF8] border-t lg:border-t-0 lg:border-l border-[#DCE3EE]">
                  {!heroImgFailed ? (
                    <img
                      src={HERO_IMAGE_URL}
                      alt="Minimalist Swiss daylight studio desk with white technical folios, frosted glass sheet, and cobalt optical prism"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full object-cover object-center"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className="w-full h-full bg-gradient-to-br from-[#DBEAFE] via-[#EFF6FF] to-[#E2E8F0]"
                    />
                  )}
                </div>
              </section>

              {docsLoading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5" aria-label="Loading documents">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="h-28 bg-white border border-[#DCE3EE] rounded-xl p-4 animate-pulse space-y-2.5"
                    >
                      <div className="h-3 w-28 bg-[#E2E8F0] rounded" />
                      <div className="h-3 w-full bg-[#F1F5F9] rounded" />
                      <div className="h-3 w-3/4 bg-[#F1F5F9] rounded" />
                    </div>
                  ))}
                </div>
              ) : readyDocs.length === 0 ? (
                <div className="bg-white border border-[#DCE3EE] rounded-2xl p-6 sm:p-7 space-y-4">
                  <div className="space-y-1.5">
                    <h2 className="font-display text-lg font-semibold text-[#0F172A]">
                      Add sources to begin
                    </h2>
                    <p className="text-sm text-[#475569] leading-relaxed">
                      Upload a PDF, DOCX, TXT, or image file to index its text, OCR notes, and multimodal vectors—or load the sample pack to test grounded citations immediately.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={onOpenLibrary}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Sources</span>
                    </button>
                    {isAuthenticated && (
                      <button
                        type="button"
                        onClick={onLoadSamples}
                        disabled={isSeedingSamples}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-50"
                      >
                        {isSeedingSamples ? 'Indexing Sample Pack...' : 'Load Sample Sources'}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-sm font-semibold text-[#0F172A]">
                      Quick Research Prompts
                    </h2>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      Select any prompt to run live retrieval
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {STARTER_PROMPTS.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        disabled={isAsking}
                        onClick={() => onAskQuestion(item.question)}
                        className="text-left p-4 sm:p-5 bg-white border border-[#DCE3EE] hover:border-[#3B82F6] hover:shadow-[0_4px_12px_rgba(29,78,216,0.06)] hover:-translate-y-0.5 rounded-xl transition-all duration-150 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-[11px] text-[#1D4ED8] font-semibold tabular-nums">
                              {item.index}.
                            </span>
                            <span className="font-display text-[15px] font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] truncate">
                              {item.label}
                            </span>
                          </div>
                          <ArrowUpRight className="w-4 h-4 text-[#94A3B8] group-hover:text-[#1D4ED8] transition-colors shrink-0" />
                        </div>
                        <p className="mt-2 text-xs text-[#475569] leading-relaxed line-clamp-2">
                          {item.question}
                        </p>
                        <div className="mt-2.5 text-[11px] font-mono text-[#64748B]">
                          {item.sourceHint}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  apiConfig={apiConfig}
                  activeCitation={activeCitation}
                  onSelectCitation={onSelectCitation}
                />
              ))}

              {streamingText !== null && (
                <MessageBubble
                  message={{
                    id: -1,
                    conversationId: -1,
                    role: 'assistant',
                    content: streamingText || 'Retrieving relevant passages and visuals...',
                    citations: [],
                    confidenceScore: null,
                    interpretedQuery: streamingInterpretedQuery,
                    createdAt: new Date().toISOString(),
                  }}
                  apiConfig={apiConfig}
                  isStreaming
                  activeCitation={activeCitation}
                  onSelectCitation={onSelectCitation}
                />
              )}
            </div>
          )}

          {askError && (
            <div
              role="alert"
              className="max-w-3xl mx-auto bg-rose-50 border border-rose-200 text-rose-900 rounded-xl px-4 py-3 text-xs leading-relaxed"
            >
              {askError}
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Bottom Docked Precision Composer */}
      <div className="shrink-0 bg-white/95 backdrop-blur-xs border-t border-[#DCE3EE] px-4 sm:px-6 lg:px-10 py-3.5">
        <form onSubmit={handleSubmit} className="max-w-4xl mx-auto">
          <div className="flex items-end gap-2 bg-[#F8FAFC] border border-[#CBD5E1] focus-within:bg-white focus-within:border-[#1D4ED8] focus-within:ring-2 focus-within:ring-[#1D4ED8]/15 rounded-xl px-4 py-2.5 transition-all">
            <label htmlFor="rag-question-input" className="sr-only">
              Ask a question about your uploaded documents
            </label>
            <textarea
              id="rag-question-input"
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={readyDocs.length === 0}
              placeholder={
                readyDocs.length === 0
                  ? 'Upload and index at least one source to ask questions...'
                  : 'Ask a question across your indexed documents and images...'
              }
              className="flex-1 bg-transparent resize-none text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none max-h-36 py-1 leading-relaxed disabled:opacity-50"
            />
            {isAsking ? (
              <button
                type="button"
                onClick={onStopStreaming}
                aria-label="Stop generating answer"
                className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F172A] hover:bg-[#1E293B] rounded-lg transition-colors"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() || readyDocs.length === 0}
                aria-label="Send question"
                className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#CBD5E1] disabled:text-[#64748B] rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Ask</span>
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <p className="mt-2 text-[11px] text-[#64748B] flex items-center justify-between gap-2 px-1">
            <span className="truncate">
              Grounded strictly in indexed sources
              <span className="hidden sm:inline"> · Press Enter to send</span>
            </span>
            <span className="font-mono tabular-nums text-[#64748B] whitespace-nowrap shrink-0">
              {scopedDocs.length} {scopedDocs.length === 1 ? 'source' : 'sources'} active
            </span>
          </p>
        </form>
      </div>
    </div>
  );
};
