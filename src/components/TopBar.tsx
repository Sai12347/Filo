import React from 'react';
import { ChevronRight, LogOut, Menu } from 'lucide-react';
import type { AuthUser } from '../context/AuthContext';

export type ActiveTab = 'chat' | 'library' | 'evaluate';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  readyDocCount: number;
  scopedDocCount: number;
  user: AuthUser | null;
  authLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenMobileMenu: () => void;
}

const SECTION_LABELS: Record<ActiveTab, string> = {
  chat: 'Ask Workspace',
  library: 'Source Library',
  evaluate: 'Evaluation Suite',
};

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  readyDocCount,
  scopedDocCount,
  user,
  authLoading,
  onSignIn,
  onSignOut,
  onOpenMobileMenu,
}) => {
  return (
    <header className="h-14 shrink-0 bg-white border-b border-[#DCE3EE] px-4 sm:px-6 flex items-center justify-between gap-4 z-20">
      {/* Left Zone: Mobile Trigger + Contextual Breadcrumb Trail */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open workspace sidebar"
          className="lg:hidden p-2 -ml-1.5 text-[#475569] hover:text-[#0F172A] rounded-lg hover:bg-[#F1F5F9] transition-colors shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>

        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
          <button
            type="button"
            onClick={() => onSelectTab('chat')}
            className="text-[#64748B] hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 font-medium"
          >
            Complexity.ai
          </button>
          <ChevronRight className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" aria-hidden="true" />
          <span className="font-display font-semibold text-[#0F172A] truncate">
            {SECTION_LABELS[activeTab]}
          </span>
        </nav>

        <span
          aria-hidden="true"
          className="hidden md:inline-block h-4 w-px bg-[#E2E8F0] mx-1.5 shrink-0"
        />

        <span className="hidden md:inline text-xs font-mono text-[#64748B] tabular-nums whitespace-nowrap">
          {readyDocCount === 0
            ? 'No sources indexed'
            : scopedDocCount > 0
              ? `${scopedDocCount} of ${readyDocCount} sources scoped`
              : `${readyDocCount} indexed ${readyDocCount === 1 ? 'source' : 'sources'}`}
        </span>
      </div>

      {/* Right Zone: Primary Actions */}
      <div className="flex items-center gap-2.5 shrink-0">
        {authLoading ? (
          <span className="text-xs text-[#64748B] whitespace-nowrap">Checking...</span>
        ) : user ? (
          <div className="flex items-center gap-2.5">
            <span
              title={user.email}
              className="hidden sm:inline text-xs font-medium text-[#334155] max-w-[200px] truncate"
            >
              {user.displayName || user.email}
            </span>
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1E293B] border border-[#CBD5E1] bg-white rounded-lg hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onSignIn}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-1"
          >
            <span className="sm:hidden">Sign in</span>
            <span className="hidden sm:inline">Sign in with Google</span>
          </button>
        )}
      </div>
    </header>
  );
};
