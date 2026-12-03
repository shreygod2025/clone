"""
Lightweight async Groq API client (pure httpx, zero extra pip dependencies).

Powers:
  - routes/ai_chat.py             (text + image vision + strict JSON actions)
  - routes/faq_chat.py            (public FAQ chatbot)
  - routes/gmail_bot.py           (ticket ack drafting & email classification)
  - routes/educator_interview.py  (AI rubric scoring & Whisper audio transcription)
  - routes/schools.py             (AI follow-up email drafting)

Environment variables:
  GROQ_API_KEY       (required — free key from https://console.groq.com/keys)
  GROQ_MODEL         (optional text model override, default: llama-3.3-70b-versatile)
  GROQ_VISION_MODEL  (optional vision model override, default: meta-llama/llama-4-scout-17b-16e-instruct)
"""
from __future__ import annotations

import logging
import mimetypes
import os
from typing import Dict, List, Optional

import httpx

logger = logging.getLogger("groq_client")

GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_AUDIO_URL = "https://api.groq.com/openai/v1/audio/transcriptions"

GROQ_TEXT_MODELS = [
    "llama-3.3-70b-versatile",
    "meta-llama/llama-4-scout-17b-16e-instruct",
    "llama-3.1-8b-instant",
]
GROQ_LONG_PROMPT_MODELS = [
    "meta-llama/llama-4-scout-17b-16e-instruct",
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
]
GROQ_VISION_MODELS = [
    "meta-llama/llama-4-scout-17b-16e-instruct",
    "meta-llama/llama-4-maverick-17b-128e-instruct",
]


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


def _candidate_groq_models(
    has_images: bool,
    prompt_chars: int,
    models: Optional[List[str]] = None,
) -> List[str]:
    if models:
        raw = list(models)
    elif has_images:
        override = (os.environ.get("GROQ_VISION_MODEL") or "").strip()
        raw = ([override] if override else []) + GROQ_VISION_MODELS
    else:
        override = (os.environ.get("GROQ_MODEL") or "").strip()
        # Llama 4 Scout has 30k TPM / 500k TPD on free tier vs 12k TPM / 100k TPD on 70B.
        base = GROQ_LONG_PROMPT_MODELS if prompt_chars > 8000 else GROQ_TEXT_MODELS
        raw = ([override] if override else []) + base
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
        sys_txt = sys_txt[:max_system_chars] + "\n...[trimmed for token limit]"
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
    """Send a chat completion request to Groq with automatic model fallback and TPM-limit recovery."""
    api_key = get_groq_api_key()
    if not api_key:
        raise GroqConfigError("GROQ_API_KEY is not configured")

    require_json = response_mime_type == "application/json"
    prompt_chars = len(system_message or "") + len(user_text or "") + sum(
        len(str(m.get("content") or "")) for m in (history or [])
    )
    candidate_models = _candidate_groq_models(
        has_images=bool(images),
        prompt_chars=prompt_chars,
        models=models,
    )
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    last_error = ""
    async with httpx.AsyncClient(timeout=timeout) as client:
        for model in candidate_models:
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
                return (choices[0].get("message", {}).get("content") or "").strip() if choices else ""

            err_msg = _parse_api_error(resp)

            # Retry once with trimmed prompt if we hit Groq's TPM / request-size cap
            if resp.status_code == 413 or "too large" in err_msg.lower() or "tokens per minute" in err_msg.lower():
                trimmed_payload = {
                    **payload,
                    "max_tokens": min(max_output_tokens, 1024),
                    "messages": _build_groq_messages(
                        system_message=system_message,
                        history=(history or [])[-6:],
                        user_text=user_text,
                        images=images,
                        require_json=require_json,
                        max_system_chars=10000,
                    ),
                }
                try:
                    retry_resp = await client.post(GROQ_CHAT_URL, headers=headers, json=trimmed_payload)
                    if retry_resp.status_code == 200:
                        choices = retry_resp.json().get("choices") or []
                        return (choices[0].get("message", {}).get("content") or "").strip() if choices else ""
                    err_msg = _parse_api_error(retry_resp)
                except Exception as e:
                    err_msg = f"retry network error ({e})"

            # Retry without strict json_object response_format if Groq rejects formatting
            if resp.status_code == 400 and "json" in err_msg.lower() and "response_format" in payload:
                retry_payload = {k: v for k, v in payload.items() if k != "response_format"}
                try:
                    retry_resp = await client.post(GROQ_CHAT_URL, headers=headers, json=retry_payload)
                    if retry_resp.status_code == 200:
                        choices = retry_resp.json().get("choices") or []
                        return (choices[0].get("message", {}).get("content") or "").strip() if choices else ""
                    err_msg = _parse_api_error(retry_resp)
                except Exception as e:
                    err_msg = f"retry network error ({e})"

            last_error = f"groq/{model}: HTTP {resp.status_code} — {err_msg}"
            if resp.status_code in (413, 429, 500, 502, 503, 504, 404) or (
                resp.status_code == 400 and ("decommissioned" in err_msg.lower() or "not supported" in err_msg.lower())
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
    """Transcribe spoken audio using Groq Whisper v3 Turbo."""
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

    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(
            GROQ_AUDIO_URL,
            headers={"Authorization": f"Bearer {api_key}"},
            files={"file": (filename or "audio.webm", file_bytes, mime)},
            data={"model": "whisper-large-v3-turbo", "response_format": "json"},
        )
    if resp.status_code == 200:
        return (resp.json().get("text") or "").strip()
    raise GroqAPIError(f"groq/whisper: HTTP {resp.status_code} — {_parse_api_error(resp)}")
