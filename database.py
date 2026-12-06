import os
import re
import json
from contextlib import contextmanager
from datetime import datetime, timezone
import psycopg2
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv

load_dotenv()


def get_db_url() -> str:
    url = os.getenv("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL environment variable is not set.")
    return url


@contextmanager
def get_conn():
    conn = psycopg2.connect(get_db_url())
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """Create PitchFlow AI PostgreSQL tables if they do not already exist."""
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS pitchflow_profile (
                id SERIAL PRIMARY KEY,
                full_name TEXT NOT NULL DEFAULT '',
                headline TEXT NOT NULL DEFAULT '',
                email TEXT NOT NULL DEFAULT '',
                phone TEXT NOT NULL DEFAULT '',
                location TEXT NOT NULL DEFAULT '',
                bio TEXT NOT NULL DEFAULT '',
                portfolio_url TEXT NOT NULL DEFAULT '',
                github_username TEXT NOT NULL DEFAULT '',
                linkedin_url TEXT NOT NULL DEFAULT '',
                skills_summary TEXT NOT NULL DEFAULT '',
                github_synced_context TEXT NOT NULL DEFAULT '',
                portfolio_synced_context TEXT NOT NULL DEFAULT '',
                default_tone TEXT NOT NULL DEFAULT 'natural_direct',
                last_synced_at TIMESTAMP WITH TIME ZONE,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS pitchflow_documents (
                id SERIAL PRIMARY KEY,
                label TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'cv',
                filename TEXT NOT NULL,
                content_type TEXT NOT NULL DEFAULT 'application/pdf',
                file_size INTEGER NOT NULL DEFAULT 0,
                extracted_text TEXT NOT NULL DEFAULT '',
                file_bytes BYTEA NOT NULL,
                is_default BOOLEAN NOT NULL DEFAULT FALSE,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS pitchflow_pitches (
                id SERIAL PRIMARY KEY,
                pitch_type TEXT NOT NULL DEFAULT 'job_application',
                tone TEXT NOT NULL DEFAULT 'natural_direct',
                company_name TEXT NOT NULL DEFAULT '',
                opportunity_title TEXT NOT NULL DEFAULT '',
                recipient_email TEXT,
                source_url TEXT,
                raw_brief TEXT NOT NULL DEFAULT '',
                match_score INTEGER NOT NULL DEFAULT 0,
                matching_highlights JSONB NOT NULL DEFAULT '[]'::jsonb,
                skill_gaps JSONB NOT NULL DEFAULT '[]'::jsonb,
                recommended_doc_id INTEGER REFERENCES pitchflow_documents(id) ON DELETE SET NULL,
                recommended_doc_reason TEXT NOT NULL DEFAULT '',
                subject TEXT NOT NULL DEFAULT '',
                email_body TEXT NOT NULL DEFAULT '',
                portal_answers JSONB NOT NULL DEFAULT '[]'::jsonb,
                status TEXT NOT NULL DEFAULT 'drafted',
                delivery_mode TEXT NOT NULL DEFAULT 'none',
                follow_up_count INTEGER NOT NULL DEFAULT 0,
                last_follow_up_at TIMESTAMP WITH TIME ZONE,
                sent_at TIMESTAMP WITH TIME ZONE,
                notes TEXT NOT NULL DEFAULT '',
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );

            CREATE INDEX IF NOT EXISTS idx_pitchflow_pitches_company
                ON pitchflow_pitches (LOWER(company_name));
            CREATE INDEX IF NOT EXISTS idx_pitchflow_pitches_recipient
                ON pitchflow_pitches (LOWER(recipient_email));
            CREATE INDEX IF NOT EXISTS idx_pitchflow_pitches_created
                ON pitchflow_pitches (created_at DESC);

            ALTER TABLE pitchflow_profile
                ADD COLUMN IF NOT EXISTS standout_angles JSONB NOT NULL DEFAULT '[]'::jsonb;
            ALTER TABLE pitchflow_profile
                ADD COLUMN IF NOT EXISTS synced_github_links JSONB NOT NULL DEFAULT '[]'::jsonb;
            ALTER TABLE pitchflow_profile
                ADD COLUMN IF NOT EXISTS synced_portfolio_links JSONB NOT NULL DEFAULT '[]'::jsonb;
            """
        )


def _iso(val) -> str | None:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.isoformat()
    return str(val)


def _parse_json_list(val) -> list:
    if isinstance(val, list):
        return val
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
            return parsed if isinstance(parsed, list) else []
        except Exception:
            return []
    return []


def _norm_link(value: str) -> str:
    return value.strip().rstrip("/").lower()


def _format_profile(row: dict) -> dict:
    d = dict(row)
    d["last_synced_at"] = _iso(d.get("last_synced_at"))
    d["updated_at"] = _iso(d.get("updated_at"))
    d["standout_angles"] = _parse_json_list(d.get("standout_angles"))
    d["synced_github_links"] = _parse_json_list(d.get("synced_github_links"))
    d["synced_portfolio_links"] = _parse_json_list(d.get("synced_portfolio_links"))

    if not d.get("github_username") and d.get("github_synced_context"):
        m = re.search(r"GitHub Profile:\s*https?://github\.com/([A-Za-z0-9\-_]+)", d["github_synced_context"])
        if m:
            d["github_username"] = m.group(1).strip()
    if not d.get("portfolio_url") and d.get("portfolio_synced_context"):
        m = re.search(r"Portfolio URL:\s*(https?://\S+)", d["portfolio_synced_context"])
        if m:
            d["portfolio_url"] = m.group(1).strip()

    if not d["synced_github_links"] and d.get("github_username") and d.get("github_synced_context"):
        d["synced_github_links"] = [
            {
                "value": d["github_username"],
                "chars": len(d["github_synced_context"]),
                "synced_at": d.get("last_synced_at"),
                "context": d["github_synced_context"],
            }
        ]
    if not d["synced_portfolio_links"] and d.get("portfolio_url") and d.get("portfolio_synced_context"):
        d["synced_portfolio_links"] = [
            {
                "value": d["portfolio_url"],
                "chars": len(d["portfolio_synced_context"]),
                "synced_at": d.get("last_synced_at"),
                "context": d["portfolio_synced_context"],
            }
        ]

    # Strip heavy context from the link metadata list sent to the frontend
    d["synced_github_links"] = [
        {"value": item.get("value", ""), "chars": int(item.get("chars", 0)), "synced_at": item.get("synced_at")}
        for item in d["synced_github_links"]
        if item.get("value")
    ]
    d["synced_portfolio_links"] = [
        {"value": item.get("value", ""), "chars": int(item.get("chars", 0)), "synced_at": item.get("synced_at")}
        for item in d["synced_portfolio_links"]
        if item.get("value")
    ]
    return d


def get_profile() -> dict:
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT * FROM pitchflow_profile ORDER BY id ASC LIMIT 1")
        row = cur.fetchone()
    if not row:
        return {
            "id": None,
            "full_name": "",
            "headline": "",
            "email": "",
            "phone": "",
            "location": "",
            "bio": "",
            "portfolio_url": "",
            "github_username": "",
            "linkedin_url": "",
            "skills_summary": "",
            "github_synced_context": "",
            "portfolio_synced_context": "",
            "standout_angles": [],
            "synced_github_links": [],
            "synced_portfolio_links": [],
            "default_tone": "natural_direct",
            "last_synced_at": None,
            "updated_at": None,
        }
    return _format_profile(row)


def upsert_profile(data: dict) -> dict:
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT id FROM pitchflow_profile ORDER BY id ASC LIMIT 1")
        existing = cur.fetchone()
        now = datetime.now(timezone.utc)
        if existing:
            cur.execute(
                """
                UPDATE pitchflow_profile
                SET full_name = %s,
                    headline = %s,
                    email = %s,
                    phone = %s,
                    location = %s,
                    bio = %s,
                    portfolio_url = %s,
                    github_username = %s,
                    linkedin_url = %s,
                    skills_summary = %s,
                    default_tone = %s,
                    updated_at = %s
                WHERE id = %s
                RETURNING *
                """,
                (
                    data.get("full_name", "").strip(),
                    data.get("headline", "").strip(),
                    data.get("email", "").strip(),
                    data.get("phone", "").strip(),
                    data.get("location", "").strip(),
                    data.get("bio", "").strip(),
                    data.get("portfolio_url", "").strip(),
                    data.get("github_username", "").strip(),
                    data.get("linkedin_url", "").strip(),
                    data.get("skills_summary", "").strip(),
                    data.get("default_tone", "natural_direct"),
                    now,
                    existing["id"],
                ),
            )
        else:
            cur.execute(
                """
                INSERT INTO pitchflow_profile (
                    full_name, headline, email, phone, location, bio,
                    portfolio_url, github_username, linkedin_url, skills_summary,
                    default_tone, updated_at
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    data.get("full_name", "").strip(),
                    data.get("headline", "").strip(),
                    data.get("email", "").strip(),
                    data.get("phone", "").strip(),
                    data.get("location", "").strip(),
                    data.get("bio", "").strip(),
                    data.get("portfolio_url", "").strip(),
                    data.get("github_username", "").strip(),
                    data.get("linkedin_url", "").strip(),
                    data.get("skills_summary", "").strip(),
                    data.get("default_tone", "natural_direct"),
                    now,
                ),
            )
        row = cur.fetchone()
    return _format_profile(row)


def save_synced_context(field: str, value: str, extra_updates: dict | None = None) -> dict:
    if field == "github_synced_context":
        links_col, primary_col = "synced_github_links", "github_username"
    elif field == "portfolio_synced_context":
        links_col, primary_col = "synced_portfolio_links", "portfolio_url"
    else:
        raise ValueError("Invalid sync context field.")

    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    link_val = ((extra_updates or {}).get(primary_col) or "").strip()

    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT * FROM pitchflow_profile ORDER BY id ASC LIMIT 1")
        existing = cur.fetchone()

        items = _parse_json_list(existing.get(links_col)) if existing else []
        # Seed legacy single synced link if migrating from earlier row
        if existing and not items and existing.get(field):
            legacy_val = (existing.get(primary_col) or "").strip()
            if not legacy_val and field == "github_synced_context":
                m = re.search(r"GitHub Profile:\s*https?://github\.com/([A-Za-z0-9\-_]+)", existing[field])
                legacy_val = m.group(1).strip() if m else ""
            if not legacy_val and field == "portfolio_synced_context":
                m = re.search(r"Portfolio URL:\s*(https?://\S+)", existing[field])
                legacy_val = m.group(1).strip() if m else ""
            if legacy_val:
                items = [
                    {
                        "value": legacy_val,
                        "chars": len(existing[field]),
                        "synced_at": _iso(existing.get("last_synced_at")),
                        "context": existing[field],
                    }
                ]

        # Deduplicate: update in place if same normalized link already exists, otherwise append
        if link_val:
            norm = _norm_link(link_val)
            new_entry = {
                "value": link_val,
                "chars": len(value),
                "synced_at": now_iso,
                "context": value,
            }
            replaced = False
            for idx, it in enumerate(items):
                if _norm_link(str(it.get("value", ""))) == norm:
                    items[idx] = new_entry
                    replaced = True
                    break
            if not replaced:
                items.append(new_entry)

        combined_context = "\n\n---\n\n".join(
            [str(it.get("context", "")).strip() for it in items if it.get("context")]
        ) or value

        if not existing:
            cur.execute(
                f"""
                INSERT INTO pitchflow_profile ({field}, {primary_col}, {links_col}, last_synced_at, updated_at)
                VALUES (%s, %s, %s::jsonb, %s, %s)
                RETURNING *
                """,
                (combined_context, link_val, json.dumps(items), now, now),
            )
            row = cur.fetchone()
        else:
            cur.execute(
                f"""
                UPDATE pitchflow_profile
                SET {field} = %s,
                    {primary_col} = %s,
                    {links_col} = %s::jsonb,
                    last_synced_at = %s,
                    updated_at = %s
                WHERE id = %s
                RETURNING *
                """,
                (combined_context, link_val or existing.get(primary_col, ""), json.dumps(items), now, now, existing["id"]),
            )
            row = cur.fetchone()
    return _format_profile(row)


def clear_synced_context(source: str, link_value: str | None = None) -> dict:
    if source == "github":
        ctx_col, url_col, links_col = "github_synced_context", "github_username", "synced_github_links"
    elif source == "portfolio":
        ctx_col, url_col, links_col = "portfolio_synced_context", "portfolio_url", "synced_portfolio_links"
    else:
        raise ValueError("Invalid sync source. Use 'github' or 'portfolio'.")

    now = datetime.now(timezone.utc)
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT * FROM pitchflow_profile ORDER BY id ASC LIMIT 1")
        existing = cur.fetchone()
        if not existing:
            return get_profile()

        if link_value and link_value.strip():
            target_norm = _norm_link(link_value)
            items = [
                it for it in _parse_json_list(existing.get(links_col))
                if _norm_link(str(it.get("value", ""))) != target_norm
            ]
            combined = "\n\n---\n\n".join(
                [str(it.get("context", "")).strip() for it in items if it.get("context")]
            )
            next_primary = items[-1]["value"] if items else ""
        else:
            items = []
            combined = ""
            next_primary = ""

        cur.execute(
            f"""
            UPDATE pitchflow_profile
            SET {ctx_col} = %s,
                {url_col} = %s,
                {links_col} = %s::jsonb,
                updated_at = %s
            WHERE id = %s
            RETURNING *
            """,
            (combined, next_primary, json.dumps(items), now, existing["id"]),
        )
        row = cur.fetchone()
    return _format_profile(row)


def save_standout_angles(angles: list[str]) -> None:
    clean = [str(a).strip() for a in angles if str(a).strip()]
    now = datetime.now(timezone.utc)
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT id FROM pitchflow_profile ORDER BY id ASC LIMIT 1")
        existing = cur.fetchone()
        if existing:
            cur.execute(
                "UPDATE pitchflow_profile SET standout_angles = %s::jsonb, updated_at = %s WHERE id = %s",
                (json.dumps(clean), now, existing[0]),
            )
        else:
            cur.execute(
                "INSERT INTO pitchflow_profile (standout_angles, updated_at) VALUES (%s::jsonb, %s)",
                (json.dumps(clean), now),
            )


def list_documents(include_text: bool = False) -> list[dict]:
    cols = (
        "id, label, category, filename, content_type, file_size, is_default, created_at, "
        "LENGTH(extracted_text) AS extracted_chars"
    )
    if include_text:
        cols += ", extracted_text"
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(f"SELECT {cols} FROM pitchflow_documents ORDER BY is_default DESC, created_at DESC")
        rows = [dict(r) for r in cur.fetchall()]
    for r in rows:
        r["created_at"] = _iso(r.get("created_at"))
    return rows


def create_document(
    label: str,
    category: str,
    filename: str,
    content_type: str,
    extracted_text: str,
    file_bytes: bytes,
    is_default: bool = False,
) -> dict:
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        if is_default:
            cur.execute("UPDATE pitchflow_documents SET is_default = FALSE")
        else:
            cur.execute("SELECT COUNT(*) AS cnt FROM pitchflow_documents")
            if cur.fetchone()["cnt"] == 0:
                is_default = True
        cur.execute(
            """
            INSERT INTO pitchflow_documents (
                label, category, filename, content_type, file_size, extracted_text, file_bytes, is_default
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id, label, category, filename, content_type, file_size, is_default, created_at,
                      LENGTH(extracted_text) AS extracted_chars
            """,
            (
                label.strip(),
                category,
                filename,
                content_type or "application/pdf",
                len(file_bytes),
                extracted_text,
                psycopg2.Binary(file_bytes),
                is_default,
            ),
        )
        row = dict(cur.fetchone())
    row["created_at"] = _iso(row.get("created_at"))
    return row


def get_document_with_bytes(doc_id: int) -> dict | None:
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            """
            SELECT id, label, category, filename, content_type, file_size, extracted_text, file_bytes, is_default, created_at
            FROM pitchflow_documents
            WHERE id = %s
            """,
            (doc_id,),
        )
        row = cur.fetchone()
    if not row:
        return None
    d = dict(row)
    d["file_bytes"] = bytes(d["file_bytes"]) if d.get("file_bytes") is not None else b""
    d["created_at"] = _iso(d.get("created_at"))
    return d


