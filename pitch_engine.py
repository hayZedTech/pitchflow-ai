import os
import re
import json
import time
from typing import Optional, Type
from pydantic import BaseModel, Field
from dotenv import load_dotenv
from google import genai
from google.genai import types

load_dotenv()

GEN_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
FALLBACK_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.5-flash",
]

PITCH_TYPE_GUIDANCE = {
    "job_application": (
        "This is a JOB APPLICATION email. Highlight directly relevant engineering/work experience, "
        "concrete shipped products with live links where available, and keep it concise (140 to 210 words). "
        "Mention the attached CV naturally near the end."
    ),
    "freelance_proposal": (
        "This is a FREELANCE / CONTRACT PROPOSAL. Focus immediately on the client's problem, propose a clear "
        "approach, cite 1 to 2 closely relevant builds from the sender's real portfolio/GitHub, and end with a "
        "low-friction next step (e.g. a quick 15-minute call)."
    ),
    "cold_outreach": (
        "This is a COLD OUTREACH / PRODUCT PITCH email. Keep it crisp (100 to 160 words), personalized to the "
        "target company, clear on the business value, and end with one simple question rather than a pushy sales pitch."
    ),
}

TONE_GUIDANCE = {
    "natural_direct": (
        "Write like a smart, grounded, friendly human professional. Clear, direct, warm, and natural. "
        "Zero fluff or stiff corporate templates."
    ),
    "startup_casual": (
        "Write in a sharp, builder-to-builder startup voice. Direct, energetic, focused on shipped work and speed, "
        "never overly formal."
    ),
    "formal_corporate": (
        "Write in polished, respectful, executive-ready business English suitable for banks, enterprises, or HR teams, "
        "while still sounding human and authentic."
    ),
    "short_punchy": (
        "Keep it ultra-concise (under 120 words). Every sentence must earn its place. High signal, zero filler."
    ),
}


class PortalAnswerItem(BaseModel):
    question: str = Field(description="Common web application form question relevant to this opportunity")
    answer: str = Field(description="Tailored, human-sounding answer ready to copy into a web form")


class GeneratedPitchOutput(BaseModel):
    company_name: str = Field(description="Extracted company or client name; use 'Target Company' if not stated")
    opportunity_title: str = Field(description="Role title or project/pitch title")
    recipient_email: Optional[str] = Field(
        default=None, description="Recruiter or contact email extracted from the brief, or null if none is present"
    )
    match_score: int = Field(ge=0, le=100, description="Honest 0-100 fit score based on sender profile vs brief")
    matching_highlights: list[str] = Field(
        description="Up to 3 concise highlights showing why the sender's real projects/skills match this brief"
    )
    skill_gaps: list[str] = Field(
        description="0 to 3 honest gaps, missing requirements, or things to address in an interview"
    )
    recommended_doc_id: Optional[int] = Field(
        default=None, description="ID of the single best-matching uploaded document to attach, or null if none uploaded"
    )
    recommended_doc_reason: str = Field(
        default="", description="One short sentence explaining why this document fits best"
    )
    subject: str = Field(description="Clean, natural email subject line")
    email_body: str = Field(description="Complete, ready-to-send email body including greeting and sign-off")
    portal_answers: list[PortalAnswerItem] = Field(
        description="2 to 3 tailored answers for common web portal questions (e.g. Why this role?, Relevant project summary)"
    )


class GeneratedFollowUpOutput(BaseModel):
    subject: str = Field(description="Short polite follow-up subject line, e.g. 'Re: <original subject>'")
    email_body: str = Field(description="Short, warm, non-pushy follow-up email body (70 to 120 words)")


