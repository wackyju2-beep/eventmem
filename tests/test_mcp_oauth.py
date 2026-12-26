#!/usr/bin/env python3
"""OAuth 2.0 and hardening tests for the eventmem MCP adapter."""

from __future__ import annotations

import base64
import contextlib
import hashlib
import io
import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
ADAPTER_SRC = ROOT / "adapters" / "mcp" / "src"
if str(ADAPTER_SRC) not in sys.path:
    sys.path.insert(0, str(ADAPTER_SRC))

try:
    import httpx
    import mcp  # noqa: F401
    from starlette.testclient import TestClient
except ImportError:
    HAVE_MCP = False
else:
    HAVE_MCP = True
    from eventmem_mcp.config import ConfigError, Settings
    from eventmem_mcp.daemon import DaemonClient
    from eventmem_mcp.http import build_http_app
    from eventmem_mcp.oauth import (
        OAuthProvider,
        create_oauth_config,
        load_oauth_config,
        write_oauth_config,
    )
    from eventmem_mcp.oauth_init import oauth_init_main
    from eventmem_mcp.tools import build_server

SKIP_REASON = "install adapter extras: uv pip install -e adapters/mcp"
BASE_URL = "http://127.0.0.1:9137"
REDIRECT = "http://127.0.0.1:9999/callback"
PASSWORD = "correct horse battery"
INITIALIZE = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "eventmem-oauth-test", "version": "1"},
    },
}