def set_default_document(doc_id: int) -> dict | None:
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute("SELECT id FROM pitchflow_documents WHERE id = %s", (doc_id,))
        if not cur.fetchone():
            return None
        cur.execute("UPDATE pitchflow_documents SET is_default = FALSE")
        cur.execute(
            """
            UPDATE pitchflow_documents
            SET is_default = TRUE
            WHERE id = %s
            RETURNING id, label, category, filename, content_type, file_size, is_default, created_at,
                      LENGTH(extracted_text) AS extracted_chars
            """,
            (doc_id,),
        )
        row = dict(cur.fetchone())
    row["created_at"] = _iso(row.get("created_at"))
    return row


def delete_document(doc_id: int) -> bool:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM pitchflow_documents WHERE id = %s RETURNING id", (doc_id,))
        return cur.fetchone() is not None


def _format_pitch(row: dict) -> dict:
    d = dict(row)
    for k in ("created_at", "updated_at", "sent_at", "last_follow_up_at"):
        d[k] = _iso(d.get(k))
    for k in ("matching_highlights", "skill_gaps", "portal_answers"):
        val = d.get(k)
        if isinstance(val, str):
            try:
                d[k] = json.loads(val)
            except Exception:
                d[k] = []
        elif val is None:
            d[k] = []
    return d