class ExtractedProfileOutput(BaseModel):
    full_name: str = Field(default="", description="Full name if explicitly present in sources, else empty string")
    headline: str = Field(default="", description="Concise, strong professional headline or role title based on sources")
    email: str = Field(default="", description="Contact email if explicitly present in sources, else empty string")
    phone: str = Field(default="", description="Phone number if explicitly present in sources, else empty string")
    location: str = Field(default="", description="City/country and remote readiness if present, else empty string")
    linkedin_url: str = Field(default="", description="LinkedIn profile URL if explicitly present in sources, else empty string")
    skills: list[str] = Field(
        default_factory=list,
        description="Clean deduplicated list of 8 to 20 concrete technical and domain skills verified from the sources",
    )
    bio: str = Field(
        default="",
        description="Natural, compelling 3 to 4 sentence FIRST-PERSON ('I', 'my') professional bio highlighting real shipped products, years of experience, and impact",
    )
    standout_angles: list[str] = Field(
        default_factory=list,
        description="3 crisp, specific 1-sentence FIRST-PERSON ('I', 'my') highlights explaining what makes the user stand out based on real proof",
    )


def strip_ai_dashes(text: str) -> str:
    """Guarantee zero em-dashes or en-dashes slip into generated copy."""
    if not text:
        return ""
    return text.replace("\u2014", ", ").replace("\u2013", "-")


def _sanitize_pitch_dict(data: dict) -> dict:
    for key in ("company_name", "opportunity_title", "recommended_doc_reason", "subject", "email_body"):
        if isinstance(data.get(key), str):
            data[key] = strip_ai_dashes(data[key]).strip()
    data["matching_highlights"] = [strip_ai_dashes(x).strip() for x in data.get("matching_highlights", []) if x]
    data["skill_gaps"] = [strip_ai_dashes(x).strip() for x in data.get("skill_gaps", []) if x]
    sanitized_answers = []
    for item in data.get("portal_answers", []):
        if isinstance(item, dict):
            sanitized_answers.append(
                {
                    "question": strip_ai_dashes(str(item.get("question", ""))).strip(),
                    "answer": strip_ai_dashes(str(item.get("answer", ""))).strip(),
                }
            )
    data["portal_answers"] = sanitized_answers
    return data


def _build_sender_context(profile: dict, documents: list[dict]) -> str:
    parts = ["=== SENDER PROFILE ==="]
    if profile.get("full_name"):
        parts.append(f"Full Name: {profile['full_name']}")
    if profile.get("headline"):
        parts.append(f"Headline: {profile['headline']}")
    if profile.get("email"):
        parts.append(f"Email: {profile['email']}")
    if profile.get("phone"):
        parts.append(f"Phone: {profile['phone']}")
    if profile.get("location"):
        parts.append(f"Location: {profile['location']}")
    if profile.get("portfolio_url"):
        parts.append(f"Portfolio URL: {profile['portfolio_url']}")
    if profile.get("github_username"):
        parts.append(f"GitHub: https://github.com/{profile['github_username']}")
    if profile.get("linkedin_url"):
        parts.append(f"LinkedIn: {profile['linkedin_url']}")
    if profile.get("skills_summary"):
        parts.append(f"Core Skills:\n{profile['skills_summary']}")
    if profile.get("bio"):
        parts.append(f"Bio / Background:\n{profile['bio']}")
    if profile.get("github_synced_context"):
        parts.append(f"\n=== SYNCED GITHUB REPOSITORIES ===\n{profile['github_synced_context'][:6000]}")
    if profile.get("portfolio_synced_context"):
        parts.append(f"\n=== SYNCED PORTFOLIO CONTENT ===\n{profile['portfolio_synced_context'][:5000]}")

    parts.append("\n=== UPLOADED DOCUMENTS VAULT ===")
    if not documents:
        parts.append("No documents uploaded yet. Set recommended_doc_id to null.")
    else:
        for doc in documents:
            snippet = (doc.get("extracted_text") or "")[:3500]
            parts.append(
                f"\n[Document ID: {doc['id']}] Label: {doc['label']} | Category: {doc['category']} | "
                f"Filename: {doc['filename']} | Default: {doc.get('is_default', False)}\n"
                f"Extracted Content:\n{snippet}"
            )
    return "\n".join(parts)


