"""One-time helper: sign in to YouTube and print the refresh token for the GitHub secret.

Usage (on your own PC, any Python 3.9+, no extra packages):
    python automation/youtube_auth.py path/to/client_secret.json
or  python automation/youtube_auth.py            (then paste the client ID and secret)

It opens Google sign-in in your browser. Choose the account and the channel
(brand account) you upload to, then allow access. The script prints three values to
store as GitHub repository secrets: YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET and
YOUTUBE_REFRESH_TOKEN. Nothing is saved to disk.
"""
from __future__ import annotations

import base64
import hashlib
import http.server
import json
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

SCOPES = "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube"
AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN = "https://oauth2.googleapis.com/token"


def load_client() -> tuple[str, str]:
    if len(sys.argv) > 1:
        with open(sys.argv[1], encoding="utf-8") as fh:
            data = json.load(fh)
        c = data.get("installed") or data.get("web") or {}
        if not c.get("client_id"):
            sys.exit("That file has no client_id - download the OAuth client JSON (type: Desktop app).")
        return c["client_id"], c["client_secret"]
    cid = input("OAuth client ID: ").strip()
    secret = input("OAuth client secret: ").strip()
    return cid, secret


def main() -> None:
    client_id, client_secret = load_client()
    state = secrets.token_urlsafe(16)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    result: dict = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(self.path).query))
            if "code" not in q and "error" not in q:
                self.send_response(404)
                self.end_headers()
                return
            result.update(q)
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            ok = "code" in q and q.get("state") == state
            self.wfile.write(("<h2>Done - you can close this tab and go back to the terminal.</h2>" if ok
                              else f"<h2>Sign-in failed: {q.get('error', 'state mismatch')}</h2>").encode())

        def log_message(self, *_args):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    redirect = f"http://127.0.0.1:{server.server_port}"
    url = AUTH + "?" + urllib.parse.urlencode({
        "client_id": client_id, "redirect_uri": redirect, "response_type": "code", "scope": SCOPES,
        "access_type": "offline", "prompt": "consent", "state": state,
        "code_challenge": challenge, "code_challenge_method": "S256",
    })
    print("\nOpening Google sign-in in your browser. If it does not open, copy this link:\n\n" + url + "\n")
    webbrowser.open(url)
    while not result:  # stray requests (e.g. favicon) are answered with 404 and ignored
        server.handle_request()
    server.server_close()

    if result.get("state") != state or "code" not in result:
        sys.exit(f"Sign-in failed: {result.get('error', 'unexpected response')}")
    body = urllib.parse.urlencode({
        "code": result["code"], "client_id": client_id, "client_secret": client_secret,
        "redirect_uri": redirect, "grant_type": "authorization_code", "code_verifier": verifier,
    }).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(TOKEN, data=body), timeout=60) as resp:
            tok = json.load(resp)
    except urllib.error.HTTPError as exc:
        sys.exit(f"Token exchange failed: {exc.read().decode(errors='replace')}")
    refresh = tok.get("refresh_token")
    if not refresh:
        sys.exit("Google did not return a refresh token. Remove the app's access at "
                 "https://myaccount.google.com/permissions and run this again.")

    req = urllib.request.Request("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
                                 headers={"Authorization": f"Bearer {tok['access_token']}"})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            items = json.load(resp).get("items") or []
    except urllib.error.HTTPError:
        items = []
    for ch in items:
        print(f"Signed in as channel: {ch['snippet']['title']}  (id {ch['id']})")
    if not items:
        print("Warning: this Google account has no YouTube channel - sign in again and pick the channel's account.")

    print("\nAdd these as GitHub repository secrets (Settings -> Secrets and variables -> Actions):\n")
    print(f"YOUTUBE_CLIENT_ID      = {client_id}")
    print(f"YOUTUBE_CLIENT_SECRET  = {client_secret}")
    print(f"YOUTUBE_REFRESH_TOKEN  = {refresh}\n")
    print("Check that the channel id above matches \"channelId\" in automation/config.json.")


if __name__ == "__main__":
    main()