def find_duplicate_pitches(
    company_name: str | None = None,
    recipient_email: str | None = None,
    exclude_pitch_id: int | None = None,
) -> list[dict]:
    clauses = []
    params: list = []
    if company_name and company_name.strip():
        clauses.append("LOWER(company_name) = LOWER(%s)")
        params.append(company_name.strip())
    if recipient_email and recipient_email.strip():
        clauses.append("LOWER(recipient_email) = LOWER(%s)")
        params.append(recipient_email.strip())
    if not clauses:
        return []
    where = f"({' OR '.join(clauses)})"
    if exclude_pitch_id is not None:
        where += " AND id != %s"
        params.append(exclude_pitch_id)

    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            f"""
            SELECT id, pitch_type, company_name, opportunity_title, recipient_email,
                   status, delivery_mode, created_at, sent_at
            FROM pitchflow_pitches
            WHERE {where}
            ORDER BY created_at DESC
            LIMIT 10
            """,
            params,
        )
        rows = [dict(r) for r in cur.fetchall()]
    for r in rows:
        r["created_at"] = _iso(r.get("created_at"))
        r["sent_at"] = _iso(r.get("sent_at"))
    return rows


def create_pitch(data: dict) -> dict:
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            """
            INSERT INTO pitchflow_pitches (
                pitch_type, tone, company_name, opportunity_title, recipient_email,
                source_url, raw_brief, match_score, matching_highlights, skill_gaps,
                recommended_doc_id, recommended_doc_reason, subject, email_body,
                portal_answers, status, delivery_mode, notes
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)
            RETURNING *
            """,
            (
                data.get("pitch_type", "job_application"),
                data.get("tone", "natural_direct"),
                data.get("company_name", "").strip(),
                data.get("opportunity_title", "").strip(),
                (data.get("recipient_email") or "").strip() or None,
                (data.get("source_url") or "").strip() or None,
                data.get("raw_brief", ""),
                int(data.get("match_score", 0)),
                json.dumps(data.get("matching_highlights", [])),
                json.dumps(data.get("skill_gaps", [])),
                data.get("recommended_doc_id"),
                data.get("recommended_doc_reason", ""),
                data.get("subject", "").strip(),
                data.get("email_body", "").strip(),
                json.dumps(data.get("portal_answers", [])),
                data.get("status", "drafted"),
                data.get("delivery_mode", "none"),
                data.get("notes", ""),
            ),
        )
        row = cur.fetchone()
    return _format_pitch(row)