def get_genai_client() -> genai.Client:
    return genai.Client()


def _is_transient_ai_error(exc: Exception) -> bool:
    msg = str(exc).upper()
    return any(
        token in msg
        for token in (
            "503",
            "429",
            "UNAVAILABLE",
            "HIGH DEMAND",
            "OVERLOADED",
            "RESOURCE_EXHAUSTED",
            "DEADLINE_EXCEEDED",
            "TEMPORARILY",
            "NOT_FOUND",
            "404",
        )
    )


def _call_gemini_structured(
    user_prompt: str,
    system_instruction: str,
    schema: Type[BaseModel],
    temperature: float = 0.4,
) -> dict:
    """Call Gemini with automatic retry and fallback across Flash models on 503/429 spikes."""
    client = get_genai_client()
    candidate_models: list[str] = []
    for m in [GEN_MODEL, *FALLBACK_MODELS]:
        if m and m not in candidate_models:
            candidate_models.append(m)

    last_err: Exception | None = None
    for idx, model_name in enumerate(candidate_models):
        for attempt in range(2):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=user_prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_instruction,
                        response_mime_type="application/json",
                        response_schema=schema,
                        temperature=temperature,
                    ),
                )
                raw_json = response.text or "{}"
                return schema.model_validate(json.loads(raw_json)).model_dump()
            except Exception as exc:
                last_err = exc
                if not _is_transient_ai_error(exc):
                    raise
                # Retry primary model once quickly, then fail over to fallback models immediately
                if idx == 0 and attempt == 0:
                    time.sleep(0.8)
                    continue
                break

    raise RuntimeError(
        "Google Gemini models are experiencing a brief demand spike right now. Please click retry in a few seconds."
    ) from last_err


