"""Thin OpenAI-compatible Chat Completions client for Dreaming M1.

This deliberately does not reuse the edge-decision backend: Dreaming reads its own
``dreaming.llm`` configuration and speaks only ``tools`` / ``tool_calls`` chat completions.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any, Mapping, Optional

from .settings import DreamingLLM


class DreamingLLMError(RuntimeError):
    """The independent Dreaming model was unreachable or answered unusably."""


class OpenAIChatClient:
    def __init__(self, config: DreamingLLM):
        self.config = config

    @property
    def available(self) -> bool:
        return bool(str(self.config.base_url or "").strip() and str(self.config.model or "").strip())

    def _api_key(self) -> str:
        if str(self.config.api_key or "").strip():
            return str(self.config.api_key).strip()
        env = str(self.config.api_key_env or "").strip()
        return os.environ.get(env, "").strip() if env else ""

    def complete(self, messages: list[dict[str, Any]],
                 tools: Optional[list[dict[str, Any]]] = None,
                 max_output_tokens: Optional[int] = None) -> dict[str, Any]:
        if not self.available:
            raise DreamingLLMError("dreaming.llm is not configured")
        payload: dict[str, Any] = {
            "model": self.config.model,
            "messages": messages,
            "temperature": self.config.temperature,
        }
        max_output = int(max_output_tokens if max_output_tokens is not None
                         else (getattr(self.config, "max_output_tokens", 0) or 0))
        if max_output > 0:
            payload["max_completion_tokens"] = max_output
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"
        base = str(self.config.base_url).rstrip("/")
        path = str(self.config.path or "/v1/chat/completions")
        if base.endswith("/v1") and path.startswith("/v1/"):
            path = path[3:]
        url = base + "/" + path.lstrip("/")
        headers = {"Content-Type": "application/json"}
        key = self._api_key()
        if key:
            headers["Authorization"] = f"Bearer {key}"
        request = urllib.request.Request(
            url, data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers=headers, method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=float(self.config.timeout)) as response:
                raw = response.read()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise DreamingLLMError(f"dreaming.llm request failed: {type(exc).__name__}: {exc}") from exc
        try:
            data = json.loads(raw.decode("utf-8"))
            message = data["choices"][0]["message"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise DreamingLLMError("dreaming.llm returned an invalid chat completion") from exc
        if not isinstance(message, dict):
            raise DreamingLLMError("dreaming.llm returned an invalid message")
        return message


def message_tool_calls(message: Mapping[str, Any]) -> list[dict[str, Any]]:
    raw = message.get("tool_calls")
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        fn = item.get("function")
        if not isinstance(fn, dict):
            continue
        out.append({"id": str(item.get("id") or ""), "name": str(fn.get("name") or ""),
                    "arguments": fn.get("arguments")})
    return out
