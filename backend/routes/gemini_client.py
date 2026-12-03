"""
Lightweight async LLM client supporting Groq (primary when GROQ_API_KEY is set)
and Google Gemini (fallback / when GEMINI_API_KEY is set) — zero extra pip
dependencies, pure httpx.

Powers:
  - routes/ai_chat.py          (text + image vision + strict JSON actions)
  - routes/faq_chat.py         (public FAQ chatbot)
  - routes/gmail_bot.py        (ticket ack drafting & email classification)
  - routes/educator_interview.py (AI rubric scoring & Whisper audio transcription)
  - routes/schools.py          (AI follow-up email drafting)

Environment variables:
  GROQ_API_KEY        (recommended — works worldwide incl. Render EU & AWS Mumbai;
                       free key from https://console.groq.com/keys)
  GROQ_MODEL          (optional text model override, default: llama-3.3-70b-versatile)
  GROQ_VISION_MODEL   (optional vision model override, default: meta-llama/llama-4-scout-17b-16e-instruct)
  GEMINI_API_KEY      (optional Google AI Studio key from https://aistudio.google.com/apikey)
  GEMINI_MODEL        (optional Gemini model override, default: gemini-2.5-flash)
"""
from __future__ import annotations

import base64
import logging
import mimetypes
import os
from typing import Dict, List, Optional

import httpx

logger = logging.getLogger("llm_client")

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

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
DEFAULT_FALLBACK_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
]


class GeminiConfigError(RuntimeError):
    """Raised when neither GROQ_API_KEY nor GEMINI_API_KEY is configured."""


class GeminiAPIError(RuntimeError):
    """Raised when all configured LLM providers/models fail."""


def get_groq_api_key() -> str:
    return (os.environ.get("GROQ_API_KEY") or "").strip().strip('"').strip("'")


def get_gemini_api_key() -> str:
    # Kept name for backwards compatibility; returns GEMINI_API_KEY (stripped).
    return (os.environ.get("GEMINI_API_KEY") or "").strip().strip('"').strip("'")


def has_llm_api_key() -> bool:
    return bool(get_groq_api_key() or get_gemini_api_key())


def _candidate_gemini_models(models: Optional[List[str]] = None) -> List[str]:
    if models:
        raw = list(models)
    else:
        primary = (os.environ.get("GEMINI_MODEL") or "gemini-2.5-flash").strip()
        raw = [primary] + DEFAULT_FALLBACK_MODELS
    return list(dict.fromkeys(m for m in raw if m))


def _candidate_groq_models(has_images: bool, prompt_chars: int) -> List[str]:
    if has_images:
        override = (os.environ.get("GROQ_VISION_MODEL") or "").strip()
        raw = ([override] if override else []) + GROQ_VISION_MODELS
    else:
        override = (os.environ.get("GROQ_MODEL") or "").strip()
        base = GROQ_LONG_PROMPT_MODELS if prompt_chars > 18000 else GROQ_TEXT_MODELS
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


# ── Groq (OpenAI-compatible) implementation ───────────────────────────────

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
            if data_b64.startswith("data:"):
                data_url = data_b64
            else:
                data_url = f"data:{mime};base64,{data_b64}"
            parts.append({"type": "image_url", "image_url": {"url": data_url}})
        if not parts:
            parts.append({"type": "text", "text": "Please respond."})
        messages.append({"role": "user", "content": parts})
    else:
        messages.append({"role": "user", "content": user_text or "Please respond."})

    return messages


