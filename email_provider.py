import base64
import os
import imaplib
import smtplib
import socket
import ssl
import time
from abc import ABC, abstractmethod
from email.message import EmailMessage
from email.utils import formataddr
import httpx
from dotenv import load_dotenv

load_dotenv()


def _connect_ipv4_socket(host: str, port: int, timeout: float | None = 20) -> socket.socket:
    """Resolve IPv4 first so cloud containers without IPv6 routing (like Render) never hit Errno 101."""
    infos = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)
    last_err: Exception | None = None
    for family, socktype, proto, _canon, sockaddr in infos:
        sock = socket.socket(family, socktype, proto)
        if timeout is not None:
            sock.settimeout(timeout)
        try:
            sock.connect(sockaddr)
            return sock
        except OSError as exc:
            sock.close()
            last_err = exc
    raise last_err or OSError(f"Could not connect to {host}:{port} over IPv4")


class _IPv4SMTP_SSL(smtplib.SMTP_SSL):
    def _get_socket(self, host, port, timeout):
        raw = _connect_ipv4_socket(host, port, timeout)
        return self.context.wrap_socket(raw, server_hostname=host)


class _IPv4SMTP(smtplib.SMTP):
    def _get_socket(self, host, port, timeout):
        return _connect_ipv4_socket(host, port, timeout)


class _IPv4IMAP4_SSL(imaplib.IMAP4_SSL):
    def _create_socket(self, timeout):
        raw = _connect_ipv4_socket(self.host, self.port, timeout)
        return self.ssl_context.wrap_socket(raw, server_hostname=self.host)


class EmailConfigError(RuntimeError):
    """Raised when required email provider credentials are missing or invalid."""


class BaseEmailProvider(ABC):
    """Strategy interface so SMTP/IMAP (v1) and Gmail OAuth 2.0 (v2) share one contract."""

    @abstractmethod
    def get_status(self) -> dict:
        raise NotImplementedError

    @abstractmethod
    def test_connection(self) -> dict:
        raise NotImplementedError

    @abstractmethod
    def save_draft(
        self,
        to_email: str,
        subject: str,
        body: str,
        attachment_filename: str | None = None,
        attachment_bytes: bytes | None = None,
        attachment_mime: str = "application/pdf",
    ) -> dict:
        raise NotImplementedError

    @abstractmethod
    def send_email(
        self,
        to_email: str,
        subject: str,
        body: str,
        attachment_filename: str | None = None,
        attachment_bytes: bytes | None = None,
        attachment_mime: str = "application/pdf",
    ) -> dict:
        raise NotImplementedError


def mask_email(addr: str) -> str:
    if not addr or "@" not in addr:
        return ""
    local, domain = addr.split("@", 1)
    if len(local) <= 2:
        return f"{local[0]}***@{domain}"
    return f"{local[:2]}***{local[-1]}@{domain}"


def build_mime_message(
    from_email: str,
    sender_name: str,
    to_email: str,
    subject: str,
    body: str,
    attachment_filename: str | None = None,
    attachment_bytes: bytes | None = None,
    attachment_mime: str = "application/pdf",
) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = formataddr((sender_name, from_email)) if sender_name else from_email
    msg["To"] = to_email.strip()
    msg["Subject"] = subject.strip()
    msg.set_content(body.strip())

    if attachment_filename and attachment_bytes:
        maintype, subtype = ("application", "pdf")
        if attachment_mime and "/" in attachment_mime:
            maintype, subtype = attachment_mime.split("/", 1)
        msg.add_attachment(
            attachment_bytes,
            maintype=maintype,
            subtype=subtype,
            filename=attachment_filename,
        )
    return msg


