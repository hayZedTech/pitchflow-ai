"use client";

import React, { useEffect, useState } from "react";
import {
  DuplicateMatch,
  EmailProviderStatus,
  PitchRecord,
  PitchTone,
  PitchType,
  Profile,
  VaultDocument,
  apiFetch,
  formatDateTime,
  formatFileSize,
  formatPitchStatus,
  getMatchScoreColor,
  openAuthenticatedDocument,
} from "../lib/types";

import { ConfirmDialogOptions } from "./AlertSystem";

interface StudioTabProps {
  profile: Profile | null;
  documents: VaultDocument[];
  emailStatus: EmailProviderStatus | null;
  isDemoSandbox?: boolean;
  onRequestOwnerUnlock?: () => void;
  onPitchCreatedOrUpdated: () => Promise<void>;
  onNavigateTab: (tab: "profile" | "email" | "tracker") => void;
  notify: (msg: string, title?: string) => void;
  onError: (msg: string, title?: string) => void;
  confirmAction: (opts: ConfirmDialogOptions) => void;
}

const MODE_OPTIONS: { id: PitchType; title: string; desc: string }[] = [
  {
    id: "job_application",
    title: "Job Application",
    desc: "Match best CV & highlight shipped projects",
  },
  {
    id: "freelance_proposal",
    title: "Freelance Proposal",
    desc: "Tailored contract pitch for client briefs",
  },
  {
    id: "cold_outreach",
    title: "Cold Outreach",
    desc: "Crisp product or service pitch to founders",
  },
];

const TONE_OPTIONS: { id: PitchTone; label: string }[] = [
  { id: "natural_direct", label: "Natural & Direct" },
  { id: "startup_casual", label: "Startup Casual" },
  { id: "formal_corporate", label: "Formal Corporate" },
  { id: "short_punchy", label: "Short & Punchy" },
];

