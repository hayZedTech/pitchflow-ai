"""One-time helper to generate a Gmail API OAuth 2.0 refresh token for PitchFlow AI.

Usage (from E:\pitchflow-ai):
    .\venv\Scripts\python.exe scripts\get_gmail_token.py

Requires only Python standard library + httpx (already in requirements.txt).
"""

import http.server
import os
import socketserver
import sys
import urllib.parse
import webbrowser
import httpx
from dotenv import load_dotenv

load_dotenv()

REDIRECT_PORT = 8765
REDIRECT_URI = f"http://127.0.0.1:{REDIRECT_PORT}"
SCOPE = "https://www.googleapis.com/auth/gmail.compose"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
PROFILE_URL = "https://gmail.googleapis.com/gmail/v1/users/me/profile"


def main() -> None:
    print("\n=== PitchFlow AI: Gmail API Refresh Token Setup ===\n")

    client_id = os.getenv("GMAIL_CLIENT_ID", "").strip()
    if not client_id:
        client_id = input("Paste your Google OAuth Client ID: ").strip()

    client_secret = os.getenv("GMAIL_CLIENT_SECRET", "").strip()
    if not client_secret:
        client_secret = input("Paste your Google OAuth Client Secret: ").strip()

    if not client_id or not client_secret:
        print("Error: Both Client ID and Client Secret are required.")
        sys.exit(1)

    auth_result: dict[str, str | None] = {"code": None, "error": None}

    class CallbackHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            params = urllib.parse.parse_qs(parsed.query)
            if "error" in params:
                auth_result["error"] = params["error"][0]
                body = "<h2>Authorization cancelled or failed. You can close this tab.</h2>"
            elif "code" in params:
                auth_result["code"] = params["code"][0]
                body = (
                    "<h2 style='font-family:sans-serif;color:#059669;'>"
                    "Gmail API authorized! You can close this tab and return to your terminal."
                    "</h2>"
                )
            else:
                body = "<h2>Waiting for Google OAuth callback...</h2>"

            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(body.encode("utf-8"))

        def log_message(self, format, *args):
            return  # keep terminal output clean

    params = {
        "client_id": client_id,
        "redirect_uri": REDIRECT_URI,
        "response_type": "code",
        "scope": SCOPE,
        "access_type": "offline",
        "prompt": "consent",
    }
    url = f"{AUTH_URL}?{urllib.parse.urlencode(params)}"

    print("1. Opening Google sign-in in your browser...")
    print("   If it says 'Google hasn't verified this app', click 'Advanced' -> 'Go to PitchFlow AI (unsafe)'.")
    print(f"\n   If the browser does not open automatically, copy this URL:\n   {url}\n")

    with socketserver.TCPServer(("127.0.0.1", REDIRECT_PORT), CallbackHandler) as httpd:
        webbrowser.open(url)
        while auth_result["code"] is None and auth_result["error"] is None:
            httpd.handle_request()

    if auth_result["error"]:
        print(f"Authorization failed: {auth_result['error']}")
        sys.exit(1)

    code = auth_result["code"]
    print("2. Exchanging authorization code for refresh token...")

    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            TOKEN_URL,
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": REDIRECT_URI,
                "grant_type": "authorization_code",
            },
        )

    if resp.status_code != 200:
        print(f"Token exchange failed ({resp.status_code}): {resp.text}")
        sys.exit(1)

    data = resp.json()
    refresh_token = data.get("refresh_token", "").strip()
    access_token = data.get("access_token", "").strip()

    if not refresh_token:
        print("Error: Google did not return a refresh_token. Try revoking app access in your Google Account and running again.")
        sys.exit(1)

    # Verify live Gmail API access immediately
    email_addr = ""
    if access_token:
        with httpx.Client(timeout=15.0) as client:
            prof = client.get(PROFILE_URL, headers={"Authorization": f"Bearer {access_token}"})
        if prof.status_code == 200:
            email_addr = prof.json().get("emailAddress", "")

    print("\n=== SUCCESS! Gmail API Connected ===")
    if email_addr:
        print(f"Verified Gmail Account: {email_addr}")

    print("\nAdd these 3 Environment Variables to Render (and your local .env if desired):\n")
    print(f"GMAIL_CLIENT_ID={client_id}")
    print(f"GMAIL_CLIENT_SECRET={client_secret}")
    print(f"GMAIL_REFRESH_TOKEN={refresh_token}")
    print("\nPitchFlow will automatically detect these and send/save drafts over HTTPS (port 443).\n")


if __name__ == "__main__":
    main()
