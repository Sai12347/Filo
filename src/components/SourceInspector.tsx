import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, FileText, Image as ImageIcon, Loader2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { getDocumentPages, type ApiClientConfig } from '../api/client';
import type { CitationDto, DocumentPageRecord, DocumentRecord } from '../rag/types';
import { DocumentImage } from './DocumentImage';
import { PdfPageCanvas } from './PdfPageCanvas';

export interface InspectorTarget {
  docId: number;
  filename: string;
  pageNumber: number;
  citation?: CitationDto;
  allCitations?: CitationDto[];
  initialTab?: 'evidence' | 'page';
  initialViewMode?: 'text' | 'pdf';
}

interface SourceInspectorProps {
  target: InspectorTarget | null;
  apiConfig: ApiClientConfig;
  onClose: () => void;
  onSelectCitation: (citation: CitationDto, allCitations: CitationDto[]) => void;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedPageText(pageText: string, snippet?: string): React.ReactNode {
  if (!snippet) return pageText;
  const cleanSnippet = snippet.replace(/\.\.\.$/, '').trim();
  const words = cleanSnippet.split(/\s+/).filter(Boolean);
  if (words.length < 4) return pageText;

  const anchorWords = words.slice(0, Math.min(8, words.length));
  const pattern = anchorWords.map(escapeRegex).join('\\s+');
  const match = new RegExp(pattern, 'i').exec(pageText);

  if (!match || match.index === undefined) return pageText;

  const startIdx = match.index;
  const endIdx = Math.min(
    pageText.length,
    startIdx + Math.max(match[0].length, Math.min(cleanSnippet.length, 320))
  );

  return (
    <>
      {pageText.slice(0, startIdx)}
      <mark className="bg-[#DBEAFE] text-[#0F172A] rounded px-0.5 py-0.5">
        {pageText.slice(startIdx, endIdx)}
      </mark>
      {pageText.slice(endIdx)}
    </>
  );
}

const RelevanceArcGauge: React.FC<{ percent: number }> = ({ percent }) => {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percent));
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
      <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke="#E2E8F0"
          strokeWidth="5"
        />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke="#1D4ED8"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <span className="absolute font-mono text-xs font-semibold text-[#0F172A] tabular-nums">
        {clamped}%
      </span>
    </div>
  );
};

