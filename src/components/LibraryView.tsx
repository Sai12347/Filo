import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  FileText,
  Loader2,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ApiClientConfig } from '../api/client';
import type { DocumentRecord } from '../rag/types';
import { DocumentImage } from './DocumentImage';

interface LibraryViewProps {
  documents: DocumentRecord[];
  apiConfig: ApiClientConfig;
  isLoading: boolean;
  onUploadFile: (file: File, onProgress: (pct: number) => void) => Promise<void>;
  onDeleteDocument: (doc: DocumentRecord) => Promise<void>;
  onInspectDocument: (doc: DocumentRecord) => void;
  onLoadSamples: () => Promise<void>;
  isSeedingSamples: boolean;
  isAuthenticated: boolean;
}

const VAULT_BANNER_URL = '/src/assets/images/cobalt_archive_dropzone_1795858453864.jpg';
const ACCEPTED_EXTS = ['.pdf', '.docx', '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp', '.gif'];
const MAX_MB = 25;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  documents,
  apiConfig,
  isLoading,
  onUploadFile,
  onDeleteDocument,
  onInspectDocument,
  onLoadSamples,
  isSeedingSamples,
  isAuthenticated,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [bannerImgFailed, setBannerImgFailed] = useState(false);
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);

    const file = fileList[0];
    const ext = getFileExtension(file.name);
    if (!ACCEPTED_EXTS.includes(ext)) {
      setUploadError(
        `Unsupported file type "${ext || 'unknown'}". Upload a PDF, DOCX, TXT, MD, or image file (PNG, JPG, WEBP, GIF).`
      );
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      setUploadError(`"${file.name}" exceeds the ${MAX_MB} MB upload limit.`);
      return;
    }

    setUploadingName(file.name);
    setUploadProgress(0);
    try {
      await onUploadFile(file, (pct) => setUploadProgress(pct));
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingName(null);
      setUploadProgress(0);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const filteredDocs = documents.filter((d) =>
    d.filename.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const totalPages = documents.reduce((sum, d) => sum + d.pageCount, 0);
  const totalChunks = documents.reduce((sum, d) => sum + d.chunkCount, 0);
  const imageCount = documents.filter((d) => d.isImage).length;

  return (
    <div className="flex-1 overflow-y-auto workbench-canvas px-4 sm:px-8 py-7">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header Row + Hairline Metric Strip */}
        <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[#DCE3EE]">
          <div className="max-w-xl">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#0F172A]">
              Source Library
            </h1>
            <p className="mt-1 text-sm text-[#475569]">
              Upload PDF, DOCX, TXT, or image files (PNG, JPG, WEBP). Documents are chunked with page citations and images are indexed with Vision OCR + multimodal embeddings.
            </p>
          </div>

          <div className="grid grid-cols-3 divide-x divide-[#DCE3EE] bg-white border border-[#DCE3EE] rounded-xl overflow-hidden shrink-0">
            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#64748B]">Sources</div>
              <div className="font-mono text-base font-semibold text-[#0F172A] tabular-nums">
                {documents.length}
                {imageCount > 0 && (
                  <span className="ml-1 text-[11px] font-normal text-[#0D9488]">
                    ({imageCount} img)
                  </span>
                )}
              </div>
            </div>
            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#64748B]">Pages</div>
              <div className="font-mono text-base font-semibold text-[#0F172A] tabular-nums">
                {totalPages}
              </div>
            </div>
            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#64748B]">Chunks</div>
              <div className="font-mono text-base font-semibold text-[#1D4ED8] tabular-nums">
                {totalChunks}
              </div>
            </div>
          </div>
        </div>

        {/* Light Daylight Blueprint Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={`relative overflow-hidden rounded-2xl border-2 border-dashed p-6 sm:p-8 transition-all ${
            dragActive
              ? 'border-[#1D4ED8] bg-[#EFF6FF]'
              : 'border-[#CBD5E1] bg-white hover:border-[#93C5FD]'
          }`}
        >
          {!bannerImgFailed && (
            <img
              src={VAULT_BANNER_URL}
              alt="Minimalist white archival paper layers and frosted acrylic panels with cobalt accent on alabaster"
              referrerPolicy="no-referrer"
              onError={() => setBannerImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover object-center opacity-35"
            />
          )}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-white/95 via-white/88 to-white/65"
          />

          <input
            ref={fileInputRef}
            id="document-upload-input"
            type="file"
            accept=".pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp,.gif,application/pdf,text/plain,image/png,image/jpeg,image/webp,image/gif,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(e) => void handleFiles(e.target.files)}
            className="sr-only"
          />

          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-1.5 max-w-lg">
              {uploadingName ? (
                <div className="space-y-2.5 w-full max-w-md">
                  <p className="text-sm font-medium text-[#0F172A] truncate">
                    Uploading {uploadingName}...{' '}
                    <span className="font-mono tabular-nums text-[#1D4ED8]">{uploadProgress}%</span>
                  </p>
                  <div className="w-full h-2 bg-[#E2E8F0] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#1D4ED8] transition-all duration-150"
                      style={{ width: `${Math.max(8, uploadProgress)}%` }}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div className="inline-flex items-center gap-2 text-xs font-mono font-medium text-[#1D4ED8]">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Multimodal Ingestion · Page Parser + Vision OCR</span>
                  </div>
                  <p className="font-display text-xl text-[#0F172A] font-semibold">
                    Drop a document or image to index
                  </p>
                  <p className="text-xs text-[#475569]">
                    Supports PDF, DOCX, TXT, Markdown, and Images (PNG, JPG, WEBP, GIF) up to {MAX_MB} MB
                  </p>
                </>
              )}
            </div>

            {!uploadingName && (
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shadow-xs"
                >
                  Select File or Image
                </button>
                {isAuthenticated && documents.length === 0 && (
                  <button
                    type="button"
                    onClick={() => void onLoadSamples()}
                    disabled={isSeedingSamples}
                    className="px-4 py-2.5 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {isSeedingSamples ? 'Loading Sample Pack...' : 'Load Sample Pack'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {uploadError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 bg-rose-50 border border-rose-200 text-rose-900 rounded-xl px-4 py-3 text-xs"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{uploadError}</span>
          </div>
        )}

        {/* High-Density Swiss Catalog Table */}
        <div className="bg-white border border-[#DCE3EE] rounded-2xl overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
          <div className="px-5 py-3.5 border-b border-[#DCE3EE] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              Indexed Sources
            </h2>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <label htmlFor="library-search" className="sr-only">
                Filter documents
              </label>
              <input
                id="library-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by filename..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="p-8 text-center text-xs text-[#64748B] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
              <span>Loading source library...</span>
            </div>
          ) : filteredDocs.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#64748B]">
              {documents.length === 0
                ? 'No sources uploaded yet. Upload your first PDF, DOCX, TXT, or image file above.'
                : 'No sources match your filter.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                    <th className="py-2.5 pl-5 pr-3">Source</th>
                    <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Size</th>
                    <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Pages / Chunks</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">Status</th>
                    <th className="py-2.5 pl-2.5 pr-5 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F6] text-xs">
                  {filteredDocs.map((doc) => (
                    <tr key={doc.id} className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="py-3 pl-5 pr-3 max-w-[260px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {doc.isImage ? (
                            <div className="w-9 h-7 rounded border border-[#CBD5E1] bg-[#F1F5F9] overflow-hidden shrink-0">
                              <DocumentImage
                                apiConfig={apiConfig}
                                docId={doc.id}
                                alt={doc.filename}
                                className="w-full h-full object-cover"
                              />
                            </div>
                          ) : (
                            <FileText className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="font-medium text-[#0F172A] truncate" title={doc.filename}>
                              {doc.filename}
                            </div>
                            {doc.errorMessage && (
                              <div className="text-[11px] text-rose-700 mt-0.5 truncate" title={doc.errorMessage}>
                                {doc.errorMessage}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-2.5 text-right font-mono text-[#475569] tabular-nums whitespace-nowrap">
                        {formatBytes(doc.fileSize)}
                      </td>
                      <td className="py-3 px-2.5 text-right font-mono text-[#475569] tabular-nums whitespace-nowrap">
                        {doc.isImage ? 'Image' : `${doc.pageCount}p · ${doc.chunkCount}c`}
                      </td>
                      <td className="py-3 px-2.5 whitespace-nowrap">
                        {doc.status === 'ready' ? (
                          <span className="inline-flex items-center gap-1.5 text-[#059669] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Ready</span>
                          </span>
                        ) : doc.status === 'processing' ? (
                          <span className="inline-flex items-center gap-1.5 text-[#D97706] font-medium">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Indexing</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[#DC2626] font-medium">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>Failed</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 pl-2.5 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {doc.status === 'ready' && (
                            <button
                              type="button"
                              onClick={() => onInspectDocument(doc)}
                              aria-label={`Inspect ${doc.filename}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1E293B] border border-[#CBD5E1] bg-white rounded-lg hover:bg-[#F8FAFC] hover:border-[#94A3B8] transition-colors"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Inspect</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void onDeleteDocument(doc)}
                            aria-label={`Delete ${doc.filename}`}
                            title={`Delete ${doc.filename}`}
                            className="inline-flex items-center justify-center p-1.5 text-rose-700 border border-rose-200 bg-rose-50/50 rounded-lg hover:bg-rose-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
