"use client";

import React, { useMemo, useState } from "react";
import ResponsiveMobileCard, { MobileCardBadge } from "./ResponsiveMobileCard";
import Pagination from "./Pagination";
import { ConfirmDialogOptions } from "./AlertSystem";
import {
  API_BASE,
  AnalyticsSummary,
  PitchRecord,
  PitchStatus,
  formatDateTime,
  formatPitchStatus,
  formatPitchType,
  getMatchScoreColor,
  getStatusPillClass,
} from "../lib/types";

interface TrackerTabProps {
  pitches: PitchRecord[];
  analytics: AnalyticsSummary | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  notify: (msg: string, title?: string) => void;
  onError: (msg: string, title?: string) => void;
  confirmAction: (opts: ConfirmDialogOptions) => void;
}

function getMobileBadge(status: PitchStatus): MobileCardBadge {
  switch (status) {
    case "won":
      return { label: "Offer / Won", variant: "emerald" };
    case "replied":
      return { label: "Replied", variant: "purple" };
    case "sent":
      return { label: "Sent", variant: "blue" };
    case "gmail_draft":
      return { label: "Gmail Draft", variant: "indigo" };
    case "rejected":
      return { label: "Rejected", variant: "red" };
    default:
      return { label: "Drafted", variant: "amber" };
  }
}

