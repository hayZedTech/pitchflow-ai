# PitchFlow AI

An AI-powered application, freelance proposal, and client outreach studio built with **FastAPI**, **Next.js 16**, **Tailwind CSS v4**, **PostgreSQL**, and **Google Gemini**.

PitchFlow AI learns your real CVs, GitHub repositories, and portfolio website, scores your fit against any job posting or client brief, warns you about duplicate outreach, recommends the best-fit PDF attachment from your Document Vault, drafts a human-sounding email plus web portal Q&A answers, and saves directly to **Gmail Drafts (IMAP)** or sends via **SMTP** with your PDF attached.

## Features

- **3 Outreach Modes:** Job Applications, Freelance Proposals, and Cold Outreach.
- **Smart URL Auto-Fetch + Raw Paste:** Extracts main job/brief content while stripping navigation menus, filter dropdowns, and trailing comment spam, with automatic JavaScript SPA rendering fallback and hidden `mailto:` / apply link preservation.
- **Live GitHub & Portfolio Sync:** Pulls public repositories and portfolio content directly into PostgreSQL for verified project citations.
- **AI Profile Assistant:** Auto-fills your Headline, multi-select Core Skills tags, first-person Bio, and 3 clickable Standout Angles from your uploaded CVs, synced portfolio, and GitHub.
- **Multi-PDF Document Vault:** Upload multiple CVs, proposal decks, or product brochures. Stores extracted text for AI matching and raw PDF bytes in PostgreSQL for real email attachments.
- **Smart Duplicate Guard:** Automatically checks prior outreach by company name and recipient email before you send.
- **Match Score & Gap Insights:** Scores alignment (0 to 100%), highlights top matching strengths, and flags skill gaps upfront.
- **Human-in-the-Loop Email Delivery (`email_provider.py`):**
  - **Save to Gmail Drafts (IMAP):** Drops a full MIME email with your selected PDF attached straight into `[Gmail]/Drafts`.
  - **Approve & Send Now (SMTP):** Sends directly from your connected account after a final confirmation dialog.
  - **Portal Mode:** Generates copy-ready answers for non-email application forms (LinkedIn, Greenhouse, Lever, Ashby) and logs submissions cleanly.
- **1-Click Follow-Up Drafter & Tracker:** Pipeline tracking (`Drafted`, `Gmail Draft`, `Sent`, `Replied`, `Won`, `Rejected`), KPI analytics, mobile cards + desktop table + pagination, CSV export, and Light/Dark mode.
- **Resilient AI Failover:** Automatic retry and multi-model failover across Gemini Flash models during temporary `503` demand spikes.
- **Dual Security Modes (`APP_MODE=demo` & `APP_MODE=private`):**
  - `APP_MODE=private` + `OWNER_PASSCODE`: Full passcode lock screen on first visit; every API route requires an HMAC-SHA256 signed Owner Bearer token.
  - `APP_MODE=demo` + `OWNER_PASSCODE`: Public visitors explore a safe **Demo Sandbox** (URL fetch + ephemeral AI pitch generation) with zero access to your Gmail, CVs, profile, or database, while you can unlock full Owner Mode anytime with your passcode and switch back to Demo in one click.

## Tech Stack

- **Backend:** Python 3.12+, FastAPI, Pydantic v2, `google-genai`, `psycopg2`, `pypdf`, `httpx`, Pytest
- **Frontend:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4
- **Database:** PostgreSQL / Supabase (`pitchflow_profile`, `pitchflow_documents`, `pitchflow_pitches`)
- **Email Delivery:** Pluggable `BaseEmailProvider` strategy (`SmtpImapEmailProvider` for Gmail, Outlook, Zoho, or custom SMTP/IMAP)

## Local Setup

### 1. Backend (FastAPI)

```bash
python -m venv venv
# Windows PowerShell:
.\venv\Scripts\Activate.ps1
# macOS / Linux:
# source venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
```

Fill in `.env`:
- `DATABASE_URL`: PostgreSQL / Supabase connection string
- `GEMINI_API_KEY`: Google AI Studio API key
- `EMAIL_ADDRESS` & `EMAIL_APP_PASSWORD`: Optional Gmail App Password (16-character code from Google Account Security) to enable Gmail Drafts & Direct Send

Run the API:

```bash
uvicorn api:app --reload
```

Interactive Swagger docs will be available at `http://127.0.0.1:8000/docs`.

### 2. Frontend (Next.js)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`. (Set `NEXT_PUBLIC_API_URL` in `frontend/.env.local` if your API runs on a different host or port.)

## Running Tests

```bash
pytest -v
```

Frontend type-check:

```bash
cd frontend
npx tsc --noEmit
```

## License

MIT
