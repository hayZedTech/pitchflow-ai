"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ConfirmDialogOptions } from "./AlertSystem";
import {
  DocCategory,
  PitchTone,
  Profile,
  VaultDocument,
  apiFetch,
  formatDateTime,
  formatDocCategory,
  formatFileSize,
  openAuthenticatedDocument,
} from "../lib/types";

interface ProfileVaultTabProps {
  profile: Profile | null;
  documents: VaultDocument[];
  onRefresh: () => Promise<void>;
  notify: (msg: string, title?: string) => void;
  notifyInfo: (msg: string, title?: string) => void;
  onError: (msg: string, title?: string) => void;
  confirmAction: (opts: ConfirmDialogOptions) => void;
}

type AutoFillSource = "all" | "cv" | "portfolio" | "github";

const HEADLINE_SUGGESTIONS: string[] = [
  "Full-Stack Software Engineer",
  "Backend / API Software Engineer",
  "Frontend Software Engineer",
  "AI & Automation Engineer",
  "Mobile App Developer",
  "Data Scientist / Data Analyst",
  "DevOps & Cloud Engineer",
  "Product Designer (UI/UX)",
  "Product Manager",
  "Project / Operations Manager",
  "Digital Marketing & Growth Specialist",
  "Business Development & Sales Lead",
  "Finance & Accounting Specialist",
  "Freelance Consultant & Contractor",
  "Agency Founder & Service Provider",
  "Content Strategist & Copywriter",
];

const CURATED_SKILLS: { group: string; items: string[] }[] = [
  {
    group: "Engineering & Tech",
    items: [
      "Python",
      "JavaScript",
      "TypeScript",
      "React",
      "Next.js",
      "Node.js",
      "FastAPI",
      "Django",
      "PostgreSQL",
      "SQL",
      "REST APIs",
      "Docker",
      "AWS",
      "Git",
      "Flutter",
      "Tailwind CSS",
      "AI & LLM Integration",
    ],
  },
  {
    group: "Product, Design & Data",
    items: [
      "UI/UX Design",
      "Figma",
      "Product Strategy",
      "User Research",
      "Data Analysis",
      "Excel & Financial Modeling",
      "Power BI / Tableau",
      "Agile / Scrum",
      "System Architecture",
      "QA & Testing",
    ],
  },
  {
    group: "Business, Growth & Operations",
    items: [
      "Project Management",
      "Client Management",
      "B2B Sales",
      "Digital Marketing",
      "SEO & Content Strategy",
      "Copywriting",
      "Business Analysis",
      "Operations Management",
      "Accounting & Bookkeeping",
      "Team Leadership",
      "Stakeholder Communication",
      "Technical Writing",
    ],
  },
];

const DOC_LABEL_SUGGESTIONS: Record<DocCategory, string[]> = {
  cv: [
    "Primary CV / Resume",
    "One-Page Summary Resume",
    "Technical / Specialist CV",
    "Executive / Leadership CV",
    "Creative & Portfolio Resume",
    "Remote / International CV",
  ],
  proposal_deck: [
    "Client Proposal Deck",
    "Freelance Services Proposal",
    "Agency Capabilities Deck",
    "Consulting Scope & Pricing",
    "Selected Case Studies Deck",
  ],
  brochure: [
    "Company Overview Brochure",
    "Product & Services Brochure",
    "Pricing & Packages Guide",
    "Partnership & Media Kit",
  ],
  other: [
    "Portfolio Highlights PDF",
    "Certifications & Credentials",
    "References & Testimonials",
    "Published Case Study",
  ],
};

function parseSkillsString(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const clean = part.trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out;
}

