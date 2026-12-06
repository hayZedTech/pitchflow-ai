"use client";

import React, { useState } from "react";
import { EmailProviderStatus, apiFetch } from "../lib/types";

interface EmailSetupTabProps {
  emailStatus: EmailProviderStatus | null;
  onRefresh: () => Promise<void>;
  notify: (msg: string, title?: string) => void;
  onError: (msg: string, title?: string) => void;
}

export default function EmailSetupTab({
  emailStatus,
  onRefresh,
  notify,
  onError,
}: EmailSetupTabProps) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    smtp_ok: boolean;
    imap_ok: boolean;
    drafts_folder: string;
    message: string;
  } | null>(null);

  async function handleTestConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch("/api/v1/email/test", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Connection test failed");
      setTestResult(data);
      await onRefresh();
      notify(data.message || "Email connection verified!");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Connection test failed");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* LIVE CONNECTION STATUS CARD */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full border ${
                emailStatus?.configured
                  ? "bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-200 border-emerald-200 dark:border-emerald-500/40"
                  : "bg-amber-50 dark:bg-amber-500/20 text-amber-700 dark:text-amber-200 border-amber-200 dark:border-amber-500/40"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  emailStatus?.configured ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              {emailStatus?.configured
                ? emailStatus.provider === "gmail_api"
                  ? "Gmail API (HTTPS 443) Active"
                  : "SMTP + IMAP Configured"
                : "Not Configured Yet"}
            </span>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white mt-1.5">
              Connected Inbox Provider ({emailStatus?.provider === "gmail_api" ? "Gmail API over HTTPS" : emailStatus?.provider || "smtp_imap"})
            </h2>
          </div>

          <button
            type="button"
            disabled={testing || !emailStatus?.configured}
            onClick={handleTestConnection}
            className="px-4 py-2 rounded-xl text-xs font-extrabold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 cursor-pointer"
          >
            {testing ? "Testing Connection..." : "Test Live Connection"}
          </button>
        </div>

        <div className="grid sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-3.5">
            <div className="text-slate-500 dark:text-slate-200 font-semibold">Sender Account</div>
            <div className="font-mono font-bold text-slate-900 dark:text-white mt-1">
              {emailStatus?.configured ? emailStatus.email_address || "Resolved via Gmail API" : "Not set in .env"}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-3.5">
            <div className="text-slate-500 dark:text-slate-200 font-semibold">
              {emailStatus?.provider === "gmail_api" ? "Direct Send Transport" : "Outbound SMTP (Direct Send)"}
            </div>
            <div className="font-mono font-bold text-slate-900 dark:text-white mt-1">
              {emailStatus?.smtp_host || "smtp.gmail.com"}:{emailStatus?.smtp_port || 465}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-3.5">
            <div className="text-slate-500 dark:text-slate-200 font-semibold">
              {emailStatus?.provider === "gmail_api" ? "Drafts Sync Transport" : "IMAP Drafts Sync"}
            </div>
            <div className="font-mono font-bold text-slate-900 dark:text-white mt-1">
              {emailStatus?.imap_host || "imap.gmail.com"}:{emailStatus?.imap_port || 993}
            </div>
          </div>
        </div>

        {testResult && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-500/40 p-3.5 text-xs text-emerald-900 dark:text-emerald-100 space-y-1">
            <div className="font-extrabold">Live Connection Verified</div>
            <div>{testResult.message}</div>
            <div className="font-mono text-[11px]">
              SMTP: {testResult.smtp_ok ? "OK" : "FAIL"} | IMAP: {testResult.imap_ok ? "OK" : "FAIL"} | Drafts Folder:{" "}
              {testResult.drafts_folder}
            </div>
          </div>
        )}
      </div>

      {/* SETUP WALKTHROUGH */}
      <div className="grid md:grid-cols-2 gap-5">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-xs p-5 space-y-3">
          <span className="inline-block text-[11px] font-bold uppercase bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-0.5 rounded-full">
            2-Minute Free Setup
          </span>
          <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
            Connect Your Gmail with an App Password
          </h3>
          <ol className="list-decimal pl-5 space-y-2 text-xs sm:text-sm text-slate-700 dark:text-white leading-relaxed">
            <li>
              Open <strong>myaccount.google.com/security</strong> and confirm <strong>2-Step Verification</strong> is turned on.
            </li>
            <li>
              Search for <strong>App passwords</strong> in your Google Account search bar (or visit{" "}
              <span className="font-mono text-xs">myaccount.google.com/apppasswords</span>).
            </li>
            <li>
              Create a new App Password named <strong>PitchFlow AI</strong> and copy the 16-character code.
            </li>
            <li>
              Paste it into your backend <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">.env</code> (or cloud Environment Variables) and restart the API:
              <pre className="mt-2 bg-slate-950 text-slate-100 rounded-xl p-3 text-[11px] font-mono overflow-x-auto">
{`EMAIL_ADDRESS=yourname@gmail.com
EMAIL_APP_PASSWORD=xxxx xxxx xxxx xxxx
EMAIL_SENDER_NAME=Your Full Name
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
IMAP_HOST=imap.gmail.com
IMAP_PORT=993`}
              </pre>
            </li>
          </ol>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-xs p-5 space-y-3">
          <span className="inline-block text-[11px] font-bold uppercase bg-violet-50 dark:bg-violet-500/20 text-violet-700 dark:text-violet-200 border border-violet-200 dark:border-violet-500/40 px-2.5 py-0.5 rounded-full">
            Architecture &amp; Safety
          </span>
          <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
            Why This Email Engine Works Everywhere
          </h3>
          <ul className="space-y-2.5 text-xs sm:text-sm text-slate-700 dark:text-white leading-relaxed">
            <li>
              <strong>Real Gmail Drafts with CV Attached:</strong> Clicking <em>Save to Gmail Drafts</em> appends a full MIME email with your PDF straight into <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">[Gmail]/Drafts</code> so you can review it on your phone or browser before sending.
            </li>
            <li>
              <strong>No 7-Day Token Expiry:</strong> Unlike unverified Google OAuth apps that disconnect every week, an App Password stays active reliably until you revoke it.
            </li>
            <li>
              <strong>Outlook, Zoho &amp; Custom Domains:</strong> Simply swap <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">SMTP_HOST</code> and <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">IMAP_HOST</code> in <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">.env</code> to use any provider.
            </li>
            <li>
              <strong>Ready for SaaS OAuth v2:</strong> Built behind a clean <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">BaseEmailProvider</code> strategy class so multi-user Google OAuth 2.0 plugs in cleanly later.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
