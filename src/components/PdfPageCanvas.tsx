import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { fetchDocumentPdfArrayBuffer, type ApiClientConfig } from '../api/client';

interface PdfPageCanvasProps {
  apiConfig: ApiClientConfig;
  docId: number;
  pageNumber: number;
  compact?: boolean;
}

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  apiConfig,
  docId,
  pageNumber,
  compact = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: { destroy: () => Promise<void> } | null = null;

    const renderPage = async () => {
      setLoading(true);
      setError(null);
      try {
        const buffer = await fetchDocumentPdfArrayBuffer(apiConfig, docId);
        if (cancelled) return;

        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url
        ).toString();

        const task = pdfjs.getDocument({ data: new Uint8Array(buffer) });
        loadingTask = task;
        const doc = await task.promise;
        if (cancelled) return;

        const safePage = Math.max(1, Math.min(pageNumber, doc.numPages));
        const page = await doc.getPage(safePage);
        if (cancelled) return;

        const viewport = page.getViewport({ scale: compact ? 0.95 : 1.35 });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = canvas.getContext('2d');
        if (!context) return;

        canvas.width = viewport.width;
        canvas.height = viewport.height;

        await page.render({
          canvasContext: context,
          viewport,
          canvas,
        }).promise;
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to render PDF page.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [apiConfig, docId, pageNumber, compact]);

  if (error) {
    return (
      <div className="p-4 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
        {error}
      </div>
    );
  }

  return (
    <div
      className={`relative bg-[#F1F5F9] rounded-lg border border-[#DCE3EE] overflow-auto flex justify-center ${
        compact ? 'p-2 min-h-[180px] max-h-[280px]' : 'p-3 min-h-[320px]'
      }`}
    >
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/85 z-10">
          <div className="flex items-center gap-2 text-xs text-[#475569]">
            <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
            <span>Rendering PDF page {pageNumber}...</span>
          </div>
        </div>
      )}
      <canvas ref={canvasRef} className="max-w-full h-auto shadow-xs bg-white" />
    </div>
  );
};