def list_pitches(status: str | None = None, pitch_type: str | None = None) -> list[dict]:
    clauses = []
    params: list = []
    if status and status != "all":
        clauses.append("p.status = %s")
        params.append(status)
    if pitch_type and pitch_type != "all":
        clauses.append("p.pitch_type = %s")
        params.append(pitch_type)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            f"""
            SELECT p.*, d.label AS document_label, d.filename AS document_filename
            FROM pitchflow_pitches p
            LEFT JOIN pitchflow_documents d ON d.id = p.recommended_doc_id
            {where}
            ORDER BY p.created_at DESC
            """,
            params,
        )
        return [_format_pitch(r) for r in cur.fetchall()]


def get_pitch(pitch_id: int) -> dict | None:
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            """
            SELECT p.*, d.label AS document_label, d.filename AS document_filename
            FROM pitchflow_pitches p
            LEFT JOIN pitchflow_documents d ON d.id = p.recommended_doc_id
            WHERE p.id = %s
            """,
            (pitch_id,),
        )
        row = cur.fetchone()
    return _format_pitch(row) if row else None


def update_pitch(pitch_id: int, updates: dict) -> dict | None:
    allowed = {
        "company_name",
        "opportunity_title",
        "recipient_email",
        "recommended_doc_id",
        "subject",
        "email_body",
        "status",
        "delivery_mode",
        "notes",
        "sent_at",
        "follow_up_count",
        "last_follow_up_at",
    }
    sets = []
    params: list = []
    for k, v in updates.items():
        if k in allowed:
            sets.append(f"{k} = %s")
            params.append(v)
    if not sets:
        return get_pitch(pitch_id)
    sets.append("updated_at = %s")
    params.append(datetime.now(timezone.utc))
    params.append(pitch_id)
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            f"UPDATE pitchflow_pitches SET {', '.join(sets)} WHERE id = %s RETURNING id",
            params,
        )
        if not cur.fetchone():
            return None
    return get_pitch(pitch_id)


