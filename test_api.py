import io
from unittest.mock import MagicMock, patch
from fastapi.testclient import TestClient

import api
import database as db
from email_provider import build_mime_message
from pitch_engine import strip_ai_dashes
from profile_sync import clean_html_to_text

client = TestClient(api.app)


def test_health_check():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "service": "pitchflow-ai"}


def test_strip_ai_dashes():
    sample = "Built FastAPI\u2014Next.js apps for 4\u20135 years"
    cleaned = strip_ai_dashes(sample)
    assert "\u2014" not in cleaned
    assert "\u2013" not in cleaned
    assert "4-5" in cleaned


def test_clean_html_to_text():
    raw = """
    <html>
      <head><title>Backend Engineer - Acme Corp</title><style>.x{color:red}</style></head>
      <body>
        <nav>Featured Jobs | Jobs By Field | Jobs By State</nav>
        <select><option>Abia</option><option>Lagos</option><option>Kano</option></select>
        <script>console.log("ignore")</script>
        <h1>Senior Backend Engineer at Acme Corp</h1>
        <p>We are hiring a backend engineer to build reliable APIs and distributed microservices.</p>
        <p>Apply to <a href="mailto:careers@acme.io">our hiring team</a> or <a href="https://jobs.ashbyhq.com/acme/123">Click here to apply online</a>.</p>
        <div>Share this job: Twitter Facebook</div>
        <div>Unrelated Career News Spam</div>
      </body>
    </html>
    """
    title, text = clean_html_to_text(raw)
    assert title == "Backend Engineer - Acme Corp"
    assert "Senior Backend Engineer at Acme Corp" in text
    assert "careers@acme.io" in text
    assert "https://jobs.ashbyhq.com/acme/123" in text
    assert "Featured Jobs" not in text
    assert "Abia" not in text
    assert "console.log" not in text
    assert "Unrelated Career News Spam" not in text


def test_build_mime_message_with_pdf_attachment():
    msg = build_mime_message(
        from_email="sender@gmail.com",
        sender_name="Azeez Musa",
        to_email="hiring@company.com",
        subject="Application for Backend Engineer",
        body="Hello team, please find my CV attached.",
        attachment_filename="Azeez_CV.pdf",
        attachment_bytes=b"%PDF-1.4 fake pdf bytes",
        attachment_mime="application/pdf",
    )
    assert msg["To"] == "hiring@company.com"
    assert msg["Subject"] == "Application for Backend Engineer"
    attachments = list(msg.iter_attachments())
    assert len(attachments) == 1
    assert attachments[0].get_filename() == "Azeez_CV.pdf"


def test_generate_pitch_rejects_short_brief():
    res = client.post(
        "/api/v1/pitches/generate",
        json={"pitch_type": "job_application", "tone": "natural_direct", "brief_text": "Too short"},
    )
    assert res.status_code == 400


