"""Dreaming model client.

Dreaming uses a small canonical exchange internally: OpenAI-style ``messages``
(``system`` / ``user`` / ``assistant`` / ``tool``) and tool calls
(``{"id", "name", "arguments"}``).  This module translates that exchange to the
configured protocol:

* ``openai-chat`` — Chat Completions (the legacy default);
* ``openai-responses`` — Responses API;
* ``anthropic`` — Messages API.

It also exposes the two small helpers the daemon uses for provider setup:
``list_models`` (``GET .../models``) and ``probe`` (one tiny completion).
"""

from __future__ import annotations

import json
import os
import time
import logging
import urllib.error
import urllib.request
from dataclasses import replace
from typing import Any, Mapping, Optional
from urllib.parse import urlsplit

from .extra_body import safe_extra_body
from .settings import DREAM_EFFORTS, DreamingLLM, dreaming_path

logger = logging.getLogger(__name__)


ANTHROPIC_VERSION = "2023-06-01"
#: OpenAI's protocols call "no reasoning" ``none``; other values are passed through
#: (including custom provider-specific effort strings).
_OPENAI_EFFORT = {"off": "none"}
#: Anthropic's extended-thinking budget tokens for known effort names.
_ANTHROPIC_BUDGETS = {"low": 1024, "medium": 4096, "high": 8192, "xhigh": 16384, "max": 32768}
class DreamingLLMError(RuntimeError):
    """The Dreaming model was unreachable or answered unusably."""

    def __init__(self, message: str, *, status: Optional[int] = None,
                 endpoint: str = "") -> None:
        super().__init__(message)
        self.status = status
        self.endpoint = endpoint


# --------------------------------------------------------------------------- helpers

def _api_key(config: DreamingLLM) -> str:
    direct = str(getattr(config, "api_key", "") or "").strip()
    if direct:
        return direct
    env = str(getattr(config, "api_key_env", "") or "").strip()
    return os.environ.get(env, "").strip() if env else ""


def _join(base: str, path: str) -> str:
    base = str(base or "").rstrip("/")
    path = str(path or "").lstrip("/")
    if base.endswith("/v1") and path.startswith("v1/"):
        path = path[3:]
    return base + "/" + path if path else base


def _endpoint_url(config: DreamingLLM) -> str:
    return _join(config.base_url, dreaming_path(config))


def _models_url(config: DreamingLLM) -> str:
    endpoint = _endpoint_url(config)
    for suffix in ("/chat/completions", "/responses", "/messages"):
        if endpoint.endswith(suffix):
            return endpoint[:-len(suffix)] + "/models"
    base = str(config.base_url or "").rstrip("/")
    return _join(base, "/v1/models")


def _headers(config: DreamingLLM) -> dict[str, str]:
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    key = _api_key(config)
    if config.protocol == "anthropic":
        if key:
            headers["x-api-key"] = key
        headers["anthropic-version"] = ANTHROPIC_VERSION
    elif key:
        headers["Authorization"] = f"Bearer {key}"
    return headers


def _url_origin(url: str) -> tuple[str, str]:
    parsed = urlsplit(str(url or ""))
    return (parsed.scheme.lower(), parsed.netloc.lower())


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Reject non-HTTP(S) redirects and strip API credentials on cross-origin hops."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urlsplit(str(newurl or ""))
        if parsed.scheme.lower() not in ("http", "https"):
            raise urllib.error.URLError(f"redirect to disallowed scheme: {parsed.scheme!r}")
        new_req = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new_req is not None and _url_origin(req.full_url) != _url_origin(newurl):
            for store in (new_req.headers, new_req.unredirected_hdrs):
                for key in list(store.keys()):
                    if key.lower() in ("authorization", "x-api-key"):
                        del store[key]
        return new_req


_DEFAULT_URLOPEN = urllib.request.urlopen
_SAFE_OPENER = urllib.request.build_opener(_SafeRedirectHandler())
_MAX_RESPONSE_BYTES = 16 * 1024 * 1024
_MAX_ERROR_BYTES = 65536


