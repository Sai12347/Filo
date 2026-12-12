import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Loader2, Lock, Mail, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const HERO_IMAGE_URL = '/src/assets/images/swiss_research_hero_1795858454793.jpg';

const WORKSPACE_HIGHLIGHTS = [
  {
    index: '01',
    title: 'Database-Backed Document Vault',
    detail: 'Every uploaded PDF, DOCX, note, image, and conversation is persisted in PostgreSQL.',
  },
  {
    index: '02',
    title: 'Probability & Statistics Graphs',
    detail: 'Automatically plots distributions, shaded intervals, histograms, and OLS regressions.',
  },
  {
    index: '03',
    title: 'Verifiable Inline Citations',
    detail: 'Inspect exact page excerpts, OCR notes, and hybrid similarity scores side by side.',
  },
];

export const AuthPage: React.FC = () => {
  const { registerWithEmail, loginWithEmail, signInWithGoogle, authError, clearAuthError } =
    useAuth();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setLocalError(null);
    clearAuthError();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setLocalError('Please enter your email address.');
      return;
    }

    if (mode === 'register') {
      if (!fullName.trim()) {
        setLocalError('Please enter your full name.');
        return;
      }
      if (password.length < 8) {
        setLocalError('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Passwords do not match.');
        return;
      }
    } else if (!password) {
      setLocalError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'register') {
        await registerWithEmail(fullName.trim(), cleanEmail, password);
      } else {
        await loginWithEmail(cleanEmail, password);
      }
    } catch {
      // Error surfaced via AuthContext.authError
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleClick = async () => {
    setLocalError(null);
    clearAuthError();
    setGoogleBusy(true);
    try {
      await signInWithGoogle();
    } finally {
      setGoogleBusy(false);
    }
  };

  const displayError = localError || authError;

  return (
    <div className="min-h-screen w-full workbench-canvas text-[#0F172A] flex flex-col">
      {/* Minimal Top Bar */}
      <header className="h-16 px-6 sm:px-10 bg-white/95 backdrop-blur-xs border-b border-[#DCE3EE] flex items-center justify-between gap-4 shrink-0">
        <div className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <span className="w-8 h-8 rounded-lg bg-[#1D4ED8] flex items-center justify-center shadow-2xs shrink-0">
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
        </div>

        <div className="flex items-center gap-4 text-xs text-[#64748B]">
          <span className="hidden sm:inline font-mono">PostgreSQL + pgvector Workspace</span>
          <button
            type="button"
            onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
            className="font-medium text-[#1D4ED8] hover:text-[#1E40AF] transition-colors whitespace-nowrap"
          >
            {mode === 'login' ? 'Create account' : 'Sign in'}
          </button>
        </div>
      </header>

      {/* Main Centered Split Auth Stage */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-8 py-8 sm:py-12">
        <div className="w-full max-w-[1120px] grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          {/* Left Column: Editorial Product Framing */}
          <section className="order-2 lg:order-1 lg:col-span-6 bg-white border border-[#DCE3EE] rounded-2xl overflow-hidden flex flex-col justify-between shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="p-7 sm:p-9 space-y-6">
              <div className="space-y-3">
                <p className="font-mono text-xs font-medium text-[#1D4ED8]">
                  Private Research Account
                </p>
                <h1 className="font-display text-3xl sm:text-[36px] leading-[1.1] font-semibold tracking-tight text-[#0F172A] [text-wrap:balance]">
                  Every document, graph, and citation saved to your database.
                </h1>
                <p className="text-sm text-[#475569] leading-relaxed max-w-lg">
                  Sign in or register to create your personal Complexity.ai workspace. Upload PDFs, DOCX files, notes, and diagrams—all indexed with vector embeddings and stored securely in PostgreSQL.
                </p>
              </div>

              <div className="rounded-xl overflow-hidden border border-[#DCE3EE] bg-[#E8EFF8] h-44 sm:h-48">
                {!heroImgFailed ? (
                  <img
                    src={HERO_IMAGE_URL}
                    alt="Minimalist Swiss daylight desk with technical folios, glass sheet, and cobalt optical prism"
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

              <ul className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0]">
                {WORKSPACE_HIGHLIGHTS.map((item) => (
                  <li key={item.index} className="py-3 flex items-baseline gap-3">
                    <span className="font-mono text-[11px] font-semibold text-[#1D4ED8] tabular-nums shrink-0">
                      {item.index}.
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0F172A]">{item.title}</p>
                      <p className="mt-0.5 text-xs text-[#64748B] leading-relaxed">{item.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* Right Column: Login & Registration Form Card */}
          <section className="order-1 lg:order-2 lg:col-span-6 bg-white border border-[#DCE3EE] rounded-2xl p-7 sm:p-9 flex flex-col justify-center shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="max-w-md w-full mx-auto space-y-6">
              {/* Segmented Mode Switcher */}
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="grid grid-cols-2 p-1 bg-[#E8EEF7] border border-[#DCE3EE] rounded-xl gap-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => switchMode('login')}
                  className={`py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-white text-[#1D4ED8] border border-[#CBD5E1]/90 shadow-xs'
                      : 'text-[#475569] border border-transparent hover:text-[#0F172A]'
                  }`}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  onClick={() => switchMode('register')}
                  className={`py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap ${
                    mode === 'register'
                      ? 'bg-white text-[#1D4ED8] border border-[#CBD5E1]/90 shadow-xs'
                      : 'text-[#475569] border border-transparent hover:text-[#0F172A]'
                  }`}
                >
                  Create account
                </button>
              </div>

              <div className="space-y-1">
                <h2 className="font-display text-2xl font-semibold tracking-tight text-[#0F172A]">
                  {mode === 'login' ? 'Welcome back' : 'Create your account'}
                </h2>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  {mode === 'login'
                    ? 'Sign in to access your saved library, vector index, and chat history.'
                    : 'Register with email and password to store all documents and chats in PostgreSQL.'}
                </p>
              </div>

              {displayError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg leading-relaxed"
                >
                  {displayError}
                </div>
              )}

              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-fullname"
                      className="block text-xs font-medium text-[#334155]"
                    >
                      Full name
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-fullname"
                        name="fullName"
                        type="text"
                        autoComplete="name"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Ada Lovelace"
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 transition-all"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="auth-email" className="block text-xs font-medium text-[#334155]">
                    Email address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@organization.com"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 transition-all"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-[#334155]"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      required
                      minLength={mode === 'register' ? 8 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter your password'}
                      className="w-full pl-10 pr-10 py-2.5 text-sm text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] rounded"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-confirm-password"
                      className="block text-xs font-medium text-[#334155]"
                    >
                      Confirm password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-confirm-password"
                        name="confirmPassword"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter your password"
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg placeholder:text-[#94A3B8] focus:bg-white focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 transition-all"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || googleBusy}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-1"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{mode === 'login' ? 'Signing in...' : 'Creating account...'}</span>
                    </>
                  ) : (
                    <>
                      <span>{mode === 'login' ? 'Sign in' : 'Create account'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>

              <div className="relative flex items-center py-1">
                <div className="flex-1 border-t border-[#E2E8F0]" />
                <span className="px-3 text-[11px] font-mono text-[#94A3B8]">or</span>
                <div className="flex-1 border-t border-[#E2E8F0]" />
              </div>

              <button
                type="button"
                disabled={submitting || googleBusy}
                onClick={() => void handleGoogleClick()}
                className="w-full inline-flex items-center justify-center gap-2.5 py-2.5 px-4 text-xs font-semibold text-[#0F172A] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] hover:border-[#94A3B8] disabled:opacity-60 rounded-lg transition-colors"
              >
                {googleBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
                ) : (
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.55-5.17 3.55-8.65z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.96-1.07 7.95-2.9l-3.88-3c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.1A12 12 0 0 0 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.27 14.29A7.18 7.18 0 0 1 4.9 12c0-.8.14-1.57.37-2.29V6.6H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.4l4-3.11z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.6l4 3.11c.95-2.85 3.6-4.96 6.73-4.96z"
                    />
                  </svg>
                )}
                <span>Continue with Google</span>
              </button>

              <p className="text-center text-xs text-[#64748B]">
                {mode === 'login' ? (
                  <>
                    New to Complexity.ai?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('register')}
                      className="font-semibold text-[#1D4ED8] hover:underline"
                    >
                      Create an account
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="font-semibold text-[#1D4ED8] hover:underline"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