@unittest.skipUnless(HAVE_MCP, SKIP_REASON)
class OAuthConfigTests(unittest.TestCase):
    def test_oauth_init_hashes_password_and_writes_0600(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "config" / "mcp-oauth.json"
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                code = oauth_init_main(
                    [
                        "--config",
                        str(target),
                        "--public-url",
                        BASE_URL,
                        "--redirect-uri",
                        REDIRECT,
                        "--password",
                        PASSWORD,
                    ]
                )
            self.assertEqual(code, 0)
            self.assertTrue(target.is_file())
            raw = target.read_text(encoding="utf-8")
            self.assertNotIn(PASSWORD, raw)
            data = json.loads(raw)
            self.assertNotIn(PASSWORD, json.dumps(data))
            self.assertEqual(data["password"]["algorithm"], "scrypt")
            self.assertIn("client_secret", data)
            if os.name != "nt":
                self.assertEqual(target.stat().st_mode & 0o777, 0o600)
            loaded = load_oauth_config(target)
            self.assertTrue(loaded.password.verify(PASSWORD))
            self.assertFalse(loaded.password.verify("wrong-password"))
            self.assertIn(loaded.client_secret, output.getvalue())

    def test_oauth_init_refuses_to_overwrite_without_force(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "oauth.json"
            args = [
                "--config",
                str(target),
                "--public-url",
                BASE_URL,
                "--redirect-uri",
                REDIRECT,
                "--password",
                PASSWORD,
            ]
            self.assertEqual(oauth_init_main(args), 0)
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(oauth_init_main(args), 2)
            self.assertEqual(oauth_init_main([*args, "--force"]), 0)

    def test_redirect_uri_and_public_url_are_strict(self):
        with self.assertRaises(ConfigError):
            create_oauth_config(
                public_url=BASE_URL,
                redirect_uris=["https://*.example.com/callback"],
                password=PASSWORD,
            )
        with self.assertRaises(ConfigError):
            create_oauth_config(
                public_url=BASE_URL,
                redirect_uris=["http://evil.example.com/callback"],
                password=PASSWORD,
            )
        with self.assertRaises(ConfigError):
            create_oauth_config(
                public_url="http://example.com",
                redirect_uris=[REDIRECT],
                password=PASSWORD,
            )
        with self.assertRaises(ConfigError):
            create_oauth_config(
                public_url=BASE_URL,
                redirect_uris=[REDIRECT],
                password="short",
            )


@unittest.skipUnless(HAVE_MCP, SKIP_REASON)
class OAuthFlowTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.config_path = self.dir / "oauth.json"
        self.state_path = self.dir / "state.json"
        self.config = create_oauth_config(
            public_url=BASE_URL,
            redirect_uris=[REDIRECT],
            password=PASSWORD,
        )
        write_oauth_config(self.config_path, self.config)
        self.now = [1_700_000_000.0]
        self.settings = Settings(
            transport="streamable-http",
            auth_mode="oauth",
            public_url=BASE_URL,
            oauth_config=str(self.config_path),
            oauth_state=str(self.state_path),
            allowed_hosts=("*.ts.net",),
            allowed_origins=("https://*.ts.net",),
        )
        self.provider = self._provider()
        self.app = self._app(self.provider, self.settings)
        self.client = TestClient(self.app, base_url=BASE_URL)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.verifier = "v" * 64
        self.challenge = (
            base64.urlsafe_b64encode(hashlib.sha256(self.verifier.encode("ascii")).digest())
            .rstrip(b"=")
            .decode("ascii")
        )

    def _provider(self) -> OAuthProvider:
        return OAuthProvider(
            self.config,
            self.state_path,
            read_only=False,
            mcp_path=self.settings.http_path,
            clock=lambda: self.now[0],
        )

    def _app(self, provider: OAuthProvider, settings: Settings):
        server = build_server(
            settings,
            DaemonClient(
                "http://daemon.test",
                timeout=0.5,
                transport=httpx.MockTransport(self._daemon),
            ),
        )
        return build_http_app(server, settings, oauth_provider=provider)

    @staticmethod
    def _daemon(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "status": "ok",
                "service": "eventmem-daemon",
                "api": 1,
                "schema": 27,
                "db_id": "test-db",
            },
        )

    def _authorize_get(self, **overrides):
        params = {
            "response_type": "code",
            "client_id": self.config.client_id,
            "redirect_uri": REDIRECT,
            "state": "state-123",
            "code_challenge": self.challenge,
            "code_challenge_method": "S256",
            **overrides,
        }
        return self.client.get("/oauth/authorize", params=params)

    def _csrf(self, response) -> str:
        match = re.search(r'name="csrf" value="([^"]*)"', response.text)
        self.assertIsNotNone(match, "authorization page must contain a CSRF field")
        return match.group(1)

    def _authorize_post(
        self, csrf: str, password: str = PASSWORD, scope: str | None = None
    ):
        data = {
            "csrf": csrf,
            "response_type": "code",
            "client_id": self.config.client_id,
            "redirect_uri": REDIRECT,
            "state": "state-123",
            "code_challenge": self.challenge,
            "code_challenge_method": "S256",
            "password": password,
        }
        if scope is not None:
            data["scope"] = scope
        return self.client.post(
            "/oauth/authorize",
            data=data,
            follow_redirects=False,
        )

    def _basic(self, client_id: str | None = None, secret: str | None = None) -> str:
        raw = f"{client_id or self.config.client_id}:{secret or self.config.client_secret}"
        return "Basic " + base64.b64encode(raw.encode("utf-8")).decode("ascii")

    def _exchange(
        self,
        code: str,
        *,
        verifier: str | None = None,
        auth: str = "basic",
        client_id: str | None = None,
        secret: str | None = None,
        redirect_uri: str = REDIRECT,
    ):
        data = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": redirect_uri,
            "code_verifier": verifier or self.verifier,
        }
        headers = {}
        if auth == "basic":
            headers["Authorization"] = self._basic(client_id, secret)
        else:
            data["client_id"] = client_id or self.config.client_id
            data["client_secret"] = secret or self.config.client_secret
        return self.client.post("/oauth/token", data=data, headers=headers)

    def _code(self) -> str:
        page = self._authorize_get()
        self.assertEqual(page.status_code, 200)
        response = self._authorize_post(self._csrf(page))
        self.assertEqual(response.status_code, 302)
        location = response.headers["location"]
        self.assertTrue(location.startswith(REDIRECT + "?"))
        query = parse_qs(urlsplit(location).query)
        self.assertEqual(query["state"], ["state-123"])
        return query["code"][0]

    def _token(self) -> dict:
        response = self._exchange(self._code())
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def _initialize(self, token: str, path: str | None = None):
        return self.client.post(
            path or self.settings.http_path,
            json=INITIALIZE,
            headers={
                "Accept": "application/json, text/event-stream",
                "Content-Type": "application/json",
                "Authorization": f"Bearer {token}",
            },
        )

    # -- discovery / 401 ---------------------------------------------------
    def test_discovery_and_401_challenge(self):
        resource = self.client.get("/.well-known/oauth-protected-resource")
        self.assertEqual(resource.status_code, 200)
        body = resource.json()
        self.assertEqual(body["resource"], BASE_URL + "/mcp")
        self.assertEqual(body["authorization_servers"], [BASE_URL])
        self.assertEqual(body["bearer_methods_supported"], ["header"])
        self.assertIn("eventmem:read", body["scopes_supported"])
        self.assertIn("eventmem:write", body["scopes_supported"])
        for path in (
            "/.well-known/oauth-protected-resource/mcp",
            "/.well-known/oauth-authorization-server",
        ):
            self.assertEqual(self.client.get(path).status_code, 200)

        unauthorized = self.client.post(
            "/mcp",
            json=INITIALIZE,
            headers={"Accept": "application/json, text/event-stream"},
        )
        self.assertEqual(unauthorized.status_code, 401)
        self.assertEqual(
            unauthorized.headers["www-authenticate"],
            f'Bearer resource_metadata="{BASE_URL}/.well-known/oauth-protected-resource"',
        )
        self.assertEqual(unauthorized.headers["cache-control"], "no-store")
        self.assertEqual(unauthorized.json(), {"error": "unauthorized"})

    # -- happy path --------------------------------------------------------
    def test_authorization_code_flow_basic_auth_and_mcp(self):
        page = self._authorize_get()
        self.assertEqual(page.status_code, 200)
        self.assertIn("READ-WRITE", page.text)
        self.assertIn("eventmem", page.text)
        self.assertNotIn("src=\"http", page.text)
        self.assertIn("eventmem_oauth_csrf", page.cookies)
        token = self._token()
        self.assertEqual(token["token_type"], "Bearer")
        self.assertEqual(token["scope"], "eventmem:read eventmem:write")
        self.assertGreaterEqual(token["expires_in"], 60)
        self.assertTrue(token["refresh_token"].startswith("rt_"))

        response = self._initialize(token["access_token"])
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("serverInfo", response.text)
        self.assertNotIn(token["access_token"], response.text)

    def test_client_secret_post_is_accepted(self):
        response = self._exchange(self._code(), auth="post")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("access_token", response.json())

    def test_code_is_single_use(self):
        code = self._code()
        self.assertEqual(self._exchange(code).status_code, 200)
        replay = self._exchange(code)
        self.assertEqual(replay.status_code, 400)
        self.assertEqual(replay.json()["error"], "invalid_grant")

    # -- request validation ------------------------------------------------
    def test_authorize_rejects_bad_client_redirect_and_pkce(self):
        for overrides in (
            {"client_id": "other-client"},
            {"redirect_uri": "https://evil.example.com/callback"},
            {"response_type": "token"},
            {"code_challenge": "short"},
            {"code_challenge_method": "plain"},
        ):
            response = self._authorize_get(**overrides)
            self.assertEqual(response.status_code, 400, overrides)
            self.assertIn("授权请求无效", response.text)

    def test_csrf_is_required(self):
        page = self._authorize_get()
        response = self.client.post(
            "/oauth/authorize",
            data={
                "csrf": "",
                "response_type": "code",
                "client_id": self.config.client_id,
                "redirect_uri": REDIRECT,
                "code_challenge": self.challenge,
                "code_challenge_method": "S256",
                "password": PASSWORD,
            },
            follow_redirects=False,
        )
        self.assertEqual(response.status_code, 403)
        self.assertIn("CSRF", response.text)
        self.assertEqual(self._csrf(page), self._csrf(page))

    def test_wrong_password_and_rate_limit(self):
        page = self._authorize_get()
        csrf = self._csrf(page)
        for _ in range(5):
            response = self._authorize_post(csrf, "wrong-password")
            self.assertEqual(response.status_code, 401)
            csrf = self._csrf(response)
        locked = self._authorize_post(csrf)
        self.assertEqual(locked.status_code, 429)
        self.assertIn("Retry-After", locked.headers)
        self.assertGreaterEqual(int(locked.headers["Retry-After"]), 1)

        # The lockout expires without restarting the server.
        self.now[0] += 16 * 60
        page = self._authorize_get()
        self.assertEqual(page.status_code, 200)
        unlocked = self._authorize_post(self._csrf(page))
        self.assertEqual(unlocked.status_code, 302, unlocked.text)

    def test_token_endpoint_requires_client_credentials(self):
        code = self._code()
        missing = self.client.post(
            "/oauth/token",
            data={"grant_type": "authorization_code", "code": code},
        )
        self.assertEqual(missing.status_code, 401)
        self.assertEqual(missing.json()["error"], "invalid_client")
        self.assertIn("Basic", missing.headers["www-authenticate"])

        wrong = self._exchange(code, secret="wrong-secret-value")
        self.assertEqual(wrong.status_code, 401)
        self.assertEqual(wrong.json()["error"], "invalid_client")

    def test_pkce_tamper_and_expired_code(self):
        code = self._code()
        bad = self._exchange(code, verifier="x" * 64)
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(bad.json()["error"], "invalid_grant")

        code = self._code()
        self.now[0] += 61
        expired = self._exchange(code)
        self.assertEqual(expired.status_code, 400)
        self.assertEqual(expired.json()["error"], "invalid_grant")

    def test_expired_and_forged_access_tokens(self):
        token = self._token()["access_token"]
        self.assertEqual(self._initialize(token).status_code, 200)
        self.now[0] += self.config.access_ttl + 1
        self.assertEqual(self._initialize(token).status_code, 401)

        valid = self._token()["access_token"]
        forged = valid[:-1] + ("A" if valid[-1] != "A" else "B")
        self.assertEqual(self._initialize(forged).status_code, 401)

        alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
        last = valid[-1]
        noncanonical = valid[:-1] + alphabet[alphabet.index(last) ^ 1]
        self.assertNotEqual(noncanonical, valid)
        self.assertEqual(self._initialize(noncanonical).status_code, 401)

        signature_start = valid.rfind(".") + 1
        middle = signature_start + (len(valid) - signature_start) // 2
        tampered_middle = (
            valid[:middle]
            + ("A" if valid[middle] != "A" else "B")
            + valid[middle + 1 :]
        )
        self.assertEqual(self._initialize(tampered_middle).status_code, 401)

    # -- refresh / restart -------------------------------------------------
    def test_refresh_rotation_and_restart_persistence(self):
        first = self._token()
        refresh = first["refresh_token"]
        rotated = self.client.post(
            "/oauth/token",
            data={"grant_type": "refresh_token", "refresh_token": refresh},
            headers={"Authorization": self._basic()},
        )
        self.assertEqual(rotated.status_code, 200, rotated.text)
        second = rotated.json()
        self.assertNotEqual(second["refresh_token"], refresh)

        replay = self.client.post(
            "/oauth/token",
            data={"grant_type": "refresh_token", "refresh_token": refresh},
            headers={"Authorization": self._basic()},
        )
        self.assertEqual(replay.status_code, 400)
        self.assertEqual(replay.json()["error"], "invalid_grant")

        # A fresh provider (simulated restart) reads the same state file.
        provider2 = OAuthProvider(
            self.config,
            self.state_path,
            read_only=False,
            mcp_path=self.settings.http_path,
            clock=lambda: self.now[0],
        )
        client2 = TestClient(self._app(provider2, self.settings), base_url=BASE_URL)
        with client2:
            response = client2.post(
                "/oauth/token",
                data={"grant_type": "refresh_token", "refresh_token": second["refresh_token"]},
                headers={"Authorization": self._basic()},
            )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("access_token", response.json())

    def test_refresh_rotation_writes_state_once(self):
        first = self._token()
        writes = []
        original_write = self.provider.state._write

        def counting_write(data):
            writes.append(data)
            return original_write(data)

        with mock.patch.object(
            self.provider.state, "_write", side_effect=counting_write
        ):
            response = self.client.post(
                "/oauth/token",
                data={
                    "grant_type": "refresh_token",
                    "refresh_token": first["refresh_token"],
                },
                headers={"Authorization": self._basic()},
            )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(writes), 1)

    def test_refresh_write_failure_keeps_old_token(self):
        first = self._token()
        refresh = first["refresh_token"]
        old_hash = hashlib.sha256(refresh.encode("utf-8")).hexdigest()

        with mock.patch(
            "eventmem_mcp.oauth._atomic_write",
            side_effect=OSError("disk full"),
        ):
            failed = self.client.post(
                "/oauth/token",
                data={"grant_type": "refresh_token", "refresh_token": refresh},
                headers={"Authorization": self._basic()},
            )
        self.assertEqual(failed.status_code, 500)
        self.assertEqual(failed.json()["error"], "server_error")
        state = json.loads(self.state_path.read_text(encoding="utf-8"))
        self.assertIn(old_hash, state["refresh_tokens"])

        retried = self.client.post(
            "/oauth/token",
            data={"grant_type": "refresh_token", "refresh_token": refresh},
            headers={"Authorization": self._basic()},
        )
        self.assertEqual(retried.status_code, 200, retried.text)

    def test_requested_read_scope_is_issued_and_preserved_on_refresh(self):
        page = self._authorize_get(scope="eventmem:read")
        self.assertEqual(page.status_code, 200, page.text)
        response = self._authorize_post(
            self._csrf(page), scope="eventmem:read"
        )
        self.assertEqual(response.status_code, 302)
        code = parse_qs(urlsplit(response.headers["location"]).query)["code"][0]
        exchanged = self._exchange(code)
        self.assertEqual(exchanged.status_code, 200, exchanged.text)
        token = exchanged.json()
        self.assertEqual(token["scope"], "eventmem:read")

        refreshed = self.client.post(
            "/oauth/token",
            data={
                "grant_type": "refresh_token",
                "refresh_token": token["refresh_token"],
            },
            headers={"Authorization": self._basic()},
        )
        self.assertEqual(refreshed.status_code, 200, refreshed.text)
        self.assertEqual(refreshed.json()["scope"], "eventmem:read")

    def test_read_only_oauth_word_is_read_only(self):
        provider = OAuthProvider(
            self.config,
            self.state_path,
            read_only=True,
            mcp_path=self.settings.http_path,
            clock=lambda: self.now[0],
        )
        self.assertEqual(provider.protected_resource_metadata()["scopes_supported"], ["eventmem:read"])
        token = provider.issue_access_token("eventmem:read")
        self.assertTrue(provider.verify_access_token(token))
        self.assertFalse(provider.verify_access_token(provider.issue_access_token("eventmem:read eventmem:write")))

    # -- hardening header behavior ----------------------------------------
    def test_origin_absent_is_allowed_but_bad_origin_is_rejected(self):
        token = self._token()["access_token"]
        headers = {
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        }
        self.assertEqual(self.client.post("/mcp", json=INITIALIZE, headers=headers).status_code, 200)
        self.assertEqual(
            self.client.post(
                "/mcp",
                json=INITIALIZE,
                headers={**headers, "Origin": "https://evil.example.com"},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                "/mcp",
                json=INITIALIZE,
                headers={
                    **headers,
                    "Host": "demo.tailnet.ts.net",
                    "Origin": "https://demo.tailnet.ts.net",
                },
            ).status_code,
            200,
        )

    def test_long_state_and_resource_accept_same_origin_browser_post(self):
        public_url = "https://demo.tailnet.ts.net"
        redirect = "https://client.example/callback"
        config_path = self.dir / "public-oauth.json"
        config = create_oauth_config(
            public_url=public_url,
            redirect_uris=[redirect],
            password=PASSWORD,
        )
        write_oauth_config(config_path, config)
        settings = Settings(
            transport="streamable-http",
            auth_mode="oauth",
            public_url=public_url,
            oauth_config=str(config_path),
            oauth_state=str(self.dir / "public-state.json"),
            allowed_hosts=("demo.tailnet.ts.net",),
            # Deliberately no explicit origin: the same-origin consent POST must
            # work from --public-url alone.
        )
        self.assertIn(public_url, settings.allowed_origins)
        provider = OAuthProvider(
            config,
            settings.oauth_state,
            read_only=False,
            mcp_path=settings.http_path,
            clock=lambda: self.now[0],
        )
        client = TestClient(self._app(provider, settings), base_url=public_url)
        with client:
            state = ("aB3-_." * 200)[:1024]
            self.assertEqual(len(state), 1024)
            resource = f"{public_url}/mcp"
            page = client.get(
                "/oauth/authorize",
                params={
                    "response_type": "code",
                    "client_id": config.client_id,
                    "redirect_uri": redirect,
                    "state": state,
                    "resource": resource,
                    "code_challenge": self.challenge,
                    "code_challenge_method": "S256",
                },
            )
            self.assertEqual(page.status_code, 200, page.text)
            self.assertEqual(page.headers.get("referrer-policy"), "same-origin")
            self.assertNotIn("state 参数无效", page.text)
            self.assertNotIn("resource 参数与服务不匹配", page.text)
            csp = page.headers.get("content-security-policy", "").lower()
            self.assertNotIn("form-action", csp)
            self.assertIn("default-src 'none'", csp)
            self.assertIn("frame-ancestors 'none'", csp)
            self.assertNotIn("sandbox", csp)
            csrf = self._csrf(page)

            posted = client.post(
                "/oauth/authorize",
                headers={"Origin": public_url},
                data={
                    "csrf": csrf,
                    "response_type": "code",
                    "client_id": config.client_id,
                    "redirect_uri": redirect,
                    "state": state,
                    "resource": resource,
                    "code_challenge": self.challenge,
                    "code_challenge_method": "S256",
                    "password": PASSWORD,
                },
                follow_redirects=False,
            )
            self.assertEqual(posted.status_code, 302, posted.text)
            location = posted.headers["location"]
            self.assertTrue(location.startswith(redirect + "?"))
            query = parse_qs(urlsplit(location).query)
            self.assertEqual(query["state"], [state])
            code = query["code"][0]

            basic = base64.b64encode(
                f"{config.client_id}:{config.client_secret}".encode("utf-8")
            ).decode("ascii")
            token = client.post(
                "/oauth/token",
                headers={
                    "Origin": public_url,
                    "Authorization": f"Basic {basic}",
                },
                data={
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": redirect,
                    "code_verifier": self.verifier,
                    "resource": resource,
                },
            )
            self.assertEqual(token.status_code, 200, token.text)
            self.assertIn("access_token", token.json())

    def test_state_length_boundary(self):
        self.assertEqual(self._authorize_get(state="x" * 4096).status_code, 200)
        too_long = self._authorize_get(state="x" * 4097)
        self.assertEqual(too_long.status_code, 400)
        self.assertIn("state 参数无效", too_long.text)

    def test_custom_path_discovery_and_mount(self):
        settings = Settings(
            transport="streamable-http",
            auth_mode="oauth",
            public_url=BASE_URL,
            oauth_config=str(self.config_path),
            oauth_state=str(self.state_path),
            http_path="/private/random-abc/mcp",
            allowed_hosts=("*.ts.net",),
            allowed_origins=("https://*.ts.net",),
        )
        provider = OAuthProvider(
            self.config,
            self.state_path,
            read_only=False,
            mcp_path=settings.http_path,
            clock=lambda: self.now[0],
        )
        client = TestClient(self._app(provider, settings), base_url=BASE_URL)
        with client:
            self.assertEqual(
                client.get(
                    "/.well-known/oauth-protected-resource/private/random-abc/mcp"
                ).status_code,
                200,
            )
            token = provider.issue_access_token("eventmem:read eventmem:write")
            response = client.post(
                settings.http_path,
                json=INITIALIZE,
                headers={
                    "Accept": "application/json, text/event-stream",
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {token}",
                },
            )
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(
                client.post(
                    "/mcp",
                    json=INITIALIZE,
                    headers={"Authorization": f"Bearer {token}"},
                ).status_code,
                404,
            )

    def test_oauth_routes_reject_unlisted_host_even_without_wildcard(self):
        settings = Settings(
            transport="streamable-http",
            auth_mode="oauth",
            public_url=BASE_URL,
            oauth_config=str(self.config_path),
            oauth_state=str(self.state_path),
            allowed_hosts=("demo.tailnet.ts.net",),
        )
        provider = OAuthProvider(
            self.config,
            self.state_path,
            read_only=False,
            mcp_path=settings.http_path,
            clock=lambda: self.now[0],
        )
        client = TestClient(self._app(provider, settings), base_url=BASE_URL)
        with client:
            self.assertEqual(
                client.get(
                    "/.well-known/oauth-protected-resource",
                    headers={"Host": "evil.example.com"},
                ).status_code,
                421,
            )
            self.assertEqual(
                client.get(
                    "/.well-known/oauth-protected-resource",
                    headers={"Host": "demo.tailnet.ts.net"},
                ).status_code,
                200,
            )

    def test_verify_access_token_scopes_and_read_only_token_write_guard(self):
        read_token = self.provider.issue_access_token("eventmem:read")
        self.assertEqual(
            self.provider.verify_access_token_scopes(read_token),
            frozenset({"eventmem:read"}),
        )
        self.assertTrue(self.provider.verify_access_token(read_token))
        self.assertIsNone(self.provider.verify_access_token_scopes(read_token + ".extra"))
        self.assertIsNone(self.provider.verify_access_token_scopes("v1.bad"))
        self.assertIsNone(self.provider.verify_access_token_scopes("v1.é.sig"))
        forged = read_token[:-1] + ("A" if read_token[-1] != "A" else "B")
        self.assertIsNone(self.provider.verify_access_token_scopes(forged))

        seen_paths: list[str] = []

        def daemon(request: httpx.Request) -> httpx.Response:
            seen_paths.append(request.url.path)
            if request.url.path == "/api/mem/events":
                return httpx.Response(200, json={"id": 42})
            return self._daemon(request)

        server = build_server(
            self.settings,
            DaemonClient(
                "http://daemon.test",
                timeout=0.5,
                transport=httpx.MockTransport(daemon),
            ),
        )
        app = build_http_app(server, self.settings, oauth_provider=self.provider)
        call_payload = {
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "evt_add",
                "arguments": {"kind": "结果", "text": "scope check"},
            },
        }
        with TestClient(app, base_url=BASE_URL) as client:
            ro_res = client.post(
                self.settings.http_path,
                json=call_payload,
                headers={
                    "Accept": "application/json, text/event-stream",
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {read_token}",
                },
            )
            self.assertEqual(ro_res.status_code, 200, ro_res.text)
            self.assertIn("eventmem:write", ro_res.text)
            self.assertNotIn("/api/mem/events", seen_paths)

            rw_token = self.provider.issue_access_token("eventmem:read eventmem:write")
            rw_res = client.post(
                self.settings.http_path,
                json=call_payload,
                headers={
                    "Accept": "application/json, text/event-stream",
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {rw_token}",
                },
            )
            self.assertEqual(rw_res.status_code, 200, rw_res.text)
            self.assertIn("/api/mem/events", seen_paths)
            self.assertIn("#42", rw_res.text)

    def test_oauth_config_zero_ttl_raises_instead_of_defaulting(self):
        from eventmem_mcp.oauth import load_oauth_config
        data = json.loads(self.config_path.read_text(encoding="utf-8"))
        data["access_ttl"] = 0
        bad_path = self.config_path.with_name("bad-zero-ttl.json")
        bad_path.write_text(json.dumps(data), encoding="utf-8")
        if os.name != "nt":
            os.chmod(bad_path, 0o600)
        with self.assertRaises(ConfigError) as ctx:
            load_oauth_config(bad_path)
        self.assertIn("access_ttl", str(ctx.exception))

    def test_refresh_token_scope_narrowing_and_rejection(self):
        first = self._token()
        refresh = first["refresh_token"]

        # Requesting a scope outside the grant fails with invalid_scope and keeps refresh intact.
        bad = self.client.post(
            "/oauth/token",
            headers={"Authorization": self._basic()},
            data={
                "grant_type": "refresh_token",
                "refresh_token": refresh,
                "scope": "eventmem:read eventmem:admin",
            },
        )
        self.assertEqual(bad.status_code, 400, bad.text)
        self.assertEqual(bad.json()["error"], "invalid_scope")

        # Narrowing scope succeeds and persists the narrowed scope.
        narrow = self.client.post(
            "/oauth/token",
            headers={"Authorization": self._basic()},
            data={
                "grant_type": "refresh_token",
                "refresh_token": refresh,
                "scope": "eventmem:read",
            },
        )
        self.assertEqual(narrow.status_code, 200, narrow.text)
        self.assertEqual(narrow.json()["scope"], "eventmem:read")

        # Attempting to re-expand beyond the narrowed grant fails.
        expand = self.client.post(
            "/oauth/token",
            headers={"Authorization": self._basic()},
            data={
                "grant_type": "refresh_token",
                "refresh_token": narrow.json()["refresh_token"],
                "scope": "eventmem:read eventmem:write",
            },
        )
        self.assertEqual(expand.status_code, 400, expand.text)
        self.assertEqual(expand.json()["error"], "invalid_scope")

    def test_csrf_cannot_be_reused_after_success(self):
        page = self._authorize_get()
        csrf = self._csrf(page)
        first = self._authorize_post(csrf)
        self.assertEqual(first.status_code, 302, first.text)
        replay = self._authorize_post(csrf)
        self.assertEqual(replay.status_code, 403, replay.text)


if __name__ == "__main__":
    unittest.main(verbosity=2)