def _request_json(config: DreamingLLM, request: urllib.request.Request) -> Any:
    scheme = urlsplit(str(request.full_url or "")).scheme.lower()
    if scheme not in ("http", "https"):
        raise DreamingLLMError(f"dreaming.llm unsupported URL scheme: {scheme!r}",
                               endpoint=request.full_url)
    use_safe_opener = urllib.request.urlopen is _DEFAULT_URLOPEN
    try:
        opener = _SAFE_OPENER.open if use_safe_opener else urllib.request.urlopen
        with opener(request, timeout=float(config.timeout)) as response:
            raw = response.read(_MAX_RESPONSE_BYTES + 1) if use_safe_opener else response.read()
        if len(raw) > _MAX_RESPONSE_BYTES:
            raise DreamingLLMError("dreaming.llm response too large",
                                   endpoint=request.full_url)
    except urllib.error.HTTPError as exc:
        detail = f"HTTP {exc.code}"
        try:
            err_raw = exc.read(_MAX_ERROR_BYTES) if use_safe_opener else exc.read()
            body = err_raw.decode("utf-8", "replace").strip()
        except Exception:  # noqa: BLE001 - best-effort error detail
            body = ""
        if body:
            detail += f": {body[:400]}"
        raise DreamingLLMError(f"dreaming.llm request failed: {detail}",
                               status=exc.code, endpoint=request.full_url) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise DreamingLLMError(f"dreaming.llm request failed: {type(exc).__name__}: {exc}",
                               endpoint=request.full_url) from exc
    try:
        return json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as exc:
        raise DreamingLLMError("dreaming.llm returned invalid JSON", endpoint=request.full_url) from exc


def _text(content: Any) -> str:
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, (list, tuple)):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, Mapping):
                if isinstance(block.get("text"), str):
                    parts.append(block["text"])
                elif isinstance(block.get("content"), str):
                    parts.append(block["content"])
        return "".join(parts)
    return str(content)


def _parse_arguments(raw: Any) -> dict[str, Any]:
    if isinstance(raw, Mapping):
        return dict(raw)
    if isinstance(raw, str):
        try:
            value = json.loads(raw)
        except (TypeError, ValueError):
            return {"_raw": raw}
        if isinstance(value, Mapping):
            return dict(value)
        return {"value": value}
    return {}


