import React, { useState } from 'react';
import {
  CheckSquare,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Eye,
  X,
} from 'lucide-react';
import type { ConversationRecord, DocumentRecord } from '../rag/types';
import type { ActiveTab } from './TopBar';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  documents: DocumentRecord[];
  selectedDocIds: number[];
  onToggleDocSelection: (docId: number) => void;
  onClearDocSelection: () => void;
  onInspectDocument: (doc: DocumentRecord) => void;
  onDeleteDocument: (doc: DocumentRecord) => void;
  onOpenUpload: () => void;
  conversations: ConversationRecord[];
  activeConversationId: number | null;
  onSelectConversation: (convId: number) => void;
  onNewChat: () => void;
  onDeleteConversation: (conv: ConversationRecord) => void;
  isAuthenticated: boolean;
  onSignIn: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function formatStatusLabel(status: DocumentRecord['status']): { text: string; className: string } {
  if (status === 'ready') return { text: 'Ready', className: 'text-[#059669]' };
  if (status === 'processing') return { text: 'Indexing', className: 'text-[#D97706]' };
  return { text: 'Failed', className: 'text-[#DC2626]' };
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  documents,
  selectedDocIds,
  onToggleDocSelection,
  onClearDocSelection,
  onInspectDocument,
  onDeleteDocument,
  onOpenUpload,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onDeleteConversation,
  isAuthenticated,
  onSignIn,
  mobileOpen,
  onCloseMobile,
}) => {
  const [railPanel, setRailPanel] = useState<'sources' | 'threads'>('sources');
  const readyCount = documents.filter((d) => d.status === 'ready').length;

  const navItems: Array<{ id: ActiveTab; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'chat', label: 'Ask', icon: <Search className="w-4 h-4 shrink-0" /> },
    {
      id: 'library',
      label: 'Library',
      icon: <FolderOpen className="w-4 h-4 shrink-0" />,
      count: documents.length,
    },
    { id: 'evaluate', label: 'Evaluate', icon: <ShieldCheck className="w-4 h-4 shrink-0" /> },
  ];

  const content = (
    <div className="h-full flex flex-col bg-[#EEF2F8] text-[#0F172A] border-r border-[#D8E0EC] w-[284px] shrink-0">
      {/* Brand Header */}
      <div className="h-14 px-4 border-b border-[#D8E0EC] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectTab('chat');
            onCloseMobile();
          }}
          className="inline-flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded-md"
        >
          <span className="w-7 h-7 rounded-lg bg-[#1D4ED8] flex items-center justify-center shadow-2xs shrink-0">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="4" y="3" width="11" height="15" rx="2" fill="white" fillOpacity="0.28" />
              <rect x="8.5" y="6" width="11.5" height="15" rx="2" fill="white" />
              <line x1="11.5" y1="11" x2="17" y2="11" stroke="#1D4ED8" strokeWidth="1.8" strokeLinecap="round" />
              <line x1="11.5" y1="14.5" x2="17" y2="14.5" stroke="#1D4ED8" strokeWidth="1.8" strokeLinecap="round" />
              <line x1="11.5" y1="18" x2="15" y2="18" stroke="#1D4ED8" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </span>
          <span className="font-display text-lg font-bold tracking-tight text-[#0F172A]">
            Complexity.ai
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close sidebar"
          className="lg:hidden p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0] rounded-md transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary Action Controls */}
      <div className="p-3 border-b border-[#DCE3EE] flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-1"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Question</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenUpload();
            onCloseMobile();
          }}
          aria-label="Upload document"
          title="Upload document or image"
          className="p-2 text-[#334155] bg-white border border-[#CBD5E1] hover:border-[#94A3B8] hover:text-[#1D4ED8] rounded-lg transition-colors shrink-0"
        >
          <Upload className="w-4 h-4" />
        </button>
      </div>

      {/* Primary Workspace Navigation */}
      <nav aria-label="Workspace sections" className="px-3 pt-3 pb-2 space-y-1 shrink-0">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                isActive
                  ? 'bg-white text-[#1D4ED8] border border-[#CBD5E1] shadow-[0_1px_2px_rgba(15,23,42,0.04)] font-semibold'
                  : 'text-[#475569] border border-transparent hover:bg-[#E4EAF4] hover:text-[#0F172A]'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {typeof item.count === 'number' && (
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    isActive ? 'text-[#1D4ED8]' : 'text-[#64748B]'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Segmented Panel Toggle: Sources vs Threads */}
      <div className="px-3 pt-2 pb-2 border-t border-[#DCE3EE] shrink-0">
        <div className="grid grid-cols-2 p-0.5 bg-[#E2E8F2] rounded-lg">
          <button
            type="button"
            onClick={() => setRailPanel('sources')}
            className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              railPanel === 'sources'
                ? 'bg-white text-[#0F172A] shadow-2xs'
                : 'text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            Sources{' '}
            <span className="font-mono text-[11px] text-[#64748B] tabular-nums">({readyCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setRailPanel('threads')}
            className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              railPanel === 'threads'
                ? 'bg-white text-[#0F172A] shadow-2xs'
                : 'text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            History{' '}
            <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
              ({conversations.length})
            </span>
          </button>
        </div>
      </div>

      {/* Scrollable Panel Content */}
      <div className="flex-1 overflow-y-auto px-3 pb-4">
        {railPanel === 'sources' ? (
          <section aria-label="Document scope" className="space-y-2">
            {selectedDocIds.length > 0 && (
              <div className="flex items-center justify-between px-1 pt-0.5 text-[11px]">
                <span className="font-medium text-[#1D4ED8] inline-flex items-center gap-1">
                  <CheckSquare className="w-3 h-3" />
                  <span>{selectedDocIds.length} scoped</span>
                </span>
                <button
                  type="button"
                  onClick={onClearDocSelection}
                  className="text-[#475569] hover:text-[#1D4ED8] hover:underline whitespace-nowrap"
                >
                  Use all
                </button>
              </div>
            )}

            {documents.length === 0 ? (
              <div className="px-2.5 py-4 text-xs text-[#64748B] leading-relaxed bg-white/70 border border-[#DCE3EE] rounded-lg">
                No sources indexed yet. Upload a PDF, DOCX, TXT, or image to start grounded Q&A.
              </div>
            ) : (
              <ul className="space-y-1.5">
                {documents.map((doc, idx) => {
                  const isChecked = selectedDocIds.includes(doc.id);
                  const statusInfo = formatStatusLabel(doc.status);
                  const folioIndex = String(idx + 1).padStart(2, '0');

                  return (
                    <li
                      key={doc.id}
                      className={`group rounded-lg px-2.5 py-2 transition-colors border ${
                        isChecked
                          ? 'bg-[#EFF6FF] border-[#93C5FD]'
                          : 'bg-white border-[#DCE3EE] hover:border-[#CBD5E1]'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={doc.status !== 'ready'}
                          onChange={() => onToggleDocSelection(doc.id)}
                          aria-label={`Scope Q&A to ${doc.filename}`}
                          className="mt-0.5 h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8] focus:ring-offset-0 disabled:opacity-40 cursor-pointer accent-[#1D4ED8]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] text-[#94A3B8] tabular-nums shrink-0">
                              {folioIndex}
                            </span>
                            {doc.status === 'processing' ? (
                              <Loader2 className="w-3.5 h-3.5 text-[#D97706] animate-spin shrink-0" />
                            ) : doc.isImage ? (
                              <ImageIcon className="w-3.5 h-3.5 text-[#0D9488] shrink-0" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                            )}
                            <span
                              title={doc.filename}
                              className="text-xs font-medium text-[#0F172A] truncate block"
                            >
                              {doc.filename}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#64748B] tabular-nums">
                            <span className={`font-medium ${statusInfo.className}`}>
                              {statusInfo.text}
                            </span>
                            {doc.status === 'ready' && (
                              <>
                                <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                {doc.isImage ? (
                                  <span>Image</span>
                                ) : (
                                  <>
                                    <span>{doc.pageCount} pp</span>
                                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                    <span>{doc.chunkCount} ch</span>
                                  </>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                          {doc.status === 'ready' && (
                            <button
                              type="button"
                              onClick={() => {
                                onInspectDocument(doc);
                                onCloseMobile();
                              }}
                              aria-label={`Inspect pages of ${doc.filename}`}
                              title="Inspect source"
                              className="p-1 text-[#64748B] hover:text-[#1D4ED8] rounded hover:bg-[#EFF6FF]"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteDocument(doc)}
                            aria-label={`Delete ${doc.filename}`}
                            title="Delete source"
                            className="p-1 text-[#64748B] hover:text-[#DC2626] rounded hover:bg-rose-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : (
          <section aria-label="Conversation history">
            {conversations.length === 0 ? (
              <p className="px-2.5 py-4 text-xs text-[#64748B] leading-relaxed bg-white/70 border border-[#DCE3EE] rounded-lg">
                Your recent document Q&A threads will appear here.
              </p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conv) => {
                  const isActive = conv.id === activeConversationId;
                  return (
                    <li
                      key={conv.id}
                      className={`group flex items-center gap-1 rounded-lg transition-colors border ${
                        isActive
                          ? 'bg-white border-[#93C5FD] shadow-2xs'
                          : 'hover:bg-white/80 border-transparent'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectConversation(conv.id);
                          onCloseMobile();
                        }}
                        className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-2 text-left"
                      >
                        <MessageSquare
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isActive ? 'text-[#1D4ED8]' : 'text-[#94A3B8]'
                          }`}
                        />
                        <span
                          title={conv.title}
                          className={`text-xs truncate ${
                            isActive ? 'font-semibold text-[#0F172A]' : 'text-[#334155]'
                          }`}
                        >
                          {conv.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteConversation(conv)}
                        aria-label={`Delete conversation ${conv.title}`}
                        title="Delete conversation"
                        className="p-1.5 mr-1 text-[#94A3B8] hover:text-[#DC2626] opacity-0 group-hover:opacity-100 focus-within:opacity-100 rounded transition-opacity"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      </div>

      {/* Footer Persistence Notice */}
      {!isAuthenticated && (
        <div className="p-3.5 border-t border-[#D8E0EC] bg-[#E6ECF5]/70 shrink-0">
          <p className="text-[11px] text-[#475569] leading-relaxed">
            Exploring sample workspace. Sign in with Google to save private documents and chat history.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="mt-2.5 w-full py-1.5 px-3 text-xs font-medium text-[#1E293B] bg-white border border-[#CBD5E1] rounded-lg hover:border-[#94A3B8] hover:text-[#1D4ED8] transition-colors"
          >
            Sign in to persist library
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block h-full shrink-0">{content}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0F172A]/40 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-50 h-full shadow-2xl">{content}</aside>
        </div>
      )}
    </>
  );
};
