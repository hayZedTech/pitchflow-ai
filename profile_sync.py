import io
import os
import re
import html
import httpx
from pypdf import PdfReader


USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)


def extract_pdf_text(file_bytes: bytes) -> str:
    """Extract readable plain text from uploaded PDF bytes."""
    reader = PdfReader(io.BytesIO(file_bytes))
    pages = []
    for page in reader.pages:
        text = (page.extract_text() or "").strip()
        if text:
            pages.append(text)
    combined = "\n\n".join(pages).strip()
    return combined[:30000]


def _preserve_useful_links(fragment: str) -> str:
    """Keep mailto: emails and direct application URLs visible when stripping HTML tags."""

    def repl_mailto(m: re.Match) -> str:
        email = m.group(1).split("?")[0].strip()
        label = re.sub(r"<[^>]+>", "", m.group(2)).strip()
        if email and email.lower() not in label.lower():
            return f"{label} ({email})" if label else email
        return label or email

    def repl_apply(m: re.Match) -> str:
        href = m.group(1).strip()
        label = re.sub(r"<[^>]+>", "", m.group(2)).strip()
        if re.search(r"apply|career|ashby|greenhouse|lever|workable|bamboohr", href + " " + label, re.I):
            if href.startswith(("http://", "https://")) and href not in label:
                return f"{label} ({href})"
        return label

    out = re.sub(
        r'<a[^>]+href=["\']mailto:([^"\']+)["\'][^>]*>(.*?)</a>',
        repl_mailto,
        fragment,
        flags=re.I | re.S,
    )
    out = re.sub(
        r'<a[^>]+href=["\'](https?://[^"\']+)["\'][^>]*>(.*?)</a>',
        repl_apply,
        out,
        flags=re.I | re.S,
    )
    return out


def clean_html_to_text(raw_html: str, focus_main: bool = True) -> tuple[str, str]:
    """Strip boilerplate chrome (menus, dropdowns, scripts) and extract clean main content."""
    title_match = re.search(r"<title[^>]*>(.*?)</title>", raw_html, flags=re.IGNORECASE | re.DOTALL)
    title = html.unescape(re.sub(r"\s+", " ", title_match.group(1)).strip()) if title_match else ""

    if focus_main:
        strip_tags = "script|style|noscript|svg|head|footer|nav|header|aside|select|form|iframe"
    else:
        strip_tags = "script|style|noscript|svg|head|select|iframe"

    cleaned = re.sub(
        rf"<({strip_tags})[^>]*>.*?</\1>",
        " ",
        raw_html,
        flags=re.IGNORECASE | re.DOTALL,
    )

    focused = cleaned
    if focus_main:
        found_container = False
        for tag in ("article", "main"):
            m = re.search(rf"<{tag}[^>]*>(.*?)</{tag}>", cleaned, flags=re.IGNORECASE | re.DOTALL)
            if m and len(re.sub(r"<[^>]+>", "", m.group(1)).strip()) >= 250:
                focused = m.group(1)
                found_container = True
                break
        if not found_container:
            for m in re.finditer(r"<h1[^>]*>(.*?)</h1>", cleaned, flags=re.IGNORECASE | re.DOTALL):
                h1_text = re.sub(r"<[^>]+>", "", m.group(1)).strip()
                if len(h1_text) >= 10:
                    focused = cleaned[m.start():]
                    break

    focused = _preserve_useful_links(focused)
    focused = re.sub(r"<(br|p|div|li|h[1-6]|tr)[^>]*>", "\n", focused, flags=re.IGNORECASE)
    focused = re.sub(r"<[^>]+>", " ", focused)
    focused = html.unescape(focused)
    lines = [re.sub(r"[ \t\u00a0]+", " ", line).strip() for line in focused.splitlines()]
    non_empty = [line for line in lines if line]
    text = "\n".join(non_empty)

    if focus_main:
        trailing_cut_patterns = [
            r"Share this job\s*:",
            r"Comments\s*\(\d+\)",
            r"Post a Comment",
            r"Related Jobs",
            r"Similar Jobs",
        ]
        for pat in trailing_cut_patterns:
            m = re.search(pat, text, flags=re.IGNORECASE)
            if m and m.start() > 150:
                text = text[:m.start()].strip()
                break

    return title, text[:15000]