class SmtpImapEmailProvider(BaseEmailProvider):
    """Gmail / Outlook / Custom SMTP + IMAP provider using an App Password."""

    def __init__(self):
        self.email_address = os.getenv("EMAIL_ADDRESS", "").strip()
        self.app_password = os.getenv("EMAIL_APP_PASSWORD", "").replace(" ", "").strip()
        self.sender_name = os.getenv("EMAIL_SENDER_NAME", "").strip()
        self.smtp_host = os.getenv("SMTP_HOST", "smtp.gmail.com").strip()
        self.smtp_port = int(os.getenv("SMTP_PORT", "465"))
        self.imap_host = os.getenv("IMAP_HOST", "imap.gmail.com").strip()
        self.imap_port = int(os.getenv("IMAP_PORT", "993"))

    def is_configured(self) -> bool:
        return bool(self.email_address and self.app_password)

    def _require_configured(self) -> None:
        if not self.is_configured():
            raise EmailConfigError(
                "Email credentials are not configured yet. Add EMAIL_ADDRESS and EMAIL_APP_PASSWORD to your backend .env file (see the Email Setup tab)."
            )

    def _find_drafts_mailbox(self, imap: imaplib.IMAP4_SSL) -> str:
        status, mailboxes = imap.list()
        if status == "OK" and mailboxes:
            decoded = [m.decode("utf-8", errors="ignore") for m in mailboxes if isinstance(m, bytes)]
            for line in decoded:
                if "\\Drafts" in line:
                    parts = line.rsplit('"', 2)
                    if len(parts) >= 2 and parts[-2].strip():
                        return parts[-2].strip()
            for candidate in ("[Gmail]/Drafts", "[Google Mail]/Drafts", "Drafts"):
                for line in decoded:
                    if candidate.lower() in line.lower():
                        return candidate
        return "[Gmail]/Drafts" if "gmail" in self.imap_host.lower() else "Drafts"

    def get_status(self) -> dict:
        return {
            "provider": "smtp_imap",
            "configured": self.is_configured(),
            "email_address": self.email_address if self.is_configured() else "",
            "masked_email": mask_email(self.email_address) if self.is_configured() else "",
            "sender_name": self.sender_name,
            "smtp_host": self.smtp_host,
            "smtp_port": self.smtp_port,
            "imap_host": self.imap_host,
            "imap_port": self.imap_port,
        }

    def _smtp_login_and_run(self, action_fn, timeout: int = 20) -> int:
        """Connect to SMTP over IPv4 with automatic 465 -> 587 fallback."""
        ports_to_try = [self.smtp_port]
        if self.smtp_port == 465:
            ports_to_try.append(587)
        elif self.smtp_port == 587:
            ports_to_try.append(465)

        ctx = ssl.create_default_context()
        last_err: Exception | None = None
        for port in ports_to_try:
            try:
                if port == 465:
                    with _IPv4SMTP_SSL(self.smtp_host, port, timeout=timeout, context=ctx) as server:
                        server.login(self.email_address, self.app_password)
                        action_fn(server)
                else:
                    with _IPv4SMTP(self.smtp_host, port, timeout=timeout) as server:
                        server.ehlo()
                        server.starttls(context=ctx)
                        server.ehlo()
                        server.login(self.email_address, self.app_password)
                        action_fn(server)
                return port
            except (OSError, TimeoutError, smtplib.SMTPConnectError) as exc:
                last_err = exc
                continue

        raise RuntimeError(
            f"Outbound SMTP ports (465/587) are unreachable from this server ({last_err}). "
            "Some free cloud hosts (including Render Free Tier) block outbound SMTP ports. "
            "Use 'Save to Gmail Drafts' (IMAP 993) or run PitchFlow locally for direct SMTP sending."
        ) from last_err

    def test_connection(self) -> dict:
        self._require_configured()
        smtp_ok = False
        smtp_note = ""
        imap_ok = False
        drafts_folder = ""

        try:
            used_port = self._smtp_login_and_run(lambda _srv: None, timeout=12)
            smtp_ok = True
            smtp_note = f"SMTP OK (port {used_port})"
        except Exception as exc:
            smtp_note = str(exc)

        ctx = ssl.create_default_context()
        with _IPv4IMAP4_SSL(self.imap_host, self.imap_port, ssl_context=ctx, timeout=15) as imap:
            imap.login(self.email_address, self.app_password)
            drafts_folder = self._find_drafts_mailbox(imap)
            imap_ok = True

        msg = (
            f"Connected to SMTP and IMAP cleanly. Drafts folder detected: {drafts_folder}."
            if smtp_ok
            else f"IMAP Drafts connected ({drafts_folder}), but outbound SMTP is blocked by this cloud host. Use 'Save to Gmail Drafts' here."
        )
        return {
            "ok": smtp_ok or imap_ok,
            "smtp_ok": smtp_ok,
            "imap_ok": imap_ok,
            "drafts_folder": drafts_folder,
            "email_address": self.email_address,
            "smtp_note": smtp_note,
            "message": msg,
        }

    def save_draft(
        self,
        to_email: str,
        subject: str,
        body: str,
        attachment_filename: str | None = None,
        attachment_bytes: bytes | None = None,
        attachment_mime: str = "application/pdf",
    ) -> dict:
        self._require_configured()
        if not to_email or not to_email.strip():
            raise ValueError("Recipient email is required to save a draft.")

        msg = build_mime_message(
            from_email=self.email_address,
            sender_name=self.sender_name,
            to_email=to_email,
            subject=subject,
            body=body,
            attachment_filename=attachment_filename,
            attachment_bytes=attachment_bytes,
            attachment_mime=attachment_mime,
        )

        ctx = ssl.create_default_context()
        with _IPv4IMAP4_SSL(self.imap_host, self.imap_port, ssl_context=ctx, timeout=20) as imap:
            imap.login(self.email_address, self.app_password)
            drafts_folder = self._find_drafts_mailbox(imap)
            quoted_folder = f'"{drafts_folder}"' if " " in drafts_folder else drafts_folder
            status, _ = imap.append(
                quoted_folder,
                "(\\Draft)",
                imaplib.Time2Internaldate(time.time()),
                msg.as_bytes(),
            )
            if status != "OK":
                raise RuntimeError(f"IMAP server rejected draft upload to {drafts_folder}.")

        return {
            "mode": "gmail_draft",
            "folder": drafts_folder,
            "to_email": to_email.strip(),
            "attached_filename": attachment_filename,
            "message": f"Saved to {drafts_folder} with attachment." if attachment_filename else f"Saved to {drafts_folder}.",
        }

    def send_email(
        self,
        to_email: str,
        subject: str,
        body: str,
        attachment_filename: str | None = None,
        attachment_bytes: bytes | None = None,
        attachment_mime: str = "application/pdf",
    ) -> dict:
        self._require_configured()
        if not to_email or not to_email.strip():
            raise ValueError("Recipient email is required to send an email.")

        msg = build_mime_message(
            from_email=self.email_address,
            sender_name=self.sender_name,
            to_email=to_email,
            subject=subject,
            body=body,
            attachment_filename=attachment_filename,
            attachment_bytes=attachment_bytes,
            attachment_mime=attachment_mime,
        )

        self._smtp_login_and_run(lambda server: server.send_message(msg), timeout=20)

        return {
            "mode": "smtp_sent",
            "to_email": to_email.strip(),
            "attached_filename": attachment_filename,
            "message": f"Email sent to {to_email.strip()} with {attachment_filename}."
            if attachment_filename
            else f"Email sent to {to_email.strip()}.",
        }