def delete_pitch(pitch_id: int) -> bool:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM pitchflow_pitches WHERE id = %s RETURNING id", (pitch_id,))
        return cur.fetchone() is not None


def get_analytics() -> dict:
    with get_conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            """
            SELECT
                COUNT(*)::INT AS total_pitches,
                COUNT(*) FILTER (WHERE status = 'drafted')::INT AS drafted_count,
                COUNT(*) FILTER (WHERE status = 'gmail_draft')::INT AS gmail_draft_count,
                COUNT(*) FILTER (WHERE status = 'sent')::INT AS sent_count,
                COUNT(*) FILTER (WHERE status = 'replied')::INT AS replied_count,
                COUNT(*) FILTER (WHERE status = 'won')::INT AS won_count,
                COUNT(*) FILTER (WHERE status = 'rejected')::INT AS rejected_count,
                COALESCE(ROUND(AVG(match_score))::INT, 0) AS avg_match_score,
                COUNT(*) FILTER (
                    WHERE status = 'sent'
                      AND sent_at IS NOT NULL
                      AND sent_at <= NOW() - INTERVAL '5 days'
                )::INT AS follow_ups_due
            FROM pitchflow_pitches
            """
        )
        stats = dict(cur.fetchone())
        cur.execute("SELECT COUNT(*)::INT AS total_docs FROM pitchflow_documents")
        stats["total_documents"] = cur.fetchone()["total_docs"]

    delivered = stats["sent_count"] + stats["replied_count"] + stats["won_count"] + stats["rejected_count"]
    positive = stats["replied_count"] + stats["won_count"]
    stats["response_rate"] = round((positive / delivered) * 100, 1) if delivered > 0 else 0.0
    return stats
