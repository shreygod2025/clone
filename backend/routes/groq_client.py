"""
Lightweight async Groq API client (pure httpx, zero extra pip dependencies)
with automatic model discovery via GET /openai/v1/models so it always uses
the active models enabled on your GROQ_API_KEY.

Powers:
  - routes/ai_chat.py             (text + image vision + strict JSON actions)
  - routes/faq_chat.py            (public FAQ chatbot)
  - routes/gmail_bot.py           (ticket ack drafting & email classification)
  - routes/educator_interview.py  (AI rubric scoring & Whisper audio transcription)
  - routes/schools.py             (AI follow-up email drafting)

Environment variables:
  GROQ_API_KEY       (required — free key from https://console.groq.com/keys)
  GROQ_MODEL         (optional text model override)
  GROQ_VISION_MODEL  (optional vision model override)
"""
from __future__ import annotations

import logging
import mimetypes
import os
import time
from typing import Dict, List, Optional

import httpx

logger = logging.getLogger("groq_client")

GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_MODELS_URL = "https://api.groq.com/openai/v1/models"
GROQ_AUDIO_URL = "https://api.groq.com/openai/v1/audio/transcriptions"

# Preferred ordering when ranking live models discovered from GET /openai/v1/models
# (and fallback list if /models discovery fails temporarily).
GROQ_PREFERRED_TEXT_MODELS = [
    "meta-llama/llama-4-scout-17b-16e-instruct",
    "llama-3.3-70b-versatile",
    "openai/gpt-oss-120b",
    "qwen/qwen3-32b",
    "moonshotai/kimi-k2-instruct",
    "moonshotai/kimi-k2-instruct-0905",
    "meta-llama/llama-4-maverick-17b-128e-instruct",
    "openai/gpt-oss-20b",
    "llama-3.1-8b-instant",
    "groq/compound",
    "groq/compound-mini",
]
GROQ_PREFERRED_VISION_MODELS = [
    "meta-llama/llama-4-scout-17b-16e-instruct",
    "meta-llama/llama-4-maverick-17b-128e-instruct",
]
GROQ_PREFERRED_AUDIO_MODELS = [
    "whisper-large-v3-turbo",
    "whisper-large-v3",
    "distil-whisper-large-v3-en",
]

# Non-chat model ID substrings to exclude when auto-selecting chat models.
_NON_CHAT_KEYWORDS = (
    "whisper",
    "tts",
    "orpheus",
    "playai",
    "guard",
    "safeguard",
    "embed",
    "rerank",
    "moderation",
    "distil-whisper",
)

# Per-key cache of discovered model IDs: {key_hash: (timestamp, [model_ids])}
_MODELS_CACHE: Dict[str, tuple[float, List[str]]] = {}
_MODELS_CACHE_TTL_SEC = 600


class GroqConfigError(RuntimeError):
    """Raised when GROQ_API_KEY is not configured."""


class GroqAPIError(RuntimeError):
    """Raised when all Groq models fail."""


def get_groq_api_key() -> str:
    raw = (os.environ.get("GROQ_API_KEY") or "").strip().strip('"').strip("'")
    if raw.lower().startswith("bearer "):
        raw = raw[7:].strip()
    return raw


def has_groq_api_key() -> bool:
    return bool(get_groq_api_key())


def _is_chat_model(model_id: str) -> bool:
    low = (model_id or "").lower()
    if not low:
        return False
    return not any(bad in low for bad in _NON_CHAT_KEYWORDS)


def _is_vision_model(model_id: str) -> bool:
    low = (model_id or "").lower()
    return any(tok in low for tok in ("scout", "maverick", "vision", "-vl", "multimodal"))