async def _groq_chat(
    *,
    api_key: str,
    user_text: str,
    system_message: str = "",
    history: Optional[List[Dict[str, str]]] = None,
    images: Optional[List[Dict[str, str]]] = None,
    response_mime_type: Optional[str] = None,
    temperature: float = 0.3,
    max_output_tokens: int = 4096,
    timeout: float = 60.0,
) -> str:
    require_json = response_mime_type == "application/json"
    prompt_chars = len(system_message or "") + len(user_text or "") + sum(
        len(str(m.get("content") or "")) for m in (history or [])
    )
    models = _candidate_groq_models(has_images=bool(images), prompt_chars=prompt_chars)
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    last_error = ""
    async with httpx.AsyncClient(timeout=timeout) as client:
        for model in models:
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
                data = resp.json()
                choices = data.get("choices") or []
                if choices:
                    return (choices[0].get("message", {}).get("content") or "").strip()
                return ""

            err_msg = _parse_api_error(resp)
            # If payload exceeded model's TPM limit (413 / request too large), retry once trimmed
            if resp.status_code == 413 or "too large" in err_msg.lower() or "tokens per minute" in err_msg.lower():
                trimmed_payload = {
                    **payload,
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
                        return (choices[0].get("message", {}).get("content") or "").strip() if choices else ""
                    err_msg = _parse_api_error(retry_resp)
                except Exception as e:
                    err_msg = f"retry network error ({e})"

            # If json_object format failed validation (400 json_validate_failed), retry without response_format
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
                logger.warning("Groq fallback triggered (%s)", last_error)
                continue
            raise GeminiAPIError(last_error)

    raise GeminiAPIError(last_error or "All Groq models failed")


# ── Google Gemini implementation ──────────────────────────────────────────

def _normalize_contents(
    history: Optional[List[Dict[str, str]]],
    user_text: str,
    images: Optional[List[Dict[str, str]]] = None,
) -> List[dict]:
    """Convert chat history + current user message (with optional inline images)
    into valid alternating Gemini `contents` turns."""
    contents: List[dict] = []

    for msg in history or []:
        raw_role = (msg.get("role") or "").lower()
        if raw_role == "system":
            continue
        role = "model" if raw_role in ("assistant", "model") else "user"
        text = str(msg.get("content") or "").strip()
        if not text:
            continue
        if contents and contents[-1]["role"] == role:
            contents[-1]["parts"].append({"text": text})
        else:
            contents.append({"role": role, "parts": [{"text": text}]})

    user_parts: List[dict] = []
    for img in images or []:
        data_b64 = (img.get("data_base64") or "").strip()
        if not data_b64:
            continue
        if data_b64.startswith("data:"):
            _, _, data_b64 = data_b64.partition(",")
        mime = (img.get("content_type") or img.get("mime_type") or "image/png").strip() or "image/png"
        user_parts.append({"inlineData": {"mimeType": mime, "data": data_b64}})

    if user_text:
        user_parts.append({"text": user_text})
    elif not user_parts:
        user_parts.append({"text": "Please respond."})

    if contents and contents[-1]["role"] == "user":
        contents[-1]["parts"].extend(user_parts)
    else:
        contents.append({"role": "user", "parts": user_parts})

    while len(contents) > 1 and contents[0]["role"] != "user":
        contents.pop(0)

    return contents


def _extract_text(resp_json: dict) -> str:
    candidates = resp_json.get("candidates") or []
    if not candidates:
        block = (resp_json.get("promptFeedback") or {}).get("blockReason")
        if block:
            raise GeminiAPIError(f"Gemini blocked prompt: {block}")
        return ""
    parts = (candidates[0].get("content") or {}).get("parts") or []
    text_chunks = [
        p.get("text", "")
        for p in parts
        if isinstance(p, dict) and p.get("text") and not p.get("thought")
    ]
    return "".join(text_chunks).strip()


async def _gemini_chat_direct(
    *,
    api_key: str,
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
    payload: dict = {
        "contents": _normalize_contents(history, user_text, images),
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": max_output_tokens,
        },
    }
    if system_message:
        payload["systemInstruction"] = {"parts": [{"text": system_message}]}
    if response_mime_type:
        payload["generationConfig"]["responseMimeType"] = response_mime_type

    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": api_key,
    }

    last_error = ""
    async with httpx.AsyncClient(timeout=timeout) as client:
        for model in _candidate_gemini_models(models):
            url = f"{GEMINI_API_BASE}/{model}:generateContent"
            req_payload = payload
            if "2.5" in model:
                req_payload = {
                    **payload,
                    "generationConfig": {
                        **payload["generationConfig"],
                        "thinkingConfig": {"thinkingBudget": 0},
                    },
                }
            try:
                resp = await client.post(url, headers=headers, json=req_payload)
            except Exception as e:
                last_error = f"{model}: network error ({e})"
                logger.warning("Gemini network error on %s: %s", model, e)
                continue

            if resp.status_code == 200:
                return _extract_text(resp.json())

            err_msg = _parse_api_error(resp)
            if resp.status_code == 400 and "thinking" in err_msg.lower() and req_payload is not payload:
                try:
                    retry_resp = await client.post(url, headers=headers, json=payload)
                    if retry_resp.status_code == 200:
                        return _extract_text(retry_resp.json())
                    err_msg = _parse_api_error(retry_resp)
                except Exception as e:
                    err_msg = f"retry network error ({e})"

            last_error = f"{model}: HTTP {resp.status_code} — {err_msg}"
            if resp.status_code in (429, 500, 502, 503, 504, 404):
                logger.warning("Gemini fallback triggered (%s)", last_error)
                continue
            raise GeminiAPIError(last_error)

    raise GeminiAPIError(last_error or "All Gemini models failed")


