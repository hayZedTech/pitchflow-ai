import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Literal, Optional
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import auth
import database as db
from email_provider import EmailConfigError, get_email_provider
from pitch_engine import extract_profile_from_sources, generate_follow_up, generate_pitch
from profile_sync import extract_pdf_text, fetch_url_text, sync_github_profile

load_dotenv()

PitchType = Literal["job_application", "freelance_proposal", "cold_outreach"]
PitchTone = Literal["natural_direct", "startup_casual", "formal_corporate", "short_punchy"]
PitchStatus = Literal["drafted", "gmail_draft", "sent", "replied", "won", "rejected"]
DocCategory = Literal["cv", "proposal_deck", "brochure", "other"]


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init_db()
    yield


app = FastAPI(
    title="PitchFlow AI API",
    description="AI-powered job application, freelance proposal, and outreach automation API.",
    version="1.1.0",
    lifespan=lifespan,
)

raw_origins = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
allowed_origins = [o.strip() for o in raw_origins.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class LoginRequest(BaseModel):
    passcode: str = Field(..., min_length=1, max_length=128)


class ProfileUpdateRequest(BaseModel):
    full_name: str = ""
    headline: str = ""
    email: str = ""
    phone: str = ""
    location: str = ""
    bio: str = ""
    portfolio_url: str = ""
    github_username: str = ""
    linkedin_url: str = ""
    skills_summary: str = ""
    default_tone: PitchTone = "natural_direct"


class SyncGithubRequest(BaseModel):
    github_username: Optional[str] = None


class SyncPortfolioRequest(BaseModel):
    portfolio_url: Optional[str] = None


class ProfileAutoFillRequest(BaseModel):
    source: Literal["all", "cv", "portfolio", "github"] = "all"


class FetchUrlRequest(BaseModel):
    url: str = Field(..., min_length=4)


class DuplicateCheckRequest(BaseModel):
    company_name: Optional[str] = None
    recipient_email: Optional[str] = None


class GeneratePitchRequest(BaseModel):
    pitch_type: PitchType = "job_application"
    tone: PitchTone = "natural_direct"
    brief_text: str = Field(default="")
    source_url: Optional[str] = None
    custom_instructions: Optional[str] = None


class DemoGeneratePitchRequest(BaseModel):
    pitch_type: PitchType = "job_application"
    tone: PitchTone = "natural_direct"
    brief_text: str = Field(default="")
    source_url: Optional[str] = None
    custom_instructions: Optional[str] = None
    demo_name: str = ""
    demo_headline: str = ""
    demo_skills: str = ""
    demo_bio: str = ""


class UpdatePitchRequest(BaseModel):
    company_name: Optional[str] = None
    opportunity_title: Optional[str] = None
    recipient_email: Optional[str] = None
    recommended_doc_id: Optional[int] = None
    subject: Optional[str] = None
    email_body: Optional[str] = None
    status: Optional[PitchStatus] = None
    notes: Optional[str] = None


class DeliverPitchRequest(BaseModel):
    action: Literal["gmail_draft", "send_now", "portal_copy"]
    recipient_email: Optional[str] = None
    subject: Optional[str] = None
    email_body: Optional[str] = None
    document_id: Optional[int] = None
    attach_document: bool = True


class FollowUpGenerateRequest(BaseModel):
    custom_note: Optional[str] = None


class FollowUpDeliverRequest(BaseModel):
    action: Literal["gmail_draft", "send_now"]
    recipient_email: Optional[str] = None
    subject: str = Field(..., min_length=1)
    email_body: str = Field(..., min_length=5)


@app.get("/health")
def health_check():
    return {"status": "ok", "service": "pitchflow-ai"}


# --- Auth & Workspace Mode ---
@app.get("/api/v1/auth/status")
def auth_status(authorization: Optional[str] = Header(default=None)):
    mode = auth.get_app_mode()
    enabled = auth.is_auth_enabled()
    authenticated = auth.is_owner_authenticated(authorization)
    return {
        "app_mode": mode,
        "auth_enabled": enabled,
        "authenticated": authenticated,
        "demo_available": mode == "demo",
    }


@app.post("/api/v1/auth/login")
def owner_login(payload: LoginRequest, request: Request):
    client_ip = request.client.host if request.client else "unknown"
    token = auth.verify_passcode_with_rate_limit(payload.passcode, client_ip)
    return {
        "authenticated": True,
        "token": token,
        "expires_in": auth.TOKEN_TTL_SECONDS,
    }


# --- Public Demo Sandbox Endpoint (Zero access to Owner DB, CVs, or Gmail) ---
@app.post("/api/v1/demo/generate")
def demo_generate_pitch(
    payload: DemoGeneratePitchRequest,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    is_owner = auth.is_owner_authenticated(authorization)
    if not is_owner and auth.get_app_mode() != "demo":
        raise HTTPException(
            status_code=403,
            detail="Public demo sandbox is disabled on this private instance.",
        )

    if not is_owner:
        auth.enforce_demo_rate_limit(request)

    brief_text = payload.brief_text.strip()
    source_url = (payload.source_url or "").strip() or None

    if not brief_text and source_url:
        try:
            fetched = fetch_url_text(source_url)
            brief_text = fetched["text"]
            source_url = fetched["url"]
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Could not fetch URL: {e}")

    if len(brief_text) < 20:
        raise HTTPException(
            status_code=400,
            detail="Please paste a job description, client brief, or valid webpage URL (at least 20 characters).",
        )

    sandbox_profile = {
        "full_name": payload.demo_name.strip() or "Demo Applicant",
        "headline": payload.demo_headline.strip() or "Experienced Professional",
        "email": "",
        "phone": "",
        "location": "",
        "bio": payload.demo_bio.strip()
        or "Experienced professional applying based on the skills and achievements listed.",
        "portfolio_url": "",
        "github_username": "",
        "linkedin_url": "",
        "skills_summary": payload.demo_skills.strip() or "Problem Solving, Communication, Execution",
        "github_synced_context": "",
        "portfolio_synced_context": "",
    }

    try:
        generated = generate_pitch(
            brief_text=brief_text,
            pitch_type=payload.pitch_type,
            tone=payload.tone,
            profile=sandbox_profile,
            documents=[],
            source_url=source_url,
            custom_instructions=payload.custom_instructions,
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"AI generation failed: {e}")

    ephemeral_pitch = {
        "id": 0,
        "pitch_type": payload.pitch_type,
        "tone": payload.tone,
        "company_name": generated.get("company_name", "Target Company"),
        "opportunity_title": generated.get("opportunity_title", "Opportunity"),
        "recipient_email": generated.get("recipient_email"),
        "source_url": source_url,
        "raw_brief": brief_text[:4000],
        "match_score": generated.get("match_score", 0),
        "matching_highlights": generated.get("matching_highlights", []),
        "skill_gaps": generated.get("skill_gaps", []),
        "recommended_doc_id": None,
        "recommended_doc_reason": "Document Vault & Gmail delivery are disabled in Public Demo Sandbox.",
        "subject": generated.get("subject", ""),
        "email_body": generated.get("email_body", ""),
        "portal_answers": generated.get("portal_answers", []),
        "status": "drafted",
        "delivery_mode": "none",
        "follow_up_count": 0,
        "last_follow_up_at": None,
        "sent_at": None,
        "notes": "",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    return {"pitch": ephemeral_pitch, "duplicates": [], "sandbox": True}


# --- Profile & Live Sync (Owner Protected) ---
@app.get("/api/v1/profile", dependencies=[Depends(auth.require_owner)])
def get_profile():
    return db.get_profile()


@app.put("/api/v1/profile", dependencies=[Depends(auth.require_owner)])
def update_profile(payload: ProfileUpdateRequest):
    return db.upsert_profile(payload.model_dump())


@app.post("/api/v1/profile/sync-github", dependencies=[Depends(auth.require_owner)])
def sync_github(payload: SyncGithubRequest):
    profile = db.get_profile()
    username = (payload.github_username or profile.get("github_username") or "").strip()
    if not username:
        raise HTTPException(status_code=400, detail="Please enter a GitHub username first.")
    try:
        synced = sync_github_profile(username)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"GitHub sync failed: {e}")

    updated = db.save_synced_context(
        "github_synced_context",
        synced["context"],
        extra_updates={"github_username": synced["username"]},
    )
    return {
        "profile": updated,
        "repo_count": synced["repo_count"],
        "repos": synced["repos"],
    }


@app.post("/api/v1/profile/sync-portfolio", dependencies=[Depends(auth.require_owner)])
def sync_portfolio(payload: SyncPortfolioRequest):
    profile = db.get_profile()
    url = (payload.portfolio_url or profile.get("portfolio_url") or "").strip()
    if not url:
        raise HTTPException(status_code=400, detail="Please enter your portfolio URL first.")
    try:
        fetched = fetch_url_text(url, focus_main=False)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Portfolio sync failed: {e}")

    context_str = f"Portfolio URL: {fetched['url']}\nTitle: {fetched['title']}\n\n{fetched['text']}"
    updated = db.save_synced_context(
        "portfolio_synced_context",
        context_str,
        extra_updates={"portfolio_url": fetched["url"]},
    )
    return {
        "profile": updated,
        "url": fetched["url"],
        "chars_extracted": fetched["chars"],
    }


@app.delete("/api/v1/profile/sync/{source}", dependencies=[Depends(auth.require_owner)])
def clear_profile_sync(source: Literal["github", "portfolio"], value: Optional[str] = None):
    updated = db.clear_synced_context(source, link_value=value)
    return {"cleared": source, "value": value, "profile": updated}


@app.post("/api/v1/profile/auto-fill", dependencies=[Depends(auth.require_owner)])
def auto_fill_profile(payload: ProfileAutoFillRequest):
    profile = db.get_profile()
    documents = db.list_documents(include_text=True)
    try:
        extracted = extract_profile_from_sources(
            profile=profile,
            documents=documents,
            source=payload.source,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"AI profile extraction failed: {e}")

    if extracted.get("standout_angles"):
        db.save_standout_angles(extracted["standout_angles"])
    return extracted


# --- Document Vault (Owner Protected) ---
@app.get("/api/v1/documents", dependencies=[Depends(auth.require_owner)])
def list_documents():
    return db.list_documents(include_text=False)


@app.post("/api/v1/documents", dependencies=[Depends(auth.require_owner)])
async def upload_document(
    file: UploadFile = File(...),
    label: str = Form(...),
    category: DocCategory = Form("cv"),
    is_default: bool = Form(False),
):
    filename = (file.filename or "document.pdf").strip()
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(file_bytes) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File exceeds 10 MB limit.")

    content_type = file.content_type or "application/pdf"
    extracted_text = ""
    if filename.lower().endswith(".pdf") or "pdf" in content_type.lower():
        try:
            extracted_text = extract_pdf_text(file_bytes)
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Could not read PDF file: {e}")
    else:
        extracted_text = file_bytes.decode("utf-8", errors="ignore")[:30000]

    return db.create_document(
        label=label,
        category=category,
        filename=filename,
        content_type=content_type,
        extracted_text=extracted_text,
        file_bytes=file_bytes,
        is_default=is_default,
    )


@app.get("/api/v1/documents/{doc_id}/download", dependencies=[Depends(auth.require_owner)])
def download_document(doc_id: int):
    doc = db.get_document_with_bytes(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    return Response(
        content=doc["file_bytes"],
        media_type=doc["content_type"] or "application/pdf",
        headers={"Content-Disposition": f'inline; filename="{doc["filename"]}"'},
    )


@app.patch("/api/v1/documents/{doc_id}/default", dependencies=[Depends(auth.require_owner)])
def make_default_document(doc_id: int):
    updated = db.set_default_document(doc_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Document not found.")
    return updated


@app.delete("/api/v1/documents/{doc_id}", dependencies=[Depends(auth.require_owner)])
def delete_document(doc_id: int):
    if not db.delete_document(doc_id):
        raise HTTPException(status_code=404, detail="Document not found.")
    return {"deleted": True, "id": doc_id}


# --- Brief Fetching (Owner OR Public Demo Sandbox) ---
@app.post("/api/v1/fetch-url", dependencies=[Depends(auth.require_owner_or_demo)])
def fetch_brief_url(payload: FetchUrlRequest):
    try:
        return fetch_url_text(payload.url)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Could not fetch URL: {e}")


# --- Pitch Generation & Tracking (Owner Protected) ---
@app.post("/api/v1/pitches/check-duplicate", dependencies=[Depends(auth.require_owner)])
def check_duplicate(payload: DuplicateCheckRequest):
    matches = db.find_duplicate_pitches(
        company_name=payload.company_name,
        recipient_email=payload.recipient_email,
    )
    return {"has_duplicate": len(matches) > 0, "matches": matches}


@app.post("/api/v1/pitches/generate", dependencies=[Depends(auth.require_owner)])
def generate_new_pitch(payload: GeneratePitchRequest):
    brief_text = payload.brief_text.strip()
    source_url = (payload.source_url or "").strip() or None

    if not brief_text and source_url:
        try:
            fetched = fetch_url_text(source_url)
            brief_text = fetched["text"]
            source_url = fetched["url"]
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Could not fetch URL: {e}")

    if len(brief_text) < 20:
        raise HTTPException(
            status_code=400,
            detail="Please paste a job description, client brief, or valid webpage URL (at least 20 characters).",
        )

    profile = db.get_profile()
    documents = db.list_documents(include_text=True)

    try:
        generated = generate_pitch(
            brief_text=brief_text,
            pitch_type=payload.pitch_type,
            tone=payload.tone,
            profile=profile,
            documents=documents,
            source_url=source_url,
            custom_instructions=payload.custom_instructions,
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"AI generation failed: {e}")

    duplicates = db.find_duplicate_pitches(
        company_name=generated.get("company_name"),
        recipient_email=generated.get("recipient_email"),
    )

    saved = db.create_pitch(
        {
            "pitch_type": payload.pitch_type,
            "tone": payload.tone,
            "company_name": generated.get("company_name", "Target Company"),
            "opportunity_title": generated.get("opportunity_title", "Opportunity"),
            "recipient_email": generated.get("recipient_email"),
            "source_url": source_url,
            "raw_brief": brief_text[:15000],
            "match_score": generated.get("match_score", 0),
            "matching_highlights": generated.get("matching_highlights", []),
            "skill_gaps": generated.get("skill_gaps", []),
            "recommended_doc_id": generated.get("recommended_doc_id"),
            "recommended_doc_reason": generated.get("recommended_doc_reason", ""),
            "subject": generated.get("subject", ""),
            "email_body": generated.get("email_body", ""),
            "portal_answers": generated.get("portal_answers", []),
            "status": "drafted",
            "delivery_mode": "none",
        }
    )

    hydrated = db.get_pitch(saved["id"]) or saved
    return {
        "pitch": hydrated,
        "duplicates": duplicates,
    }


@app.get("/api/v1/pitches", dependencies=[Depends(auth.require_owner)])
def list_pitches(status: Optional[str] = None, pitch_type: Optional[str] = None):
    return db.list_pitches(status=status, pitch_type=pitch_type)


@app.get("/api/v1/pitches/{pitch_id}", dependencies=[Depends(auth.require_owner)])
def get_pitch(pitch_id: int):
    pitch = db.get_pitch(pitch_id)
    if not pitch:
        raise HTTPException(status_code=404, detail="Pitch not found.")
    return pitch


@app.patch("/api/v1/pitches/{pitch_id}", dependencies=[Depends(auth.require_owner)])
def update_pitch(pitch_id: int, payload: UpdatePitchRequest):
    updates = payload.model_dump(exclude_unset=True)
    updated = db.update_pitch(pitch_id, updates)
    if not updated:
        raise HTTPException(status_code=404, detail="Pitch not found.")
    return updated


@app.delete("/api/v1/pitches/{pitch_id}", dependencies=[Depends(auth.require_owner)])
def delete_pitch(pitch_id: int):
    if not db.delete_pitch(pitch_id):
        raise HTTPException(status_code=404, detail="Pitch not found.")
    return {"deleted": True, "id": pitch_id}


@app.post("/api/v1/pitches/{pitch_id}/deliver", dependencies=[Depends(auth.require_owner)])
def deliver_pitch(pitch_id: int, payload: DeliverPitchRequest):
    pitch = db.get_pitch(pitch_id)
    if not pitch:
        raise HTTPException(status_code=404, detail="Pitch not found.")

    to_email = (payload.recipient_email if payload.recipient_email is not None else pitch.get("recipient_email")) or ""
    subject = (payload.subject if payload.subject is not None else pitch.get("subject")) or ""
    body = (payload.email_body if payload.email_body is not None else pitch.get("email_body")) or ""
    doc_id = payload.document_id if payload.document_id is not None else pitch.get("recommended_doc_id")

    if payload.action == "portal_copy":
        updated = db.update_pitch(
            pitch_id,
            {
                "recipient_email": to_email.strip() or None,
                "subject": subject.strip(),
                "email_body": body.strip(),
                "recommended_doc_id": doc_id,
                "status": "sent",
                "delivery_mode": "portal_copy",
                "sent_at": datetime.now(timezone.utc),
            },
        )
        return {"pitch": updated, "delivery": {"mode": "portal_copy", "message": "Marked as submitted via web portal."}}

    if not to_email.strip():
        raise HTTPException(status_code=400, detail="Recipient email is required to save a draft or send.")
    if not subject.strip() or not body.strip():
        raise HTTPException(status_code=400, detail="Subject and email body cannot be empty.")

    attachment_filename = None
    attachment_bytes = None
    attachment_mime = "application/pdf"
    if payload.attach_document and doc_id is not None:
        doc = db.get_document_with_bytes(doc_id)
        if not doc:
            raise HTTPException(status_code=404, detail="Selected attachment document no longer exists.")
        attachment_filename = doc["filename"]
        attachment_bytes = doc["file_bytes"]
        attachment_mime = doc["content_type"] or "application/pdf"

    provider = get_email_provider()
    try:
        if payload.action == "gmail_draft":
            delivery_res = provider.save_draft(
                to_email=to_email,
                subject=subject,
                body=body,
                attachment_filename=attachment_filename,
                attachment_bytes=attachment_bytes,
                attachment_mime=attachment_mime,
            )
            new_status = "gmail_draft"
            new_mode = "gmail_draft"
            sent_at = pitch.get("sent_at")
        else:
            delivery_res = provider.send_email(
                to_email=to_email,
                subject=subject,
                body=body,
                attachment_filename=attachment_filename,
                attachment_bytes=attachment_bytes,
                attachment_mime=attachment_mime,
            )
            new_status = "sent"
            new_mode = "smtp_sent"
            sent_at = datetime.now(timezone.utc)
    except EmailConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Email delivery failed: {e}")

    updates = {
        "recipient_email": to_email.strip(),
        "subject": subject.strip(),
        "email_body": body.strip(),
        "recommended_doc_id": doc_id if payload.attach_document else None,
        "status": new_status,
        "delivery_mode": new_mode,
    }
    if sent_at and payload.action == "send_now":
        updates["sent_at"] = sent_at

    updated = db.update_pitch(pitch_id, updates)
    return {"pitch": updated, "delivery": delivery_res}


# --- Follow-Up Drafter (Owner Protected) ---
@app.post("/api/v1/pitches/{pitch_id}/follow-up/generate", dependencies=[Depends(auth.require_owner)])
def generate_pitch_follow_up(pitch_id: int, payload: FollowUpGenerateRequest):
    pitch = db.get_pitch(pitch_id)
    if not pitch:
        raise HTTPException(status_code=404, detail="Pitch not found.")
    profile = db.get_profile()
    try:
        draft = generate_follow_up(pitch=pitch, profile=profile, custom_note=payload.custom_note)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Follow-up generation failed: {e}")
    return draft


@app.post("/api/v1/pitches/{pitch_id}/follow-up/deliver", dependencies=[Depends(auth.require_owner)])
def deliver_pitch_follow_up(pitch_id: int, payload: FollowUpDeliverRequest):
    pitch = db.get_pitch(pitch_id)
    if not pitch:
        raise HTTPException(status_code=404, detail="Pitch not found.")

    to_email = (payload.recipient_email or pitch.get("recipient_email") or "").strip()
    if not to_email:
        raise HTTPException(status_code=400, detail="Recipient email is required to send or draft a follow-up.")

    provider = get_email_provider()
    try:
        if payload.action == "gmail_draft":
            delivery_res = provider.save_draft(
                to_email=to_email,
                subject=payload.subject,
                body=payload.email_body,
            )
        else:
            delivery_res = provider.send_email(
                to_email=to_email,
                subject=payload.subject,
                body=payload.email_body,
            )
    except EmailConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Follow-up delivery failed: {e}")

    updated = db.update_pitch(
        pitch_id,
        {
            "follow_up_count": int(pitch.get("follow_up_count", 0)) + 1,
            "last_follow_up_at": datetime.now(timezone.utc),
        },
    )
    return {"pitch": updated, "delivery": delivery_res}


# --- Analytics & Email Provider Status ---
@app.get("/api/v1/analytics", dependencies=[Depends(auth.require_owner)])
def analytics():
    return db.get_analytics()


@app.get("/api/v1/email/status")
def email_status(authorization: Optional[str] = Header(default=None)):
    """Never leaks Owner email address, name, or SMTP settings to unauthenticated callers."""
    if not auth.is_owner_authenticated(authorization):
        return {
            "provider": "smtp_imap",
            "configured": False,
            "locked": True,
            "email_address": "",
            "masked_email": "",
            "sender_name": "",
            "smtp_host": "",
            "smtp_port": 0,
            "imap_host": "",
            "imap_port": 0,
        }
    status = get_email_provider().get_status()
    status["locked"] = False
    return status


@app.post("/api/v1/email/test", dependencies=[Depends(auth.require_owner)])
def test_email_connection():
    try:
        return get_email_provider().test_connection()
    except EmailConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Connection test failed: {e}")