async def fetch_available_groq_models(
    api_key: Optional[str] = None,
    *,
    force_refresh: bool = False,
    timeout: float = 15.0,
) -> List[str]:
    """Query Groq's /openai/v1/models endpoint and return active model IDs for this key."""
    key = api_key or get_groq_api_key()
    if not key:
        return []

    cache_key = key[-12:]
    now = time.time()
    if not force_refresh and cache_key in _MODELS_CACHE:
        ts, cached = _MODELS_CACHE[cache_key]
        if now - ts < _MODELS_CACHE_TTL_SEC:
            return list(cached)

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.get(
                GROQ_MODELS_URL,
                headers={"Authorization": f"Bearer {key}"},
            )
        if resp.status_code == 200:
            data = resp.json().get("data") or []
            ids = [
                str(m.get("id")).strip()
                for m in data
                if isinstance(m, dict) and m.get("id") and m.get("active", True) is not False
            ]
            _MODELS_CACHE[cache_key] = (now, ids)
            logger.info("Discovered %d active Groq models: %s", len(ids), ids[:10])
            return ids
        logger.warning("Groq /models returned HTTP %s — %s", resp.status_code, _parse_api_error(resp))
    except Exception as e:
        logger.warning("Groq /models discovery failed: %s", e)

    return []


def _rank_models(
    discovered: List[str],
    *,
    has_images: bool,
    prompt_chars: int,
    override: str = "",
) -> List[str]:
    """Build an ordered candidate list prioritizing live discovered models."""
    if discovered:
        chat_ids = [m for m in discovered if _is_chat_model(m)]
        if has_images:
            vision_ids = [m for m in chat_ids if _is_vision_model(m)]
            preferred = GROQ_PREFERRED_VISION_MODELS + GROQ_PREFERRED_TEXT_MODELS
            pool = vision_ids if vision_ids else chat_ids
        else:
            preferred = list(GROQ_PREFERRED_TEXT_MODELS)
            # For short prompts, 70B or GPT-OSS-120B is great; for long prompts (>8k chars),
            # keep high-TPM models (Scout / GPT-OSS / Qwen / Kimi) ahead of 70B (12k TPM).
            if prompt_chars <= 8000 and "llama-3.3-70b-versatile" in preferred:
                preferred.remove("llama-3.3-70b-versatile")
                preferred.insert(0, "llama-3.3-70b-versatile")
            pool = chat_ids

        pool_set = set(pool)
        ordered = [m for m in preferred if m in pool_set]
        # Append any remaining active models discovered on the account (future-proof!)
        for m in pool:
            if m not in ordered:
                ordered.append(m)
        if override:
            ordered = [override] + [m for m in ordered if m != override]
        return ordered

    # Fallback if /models endpoint could not be reached
    base = GROQ_PREFERRED_VISION_MODELS if has_images else GROQ_PREFERRED_TEXT_MODELS
    raw = ([override] if override else []) + list(base)
    return list(dict.fromkeys(m for m in raw if m))


def _parse_api_error(resp: httpx.Response) -> str:
    try:
        data = resp.json()
        err = data.get("error") if isinstance(data, dict) else None
        if isinstance(err, dict):
            msg = err.get("message") or err.get("status") or err.get("type") or ""
            if msg:
                return " ".join(str(msg).split())[:220]
    except Exception:
        pass
    return " ".join((resp.text or "").split())[:220]


