"""Protocol, provider, CLI-route and secret-handling tests for Dreaming model setup.

All requests are served by an in-process fake transport; no real database, paid
endpoint or environment secret is touched.
"""
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

CORE = Path(__file__).resolve().parent.parent / "core"
if str(CORE) not in sys.path:
    sys.path.insert(0, str(CORE))

from eventmem_core import daemon as daemon_module
from eventmem_core.daemon import Daemon, _sanitize_dream_config
from eventmem_core.dream_llm import (
    ANTHROPIC_VERSION,
    DreamingLLMError,
    create_client,
    message_tool_calls,
)
from eventmem_core.service_settings import SettingsFile
from eventmem_core.settings import (
    DREAM_DEFAULT_PATHS,
    CoreSettings,
    DreamingLLM,
    DreamingPolicy,
    DreamingProvider,
    apply,
    resolve_deep_run_llm,
    resolve_dreaming_llm,
)


TOOLS = [{
    "type": "function",
    "function": {
        "name": "mem_recall",
        "description": "Recall memory",
        "parameters": {
            "type": "object",
            "properties": {"query": {"type": "string"}},
            "required": ["query"],
        },
    },
}]

# A canonical openai-chat exchange: system -> user -> assistant tool call -> tool result.
MESSAGES = [
    {"role": "system", "content": "You are a planner."},
    {"role": "user", "content": "Find evidence."},
    {"role": "assistant", "content": None, "tool_calls": [{
        "id": "call_1", "type": "function",
        "function": {"name": "mem_recall", "arguments": "{\"query\": \"release\"}"},
    }]},
    {"role": "tool", "tool_call_id": "call_1", "content": "{\"events\": [1]}"},
]


class FakeResponse:
    def __init__(self, payload):
        self.payload = (payload if isinstance(payload, bytes)
                        else json.dumps(payload).encode("utf-8"))

    def read(self):
        return self.payload

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class FakeTransport:
    """Callable for ``urllib.request.urlopen`` that records requests."""

    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls = []

    def __call__(self, request, timeout=None):
        self.calls.append({
            "url": request.full_url,
            "method": request.get_method(),
            "headers": {k.lower(): v for k, v in request.header_items()},
            "body": json.loads(request.data.decode("utf-8")) if request.data else None,
            "timeout": timeout,
        })
        item = self.responses.pop(0)
        if isinstance(item, BaseException):
            raise item
        if isinstance(item, FakeResponse):
            return item
        return FakeResponse(item)


def config(**overrides):
    values = dict(
        provider_id="", protocol="openai-chat",
        base_url="http://127.0.0.1:9/v1", path="", model="fake-model",
        api_key="sk-test-secret", api_key_env="", reasoning_effort="",
        timeout=7.0, max_model_calls=20, max_tool_calls=30, temperature=0.3,
        context_tokens=262144, max_output_tokens=32768,
    )
    values.update(overrides)
    return DreamingLLM(**values)


def chat_response(content="", calls=None):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = calls
    return {"choices": [{"message": message}]}