def generate_pitch(
    brief_text: str,
    pitch_type: str,
    tone: str,
    profile: dict,
    documents: list[dict],
    source_url: str | None = None,
    custom_instructions: str | None = None,
) -> dict:
    """Analyze the pasted brief against the user's real profile/docs and generate a tailored pitch."""
    sender_context = _build_sender_context(profile, documents)
    type_rule = PITCH_TYPE_GUIDANCE.get(pitch_type, PITCH_TYPE_GUIDANCE["job_application"])
    tone_rule = TONE_GUIDANCE.get(tone, TONE_GUIDANCE["natural_direct"])

    system_instruction = f"""You are PitchFlow AI, an expert career and outreach strategist writing on behalf of the sender.

STRICT RULES:
1. NEVER invent projects, employers, metrics, URLs, or skills. Only reference real facts present in SENDER PROFILE, SYNCED GITHUB REPOSITORIES, SYNCED PORTFOLIO CONTENT, or UPLOADED DOCUMENTS VAULT.
2. NEVER use em-dashes (\u2014) or en-dashes (\u2013) anywhere. Use normal commas, parentheses, colons, or periods.
3. Avoid robotic AI clichés such as "I am writing to express my keen interest", "esteemed organization", "delve", "tapestry", "synergy", "leverage", "thrilled to apply", or "I believe I would be a great asset".
4. Sound genuinely human, grounded, confident, and respectful of the reader's time.
5. Extract a recipient_email ONLY if a literal email address (with @) explicitly appears in the target brief. NEVER guess, infer, or invent an email address (such as careers@company.com or hr@company.com). If no literal email exists or the page says "[email protected]", you MUST return null for recipient_email.
6. If uploaded documents exist, pick the single best matching Document ID for recommended_doc_id. Never invent an ID that is not listed.
7. Include a clean sign-off with the sender's name (and portfolio/GitHub link if available in their profile).

MODE GUIDANCE:
{type_rule}

TONE GUIDANCE:
{tone_rule}
"""

    user_prompt = f"""{sender_context}

=== TARGET OPPORTUNITY / BRIEF ===
Source URL: {source_url or "Not provided"}
Extra Instructions from Sender: {custom_instructions or "None"}

Brief Text:
{brief_text[:14000]}
"""

    parsed = _call_gemini_structured(
        user_prompt=user_prompt,
        system_instruction=system_instruction,
        schema=GeneratedPitchOutput,
        temperature=0.45,
    )

    valid_doc_ids = {doc["id"] for doc in documents}
    if parsed.get("recommended_doc_id") not in valid_doc_ids:
        default_doc = next((d for d in documents if d.get("is_default")), documents[0] if documents else None)
        parsed["recommended_doc_id"] = default_doc["id"] if default_doc else None

    # Deterministic anti-hallucination guard for recipient_email:
    # Only allow an email that literally appears in the full brief_text.
    literal_emails = re.findall(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b", brief_text)
    literal_lower = {e.lower(): e for e in literal_emails}
    ai_email = (parsed.get("recipient_email") or "").strip()
    if ai_email.lower() in literal_lower:
        parsed["recipient_email"] = literal_lower[ai_email.lower()]
    elif literal_emails:
        parsed["recipient_email"] = literal_emails[-1]
    else:
        parsed["recipient_email"] = None

    return _sanitize_pitch_dict(parsed)


def generate_follow_up(pitch: dict, profile: dict, custom_note: str | None = None) -> dict:
    """Generate a short, natural follow-up email referencing an earlier sent pitch."""
    system_instruction = """You are PitchFlow AI drafting a short, polite follow-up email on behalf of the sender.

STRICT RULES:
1. Keep it brief (70 to 120 words), warm, and zero pressure.
2. NEVER use em-dashes (\u2014) or en-dashes (\u2013).
3. Avoid clichés like "just circling back" or "touching base". Sound like a genuine human following up respectfully.
4. Keep the subject line clean (typically "Re: <original subject>").
"""
    user_prompt = f"""Sender Name: {profile.get("full_name") or "Sender"}
Company: {pitch.get("company_name")}
Role / Opportunity: {pitch.get("opportunity_title")}
Pitch Type: {pitch.get("pitch_type")}
Follow-Up Number: {int(pitch.get("follow_up_count", 0)) + 1}
Original Subject: {pitch.get("subject")}
Original Email Body:
{pitch.get("email_body", "")[:3000]}

Extra Note from Sender: {custom_note or "None"}
"""

    parsed = _call_gemini_structured(
        user_prompt=user_prompt,
        system_instruction=system_instruction,
        schema=GeneratedFollowUpOutput,
        temperature=0.4,
    )
    parsed["subject"] = strip_ai_dashes(parsed["subject"]).strip()
    parsed["email_body"] = strip_ai_dashes(parsed["email_body"]).strip()
    return parsed


def extract_profile_from_sources(
    profile: dict,
    documents: list[dict],
    source: str = "all",
) -> dict:
    """Use Gemini to extract verified skills, headline, bio, and standout angles from CVs, portfolio, and GitHub."""
    chunks: list[str] = []

    if source in ("all", "cv"):
        for doc in documents:
            txt = (doc.get("extracted_text") or "").strip()
            if txt:
                chunks.append(
                    f"=== UPLOADED DOCUMENT ({doc.get('category', 'cv')}: {doc.get('label', doc.get('filename'))}) ===\n{txt[:12000]}"
                )

    if source in ("all", "portfolio"):
        port_ctx = (profile.get("portfolio_synced_context") or "").strip()
        if port_ctx:
            clean_port = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", port_ctx)
            clean_port = re.sub(r"\n{3,}", "\n\n", clean_port).strip()
            chunks.append(f"=== SYNCED PORTFOLIO ===\n{clean_port[:12000]}")

    if source in ("all", "github"):
        gh_ctx = (profile.get("github_synced_context") or "").strip()
        if gh_ctx:
            chunks.append(f"=== SYNCED GITHUB REPOSITORIES ===\n{gh_ctx[:8000]}")

    if not chunks:
        source_labels = {
            "cv": "uploaded CVs/documents",
            "portfolio": "synced portfolio content",
            "github": "synced GitHub repositories",
            "all": "uploaded CVs, synced portfolio, or synced GitHub repositories",
        }
        raise ValueError(
            f"No {source_labels.get(source, 'source data')} found yet. Sync your GitHub/Portfolio or upload a PDF CV first."
        )

    system_instruction = """You are PitchFlow AI helping a user build an impressive, accurate career & outreach profile from their real documents, portfolio, and GitHub.

STRICT RULES:
1. Only extract facts, skills, achievements, contact info, and projects genuinely supported by the provided sources. Never fabricate anything.
2. NEVER use em-dashes (\u2014) or en-dashes (\u2013) anywhere.
3. Avoid corporate buzzwords ("synergy", "results-driven", "passionate self-starter", "delve", "tapestry"). Write crisp, grounded, high-signal English.
4. For `skills`, return concise individual skill tags (e.g. "Project Management", "Python", "UI/UX Design", "Financial Modeling", "FastAPI") with no duplicates.
5. For `bio`, ALWAYS write in natural FIRST PERSON ("I am...", "I build...", "My work focuses on..."). NEVER write in third person ("He is...", "She specializes...", or starting with the user's full name). Write 3 to 4 sharp, natural sentences summarizing their core strengths, years of experience (if stated), flagship builds, and what problems they solve.
6. For `standout_angles`, ALWAYS write in FIRST PERSON ("I built...", "I shipped...") as 3 distinct 1-sentence highlights explaining what specifically sets the user apart (e.g. live shipped apps, end-to-end systems, domain specialties).
"""

    user_prompt = "\n\n".join(chunks)

    parsed = _call_gemini_structured(
        user_prompt=user_prompt,
        system_instruction=system_instruction,
        schema=ExtractedProfileOutput,
        temperature=0.35,
    )
    for field in ("full_name", "headline", "email", "phone", "location", "linkedin_url", "bio"):
        parsed[field] = strip_ai_dashes(parsed.get(field, "")).strip()

    # Deterministic contact extraction backup so emails, phones, and LinkedIn URLs are never missed
    if not parsed["email"]:
        email_match = re.search(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b", user_prompt)
        if email_match:
            parsed["email"] = email_match.group(0)
        elif os.getenv("EMAIL_ADDRESS", "").strip():
            parsed["email"] = os.getenv("EMAIL_ADDRESS", "").strip()

    if not parsed["phone"]:
        phone_match = re.search(r"(\+\d{1,3}[\s\-]?\(?\d{2,4}\)?[\s\-]?\d{3,4}[\s\-]?\d{3,4})", user_prompt)
        if phone_match:
            parsed["phone"] = phone_match.group(1).strip()

    if not parsed["linkedin_url"]:
        li_match = re.search(r"(https?://(?:www\.)?linkedin\.com/in/[A-Za-z0-9\-_%]+/?)", user_prompt, re.IGNORECASE)
        if li_match:
            parsed["linkedin_url"] = li_match.group(1).rstrip("/")

    if not parsed["full_name"] and os.getenv("EMAIL_SENDER_NAME", "").strip():
        parsed["full_name"] = os.getenv("EMAIL_SENDER_NAME", "").strip()
    elif os.getenv("EMAIL_SENDER_NAME", "").strip():
        env_name = os.getenv("EMAIL_SENDER_NAME", "").strip()
        if parsed["full_name"].lower() in env_name.lower() and len(env_name) > len(parsed["full_name"]):
            parsed["full_name"] = env_name

    seen = set()
    clean_skills = []
    for sk in parsed.get("skills", []):
        s = strip_ai_dashes(str(sk)).strip()
        if s and s.lower() not in seen:
            seen.add(s.lower())
            clean_skills.append(s)
    parsed["skills"] = clean_skills
    parsed["standout_angles"] = [
        strip_ai_dashes(str(a)).strip() for a in parsed.get("standout_angles", []) if str(a).strip()
    ]
    return parsed
