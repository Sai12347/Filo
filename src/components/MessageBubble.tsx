import React from 'react';
import {
  BookOpen,
  AlertCircle,
  Image as ImageIcon,
  TrendingUp,
  FileText,
  Loader2,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { ApiClientConfig } from '../api/client';
import { isNotFoundAnswer, parseAnswerSegments } from '../rag/citations';
import { parseAnswerWithGraphs } from '../rag/graphing';
import { chunkContainsStatisticalOrGraphCue } from '../rag/retrieval';
import type { CitationDto, MessageRecord } from '../rag/types';
import { DocumentImage } from './DocumentImage';
import { PdfPageCanvas } from './PdfPageCanvas';
import { RetrievedGraphCard } from './RetrievedGraphCard';

interface MessageBubbleProps {
  message: MessageRecord;
  apiConfig: ApiClientConfig;
  isStreaming?: boolean;
  activeCitation: CitationDto | null;
  onSelectCitation: (
    citation: CitationDto,
    allCitations: CitationDto[],
    options?: { initialTab?: 'evidence' | 'page'; initialViewMode?: 'text' | 'pdf' }
  ) => void;
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({
  message,
  apiConfig,
  isStreaming = false,
  activeCitation,
  onSelectCitation,
}) => {
  if (message.role === 'user') {
    return (
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
        className="flex justify-end"
      >
        <div className="max-w-2xl bg-[#1D4ED8] text-white rounded-2xl rounded-tr-sm px-5 py-3.5 text-sm leading-relaxed shadow-[0_2px_10px_rgba(29,78,216,0.16)]">
          {message.content}
        </div>
      </motion.div>
    );
  }

  const citationByIndex = new Map<number, CitationDto>();
  for (const c of message.citations) {
    citationByIndex.set(c.index, c);
  }

  const { cleanText, graphs, hasPendingGraphBlock } = parseAnswerWithGraphs(message.content);
  const maxCitationIndex =
    message.citations.length > 0
      ? Math.max(...message.citations.map((c) => c.index))
      : 12;
  const segments = parseAnswerSegments(cleanText, maxCitationIndex);
  const refused = !isStreaming && isNotFoundAnswer(cleanText);
  const confidencePct =
    message.confidenceScore !== null && message.confidenceScore > 0
      ? Math.round(message.confidenceScore * 100)
      : null;

  // Deduplicated inline PDF page previews for cited PDFs with statistical / figure content
  const pdfFigureCitations: CitationDto[] = [];
  if (!isStreaming && !refused) {
    const seenPdfPages = new Set<string>();
    for (const c of message.citations) {
      if (!c.hasPdfBinary || c.isImage) continue;
      if (graphs.length === 0 && !chunkContainsStatisticalOrGraphCue(c.snippet)) continue;
      const key = `${c.docId}:${c.page}`;
      if (seenPdfPages.has(key)) continue;
      seenPdfPages.add(key);
      pdfFigureCitations.push(c);
      if (pdfFigureCitations.length >= 2) break;
    }
  }

  return (
    <motion.article
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="flex flex-col gap-3 max-w-3xl"
    >
      <div className="bg-white border border-[#DCE3EE] rounded-2xl px-6 py-5 text-[15px] leading-[1.7] text-[#0F172A] shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        {message.interpretedQuery && (
          <div className="mb-3.5 pb-3 border-b border-[#E2E8F0] flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
            <span className="font-mono text-[11px] font-semibold text-[#1D4ED8]">
              Interpreted as
            </span>
            <span className="font-medium text-[#334155]">
              “{message.interpretedQuery}”
            </span>
          </div>
        )}
        <div className="whitespace-pre-wrap break-words">
          {segments.map((seg, idx) => {
            if (seg.type === 'text') {
              return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
            }
            const citation = citationByIndex.get(seg.index);
            if (!citation) {
              return (
                <span key={idx} className="font-mono text-xs text-[#94A3B8] mx-0.5">
                  [{seg.index}]
                </span>
              );
            }
            const isSelected =
              activeCitation &&
              activeCitation.docId === citation.docId &&
              activeCitation.page === citation.page &&
              activeCitation.chunkIndex === citation.chunkIndex;

            return (
              <button
                key={idx}
                type="button"
                onClick={() => onSelectCitation(citation, message.citations)}
                aria-label={`Inspect citation ${seg.index}: ${citation.filename} page ${citation.page}`}
                title={`${citation.filename} — ${citation.isImage ? 'Image' : `Page ${citation.page}`} (${Math.round(citation.score * 100)}% relevance)`}
                className={`inline-flex items-center justify-center font-mono text-[11px] font-semibold leading-none px-1.5 py-0.5 mx-0.5 -translate-y-0.5 rounded border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                  isSelected
                    ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                    : 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] hover:bg-[#DBEAFE]'
                }`}
              >
                [{seg.index}]
              </button>
            );
          })}
          {isStreaming && (
            <span
              aria-hidden="true"
              className="inline-block w-1.5 h-4 ml-1 align-middle bg-[#1D4ED8] animate-pulse"
            />
          )}
        </div>

        {/* Streaming Graph Construction Indicator */}
        {isStreaming && hasPendingGraphBlock && (
          <div className="mt-4 pt-3 border-t border-[#E2E8F0] flex items-center gap-2 text-xs text-[#1D4ED8] font-medium">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>Plotting interactive graph from retrieved data...</span>
          </div>
        )}

        {/* Refusal Footnote */}
        {!isStreaming && refused && (
          <div className="mt-4 pt-3.5 border-t border-[#E2E8F0] flex items-center gap-2 text-xs text-[#64748B]">
            <AlertCircle className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
            <span>No passages in the selected sources met the similarity threshold for this question.</span>
          </div>
        )}

        {/* Retrieved Interactive Probability & Statistics Graphs */}
        {!isStreaming && !refused && graphs.length > 0 && (
          <div className="mt-5 pt-4 border-t border-[#E2E8F0] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                <TrendingUp className="w-3.5 h-3.5 text-[#1D4ED8]" />
                <span>
                  Retrieved {graphs.length === 1 ? 'Graph' : 'Graphs'}{' '}
                  <span className="font-mono font-normal text-[#64748B] tabular-nums">
                    ({graphs.length})
                  </span>
                </span>
              </div>
              <span className="font-mono text-[11px] text-[#64748B]">
                Computed from cited parameters
              </span>
            </div>
            <div className="space-y-3.5">
              {graphs.map((graphSpec) => {
                const matchedCitation =
                  (graphSpec.citationIndex
                    ? citationByIndex.get(graphSpec.citationIndex)
                    : undefined) ?? message.citations.find((c) => !c.isImage);
                return (
                  <RetrievedGraphCard
                    key={graphSpec.id}
                    spec={graphSpec}
                    citation={matchedCitation}
                    onInspectCitation={
                      matchedCitation
                        ? () => onSelectCitation(matchedCitation, message.citations)
                        : undefined
                    }
                  />
                );
              })}
            </div>
          </div>
        )}

        {/* Retrieved Inline PDF Page Figures */}
        {!isStreaming && !refused && pdfFigureCitations.length > 0 && (
          <div className="mt-5 pt-4 border-t border-[#E2E8F0] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                <FileText className="w-3.5 h-3.5 text-[#0D9488]" />
                <span>
                  Retrieved PDF Page {pdfFigureCitations.length === 1 ? 'Figure' : 'Figures'}
                </span>
              </div>
              <span className="font-mono text-[11px] text-[#64748B]">
                Click page to inspect full PDF
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3">
              {pdfFigureCitations.map((citation) => (
                <div
                  key={`pdf-fig-${citation.docId}-${citation.page}`}
                  className="rounded-xl border border-[#DCE3EE] bg-[#F8FAFC] overflow-hidden"
                >
                  <div className="px-3.5 py-2 bg-white border-b border-[#DCE3EE] flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-[#0F172A]">
                      <span className="font-mono font-semibold text-[#1D4ED8] mr-1.5">
                        [{citation.index}]
                      </span>
                      {citation.filename}
                      <span className="font-mono text-[11px] text-[#64748B] ml-2">
                        Page {citation.page}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onSelectCitation(citation, message.citations, {
                          initialTab: 'page',
                          initialViewMode: 'pdf',
                        })
                      }
                      className="text-[11px] font-semibold text-[#1D4ED8] hover:underline shrink-0"
                    >
                      Open PDF Viewer
                    </button>
                  </div>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      onSelectCitation(citation, message.citations, {
                        initialTab: 'page',
                        initialViewMode: 'pdf',
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectCitation(citation, message.citations, {
                          initialTab: 'page',
                          initialViewMode: 'pdf',
                        });
                      }
                    }}
                    className="p-2.5 cursor-pointer hover:bg-[#EFF6FF]/50 transition-colors"
                  >
                    <PdfPageCanvas
                      apiConfig={apiConfig}
                      docId={citation.docId}
                      pageNumber={citation.page}
                      compact
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Retrieved Visual Sources Gallery */}
        {!isStreaming && !refused && message.citations.some((c) => c.isImage) && (
          <div className="mt-5 pt-4 border-t border-[#E2E8F0] space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
              <ImageIcon className="w-3.5 h-3.5 text-[#0D9488]" />
              <span>Retrieved Images</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {message.citations
                .filter((c) => c.isImage)
                .map((citation) => {
                  const isSelected =
                    activeCitation &&
                    activeCitation.docId === citation.docId &&
                    activeCitation.chunkIndex === citation.chunkIndex;

                  return (
                    <button
                      key={`img-${citation.index}-${citation.docId}`}
                      type="button"
                      onClick={() => onSelectCitation(citation, message.citations)}
                      aria-label={`Inspect retrieved image ${citation.filename}`}
                      className={`group text-left rounded-xl overflow-hidden border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                        isSelected
                          ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]/30 bg-[#EFF6FF]'
                          : 'border-[#DCE3EE] bg-[#F8FAFC] hover:border-[#3B82F6]'
                      }`}
                    >
                      <div className="aspect-[16/10] w-full bg-[#F1F5F9] overflow-hidden border-b border-[#DCE3EE]">
                        <DocumentImage
                          apiConfig={apiConfig}
                          docId={citation.docId}
                          alt={citation.filename}
                          className="w-full h-full object-contain bg-[#F8FAFC] group-hover:scale-[1.02] transition-transform duration-200"
                        />
                      </div>
                      <div className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-[#0F172A]">
                          <span className="font-mono font-semibold text-[#1D4ED8] mr-1.5">
                            [{citation.index}]
                          </span>
                          {citation.filename}
                        </span>
                        <span className="font-mono text-[11px] text-[#64748B] tabular-nums shrink-0">
                          {Math.round(citation.score * 100)}%
                        </span>
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        {/* Grounded Footnotes & Confidence Bar */}
        {!isStreaming && !refused && message.citations.length > 0 && (
          <div className="mt-5 pt-4 border-t border-[#E2E8F0] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
              <div className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
                <BookOpen className="w-3.5 h-3.5 text-[#1D4ED8]" />
                <span>
                  Cited Sources{' '}
                  <span className="font-mono font-normal text-[#64748B] tabular-nums">
                    ({message.citations.length})
                  </span>
                </span>
              </div>

              {confidencePct !== null && (
                <div className="flex items-center gap-2">
                  <div className="w-16 h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#1D4ED8] rounded-full"
                      style={{ width: `${confidencePct}%` }}
                    />
                  </div>
                  <span className="font-mono text-xs text-[#334155] tabular-nums">
                    Confidence {confidencePct}%
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-x-5 gap-y-1.5">
              {message.citations.map((citation) => {
                const isSelected =
                  activeCitation &&
                  activeCitation.docId === citation.docId &&
                  activeCitation.page === citation.page &&
                  activeCitation.chunkIndex === citation.chunkIndex;

                return (
                  <button
                    key={`${citation.index}-${citation.docId}-${citation.chunkIndex}`}
                    type="button"
                    onClick={() => onSelectCitation(citation, message.citations)}
                    className={`group inline-flex items-center gap-1.5 text-xs text-left py-1 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                      isSelected
                        ? 'text-[#1D4ED8] font-semibold'
                        : 'text-[#475569] hover:text-[#1D4ED8]'
                    }`}
                  >
                    <span className="font-mono font-semibold text-[#1D4ED8]">
                      [{citation.index}]
                    </span>
                    <span className="truncate max-w-[210px] group-hover:underline">
                      {citation.filename}
                    </span>
                    <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                    <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                      {citation.isImage ? 'Image' : `p. ${citation.page}`}
                    </span>
                    <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                    <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                      {Math.round(citation.score * 100)}%
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </motion.article>
  );
};