# ── Unified Public API (Groq first when GROQ_API_KEY is set, Gemini fallback) ─

async def gemini_chat(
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
    """Unified chat completion helper.
    Uses Groq first whenever `GROQ_API_KEY` is configured (fast, free, works in all
    regions including Render EU), with automatic fallback to Gemini if `GEMINI_API_KEY`
    is also configured."""
    groq_key = get_groq_api_key()
    gemini_key = get_gemini_api_key()

    if not groq_key and not gemini_key:
        raise GeminiConfigError("Neither GROQ_API_KEY nor GEMINI_API_KEY is configured")

    errors: List[str] = []

    if groq_key:
        try:
            return await _groq_chat(
                api_key=groq_key,
                user_text=user_text,
                system_message=system_message,
                history=history,
                images=images,
                response_mime_type=response_mime_type,
                temperature=temperature,
                max_output_tokens=max_output_tokens,
                timeout=timeout,
            )
        except GeminiAPIError as e:
            errors.append(str(e))
            if not gemini_key:
                raise
            logger.warning("Groq failed (%s) — falling back to Gemini", e)

    if gemini_key:
        try:
            return await _gemini_chat_direct(
                api_key=gemini_key,
                user_text=user_text,
                system_message=system_message,
                history=history,
                images=images,
                response_mime_type=response_mime_type,
                models=models,
                temperature=temperature,
                max_output_tokens=max_output_tokens,
                timeout=timeout,
            )
        except GeminiAPIError as e:
            errors.append(str(e))
            raise GeminiAPIError(" | ".join(errors)) from e

    raise GeminiAPIError(" | ".join(errors) or "LLM request failed")


async def gemini_transcribe_audio(
    file_bytes: bytes,
    filename: str = "audio.webm",
    timeout: float = 60.0,
) -> str:
    """Transcribe spoken audio using Groq Whisper v3 Turbo (primary) or Gemini multimodal."""
    groq_key = get_groq_api_key()
    gemini_key = get_gemini_api_key()

    if not groq_key and not gemini_key:
        raise GeminiConfigError("Neither GROQ_API_KEY nor GEMINI_API_KEY is configured")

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

    if groq_key:
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(
                    GROQ_AUDIO_URL,
                    headers={"Authorization": f"Bearer {groq_key}"},
                    files={"file": (filename or "audio.webm", file_bytes, mime)},
                    data={"model": "whisper-large-v3-turbo", "response_format": "json"},
                )
            if resp.status_code == 200:
                return (resp.json().get("text") or "").strip()
            logger.warning("Groq Whisper error: HTTP %s — %s", resp.status_code, _parse_api_error(resp))
        except Exception as e:
            logger.warning("Groq Whisper exception: %s", e)
        if not gemini_key:
            raise GeminiAPIError("Groq audio transcription failed")

    # Fallback: Gemini native audio
    b64 = base64.b64encode(file_bytes).decode("ascii")
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"inlineData": {"mimeType": mime, "data": b64}},
                    {"text": "Transcribe the spoken audio accurately into plain text. Return ONLY the transcription."},
                ],
            }
        ],
        "generationConfig": {"temperature": 0.0, "maxOutputTokens": 2048},
    }
    headers = {"Content-Type": "application/json", "x-goog-api-key": gemini_key}

    last_error = ""
    async with httpx.AsyncClient(timeout=timeout) as client:
        for model in _candidate_gemini_models():
            url = f"{GEMINI_API_BASE}/{model}:generateContent"
            try:
                resp = await client.post(url, headers=headers, json=payload)
            except Exception as e:
                last_error = f"{model}: {e}"
                continue
            if resp.status_code == 200:
                return _extract_text(resp.json())
            last_error = f"{model}: HTTP {resp.status_code} — {_parse_api_error(resp)}"
            if resp.status_code in (429, 500, 502, 503, 504, 404):
                continue
            raise GeminiAPIError(last_error)

    raise GeminiAPIError(last_error or "Audio transcription failed")
