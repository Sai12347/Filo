import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Play, XCircle } from 'lucide-react';
import { getEvalCases, runEvalSuite, type ApiClientConfig } from '../api/client';
import type { CitationDto, EvalCase, EvalResult, RetrievalOptions } from '../rag/types';

interface EvaluateViewProps {
  apiConfig: ApiClientConfig;
  retrievalOptions: RetrievalOptions;
  onSelectCitation: (citation: CitationDto, allCitations: CitationDto[]) => void;
}

export const EvaluateView: React.FC<EvaluateViewProps> = ({
  apiConfig,
  retrievalOptions,
  onSelectCitation,
}) => {
  const [cases, setCases] = useState<EvalCase[]>([]);
  const [resultsById, setResultsById] = useState<Record<string, EvalResult>>({});
  const [runningIds, setRunningIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getEvalCases(apiConfig)
      .then((list) => {
        if (!cancelled) setCases(list);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load evaluation cases.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [apiConfig]);

  const runCases = async (caseIds?: string[]) => {
    setError(null);
    const targetIds = caseIds ?? cases.map((c) => c.id);
    setRunningIds((prev) => new Set([...prev, ...targetIds]));
    try {
      const response = await runEvalSuite(apiConfig, {
        caseIds: targetIds,
        topK: retrievalOptions.topK,
        minScore: retrievalOptions.minScore,
        hybrid: retrievalOptions.hybrid,
      });
      setResultsById((prev) => {
        const next = { ...prev };
        for (const r of response.results) {
          next[r.caseId] = r;
        }
        return next;
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Evaluation run failed.');
    } finally {
      setRunningIds((prev) => {
        const next = new Set(prev);
        for (const id of targetIds) next.delete(id);
        return next;
      });
    }
  };

  const completedResults = Object.values(resultsById);
  const passedCount = completedResults.filter((r) => r.passed).length;
  const isRunningAny = runningIds.size > 0;

  return (
    <div className="flex-1 overflow-y-auto workbench-canvas px-4 sm:px-8 py-7">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[#DCE3EE]">
          <div className="max-w-2xl">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#0F172A]">
              Groundedness Evaluation Suite
            </h1>
            <p className="mt-1 text-sm text-[#475569]">
              Run deterministic Q&A checks against the live retrieval and generation pipeline to verify exact source attribution, factual recall, and out-of-scope refusal.
            </p>
          </div>

          <button
            type="button"
            disabled={isRunningAny || cases.length === 0}
            onClick={() => void runCases()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shadow-xs"
          >
            {isRunningAny ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>{isRunningAny ? 'Running Checks...' : `Run All ${cases.length} Checks`}</span>
          </button>
        </div>

        {completedResults.length > 0 && (
          <div className="bg-[#0F172A] text-white rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-4 font-mono tabular-nums">
              <span className="font-semibold text-[#60A5FA]">
                Passed: {passedCount} / {completedResults.length}
              </span>
              <span aria-hidden="true" className="text-[#334155]">/</span>
              <span className="text-[#CBD5E1]">
                Mode: {retrievalOptions.hybrid ? 'Hybrid' : 'Vector-only'} · Top-{retrievalOptions.topK}
              </span>
            </div>
            <span className="font-mono text-[#94A3B8] tabular-nums">
              Avg latency{' '}
              {Math.round(
                completedResults.reduce((s, r) => s + r.latencyMs, 0) / completedResults.length
              )}{' '}
              ms
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="bg-rose-50 border border-rose-200 text-rose-900 rounded-xl px-4 py-3 text-xs"
          >
            {error}
          </div>
        )}

        <div className="space-y-3.5">
          {cases.map((evalCase, idx) => {
            const result = resultsById[evalCase.id];
            const isRunning = runningIds.has(evalCase.id);
            const num = String(idx + 1).padStart(2, '0');

            return (
              <article
                key={evalCase.id}
                className="bg-white border border-[#DCE3EE] rounded-2xl p-5 space-y-3 shadow-[0_1px_3px_rgba(15,23,42,0.03)]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-[#64748B]">
                      <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                        {num}.
                      </span>
                      <span className="font-medium text-[#1E293B]">{evalCase.category}</span>
                      <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                      <span className="font-mono text-[11px]">
                        {evalCase.expectRefusal
                          ? 'Expects strict refusal'
                          : `${evalCase.expectedFilename} · p. ${evalCase.expectedPage}`}
                      </span>
                    </div>
                    <h2 className="font-display text-base font-semibold text-[#0F172A]">
                      {evalCase.question}
                    </h2>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {result && (
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          result.passed ? 'text-[#059669]' : 'text-[#DC2626]'
                        }`}
                      >
                        {result.passed ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : (
                          <XCircle className="w-4 h-4" />
                        )}
                        <span>{result.passed ? 'Pass' : 'Fail'}</span>
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => void runCases([evalCase.id])}
                      aria-label={`Run check: ${evalCase.category}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1E293B] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] hover:border-[#94A3B8] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {isRunning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                      ) : (
                        <Play className="w-3 h-3 text-[#1D4ED8]" />
                      )}
                      <span>Run</span>
                    </button>
                  </div>
                </div>

                {result && (
                  <div className="pt-3.5 border-t border-[#E2E8F0] space-y-2.5 text-xs">
                    <p className="text-[#1E293B] leading-relaxed whitespace-pre-wrap">
                      {result.answer}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#64748B]">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className={result.checks.refusalCheck ? 'text-[#059669]' : 'text-[#DC2626]'}>
                          Refusal Guard: {result.checks.refusalCheck ? 'OK' : 'FAIL'}
                        </span>
                        <span className={result.checks.citationCheck ? 'text-[#059669]' : 'text-[#DC2626]'}>
                          Citations: {result.checks.citationCheck ? 'OK' : 'FAIL'}
                        </span>
                        <span className={result.checks.keywordCheck ? 'text-[#059669]' : 'text-[#DC2626]'}>
                          Keywords: {result.checks.keywordCheck ? 'OK' : 'FAIL'}
                        </span>
                        <span className={result.checks.sourceMatchCheck ? 'text-[#059669]' : 'text-[#DC2626]'}>
                          Source Match: {result.checks.sourceMatchCheck ? 'OK' : 'FAIL'}
                        </span>
                      </div>
                      <span>
                        {result.latencyMs} ms
                        {result.confidenceScore > 0
                          ? ` · Confidence ${Math.round(result.confidenceScore * 100)}%`
                          : ''}
                      </span>
                    </div>

                    {result.citations.length > 0 && (
                      <div className="flex flex-wrap gap-3 pt-1">
                        {result.citations.map((c) => (
                          <button
                            key={`${c.index}-${c.docId}-${c.chunkIndex}`}
                            type="button"
                            onClick={() => onSelectCitation(c, result.citations)}
                            className="text-xs text-[#1D4ED8] hover:underline font-mono tabular-nums"
                          >
                            [{c.index}] {c.filename} {c.isImage ? 'Image' : `p. ${c.page}`} ({Math.round(c.score * 100)}%)
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
};