class ProtocolTests(unittest.TestCase):
    def complete(self, cfg, transport, messages=None, tools=TOOLS, **kwargs):
        with patch("eventmem_core.dream_llm.urllib.request.urlopen", transport):
            return create_client(cfg).complete(messages or MESSAGES, tools=tools, **kwargs)

    def test_chat_payload_and_tool_parse(self):
        transport = FakeTransport(chat_response("Checking.", [{
            "id": "call_2", "type": "function",
            "function": {"name": "mem_recall", "arguments": "{\"query\": \"next\"}"},
        }]))
        cfg = config(reasoning_effort="high")
        result = self.complete(cfg, transport)

        call = transport.calls[0]
        self.assertEqual(call["url"], "http://127.0.0.1:9/v1/chat/completions")
        self.assertEqual(call["method"], "POST")
        self.assertEqual(call["headers"]["authorization"], "Bearer sk-test-secret")
        self.assertEqual(call["timeout"], 7.0)
        body = call["body"]
        self.assertEqual(body["model"], "fake-model")
        self.assertNotIn("temperature", body)
        self.assertEqual(body["max_completion_tokens"], 32768)
        self.assertEqual(body["reasoning_effort"], "high")
        self.assertEqual(body["tool_choice"], "auto")
        self.assertEqual(body["tools"][0]["type"], "function")
        self.assertEqual(body["tools"][0]["function"]["name"], "mem_recall")
        self.assertEqual(body["messages"][0], {"role": "system", "content": "You are a planner."})
        self.assertEqual(body["messages"][2]["content"], None)
        self.assertEqual(body["messages"][2]["tool_calls"][0]["id"], "call_1")
        self.assertEqual(body["messages"][3], {
            "role": "tool", "tool_call_id": "call_1", "content": "{\"events\": [1]}",
        })
        self.assertEqual(result["content"], "Checking.")
        self.assertEqual(result["tool_calls"][0]["id"], "call_2")
        self.assertEqual(result["tool_calls"][0]["function"]["name"], "mem_recall")
        self.assertEqual(message_tool_calls(result), [{
            "id": "call_2", "name": "mem_recall", "arguments": "{\"query\": \"next\"}",
        }])

    def test_chat_effort_and_omitted_output_budget(self):
        for effort, expected in [("", None), ("off", "none"), ("low", "low"),
                                 ("max", "max"), ("vendor-x", "vendor-x")]:
            transport = FakeTransport(chat_response("ok"))
            self.complete(config(reasoning_effort=effort), transport)
            body = transport.calls[0]["body"]
            if expected is None:
                self.assertNotIn("reasoning_effort", body)
            else:
                self.assertEqual(body["reasoning_effort"], expected)

        transport = FakeTransport(chat_response("ok"))
        self.complete(config(max_output_tokens=0), transport)
        self.assertNotIn("max_completion_tokens", transport.calls[0]["body"])
        self.assertNotIn("max_tokens", transport.calls[0]["body"])
        transport = FakeTransport(chat_response("ok"))
        self.complete(config(), transport, tools=None, max_output_tokens=1234)
        self.assertEqual(transport.calls[0]["body"]["max_tokens"], 1234)
        self.assertNotIn("max_completion_tokens", transport.calls[0]["body"])
        self.assertEqual(transport.calls[0]["body"]["temperature"], 0.3)
        self.assertNotIn("tools", transport.calls[0]["body"])

        transport = FakeTransport(chat_response("ok"))
        self.complete(config(reasoning_effort="medium"), transport,
                      tools=None, max_output_tokens=1234)
        body = transport.calls[0]["body"]
        self.assertEqual(body["max_completion_tokens"], 1234)
        self.assertNotIn("max_tokens", body)
        self.assertNotIn("temperature", body)

    def test_responses_roundtrip(self):
        first = {"output": [{
            "type": "function_call", "call_id": "call_2", "name": "mem_recall",
            "arguments": "{\"query\": \"next\"}",
        }]}
        second = {"output": [{"type": "message", "content": [
            {"type": "output_text", "text": "Final answer."},
        ]}]}
        transport = FakeTransport(first, second)
        cfg = config(protocol="openai-responses", base_url="https://api.openai.com/v1",
                     reasoning_effort="high")
        reply = self.complete(cfg, transport)
        body = transport.calls[0]["body"]
        self.assertEqual(transport.calls[0]["url"], "https://api.openai.com/v1/responses")
        self.assertEqual(body["instructions"], "You are a planner.")
        self.assertEqual(body["max_output_tokens"], 32768)
        self.assertEqual(body["reasoning"], {"effort": "high"})
        self.assertEqual(body["input"], [
            {"role": "user", "content": [{"type": "input_text", "text": "Find evidence."}]},
            {"type": "function_call", "call_id": "call_1", "name": "mem_recall",
             "arguments": "{\"query\": \"release\"}"},
            {"type": "function_call_output", "call_id": "call_1", "output": "{\"events\": [1]}"},
        ])
        self.assertEqual(body["tools"], [{
            "type": "function", "name": "mem_recall", "description": "Recall memory",
            "parameters": TOOLS[0]["function"]["parameters"],
        }])
        self.assertEqual(body["tool_choice"], "auto")
        self.assertNotIn("messages", body)
        self.assertEqual(reply["content"], None)
        self.assertEqual(reply["tool_calls"][0]["id"], "call_2")
        self.assertEqual(reply["tool_calls"][0]["function"]["arguments"], "{\"query\": \"next\"}")

        # Feed the tool round-trip back in; it must become function_call_output.
        followup = MESSAGES + [
            {"role": "assistant", "content": None, "tool_calls": reply["tool_calls"]},
            {"role": "tool", "tool_call_id": "call_2", "content": "{\"events\": [2]}"},
        ]
        final = self.complete(cfg, transport, messages=followup)
        second_items = transport.calls[1]["body"]["input"]
        self.assertEqual([item.get("type") for item in second_items if item.get("type")],
                         ["function_call", "function_call_output", "function_call",
                          "function_call_output"])
        self.assertEqual(second_items[4]["call_id"], "call_2")
        self.assertEqual(final["content"], "Final answer.")

        transport = FakeTransport(chat_response("ok"))
        self.complete(config(protocol="openai-responses", base_url="https://api.openai.com/v1",
                             reasoning_effort="off"), transport)
        self.assertEqual(transport.calls[0]["body"]["reasoning"], {"effort": "none"})
        self.assertEqual(transport.calls[0]["url"], "https://api.openai.com/v1/responses")

    def test_anthropic_roundtrip(self):
        first = {"content": [{"type": "tool_use", "id": "toolu_2", "name": "mem_recall",
                              "input": {"query": "next"}}]}
        second = {"content": [{"type": "text", "text": "Final answer."}]}
        transport = FakeTransport(first, second)
        cfg = config(protocol="anthropic", base_url="https://api.anthropic.com",
                     model="claude-fake", api_key="sk-ant-secret", reasoning_effort="high")
        reply = self.complete(cfg, transport)
        call = transport.calls[0]
        body = call["body"]
        self.assertEqual(call["url"], "https://api.anthropic.com/v1/messages")
        self.assertEqual(call["headers"]["x-api-key"], "sk-ant-secret")
        self.assertEqual(call["headers"]["anthropic-version"], ANTHROPIC_VERSION)
        self.assertNotIn("authorization", call["headers"])
        self.assertEqual(body["system"], "You are a planner.")
        self.assertEqual(body["max_tokens"], 32768)
        self.assertEqual(body["thinking"], {"type": "enabled", "budget_tokens": 8192})
        self.assertLess(body["thinking"]["budget_tokens"], body["max_tokens"])
        self.assertEqual(body["temperature"], 1.0)
        self.assertEqual(body["messages"], [
            {"role": "user", "content": [{"type": "text", "text": "Find evidence."}]},
            {"role": "assistant", "content": [{
                "type": "tool_use", "id": "call_1", "name": "mem_recall",
                "input": {"query": "release"},
            }]},
            {"role": "user", "content": [{
                "type": "tool_result", "tool_use_id": "call_1",
                "content": "{\"events\": [1]}",
            }]},
        ])
        self.assertEqual(body["tools"], [{
            "name": "mem_recall", "description": "Recall memory",
            "input_schema": TOOLS[0]["function"]["parameters"],
        }])
        self.assertEqual(body["tool_choice"], {"type": "auto"})
        self.assertNotIn("thinking", reply)
        self.assertEqual(reply["content"], None)
        self.assertEqual(reply["tool_calls"][0]["id"], "toolu_2")
        self.assertEqual(reply["tool_calls"][0]["function"]["name"], "mem_recall")
        self.assertEqual(json.loads(reply["tool_calls"][0]["function"]["arguments"]),
                         {"query": "next"})

        followup = MESSAGES + [
            {"role": "assistant", "content": None, "tool_calls": reply["tool_calls"]},
            {"role": "tool", "tool_call_id": "toolu_2", "content": "{\"events\": [2]}"},
        ]
        final = self.complete(cfg, transport, messages=followup)
        blocks = transport.calls[1]["body"]["messages"][-1]["content"]
        self.assertEqual([b["type"] for b in blocks], ["tool_result"])
        self.assertEqual(blocks[0]["tool_use_id"], "toolu_2")
        self.assertEqual(transport.calls[1]["body"]["messages"][-2]["role"], "assistant")
        self.assertEqual(final["content"], "Final answer.")

    def test_anthropic_effort_variants_and_budget_cap(self):
        def body_for(effort, **kw):
            transport = FakeTransport({"content": [{"type": "text", "text": "ok"}]})
            self.complete(config(protocol="anthropic", base_url="https://api.anthropic.com",
                                 reasoning_effort=effort, **kw), transport, tools=None)
            return transport.calls[0]["body"]

        blank = body_for("")
        self.assertNotIn("thinking", blank)
        self.assertNotIn("output_config", blank)
        self.assertEqual(blank["temperature"], 0.3)

        off = body_for("off")
        self.assertEqual(off["thinking"], {"type": "disabled"})
        self.assertEqual(off["temperature"], 0.3)

        low = body_for("low")
        self.assertEqual(low["thinking"], {"type": "enabled", "budget_tokens": 1024})
        self.assertEqual(low["temperature"], 1.0)

        maxed = body_for("max")
        self.assertEqual(maxed["thinking"], {"type": "enabled", "budget_tokens": 31744})
        self.assertLess(maxed["thinking"]["budget_tokens"], maxed["max_tokens"])

        # A small output budget clamps the thinking budget below max_tokens.
        high_small = body_for("high", max_output_tokens=2048)
        self.assertEqual(high_small["thinking"]["budget_tokens"], 1024)
        self.assertLess(high_small["thinking"]["budget_tokens"], 2048)

        tiny = body_for("high", max_output_tokens=1024)
        self.assertNotIn("thinking", tiny)
        self.assertEqual(tiny["temperature"], 0.3)

        custom = body_for("vendor-effort")
        self.assertEqual(custom["output_config"], {"effort": "vendor-effort"})
        self.assertNotIn("thinking", custom)
        self.assertEqual(custom["temperature"], 0.3)

        custom_small = body_for("vendor-effort", max_output_tokens=1024)
        self.assertEqual(custom_small["output_config"], {"effort": "vendor-effort"})
        self.assertEqual(custom_small["max_tokens"], 1024)

    def test_probe_is_plain_tiny_completion(self):
        cases = [
            ("openai-chat", "http://127.0.0.1:9/v1", chat_response("OK"), "max_tokens",
             "http://127.0.0.1:9/v1/chat/completions"),
            ("openai-responses", "https://api.openai.com/v1",
             {"output_text": "OK"}, "max_output_tokens",
             "https://api.openai.com/v1/responses"),
            ("anthropic", "https://api.anthropic.com",
             {"content": [{"type": "text", "text": "OK"}]}, "max_tokens",
             "https://api.anthropic.com/v1/messages"),
        ]
        for protocol, base_url, response, budget_key, expected_url in cases:
            with self.subTest(protocol=protocol):
                transport = FakeTransport(response)
                cfg = config(protocol=protocol, base_url=base_url,
                             model="probe-model", reasoning_effort="high")
                with patch("eventmem_core.dream_llm.urllib.request.urlopen", transport):
                    result = create_client(cfg).probe()
                body = transport.calls[0]["body"]
                self.assertEqual(transport.calls[0]["url"], expected_url)
                self.assertEqual(body[budget_key], 256)
                if protocol == "openai-chat":
                    self.assertNotIn("max_completion_tokens", body)
                self.assertNotIn("reasoning_effort", body)
                self.assertNotIn("reasoning", body)
                self.assertNotIn("thinking", body)
                self.assertNotIn("output_config", body)
                if protocol == "anthropic":
                    self.assertEqual(body["messages"][0]["content"][0]["text"],
                                     "Reply with OK.")
                elif protocol == "openai-responses":
                    self.assertEqual(body["input"][0]["content"][0]["text"],
                                     "Reply with OK.")
                else:
                    self.assertEqual(body["messages"][0]["content"], "Reply with OK.")
                self.assertEqual(result["ok"], True)
                self.assertEqual(result["model"], "probe-model")
                self.assertEqual(result["protocol"], protocol)
                self.assertEqual(result["reply"], "OK")
                self.assertIsInstance(result["latency_ms"], int)

    def test_extra_body_merges_for_every_protocol_without_credentials(self):
        extra = {
            "top_p": 0.8,
            "api_key": "sk-evil",
            "headers": {"X-Test": "1"},
            "nested": {"keep": 1, "access_token": "bad"},
        }
        responses = {
            "openai-chat": chat_response("ok"),
            "openai-responses": {
                "output": [{"type": "message", "content": [
                    {"type": "output_text", "text": "ok"}]}],
            },
            "anthropic": {"content": [{"type": "text", "text": "ok"}]},
        }
        for protocol, response in responses.items():
            with self.subTest(protocol=protocol):
                cfg = config(protocol=protocol, extra_body=extra)
                transport = FakeTransport(response)
                self.complete(cfg, transport)
                body = transport.calls[0]["body"]
                self.assertEqual(body["top_p"], 0.8)
                self.assertEqual(body["nested"], {"keep": 1})
                self.assertNotIn("api_key", body)
                self.assertNotIn("headers", body)
                self.assertNotIn("access_token", json.dumps(body))
                self.assertNotIn("extra_body", body)

    def test_list_models_urls_dedupe_and_errors(self):
        cases = [
            ("openai-chat", "http://host:9/v1", "", "http://host:9/v1/models"),
            ("openai-chat", "http://host:9", "/v1/chat/completions",
             "http://host:9/v1/models"),
            ("openai-responses", "https://host/v1", "",
             "https://host/v1/models"),
            ("anthropic", "https://api.anthropic.com", "",
             "https://api.anthropic.com/v1/models"),
            ("openai-chat", "http://host:9", "/custom/chat/completions",
             "http://host:9/custom/models"),
            ("openai-chat", "http://host:9", "/custom/path", "http://host:9/v1/models"),
        ]
        for protocol, base_url, path, expected_url in cases:
            with self.subTest(url=expected_url):
                transport = FakeTransport({"data": [{"id": "m2"}, {"id": "m1"}, {"id": "m2"}]})
                cfg = config(protocol=protocol, base_url=base_url, path=path)
                with patch("eventmem_core.dream_llm.urllib.request.urlopen", transport):
                    models = create_client(cfg).list_models()
                self.assertEqual(models, ["m2", "m1"])
                call = transport.calls[0]
                self.assertEqual(call["url"], expected_url)
                self.assertEqual(call["method"], "GET")
                self.assertEqual(call["timeout"], 7.0)
                if protocol == "anthropic":
                    self.assertEqual(call["headers"]["x-api-key"], "sk-test-secret")
                    self.assertEqual(call["headers"]["anthropic-version"], ANTHROPIC_VERSION)
                else:
                    self.assertEqual(call["headers"]["authorization"], "Bearer sk-test-secret")

        transport = FakeTransport({"data": "nope"})
        with patch("eventmem_core.dream_llm.urllib.request.urlopen", transport):
            with self.assertRaises(DreamingLLMError):
                create_client(config()).list_models()

        transport = FakeTransport({"something": "else"})
        with patch("eventmem_core.dream_llm.urllib.request.urlopen", transport):
            with self.assertRaises(DreamingLLMError):
                create_client(config(protocol="anthropic",
                                     base_url="https://api.anthropic.com")).list_models()

    def test_http_error_wrapped_with_status_and_endpoint(self):
        cfg = config()
        request_url = "http://127.0.0.1:9/v1/chat/completions"
        error = urllib.error.HTTPError(
            request_url, 401, "Unauthorized", {},
            io.BytesIO(b'{"error": "invalid api key sk-test-secret"}'))
        transport = FakeTransport(error)
        with patch("eventmem_core.dream_llm.urllib.request.urlopen", transport):
            with self.assertRaises(DreamingLLMError) as caught:
                create_client(cfg).complete(MESSAGES)
        self.assertEqual(caught.exception.status, 401)
        self.assertEqual(caught.exception.endpoint, request_url)
        self.assertIn("HTTP 401", str(caught.exception))
        self.assertIn("invalid api key", str(caught.exception))

        transport = FakeTransport(urllib.error.URLError("connection refused"))
        with patch("eventmem_core.dream_llm.urllib.request.urlopen", transport):
            with self.assertRaises(DreamingLLMError) as caught:
                create_client(cfg).complete(MESSAGES)
        self.assertIsNone(caught.exception.status)
        self.assertIn("URLError", str(caught.exception))

        transport = FakeTransport(FakeResponse(b"not-json"))
        with patch("eventmem_core.dream_llm.urllib.request.urlopen", transport):
            with self.assertRaises(DreamingLLMError) as caught:
                create_client(cfg).complete(MESSAGES)
        self.assertIn("invalid JSON", str(caught.exception))

    def test_unavailable_client_raises_without_network(self):
        transport = FakeTransport()
        with patch("eventmem_core.dream_llm.urllib.request.urlopen", transport):
            with self.assertRaises(DreamingLLMError):
                create_client(config(model="")).complete(MESSAGES)
            with self.assertRaises(DreamingLLMError):
                create_client(config(base_url="")).list_models()
        self.assertEqual(transport.calls, [])