class GmailApiEmailProvider(BaseEmailProvider):
    """Gmail REST API over HTTPS (port 443) using an OAuth 2.0 refresh token.

    Works on all cloud hosts (including Render Free Tier where SMTP ports 465/587 are blocked).
    """

    TOKEN_URL = "https://oauth2.googleapis.com/token"
    GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1/users/me"

    def __init__(self):
        self.client_id = os.getenv("GMAIL_CLIENT_ID", "").strip()
        self.client_secret = os.getenv("GMAIL_CLIENT_SECRET", "").strip()
        self.refresh_token = os.getenv("GMAIL_REFRESH_TOKEN", "").strip()
        self.email_address = os.getenv("EMAIL_ADDRESS", "").strip()
        self.sender_name = os.getenv("EMAIL_SENDER_NAME", "").strip()
        self._cached_token: str | None = None
        self._token_expires_at: float = 0.0

    def is_configured(self) -> bool:
        return bool(self.client_id and self.client_secret and self.refresh_token)

    def _require_configured(self) -> None:
        if not self.is_configured():
            raise EmailConfigError(
                "Gmail API credentials are not configured. Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, and GMAIL_REFRESH_TOKEN."
            )

    def _get_access_token(self) -> str:
        self._require_configured()
        now = time.time()
        if self._cached_token and now < self._token_expires_at - 60:
            return self._cached_token

        with httpx.Client(timeout=20.0) as client:
            resp = client.post(
                self.TOKEN_URL,
                data={
                    "client_id": self.client_id,
                    "client_secret": self.client_secret,
                    "refresh_token": self.refresh_token,
                    "grant_type": "refresh_token",
                },
            )
        if resp.status_code != 200:
            err_text = resp.text[:300]
            if "invalid_grant" in err_text:
                raise RuntimeError(
                    "Gmail refresh token is expired or revoked (invalid_grant). "
                    "Make sure your Google Cloud OAuth Consent Screen is set to 'In Production' and re-run scripts/get_gmail_token.py."
                )
            raise RuntimeError(f"Gmail OAuth token refresh failed ({resp.status_code}): {err_text}")

        data = resp.json()
        token = data.get("access_token", "")
        if not token:
            raise RuntimeError("Gmail OAuth token response did not include an access_token.")
        expires_in = int(data.get("expires_in", 3500))
        self._cached_token = token
        self._token_expires_at = now + expires_in
        return token

    def _resolve_sender_email(self, access_token: str) -> str:
        if self.email_address:
            return self.email_address
        with httpx.Client(timeout=15.0) as client:
            resp = client.get(
                f"{self.GMAIL_API_BASE}/profile",
                headers={"Authorization": f"Bearer {access_token}"},
            )
        if resp.status_code == 200:
            addr = resp.json().get("emailAddress", "").strip()
            if addr:
                self.email_address = addr
                return addr
        return "me"

    def get_status(self) -> dict:
        return {
            "provider": "gmail_api",
            "configured": self.is_configured(),
            "email_address": self.email_address if self.is_configured() else "",
            "masked_email": mask_email(self.email_address) if self.is_configured() else "",
            "sender_name": self.sender_name,
            "smtp_host": "gmail.googleapis.com (HTTPS)",
            "smtp_port": 443,
            "imap_host": "gmail.googleapis.com (HTTPS)",
            "imap_port": 443,
        }

    def test_connection(self) -> dict:
        access_token = self._get_access_token()
        with httpx.Client(timeout=15.0) as client:
            resp = client.get(
                f"{self.GMAIL_API_BASE}/profile",
                headers={"Authorization": f"Bearer {access_token}"},
            )
        if resp.status_code != 200:
            raise RuntimeError(f"Gmail API profile check failed ({resp.status_code}): {resp.text[:300]}")
        profile_email = resp.json().get("emailAddress", self.email_address or "Gmail Account")
        self.email_address = profile_email
        return {
            "ok": True,
            "smtp_ok": True,
            "imap_ok": True,
            "drafts_folder": "Gmail Drafts (HTTPS API)",
            "email_address": profile_email,
            "message": f"Connected to Gmail API over HTTPS (port 443) as {profile_email}. Both Send Now and Save to Gmail Drafts are ready.",
        }

    def save_draft(
        self,
        to_email: str,
        subject: str,
        body: str,
        attachment_filename: str | None = None,
        attachment_bytes: bytes | None = None,
        attachment_mime: str = "application/pdf",
    ) -> dict:
        if not to_email or not to_email.strip():
            raise ValueError("Recipient email is required to save a draft.")
        access_token = self._get_access_token()
        from_email = self._resolve_sender_email(access_token)
        msg = build_mime_message(
            from_email=from_email,
            sender_name=self.sender_name,
            to_email=to_email,
            subject=subject,
            body=body,
            attachment_filename=attachment_filename,
            attachment_bytes=attachment_bytes,
            attachment_mime=attachment_mime,
        )
        raw_b64 = base64.urlsafe_b64encode(msg.as_bytes()).decode("ascii")
        with httpx.Client(timeout=25.0) as client:
            resp = client.post(
                f"{self.GMAIL_API_BASE}/drafts",
                headers={"Authorization": f"Bearer {access_token}"},
                json={"message": {"raw": raw_b64}},
            )
        if resp.status_code not in (200, 201):
            raise RuntimeError(f"Gmail API draft creation failed ({resp.status_code}): {resp.text[:300]}")
        draft_id = resp.json().get("id", "")
        return {
            "mode": "gmail_draft",
            "folder": "Gmail Drafts (HTTPS API)",
            "draft_id": draft_id,
            "to_email": to_email.strip(),
            "attached_filename": attachment_filename,
            "message": f"Saved to Gmail Drafts with {attachment_filename}."
            if attachment_filename
            else "Saved to Gmail Drafts.",
        }

    def send_email(
        self,
        to_email: str,
        subject: str,
        body: str,
        attachment_filename: str | None = None,
        attachment_bytes: bytes | None = None,
        attachment_mime: str = "application/pdf",
    ) -> dict:
        if not to_email or not to_email.strip():
            raise ValueError("Recipient email is required to send an email.")
        access_token = self._get_access_token()
        from_email = self._resolve_sender_email(access_token)
        msg = build_mime_message(
            from_email=from_email,
            sender_name=self.sender_name,
            to_email=to_email,
            subject=subject,
            body=body,
            attachment_filename=attachment_filename,
            attachment_bytes=attachment_bytes,
            attachment_mime=attachment_mime,
        )
        raw_b64 = base64.urlsafe_b64encode(msg.as_bytes()).decode("ascii")
        with httpx.Client(timeout=25.0) as client:
            resp = client.post(
                f"{self.GMAIL_API_BASE}/messages/send",
                headers={"Authorization": f"Bearer {access_token}"},
                json={"raw": raw_b64},
            )
        if resp.status_code not in (200, 201):
            raise RuntimeError(f"Gmail API send failed ({resp.status_code}): {resp.text[:300]}")
        msg_id = resp.json().get("id", "")
        return {
            "mode": "gmail_api_sent",
            "message_id": msg_id,
            "to_email": to_email.strip(),
            "attached_filename": attachment_filename,
            "message": f"Email sent via Gmail API to {to_email.strip()} with {attachment_filename}."
            if attachment_filename
            else f"Email sent via Gmail API to {to_email.strip()}.",
        }


def get_email_provider() -> BaseEmailProvider:
    provider_name = os.getenv("EMAIL_PROVIDER", "auto").strip().lower()
    if provider_name == "gmail_api":
        return GmailApiEmailProvider()
    if provider_name == "smtp_imap":
        return SmtpImapEmailProvider()

    # Auto-detect: prefer Gmail API over HTTPS (works on Render Free Tier) when configured
    gmail_api = GmailApiEmailProvider()
    if gmail_api.is_configured():
        return gmail_api
    return SmtpImapEmailProvider()