export default function TrackerTab({
  pitches,
  analytics,
  loading,
  onRefresh,
  notify,
  onError,
  confirmAction,
}: TrackerTabProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [selectedPitch, setSelectedPitch] = useState<PitchRecord | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);

  // Follow-up modal state
  const [followUpTarget, setFollowUpTarget] = useState<PitchRecord | null>(null);
  const [followUpNote, setFollowUpNote] = useState("");
  const [followUpSubject, setFollowUpSubject] = useState("");
  const [followUpBody, setFollowUpBody] = useState("");
  const [generatingFollowUp, setGeneratingFollowUp] = useState(false);
  const [deliveringFollowUp, setDeliveringFollowUp] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pitches.filter((p) => {
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (typeFilter !== "all" && p.pitch_type !== typeFilter) return false;
      if (!q) return true;
      return (
        p.company_name.toLowerCase().includes(q) ||
        p.opportunity_title.toLowerCase().includes(q) ||
        (p.recipient_email || "").toLowerCase().includes(q) ||
        p.subject.toLowerCase().includes(q)
      );
    });
  }, [pitches, search, statusFilter, typeFilter]);

  const paginated = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  async function handleStatusChange(pitchId: number, status: PitchStatus) {
    try {
      const res = await fetch(`${API_BASE}/api/v1/pitches/${pitchId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("Failed to update status");
      await onRefresh();
      if (selectedPitch?.id === pitchId) {
        setSelectedPitch({ ...selectedPitch, status });
      }
      notify(`Pitch #${pitchId} updated to ${formatPitchStatus(status)}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Status update failed");
    }
  }

  function handleDelete(pitchId: number) {
    confirmAction({
      title: "Delete Pitch Record?",
      message: `Pitch #${pitchId} will be permanently removed from your outreach tracker and duplicate history.`,
      confirmLabel: "Yes, Delete Pitch",
      cancelLabel: "Keep Pitch",
      variant: "danger",
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_BASE}/api/v1/pitches/${pitchId}`, { method: "DELETE" });
          if (!res.ok) throw new Error("Failed to delete pitch");
          if (selectedPitch?.id === pitchId) setSelectedPitch(null);
          await onRefresh();
          notify(`Deleted Pitch #${pitchId} from your tracker.`, "Pitch Deleted");
        } catch (err) {
          onError(err instanceof Error ? err.message : "Delete failed", "Delete Failed");
        }
      },
    });
  }

  async function handleSaveNotes() {
    if (!selectedPitch) return;
    setSavingNotes(true);
    try {
      const res = await fetch(`${API_BASE}/api/v1/pitches/${selectedPitch.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: notesDraft }),
      });
      if (!res.ok) throw new Error("Failed to save notes");
      const updated = await res.json();
      setSelectedPitch(updated);
      await onRefresh();
      notify("Notes saved.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to save notes");
    } finally {
      setSavingNotes(false);
    }
  }

  async function openFollowUpModal(pitch: PitchRecord) {
    setFollowUpTarget(pitch);
    setFollowUpNote("");
    setFollowUpSubject(`Re: ${pitch.subject}`);
    setFollowUpBody("");
    await runGenerateFollowUp(pitch, "");
  }

  async function runGenerateFollowUp(pitch: PitchRecord, note: string) {
    setGeneratingFollowUp(true);
    try {
      const res = await fetch(`${API_BASE}/api/v1/pitches/${pitch.id}/follow-up/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ custom_note: note.trim() || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not draft follow-up");
      setFollowUpSubject(data.subject || `Re: ${pitch.subject}`);
      setFollowUpBody(data.email_body || "");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Follow-up generation failed");
    } finally {
      setGeneratingFollowUp(false);
    }
  }

  async function handleDeliverFollowUp(action: "gmail_draft" | "send_now") {
    if (!followUpTarget) return;
    setDeliveringFollowUp(action);
    try {
      const res = await fetch(`${API_BASE}/api/v1/pitches/${followUpTarget.id}/follow-up/deliver`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          recipient_email: followUpTarget.recipient_email,
          subject: followUpSubject.trim(),
          email_body: followUpBody.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Follow-up delivery failed");
      await onRefresh();
      setFollowUpTarget(null);
      notify(data.delivery?.message || "Follow-up delivered.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Follow-up delivery failed");
    } finally {
      setDeliveringFollowUp(null);
    }
  }

  function handleExportCsv() {
    if (filtered.length === 0) return;
    const headers = [
      "ID",
      "Mode",
      "Company",
      "Opportunity",
      "Recipient Email",
      "Match Score",
      "Status",
      "Follow-Ups",
      "Created At",
    ];
    const rows = filtered.map((p) => [
      `#${p.id}`,
      `"${formatPitchType(p.pitch_type)}"`,
      `"${p.company_name.replace(/"/g, '""')}"`,
      `"${p.opportunity_title.replace(/"/g, '""')}"`,
      `"${p.recipient_email || ""}"`,
      `${p.match_score}%`,
      `"${formatPitchStatus(p.status)}"`,
      p.follow_up_count,
      `"${formatDateTime(p.created_at)}"`,
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "pitchflow-tracker.csv";
    a.click();
    URL.revokeObjectURL(url);
    notify(`Exported ${filtered.length} pitches to CSV.`);
  }

  const statuses: string[] = ["all", "drafted", "gmail_draft", "sent", "replied", "won", "rejected"];

  return (
    <div className="space-y-5">
      {/* KPI CARDS */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 p-4 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-200">
            Total Pitches
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
            {analytics?.total_pitches ?? pitches.length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-200 mt-0.5">
            {analytics?.gmail_draft_count ?? 0} in Gmail Drafts &middot; {analytics?.drafted_count ?? 0} local
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 p-4 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-200">
            Sent Applications
          </div>
          <div className="text-2xl font-black text-sky-600 dark:text-sky-300 mt-1">
            {analytics?.sent_count ?? 0}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-200 mt-0.5">
            {analytics?.follow_ups_due ?? 0} due for follow-up (5+ days)
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 p-4 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-200">
            Replies &amp; Offers
          </div>
          <div className="text-2xl font-black text-emerald-600 dark:text-emerald-300 mt-1">
            {(analytics?.replied_count ?? 0) + (analytics?.won_count ?? 0)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-200 mt-0.5">
            {analytics?.response_rate ?? 0}% response rate
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 p-4 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-200">
            Avg Match Score
          </div>
          <div className="text-2xl font-black text-indigo-600 dark:text-indigo-300 mt-1">
            {analytics?.avg_match_score ?? 0}%
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-200 mt-0.5">
            {analytics?.total_documents ?? 0} PDFs active in Vault
          </div>
        </div>
      </div>

      {/* FILTER BAR */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
          <div className="flex flex-1 gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search company, role, recipient email, or subject..."
              className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3.5 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(1);
              }}
              className="bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">All Modes</option>
              <option value="job_application">Jobs</option>
              <option value="freelance_proposal">Freelance</option>
              <option value="cold_outreach">Outreach</option>
            </select>
          </div>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExportCsv}
            className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-700 text-white disabled:opacity-40 cursor-pointer"
          >
            Export CSV
          </button>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {statuses.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              className={`px-3 py-1 rounded-full text-xs font-semibold border transition cursor-pointer shrink-0 ${
                statusFilter === st
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : "bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-white border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700"
              }`}
            >
              {st === "all" ? "All" : formatPitchStatus(st as PitchStatus)}
            </button>
          ))}
        </div>
      </div>

      {/* DATA VIEW */}
      {loading ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 p-10 text-center text-sm text-slate-500 dark:text-slate-200">
          Loading outreach tracker...
        </div>
      ) : (
        <>
          {/* MOBILE: 3-TIER RESPONSIVE CARDS */}
          <div className="block md:hidden space-y-3">
            {paginated.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 py-12 text-center text-slate-500 dark:text-slate-200 text-sm">
                No pitches match your current filter.
              </div>
            ) : (
              paginated.map((p) => (
                <ResponsiveMobileCard
                  key={p.id}
                  avatar={<span className="font-black text-xs">{p.match_score}%</span>}
                  title={p.company_name}
                  onTitleClick={() => {
                    setSelectedPitch(p);
                    setNotesDraft(p.notes || "");
                  }}
                  subtitle={`${p.opportunity_title} | ${formatDateTime(p.created_at)}`}
                  badge={getMobileBadge(p.status)}
                  rows={[
                    { label: "Mode", value: formatPitchType(p.pitch_type) },
                    { label: "Recipient", value: p.recipient_email || "Web Portal" },
                    { label: "Attachment", value: p.document_label || "None" },
                    { label: "Follow-Ups", value: `${p.follow_up_count} sent`, highlight: p.follow_up_count > 0 },
                  ]}
                  onView={() => {
                    setSelectedPitch(p);
                    setNotesDraft(p.notes || "");
                  }}
                  onDelete={() => handleDelete(p.id)}
                  extraActions={[
                    <select
                      key="status"
                      value={p.status}
                      onChange={(e) => handleStatusChange(p.id, e.target.value as PitchStatus)}
                      className="bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-lg px-2 py-1 text-xs font-semibold"
                    >
                      <option value="drafted">Drafted</option>
                      <option value="gmail_draft">Gmail Draft</option>
                      <option value="sent">Sent</option>
                      <option value="replied">Replied</option>
                      <option value="won">Offer / Won</option>
                      <option value="rejected">Rejected</option>
                    </select>,
                    {
                      label: "Follow-Up",
                      variant: "primary",
                      onClick: () => openFollowUpModal(p),
                    },
                  ]}
                />
              ))
            )}
            {filtered.length > 0 && (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 overflow-hidden">
                <Pagination
                  currentPage={page}
                  totalItems={filtered.length}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                  itemName="pitches"
                />
              </div>
            )}
          </div>

          {/* DESKTOP: FULL TABLE + PAGINATION */}
          <div className="hidden md:block bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-2xs overflow-hidden">
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left text-xs [&_th]:px-4 [&_th]:py-3 [&_td]:px-4 [&_td]:py-3">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-100 text-[11px] font-bold uppercase tracking-wider">
                    <th>Company &amp; Role</th>
                    <th>Mode &amp; Recipient</th>
                    <th>Fit</th>
                    <th>Status</th>
                    <th>Follow-Ups</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {paginated.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-500 dark:text-slate-200 text-sm">
                        No pitches recorded yet. Generate your first pitch from the Studio tab.
                      </td>
                    </tr>
                  ) : (
                    paginated.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/60 transition-colors">
                        <td>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPitch(p);
                              setNotesDraft(p.notes || "");
                            }}
                            className="font-bold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-300 text-left cursor-pointer"
                          >
                            {p.company_name}
                          </button>
                          <div className="text-[11px] text-slate-600 dark:text-slate-200 mt-0.5">
                            {p.opportunity_title}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 dark:text-slate-300 mt-0.5">
                            #{p.id} &middot; {formatDateTime(p.created_at)}
                          </div>
                        </td>
                        <td>
                          <span className="inline-block text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-white">
                            {formatPitchType(p.pitch_type)}
                          </span>
                          <div className="text-[11px] font-mono text-slate-600 dark:text-slate-200 mt-1">
                            {p.recipient_email || "Web Portal Form"}
                          </div>
                          {p.document_label && (
                            <div className="text-[11px] text-indigo-600 dark:text-indigo-300 mt-0.5">
                              PDF: {p.document_label}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${getMatchScoreColor(
                              p.match_score
                            )}`}
                          >
                            {p.match_score}%
                          </span>
                        </td>
                        <td>
                          <select
                            value={p.status}
                            onChange={(e) => handleStatusChange(p.id, e.target.value as PitchStatus)}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${getStatusPillClass(
                              p.status
                            )}`}
                          >
                            <option value="drafted">Drafted</option>
                            <option value="gmail_draft">Gmail Draft</option>
                            <option value="sent">Sent</option>
                            <option value="replied">Replied / Interview</option>
                            <option value="won">Offer / Won</option>
                            <option value="rejected">Rejected</option>
                          </select>
                        </td>
                        <td className="whitespace-nowrap">
                          <div className="font-bold text-slate-900 dark:text-white">{p.follow_up_count}</div>
                          {p.last_follow_up_at && (
                            <div className="text-[10px] text-slate-500 dark:text-slate-200">
                              Last: {formatDateTime(p.last_follow_up_at)}
                            </div>
                          )}
                        </td>
                        <td className="text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => openFollowUpModal(p)}
                            className="px-2.5 py-1 text-xs font-semibold bg-indigo-50 dark:bg-indigo-500/20 hover:bg-indigo-100 dark:hover:bg-indigo-500/30 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/40 rounded-lg cursor-pointer"
                          >
                            Follow-Up
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPitch(p);
                              setNotesDraft(p.notes || "");
                            }}
                            className="px-2.5 py-1 text-xs font-semibold bg-sky-50 dark:bg-sky-500/20 hover:bg-sky-100 dark:hover:bg-sky-500/30 text-sky-700 dark:text-sky-200 border border-sky-200 dark:border-sky-500/40 rounded-lg cursor-pointer"
                          >
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(p.id)}
                            className="px-2.5 py-1 text-xs font-semibold bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/30 text-rose-700 dark:text-rose-200 border border-rose-200 dark:border-rose-500/40 rounded-lg cursor-pointer"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination
              currentPage={page}
              totalItems={filtered.length}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              itemName="pitches"
            />
          </div>
        </>
      )}

      {/* PITCH DETAIL MODAL */}
      {selectedPitch && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getMatchScoreColor(
                      selectedPitch.match_score
                    )}`}
                  >
                    {selectedPitch.match_score}% Match
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getStatusPillClass(
                      selectedPitch.status
                    )}`}
                  >
                    {formatPitchStatus(selectedPitch.status)}
                  </span>
                </div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-2">
                  {selectedPitch.company_name} &middot; {selectedPitch.opportunity_title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-200 font-mono mt-0.5">
                  {selectedPitch.recipient_email || "No email"} &middot; Created {formatDateTime(selectedPitch.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPitch(null)}
                className="text-xs font-bold text-slate-500 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-4 space-y-2">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                Subject: {selectedPitch.subject}
              </div>
              <div className="text-xs sm:text-sm text-slate-700 dark:text-white whitespace-pre-wrap leading-relaxed border-t border-slate-200 dark:border-slate-700 pt-2">
                {selectedPitch.email_body}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1">
                Private Notes / Interview Prep
              </label>
              <textarea
                rows={3}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Track recruiter name, salary range, interview dates..."
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const p = selectedPitch;
                  setSelectedPitch(null);
                  openFollowUpModal(p);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
              >
                Draft Follow-Up
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingNotes}
                  onClick={handleSaveNotes}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white disabled:opacity-50 cursor-pointer"
                >
                  {savingNotes ? "Saving..." : "Save Notes"}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPitch(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 1-CLICK FOLLOW-UP DRAFTER MODAL */}
      {followUpTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="inline-block text-[11px] font-bold uppercase bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-0.5 rounded-full">
                  1-Click Follow-Up Drafter
                </span>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-1.5">
                  Follow Up with {followUpTarget.company_name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-200 font-mono">
                  To: {followUpTarget.recipient_email || "No recipient email on file"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFollowUpTarget(null)}
                className="text-xs font-bold text-slate-500 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="flex gap-2">
              <input
                value={followUpNote}
                onChange={(e) => setFollowUpNote(e.target.value)}
                placeholder="Optional angle (e.g. mention new shipped project)"
                className="flex-1 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                disabled={generatingFollowUp}
                onClick={() => runGenerateFollowUp(followUpTarget, followUpNote)}
                className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-white border border-slate-300 dark:border-slate-600 cursor-pointer"
              >
                {generatingFollowUp ? "Drafting..." : "Regenerate"}
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-200 mb-1">Subject</label>
              <input
                value={followUpSubject}
                onChange={(e) => setFollowUpSubject(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-200 mb-1">Message</label>
              <textarea
                rows={7}
                value={generatingFollowUp ? "Drafting polite follow-up..." : followUpBody}
                onChange={(e) => setFollowUpBody(e.target.value)}
                disabled={generatingFollowUp}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3 py-2.5 text-xs sm:text-sm leading-relaxed"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={generatingFollowUp || deliveringFollowUp !== null || !followUpTarget.recipient_email}
                onClick={() => handleDeliverFollowUp("gmail_draft")}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 cursor-pointer"
              >
                {deliveringFollowUp === "gmail_draft" ? "Saving..." : "Save to Gmail Drafts"}
              </button>
              <button
                type="button"
                disabled={generatingFollowUp || deliveringFollowUp !== null || !followUpTarget.recipient_email}
                onClick={() => handleDeliverFollowUp("send_now")}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer"
              >
                {deliveringFollowUp === "send_now" ? "Sending..." : "Send Follow-Up Now"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