def _build_groq_messages(
    system_message: str,
    history: Optional[List[Dict[str, str]]],
    user_text: str,
    images: Optional[List[Dict[str, str]]] = None,
    require_json: bool = False,
    max_system_chars: int = 0,
) -> List[dict]:
    messages: List[dict] = []
    sys_txt = (system_message or "").strip()
    if max_system_chars and len(sys_txt) > max_system_chars:
        head_len = int(max_system_chars * 0.72)
        tail_len = max_system_chars - head_len
        sys_txt = (
            sys_txt[:head_len]
            + "\n...[middle context trimmed for token limit]...\n"
            + sys_txt[-tail_len:]
        )
    if require_json and "json" not in sys_txt.lower() and "json" not in (user_text or "").lower():
        sys_txt = (sys_txt + "\nRespond with valid JSON only.").strip()
    if sys_txt:
        messages.append({"role": "system", "content": sys_txt})

    for msg in history or []:
        raw_role = (msg.get("role") or "").lower()
        if raw_role == "system":
            continue
        role = "assistant" if raw_role in ("assistant", "model") else "user"
        text = str(msg.get("content") or "").strip()
        if text:
            messages.append({"role": role, "content": text})

    if images:
        parts: List[dict] = []
        if user_text:
            parts.append({"type": "text", "text": user_text})
        for img in images:
            data_b64 = (img.get("data_base64") or "").strip()
            if not data_b64:
                continue
            mime = (img.get("content_type") or img.get("mime_type") or "image/png").strip() or "image/png"
            data_url = data_b64 if data_b64.startswith("data:") else f"data:{mime};base64,{data_b64}"
            parts.append({"type": "image_url", "image_url": {"url": data_url}})
        if not parts:
            parts.append({"type": "text", "text": "Please respond."})
        messages.append({"role": "user", "content": parts})
    else:
        messages.append({"role": "user", "content": user_text or "Please respond."})

    return messages


def _strip_reasoning_tags(text: str) -> str:
    """Some reasoning models (e.g. qwen3) emit <think>...</think> blocks; strip them."""
    if not text or "<think>" not in text:
        return text
    import re
    cleaned = re.sub(r"<think>[\s\S]*?</think>\s*", "", text).strip()
    return cleaned or text


async def groq_chat(
    *,
    user_text: str,
    system_message: str = "",
    history: Optional[List[Dict[str, str]]] = None,
    images: Optional[List[Dict[str, str]]] = None,
    response_mime_type: Optional[str] = None,
    models: Optional[List[str]] = None,
    temperature: float = 0.3,
    max_output_tokens: int = 4096,
    timeout: float = 60.0,
) -> str:
    """Send a chat completion request to Groq using live-discovered models with
    automatic fallback and TPM-limit recovery."""
    api_key = get_groq_api_key()
    if not api_key:
        raise GroqConfigError("GROQ_API_KEY is not configured")

    require_json = response_mime_type == "application/json"
    prompt_chars = len(system_message or "") + len(user_text or "") + sum(
        len(str(m.get("content") or "")) for m in (history or [])
    )

    if models:
        candidate_models = list(dict.fromkeys(m for m in models if m))
    else:
        override = (
            os.environ.get("GROQ_VISION_MODEL" if images else "GROQ_MODEL") or ""
        ).strip()
        discovered = await fetch_available_groq_models(api_key)
        candidate_models = _rank_models(
            discovered,
            has_images=bool(images),
            prompt_chars=prompt_chars,
            override=override,
        )

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    last_error = ""
    async with httpx.AsyncClient(timeout=timeout) as client:
        for model in candidate_models[:8]:
            messages = _build_groq_messages(
                system_message=system_message,
                history=history,
                user_text=user_text,
                images=images,
                require_json=require_json,
            )
            payload: dict = {
                "model": model,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": max_output_tokens,
            }
            if require_json and not images:
                payload["response_format"] = {"type": "json_object"}

            try:
                resp = await client.post(GROQ_CHAT_URL, headers=headers, json=payload)
            except Exception as e:
                last_error = f"groq/{model}: network error ({e})"
                logger.warning("Groq network error on %s: %s", model, e)
                continue

            if resp.status_code == 200:
                choices = resp.json().get("choices") or []
                content = (choices[0].get("message", {}).get("content") or "").strip() if choices else ""
                cleaned = _strip_reasoning_tags(content)
                if cleaned:
                    return cleaned
                last_error = f"groq/{model}: empty content in 200 response"
                logger.warning("Groq returned empty content on %s — trying next model", model)
                continue

            err_msg = _parse_api_error(resp)

            # Retry once with trimmed prompt if we hit Groq's TPM / request-size cap
            if resp.status_code == 413 or "too large" in err_msg.lower() or "tokens per minute" in err_msg.lower():
                trimmed_payload = {
                    **payload,
                    "max_tokens": min(max_output_tokens, 2048),
                    "messages": _build_groq_messages(
                        system_message=system_message,
                        history=(history or [])[-6:],
                        user_text=user_text,
                        images=images,
                        require_json=require_json,
                        max_system_chars=14000,
                    ),
                }
                try:
                    retry_resp = await client.post(GROQ_CHAT_URL, headers=headers, json=trimmed_payload)
                    if retry_resp.status_code == 200:
                        choices = retry_resp.json().get("choices") or []
                        content = (choices[0].get("message", {}).get("content") or "").strip() if choices else ""
                        cleaned = _strip_reasoning_tags(content)
                        if cleaned:
                            return cleaned
                    err_msg = _parse_api_error(retry_resp)
                except Exception as e:
                    err_msg = f"retry network error ({e})"

            # Retry without strict json_object response_format if model rejects formatting
            if resp.status_code == 400 and "json" in err_msg.lower() and "response_format" in payload:
                retry_payload = {k: v for k, v in payload.items() if k != "response_format"}
                try:
                    retry_resp = await client.post(GROQ_CHAT_URL, headers=headers, json=retry_payload)
                    if retry_resp.status_code == 200:
                        choices = retry_resp.json().get("choices") or []
                        content = (choices[0].get("message", {}).get("content") or "").strip() if choices else ""
                        return _strip_reasoning_tags(content)
                    err_msg = _parse_api_error(retry_resp)
                except Exception as e:
                    err_msg = f"retry network error ({e})"

            last_error = f"groq/{model}: HTTP {resp.status_code} — {err_msg}"
            if resp.status_code == 404:
                _MODELS_CACHE.pop(api_key[-12:], None)
            if resp.status_code in (404, 413, 429, 500, 502, 503, 504) or (
                resp.status_code == 400 and (
                    "decommissioned" in err_msg.lower()
                    or "not supported" in err_msg.lower()
                    or "image" in err_msg.lower()
                )
            ):
                logger.warning("Groq model fallback triggered (%s)", last_error)
                continue
            raise GroqAPIError(last_error)

    raise GroqAPIError(last_error or "All Groq models failed")


