import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AuthPage } from './components/AuthPage';
import {
  askQuestionStream,
  deleteConversation,
  deleteDocument,
  getConversationMessages,
  getDocumentStatus,
  listConversations,
  listDocuments,
  seedSampleDocuments,
  uploadDocument,
  type ApiClientConfig,
} from './api/client';
import type {
  CitationDto,
  ConversationRecord,
  DocumentRecord,
  MessageRecord,
  RetrievalOptions,
} from './rag/types';
import { TopBar, type ActiveTab } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { ChatWorkspace } from './components/ChatWorkspace';
import { SourceInspector, type InspectorTarget } from './components/SourceInspector';
import { LibraryView } from './components/LibraryView';
import { EvaluateView } from './components/EvaluateView';

function WorkspaceShell() {
  const {
    user,
    authLoading,
    authError,
    sandboxSessionId,
    signInWithGoogle,
    signOutUser,
    getIdToken,
    clearAuthError,
  } = useAuth();

  const apiConfig = useMemo<ApiClientConfig>(
    () => ({
      isAuthenticated: Boolean(user),
      getIdToken,
      sandboxSessionId,
    }),
    [user, getIdToken, sandboxSessionId]
  );

  const [activeTab, setActiveTab] = useState<ActiveTab>('chat');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [selectedDocIds, setSelectedDocIds] = useState<number[]>([]);
  const [isSeedingSamples, setIsSeedingSamples] = useState(false);

  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [streamingInterpretedQuery, setStreamingInterpretedQuery] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);

  const [retrievalOptions, setRetrievalOptions] = useState<RetrievalOptions>({
    topK: 5,
    minScore: 0.35,
    hybrid: true,
  });

  const [inspectorTarget, setInspectorTarget] = useState<InspectorTarget | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const refreshWorkspace = useCallback(async () => {
    setDocsLoading(true);
    try {
      const [docList, convList] = await Promise.all([
        listDocuments(apiConfig),
        listConversations(apiConfig),
      ]);
      setDocuments(docList);
      setConversations(convList);
      setSelectedDocIds((prev) =>
        prev.filter((id) => docList.some((d) => d.id === id && d.status === 'ready'))
      );
    } catch (err) {
      console.error('Failed to load workspace data:', err);
    } finally {
      setDocsLoading(false);
    }
  }, [apiConfig]);

  // Reload workspace from PostgreSQL when authenticated user settles or changes
  useEffect(() => {
    if (authLoading || !user) return;
    setActiveConversationId(null);
    setMessages([]);
    setInspectorTarget(null);
    setAskError(null);
    void refreshWorkspace();
  }, [authLoading, user?.uid, refreshWorkspace]);

  // Poll status of any processing documents until ready/failed
  useEffect(() => {
    const processingDocs = documents.filter((d) => d.status === 'processing');
    if (processingDocs.length === 0) return;

    const timer = window.setInterval(() => {
      void Promise.all(
        processingDocs.map(async (doc) => {
          try {
            const status = await getDocumentStatus(apiConfig, doc.id);
            if (status.status !== 'processing') {
              setDocuments((prev) =>
                prev.map((item) =>
                  item.id === doc.id
                    ? {
                        ...item,
                        status: status.status,
                        pageCount: status.pageCount,
                        chunkCount: status.chunkCount,
                        errorMessage: status.errorMessage,
                      }
                    : item
                )
              );
            }
          } catch {
            // ignore transient poll error
          }
        })
      );
    }, 650);

    return () => window.clearInterval(timer);
  }, [documents, apiConfig]);

  const handleToggleDocSelection = useCallback((docId: number) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }, []);

  const handleUploadFile = useCallback(
    async (file: File, onProgress: (pct: number) => void) => {
      const created = await uploadDocument(apiConfig, file, onProgress);
      setDocuments((prev) => [created, ...prev]);
    },
    [apiConfig]
  );

  const handleLoadSamples = useCallback(async () => {
    setIsSeedingSamples(true);
    setAskError(null);
    try {
      const updatedDocs = await seedSampleDocuments(apiConfig);
      setDocuments(updatedDocs);
    } catch (err: unknown) {
      setAskError(err instanceof Error ? err.message : 'Failed to load sample documents.');
    } finally {
      setIsSeedingSamples(false);
    }
  }, [apiConfig]);

  const handleDeleteDocument = useCallback(
    async (doc: DocumentRecord) => {
      try {
        await deleteDocument(apiConfig, doc.id);
        setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
        setSelectedDocIds((prev) => prev.filter((id) => id !== doc.id));
        setInspectorTarget((prev) => (prev?.docId === doc.id ? null : prev));
      } catch (err: unknown) {
        setAskError(err instanceof Error ? err.message : 'Failed to delete document.');
      }
    },
    [apiConfig]
  );

  const handleInspectDocument = useCallback((doc: DocumentRecord) => {
    setInspectorTarget({
      docId: doc.id,
      filename: doc.filename,
      pageNumber: 1,
      initialTab: 'page',
    });
  }, []);

  const handleSelectCitation = useCallback(
    (
      citation: CitationDto,
      allCitations: CitationDto[],
      options?: { initialTab?: 'evidence' | 'page'; initialViewMode?: 'text' | 'pdf' }
    ) => {
      setInspectorTarget({
        docId: citation.docId,
        filename: citation.filename,
        pageNumber: citation.page,
        citation,
        allCitations,
        initialTab: options?.initialTab ?? 'evidence',
        initialViewMode: options?.initialViewMode ?? 'text',
      });
    },
    []
  );

  const handleSelectConversation = useCallback(
    async (convId: number) => {
      setActiveTab('chat');
      setActiveConversationId(convId);
      setAskError(null);
      setStreamingText(null);
      try {
        const loaded = await getConversationMessages(apiConfig, convId);
        setMessages(loaded);
      } catch (err: unknown) {
        setAskError(err instanceof Error ? err.message : 'Failed to load conversation.');
      }
    },
    [apiConfig]
  );

  const handleNewChat = useCallback(() => {
    abortControllerRef.current?.abort();
    setActiveTab('chat');
    setActiveConversationId(null);
    setMessages([]);
    setStreamingText(null);
    setStreamingInterpretedQuery(null);
    setIsAsking(false);
    setAskError(null);
  }, []);

  const handleDeleteConversation = useCallback(
    async (conv: ConversationRecord) => {
      try {
        await deleteConversation(apiConfig, conv.id);
        setConversations((prev) => prev.filter((c) => c.id !== conv.id));
        if (activeConversationId === conv.id) {
          setActiveConversationId(null);
          setMessages([]);
        }
      } catch (err: unknown) {
        setAskError(err instanceof Error ? err.message : 'Failed to delete conversation.');
      }
    },
    [apiConfig, activeConversationId]
  );

  const handleAskQuestion = useCallback(
    async (question: string) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setAskError(null);
      setIsAsking(true);
      setStreamingText('');
      setStreamingInterpretedQuery(null);

      const optimisticUserMsg: MessageRecord = {
        id: Date.now(),
        conversationId: activeConversationId ?? -1,
        role: 'user',
        content: question,
        citations: [],
        confidenceScore: null,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUserMsg]);

      try {
        await askQuestionStream(
          apiConfig,
          {
            conversationId: activeConversationId,
            question,
            documentIds: selectedDocIds.length > 0 ? selectedDocIds : undefined,
            topK: retrievalOptions.topK,
            minScore: retrievalOptions.minScore,
            hybrid: retrievalOptions.hybrid,
          },
          {
            onMeta: (meta) => {
              setActiveConversationId(meta.conversationId);
              setStreamingInterpretedQuery(meta.interpretedQuery ?? null);
              setMessages((prev) =>
                prev.map((m) => (m.id === optimisticUserMsg.id ? meta.userMessage : m))
              );
              setConversations((prev) => {
                const exists = prev.some((c) => c.id === meta.conversationId);
                if (exists) {
                  return prev.map((c) =>
                    c.id === meta.conversationId
                      ? { ...c, updatedAt: new Date().toISOString() }
                      : c
                  );
                }
                return [
                  {
                    id: meta.conversationId,
                    title: meta.conversationTitle,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                  },
                  ...prev,
                ];
              });
            },
            onDelta: (delta) => {
              setStreamingText((prev) => (prev ?? '') + delta);
            },
            onDone: (payload) => {
              setStreamingText(null);
              setStreamingInterpretedQuery(null);
              setActiveConversationId(payload.conversationId);
              const finalAssistantMsg: MessageRecord = {
                ...payload.assistantMessage,
                interpretedQuery:
                  payload.assistantMessage.interpretedQuery ?? payload.interpretedQuery ?? null,
              };
              setMessages((prev) => {
                const withoutOptimistic = prev.filter(
                  (m) => m.id !== optimisticUserMsg.id && m.id !== payload.userMessage.id
                );
                return [...withoutOptimistic, payload.userMessage, finalAssistantMsg];
              });
            },
            onError: (errMsg) => {
              setStreamingText(null);
              setStreamingInterpretedQuery(null);
              setAskError(errMsg);
            },
          },
          controller.signal
        );
      } catch (err: unknown) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setAskError(err instanceof Error ? err.message : 'Failed to generate grounded answer.');
        }
        setStreamingText(null);
        setStreamingInterpretedQuery(null);
      } finally {
        setIsAsking(false);
      }
    },
    [activeConversationId, apiConfig, retrievalOptions, selectedDocIds]
  );

  const handleStopStreaming = useCallback(() => {
    abortControllerRef.current?.abort();
    setIsAsking(false);
    setStreamingText(null);
    setStreamingInterpretedQuery(null);
  }, []);

  const readyDocCount = documents.filter((d) => d.status === 'ready').length;

  if (authLoading) {
    return (
      <div className="h-screen w-screen workbench-canvas flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm font-medium text-[#475569]">
          <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
          <span>Loading Complexity.ai...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#F4F6FA] text-[#0F172A]">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        documents={documents}
        selectedDocIds={selectedDocIds}
        onToggleDocSelection={handleToggleDocSelection}
        onClearDocSelection={() => setSelectedDocIds([])}
        onInspectDocument={handleInspectDocument}
        onDeleteDocument={(doc) => void handleDeleteDocument(doc)}
        onOpenUpload={() => setActiveTab('library')}
        conversations={conversations}
        activeConversationId={activeConversationId}
        onSelectConversation={(id) => void handleSelectConversation(id)}
        onNewChat={handleNewChat}
        onDeleteConversation={(conv) => void handleDeleteConversation(conv)}
        isAuthenticated={Boolean(user)}
        onSignIn={() => void signInWithGoogle()}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <TopBar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          readyDocCount={readyDocCount}
          scopedDocCount={selectedDocIds.length}
          user={user}
          authLoading={authLoading}
          onSignIn={() => void signInWithGoogle()}
          onSignOut={() => void signOutUser()}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        {authError && (
          <div
            role="alert"
            className="bg-rose-50 border-b border-rose-200 px-6 py-2 text-xs text-rose-800 flex items-center justify-between gap-4"
          >
            <span>{authError}</span>
            <button
              type="button"
              onClick={clearAuthError}
              className="font-semibold underline whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        <main className="flex-1 min-h-0 min-w-0 flex overflow-hidden">
          {activeTab === 'chat' && (
            <ChatWorkspace
              documents={documents}
              apiConfig={apiConfig}
              docsLoading={docsLoading || authLoading}
              selectedDocIds={selectedDocIds}
              messages={messages}
              streamingText={streamingText}
              streamingInterpretedQuery={streamingInterpretedQuery}
              isAsking={isAsking}
              askError={askError}
              retrievalOptions={retrievalOptions}
              onChangeRetrievalOptions={setRetrievalOptions}
              onAskQuestion={(q) => void handleAskQuestion(q)}
              onStopStreaming={handleStopStreaming}
              activeCitation={inspectorTarget?.citation ?? null}
              onSelectCitation={handleSelectCitation}
              onOpenLibrary={() => setActiveTab('library')}
              onLoadSamples={() => void handleLoadSamples()}
              isSeedingSamples={isSeedingSamples}
              isAuthenticated={Boolean(user)}
            />
          )}

          {activeTab === 'library' && (
            <LibraryView
              documents={documents}
              apiConfig={apiConfig}
              isLoading={docsLoading}
              onUploadFile={handleUploadFile}
              onDeleteDocument={handleDeleteDocument}
              onInspectDocument={handleInspectDocument}
              onLoadSamples={handleLoadSamples}
              isSeedingSamples={isSeedingSamples}
              isAuthenticated={Boolean(user)}
            />
          )}

          {activeTab === 'evaluate' && (
            <EvaluateView
              apiConfig={apiConfig}
              retrievalOptions={retrievalOptions}
              onSelectCitation={handleSelectCitation}
            />
          )}

          <SourceInspector
            target={inspectorTarget}
            apiConfig={apiConfig}
            onClose={() => setInspectorTarget(null)}
            onSelectCitation={handleSelectCitation}
          />
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <WorkspaceShell />
    </AuthProvider>
  );
}
