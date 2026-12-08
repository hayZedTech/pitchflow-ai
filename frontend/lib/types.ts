export const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

const OWNER_TOKEN_KEY = "pitchflow_owner_token";

export function getOwnerToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(OWNER_TOKEN_KEY) || window.sessionStorage.getItem(OWNER_TOKEN_KEY);
}

export function setOwnerToken(token: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(OWNER_TOKEN_KEY, token);
  window.sessionStorage.removeItem(OWNER_TOKEN_KEY);
}

export function clearOwnerToken(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(OWNER_TOKEN_KEY);
  window.sessionStorage.removeItem(OWNER_TOKEN_KEY);
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = getOwnerToken();
  const headers = new Headers(init.headers || {});
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401 && token && !path.includes("/api/v1/auth/login")) {
    clearOwnerToken();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("pitchflow:session-expired"));
    }
  }
  return res;
}

export async function openAuthenticatedDocument(docId: number): Promise<void> {
  const res = await apiFetch(`/api/v1/documents/${docId}/download`);
  if (!res.ok) {
    throw new Error("Could not open PDF document.");
  }
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  window.open(blobUrl, "_blank", "noopener,noreferrer");
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}

export type AppMode = "private" | "demo" | "open_local";

export interface AuthStatus {
  app_mode: AppMode;
  auth_enabled: boolean;
  authenticated: boolean;
  demo_available: boolean;
}

export type TabId = "studio" | "tracker" | "profile" | "email";
export type PitchType = "job_application" | "freelance_proposal" | "cold_outreach";
export type PitchTone = "natural_direct" | "startup_casual" | "formal_corporate" | "short_punchy";
export type PitchStatus = "drafted" | "gmail_draft" | "sent" | "replied" | "won" | "rejected";
export type DocCategory = "cv" | "proposal_deck" | "brochure" | "other";

export interface SyncedLinkItem {
  value: string;
  chars: number;
  synced_at: string | null;
}

export interface Profile {
  id: number | null;
  full_name: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  bio: string;
  portfolio_url: string;
  github_username: string;
  linkedin_url: string;
  skills_summary: string;
  github_synced_context: string;
  portfolio_synced_context: string;
  standout_angles?: string[];
  synced_github_links?: SyncedLinkItem[];
  synced_portfolio_links?: SyncedLinkItem[];
  default_tone: PitchTone;
  last_synced_at: string | null;
  updated_at: string | null;
}

export interface VaultDocument {
  id: number;
  label: string;
  category: DocCategory;
  filename: string;
  content_type: string;
  file_size: number;
  is_default: boolean;
  created_at: string | null;
  extracted_chars: number;
}

export interface PortalAnswer {
  question: string;
  answer: string;
}

export interface PitchRecord {
  id: number;
  pitch_type: PitchType;
  tone: PitchTone;
  company_name: string;
  opportunity_title: string;
  recipient_email: string | null;
  source_url: string | null;
  raw_brief: string;
  match_score: number;
  matching_highlights: string[];
  skill_gaps: string[];
  recommended_doc_id: number | null;
  recommended_doc_reason: string;
  document_label?: string | null;
  document_filename?: string | null;
  subject: string;
  email_body: string;
  portal_answers: PortalAnswer[];
  status: PitchStatus;
  delivery_mode: string;
  follow_up_count: number;
  last_follow_up_at: string | null;
  sent_at: string | null;
  notes: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface DuplicateMatch {
  id: number;
  pitch_type: PitchType;
  company_name: string;
  opportunity_title: string;
  recipient_email: string | null;
  status: PitchStatus;
  delivery_mode: string;
  created_at: string | null;
  sent_at: string | null;
}

export interface AnalyticsSummary {
  total_pitches: number;
  drafted_count: number;
  gmail_draft_count: number;
  sent_count: number;
  replied_count: number;
  won_count: number;
  rejected_count: number;
  avg_match_score: number;
  follow_ups_due: number;
  total_documents: number;
  response_rate: number;
}

export interface EmailProviderStatus {
  provider: string;
  configured: boolean;
  locked?: boolean;
  email_address: string;
  masked_email: string;
  sender_name: string;
  smtp_host: string;
  smtp_port: number;
  imap_host: string;
  imap_port: number;
}

export function formatPitchType(type: PitchType): string {
  switch (type) {
    case "job_application":
      return "Job Application";
    case "freelance_proposal":
      return "Freelance Proposal";
    case "cold_outreach":
      return "Cold Outreach";
  }
}

export function formatPitchStatus(status: PitchStatus): string {
  switch (status) {
    case "drafted":
      return "Drafted";
    case "gmail_draft":
      return "Gmail Draft";
    case "sent":
      return "Sent";
    case "replied":
      return "Replied / Interview";
    case "won":
      return "Offer / Won";
    case "rejected":
      return "Rejected";
  }
}

export function formatDocCategory(cat: DocCategory): string {
  switch (cat) {
    case "cv":
      return "CV / Resume";
    case "proposal_deck":
      return "Proposal Deck";
    case "brochure":
      return "Product Brochure";
    default:
      return "Other PDF";
  }
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "N/A";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "N/A";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function getStatusPillClass(status: PitchStatus): string {
  switch (status) {
    case "won":
      return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-500/40";
    case "replied":
      return "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/20 dark:text-violet-200 dark:border-violet-500/40";
    case "sent":
      return "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/20 dark:text-sky-200 dark:border-sky-500/40";
    case "gmail_draft":
      return "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-200 dark:border-indigo-500/40";
    case "rejected":
      return "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/20 dark:text-rose-200 dark:border-rose-500/40";
    default:
      return "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/40";
  }
}

export function getMatchScoreColor(score: number): string {
  if (score >= 80) {
    return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-500/40";
  }
  if (score >= 60) {
    return "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-200 dark:border-indigo-500/40";
  }
  return "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/40";
}
