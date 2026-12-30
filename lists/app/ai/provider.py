"""HA-lists — AI provider abstraction (Gemini / Claude / Ollama).

Mirrors `HA-storage/storage/app/ai_client.py` but consumes config from the
Storage bridge instead of a local `config` table.  Returns parsed JSON.
"""

from __future__ import annotations

import json
import logging
import re
import time
from typing import Any

import httpx

from . import storage_client

logger = logging.getLogger(__name__)

_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models/"
_MAX_RETRIES = 4
_PROVIDER_TIMEOUT = 120.0


# ── Raw provider calls ──────────────────────────────────────────────────────


def _call_gemini(prompt: str, api_key: str, model: str) -> tuple[str, dict]:
    if not api_key:
        raise RuntimeError("Gemini API key not configured (set ai_gemini_api_key in add-on options)")
    url = f"{_GEMINI_BASE_URL}{model}:generateContent"
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"response_mime_type": "application/json"},
    }
    with httpx.Client(timeout=_PROVIDER_TIMEOUT) as client:
        # The key goes in a header: in the URL, any request error would print
        # it into the add-on log.
        resp = client.post(url, json=payload, headers={"x-goog-api-key": api_key})
    if resp.status_code in (401, 403):
        storage_client.invalidate_cache()
    resp.raise_for_status()
    data = resp.json()
    usage = data.get("usageMetadata", {})
    stats = {
        "in": usage.get("promptTokenCount") or 0,
        "out": usage.get("candidatesTokenCount") or 0,
    }
    return data["candidates"][0]["content"]["parts"][0]["text"], stats


def _call_ollama(prompt: str, url: str, model: str) -> tuple[str, dict]:
    if not url:
        raise RuntimeError("Ollama URL not configured (set ai_ollama_url in add-on options)")
    with httpx.Client(timeout=_PROVIDER_TIMEOUT) as client:
        resp = client.post(
            f"{url.rstrip('/')}/api/chat",
            json={
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "format": "json",
                "stream": False,
            },
        )
    resp.raise_for_status()
    data = resp.json()
    return data["message"]["content"], {
        "in": data.get("prompt_eval_count") or 0,
        "out": data.get("eval_count") or 0,
    }


def _claude_response_text(response) -> str:
    """Join the text blocks of a Claude response.

    Newer models think by default, so content[0] may be a thinking block.
    """
    if response.stop_reason == "max_tokens":
        logger.warning("Claude response hit max_tokens; output may be truncated")
    return "".join(b.text for b in response.content if b.type == "text")


def _call_claude(prompt: str, api_key: str, model: str) -> tuple[str, dict]:
    if not api_key:
        raise RuntimeError("Claude API key not configured (set ai_claude_api_key in add-on options)")
    try:
        import anthropic as _anthropic
    except ImportError as exc:
        raise RuntimeError(
            "Claude provider selected but the 'anthropic' package is not installed"
        ) from exc
    client = _anthropic.Anthropic(api_key=api_key, max_retries=0)  # we retry ourselves
    response = client.messages.create(
        model=model or "claude-haiku-5-5",
        max_tokens=16000,
        messages=[{"role": "user", "content": prompt}],
    )
    usage = response.usage
    return _claude_response_text(response), {"in": usage.input_tokens, "out": usage.output_tokens}


# ── JSON extraction + retry wrapper ─────────────────────────────────────────


def _extract_json(text: str) -> str:
    """The JSON in an answer that may be wrapped in a code fence or prose.
    The answer as it is comes first: its text may hold a code fence itself."""
    for pattern in (
        r"([\s\S]*)",
        r"```(?:json)?\s*([\[{][\s\S]*?[\]}])\s*```",
        r"(\{[\s\S]*\}|\[[\s\S]*\])",
    ):
        match = re.search(pattern, text)
        if match:
            try:
                json.loads(match.group(1))
                return match.group(1)
            except ValueError:
                pass
    return text


def _status(exc: Exception) -> int | None:
    """HTTP status of a provider error: httpx carries it on .response, the
    anthropic SDK on .status_code. None for network errors and bad JSON."""
    status = getattr(exc, "status_code", None)
    if status is None:
        status = getattr(getattr(exc, "response", None), "status_code", None)
    return status if isinstance(status, int) else None


def _retryable(exc: Exception) -> bool:
    """Timeouts, connection errors, unparseable answers, rate limits and
    server errors may pass on a second try. A missing key or URL (our own
    RuntimeError) and any other 4xx will not."""
    if isinstance(exc, RuntimeError):
        return False
    status = _status(exc)
    return status is None or status in (408, 409, 429) or status >= 500


def _refusal(provider: str, exc: Exception) -> str:
    """Why a call that is not worth repeating failed, in the provider's own
    words. Keys travel in headers, so neither the URL nor the body holds one."""
    status = _status(exc)
    if status is None:
        return str(exc)
    body = (getattr(getattr(exc, "response", None), "text", "") or "").strip()
    return f"{provider.capitalize()} refused the request (HTTP {status}: {body[:300] or exc})"


def call_ai_json(
    prompt: str,
    *,
    cfg: dict[str, Any] | None = None,
    emit: Any = None,
) -> Any:
    """Call the configured AI provider and parse the response as JSON.

    Retries up to _MAX_RETRIES times with exponential back-off on transient
    errors or JSON parse failures (see `_retryable`).

    Raises:
        ValueError: at once when the provider refuses the request or is not
            configured, otherwise once all attempts have failed.
    """
    if cfg is None:
        cfg = storage_client.get_ai_config()

    provider = cfg.get("provider", "gemini")
    last_exc: Exception | None = None

    for attempt in range(1, _MAX_RETRIES + 1):
        try:
            t0 = time.time()
            if provider == "ollama":
                raw, stats = _call_ollama(prompt, cfg["ollama_url"], cfg["ollama_model"])
            elif provider == "claude":
                raw, stats = _call_claude(prompt, cfg["claude_api_key"], cfg["claude_model"])
            else:
                raw, stats = _call_gemini(prompt, cfg["gemini_api_key"], cfg["gemini_model"])
            wall_ms = round((time.time() - t0) * 1000)

            sanitized = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", raw)
            if provider in ("claude", "ollama"):
                sanitized = _extract_json(sanitized)
            result = json.loads(sanitized)

            if emit:
                model_name = (
                    cfg.get("ollama_model") if provider == "ollama"
                    else cfg.get("claude_model") if provider == "claude"
                    else cfg.get("gemini_model")
                )
                emit(
                    f"  ↳ {model_name}: {stats.get('in', 0):,} in / "
                    f"{stats.get('out', 0):,} out · {wall_ms:,}ms"
                )

            return result
        except Exception as exc:
            if not _retryable(exc):
                raise ValueError(_refusal(provider, exc)) from exc
            last_exc = exc
            logger.warning(
                "%s attempt %d/%d failed: %s",
                provider.capitalize(), attempt, _MAX_RETRIES, exc,
            )
            if attempt < _MAX_RETRIES:
                time.sleep(2 ** attempt)

    raise ValueError(f"AI call failed after {_MAX_RETRIES} attempts: {last_exc}") from last_exc