export default function StudioTab({
  profile,
  documents,
  emailStatus,
  isDemoSandbox = false,
  onRequestOwnerUnlock,
  onPitchCreatedOrUpdated,
  onNavigateTab,
  notify,
  onError,
  confirmAction,
}: StudioTabProps) {
  const [pitchType, setPitchType] = useState<PitchType>("job_application");
  const [tone, setTone] = useState<PitchTone>("natural_direct");
  const [sourceUrl, setSourceUrl] = useState("");
  const [briefText, setBriefText] = useState("");
  const [customInstructions, setCustomInstructions] = useState("");
  const [fetchingUrl, setFetchingUrl] = useState(false);
  const [generating, setGenerating] = useState(false);

  // Optional visitor persona inputs used ONLY in Public Demo Sandbox mode
  const [demoName, setDemoName] = useState("");
  const [demoHeadline, setDemoHeadline] = useState("");
  const [demoSkills, setDemoSkills] = useState("");

  // Active generated draft state
  const [activePitch, setActivePitch] = useState<PitchRecord | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [editCompany, setEditCompany] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editRecipient, setEditRecipient] = useState("");
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");
  const [selectedDocId, setSelectedDocId] = useState<number | null>(null);
  const [attachDoc, setAttachDoc] = useState(true);
  const [savingEdits, setSavingEdits] = useState(false);
  const [deliveringAction, setDeliveringAction] = useState<string | null>(null);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [duplicateAlertOpen, setDuplicateAlertOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (profile?.default_tone) {
      setTone(profile.default_tone);
    }
  }, [profile?.default_tone]);

  function hydrateEditor(pitch: PitchRecord) {
    setActivePitch(pitch);
    setEditCompany(pitch.company_name || "");
    setEditTitle(pitch.opportunity_title || "");
    setEditRecipient(pitch.recipient_email || "");
    setEditSubject(pitch.subject || "");
    setEditBody(pitch.email_body || "");
    setSelectedDocId(pitch.recommended_doc_id ?? null);
    setAttachDoc(pitch.recommended_doc_id !== null);
  }

  async function handleFetchUrl() {
    if (!sourceUrl.trim()) return;
    setFetchingUrl(true);
    try {
      const res = await apiFetch("/api/v1/fetch-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: sourceUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not fetch URL");
      setBriefText(data.text || "");
      setSourceUrl(data.url || sourceUrl.trim());
      notify(`Extracted ${data.chars?.toLocaleString() || 0} characters from page.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to fetch URL");
    } finally {
      setFetchingUrl(false);
    }
  }

  async function handleGeneratePitch(e: React.FormEvent) {
    e.preventDefault();
    if (!briefText.trim() && !sourceUrl.trim()) {
      onError("Paste a job description, client brief, or webpage URL first.");
      return;
    }
    setGenerating(true);
    try {
      const endpoint = isDemoSandbox ? "/api/v1/demo/generate" : "/api/v1/pitches/generate";
      const payload = isDemoSandbox
        ? {
            pitch_type: pitchType,
            tone,
            brief_text: briefText.trim(),
            source_url: sourceUrl.trim() || null,
            custom_instructions: customInstructions.trim() || null,
            demo_name: demoName.trim(),
            demo_headline: demoHeadline.trim(),
            demo_skills: demoSkills.trim(),
          }
        : {
            pitch_type: pitchType,
            tone,
            brief_text: briefText.trim(),
            source_url: sourceUrl.trim() || null,
            custom_instructions: customInstructions.trim() || null,
          };
      const res = await apiFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to generate pitch");
      hydrateEditor(data.pitch);
      const foundDups: DuplicateMatch[] = data.duplicates || [];
      setDuplicates(foundDups);
      if (foundDups.length > 0) {
        setDuplicateAlertOpen(true);
      }
      if (!isDemoSandbox) {
        await onPitchCreatedOrUpdated();
      }
      notify(
        `Tailored pitch drafted for ${data.pitch.company_name} (${data.pitch.match_score}% match).`,
        isDemoSandbox ? "Demo Pitch Ready" : "Pitch Drafted"
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Pitch generation failed");
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveInlineEdits() {
    if (!activePitch || isDemoSandbox) return;
    setSavingEdits(true);
    try {
      const res = await apiFetch(`/api/v1/pitches/${activePitch.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_name: editCompany.trim(),
          opportunity_title: editTitle.trim(),
          recipient_email: editRecipient.trim() || null,
          recommended_doc_id: attachDoc ? selectedDocId : null,
          subject: editSubject.trim(),
          email_body: editBody.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to save changes");
      setActivePitch(data);
      await onPitchCreatedOrUpdated();
      notify("Draft edits saved to tracker.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save edits");
    } finally {
      setSavingEdits(false);
    }
  }

  async function handleDeliver(action: "gmail_draft" | "send_now" | "portal_copy") {
    if (!activePitch || isDemoSandbox) return;
    setDeliveringAction(action);
    try {
      const res = await apiFetch(`/api/v1/pitches/${activePitch.id}/deliver`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          recipient_email: editRecipient.trim() || null,
          subject: editSubject.trim(),
          email_body: editBody.trim(),
          document_id: attachDoc ? selectedDocId : null,
          attach_document: attachDoc && selectedDocId !== null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Delivery failed");
      setActivePitch(data.pitch);
      setConfirmSendOpen(false);
      await onPitchCreatedOrUpdated();
      notify(data.delivery?.message || "Pitch delivered successfully.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Delivery failed");
    } finally {
      setDeliveringAction(null);
    }
  }

  function handleCopy(key: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
  }

  const wordCount = editBody.trim() ? editBody.trim().split(/\s+/).length : 0;
  const selectedDocObj = documents.find((d) => d.id === selectedDocId) || null;
  const needsOnboarding = !isDemoSandbox && !profile?.full_name && documents.length === 0;

  return (
    <div className="space-y-5">
      {isDemoSandbox && (
        <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-500/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-extrabold text-amber-950 dark:text-white">
              You are exploring PitchFlow AI in Public Demo Sandbox Mode
            </p>
            <p className="text-xs text-amber-900 dark:text-amber-100 mt-0.5 leading-relaxed">
              Test live URL scraping, Match Scoring, AI pitch drafting, and web portal answers freely. Owner Gmail,
              private CVs, and tracker history are completely isolated and disabled here.
            </p>
          </div>
          {onRequestOwnerUnlock && (
            <button
              type="button"
              onClick={onRequestOwnerUnlock}
              className="shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold px-4 py-2 rounded-xl transition cursor-pointer"
            >
              Owner Login
            </button>
          )}
        </div>
      )}

      {needsOnboarding && (
        <div className="bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-500/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-indigo-950 dark:text-white">
              Set up your Profile &amp; CV Vault first for razor-sharp pitches
            </p>
            <p className="text-xs text-indigo-800 dark:text-indigo-200 mt-0.5">
              Sync your GitHub repos, portfolio URL, and upload your PDF CVs once so PitchFlow AI cites your real work.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab("profile")}
            className="shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4 py-2 rounded-xl transition cursor-pointer"
          >
            Open Profile &amp; Vault
          </button>
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: BRIEF INPUT STUDIO */}
        <form
          onSubmit={handleGeneratePitch}
          className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-200 bg-indigo-50 dark:bg-indigo-500/20 border border-indigo-200/80 dark:border-indigo-500/40 px-2.5 py-0.5 rounded-full">
                Step 1: Opportunity Input
              </span>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white mt-1.5">
                Paste Job, Client Brief, or URL
              </h2>
            </div>
            {(briefText || sourceUrl || customInstructions || activePitch) && (
              <button
                type="button"
                onClick={() =>
                  confirmAction({
                    title: "Clear Workspace?",
                    message:
                      "Are you sure you want to clear the pasted URL, opportunity brief, custom instructions, and current draft preview?",
                    confirmLabel: "Yes, Clear",
                    cancelLabel: "Keep Editing",
                    variant: "warning",
                    onConfirm: () => {
                      setBriefText("");
                      setSourceUrl("");
                      setCustomInstructions("");
                      setActivePitch(null);
                      setEditCompany("");
                      setEditTitle("");
                      setEditRecipient("");
                      setEditSubject("");
                      setEditBody("");
                      setDuplicates([]);
                    },
                  })
                }
                className="text-xs font-semibold text-slate-500 dark:text-slate-200 hover:text-rose-600 dark:hover:text-rose-300 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {/* 3 Pitch Mode Selector Cards */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-2">Pitch Mode</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {MODE_OPTIONS.map((mode) => {
                const active = pitchType === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setPitchType(mode.id)}
                    className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                      active
                        ? "bg-indigo-50 dark:bg-indigo-500/20 border-indigo-500 dark:border-indigo-400 ring-1 ring-indigo-500/40"
                        : "bg-slate-50/70 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 hover:border-indigo-300 dark:hover:border-indigo-500/60"
                    }`}
                  >
                    <div
                      className={`text-xs font-bold ${
                        active ? "text-indigo-700 dark:text-white" : "text-slate-800 dark:text-white"
                      }`}
                    >
                      {mode.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-200 mt-0.5 leading-snug">
                      {mode.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tone Selector Pills */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1.5">Writing Tone</label>
            <div className="flex flex-wrap gap-1.5">
              {TONE_OPTIONS.map((t) => {
                const active = tone === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTone(t.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                      active
                        ? "bg-slate-900 dark:bg-indigo-600 text-white border-slate-900 dark:border-indigo-500"
                        : "bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-white border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700"
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Visitor Background (Demo Sandbox Only) */}
          {isDemoSandbox && (
            <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-500/35 p-3.5 space-y-2.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-800 dark:text-indigo-200">
                Your Demo Background (Optional, Never Saved)
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <input
                  value={demoName}
                  onChange={(e) => setDemoName(e.target.value)}
                  placeholder="Your Name (e.g. Jordan Taylor)"
                  className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                />
                <input
                  value={demoHeadline}
                  onChange={(e) => setDemoHeadline(e.target.value)}
                  placeholder="Your Role (e.g. Product Designer)"
                  className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
                />
              </div>
              <input
                value={demoSkills}
                onChange={(e) => setDemoSkills(e.target.value)}
                placeholder="Your key skills (e.g. Python, FastAPI, Next.js, Figma, Project Management)"
                className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-lg px-2.5 py-1.5 text-xs"
              />
            </div>
          )}

          {/* URL Auto-Fetch Bar */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1.5">
              Job or Company Page URL (Optional)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://company.com/careers/backend-engineer"
                className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={handleFetchUrl}
                disabled={fetchingUrl || !sourceUrl.trim()}
                className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-white border border-slate-300 dark:border-slate-600 disabled:opacity-50 cursor-pointer"
              >
                {fetchingUrl ? "Fetching..." : "Fetch Page"}
              </button>
            </div>
          </div>

          {/* Brief Textarea */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-100">
                Copied Job Post / Brief Text
              </label>
              <span className="text-[11px] font-mono text-slate-400 dark:text-slate-300">
                {briefText.length.toLocaleString()} chars
              </span>
            </div>
            <textarea
              rows={8}
              value={briefText}
              onChange={(e) => setBriefText(e.target.value)}
              placeholder="Paste the full job listing, founder tweet, Upwork brief, or company details here (include recruiter email if listed)..."
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3.5 py-2.5 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
            />
          </div>

          {/* Optional Extra Instructions */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1.5">
              Specific Angle or Note (Optional)
            </label>
            <input
              type="text"
              value={customInstructions}
              onChange={(e) => setCustomInstructions(e.target.value)}
              placeholder="e.g. Highlight my relevant experience, measurable outcomes, and immediate availability"
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <button
            type="submit"
            disabled={generating}
            className="w-full py-3 px-4 rounded-xl text-sm font-extrabold text-white bg-gradient-to-r from-indigo-600 via-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 shadow-sm hover:shadow-md transition disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
          >
            {generating ? (
              <>
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Analyzing Profile &amp; Drafting Pitch...
              </>
            ) : (
              <>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z"
                  />
                </svg>
                Generate Tailored Pitch
              </>
            )}
          </button>
        </form>

        {/* RIGHT COLUMN: LIVE AI PREVIEW, FIT INSIGHTS & DELIVERY */}
        <div className="lg:col-span-7 space-y-4">
          {!activePitch ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 sm:p-12 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-50 dark:bg-indigo-500/20 border border-indigo-200 dark:border-indigo-500/40 flex items-center justify-center text-indigo-600 dark:text-indigo-300">
                <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75"
                  />
                </svg>
              </div>
              <div className="max-w-md mx-auto">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Your Tailored Pitch Studio Awaits
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-200 mt-1.5 leading-relaxed">
                  Paste any job listing, freelance brief, or company page on the left. PitchFlow AI will score your fit,
                  check for duplicate applications, recommend your best PDF from the Vault, and draft a ready-to-send
                  email plus web portal answers.
                </p>
              </div>
              <div className="grid sm:grid-cols-3 gap-2.5 pt-2 text-left max-w-xl mx-auto">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">Duplicate Guard</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-200 mt-0.5">
                    Flags repeat companies &amp; emails automatically.
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">Auto PDF Match</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-200 mt-0.5">
                    Attaches the right CV or deck from your Vault.
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">Human Approval</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-200 mt-0.5">
                    Save to Gmail Drafts or Send Now in 1 click.
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* DUPLICATE GUARD WARNING BANNER */}
              {duplicates.length > 0 && (
                <div className="bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-500/50 rounded-2xl p-4 space-y-2">
                  <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-extrabold text-xs sm:text-sm">
                    <svg className="w-5 h-5 shrink-0 text-amber-600 dark:text-amber-300" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                      />
                    </svg>
                    Duplicate Warning: You already have {duplicates.length} prior pitch(es) for this company or email
                  </div>
                  <div className="space-y-1">
                    {duplicates.map((dup) => (
                      <div
                        key={dup.id}
                        className="text-xs text-amber-900 dark:text-white bg-white/70 dark:bg-slate-900/70 rounded-lg px-3 py-1.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <span className="font-semibold">
                          #{dup.id} {dup.company_name} ({dup.opportunity_title})
                        </span>
                        <span className="font-mono text-[11px] text-amber-800 dark:text-amber-200">
                          {formatPitchStatus(dup.status)} on {formatDateTime(dup.created_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* FIT SCORE & MATCH INSIGHTS CARD */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-extrabold border ${getMatchScoreColor(
                          activePitch.match_score
                        )}`}
                      >
                        {activePitch.match_score}% Match Score
                      </span>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-200">
                        Pitch #{activePitch.id}
                      </span>
                      <span className="text-xs font-semibold capitalize px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-white">
                        {formatPitchStatus(activePitch.status)}
                      </span>
                    </div>
                    <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-1.5">
                      {editCompany || activePitch.company_name} &middot; {editTitle || activePitch.opportunity_title}
                    </h3>
                  </div>

                  {/* Match score visual bar */}
                  <div className="w-full sm:w-40">
                    <div className="flex justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-200 mb-1">
                      <span>Profile Alignment</span>
                      <span>{activePitch.match_score}%</span>
                    </div>
                    <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          activePitch.match_score >= 80
                            ? "bg-emerald-500"
                            : activePitch.match_score >= 60
                            ? "bg-indigo-500"
                            : "bg-amber-500"
                        }`}
                        style={{ width: `${Math.min(100, Math.max(5, activePitch.match_score))}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-500/30 p-3">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-200 mb-1.5">
                      Top Matching Strengths
                    </div>
                    {activePitch.matching_highlights.length === 0 ? (
                      <p className="text-xs text-slate-600 dark:text-slate-200">No highlights extracted.</p>
                    ) : (
                      <ul className="space-y-1 text-xs text-slate-800 dark:text-white">
                        {activePitch.matching_highlights.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <span className="text-emerald-600 dark:text-emerald-300 font-bold mt-0.5">+</span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-200 mb-1.5">
                      Watchouts / Skill Gaps
                    </div>
                    {activePitch.skill_gaps.length === 0 ? (
                      <p className="text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                        No major gaps flagged for this opportunity.
                      </p>
                    ) : (
                      <ul className="space-y-1 text-xs text-slate-700 dark:text-white">
                        {activePitch.skill_gaps.map((gap, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <span className="text-amber-600 dark:text-amber-300 font-bold mt-0.5">!</span>
                            <span>{gap}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>

              {/* EDITABLE EMAIL COMPOSER & ATTACHMENT PICKER */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Step 2: Review, Edit &amp; Deliver
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopy("email_body", editBody)}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-white cursor-pointer"
                    >
                      {copiedKey === "email_body" ? "Copied!" : "Copy Body"}
                    </button>
                    {!isDemoSandbox && (
                      <button
                        type="button"
                        onClick={handleSaveInlineEdits}
                        disabled={savingEdits}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        {savingEdits ? "Saving..." : "Save Edits"}
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-200 mb-1">
                      Company / Client
                    </label>
                    <input
                      value={editCompany}
                      onChange={(e) => setEditCompany(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-200 mb-1">
                      Role / Opportunity
                    </label>
                    <input
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-200 mb-1">
                      Recipient Email
                    </label>
                    <input
                      type="email"
                      autoComplete="off"
                      value={editRecipient}
                      onChange={(e) => setEditRecipient(e.target.value)}
                      placeholder="hr@company.com (blank if web portal)"
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-200 mb-1">
                    Email Subject Line
                  </label>
                  <input
                    value={editSubject}
                    onChange={(e) => setEditSubject(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-200">Email Body</label>
                    <span className="text-[11px] font-mono text-slate-400 dark:text-slate-300">{wordCount} words</span>
                  </div>
                  <textarea
                    rows={10}
                    value={editBody}
                    onChange={(e) => setEditBody(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3.5 py-3 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
                  />
                </div>

                {/* PDF ATTACHMENT SELECTOR & DELIVERY ACTION BAR */}
                {isDemoSandbox ? (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold text-slate-800 dark:text-white">
                        Gmail Drafts, Direct SMTP Send &amp; Private CV Attachments are disabled in Public Demo Mode.
                      </div>
                      {onRequestOwnerUnlock && (
                        <button
                          type="button"
                          onClick={onRequestOwnerUnlock}
                          className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                        >
                          Unlock Owner Mode
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 opacity-60">
                      <button
                        type="button"
                        disabled
                        className="flex-1 min-w-[160px] py-2.5 px-4 rounded-xl text-xs font-bold bg-slate-300 dark:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-not-allowed"
                      >
                        Save to Gmail Drafts (Owner Only)
                      </button>
                      <button
                        type="button"
                        disabled
                        className="flex-1 min-w-[160px] py-2.5 px-4 rounded-xl text-xs font-bold bg-slate-300 dark:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-not-allowed"
                      >
                        Approve &amp; Send Now (Owner Only)
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-white cursor-pointer">
                          <input
                            type="checkbox"
                            checked={attachDoc}
                            onChange={(e) => setAttachDoc(e.target.checked)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          Attach PDF from Document Vault
                        </label>
                        {selectedDocObj && attachDoc && (
                          <button
                            type="button"
                            onClick={() =>
                              openAuthenticatedDocument(selectedDocObj.id).catch((err) =>
                                onError(err instanceof Error ? err.message : "Could not open PDF")
                              )
                            }
                            className="text-xs font-semibold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
                          >
                            Preview PDF ({formatFileSize(selectedDocObj.file_size)})
                          </button>
                        )}
                      </div>

                      {documents.length === 0 ? (
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-200">
                          <span>No PDFs in your Document Vault yet.</span>
                          <button
                            type="button"
                            onClick={() => onNavigateTab("profile")}
                            className="text-indigo-600 dark:text-indigo-300 font-bold hover:underline cursor-pointer"
                          >
                            Upload CV
                          </button>
                        </div>
                      ) : (
                        <>
                          <select
                            disabled={!attachDoc}
                            value={selectedDocId ?? ""}
                            onChange={(e) => setSelectedDocId(e.target.value ? Number(e.target.value) : null)}
                            className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white rounded-xl px-3 py-2 text-xs sm:text-sm disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          >
                            <option value="">No attachment selected</option>
                            {documents.map((doc) => (
                              <option key={doc.id} value={doc.id}>
                                {doc.label} ({doc.filename})
                                {doc.id === activePitch.recommended_doc_id ? " [AI Recommended]" : ""}
                              </option>
                            ))}
                          </select>
                          {activePitch.recommended_doc_reason && (
                            <p className="text-[11px] text-indigo-700 dark:text-indigo-200">
                              <strong>AI Pick:</strong> {activePitch.recommended_doc_reason}
                            </p>
                          )}
                        </>
                      )}
                    </div>

                    {!emailStatus?.configured && (
                      <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-500/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-amber-900 dark:text-amber-200 font-medium">
                          Connect your Gmail App Password to save real Gmail Drafts or send directly with PDF attached.
                        </span>
                        <button
                          type="button"
                          onClick={() => onNavigateTab("email")}
                          className="font-bold text-amber-800 dark:text-amber-200 underline cursor-pointer"
                        >
                          Setup Email
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={deliveringAction !== null || !editRecipient.trim()}
                        onClick={() => handleDeliver("gmail_draft")}
                        className="flex-1 min-w-[180px] py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 transition cursor-pointer"
                      >
                        {deliveringAction === "gmail_draft" ? "Saving to Gmail..." : "Save to Gmail Drafts (Safest)"}
                      </button>
                      <button
                        type="button"
                        disabled={deliveringAction !== null || !editRecipient.trim()}
                        onClick={() => setConfirmSendOpen(true)}
                        className="flex-1 min-w-[160px] py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer"
                      >
                        Approve &amp; Send Now
                      </button>
                      <button
                        type="button"
                        disabled={deliveringAction !== null}
                        onClick={() => handleDeliver("portal_copy")}
                        className="py-2.5 px-3.5 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer"
                      >
                        {deliveringAction === "portal_copy" ? "Logging..." : "Log Portal Apply"}
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* PORTAL MODE ANSWERS (FOR LINKEDIN / GREENHOUSE / LEVER FORMS) */}
              {activePitch.portal_answers.length > 0 && (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs p-5 space-y-3">
                  <div>
                    <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-violet-700 dark:text-violet-200 bg-violet-50 dark:bg-violet-500/20 border border-violet-200 dark:border-violet-500/40 px-2.5 py-0.5 rounded-full">
                      Portal Form Helper
                    </span>
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white mt-1.5">
                      Copy-Ready Web Form Answers
                    </h3>
                  </div>
                  <div className="space-y-2.5">
                    {activePitch.portal_answers.map((qa, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-white">{qa.question}</span>
                          <button
                            type="button"
                            onClick={() => handleCopy(`qa-${idx}`, qa.answer)}
                            className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-white hover:border-indigo-400 cursor-pointer"
                          >
                            {copiedKey === `qa-${idx}` ? "Copied!" : "Copy"}
                          </button>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                          {qa.answer}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* CENTERED SWEETALERT-STYLE DUPLICATE WARNING MODAL */}
      {duplicateAlertOpen && duplicates.length > 0 && (
        <div
          className="fixed inset-0 z-[78] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDuplicateAlertOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl border border-amber-300 dark:border-amber-500/50 shadow-2xl w-full max-w-md p-6 text-center space-y-4 animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-14 h-14 mx-auto rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-300 ring-8 ring-amber-50 dark:ring-amber-500/10 flex items-center justify-center">
              <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                />
              </svg>
            </div>

            <div className="space-y-1">
              <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-500/40">
                Smart Duplicate Guard
              </span>
              <h3 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
                Duplicate Outreach Detected
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-200 leading-relaxed">
                You already have <strong>{duplicates.length}</strong> prior pitch(es) for this company or recipient
                email:
              </p>
            </div>

            <div className="max-h-48 overflow-y-auto space-y-2 text-left">
              {duplicates.map((dup) => (
                <div
                  key={dup.id}
                  className="rounded-xl bg-amber-50/70 dark:bg-slate-800 border border-amber-200/80 dark:border-slate-700 p-3 space-y-1"
                >
                  <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                    #{dup.id} {dup.company_name}
                  </div>
                  <div className="text-[11px] text-slate-700 dark:text-slate-200">{dup.opportunity_title}</div>
                  <div className="text-[11px] font-mono font-semibold text-amber-800 dark:text-amber-300">
                    {formatPitchStatus(dup.status)} on {formatDateTime(dup.created_at)}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setDuplicateAlertOpen(false);
                  onNavigateTab("tracker");
                }}
                className="flex-1 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-white transition cursor-pointer"
              >
                Open Tracker
              </button>
              <button
                type="button"
                onClick={() => setDuplicateAlertOpen(false)}
                className="flex-1 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-extrabold bg-amber-600 hover:bg-amber-700 text-white shadow-xs transition cursor-pointer"
              >
                Review Draft Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* APPROVE & SEND CONFIRMATION MODAL */}
      {confirmSendOpen && activePitch && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-md p-5 space-y-4">
            <div>
              <span className="inline-block text-[11px] font-bold uppercase bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-500/40 px-2.5 py-0.5 rounded-full">
                Final Human Confirmation
              </span>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-2">
                Send this email right now?
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-200 mt-1">
                This will send directly from your connected email address via SMTP.
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-200">To</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white text-right">{editRecipient}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-200">Subject</span>
                <span className="font-semibold text-slate-900 dark:text-white text-right">{editSubject}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-500 dark:text-slate-200">Attachment</span>
                <span className="font-semibold text-indigo-700 dark:text-indigo-300 text-right">
                  {attachDoc && selectedDocObj ? selectedDocObj.filename : "None"}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmSendOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-white hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deliveringAction === "send_now"}
                onClick={() => handleDeliver("send_now")}
                className="px-4 py-2 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer"
              >
                {deliveringAction === "send_now" ? "Sending..." : "Yes, Send Email"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