def _tool_specs(tools: Optional[list[dict[str, Any]]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for raw in tools or []:
        if not isinstance(raw, Mapping):
            continue
        fn = raw.get("function") if isinstance(raw.get("function"), Mapping) else raw
        name = str(fn.get("name") or "").strip()
        if not name:
            continue
        parameters = fn.get("parameters")
        if not isinstance(parameters, Mapping):
            parameters = {"type": "object", "properties": {}}
        out.append({
            "name": name,
            "description": str(fn.get("description") or ""),
            "parameters": dict(parameters),
        })
    return out


def _canonical_tool_calls(message: Mapping[str, Any]) -> list[dict[str, Any]]:
    raw = message.get("tool_calls")
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    for idx, item in enumerate(raw):
        if not isinstance(item, Mapping):
            continue
        fn = item.get("function") if isinstance(item.get("function"), Mapping) else item
        name = str(fn.get("name") or item.get("name") or "").strip()
        if not name:
            continue
        args = fn.get("arguments", item.get("arguments", ""))
        if isinstance(args, (Mapping, list)):
            args = json.dumps(args, ensure_ascii=False)
        if args is None:
            args = ""
        if not isinstance(args, str):
            args = str(args)
        call_id = str(item.get("id") or item.get("call_id") or "").strip()
        if not call_id:
            call_id = f"call_{abs(hash((name, args))) % 10**9}_{idx + 1}"
        out.append({"id": call_id, "type": "function",
                    "function": {"name": name, "arguments": args}})
    return out


def _effort(config: DreamingLLM) -> str:
    return str(config.reasoning_effort or "").strip()


def _reasoning_enabled(config: DreamingLLM) -> bool:
    """True when the configured effort asks the endpoint to think before answering."""
    effort = _effort(config).lower()
    return bool(effort) and effort != "off"


def _openai_effort(effort: str) -> str:
    return _OPENAI_EFFORT.get(effort.lower(), effort)


def _extra_body(config: DreamingLLM) -> dict[str, Any]:
    return safe_extra_body(getattr(config, "extra_body", None))


def _merge_extra_body(payload: dict[str, Any], config: DreamingLLM) -> dict[str, Any]:
    """Shallow-merge provider-specific body options without replacing credentials."""
    for key, value in _extra_body(config).items():
        payload[key] = value
    return payload


def _block_text(blocks: Any) -> str:
    """Join plain text blocks, ignoring typed reasoning/summary blocks."""
    if isinstance(blocks, str):
        return blocks
    if not isinstance(blocks, (list, tuple)):
        return ""
    parts: list[str] = []
    for block in blocks:
        if isinstance(block, str):
            parts.append(block)
        elif isinstance(block, Mapping):
            kind = str(block.get("type") or "")
            # Only plain text blocks count as assistant output.  Reasoning,
            # summary and provider-specific typed blocks are never concatenated
            # into the JSON/tool-call payload.
            if kind not in ("", "text", "output_text"):
                continue
            text = block.get("text")
            if isinstance(text, str):
                parts.append(text)
    return "".join(parts)


def _reasoning_text(value: Any) -> str:
    """Extract private reasoning text for display without leaking it into content."""
    if isinstance(value, str):
        return value
    if not isinstance(value, (list, tuple)):
        return ""
    parts: list[str] = []
    for block in value:
        if isinstance(block, str):
            parts.append(block)
        elif isinstance(block, Mapping):
            for key in ("text", "thinking", "summary"):
                text = block.get(key)
                if isinstance(text, str):
                    parts.append(text)
                    break
    return "".join(parts)


def _model_ids(data: Any) -> list[str]:
    items: Any = data
    if isinstance(data, Mapping):
        for key in ("data", "models", "results"):
            if key in data:
                items = data[key]
                break
        else:
            items = None
    if not isinstance(items, list):
        raise DreamingLLMError("dreaming.llm models endpoint returned no model list")
    out: list[str] = []
    for item in items:
        if isinstance(item, str):
            value = item.strip()
        elif isinstance(item, Mapping):
            value = str(item.get("id") or item.get("name") or item.get("model") or "").strip()
        else:
            value = ""
        if value and value not in out:
            out.append(value)
    return out


# --------------------------------------------------------------------------- base

class _BaseClient:
    protocol = "openai-chat"

    def __init__(self, config: DreamingLLM):
        self.config = config

    @property
    def available(self) -> bool:
        return bool(str(self.config.base_url or "").strip() and str(self.config.model or "").strip())

    def _require(self) -> None:
        if not self.available:
            raise DreamingLLMError("dreaming.llm is not configured")

    def _payload(self, messages: list[dict[str, Any]],
                 tools: Optional[list[dict[str, Any]]],
                 max_output_tokens: Optional[int]) -> dict[str, Any]:
        raise NotImplementedError

    def _parse(self, data: Any) -> dict[str, Any]:
        raise NotImplementedError

    def complete(self, messages: list[dict[str, Any]],
                 tools: Optional[list[dict[str, Any]]] = None,
                 max_output_tokens: Optional[int] = None) -> dict[str, Any]:
        self._require()
        payload = self._payload(messages, tools, max_output_tokens)
        request = urllib.request.Request(
            _endpoint_url(self.config),
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers=_headers(self.config), method="POST",
        )
        return self._parse(_request_json(self.config, request))

    def list_models(self) -> list[str]:
        if not str(self.config.base_url or "").strip():
            raise DreamingLLMError("dreaming.llm base_url is not configured")
        request = urllib.request.Request(
            _models_url(self.config), headers=_headers(self.config), method="GET",
        )
        return _model_ids(_request_json(self.config, request))

    def probe(self) -> dict[str, Any]:
        """One tiny completion to prove the endpoint, key and model actually work."""
        self._require()
        config = replace(self.config, reasoning_effort="")
        client = create_client(config)
        max_output = max(16, min(256, int(config.max_output_tokens or 256)))
        started = time.monotonic()
        message = client.complete([{"role": "user", "content": "Reply with OK."}],
                                  tools=None, max_output_tokens=max_output)
        return {
            "ok": True,
            "model": config.model,
            "protocol": config.protocol,
            "latency_ms": int(round((time.monotonic() - started) * 1000)),
            "reply": _text(message.get("content"))[:200],
        }


# --------------------------------------------------------------------------- openai chat

class OpenAIChatClient(_BaseClient):
    """OpenAI-compatible Chat Completions client (legacy default)."""

    protocol = "openai-chat"

    def _payload(self, messages: list[dict[str, Any]],
                 tools: Optional[list[dict[str, Any]]],
                 max_output_tokens: Optional[int]) -> dict[str, Any]:
        normalized: list[dict[str, Any]] = []
        for message in messages:
            role = str(message.get("role") or "user")
            if role == "tool":
                normalized.append({
                    "role": "tool",
                    "tool_call_id": str(message.get("tool_call_id") or ""),
                    "content": _text(message.get("content")),
                })
            elif role == "assistant":
                calls = _canonical_tool_calls(message)
                item: dict[str, Any] = {
                    "role": "assistant",
                    "content": _text(message.get("content")) or None,
                }
                if calls:
                    item["tool_calls"] = calls
                normalized.append(item)
            elif role in ("system", "user"):
                normalized.append({"role": role, "content": _text(message.get("content"))})
            else:
                normalized.append({"role": role, "content": _text(message.get("content"))})
        thinking = _reasoning_enabled(self.config)
        payload: dict[str, Any] = {
            "model": self.config.model,
            "messages": normalized,
        }
        if not thinking:
            payload["temperature"] = self.config.temperature
        max_output = int(max_output_tokens if max_output_tokens is not None
                         else (self.config.max_output_tokens or 0))
        if max_output > 0:
            # OpenAI reasoning models reject max_tokens; compatible gateways still
            # expect max_tokens whenever reasoning is not requested.
            payload["max_completion_tokens" if thinking else "max_tokens"] = max_output
        if tools:
            specs = _tool_specs(tools)
            if specs:
                payload["tools"] = [{"type": "function", "function": spec} for spec in specs]
                payload["tool_choice"] = "auto"
        effort = _effort(self.config).lower()
        if effort:
            payload["reasoning_effort"] = _openai_effort(effort)
        return _merge_extra_body(payload, self.config)

    def _parse(self, data: Any) -> dict[str, Any]:
        try:
            message = data["choices"][0]["message"]
        except (KeyError, IndexError, TypeError) as exc:
            raise DreamingLLMError("dreaming.llm returned an invalid chat completion") from exc
        if not isinstance(message, Mapping):
            raise DreamingLLMError("dreaming.llm returned an invalid message")
        content = _text(message.get("content"))
        calls = _canonical_tool_calls(message)
        out: dict[str, Any] = {"role": "assistant", "content": content or None}
        if calls:
            out["tool_calls"] = calls
        reasoning = message.get("reasoning_content")
        if not isinstance(reasoning, str):
            reasoning = message.get("reasoning") if isinstance(message.get("reasoning"), str) else None
        if reasoning:
            out["reasoning"] = reasoning
        return out


# --------------------------------------------------------------------------- openai responses

class OpenAIResponsesClient(_BaseClient):
    """OpenAI Responses API client."""

    protocol = "openai-responses"

    def _payload(self, messages: list[dict[str, Any]],
                 tools: Optional[list[dict[str, Any]]],
                 max_output_tokens: Optional[int]) -> dict[str, Any]:
        instructions: list[str] = []
        items: list[dict[str, Any]] = []
        for message in messages:
            role = str(message.get("role") or "user")
            if role == "system":
                text = _text(message.get("content"))
                if text:
                    instructions.append(text)
                continue
            if role == "user":
                items.append({
                    "role": "user",
                    "content": [{"type": "input_text", "text": _text(message.get("content"))}],
                })
                continue
            if role == "assistant":
                text = _text(message.get("content"))
                calls = _canonical_tool_calls(message)
                if text or not calls:
                    items.append({
                        "role": "assistant",
                        "content": [{"type": "output_text", "text": text}],
                    })
                for call in calls:
                    items.append({
                        "type": "function_call",
                        "call_id": call["id"],
                        "name": call["function"]["name"],
                        "arguments": call["function"]["arguments"],
                    })
                continue
            if role == "tool":
                items.append({
                    "type": "function_call_output",
                    "call_id": str(message.get("tool_call_id") or ""),
                    "output": _text(message.get("content")),
                })
                continue
            items.append({
                "role": "user",
                "content": [{"type": "input_text", "text": _text(message.get("content"))}],
            })
        payload: dict[str, Any] = {
            "model": self.config.model,
            "input": items,
        }
        if not _reasoning_enabled(self.config):
            payload["temperature"] = self.config.temperature
        if instructions:
            payload["instructions"] = "\n\n".join(instructions)
        max_output = int(max_output_tokens if max_output_tokens is not None
                         else (self.config.max_output_tokens or 0))
        if max_output > 0:
            payload["max_output_tokens"] = max_output
        if tools:
            specs = _tool_specs(tools)
            if specs:
                payload["tools"] = [{
                    "type": "function",
                    "name": spec["name"],
                    "description": spec["description"],
                    "parameters": spec["parameters"],
                } for spec in specs]
                payload["tool_choice"] = "auto"
        effort = _effort(self.config).lower()
        if effort:
            payload["reasoning"] = {"effort": _openai_effort(effort)}
        return _merge_extra_body(payload, self.config)

    def _parse(self, data: Any) -> dict[str, Any]:
        if not isinstance(data, Mapping):
            raise DreamingLLMError("dreaming.llm returned an invalid response")
        output = data.get("output")
        texts: list[str] = []
        reasoning: list[str] = []
        calls: list[dict[str, Any]] = []
        if isinstance(output, list):
            for item in output:
                if not isinstance(item, Mapping):
                    continue
                kind = str(item.get("type") or "")
                # Reasoning items are not assistant text; keep them in a separate
                # field so they cannot break JSON/tool-call parsing downstream.
                if kind == "reasoning":
                    part = _reasoning_text(item.get("summary") or item.get("content"))
                    if not part and isinstance(item.get("text"), str):
                        part = item["text"]
                    if part:
                        reasoning.append(part)
                    continue
                if kind == "function_call":
                    args = item.get("arguments", "")
                    if isinstance(args, (Mapping, list)):
                        args = json.dumps(args, ensure_ascii=False)
                    calls.append({
                        "id": str(item.get("call_id") or item.get("id") or f"call_{len(calls) + 1}"),
                        "type": "function",
                        "function": {"name": str(item.get("name") or ""),
                                     "arguments": str(args if args is not None else "")},
                    })
                    continue
                if kind in ("output_text", "text") and isinstance(item.get("text"), str):
                    if item["text"]:
                        texts.append(item["text"])
                    continue
                if kind == "message" or "content" in item:
                    content = item.get("content")
                    if isinstance(content, str):
                        if content:
                            texts.append(content)
                    elif isinstance(content, list):
                        part = _block_text(content)
                        if part:
                            texts.append(part)
        if not calls and not texts:
            fallback = data.get("output_text")
            if isinstance(fallback, str) and fallback:
                texts.append(fallback)
        if not calls and not texts and isinstance(data.get("choices"), list):
            return OpenAIChatClient(self.config)._parse(data)
        if not calls and not texts:
            raise DreamingLLMError("dreaming.llm returned an invalid response")
        out: dict[str, Any] = {"role": "assistant", "content": "".join(texts) or None}
        if reasoning:
            out["reasoning"] = "".join(reasoning)
        if calls:
            out["tool_calls"] = calls
        return out


# --------------------------------------------------------------------------- anthropic

class AnthropicClient(_BaseClient):
    """Anthropic Messages API client."""

    protocol = "anthropic"

    def _payload(self, messages: list[dict[str, Any]],
                 tools: Optional[list[dict[str, Any]]],
                 max_output_tokens: Optional[int]) -> dict[str, Any]:
        system_parts: list[str] = []
        out_messages: list[dict[str, Any]] = []

        def append(role: str, blocks: list[dict[str, Any]]) -> None:
            if out_messages and out_messages[-1]["role"] == role:
                prev = out_messages[-1]["content"]
                if isinstance(prev, str):
                    prev = [{"type": "text", "text": prev}] if prev else []
                out_messages[-1]["content"] = list(prev) + blocks
            else:
                out_messages.append({"role": role, "content": blocks})

        for message in messages:
            role = str(message.get("role") or "user")
            if role == "system":
                text = _text(message.get("content"))
                if text:
                    system_parts.append(text)
                continue
            if role == "user":
                text = _text(message.get("content"))
                append("user", [{"type": "text", "text": text if text else " "}])
                continue
            if role == "assistant":
                text = _text(message.get("content"))
                blocks: list[dict[str, Any]] = []
                raw_thinking = message.get("thinking_blocks")
                if isinstance(raw_thinking, list):
                    for tb in raw_thinking:
                        if isinstance(tb, Mapping) and tb.get("type") in ("thinking", "redacted_thinking"):
                            blocks.append(dict(tb))
                if text:
                    blocks.append({"type": "text", "text": text})
                for call in _canonical_tool_calls(message):
                    blocks.append({
                        "type": "tool_use",
                        "id": call["id"],
                        "name": call["function"]["name"],
                        "input": _parse_arguments(call["function"]["arguments"]),
                    })
                if not blocks:
                    blocks = [{"type": "text", "text": " "}]
                append("assistant", blocks)
                continue
            if role == "tool":
                append("user", [{
                    "type": "tool_result",
                    "tool_use_id": str(message.get("tool_call_id") or ""),
                    "content": _text(message.get("content")),
                }])
                continue
            append("user", [{"type": "text", "text": _text(message.get("content"))}])

        max_tokens = int(max_output_tokens if max_output_tokens is not None
                         else (self.config.max_output_tokens or 0))
        if max_tokens <= 0:
            max_tokens = 4096
        effort = _effort(self.config).lower()
        thinking_enabled = False
        if effort:
            if effort in _ANTHROPIC_BUDGETS:
                budget = _ANTHROPIC_BUDGETS[effort]
                budget = min(budget, max_tokens - 1024)
                if budget >= 1024:
                    effort_budget = budget
                    thinking_enabled = True
                else:
                    logger.warning(
                        "Anthropic extended thinking skipped for effort=%s because max_tokens=%d "
                        "leaves budget=%d (< 1024)",
                        effort, max_tokens, budget,
                    )
            elif effort == "off":
                pass
            else:
                pass
        payload: dict[str, Any] = {
            "model": self.config.model,
            "max_tokens": max_tokens,
            "messages": out_messages,
        }
        if system_parts:
            payload["system"] = "\n\n".join(system_parts)
        if tools:
            specs = _tool_specs(tools)
            if specs:
                payload["tools"] = [{
                    "name": spec["name"],
                    "description": spec["description"],
                    "input_schema": spec["parameters"],
                } for spec in specs]
                payload["tool_choice"] = {"type": "auto"}
        if thinking_enabled:
            payload["thinking"] = {"type": "enabled", "budget_tokens": effort_budget}
            payload["temperature"] = 1.0
        else:
            payload["temperature"] = self.config.temperature
            if effort == "off":
                payload["thinking"] = {"type": "disabled"}
            elif effort and effort not in _ANTHROPIC_BUDGETS:
                payload["output_config"] = {"effort": effort}
        return _merge_extra_body(payload, self.config)

    def _parse(self, data: Any) -> dict[str, Any]:
        if not isinstance(data, Mapping):
            raise DreamingLLMError("dreaming.llm returned an invalid response")
        blocks = data.get("content")
        if not isinstance(blocks, list):
            raise DreamingLLMError("dreaming.llm returned an invalid response")
        texts: list[str] = []
        reasoning: list[str] = []
        thinking_blocks: list[dict[str, Any]] = []
        calls: list[dict[str, Any]] = []
        for idx, block in enumerate(blocks):
            if not isinstance(block, Mapping):
                continue
            kind = str(block.get("type") or "")
            if kind == "text":
                tval = str(block.get("text") or "")
                if tval:
                    texts.append(tval)
            elif kind == "thinking":
                thought = block.get("thinking")
                if isinstance(thought, str) and thought:
                    reasoning.append(thought)
                saved: dict[str, Any] = {"type": "thinking", "thinking": str(thought or "")}
                if block.get("signature") is not None:
                    saved["signature"] = str(block.get("signature"))
                thinking_blocks.append(saved)
            elif kind == "redacted_thinking":
                saved = {"type": "redacted_thinking"}
                if block.get("data") is not None:
                    saved["data"] = block.get("data")
                thinking_blocks.append(saved)
            elif kind == "tool_use":
                raw_input = block.get("input")
                args = (raw_input if isinstance(raw_input, str)
                        else json.dumps(raw_input if raw_input is not None else {},
                                        ensure_ascii=False))
                calls.append({
                    "id": str(block.get("id") or f"toolu_{idx + 1}"),
                    "type": "function",
                    "function": {"name": str(block.get("name") or ""), "arguments": args},
                })
        if not calls and not texts and not thinking_blocks:
            raise DreamingLLMError("dreaming.llm returned an invalid response")
        out: dict[str, Any] = {"role": "assistant", "content": "".join(texts) or None}
        if reasoning:
            out["reasoning"] = "".join(reasoning)
        if thinking_blocks:
            out["thinking_blocks"] = thinking_blocks
        if calls:
            out["tool_calls"] = calls
        return out


# --------------------------------------------------------------------------- public helpers

def create_client(config: DreamingLLM) -> _BaseClient:
    """Return the client for ``config.protocol`` (unknown values fall back to chat)."""
    if config.protocol == "openai-responses":
        return OpenAIResponsesClient(config)
    if config.protocol == "anthropic":
        return AnthropicClient(config)
    return OpenAIChatClient(config)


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