export default function ProfileVaultTab({
  profile,
  documents,
  onRefresh,
  notify,
  notifyInfo,
  onError,
  confirmAction,
}: ProfileVaultTabProps) {
  const [fullName, setFullName] = useState("");
  const [headline, setHeadline] = useState("");
  const [headlineDropdownOpen, setHeadlineDropdownOpen] = useState(false);

  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [location, setLocation] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [portfolioUrl, setPortfolioUrl] = useState("");
  const [githubUsername, setGithubUsername] = useState("");

  // Interactive Multi-Select Skill Tags
  const [skillsList, setSkillsList] = useState<string[]>([]);
  const [skillQuery, setSkillQuery] = useState("");
  const [skillDropdownOpen, setSkillDropdownOpen] = useState(false);

  // Bio & Standout Suggestions
  const [bio, setBio] = useState("");
  const [standoutAngles, setStandoutAngles] = useState<string[]>([]);
  const [defaultTone, setDefaultTone] = useState<PitchTone>("natural_direct");

  // AI Auto-Fill state
  const [aiSource, setAiSource] = useState<AutoFillSource>("all");
  const [autoFillingScope, setAutoFillingScope] = useState<"all" | "skills" | "bio" | null>(null);

  const [savingProfile, setSavingProfile] = useState(false);
  const [syncingGithub, setSyncingGithub] = useState(false);
  const [syncingPortfolio, setSyncingPortfolio] = useState(false);
  const [showSyncedPreview, setShowSyncedPreview] = useState(false);

  // Document Vault upload state
  const [docLabel, setDocLabel] = useState("");
  const [docLabelDropdownOpen, setDocLabelDropdownOpen] = useState(false);
  const [docCategory, setDocCategory] = useState<DocCategory>("cv");
  const [docIsDefault, setDocIsDefault] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.full_name || "");
    setHeadline(profile.headline || "");
    setEmail(profile.email || "");
    setPhone(profile.phone || "");
    setLocation(profile.location || "");
    setLinkedinUrl(profile.linkedin_url || "");
    setPortfolioUrl(profile.portfolio_url || "");
    setGithubUsername(profile.github_username || "");
    setSkillsList(parseSkillsString(profile.skills_summary || ""));
    setBio(profile.bio || "");
    setStandoutAngles(profile.standout_angles || []);
    setDefaultTone(profile.default_tone || "natural_direct");
  }, [profile]);

  const filteredHeadlines = useMemo(() => {
    const q = headline.trim().toLowerCase();
    if (!q) return HEADLINE_SUGGESTIONS;
    return HEADLINE_SUGGESTIONS.filter((h) => h.toLowerCase().includes(q));
  }, [headline]);

  const filteredSkillGroups = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return CURATED_SKILLS.map((grp) => ({
      group: grp.group,
      items: grp.items.filter((item) => !q || item.toLowerCase().includes(q)),
    })).filter((grp) => grp.items.length > 0);
  }, [skillQuery]);

  const categoryLabelSuggestions = useMemo(() => {
    const base = DOC_LABEL_SUGGESTIONS[docCategory] || [];
    const q = docLabel.trim().toLowerCase();
    if (!q) return base;
    return base.filter((item) => item.toLowerCase().includes(q));
  }, [docCategory, docLabel]);

  function addSkills(rawInput: string | string[]) {
    const incoming = Array.isArray(rawInput) ? rawInput : parseSkillsString(rawInput);
    if (incoming.length === 0) return;
    setSkillsList((prev) => {
      const existingLower = new Set(prev.map((s) => s.toLowerCase()));
      const next = [...prev];
      for (const item of incoming) {
        if (!existingLower.has(item.toLowerCase())) {
          existingLower.add(item.toLowerCase());
          next.push(item);
        }
      }
      return next;
    });
  }

  function removeSkill(skill: string) {
    setSkillsList((prev) => prev.filter((s) => s.toLowerCase() !== skill.toLowerCase()));
  }

  function handleSkillKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      if (skillQuery.trim()) {
        addSkills(skillQuery);
        setSkillQuery("");
      }
    }
  }

  async function handleAiAutoFill(scope: "all" | "skills" | "bio") {
    setAutoFillingScope(scope);
    try {
      const res = await apiFetch("/api/v1/profile/auto-fill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: aiSource }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "AI auto-fill failed");

      if (scope === "all") {
        if (data.full_name && (!fullName.trim() || data.full_name.length > fullName.trim().length)) {
          setFullName(data.full_name);
        }
        if (data.headline) setHeadline(data.headline);
        if (data.email && !email.trim()) setEmail(data.email);
        if (data.phone && !phone.trim()) setPhone(data.phone);
        if (data.location && !location.trim()) setLocation(data.location);
        if (data.linkedin_url && !linkedinUrl.trim()) setLinkedinUrl(data.linkedin_url);
        if (Array.isArray(data.skills) && data.skills.length > 0) addSkills(data.skills);
        if (data.bio) setBio(data.bio);
        if (Array.isArray(data.standout_angles)) setStandoutAngles(data.standout_angles);
        notify(
          `Extracted ${data.skills?.length || 0} skills, tailored bio, and ${data.standout_angles?.length || 0} standout angles. Review and click Save Profile!`,
          "AI Profile Auto-Filled"
        );
      } else if (scope === "skills") {
        if (Array.isArray(data.skills) && data.skills.length > 0) {
          addSkills(data.skills);
          notify(`Merged ${data.skills.length} verified skills from your sources.`, "Skills Extracted");
        } else {
          notifyInfo("No additional skills were found in the selected source.", "Skills Check");
        }
      } else if (scope === "bio") {
        if (data.bio) setBio(data.bio);
        if (Array.isArray(data.standout_angles)) setStandoutAngles(data.standout_angles);
        notify("Generated a standout bio and 3 positioning angles. Click any chip below to enrich it.", "AI Bio Ready");
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "AI auto-fill failed", "Auto-Fill Unavailable");
    } finally {
      setAutoFillingScope(null);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await apiFetch("/api/v1/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName,
          headline,
          email,
          phone,
          location,
          linkedin_url: linkedinUrl,
          portfolio_url: portfolioUrl,
          github_username: githubUsername,
          skills_summary: skillsList.join(", "),
          bio,
          default_tone: defaultTone,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to save profile");
      await onRefresh();
      notify("Your profile, skill tags, and bio are saved to PostgreSQL.", "Profile Saved");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save profile", "Save Failed");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSyncGithub() {
    if (!githubUsername.trim()) {
      onError("Enter your GitHub username first.", "GitHub Username Needed");
      return;
    }
    setSyncingGithub(true);
    try {
      const res = await apiFetch("/api/v1/profile/sync-github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ github_username: githubUsername.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "GitHub sync failed");
      await onRefresh();
      notify(`Pulled ${data.repo_count} public repositories from GitHub.`, "GitHub Synced");
    } catch (err) {
      onError(err instanceof Error ? err.message : "GitHub sync failed", "GitHub Sync Failed");
    } finally {
      setSyncingGithub(false);
    }
  }

  async function handleSyncPortfolio() {
    if (!portfolioUrl.trim()) {
      onError("Enter your Portfolio URL first.", "Portfolio URL Needed");
      return;
    }
    setSyncingPortfolio(true);
    try {
      const res = await apiFetch("/api/v1/profile/sync-portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portfolio_url: portfolioUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Portfolio sync failed");
      await onRefresh();
      notify(`Extracted ${data.chars_extracted?.toLocaleString() || 0} characters from your portfolio.`, "Portfolio Synced");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Portfolio sync failed", "Portfolio Sync Failed");
    } finally {
      setSyncingPortfolio(false);
    }
  }

  function handleClearSync(source: "github" | "portfolio", linkValue?: string) {
    const label = source === "github" ? "GitHub Repositories" : "Portfolio Website";
    const isSingle = Boolean(linkValue);
    confirmAction({
      title: isSingle ? `Remove Synced Link?` : `Clear All Synced ${label}?`,
      message: isSingle
        ? `Are you sure you want to remove "${linkValue}" from your synced ${label.toLowerCase()}?`
        : `Are you sure you want to delete all synced ${label.toLowerCase()} data from PitchFlow AI? You can re-sync anytime.`,
      confirmLabel: isSingle ? "Yes, Remove Link" : "Yes, Clear Sync",
      cancelLabel: "Keep Synced",
      variant: "danger",
      onConfirm: async () => {
        try {
          const qs = linkValue ? `?value=${encodeURIComponent(linkValue)}` : "";
          const res = await apiFetch(`/api/v1/profile/sync/${source}${qs}`, { method: "DELETE" });
          if (!res.ok) throw new Error(`Failed to clear ${label}`);
          if (!linkValue) {
            if (source === "github") setGithubUsername("");
            if (source === "portfolio") setPortfolioUrl("");
          }
          await onRefresh();
          notify(
            isSingle ? `Removed "${linkValue}" from synced links.` : `Cleared synced ${label.toLowerCase()} cleanly.`,
            "Sync Updated"
          );
        } catch (err) {
          onError(err instanceof Error ? err.message : "Could not clear sync", "Clear Failed");
        }
      },
    });
  }

  async function handleUploadDocument(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFile || !docLabel.trim()) {
      onError("Provide both a Document Label and a PDF file.", "Missing Document Info");
      return;
    }
    setUploadingDoc(true);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("label", docLabel.trim());
      formData.append("category", docCategory);
      formData.append("is_default", String(docIsDefault));

      const res = await apiFetch("/api/v1/documents", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Document upload failed");
      setDocLabel("");
      setSelectedFile(null);
      setDocIsDefault(false);
      await onRefresh();
      notify(`"${data.label}" indexed (${data.extracted_chars?.toLocaleString() || 0} chars) and stored for email attachments.`, "Document Uploaded");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Upload failed", "Upload Failed");
    } finally {
      setUploadingDoc(false);
    }
  }

  async function handleSetDefault(docId: number) {
    try {
      const res = await apiFetch(`/api/v1/documents/${docId}/default`, { method: "PATCH" });
      if (!res.ok) throw new Error("Failed to set default document");
      await onRefresh();
      notify("Default PDF attachment updated.", "Default Updated");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Update failed");
    }
  }

  function handleDeleteDoc(doc: VaultDocument) {
    confirmAction({
      title: "Remove Document from Vault?",
      message: `"${doc.label}" (${doc.filename}) will be permanently removed from PitchFlow AI and can no longer be attached to new pitches.`,
      confirmLabel: "Yes, Delete PDF",
      cancelLabel: "Keep File",
      variant: "danger",
      onConfirm: async () => {
        try {
          const res = await apiFetch(`/api/v1/documents/${doc.id}`, { method: "DELETE" });
          if (!res.ok) throw new Error("Failed to delete document");
          await onRefresh();
          notify(`Removed "${doc.label}" from your Document Vault.`, "Document Removed");
        } catch (err) {
          onError(err instanceof Error ? err.message : "Delete failed", "Delete Failed");
        }
      },
    });
  }

  const hasAnyAiSource =
    documents.length > 0 || Boolean(profile?.github_synced_context) || Boolean(profile?.portfolio_synced_context);

  return (
    <div className="space-y-5">
      {/* AI PROFILE INTELLIGENCE HERO BAR */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-indigo-950 via-indigo-900 to-violet-900 text-white p-5 shadow-md border border-indigo-500/30">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-indigo-100">
                AI Profile Assistant
              </span>
              <span className="text-[11px] font-semibold text-indigo-200">
                Vault Docs: <strong className="text-white">{documents.length}</strong> &middot; GitHub:{" "}
                <strong className="text-white">{profile?.github_synced_context ? "Synced" : "Not synced"}</strong>{" "}
                &middot; Portfolio:{" "}
                <strong className="text-white">{profile?.portfolio_synced_context ? "Synced" : "Not synced"}</strong>
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-black tracking-tight text-white">
              Let PitchFlow AI Build Your Profile Automatically
            </h2>
            <p className="text-xs text-indigo-100/95 max-w-2xl leading-relaxed">
              Upload your CV or sync your GitHub &amp; Portfolio below, then click Auto-Fill to extract your Headline,
              verified Tech Stack tags, a sharp Bio, and 3 standout positioning angles in seconds.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={aiSource}
              onChange={(e) => setAiSource(e.target.value as AutoFillSource)}
              className="bg-white/15 border border-white/25 text-white rounded-xl px-3 py-2.5 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-white/50 [&>option]:text-slate-900"
            >
              <option value="all">Source: All (CV + Portfolio + GitHub)</option>
              <option value="cv">Source: Uploaded CVs Only</option>
              <option value="portfolio">Source: Synced Portfolio Only</option>
              <option value="github">Source: Synced GitHub Only</option>
            </select>
            <button
              type="button"
              disabled={autoFillingScope !== null || !hasAnyAiSource}
              onClick={() => handleAiAutoFill("all")}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold bg-white text-indigo-950 hover:bg-indigo-50 shadow-sm disabled:opacity-50 transition cursor-pointer"
            >
              {autoFillingScope === "all" ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-indigo-900/30 border-t-indigo-900 rounded-full animate-spin" />
                  Extracting...
                </>
              ) : (
                <>
                  <svg className="w-4 h-4 text-indigo-600" fill="none" stroke="currentColor" strokeWidth={2.3} viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z"
                    />
                  </svg>
                  Auto-Fill Profile with AI
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-5 items-start">
        {/* LEFT: PROFILE & LIVE SYNC */}
        <div className="lg:col-span-7 space-y-5">
          {/* LIVE GITHUB & PORTFOLIO SYNC FIRST SO USERS CAN SYNC & AUTO-FILL RIGHT AWAY */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-xs p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-500/20 border border-emerald-200 dark:border-emerald-500/40 px-2.5 py-0.5 rounded-full">
                  Step 1: Connect Live Proof
                </span>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-1.5">
                  Sync GitHub Repositories &amp; Portfolio Site
                </h3>
              </div>
              {profile?.last_synced_at && (
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-200">
                  Last synced: {formatDateTime(profile.last_synced_at)}
                </span>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-900 dark:text-white">GitHub Username</label>
                  {profile?.github_synced_context && (
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        Synced ({profile.github_synced_context.length.toLocaleString()} chars)
                      </span>
                      <button
                        type="button"
                        onClick={() => handleClearSync("github")}
                        title="Clear synced GitHub data"
                        className="text-[10px] font-bold text-rose-600 dark:text-rose-300 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    value={githubUsername}
                    onChange={(e) => setGithubUsername(e.target.value)}
                    placeholder="e.g. your-github-username"
                    className="flex-1 min-w-0 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm"
                  />
                  <button
                    type="button"
                    disabled={syncingGithub || !githubUsername.trim()}
                    onClick={handleSyncGithub}
                    className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-700 text-white disabled:opacity-50 cursor-pointer"
                  >
                    {syncingGithub ? "Syncing..." : profile?.github_synced_context ? "Re-Sync" : "Sync"}
                  </button>
                </div>
                {(profile?.synced_github_links?.length ?? 0) > 0 && (
                  <div className="flex items-center gap-2 pt-0.5">
                    <select
                      value={
                        profile?.synced_github_links?.some(
                          (l) => l.value.toLowerCase() === githubUsername.trim().toLowerCase()
                        )
                          ? profile.synced_github_links.find(
                              (l) => l.value.toLowerCase() === githubUsername.trim().toLowerCase()
                            )?.value
                          : ""
                      }
                      onChange={(e) => {
                        if (e.target.value) setGithubUsername(e.target.value);
                      }}
                      className="flex-1 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-white rounded-lg px-2.5 py-1.5 text-[11px] font-medium"
                    >
                      <option value="">
                        Synced GitHub accounts ({profile?.synced_github_links?.length})
                      </option>
                      {profile?.synced_github_links?.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.value} ({item.chars.toLocaleString()} chars)
                        </option>
                      ))}
                    </select>
                    {githubUsername.trim() &&
                      profile?.synced_github_links?.some(
                        (l) => l.value.toLowerCase() === githubUsername.trim().toLowerCase()
                      ) && (
                        <button
                          type="button"
                          onClick={() => handleClearSync("github", githubUsername.trim())}
                          className="shrink-0 text-[11px] font-bold text-rose-600 dark:text-rose-300 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                  </div>
                )}
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-900 dark:text-white">Portfolio / Website URLs</label>
                  {profile?.portfolio_synced_context && (
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        Synced ({profile.portfolio_synced_context.length.toLocaleString()} chars)
                      </span>
                      <button
                        type="button"
                        onClick={() => handleClearSync("portfolio")}
                        title="Clear all synced portfolio links"
                        className="text-[10px] font-bold text-rose-600 dark:text-rose-300 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    value={portfolioUrl}
                    onChange={(e) => setPortfolioUrl(e.target.value)}
                    placeholder="https://yourportfolio.com"
                    className="flex-1 min-w-0 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm"
                  />
                  <button
                    type="button"
                    disabled={syncingPortfolio || !portfolioUrl.trim()}
                    onClick={handleSyncPortfolio}
                    className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-700 text-white disabled:opacity-50 cursor-pointer"
                  >
                    {syncingPortfolio ? "Syncing..." : profile?.portfolio_synced_context ? "Re-Sync" : "Sync"}
                  </button>
                </div>
                {(profile?.synced_portfolio_links?.length ?? 0) > 0 && (
                  <div className="flex items-center gap-2 pt-0.5">
                    <select
                      value={
                        profile?.synced_portfolio_links?.some(
                          (l) =>
                            l.value.replace(/\/+$/, "").toLowerCase() ===
                            portfolioUrl.trim().replace(/\/+$/, "").toLowerCase()
                        )
                          ? profile.synced_portfolio_links.find(
                              (l) =>
                                l.value.replace(/\/+$/, "").toLowerCase() ===
                                portfolioUrl.trim().replace(/\/+$/, "").toLowerCase()
                            )?.value
                          : ""
                      }
                      onChange={(e) => {
                        if (e.target.value) setPortfolioUrl(e.target.value);
                      }}
                      className="flex-1 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-white rounded-lg px-2.5 py-1.5 text-[11px] font-medium"
                    >
                      <option value="">
                        Synced websites ({profile?.synced_portfolio_links?.length})
                      </option>
                      {profile?.synced_portfolio_links?.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.value} ({item.chars.toLocaleString()} chars)
                        </option>
                      ))}
                    </select>
                    {portfolioUrl.trim() &&
                      profile?.synced_portfolio_links?.some(
                        (l) =>
                          l.value.replace(/\/+$/, "").toLowerCase() ===
                          portfolioUrl.trim().replace(/\/+$/, "").toLowerCase()
                      ) && (
                        <button
                          type="button"
                          onClick={() => handleClearSync("portfolio", portfolioUrl.trim())}
                          className="shrink-0 text-[11px] font-bold text-rose-600 dark:text-rose-300 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                  </div>
                )}
              </div>
            </div>

            {(profile?.github_synced_context || profile?.portfolio_synced_context) && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowSyncedPreview((v) => !v)}
                  className="text-xs font-bold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
                >
                  {showSyncedPreview ? "Hide Synced AI Context" : "Inspect Synced AI Context"}
                </button>
                {showSyncedPreview && (
                  <pre className="mt-2 max-h-56 overflow-y-auto bg-slate-950 text-slate-100 rounded-xl p-3.5 text-[11px] font-mono whitespace-pre-wrap leading-relaxed">
                    {[profile.github_synced_context, profile.portfolio_synced_context].filter(Boolean).join("\n\n---\n\n")}
                  </pre>
                )}
              </div>
            )}
          </div>

          {/* PERSONAL & ENGINEERING PROFILE FORM */}
          <form
            onSubmit={handleSaveProfile}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-xs p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-200 bg-indigo-50 dark:bg-indigo-500/20 border border-indigo-200 dark:border-indigo-500/40 px-2.5 py-0.5 rounded-full">
                  Step 2: Identity, Skills &amp; Bio
                </span>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white mt-1.5">
                  Personal &amp; Professional Profile
                </h2>
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="px-4 py-2 rounded-xl text-xs font-extrabold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {savingProfile ? "Saving..." : "Save Profile"}
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1">Full Name</label>
                <input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Jordan Taylor"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* HEADLINE / ROLE COMBOBOX (SEARCHABLE DROPDOWN + MANUAL INPUT) */}
              <div className="relative">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1">
                  Headline / Role <span className="font-normal text-slate-400 dark:text-slate-300">(pick or type)</span>
                </label>
                <div className="relative">
                  <input
                    value={headline}
                    onFocus={() => setHeadlineDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setHeadlineDropdownOpen(false), 160)}
                    onChange={(e) => {
                      setHeadline(e.target.value);
                      setHeadlineDropdownOpen(true);
                    }}
                    placeholder="Pick a role or type your own..."
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl pl-3 pr-14 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    {headline && (
                      <button
                        type="button"
                        aria-label="Clear headline"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setHeadline("");
                          setHeadlineDropdownOpen(true);
                        }}
                        className="w-5 h-5 rounded-full flex items-center justify-center text-slate-400 hover:text-rose-600 dark:text-slate-300 dark:hover:text-rose-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 text-sm font-bold leading-none cursor-pointer"
                      >
                        &times;
                      </button>
                    )}
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setHeadlineDropdownOpen((v) => !v);
                      }}
                      className="text-slate-400 dark:text-slate-300 cursor-pointer"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                      </svg>
                    </button>
                  </div>
                </div>

                {headlineDropdownOpen && (
                  <div className="absolute z-30 mt-1.5 w-full max-h-56 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-1.5 space-y-0.5">
                    {filteredHeadlines.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setHeadline(opt);
                          setHeadlineDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          headline.toLowerCase() === opt.toLowerCase()
                            ? "bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200"
                            : "text-slate-700 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                    {headline.trim() &&
                      !HEADLINE_SUGGESTIONS.some((h) => h.toLowerCase() === headline.trim().toLowerCase()) && (
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setHeadlineDropdownOpen(false);
                          }}
                          className="w-full text-left px-3 py-2 rounded-lg text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-500/15 cursor-pointer"
                        >
                          Use custom headline: &ldquo;{headline.trim()}&rdquo;
                        </button>
                      )}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1">Contact Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@gmail.com"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1">Phone / WhatsApp</label>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. +1 555 019 2834"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1">Location</label>
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. City, Country (Open to Remote)"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1">Default Tone</label>
                <select
                  value={defaultTone}
                  onChange={(e) => setDefaultTone(e.target.value as PitchTone)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="natural_direct">Natural &amp; Direct</option>
                  <option value="startup_casual">Startup Casual</option>
                  <option value="formal_corporate">Formal Corporate</option>
                  <option value="short_punchy">Short &amp; Punchy</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1">LinkedIn URL</label>
                <input
                  value={linkedinUrl}
                  onChange={(e) => setLinkedinUrl(e.target.value)}
                  placeholder="https://linkedin.com/in/yourhandle"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* CORE TECH STACK & SKILLS: MULTI-SELECT TAGS + DROPDOWN + MANUAL + AI FETCH */}
              <div className="sm:col-span-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-100">
                    Core Skills &amp; Expertise ({skillsList.length})
                  </label>
                  <div className="flex items-center gap-2">
                    {skillsList.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSkillsList([])}
                        className="text-[11px] font-semibold text-slate-500 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-300 cursor-pointer"
                      >
                        Clear all
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={autoFillingScope !== null || !hasAnyAiSource}
                      onClick={() => handleAiAutoFill("skills")}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/40 hover:bg-indigo-100 dark:hover:bg-indigo-500/30 disabled:opacity-50 transition cursor-pointer"
                    >
                      {autoFillingScope === "skills" ? "Extracting..." : "Fetch from CV / Portfolio"}
                    </button>
                  </div>
                </div>

                {/* Selected Skill Pills */}
                <div className="min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-2.5 flex flex-wrap gap-1.5">
                  {skillsList.length === 0 ? (
                    <span className="text-xs text-slate-400 dark:text-slate-300 px-1 py-0.5">
                      Pick skills from the dropdown below, type your own, or click &ldquo;Fetch from CV / Portfolio&rdquo;.
                    </span>
                  ) : (
                    skillsList.map((skill) => (
                      <span
                        key={skill}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-100 dark:bg-indigo-500/25 text-indigo-800 dark:text-indigo-100 border border-indigo-200 dark:border-indigo-500/40"
                      >
                        <span>{skill}</span>
                        <button
                          type="button"
                          onClick={() => removeSkill(skill)}
                          aria-label={`Remove ${skill}`}
                          className="text-indigo-500 dark:text-indigo-200 hover:text-rose-600 dark:hover:text-rose-300 font-black leading-none cursor-pointer"
                        >
                          &times;
                        </button>
                      </span>
                    ))
                  )}
                </div>

                {/* Searchable Multi-Select Skill Dropdown + Manual Add */}
                <div className="relative">
                  <div className="flex gap-2">
                    <input
                      value={skillQuery}
                      onFocus={() => setSkillDropdownOpen(true)}
                      onBlur={() => setTimeout(() => setSkillDropdownOpen(false), 180)}
                      onChange={(e) => {
                        setSkillQuery(e.target.value);
                        setSkillDropdownOpen(true);
                      }}
                      onKeyDown={handleSkillKeyDown}
                      placeholder="Search skills dropdown or type custom skill(s) and press Enter..."
                      className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      type="button"
                      disabled={!skillQuery.trim()}
                      onClick={() => {
                        if (skillQuery.trim()) {
                          addSkills(skillQuery);
                          setSkillQuery("");
                        }
                      }}
                      className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-700 text-white disabled:opacity-40 cursor-pointer"
                    >
                      + Add Skill
                    </button>
                  </div>

                  {skillDropdownOpen && (
                    <div className="absolute z-30 mt-1.5 w-full max-h-64 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-2.5 space-y-2.5">
                      {skillQuery.trim() && (
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            addSkills(skillQuery);
                            setSkillQuery("");
                          }}
                          className="w-full text-left px-3 py-2 rounded-lg text-xs font-bold bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 hover:bg-indigo-100 cursor-pointer"
                        >
                          + Add custom skill: &ldquo;{skillQuery.trim()}&rdquo;
                        </button>
                      )}

                      {filteredSkillGroups.map((grp) => (
                        <div key={grp.group} className="space-y-1.5">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-300 px-1">
                            {grp.group}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {grp.items.map((item) => {
                              const selected = skillsList.some((s) => s.toLowerCase() === item.toLowerCase());
                              return (
                                <button
                                  key={item}
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    if (selected) {
                                      removeSkill(item);
                                    } else {
                                      addSkills([item]);
                                    }
                                  }}
                                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                                    selected
                                      ? "bg-indigo-600 text-white border-indigo-600"
                                      : "bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-white border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                                  }`}
                                >
                                  {selected ? `✓ ${item}` : `+ ${item}`}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* SHORT BIO & KEY ACHIEVEMENTS: AI GENERATOR + STANDOUT ANGLES + MANUAL */}
              <div className="sm:col-span-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-100">
                    Short Bio &amp; Key Achievements
                  </label>
                  <button
                    type="button"
                    disabled={autoFillingScope !== null || !hasAnyAiSource}
                    onClick={() => handleAiAutoFill("bio")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-violet-50 dark:bg-violet-500/20 text-violet-700 dark:text-violet-200 border border-violet-200 dark:border-violet-500/40 hover:bg-violet-100 dark:hover:bg-violet-500/30 disabled:opacity-50 transition cursor-pointer"
                  >
                    {autoFillingScope === "bio" ? "Generating Bio..." : "AI Write from Docs & Portfolio"}
                  </button>
                </div>

                <textarea
                  rows={4}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Write manually or click 'AI Write from Docs & Portfolio' above to generate a sharp summary of your experience, shipped projects, and what makes you stand out..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl px-3.5 py-2.5 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />

                {standoutAngles.length > 0 && (
                  <div className="rounded-xl bg-violet-50/70 dark:bg-violet-950/35 border border-violet-200 dark:border-violet-500/35 p-3 space-y-2">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-violet-800 dark:text-violet-200">
                      AI Standout Suggestions (Click any angle to append to your bio)
                    </div>
                    <div className="space-y-1.5">
                      {standoutAngles.map((angle, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setBio((prev) => (prev.trim() ? `${prev.trim()} ${angle}` : angle));
                            notifyInfo("Appended standout angle to your bio.", "Bio Updated");
                          }}
                          className="w-full text-left px-3 py-2 rounded-lg text-xs text-slate-800 dark:text-white bg-white dark:bg-slate-900/90 border border-violet-200/80 dark:border-violet-500/30 hover:border-violet-500 transition flex items-start gap-2 cursor-pointer"
                        >
                          <span className="text-violet-600 dark:text-violet-300 font-black shrink-0">+</span>
                          <span className="leading-snug">{angle}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </form>
        </div>

        {/* RIGHT: MULTI-PDF DOCUMENT VAULT */}
        <div className="lg:col-span-5 space-y-5">
          <form
            onSubmit={handleUploadDocument}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-xs p-5 space-y-3.5"
          >
            <div>
              <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-violet-700 dark:text-violet-200 bg-violet-50 dark:bg-violet-500/20 border border-violet-200 dark:border-violet-500/40 px-2.5 py-0.5 rounded-full">
                Document Vault
              </span>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white mt-1.5">
                Upload CVs, Decks &amp; Brochures
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-200 mt-0.5">
                PitchFlow reads your PDF text for AI matching and attaches the exact PDF to Gmail drafts/emails.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1">Category</label>
                <select
                  value={docCategory}
                  onChange={(e) => setDocCategory(e.target.value as DocCategory)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-xl px-3 py-2 text-xs sm:text-sm"
                >
                  <option value="cv">CV / Resume</option>
                  <option value="proposal_deck">Proposal Deck</option>
                  <option value="brochure">Product Brochure</option>
                  <option value="other">Other PDF</option>
                </select>
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={docIsDefault}
                    onChange={(e) => setDocIsDefault(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  Set as default
                </label>
              </div>
            </div>

            {/* DOCUMENT LABEL COMBOBOX WITH SMART SUGGESTIONS + QUICK CHIPS */}
            <div className="relative space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-100">
                Document Label * <span className="font-normal text-slate-400 dark:text-slate-300">(pick or type)</span>
              </label>
              <div className="relative">
                <input
                  value={docLabel}
                  onFocus={() => setDocLabelDropdownOpen(true)}
                  onBlur={() => setTimeout(() => setDocLabelDropdownOpen(false), 160)}
                  onChange={(e) => {
                    setDocLabel(e.target.value);
                    setDocLabelDropdownOpen(true);
                  }}
                  placeholder="Pick a suggestion or type a custom label..."
                  required
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-300 rounded-xl pl-3 pr-14 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {docLabel && (
                    <button
                      type="button"
                      aria-label="Clear document label"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setDocLabel("");
                        setDocLabelDropdownOpen(true);
                      }}
                      className="w-5 h-5 rounded-full flex items-center justify-center text-slate-400 hover:text-rose-600 dark:text-slate-300 dark:hover:text-rose-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 text-sm font-bold leading-none cursor-pointer"
                    >
                      &times;
                    </button>
                  )}
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setDocLabelDropdownOpen((v) => !v);
                    }}
                    className="text-slate-400 dark:text-slate-300 cursor-pointer"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                    </svg>
                  </button>
                </div>
              </div>

              {docLabelDropdownOpen && categoryLabelSuggestions.length > 0 && (
                <div className="absolute z-30 mt-1 w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-1.5 space-y-0.5">
                  {categoryLabelSuggestions.map((labelOpt) => (
                    <button
                      key={labelOpt}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setDocLabel(labelOpt);
                        setDocLabelDropdownOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-slate-700 dark:text-white hover:bg-indigo-50 dark:hover:bg-indigo-500/20 cursor-pointer"
                    >
                      {labelOpt}
                    </button>
                  ))}
                </div>
              )}

              {/* 1-Click Quick Label Chips */}
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {(DOC_LABEL_SUGGESTIONS[docCategory] || []).slice(0, 3).map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setDocLabel(chip)}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition cursor-pointer ${
                      docLabel === chip
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-100 mb-1">
                PDF File (Max 10 MB) *
              </label>
              <input
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setSelectedFile(f);
                  if (f && !docLabel.trim()) {
                    setDocLabel(f.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " "));
                  }
                }}
                className="w-full text-xs text-slate-700 dark:text-white file:mr-3 file:py-2 file:px-3.5 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-indigo-50 dark:file:bg-indigo-500/20 file:text-indigo-700 dark:file:text-indigo-200 hover:file:bg-indigo-100 cursor-pointer"
                required
              />
            </div>

            <button
              type="submit"
              disabled={uploadingDoc || !selectedFile}
              className="w-full py-2.5 px-4 rounded-xl text-xs sm:text-sm font-extrabold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 transition cursor-pointer"
            >
              {uploadingDoc ? "Extracting & Storing PDF..." : "Upload to Vault"}
            </button>
          </form>

          {/* STORED DOCUMENTS LIST */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-xs p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Stored Documents ({documents.length})
              </h3>
            </div>

            {documents.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-200 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                No PDFs uploaded yet. Upload your CVs or pitch decks above.
              </div>
            ) : (
              <div className="space-y-2.5">
                {documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                            {doc.label}
                          </span>
                          {doc.is_default && (
                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-200">
                              Default
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-200 truncate mt-0.5">
                          {doc.filename} &middot; {formatFileSize(doc.file_size)}
                        </div>
                      </div>
                      <span className="shrink-0 text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-white">
                        {formatDocCategory(doc.category)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/80 dark:border-slate-700/80 text-[11px]">
                      <span className="text-slate-500 dark:text-slate-200">
                        {doc.extracted_chars.toLocaleString()} indexed chars
                      </span>
                      <div className="flex items-center gap-2">
                        {!doc.is_default && (
                          <button
                            type="button"
                            onClick={() => handleSetDefault(doc.id)}
                            className="font-semibold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
                          >
                            Make Default
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            openAuthenticatedDocument(doc.id).catch((err) =>
                              onError(err instanceof Error ? err.message : "Could not open PDF")
                            )
                          }
                          className="font-semibold text-sky-600 dark:text-sky-300 hover:underline cursor-pointer"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDoc(doc)}
                          className="font-semibold text-rose-600 dark:text-rose-300 hover:underline cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