class ProviderSettingsTests(unittest.TestCase):
    def test_defaults_and_legacy_llm_remain_compatible(self):
        self.assertEqual(DREAM_DEFAULT_PATHS, {
            "openai-chat": "/v1/chat/completions",
            "openai-responses": "/v1/responses",
            "anthropic": "/v1/messages",
        })
        llm = DreamingLLM()
        self.assertEqual(llm.protocol, "openai-chat")
        self.assertEqual(llm.context_tokens, 262144)
        self.assertEqual(llm.max_output_tokens, 32768)
        self.assertEqual(llm.timeout, 120.0)
        self.assertEqual(llm.max_model_calls, 20)
        self.assertEqual(llm.max_tool_calls, 30)

        legacy = DreamingLLM(base_url="http://127.0.0.1:9/v1", model="legacy-model")
        policy = DreamingPolicy(llm=legacy)
        self.assertEqual(resolve_dreaming_llm(policy), legacy)
        self.assertEqual(resolve_dreaming_llm(policy, deep=True), legacy)

        updated = apply(CoreSettings(), {
            "dreaming": {"llm": {"base_url": "http://127.0.0.1:9/v1", "model": "legacy-model"}},
        })
        self.assertEqual(updated.dreaming.llm.base_url, "http://127.0.0.1:9/v1")
        self.assertEqual(updated.dreaming.llm.model, "legacy-model")
        self.assertEqual(updated.dreaming.llm.context_tokens, 262144)
        self.assertTrue(updated.dreaming.llm.provider_id == "")

    def test_provider_resolution_merges_connection_and_selection(self):
        p1 = DreamingProvider(
            id="p1", name="Responses", protocol="openai-responses",
            base_url="https://api.example.test/v1", api_key="sk-p1",
            models=("m1", "m2"), reasoning_effort="low", timeout=30.0,
            temperature=0.1, context_tokens=64000, max_output_tokens=4096,
        )
        p2 = DreamingProvider(
            id="p2", name="Anthropic", protocol="anthropic",
            base_url="https://api.anthropic.com", api_key_env="ANTHROPIC_API_KEY",
            models=("claude-x",), reasoning_effort="high",
        )
        policy = DreamingPolicy(
            providers=(p1, p2),
            llm=DreamingLLM(provider_id="p1", model="m2", max_model_calls=7,
                            max_tool_calls=3),
            deep_llm=DreamingLLM(provider_id="p2", model="", reasoning_effort="max"),
        )

        active = resolve_dreaming_llm(policy)
        self.assertEqual(active.provider_id, "p1")
        self.assertEqual(active.protocol, "openai-responses")
        self.assertEqual(active.base_url, "https://api.example.test/v1")
        self.assertEqual(active.model, "m2")
        self.assertEqual(active.reasoning_effort, "low")  # selection blank -> provider default
        self.assertEqual(active.api_key, "sk-p1")
        self.assertEqual(active.timeout, 30.0)
        self.assertEqual(active.temperature, 0.1)
        self.assertEqual(active.context_tokens, 64000)
        self.assertEqual(active.max_output_tokens, 4096)
        self.assertEqual(active.max_model_calls, 7)
        self.assertEqual(active.max_tool_calls, 3)

        deep = resolve_dreaming_llm(policy, deep=True)
        self.assertEqual(deep.provider_id, "p2")
        self.assertEqual(deep.protocol, "anthropic")
        self.assertEqual(deep.base_url, "https://api.anthropic.com")
        self.assertEqual(deep.model, "claude-x")  # blank selection -> provider's first model
        self.assertEqual(deep.reasoning_effort, "max")
        self.assertEqual(deep.api_key, "")
        self.assertEqual(deep.api_key_env, "ANTHROPIC_API_KEY")
        self.assertEqual(deep.max_model_calls, 20)  # selection still owns call budgets
        self.assertEqual(deep.max_tool_calls, 30)

        # Explicit deep_llm selection effort overrides the provider default.
        explicit = replace(policy, deep_llm=DreamingLLM(
            provider_id="p2", model="claude-x", reasoning_effort="off"))
        self.assertEqual(resolve_dreaming_llm(explicit, deep=True).reasoning_effort, "off")

    def test_deep_run_overrides(self):
        p1 = DreamingProvider(id="p1", name="P1", protocol="openai-chat",
                              base_url="http://127.0.0.1:9/v1", api_key="sk-1",
                              models=("m1", "m2"), reasoning_effort="low")
        p2 = DreamingProvider(id="p2", name="P2", protocol="anthropic",
                              base_url="https://api.anthropic.com",
                              api_key_env="ANTHROPIC_API_KEY",
                              models=("claude-x",), reasoning_effort="high")
        policy = DreamingPolicy(
            providers=(p1, p2),
            llm=DreamingLLM(provider_id="p1", model="m1", reasoning_effort="off",
                            max_model_calls=6, max_tool_calls=4),
        )

        base = resolve_deep_run_llm(policy)
        self.assertEqual((base.provider_id, base.model, base.reasoning_effort),
                         ("p1", "m1", "off"))
        self.assertEqual(base.max_model_calls, 6)

        switched = resolve_deep_run_llm(policy, provider_id="p2", model="claude-x")
        self.assertEqual((switched.provider_id, switched.protocol, switched.model),
                         ("p2", "anthropic", "claude-x"))
        self.assertEqual(switched.reasoning_effort, "high")  # chosen provider default
        self.assertEqual(switched.api_key_env, "ANTHROPIC_API_KEY")

        # A bare model uniquely owned by another provider switches to it.
        bare = resolve_deep_run_llm(policy, model="claude-x")
        self.assertEqual((bare.provider_id, bare.model), ("p2", "claude-x"))
        active_bare = resolve_deep_run_llm(policy, model="m2")
        self.assertEqual((active_bare.provider_id, active_bare.model), ("p1", "m2"))
        self.assertEqual(active_bare.reasoning_effort, "off")  # same active provider

        custom = resolve_deep_run_llm(policy, provider_id="p2", reasoning_effort="vendor-x")
        self.assertEqual((custom.provider_id, custom.reasoning_effort), ("p2", "vendor-x"))
        explicit_blank = resolve_deep_run_llm(policy, reasoning_effort="")
        self.assertEqual(explicit_blank.reasoning_effort, "off")  # blank does not clear

        with self.assertRaises(ValueError):
            resolve_deep_run_llm(policy, provider_id="missing")
        with self.assertRaises(ValueError):
            resolve_deep_run_llm(policy, reasoning_effort="bad effort")

    def test_apply_provider_partial_update_preserves_fields_and_secret(self):
        first = apply(CoreSettings(), {"dreaming": {
            "providers": [{
                "id": "p1", "name": "One", "protocol": "openai-responses",
                "base_url": "https://api.example.test/v1", "api_key": "sk-secret",
                "api_key_env": "OLD_ENV", "models": ["m1", "m2"], "timeout": 30,
                "reasoning_effort": "low", "context_tokens": 64000,
                "max_output_tokens": 4096,
            }],
            "llm": {"provider_id": "p1", "model": "m2"},
        }})
        self.assertEqual(first.dreaming.providers[0].api_key, "sk-secret")
        self.assertEqual(first.dreaming.llm.provider_id, "p1")

        second = apply(first, {"dreaming": {"providers": [{
            "id": "p1", "name": "Renamed", "api_key": "", "has_api_key": True,
        }]}})
        p = second.dreaming.providers[0]
        self.assertEqual(p.name, "Renamed")
        self.assertEqual(p.api_key, "sk-secret")  # blank means keep
        self.assertEqual(p.protocol, "openai-responses")
        self.assertEqual(p.base_url, "https://api.example.test/v1")
        self.assertEqual(p.models, ("m1", "m2"))
        self.assertEqual(p.timeout, 30.0)
        self.assertEqual(p.reasoning_effort, "low")
        self.assertEqual(p.context_tokens, 64000)
        self.assertEqual(p.max_output_tokens, 4096)
        self.assertEqual(second.dreaming.llm.provider_id, "p1")

        third = apply(second, {"dreaming": {"providers": [{
            "id": "p1", "api_key": "sk-new",
        }]}})
        self.assertEqual(third.dreaming.providers[0].api_key, "sk-new")

    def test_apply_validation_reports_and_rejects(self):
        base = CoreSettings()
        invalid_cases = [
            ({"dreaming": {"llm": {"protocol": "grpc"}}}, "protocol"),
            ({"dreaming": {"llm": {"base_url": "ftp://host/v1"}}}, "base_url"),
            ({"dreaming": {"llm": {"base_url": "http://user:pass@host/v1"}}}, "base_url"),
            ({"dreaming": {"llm": {"base_url": "http://host/v1?key=secret"}}}, "base_url"),
            ({"dreaming": {"llm": {"base_url": "http://host:99999/v1"}}}, "base_url"),
            ({"dreaming": {"llm": {"reasoning_effort": "bad effort"}}}, "reasoning_effort"),
            ({"dreaming": {"llm": {"context_tokens": 256}}}, "context_tokens"),
            ({"dreaming": {"llm": {"max_output_tokens": 4096, "context_tokens": 4096}}},
             "max_output_tokens"),
            ({"dreaming": {"llm": {"timeout": 0}}}, "timeout"),
            ({"dreaming": {"llm": {"temperature": 3}}}, "temperature"),
            ({"dreaming": {"llm": {"max_model_calls": 0}}}, "max_model_calls"),
            ({"dreaming": {"providers": [{"base_url": "http://host/v1"}]}},
             "providers[0].id"),
            ({"dreaming": {"providers": [
                {"id": "p1", "base_url": "http://host/v1"},
                {"id": "p1", "base_url": "http://host2/v1"},
            ]}}, "重复 id"),
            ({"dreaming": {"providers": [
                {"id": "p1", "base_url": "http://user@host/v1"},
            ]}}, "base_url"),
            ({"dreaming": {"providers": [
                {"id": "p1", "base_url": "http://host/v1", "max_output_tokens": 999999},
            ]}}, "max_output_tokens"),
            ({"dreaming": {"providers": [
                {"id": "p1", "base_url": "http://host/v1", "models": ["a"], "api_key": "k"},
                {"id": "p1", "base_url": "http://host2/v1", "models": ["b"]},
            ]}}, "重复 id"),
        ]
        for mapping, expected in invalid_cases:
            with self.subTest(expected=expected, mapping=mapping):
                warnings = []
                result = apply(base, mapping, warn=warnings.append)
                self.assertTrue(warnings, "validation should warn")
                self.assertTrue(any(expected in w for w in warnings), warnings)
                self.assertEqual(result, base)
                with self.assertRaises(ValueError):
                    apply(base, mapping, strict=True)

        good = apply(base, {
            "dreaming": {
                "providers": [{
                    "id": "p1", "name": "Anthropic", "protocol": "anthropic",
                    "base_url": "https://api.anthropic.com",
                    "api_key_env": "ANTHROPIC_API_KEY", "models": "claude-a, claude-b",
                    "reasoning_effort": "high", "temperature": 1.0,
                }],
                "llm": {"provider_id": "p1", "model": "claude-a",
                        "reasoning_effort": "vendor-x"},
                "deep_llm": None,
            },
        }, strict=True)
        p = good.dreaming.providers[0]
        self.assertEqual(p.models, ("claude-a", "claude-b"))
        self.assertEqual(p.api_key_env, "ANTHROPIC_API_KEY")
        self.assertEqual(good.dreaming.llm.reasoning_effort, "vendor-x")
        self.assertIsNone(good.dreaming.deep_llm)

        cleared = apply(good, {"dreaming": {"providers": None}}, strict=True)
        self.assertEqual(cleared.dreaming.providers, ())
        for bad in (
            {"dreaming": {"llm": {"extra_body": {"api_key": "x"}}}},
            {"dreaming": {"llm": {"extra_body": {"headers": {"X": "1"}}}}},
            {"dreaming": {"llm": {"extra_body": ["not", "an", "object"]}}},
            {"dreaming": {"providers": [{
                "id": "p1", "base_url": "http://host/v1",
                "extra_body": {"Authorization": "Bearer x"},
            }]}},
        ):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    apply(base, bad, strict=True)

    def test_apply_extra_body_roundtrip_preserves_and_merges_per_provider(self):
        first = apply(CoreSettings(), {"dreaming": {
            "providers": [{
                "id": "p1", "name": "One", "protocol": "openai-responses",
                "base_url": "https://api.example.test/v1", "api_key": "sk-secret",
                "models": ["m1"], "extra_body": {"top_p": 0.7, "nested": {"k": 1}},
            }],
            "llm": {"provider_id": "p1", "model": "m1",
                    "extra_body": {"top_p": 0.5}},
        }}, strict=True)
        self.assertEqual(first.dreaming.providers[0].extra_body,
                         {"top_p": 0.7, "nested": {"k": 1}})
        resolved = resolve_dreaming_llm(first.dreaming)
        self.assertEqual(resolved.extra_body, {"top_p": 0.7, "nested": {"k": 1}})

        # Editing the provider form without extra_body keeps the stored mapping.
        renamed = apply(first, {"dreaming": {"providers": [{
            "id": "p1", "name": "Renamed",
        }]}})
        self.assertEqual(renamed.dreaming.providers[0].extra_body,
                         {"top_p": 0.7, "nested": {"k": 1}})
        # The selection override still works when the provider has its own mapping.
        override = apply(renamed, {"dreaming": {"llm": {
            "provider_id": "p1", "model": "m1", "extra_body": {"top_p": 0.9},
        }}})
        self.assertEqual(override.dreaming.llm.extra_body, {"top_p": 0.9})

    def test_settings_file_keeps_secret_until_env_switch(self):
        with tempfile.TemporaryDirectory() as tmp:
            sf = SettingsFile(tmp)
            first = sf.write({"dreaming": {
                "providers": [{
                    "id": "p1", "name": "One", "protocol": "anthropic",
                    "base_url": "https://api.anthropic.com",
                    "models": ["claude-x"], "api_key": "sk-ant-secret",
                    "api_key_env": "OLD_ENV",
                }],
                "llm": {"provider_id": "p1", "model": "claude-x"},
            }})
            self.assertEqual(first.dreaming.providers[0].api_key, "sk-ant-secret")

            # UI edit sends the full provider form except for the write-only key.
            second = sf.write({"dreaming": {"providers": [{
                "id": "p1", "name": "Renamed", "protocol": "anthropic",
                "base_url": "https://api.anthropic.com", "models": ["claude-x"],
                "api_key_env": "OLD_ENV",
            }]}})
            self.assertEqual(second.dreaming.providers[0].name, "Renamed")
            self.assertEqual(second.dreaming.providers[0].api_key, "sk-ant-secret")
            self.assertIn("sk-ant-secret", Path(sf.path).read_text(encoding="utf-8"))

            # Switching the environment variable intentionally drops the old literal.
            third = sf.write({"dreaming": {"providers": [{
                "id": "p1", "name": "Renamed", "protocol": "anthropic",
                "base_url": "https://api.anthropic.com", "models": ["claude-x"],
                "api_key_env": "NEW_ENV",
            }]}})
            self.assertEqual(third.dreaming.providers[0].api_key, "")
            self.assertEqual(third.dreaming.providers[0].api_key_env, "NEW_ENV")
            self.assertNotIn("sk-ant-secret", Path(sf.path).read_text(encoding="utf-8"))

            # The UI's explicit clear control removes the stored literal.
            fourth = sf.write({"dreaming": {"providers": [{
                "id": "p1", "name": "Renamed", "protocol": "anthropic",
                "base_url": "https://api.anthropic.com", "models": ["claude-x"],
                "api_key_env": "NEW_ENV", "clear_api_key": True,
            }]}})
            self.assertEqual(fourth.dreaming.providers[0].api_key, "")
            self.assertNotIn("clear_api_key", Path(sf.path).read_text(encoding="utf-8"))
            self.assertNotIn("sk-ant-secret", Path(sf.path).read_text(encoding="utf-8"))

            # Invalid writes are rejected before touching the YAML file.
            before = Path(sf.path).read_text(encoding="utf-8")
            with self.assertRaises(ValueError):
                sf.write({"dreaming": {"providers": [{
                    "id": "p1", "protocol": "anthropic",
                    "base_url": "http://user:pass@host/v1",
                }]}})
            self.assertEqual(Path(sf.path).read_text(encoding="utf-8"), before)


