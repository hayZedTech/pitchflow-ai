import os
import imaplib
import smtplib
import time
from abc import ABC, abstractmethod
from email.message import EmailMessage
from email.utils import formataddr
from dotenv import load_dotenv

load_dotenv()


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

    def test_connection(self) -> dict:
        self._require_configured()
        smtp_ok = False
        imap_ok = False
        drafts_folder = ""

        if self.smtp_port == 465:
            with smtplib.SMTP_SSL(self.smtp_host, self.smtp_port, timeout=15) as server:
                server.login(self.email_address, self.app_password)
                smtp_ok = True
        else:
            with smtplib.SMTP(self.smtp_host, self.smtp_port, timeout=15) as server:
                server.starttls()
                server.login(self.email_address, self.app_password)
                smtp_ok = True

        with imaplib.IMAP4_SSL(self.imap_host, self.imap_port, timeout=15) as imap:
            imap.login(self.email_address, self.app_password)
            drafts_folder = self._find_drafts_mailbox(imap)
            imap_ok = True

        return {
            "ok": smtp_ok and imap_ok,
            "smtp_ok": smtp_ok,
            "imap_ok": imap_ok,
            "drafts_folder": drafts_folder,
            "email_address": self.email_address,
            "message": f"Connected to SMTP and IMAP cleanly. Drafts folder detected: {drafts_folder}.",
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

        with imaplib.IMAP4_SSL(self.imap_host, self.imap_port, timeout=20) as imap:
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

        if self.smtp_port == 465:
            with smtplib.SMTP_SSL(self.smtp_host, self.smtp_port, timeout=20) as server:
                server.login(self.email_address, self.app_password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(self.smtp_host, self.smtp_port, timeout=20) as server:
                server.starttls()
                server.login(self.email_address, self.app_password)
                server.send_message(msg)

        return {
            "mode": "smtp_sent",
            "to_email": to_email.strip(),
            "attached_filename": attachment_filename,
            "message": f"Email sent to {to_email.strip()} with {attachment_filename}."
            if attachment_filename
            else f"Email sent to {to_email.strip()}.",
        }


def get_email_provider() -> BaseEmailProvider:
    provider_name = os.getenv("EMAIL_PROVIDER", "smtp_imap").strip().lower()
    if provider_name == "smtp_imap":
        return SmtpImapEmailProvider()
    return SmtpImapEmailProvider()