async def groq_transcribe_audio(
    file_bytes: bytes,
    filename: str = "audio.webm",
    timeout: float = 60.0,
) -> str:
    """Transcribe spoken audio using an active Groq Whisper model."""
    api_key = get_groq_api_key()
    if not api_key:
        raise GroqConfigError("GROQ_API_KEY is not configured")

    mime, _ = mimetypes.guess_type(filename or "audio.webm")
    if not mime or not mime.startswith("audio/"):
        ext = os.path.splitext(filename or "")[1].lower()
        mime = {
            ".webm": "audio/webm",
            ".mp3": "audio/mpeg",
            ".wav": "audio/wav",
            ".m4a": "audio/mp4",
            ".ogg": "audio/ogg",
        }.get(ext, "audio/webm")

    discovered = await fetch_available_groq_models(api_key)
    whisper_pool = [m for m in discovered if "whisper" in m.lower()]
    if whisper_pool:
        candidates = [m for m in GROQ_PREFERRED_AUDIO_MODELS if m in whisper_pool]
        for m in whisper_pool:
            if m not in candidates:
                candidates.append(m)
    else:
        candidates = list(GROQ_PREFERRED_AUDIO_MODELS)

    last_error = ""
    async with httpx.AsyncClient(timeout=timeout) as client:
        for model in candidates:
            resp = await client.post(
                GROQ_AUDIO_URL,
                headers={"Authorization": f"Bearer {api_key}"},
                files={"file": (filename or "audio.webm", file_bytes, mime)},
                data={"model": model, "response_format": "json"},
            )
            if resp.status_code == 200:
                return (resp.json().get("text") or "").strip()
            last_error = f"groq/{model}: HTTP {resp.status_code} — {_parse_api_error(resp)}"
            if resp.status_code in (404, 429, 500, 502, 503, 504):
                continue
            raise GroqAPIError(last_error)
    raise GroqAPIError(last_error or "Groq audio transcription failed")