class DaemonDreamSetupTests(unittest.TestCase):
    def make_daemon(self, dreaming=None, store=None):
        settings = CoreSettings(db_path="", dreaming=dreaming or DreamingPolicy())
        return Daemon(settings, settings_store=store)

    def test_models_route_uses_stored_provider(self):
        provider = DreamingProvider(
            id="p1", name="Anthropic", protocol="anthropic",
            base_url="https://api.anthropic.com", api_key="sk-ant-stored",
            models=("claude-a", "claude-b"), reasoning_effort="high",
        )
        daemon = self.make_daemon(DreamingPolicy(providers=(provider,)))
        created = []

        class FakeClient:
            def __init__(self, config):
                created.append(config)
                self.config = config

            def list_models(self):
                return ["claude-a", "claude-b", "claude-c"]

        with patch.object(daemon, "dream_engine", return_value=object()), \
                patch.object(daemon_module, "create_client", FakeClient):
            status, payload = daemon.dream_route("POST", ["models"], {"provider_id": "p1"})

        self.assertEqual(status, 200)
        self.assertEqual(payload["models"], ["claude-a", "claude-b", "claude-c"])
        self.assertEqual(payload["protocol"], "anthropic")
        self.assertEqual(payload["provider_id"], "p1")
        self.assertEqual(payload["count"], 3)
        self.assertEqual(created[0].base_url, "https://api.anthropic.com")
        self.assertEqual(created[0].api_key, "sk-ant-stored")
        self.assertEqual(created[0].model, "claude-a")
        self.assertEqual(created[0].reasoning_effort, "high")

    def test_models_and_probe_accept_drafts(self):
        daemon = self.make_daemon()
        created = []

        class FakeClient:
            def __init__(self, config):
                created.append(config)
                self.config = config

            def list_models(self):
                return ["m1"]

            def probe(self):
                return {"ok": True, "model": "m1", "protocol": self.config.protocol,
                        "latency_ms": 3, "reply": "OK"}

        with patch.object(daemon, "dream_engine", return_value=object()), \
                patch.object(daemon_module, "create_client", FakeClient):
            status, payload = daemon.dream_route("POST", ["models"], {
                "protocol": "openai-responses",
                "base_url": "https://api.example.test/v1", "path": "",
                "api_key": "sk-draft", "api_key_env": "DRAFT_ENV",
            })
            self.assertEqual(status, 200)
            self.assertEqual(payload["models"], ["m1"])
            self.assertEqual(payload["provider_id"], "")
            cfg = created[0]
            self.assertEqual(cfg.protocol, "openai-responses")
            self.assertEqual(cfg.api_key, "sk-draft")
            self.assertEqual(cfg.api_key_env, "DRAFT_ENV")
            self.assertEqual(cfg.path, "")
            self.assertEqual(cfg.reasoning_effort, "")

            status, payload = daemon.dream_route("POST", ["probe"], {
                "protocol": "openai-responses", "base_url": "https://api.example.test/v1",
                "model": "m1", "reasoning_effort": "high", "timeout": 9,
            })
            self.assertEqual(status, 200)
            self.assertEqual(payload["ok"], True)
            self.assertEqual(payload["protocol"], "openai-responses")
            self.assertEqual(payload["provider_id"], "")
            self.assertEqual(created[1].model, "m1")
            self.assertEqual(created[1].reasoning_effort, "high")
            self.assertEqual(created[1].timeout, 9.0)

    def test_models_probe_drop_stored_key_when_env_switches(self):
        provider = DreamingProvider(
            id="p1", name="Anthropic", protocol="anthropic",
            base_url="https://api.anthropic.com", api_key="sk-old",
            api_key_env="OLD_ENV", models=("claude-a",),
        )
        daemon = self.make_daemon(DreamingPolicy(providers=(provider,)))
        created = []

        class FakeClient:
            def __init__(self, config):
                created.append(config)
                self.config = config

            def list_models(self):
                return ["claude-a"]

        with patch.object(daemon, "dream_engine", return_value=object()), \
                patch.object(daemon_module, "create_client", FakeClient):
            # Editing only the provider's env var in the form keeps the key write-only.
            status, _ = daemon.dream_route("POST", ["models"], {
                "provider_id": "p1", "api_key_env": "NEW_ENV",
            })
            self.assertEqual(status, 200)
            self.assertEqual(created[-1].api_key, "")
            self.assertEqual(created[-1].api_key_env, "NEW_ENV")

            # Untouched env (or omitted env) still reuses the stored literal.
            status, _ = daemon.dream_route("POST", ["models"], {"provider_id": "p1"})
            self.assertEqual(status, 200)
            self.assertEqual(created[-1].api_key, "sk-old")
            self.assertEqual(created[-1].api_key_env, "OLD_ENV")

            # Typing a new key alongside the new env wins over both.
            status, _ = daemon.dream_route("POST", ["models"], {
                "provider_id": "p1", "api_key_env": "NEW_ENV", "api_key": "sk-new",
            })
            self.assertEqual(status, 200)
            self.assertEqual(created[-1].api_key, "sk-new")
            self.assertEqual(created[-1].api_key_env, "NEW_ENV")

    def test_models_and_probe_validation(self):
        daemon = self.make_daemon()
        with patch.object(daemon, "dream_engine", return_value=object()):
            status, payload = daemon.dream_route("POST", ["probe"], {
                "base_url": "https://api.example.test/v1",
            })
            self.assertEqual(status, 400)
            self.assertIn("model is required", payload["error"])

            status, payload = daemon.dream_route("POST", ["models"], {
                "provider_id": "missing",
            })
            self.assertEqual(status, 400)
            self.assertIn("unknown provider", payload["error"])

            status, payload = daemon.dream_route("POST", ["models"], {
                "provider_id": "missing", "base_url": "https://api.example.test/v1",
                "protocol": "chatty", "model": "m1",
            })
            self.assertEqual(status, 400)
            self.assertIn("unknown protocol", payload["error"])

            status, payload = daemon.dream_route("POST", ["models"], {
                "protocol": "anthropic",
            })
            self.assertEqual(status, 400)
            self.assertIn("base_url is required", payload["error"])

            status, payload = daemon.dream_route("POST", ["models"], {
                "base_url": "http://user:pass@host/v1",
            })
            self.assertEqual(status, 400)
            self.assertIn("base_url", payload["error"])

    def test_errors_are_scrubbed_and_sanitized(self):
        provider = DreamingProvider(
            id="p1", name="P1", base_url="https://api.example.test/v1",
            api_key="sk-stored-secret", models=("m1",),
        )
        daemon = self.make_daemon(DreamingPolicy(providers=(provider,)))

        class FailingClient:
            def __init__(self, config):
                self.config = config

            def probe(self):
                raise DreamingLLMError(
                    "dreaming.llm request failed: HTTP 502: bad key sk-stored-secret "
                    "and sk-body-secret", status=502)

        with patch.object(daemon, "dream_engine", return_value=object()), \
                patch.object(daemon_module, "create_client", FailingClient):
            status, payload = daemon.dream_route("POST", ["probe"], {
                "provider_id": "p1", "model": "m1", "api_key": "sk-body-secret",
            })
        self.assertEqual(status, 502)
        self.assertIn("HTTP 502", payload["error"])
        self.assertNotIn("sk-stored-secret", json.dumps(payload))
        self.assertNotIn("sk-body-secret", json.dumps(payload))
        self.assertIn("[redacted]", payload["error"])

    def test_config_view_hides_provider_and_dotted_secrets(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "settings.yaml").write_text(
                "dreaming:\n"
                "  llm:\n"
                "    provider_id: p1\n"
                "    model: claude-x\n"
                "    api_key: sk-direct-override\n"
                "  providers:\n"
                "    - id: p1\n"
                "      name: Anthropic\n"
                "      protocol: anthropic\n"
                "      base_url: https://api.anthropic.com\n"
                "      api_key: sk-provider-secret\n"
                "      api_key_env: ANTHROPIC_API_KEY\n"
                "      models: [claude-x]\n",
                encoding="utf-8",
            )
            sf = SettingsFile(root)
            daemon = Daemon(sf.load(), settings_store=sf)
            view = daemon.config_view()
            dumped = json.dumps(view)
            self.assertNotIn("sk-direct-override", dumped)
            self.assertNotIn("sk-provider-secret", dumped)
            effective = view["effective"]["dreaming"]
            self.assertNotIn("api_key", effective["llm"])
            self.assertEqual(effective["llm"]["has_api_key"], True)
            self.assertEqual(effective["providers"][0]["has_api_key"], True)
            self.assertNotIn("api_key", effective["providers"][0])
            overrides = view["overrides"]["dreaming"]
            self.assertEqual(overrides["llm"]["has_api_key"], True)
            self.assertNotIn("api_key", overrides["llm"])
            self.assertEqual(overrides["providers"][0]["has_api_key"], True)
            self.assertNotIn("api_key", overrides["providers"][0])

        sanitized = _sanitize_dream_config({"dreaming.llm.api_key": "sk-dotted"})
        self.assertNotIn("sk-dotted", json.dumps(sanitized))
        self.assertNotIn("api_key", json.dumps(sanitized))

    def test_model_route_404_is_still_not_found(self):
        daemon = self.make_daemon()
        with patch.object(daemon, "dream_engine", return_value=object()):
            status, payload = daemon.dream_route("POST", ["estimat"], {})
        self.assertEqual(status, 404)
        self.assertEqual(payload, {"error": "not found"})

    def test_v070_high_redirect_strips_credentials_and_blocks_disallowed_schemes(self):
        import urllib.error
        import urllib.request
        from eventmem_core.dream_llm import _SafeRedirectHandler, _request_json

        handler = _SafeRedirectHandler()
        req = urllib.request.Request(
            "https://origin.example/v1/chat/completions",
            headers={"Authorization": "Bearer sk-secret", "x-api-key": "sk-ant"},
        )
        hop = handler.redirect_request(
            req, None, 302, "Found", {}, "https://other.example/next",
        )
        self.assertNotIn("Authorization", hop.headers)
        self.assertNotIn("X-api-key", hop.headers)
        self.assertNotIn("Authorization", hop.unredirected_hdrs)
        with self.assertRaises(urllib.error.URLError):
            handler.redirect_request(req, None, 302, "Found", {}, "ftp://other.example/x")
        file_req = urllib.request.Request("file:///etc/passwd")
        with self.assertRaises(DreamingLLMError):
            _request_json(config(protocol="openai-chat"), file_req)

    def test_v070_high_anthropic_thinking_blocks_and_effort_case(self):
        from eventmem_core.dream_llm import AnthropicClient

        cfg = config(protocol="anthropic", base_url="https://api.anthropic.com",
                     model="claude-x", reasoning_effort="HIGH", max_output_tokens=16384)
        client = AnthropicClient(cfg)
        parsed = client._parse({
            "content": [
                {"type": "thinking", "thinking": "step 1", "signature": "sig-abc"},
                {"type": "tool_use", "id": "tu_1", "name": "recall", "input": {"q": "hi"}},
            ],
        })
        self.assertEqual(parsed["thinking_blocks"][0]["signature"], "sig-abc")
        payload = client._payload(
            [
                {"role": "user", "content": ""},
                parsed,
                {"role": "tool", "tool_call_id": "tu_1", "content": "ok"},
            ],
            tools=None, max_output_tokens=16384,
        )
        self.assertEqual(payload["thinking"]["type"], "enabled")
        assistant_blocks = payload["messages"][1]["content"]
        self.assertEqual(assistant_blocks[0]["type"], "thinking")
        self.assertEqual(assistant_blocks[0]["signature"], "sig-abc")
        self.assertEqual(assistant_blocks[1]["type"], "tool_use")
        self.assertTrue(payload["messages"][0]["content"][0]["text"])

    def test_v070_high_deep_llm_does_not_inherit_llm_credentials(self):
        from eventmem_core.settings import CoreSettings, apply

        merged = {
            "dreaming": {
                "enabled": True,
                "llm": {
                    "provider_id": "p-main",
                    "protocol": "openai-chat",
                    "base_url": "https://api.openai.com/v1",
                    "api_key": "sk-openai-only",
                    "model": "gpt-4o-mini",
                    "reasoning_effort": "high",
                },
                "deep_llm": {
                    "protocol": "anthropic",
                    "base_url": "https://api.anthropic.com",
                    "api_key_env": "ANTHROPIC_API_KEY",
                    "model": "claude-sonnet-4",
                },
            },
        }
        s = apply(CoreSettings(), merged, strict=True)
        self.assertIsNotNone(s.dreaming.deep_llm)
        self.assertEqual(s.dreaming.deep_llm.api_key, "")
        self.assertEqual(s.dreaming.deep_llm.provider_id, "")
        self.assertEqual(s.dreaming.deep_llm.api_key_env, "ANTHROPIC_API_KEY")
        self.assertEqual(s.dreaming.deep_llm.reasoning_effort, "")


if __name__ == "__main__":
    unittest.main()
