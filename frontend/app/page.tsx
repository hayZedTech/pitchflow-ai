"use client";

import React, { useCallback, useEffect, useState } from "react";
import StudioTab from "../components/StudioTab";
import TrackerTab from "../components/TrackerTab";
import ProfileVaultTab from "../components/ProfileVaultTab";
import EmailSetupTab from "../components/EmailSetupTab";
import LockScreen from "../components/LockScreen";
import {
  AlertVariant,
  ConfirmAlertModal,
  ConfirmDialogOptions,
  ToastItem,
  ToastStack,
} from "../components/AlertSystem";
import {
  API_BASE,
  AnalyticsSummary,
  AuthStatus,
  EmailProviderStatus,
  PitchRecord,
  Profile,
  TabId,
  VaultDocument,
  apiFetch,
  clearOwnerToken,
} from "../lib/types";

export default function PitchFlowDashboard() {
  const [activeTab, setActiveTab] = useState<TabId>("studio");
  const [darkMode, setDarkMode] = useState(false);

  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [showUnlockModal, setShowUnlockModal] = useState(false);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [documents, setDocuments] = useState<VaultDocument[]>([]);
  const [pitches, setPitches] = useState<PitchRecord[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [emailStatus, setEmailStatus] = useState<EmailProviderStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogOptions | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const pushToast = useCallback((variant: AlertVariant, title: string, message?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, variant, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, variant === "error" ? 5500 : 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (msg: string, title = "Success") => {
      pushToast("success", title, msg);
    },
    [pushToast]
  );

  const notifyInfo = useCallback(
    (msg: string, title = "Updated") => {
      pushToast("info", title, msg);
    },
    [pushToast]
  );

  const handleError = useCallback(
    (msg: string, title = "Action Needed") => {
      pushToast("error", title, msg);
    },
    [pushToast]
  );

  const confirmAction = useCallback((opts: ConfirmDialogOptions) => {
    setConfirmDialog(opts);
  }, []);

  async function executeConfirm() {
    if (!confirmDialog) return;
    setConfirmBusy(true);
    try {
      await confirmDialog.onConfirm();
    } finally {
      setConfirmBusy(false);
      setConfirmDialog(null);
    }
  }

  const refreshAll = useCallback(async () => {
    try {
      const authRes = await apiFetch("/api/v1/auth/status");
      if (!authRes.ok) throw new Error(`Backend HTTP ${authRes.status}`);
      const statusData: AuthStatus = await authRes.json();
      setAuthStatus(statusData);
      setAuthChecked(true);

      // If not authenticated (either Private Lock or Public Demo Sandbox), NEVER call private owner endpoints
      if (!statusData.authenticated) {
        setProfile(null);
        setDocuments([]);
        setPitches([]);
        setAnalytics(null);
        setEmailStatus(null);
        setLoading(false);
        return;
      }

      const [profRes, docsRes, pitchesRes, analyticsRes, emailRes] = await Promise.all([
        apiFetch("/api/v1/profile"),
        apiFetch("/api/v1/documents"),
        apiFetch("/api/v1/pitches"),
        apiFetch("/api/v1/analytics"),
        apiFetch("/api/v1/email/status"),
      ]);
      if (profRes.status === 401) {
        clearOwnerToken();
        setAuthStatus({ ...statusData, authenticated: false });
        return;
      }
      if (!profRes.ok) throw new Error(`Backend HTTP ${profRes.status}`);
      setProfile(await profRes.json());
      if (docsRes.ok) setDocuments(await docsRes.json());
      if (pitchesRes.ok) setPitches(await pitchesRes.json());
      if (analyticsRes.ok) setAnalytics(await analyticsRes.json());
      if (emailRes.ok) setEmailStatus(await emailRes.json());
    } catch {
      setAuthChecked(true);
      pushToast(
        "error",
        "Backend Offline",
        `Could not connect to PitchFlow API at ${API_BASE}. Make sure the FastAPI server is running.`
      );
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    const saved = window.localStorage.getItem("pitchflow_theme");
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const isDark = saved ? saved === "dark" : prefersDark;
    setDarkMode(isDark);
    document.documentElement.classList.toggle("dark", isDark);
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    function handleSessionExpired() {
      clearOwnerToken();
      setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
      setProfile(null);
      setDocuments([]);
      setPitches([]);
      setAnalytics(null);
      setEmailStatus(null);
      setShowUnlockModal(true);
      pushToast(
        "warning",
        "Session Expired",
        "Your Owner Mode session expired. Please enter your passcode to unlock again."
      );
    }
    window.addEventListener("pitchflow:session-expired", handleSessionExpired);
    return () => window.removeEventListener("pitchflow:session-expired", handleSessionExpired);
  }, [pushToast]);

  function toggleTheme() {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      window.localStorage.setItem("pitchflow_theme", next ? "dark" : "light");
      return next;
    });
  }

  async function handleLockWorkspace() {
    clearOwnerToken();
    setProfile(null);
    setDocuments([]);
    setPitches([]);
    setAnalytics(null);
    setEmailStatus(null);
    setActiveTab("studio");
    await refreshAll();
    notifyInfo(
      authStatus?.demo_available
        ? "Switched back to Public Demo Sandbox. Private CVs & Gmail are locked."
        : "Private workspace locked.",
      "Workspace Locked"
    );
  }

  // Initial loading state before auth check completes
  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-50 dark:bg-slate-950">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-sm px-7 py-8 max-w-sm w-full text-center space-y-3">
          <div className="w-11 h-11 mx-auto rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-md shadow-indigo-500/25">
            <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          </div>
          <div className="text-sm font-extrabold text-slate-900 dark:text-white">
            Connecting to PitchFlow AI...
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-200 leading-relaxed">
            First visit may take 20 to 40 seconds while the cloud server wakes up from sleep.
          </p>
        </div>
      </div>
    );
  }

  // FULL PRIVATE LOCK MODE: Origin app locks everything behind Owner Passcode
  if (authStatus && authStatus.app_mode === "private" && !authStatus.authenticated) {
    return (
      <>
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
        <LockScreen
          fullScreen
          onUnlocked={async () => {
            await refreshAll();
            notify("Private workspace unlocked.", "Welcome Back");
          }}
        />
      </>
    );
  }

  const isDemoSandbox = Boolean(authStatus && authStatus.app_mode === "demo" && !authStatus.authenticated);
  const isOwnerAuthenticatedWithLock = Boolean(authStatus && authStatus.auth_enabled && authStatus.authenticated);

  const tabs: { id: TabId; label: string; count?: number; locked?: boolean }[] = [
    { id: "studio", label: isDemoSandbox ? "Pitch Studio (Demo)" : "New Pitch Studio" },
    {
      id: "tracker",
      label: "Tracker & Follow-Ups",
      count: isDemoSandbox ? undefined : pitches.length,
      locked: isDemoSandbox,
    },
    {
      id: "profile",
      label: "Profile & Vault",
      count: isDemoSandbox ? undefined : documents.length,
      locked: isDemoSandbox,
    },
    { id: "email", label: "Email Setup", locked: isDemoSandbox },
  ];

  const LockedOwnerPanel = ({
    badge,
    title,
    description,
    features,
  }: {
    badge: string;
    title: string;
    description: string;
    features: { title: string; detail: string }[];
  }) => (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700/80 shadow-xs p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 pb-5">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-500/20 border border-indigo-200 dark:border-indigo-500/40 flex items-center justify-center text-indigo-600 dark:text-indigo-300 shrink-0">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
                />
              </svg>
            </div>
            <div>
              <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-500/40">
                {badge}
              </span>
              <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white mt-1.5">{title}</h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-200 mt-1 leading-relaxed max-w-2xl">
                {description}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab("studio")}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-white cursor-pointer"
            >
              Try Live Demo Studio
            </button>
            <button
              type="button"
              onClick={() => setShowUnlockModal(true)}
              className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs cursor-pointer"
            >
              Unlock Owner Mode
            </button>
          </div>
        </div>

        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 mb-3">
            Included Capabilities in Full Owner Mode
          </div>
          <div className="grid sm:grid-cols-2 gap-3.5">
            {features.map((feat, idx) => (
              <div
                key={idx}
                className="rounded-2xl bg-slate-50 dark:bg-slate-800/75 border border-slate-200 dark:border-slate-700 p-4 space-y-1.5"
              >
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-lg bg-indigo-100 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-200 text-xs font-black flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">{feat.title}</h3>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-200 leading-relaxed">{feat.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white transition-colors">
      {/* FLOATING EXECUTIVE TOASTS & SWEETALERT CONFIRMATION MODAL */}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
      <ConfirmAlertModal
        dialog={confirmDialog}
        busy={confirmBusy}
        onClose={() => setConfirmDialog(null)}
        onConfirm={executeConfirm}
      />
      {showUnlockModal && (
        <LockScreen
          fullScreen={false}
          onCancel={() => setShowUnlockModal(false)}
          onUnlocked={async () => {
            setShowUnlockModal(false);
            await refreshAll();
            notify("Switched to Owner Mode. Full Vault, Tracker, and Gmail delivery unlocked.", "Owner Mode Active");
          }}
        />
      )}

      {/* STICKY GLASS HEADER */}
      <header className="sticky top-0 z-30 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          {/* Brand Logo */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-sm shadow-indigo-500/30 shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2.3} viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5"
                />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-white leading-none">
                  PitchFlow AI
                </h1>
                {isDemoSandbox ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-500/40">
                    Public Demo Sandbox
                  </span>
                ) : (
                  <span className="hidden sm:inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/40">
                    Jobs &middot; Freelance &middot; Outreach
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-200 mt-0.5">
                {isDemoSandbox
                  ? "Safe public sandbox (Gmail & private CVs disabled)"
                  : profile?.full_name
                  ? `Workspace for ${profile.full_name}`
                  : "AI Application, Proposal & Outreach Studio"}
              </p>
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-2">
            {isDemoSandbox ? (
              <button
                type="button"
                onClick={() => setShowUnlockModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition cursor-pointer"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
                  />
                </svg>
                Owner Login
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab("email")}
                  className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                    emailStatus?.configured
                      ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-200 border-emerald-200 dark:border-emerald-500/40"
                      : "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-500/40"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      emailStatus?.configured ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  {emailStatus?.configured ? emailStatus.masked_email : "Connect Gmail"}
                </button>

                {isOwnerAuthenticatedWithLock && (
                  <button
                    type="button"
                    onClick={handleLockWorkspace}
                    title="Lock workspace and return to safe mode"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-rose-700 dark:text-rose-200 border border-rose-200 dark:border-rose-500/40 transition cursor-pointer"
                  >
                    {authStatus?.demo_available ? "Switch to Demo" : "Lock"}
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-white border border-slate-200 dark:border-slate-700 transition cursor-pointer"
            >
              {darkMode ? (
                <>
                  <svg className="w-4 h-4 text-amber-300" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z"
                    />
                  </svg>
                  <span className="hidden sm:inline">Light</span>
                </>
              ) : (
                <>
                  <svg className="w-4 h-4 text-indigo-600" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z"
                    />
                  </svg>
                  <span className="hidden sm:inline">Dark</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* NAVIGATION TABS */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-2.5">
          <nav className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold transition shrink-0 cursor-pointer ${
                    isActive
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.locked && (
                    <svg className="w-3.5 h-3.5 opacity-75" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
                      />
                    </svg>
                  )}
                  {typeof tab.count === "number" && (
                    <span
                      className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-full ${
                        isActive
                          ? "bg-white/20 text-white"
                          : "bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-white"
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* MAIN CONTENT */}
      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 flex-1">
        {activeTab === "studio" && (
          <StudioTab
            profile={profile}
            documents={documents}
            emailStatus={emailStatus}
            isDemoSandbox={isDemoSandbox}
            onRequestOwnerUnlock={() => setShowUnlockModal(true)}
            onPitchCreatedOrUpdated={refreshAll}
            onNavigateTab={(t) => setActiveTab(t)}
            notify={notify}
            onError={handleError}
            confirmAction={confirmAction}
          />
        )}

        {activeTab === "tracker" &&
          (isDemoSandbox ? (
            <LockedOwnerPanel
              badge="Owner Protected · Outreach Pipeline"
              title="Outreach Tracker, Analytics & 1-Click Follow-Ups"
              description="Live personal application records are protected in Public Demo Mode. Below is the complete workflow available once unlocked with your Owner Passcode."
              features={[
                {
                  title: "Pipeline KPIs & Response Analytics",
                  detail:
                    "Tracks total pitches, Gmail drafts, sent applications, replies/offers, response rate, average AI match score, and applications due for follow-up (5+ days).",
                },
                {
                  title: "Smart Duplicate Guard",
                  detail:
                    "Automatically checks PostgreSQL history by company name and recipient email so you never accidentally apply or pitch the same organization twice.",
                },
                {
                  title: "1-Click AI Follow-Up Drafter",
                  detail:
                    "Drafts short, natural follow-up emails referencing your original subject and message, then saves to Gmail Drafts or sends directly with follow-up counting.",
                },
                {
                  title: "Responsive Cards, Table & CSV Export",
                  detail:
                    "Search and filter by mode or status across mobile 3-tier cards and a paginated desktop table, add private interview notes, and export to CSV anytime.",
                },
              ]}
            />
          ) : (
            <TrackerTab
              pitches={pitches}
              analytics={analytics}
              loading={loading}
              onRefresh={refreshAll}
              notify={notify}
              onError={handleError}
              confirmAction={confirmAction}
            />
          ))}

        {activeTab === "profile" &&
          (isDemoSandbox ? (
            <LockedOwnerPanel
              badge="Owner Protected · AI Knowledge Vault"
              title="Profile Intelligence, Live Sync & Multi-PDF Vault"
              description="Personal CVs, contact details, and synced accounts stay private on the server. Here is how PitchFlow AI learns your real background in Owner Mode."
              features={[
                {
                  title: "Live GitHub & Portfolio Sync",
                  detail:
                    "Pulls public repositories via the GitHub REST API and extracts live content from static or JavaScript SPA portfolio websites straight into PostgreSQL.",
                },
                {
                  title: "1-Click AI Profile Auto-Fill",
                  detail:
                    "Extracts verified skills, role headline, a first-person professional bio, and 3 clickable standout positioning angles directly from your uploaded docs and links.",
                },
                {
                  title: "Multi-PDF Document Vault",
                  detail:
                    "Store multiple CVs, freelance proposal decks, and product brochures. Extracts PDF text for AI matching and stores raw bytes for real email attachments.",
                },
                {
                  title: "AI Best-Fit Attachment Picker",
                  detail:
                    "For every pasted job or client brief, PitchFlow AI automatically recommends the single strongest PDF from your Vault to attach to your email.",
                },
              ]}
            />
          ) : (
            <ProfileVaultTab
              profile={profile}
              documents={documents}
              onRefresh={refreshAll}
              notify={notify}
              notifyInfo={notifyInfo}
              onError={handleError}
              confirmAction={confirmAction}
            />
          ))}

        {activeTab === "email" &&
          (isDemoSandbox ? (
            <LockedOwnerPanel
              badge="Owner Protected · Inbox Delivery Engine"
              title="Gmail Drafts (IMAP), Direct Send (SMTP) & Security"
              description="Email credentials, sender addresses, and live delivery controls are strictly disabled and scrubbed at the API level in Public Demo Mode."
              features={[
                {
                  title: "Real Gmail Drafts with PDF Attached",
                  detail:
                    "Appends a full RFC-5322 MIME message with your selected CV or deck attached directly into [Gmail]/Drafts via IMAP SSL so you can review before sending.",
                },
                {
                  title: "Human-in-the-Loop Direct Send",
                  detail:
                    "Approve & Send Now delivers directly from your real Gmail, Outlook, or custom domain via SMTP SSL only after an explicit final confirmation dialog.",
                },
                {
                  title: "Pluggable Provider Strategy",
                  detail:
                    "Built behind a clean BaseEmailProvider interface supporting SMTP/IMAP App Passwords (zero 7-day OAuth expiry) with a clean path to v2 multi-user OAuth.",
                },
                {
                  title: "Live Connection Diagnostics & Lock",
                  detail:
                    "Tests SMTP login, IMAP login, and automatic Drafts folder detection in one click, protected by HMAC-SHA256 Bearer authentication.",
                },
              ]}
            />
          ) : (
            <EmailSetupTab
              emailStatus={emailStatus}
              onRefresh={refreshAll}
              notify={notify}
              onError={handleError}
            />
          ))}
      </main>
    </div>
  );
}