@patch("api.db.get_pitch")
@patch("api.db.create_pitch")
@patch("api.db.find_duplicate_pitches")
@patch("api.generate_pitch")
@patch("api.db.list_documents")
@patch("api.db.get_profile")
def test_generate_pitch_and_duplicate_warning(
    mock_get_profile,
    mock_list_docs,
    mock_gen_pitch,
    mock_find_dups,
    mock_create_pitch,
    mock_get_pitch,
):
    mock_get_profile.return_value = {"full_name": "Azeez Musa", "skills_summary": "FastAPI, Next.js"}
    mock_list_docs.return_value = [
        {"id": 7, "label": "Full-Stack CV", "category": "cv", "filename": "cv.pdf", "extracted_text": "FastAPI", "is_default": True}
    ]
    mock_gen_pitch.return_value = {
        "company_name": "Paystack",
        "opportunity_title": "Backend Engineer",
        "recipient_email": "jobs@paystack.com",
        "match_score": 91,
        "matching_highlights": ["Built Paystack webhook integrations in FastAPI"],
        "skill_gaps": ["Go experience is optional"],
        "recommended_doc_id": 7,
        "recommended_doc_reason": "Highlights FastAPI and payment integrations.",
        "subject": "Backend Engineer Application - Azeez Musa",
        "email_body": "Hi Paystack team, I recently built production FastAPI webhook integrations...",
        "portal_answers": [{"question": "Why Paystack?", "answer": "I build payment workflows daily."}],
    }
    mock_find_dups.return_value = [
        {"id": 3, "company_name": "Paystack", "recipient_email": "jobs@paystack.com", "status": "sent"}
    ]
    saved_pitch = {
        "id": 12,
        **mock_gen_pitch.return_value,
        "pitch_type": "job_application",
        "tone": "natural_direct",
        "status": "drafted",
        "delivery_mode": "none",
        "follow_up_count": 0,
    }
    mock_create_pitch.return_value = saved_pitch
    mock_get_pitch.return_value = saved_pitch

    res = client.post(
        "/api/v1/pitches/generate",
        json={
            "pitch_type": "job_application",
            "tone": "natural_direct",
            "brief_text": "We are hiring a Backend Engineer at Paystack to build reliable payment APIs. Send CV to jobs@paystack.com.",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["pitch"]["company_name"] == "Paystack"
    assert body["pitch"]["match_score"] == 91
    assert len(body["duplicates"]) == 1
    assert body["duplicates"][0]["id"] == 3


@patch("api.db.update_pitch")
@patch("api.get_email_provider")
@patch("api.db.get_document_with_bytes")
@patch("api.db.get_pitch")
def test_deliver_pitch_saves_gmail_draft_with_attachment(
    mock_get_pitch,
    mock_get_doc,
    mock_get_provider,
    mock_update_pitch,
):
    mock_get_pitch.return_value = {
        "id": 12,
        "recipient_email": "jobs@paystack.com",
        "subject": "Backend Engineer Application",
        "email_body": "Hello team, CV attached.",
        "recommended_doc_id": 7,
        "sent_at": None,
    }
    mock_get_doc.return_value = {
        "id": 7,
        "filename": "Azeez_CV.pdf",
        "content_type": "application/pdf",
        "file_bytes": b"%PDF-1.4 sample",
    }
    fake_provider = MagicMock()
    fake_provider.save_draft.return_value = {
        "mode": "gmail_draft",
        "folder": "[Gmail]/Drafts",
        "to_email": "jobs@paystack.com",
        "attached_filename": "Azeez_CV.pdf",
        "message": "Saved to [Gmail]/Drafts with attachment.",
    }
    mock_get_provider.return_value = fake_provider
    mock_update_pitch.return_value = {
        "id": 12,
        "status": "gmail_draft",
        "delivery_mode": "gmail_draft",
    }

    res = client.post(
        "/api/v1/pitches/12/deliver",
        json={"action": "gmail_draft", "attach_document": True},
    )
    assert res.status_code == 200
    assert res.json()["pitch"]["status"] == "gmail_draft"
    fake_provider.save_draft.assert_called_once()
    call_kwargs = fake_provider.save_draft.call_args.kwargs
    assert call_kwargs["attachment_filename"] == "Azeez_CV.pdf"
    assert call_kwargs["attachment_bytes"] == b"%PDF-1.4 sample"


@patch("api.db.update_pitch")
@patch("api.get_email_provider")
@patch("api.db.get_pitch")
def test_deliver_pitch_send_now_updates_status_to_sent(
    mock_get_pitch,
    mock_get_provider,
    mock_update_pitch,
):
    mock_get_pitch.return_value = {
        "id": 14,
        "recipient_email": "founder@startup.io",
        "subject": "Quick idea for Startup",
        "email_body": "Hi, saw your launch.",
        "recommended_doc_id": None,
        "sent_at": None,
    }
    fake_provider = MagicMock()
    fake_provider.send_email.return_value = {
        "mode": "smtp_sent",
        "to_email": "founder@startup.io",
        "attached_filename": None,
        "message": "Email sent to founder@startup.io.",
    }
    mock_get_provider.return_value = fake_provider
    mock_update_pitch.return_value = {"id": 14, "status": "sent", "delivery_mode": "smtp_sent"}

    res = client.post(
        "/api/v1/pitches/14/deliver",
        json={"action": "send_now", "attach_document": False},
    )
    assert res.status_code == 200
    assert res.json()["pitch"]["status"] == "sent"
    fake_provider.send_email.assert_called_once()


@patch("api.db.update_pitch")
@patch("api.get_email_provider")
@patch("api.db.get_pitch")
def test_follow_up_delivery_increments_count(
    mock_get_pitch,
    mock_get_provider,
    mock_update_pitch,
):
    mock_get_pitch.return_value = {
        "id": 14,
        "recipient_email": "founder@startup.io",
        "follow_up_count": 1,
    }
    fake_provider = MagicMock()
    fake_provider.save_draft.return_value = {"mode": "gmail_draft", "message": "Saved."}
    mock_get_provider.return_value = fake_provider
    mock_update_pitch.return_value = {"id": 14, "follow_up_count": 2}

    res = client.post(
        "/api/v1/pitches/14/follow-up/deliver",
        json={
            "action": "gmail_draft",
            "subject": "Re: Quick idea for Startup",
            "email_body": "Hi, checking in respectfully on my note from last week.",
        },
    )
    assert res.status_code == 200
    assert res.json()["pitch"]["follow_up_count"] == 2
    assert mock_update_pitch.call_args.args[1]["follow_up_count"] == 2


@patch("api.db.get_analytics")
def test_analytics_endpoint(mock_analytics):
    mock_analytics.return_value = {
        "total_pitches": 5,
        "drafted_count": 1,
        "gmail_draft_count": 1,
        "sent_count": 2,
        "replied_count": 1,
        "won_count": 0,
        "rejected_count": 0,
        "avg_match_score": 84,
        "follow_ups_due": 1,
        "total_documents": 2,
        "response_rate": 33.3,
    }
    res = client.get("/api/v1/analytics")
    assert res.status_code == 200
    assert res.json()["response_rate"] == 33.3


def test_email_status_endpoint_masks_without_crashing():
    res = client.get("/api/v1/email/status")
    assert res.status_code == 200
    body = res.json()
    assert body["provider"] == "smtp_imap"
    assert "configured" in body


@patch("api.db.list_documents")
@patch("api.db.get_profile")
def test_profile_auto_fill_requires_some_source(mock_get_profile, mock_list_docs):
    mock_get_profile.return_value = {"github_synced_context": "", "portfolio_synced_context": ""}
    mock_list_docs.return_value = []
    res = client.post("/api/v1/profile/auto-fill", json={"source": "all"})
    assert res.status_code == 400


@patch("api.db.save_standout_angles")
@patch("api.extract_profile_from_sources")
@patch("api.db.list_documents")
@patch("api.db.get_profile")
def test_profile_auto_fill_returns_skills_bio_and_standout_angles(
    mock_get_profile,
    mock_list_docs,
    mock_extract,
    mock_save_angles,
):
    mock_get_profile.return_value = {
        "github_synced_context": "GitHub repos: whatsflow-ai, supportflow-ai",
        "portfolio_synced_context": "Portfolio: Azeez Ololade Full-Stack Engineer",
    }
    mock_list_docs.return_value = [
        {"id": 1, "label": "Full-Stack CV", "category": "cv", "filename": "cv.pdf", "extracted_text": "FastAPI Next.js PostgreSQL"}
    ]
    mock_extract.return_value = {
        "full_name": "Azeez Ololade Musa",
        "headline": "Full-Stack & Applied AI Software Engineer",
        "email": "azeez@example.com",
        "phone": "+2348072178062",
        "location": "Lagos, Nigeria (Open to Remote)",
        "linkedin_url": "",
        "skills": ["Python", "FastAPI", "Next.js", "PostgreSQL"],
        "bio": "Full-stack software engineer with 4+ years building production APIs and AI apps.",
        "standout_angles": [
            "Shipped multiple live AI SaaS products with FastAPI, Next.js, and PostgreSQL.",
            "Built real payment webhook pipelines with Paystack and Flutterwave.",
        ],
    }
    res = client.post("/api/v1/profile/auto-fill", json={"source": "all"})
    assert res.status_code == 200
    body = res.json()
    assert body["headline"] == "Full-Stack & Applied AI Software Engineer"
    assert "FastAPI" in body["skills"]
    assert len(body["standout_angles"]) == 2


@patch("pitch_engine.time.sleep")
@patch("pitch_engine.get_genai_client")
def test_gemini_503_automatically_falls_back_to_next_model(mock_get_client, _mock_sleep):
    from pitch_engine import GeneratedFollowUpOutput, _call_gemini_structured

    fake_client = MagicMock()
    ok_resp = MagicMock()
    ok_resp.text = '{"subject": "Re: Hello", "email_body": "Checking in warmly on my note."}'

    # First two attempts (primary model + retry) fail with 503; next model succeeds
    fake_client.models.generate_content.side_effect = [
        RuntimeError("503 UNAVAILABLE. High demand"),
        RuntimeError("503 UNAVAILABLE. High demand"),
        ok_resp,
    ]
    mock_get_client.return_value = fake_client

    out = _call_gemini_structured(
        user_prompt="Draft follow up",
        system_instruction="Be polite",
        schema=GeneratedFollowUpOutput,
    )
    assert out["subject"] == "Re: Hello"
    assert fake_client.models.generate_content.call_count == 3


def test_private_mode_blocks_all_private_endpoints_and_hides_email(monkeypatch):
    monkeypatch.setenv("OWNER_PASSCODE", "4829")
    monkeypatch.setenv("APP_MODE", "private")

    # Auth status reflects locked private mode
    st = client.get("/api/v1/auth/status")
    assert st.status_code == 200
    assert st.json()["app_mode"] == "private"
    assert st.json()["authenticated"] is False

    # Private endpoints strictly return 401
    for method, path in [
        ("get", "/api/v1/profile"),
        ("get", "/api/v1/documents"),
        ("get", "/api/v1/pitches"),
        ("get", "/api/v1/analytics"),
        ("post", "/api/v1/email/test"),
        ("post", "/api/v1/pitches/1/deliver"),
    ]:
        resp = client.post(path, json={"action": "send_now"}) if method == "post" else client.get(path)
        assert resp.status_code == 401, f"Expected 401 on {method} {path}, got {resp.status_code}"

    # Email status NEVER leaks owner email when unauthenticated
    es = client.get("/api/v1/email/status")
    assert es.status_code == 200
    assert es.json()["locked"] is True
    assert es.json()["email_address"] == ""
    assert es.json()["masked_email"] == ""

    # Demo endpoint is forbidden in private mode
    demo_res = client.post(
        "/api/v1/demo/generate",
        json={"pitch_type": "job_application", "tone": "natural_direct", "brief_text": "We are hiring a senior developer for our product team."},
    )
    assert demo_res.status_code == 403


def test_owner_passcode_login_and_unlock(monkeypatch):
    import auth

    auth._login_attempts.clear()
    monkeypatch.setenv("OWNER_PASSCODE", "9042")
    monkeypatch.setenv("APP_MODE", "private")

    bad = client.post("/api/v1/auth/login", json={"passcode": "0000"})
    assert bad.status_code == 401

    ok = client.post("/api/v1/auth/login", json={"passcode": "9042"})
    assert ok.status_code == 200
    token = ok.json()["token"]
    assert token

    st = client.get("/api/v1/auth/status", headers={"Authorization": f"Bearer {token}"})
    assert st.status_code == 200
    assert st.json()["authenticated"] is True


@patch("api.generate_pitch")
def test_demo_mode_sandbox_works_without_touching_owner_db_or_gmail(mock_gen_pitch, monkeypatch):
    import auth

    auth._demo_requests.clear()
    monkeypatch.setenv("OWNER_PASSCODE", "9042")
    monkeypatch.setenv("APP_MODE", "demo")

    mock_gen_pitch.return_value = {
        "company_name": "Acme Labs",
        "opportunity_title": "Product Designer",
        "recipient_email": "design@acme.io",
        "match_score": 87,
        "matching_highlights": ["Strong UI/UX portfolio"],
        "skill_gaps": [],
        "recommended_doc_id": None,
        "recommended_doc_reason": "",
        "subject": "Product Designer Application",
        "email_body": "Hi Acme team, I would love to collaborate on your design systems.",
        "portal_answers": [],
    }

    # Public visitor can generate in demo sandbox
    res = client.post(
        "/api/v1/demo/generate",
        json={
            "pitch_type": "job_application",
            "tone": "natural_direct",
            "brief_text": "Acme Labs is hiring a Product Designer to lead our mobile and web experience. Email design@acme.io.",
            "demo_name": "Sam Visitor",
            "demo_skills": "Figma, UI/UX, Design Systems",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["sandbox"] is True
    assert body["pitch"]["id"] == 0
    assert body["pitch"]["company_name"] == "Acme Labs"
    # Verify ZERO owner documents were passed into Gemini
    assert mock_gen_pitch.call_args.kwargs["documents"] == []

    # Public visitor STILL cannot touch owner documents, profile, or Gmail delivery
    assert client.get("/api/v1/documents").status_code == 401
    assert client.get("/api/v1/profile").status_code == 401
    assert client.post("/api/v1/pitches/1/deliver", json={"action": "gmail_draft"}).status_code == 401


@patch("pitch_engine._call_gemini_structured")
def test_generate_pitch_blocks_hallucinated_recipient_email(mock_call):
    from pitch_engine import generate_pitch

    mock_call.return_value = {
        "company_name": "CyberDome",
        "opportunity_title": "Full Stack Engineer - AI Agents",
        "recipient_email": "careers@cyberdome.com.ng",  # hallucinated!
        "match_score": 88,
        "matching_highlights": ["Built Python AI agents"],
        "skill_gaps": [],
        "recommended_doc_id": None,
        "recommended_doc_reason": "",
        "subject": "Full Stack Engineer - AI Agents",
        "email_body": "Hi CyberDome team, please find my application attached.",
        "portal_answers": [],
    }

    # Case 1: Brief only has [email protected] -> must return None, never the guessed email
    out_protected = generate_pitch(
        brief_text="Send application to [email protected] for CyberDome Nigeria Limited.",
        pitch_type="job_application",
        tone="natural_direct",
        profile={"full_name": "Tester"},
        documents=[],
    )
    assert out_protected["recipient_email"] is None

    # Case 2: Brief literally contains hr@cyberdome.net -> must pick the real literal email
    out_real = generate_pitch(
        brief_text="Send application to hr@cyberdome.net for CyberDome Nigeria Limited.",
        pitch_type="job_application",
        tone="natural_direct",
        profile={"full_name": "Tester"},
        documents=[],
    )
    assert out_real["recipient_email"] == "hr@cyberdome.net"


@patch("api.db.clear_synced_context")
def test_clear_profile_sync_endpoint(mock_clear):
    mock_clear.return_value = {"github_username": "", "github_synced_context": ""}
    res = client.delete("/api/v1/profile/sync/github?value=hayZedTech")
    assert res.status_code == 200
    assert res.json()["cleared"] == "github"
    mock_clear.assert_called_once_with("github", link_value="hayZedTech")


def test_gmail_api_provider_auto_detect_and_https_delivery(monkeypatch):
    import email_provider

    monkeypatch.setenv("EMAIL_PROVIDER", "auto")
    monkeypatch.setenv("GMAIL_CLIENT_ID", "test-client-id")
    monkeypatch.setenv("GMAIL_CLIENT_SECRET", "test-client-secret")
    monkeypatch.setenv("GMAIL_REFRESH_TOKEN", "test-refresh-token")
    monkeypatch.setenv("EMAIL_ADDRESS", "sender@gmail.com")
    monkeypatch.setenv("EMAIL_SENDER_NAME", "Test User")

    provider = email_provider.get_email_provider()
    assert isinstance(provider, email_provider.GmailApiEmailProvider)
    assert provider.get_status()["provider"] == "gmail_api"

    class FakeResp:
        def __init__(self, status_code, payload):
            self.status_code = status_code
            self._payload = payload
            self.text = str(payload)

        def json(self):
            return self._payload

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, data=None, headers=None, json=None):
            if "oauth2.googleapis.com/token" in url:
                return FakeResp(200, {"access_token": "ya29.fake", "expires_in": 3600})
            if url.endswith("/messages/send"):
                assert json and json.get("raw")
                return FakeResp(200, {"id": "msg_123"})
            if url.endswith("/drafts"):
                assert json and json.get("message", {}).get("raw")
                return FakeResp(200, {"id": "draft_456"})
            return FakeResp(404, {})

        def get(self, url, headers=None):
            if url.endswith("/profile"):
                return FakeResp(200, {"emailAddress": "sender@gmail.com"})
            return FakeResp(404, {})

    monkeypatch.setattr(email_provider.httpx, "Client", FakeClient)

    conn = provider.test_connection()
    assert conn["ok"] is True
    assert conn["email_address"] == "sender@gmail.com"

    sent = provider.send_email(
        to_email="hiring@company.com",
        subject="Application",
        body="Hello team",
        attachment_filename="CV.pdf",
        attachment_bytes=b"%PDF-1.4 fake",
    )
    assert sent["mode"] == "gmail_api_sent"
    assert sent["message_id"] == "msg_123"

    draft = provider.save_draft(
        to_email="hiring@company.com",
        subject="Application",
        body="Hello team",
        attachment_filename="CV.pdf",
        attachment_bytes=b"%PDF-1.4 fake",
    )
    assert draft["mode"] == "gmail_draft"
    assert draft["draft_id"] == "draft_456"