def _fetch_via_js_reader(normalized_url: str) -> dict | None:
    """Fallback for client-side rendered SPAs (React, Vite, Vue, modern job boards)."""
    reader_url = f"https://r.jina.ai/{normalized_url}"
    headers = {
        "User-Agent": "PitchFlow-AI",
        "Accept": "text/plain",
    }
    try:
        with httpx.Client(follow_redirects=True, timeout=25.0) as client:
            resp = client.get(reader_url, headers=headers)
        if resp.status_code != 200:
            return None
        raw = resp.text.strip()
        if len(raw) < 100:
            return None
        title = ""
        title_match = re.search(r"^Title:\s*(.+)$", raw, flags=re.MULTILINE)
        if title_match:
            title = title_match.group(1).strip()
        marker = "Markdown Content:"
        content = raw.split(marker, 1)[1].strip() if marker in raw else raw
        # Strip bulky markdown image tags so contact/footer sections are never pushed out by icon URLs
        content = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", content)
        content = re.sub(r"\n{3,}", "\n\n", content).strip()
        if len(content) < 80:
            return None
        return {
            "url": normalized_url,
            "title": title,
            "text": content[:20000],
            "chars": len(content[:20000]),
        }
    except Exception:
        return None


def fetch_url_text(url: str, focus_main: bool = True) -> dict:
    """Fetch a public job posting, company website, or portfolio URL and extract readable text."""
    normalized = url.strip()
    if not normalized.startswith(("http://", "https://")):
        normalized = "https://" + normalized

    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }
    direct_status = None
    with httpx.Client(follow_redirects=True, timeout=15.0) as client:
        try:
            resp = client.get(normalized, headers=headers)
            direct_status = resp.status_code
            if resp.status_code < 400:
                content_type = resp.headers.get("content-type", "").lower()
                if "application/pdf" in content_type:
                    text = extract_pdf_text(resp.content)
                    return {"url": str(resp.url), "title": "PDF Document", "text": text, "chars": len(text)}
                title, text = clean_html_to_text(resp.text, focus_main=focus_main)
                if len(text) >= 180:
                    return {"url": str(resp.url), "title": title, "text": text, "chars": len(text)}
        except httpx.HTTPError:
            pass

    # Fallback: render client-side JavaScript SPAs (React/Vite/Next/career portals)
    spa_result = _fetch_via_js_reader(normalized)
    if spa_result:
        return spa_result

    if direct_status and direct_status >= 400:
        raise ValueError(
            f"Could not read URL (HTTP {direct_status}). If this page requires a login (like LinkedIn), copy and paste the page text directly instead."
        )
    raise ValueError(
        "Very little readable text was found on that URL (it may be behind a login wall or bot protection). Please copy and paste the text directly."
    )


def sync_github_profile(username: str) -> dict:
    """Pull public profile and top repositories from GitHub REST API."""
    clean_user = username.strip().lstrip("@").replace("https://github.com/", "").strip("/")
    if not clean_user:
        raise ValueError("GitHub username is required.")

    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "PitchFlow-AI",
    }
    token = os.getenv("GITHUB_TOKEN", "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"

    with httpx.Client(timeout=15.0) as client:
        user_resp = client.get(f"https://api.github.com/users/{clean_user}", headers=headers)
        if user_resp.status_code == 404:
            raise ValueError(f"GitHub user '{clean_user}' was not found.")
        if user_resp.status_code >= 400:
            raise ValueError(f"GitHub API returned HTTP {user_resp.status_code}.")
        user_data = user_resp.json()

        repos_resp = client.get(
            f"https://api.github.com/users/{clean_user}/repos",
            params={"sort": "updated", "per_page": 20, "type": "owner"},
            headers=headers,
        )
        repos_data = repos_resp.json() if repos_resp.status_code == 200 else []

    own_repos = [r for r in repos_data if not r.get("fork")][:12]
    lines = [
        f"GitHub Profile: https://github.com/{clean_user}",
        f"Name: {user_data.get('name') or clean_user}",
    ]
    if user_data.get("bio"):
        lines.append(f"GitHub Bio: {user_data['bio']}")
    if user_data.get("location"):
        lines.append(f"Location: {user_data['location']}")
    if user_data.get("email"):
        lines.append(f"Email: {user_data['email']}")
    if user_data.get("blog"):
        lines.append(f"Website: {user_data['blog']}")
    lines.append(f"Public Repositories ({len(own_repos)} highlighted):")

    repo_summaries = []
    for r in own_repos:
        name = r.get("name", "")
        lang = r.get("language") or "Multi-stack"
        desc = (r.get("description") or "No description").strip()
        homepage = (r.get("homepage") or "").strip()
        html_url = r.get("html_url") or ""
        topics = r.get("topics") or []
        parts = [f"- {name} ({lang}): {desc}", f"Repo: {html_url}"]
        if homepage:
            parts.append(f"Live: {homepage}")
        if topics:
            parts.append(f"Topics: {', '.join(topics[:6])}")
        lines.append(" | ".join(parts))
        repo_summaries.append(
            {
                "name": name,
                "language": lang,
                "description": desc,
                "url": html_url,
                "homepage": homepage,
            }
        )

    context_text = "\n".join(lines)
    return {
        "username": clean_user,
        "repo_count": len(own_repos),
        "repos": repo_summaries,
        "context": context_text,
    }
