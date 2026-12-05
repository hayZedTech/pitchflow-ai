"use client";

import React, { useCallback, useEffect, useState } from "react";
import StudioTab from "../components/StudioTab";
import TrackerTab from "../components/TrackerTab";
import ProfileVaultTab from "../components/ProfileVaultTab";
import EmailSetupTab from "../components/EmailSetupTab";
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
  EmailProviderStatus,
  PitchRecord,
  Profile,
  TabId,
  VaultDocument,
} from "../lib/types";

export default function PitchFlowDashboard() {
  const [activeTab, setActiveTab] = useState<TabId>("studio");
  const [darkMode, setDarkMode] = useState(false);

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
      const [profRes, docsRes, pitchesRes, analyticsRes, emailRes] = await Promise.all([
        fetch(`${API_BASE}/api/v1/profile`),
        fetch(`${API_BASE}/api/v1/documents`),
        fetch(`${API_BASE}/api/v1/pitches`),
        fetch(`${API_BASE}/api/v1/analytics`),
        fetch(`${API_BASE}/api/v1/email/status`),
      ]);
      if (!profRes.ok) throw new Error(`Backend HTTP ${profRes.status}`);
      setProfile(await profRes.json());
      if (docsRes.ok) setDocuments(await docsRes.json());
      if (pitchesRes.ok) setPitches(await pitchesRes.json());
      if (analyticsRes.ok) setAnalytics(await analyticsRes.json());
      if (emailRes.ok) setEmailStatus(await emailRes.json());
    } catch {
      pushToast(
        "error",
        "Backend Offline",
        `Could not connect to PitchFlow API at ${API_BASE}. Make sure FastAPI (uvicorn api:app --reload) is running.`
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

  function toggleTheme() {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      window.localStorage.setItem("pitchflow_theme", next ? "dark" : "light");
      return next;
    });
  }

  const tabs: { id: TabId; label: string; count?: number }[] = [
    { id: "studio", label: "New Pitch Studio" },
    { id: "tracker", label: "Tracker & Follow-Ups", count: pitches.length },
    { id: "profile", label: "Profile & Vault", count: documents.length },
    { id: "email", label: "Email Setup" },
  ];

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
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-white leading-none">
                  PitchFlow AI
                </h1>
                <span className="hidden sm:inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/40">
                  Jobs &middot; Freelance &middot; Outreach
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-200 mt-0.5">
                {profile?.full_name
                  ? `Workspace for ${profile.full_name}`
                  : "AI Application, Proposal & Outreach Studio"}
              </p>
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-2">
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
            onPitchCreatedOrUpdated={refreshAll}
            onNavigateTab={(t) => setActiveTab(t)}
            notify={notify}
            onError={handleError}
          />
        )}

        {activeTab === "tracker" && (
          <TrackerTab
            pitches={pitches}
            analytics={analytics}
            loading={loading}
            onRefresh={refreshAll}
            notify={notify}
            onError={handleError}
            confirmAction={confirmAction}
          />
        )}

        {activeTab === "profile" && (
          <ProfileVaultTab
            profile={profile}
            documents={documents}
            onRefresh={refreshAll}
            notify={notify}
            notifyInfo={notifyInfo}
            onError={handleError}
            confirmAction={confirmAction}
          />
        )}

        {activeTab === "email" && (
          <EmailSetupTab
            emailStatus={emailStatus}
            onRefresh={refreshAll}
            notify={notify}
            onError={handleError}
          />
        )}
      </main>
    </div>
  );
}
