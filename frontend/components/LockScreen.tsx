"use client";

import React, { useState } from "react";
import { apiFetch, setOwnerToken } from "../lib/types";

interface LockScreenProps {
  fullScreen: boolean;
  onUnlocked: () => Promise<void>;
  onCancel?: () => void;
}

export default function LockScreen({ fullScreen, onUnlocked, onCancel }: LockScreenProps) {
  const [passcode, setPasscode] = useState("");
  const [showPasscode, setShowPasscode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!passcode.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode: passcode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Incorrect passcode.");
      setOwnerToken(data.token);
      setPasscode("");
      await onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify passcode.");
    } finally {
      setSubmitting(false);
    }
  }

  const card = (
    <div
      className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700/80 shadow-2xl w-full max-w-md p-6 sm:p-7 space-y-5 animate-modal-pop"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="text-center space-y-2.5">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-lg shadow-indigo-500/30">
          <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth={2.1} viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
            />
          </svg>
        </div>
        <div>
          <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/40">
            {fullScreen ? "Private Workspace Lock" : "Owner Mode Verification"}
          </span>
          <h2 className="text-xl font-black text-slate-900 dark:text-white mt-2 tracking-tight">
            {fullScreen ? "Unlock PitchFlow AI" : "Switch to Owner Mode"}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-200 mt-1 leading-relaxed">
            Enter your Owner PIN or password to access your private CVs, outreach tracker, and Gmail delivery.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-100">
            Owner Passcode / PIN
          </label>
          <div className="relative">
            <input
              type={showPasscode ? "text" : "password"}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              autoFocus
              placeholder="Enter PIN or password..."
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl pl-3.5 pr-14 py-3 text-sm font-mono tracking-wider focus:outline-none focus:ring-2 focus:ring-indigo-500"
              required
            />
            <button
              type="button"
              onClick={() => setShowPasscode((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 cursor-pointer"
            >
              {showPasscode ? "Hide" : "Show"}
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-500/40 px-3.5 py-2.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
            {error}
          </div>
        )}

        <div className="flex items-center gap-2.5">
          {!fullScreen && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-3 rounded-xl text-xs sm:text-sm font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-white cursor-pointer"
            >
              Stay in Demo
            </button>
          )}
          <button
            type="submit"
            disabled={submitting || !passcode.trim()}
            className="flex-1 py-3 px-4 rounded-xl text-xs sm:text-sm font-extrabold text-white bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 shadow-sm disabled:opacity-50 transition cursor-pointer"
          >
            {submitting ? "Verifying..." : "Unlock Workspace"}
          </button>
        </div>
      </form>
    </div>
  );

  if (fullScreen) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-slate-100 via-indigo-50/40 to-slate-100 dark:from-slate-950 dark:via-indigo-950/30 dark:to-slate-950">
        {card}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[75] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onCancel}
    >
      {card}
    </div>
  );
}