export const SourceInspector: React.FC<SourceInspectorProps> = ({
  target,
  apiConfig,
  onClose,
  onSelectCitation,
}) => {
  const [tab, setTab] = useState<'evidence' | 'page'>('evidence');
  const [viewMode, setViewMode] = useState<'text' | 'pdf'>('text');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [docMeta, setDocMeta] = useState<DocumentRecord | null>(null);
  const [pages, setPages] = useState<DocumentPageRecord[]>([]);
  const [loadingPages, setLoadingPages] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setTab(target.initialTab ?? (target.citation ? 'evidence' : 'page'));
    setCurrentPage(target.pageNumber || 1);
    setViewMode(target.initialViewMode ?? 'text');
  }, [target]);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setLoadingPages(true);
    setPageError(null);

    getDocumentPages(apiConfig, target.docId)
      .then((res) => {
        if (cancelled) return;
        setDocMeta(res.document);
        setPages(res.pages);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPageError(err instanceof Error ? err.message : 'Unable to load source pages.');
      })
      .finally(() => {
        if (!cancelled) setLoadingPages(false);
      });

    return () => {
      cancelled = true;
    };
  }, [apiConfig, target?.docId]);

  if (!target) return null;

  const activePageObj = pages.find((p) => p.pageNumber === currentPage) ?? pages[0] ?? null;
  const totalPages = Math.max(pages.length, docMeta?.pageCount ?? 1);
  const citation = target.citation;
  const allCitations = target.allCitations ?? (citation ? [citation] : []);
  const isImageSource = Boolean(docMeta?.isImage || citation?.isImage);

  return (
    <motion.aside
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      aria-label="Source Inspector"
      className="fixed inset-y-0 right-0 z-30 w-full sm:w-[428px] xl:static xl:w-[428px] shrink-0 bg-white border-l border-[#DCE3EE] flex flex-col h-full shadow-2xl xl:shadow-none"
    >
      {/* Inspector Header */}
      <div className="px-5 py-4 border-b border-[#DCE3EE] bg-[#F8FAFC] flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
            {isImageSource ? (
              <ImageIcon className="w-4 h-4 text-[#0D9488] shrink-0" />
            ) : (
              <FileText className="w-4 h-4 text-[#1D4ED8] shrink-0" />
            )}
            <span title={target.filename} className="truncate font-display">
              {target.filename}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#64748B] font-mono tabular-nums">
            {isImageSource ? 'Visual Asset' : `Page ${currentPage} of ${totalPages}`}
            {citation ? ` · Citation [${citation.index}]` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close source inspector"
          className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0] rounded-lg transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Segmented Mode Tabs */}
      <div className="px-5 py-2.5 border-b border-[#DCE3EE] bg-white flex items-center justify-between gap-2">
        <div className="inline-flex items-center p-0.5 bg-[#EEF2F8] rounded-lg">
          {citation && (
            <button
              type="button"
              onClick={() => setTab('evidence')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'evidence'
                  ? 'bg-white text-[#1D4ED8] shadow-2xs font-semibold'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Evidence
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('page')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'page'
                ? 'bg-white text-[#1D4ED8] shadow-2xs font-semibold'
                : 'text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            {isImageSource ? 'Image Viewer' : 'Page Viewer'}
          </button>
        </div>

        {tab === 'page' && docMeta?.hasPdfBinary && (
          <div className="inline-flex items-center p-0.5 bg-[#EEF2F8] rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('text')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                viewMode === 'text' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B]'
              }`}
            >
              Text
            </button>
            <button
              type="button"
              onClick={() => setViewMode('pdf')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                viewMode === 'pdf' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B]'
              }`}
            >
              PDF
            </button>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        {tab === 'evidence' && citation ? (
          <>
            {/* Relevance Score Fusion Gauge */}
            <section className="p-4 bg-[#F8FAFC] border border-[#DCE3EE] rounded-xl space-y-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#0F172A]">Retrieval Relevance</span>
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                  {Math.round(citation.score * 100)}% combined
                </span>
              </div>

              <div className="flex items-center gap-4">
                <RelevanceArcGauge percent={Math.round(citation.score * 100)} />
                <div className="flex-1 space-y-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[#475569]">Semantic Similarity</span>
                      <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                        {Math.round(citation.semanticScore * 100)}%
                      </span>
                    </div>
                    <div className="h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#1D4ED8] rounded-full"
                        style={{ width: `${Math.round(citation.semanticScore * 100)}%` }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[#475569]">Keyword Overlap</span>
                      <span className="font-mono font-semibold text-[#0D9488] tabular-nums">
                        {Math.round(citation.keywordScore * 100)}%
                      </span>
                    </div>
                    <div className="h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0D9488] rounded-full"
                        style={{ width: `${Math.round(citation.keywordScore * 100)}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Retrieved Image Preview when Citation is a Visual Source */}
            {isImageSource && (
              <section className="space-y-2.5">
                <span className="text-xs font-semibold text-[#0F172A] block">Retrieved Image</span>
                <div className="p-2.5 bg-[#F1F5F9] rounded-xl border border-[#DCE3EE]">
                  <div className="rounded-lg overflow-hidden bg-white border border-[#DCE3EE]">
                    <DocumentImage
                      apiConfig={apiConfig}
                      docId={target.docId}
                      alt={target.filename}
                      className="w-full max-h-64 object-contain bg-[#F8FAFC]"
                    />
                  </div>
                </div>
              </section>
            )}

            {/* Passage / OCR Excerpt */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#0F172A]">
                  {isImageSource ? 'Visual & OCR Index Excerpt' : 'Cited Passage'}
                </span>
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                  {isImageSource ? 'Image' : `Page ${citation.page} · Chunk ${citation.chunkIndex + 1}`}
                </span>
              </div>
              <blockquote className="p-4 bg-[#F8FAFC] border border-[#DCE3EE] rounded-xl text-[13.5px] leading-[1.7] text-[#1E293B]">
                {citation.snippet}
              </blockquote>
              <button
                type="button"
                onClick={() => {
                  setCurrentPage(citation.page);
                  setTab('page');
                }}
                className="w-full py-2.5 px-3.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
              >
                {isImageSource
                  ? 'Open Full Image & OCR Notes'
                  : `Open Page ${citation.page} in Full Page Viewer`}
              </button>
            </section>

            {/* All Citations in Message */}
            {allCitations.length > 1 && (
              <section className="space-y-2.5 pt-3 border-t border-[#E2E8F0]">
                <h3 className="text-xs font-semibold text-[#475569]">
                  All Cited Sources ({allCitations.length})
                </h3>
                <ul className="space-y-2">
                  {allCitations.map((item) => {
                    const isCurrent =
                      item.index === citation.index &&
                      item.docId === citation.docId &&
                      item.chunkIndex === citation.chunkIndex;
                    return (
                      <li key={`${item.index}-${item.docId}-${item.chunkIndex}`}>
                        <button
                          type="button"
                          onClick={() => onSelectCitation(item, allCitations)}
                          className={`w-full text-left p-3 rounded-xl border transition-colors ${
                            isCurrent
                              ? 'bg-[#EFF6FF] border-[#93C5FD]'
                              : 'bg-white border-[#DCE3EE] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-[#0F172A] truncate">
                              <span className="font-mono font-semibold text-[#1D4ED8] mr-1.5">
                                [{item.index}]
                              </span>
                              {item.filename}
                            </span>
                            <span className="font-mono text-[11px] text-[#64748B] tabular-nums shrink-0">
                              {item.isImage ? 'Image' : `p. ${item.page}`} · {Math.round(item.score * 100)}%
                            </span>
                          </div>
                          <p className="mt-1.5 text-xs text-[#475569] line-clamp-2 leading-relaxed">
                            {item.snippet}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        ) : isImageSource ? (
          /* High-Resolution Image & Extracted OCR Viewer */
          <div className="space-y-5">
            <div className="p-3 bg-[#F1F5F9] rounded-xl border border-[#DCE3EE]">
              <div className="rounded-lg overflow-hidden bg-white border border-[#DCE3EE]">
                <DocumentImage
                  apiConfig={apiConfig}
                  docId={target.docId}
                  alt={target.filename}
                  className="w-full max-h-[420px] object-contain bg-[#F8FAFC]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#0F172A]">
                Extracted Visual & OCR Index
              </h3>
              {loadingPages ? (
                <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#64748B]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
                  <span>Loading visual index...</span>
                </div>
              ) : activePageObj ? (
                <div className="p-4 bg-[#F8FAFC] border border-[#DCE3EE] rounded-xl text-[12.5px] leading-[1.7] text-[#1E293B] whitespace-pre-wrap">
                  {activePageObj.content}
                </div>
              ) : (
                <p className="text-xs text-[#64748B]">No OCR index notes available for this image.</p>
              )}
            </div>
          </div>
        ) : (
          /* Full Page Text / PDF Viewer */
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#1E293B] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>

              <span className="font-mono text-xs text-[#475569] tabular-nums">
                Page {currentPage} / {totalPages}
              </span>

              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#1E293B] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] disabled:opacity-40"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {viewMode === 'pdf' && docMeta?.hasPdfBinary ? (
              <PdfPageCanvas apiConfig={apiConfig} docId={target.docId} pageNumber={currentPage} />
            ) : loadingPages ? (
              <div className="py-16 flex items-center justify-center gap-2 text-xs text-[#64748B]">
                <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
                <span>Loading page text...</span>
              </div>
            ) : pageError ? (
              <div className="p-4 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl">
                {pageError}
              </div>
            ) : activePageObj ? (
              <div className="p-3 bg-[#F1F5F9] rounded-xl border border-[#DCE3EE]">
                <div className="p-5 bg-white border border-[#DCE3EE] rounded-lg text-[13px] leading-[1.75] text-[#0F172A] whitespace-pre-wrap">
                  {citation && citation.page === currentPage
                    ? renderHighlightedPageText(activePageObj.content, citation.snippet)
                    : activePageObj.content}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#64748B]">No text extracted for this page.</p>
            )}
          </div>
        )}
      </div>
    </motion.aside>
  );
};
