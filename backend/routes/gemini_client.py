"""
Lightweight async Google Gemini REST client (zero extra pip dependencies — uses httpx).
Replaces the Emergent-sandbox-only `emergentintegrations` package across:
  - routes/ai_chat.py
  - routes/faq_chat.py
  - routes/gmail_bot.py
  - routes/educator_interview.py
  - routes/schools.py

Environment variables:
  GEMINI_API_KEY   (required — free key from https://aistudio.google.com/apikey)
  GOOGLE_API_KEY   (optional fallback alias for GEMINI_API_KEY)
  GEMINI_MODEL     (optional primary model override, default: gemini-2.5-flash)
"""
from __future__ import annotations

import base64
import logging
import mimetypes
import os
from typing import Dict, List, Optional

import httpx

logger = logging.getLogger("gemini_client")

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
DEFAULT_FALLBACK_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
]


class GeminiConfigError(RuntimeError):
    """Raised when GEMINI_API_KEY is not configured."""


class GeminiAPIError(RuntimeError):
    """Raised when all candidate Gemini models fail."""


def get_gemini_api_key() -> str:
    # Read GEMINI_API_KEY exclusively (avoid accidentally picking up an unrelated
    # Google Maps/YouTube GOOGLE_API_KEY) and strip accidental quotes/whitespace.
    return (os.environ.get("GEMINI_API_KEY") or "").strip().strip('"').strip("'")


def _candidate_models(models: Optional[List[str]] = None) -> List[str]:
    if models:
        raw = list(models)
    else:
        primary = (os.environ.get("GEMINI_MODEL") or "gemini-2.5-flash").strip()
        raw = [primary] + DEFAULT_FALLBACK_MODELS
    return list(dict.fromkeys(m for m in raw if m))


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

    # Gemini API requires the conversation to begin with a 'user' turn
    while len(contents) > 1 and contents[0]["role"] != "user":
        contents.pop(0)

    return contents


def _parse_gemini_error(resp: httpx.Response) -> str:
    try:
        data = resp.json()
        err = data.get("error") if isinstance(data, dict) else None
        if isinstance(err, dict):
            msg = err.get("message") or err.get("status") or ""
            if msg:
                return " ".join(str(msg).split())[:220]
    except Exception:
        pass
    return " ".join((resp.text or "").split())[:220]


def _extract_text(resp_json: dict) -> str:
    candidates = resp_json.get("candidates") or []
    if not candidates:
        block = (resp_json.get("promptFeedback") or {}).get("blockReason")
        if block:
            raise GeminiAPIError(f"Gemini blocked prompt: {block}")
        return ""
    parts = (candidates[0].get("content") or {}).get("parts") or []
    # Skip thought parts if thinking tokens are returned, collect visible text parts
    text_chunks = [
        p.get("text", "")
        for p in parts
        if isinstance(p, dict) and p.get("text") and not p.get("thought")
    ]
    return "".join(text_chunks).strip()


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
    """Call Google Gemini generateContent with automatic model fallback on 429/503/404."""
    api_key = get_gemini_api_key()
    if not api_key:
        raise GeminiConfigError("GEMINI_API_KEY is not configured")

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
        for model in _candidate_models(models):
            url = f"{GEMINI_API_BASE}/{model}:generateContent"
            # Disable thinking tokens on 2.5 models for 3-5x faster chat replies & lower token usage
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

            err_msg = _parse_gemini_error(resp)
            # If a model rejects thinkingConfig, retry the same model once without it
            if resp.status_code == 400 and "thinking" in err_msg.lower() and req_payload is not payload:
                try:
                    retry_resp = await client.post(url, headers=headers, json=payload)
                    if retry_resp.status_code == 200:
                        return _extract_text(retry_resp.json())
                    err_msg = _parse_gemini_error(retry_resp)
                except Exception as e:
                    err_msg = f"retry network error ({e})"

            last_error = f"{model}: HTTP {resp.status_code} — {err_msg}"
            # Fall back to next model on rate-limit, overload, or model-not-found
            if resp.status_code in (429, 500, 502, 503, 504, 404):
                logger.warning("Gemini fallback triggered (%s)", last_error)
                continue
            # Fatal client error (e.g. invalid API key 400/401/403) — fail fast
            raise GeminiAPIError(last_error)

    raise GeminiAPIError(last_error or "All Gemini models failed")


async def gemini_transcribe_audio(
    file_bytes: bytes,
    filename: str = "audio.webm",
    timeout: float = 60.0,
) -> str:
    """Transcribe spoken audio bytes using Gemini multimodal audio input."""
    api_key = get_gemini_api_key()
    if not api_key:
        raise GeminiConfigError("GEMINI_API_KEY is not configured")

    mime, _ = mimetypes.guess_type(filename or "audio.webm")
    if not mime or not mime.startswith("audio/"):
        ext = os.path.splitext(filename or "")[1].lower()
        mime = {
            ".webm": "audio/webm",
            ".mp3": "audio/mp3",
            ".wav": "audio/wav",
            ".m4a": "audio/mp4",
            ".ogg": "audio/ogg",
        }.get(ext, "audio/webm")

    b64 = base64.b64encode(file_bytes).decode("ascii")
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"inlineData": {"mimeType": mime, "data": b64}},
                    {
                        "text": (
                            "Transcribe the spoken audio accurately into plain text. "
                            "Return ONLY the transcription with no commentary or timestamps."
                        )
                    },
                ],
            }
        ],
        "generationConfig": {"temperature": 0.0, "maxOutputTokens": 2048},
    }
    headers = {"Content-Type": "application/json", "x-goog-api-key": api_key}

    last_error = ""
    async with httpx.AsyncClient(timeout=timeout) as client:
        for model in _candidate_models():
            url = f"{GEMINI_API_BASE}/{model}:generateContent"
            try:
                resp = await client.post(url, headers=headers, json=payload)
            except Exception as e:
                last_error = f"{model}: {e}"
                continue
            if resp.status_code == 200:
                return _extract_text(resp.json())
            last_error = f"{model}: HTTP {resp.status_code} — {_parse_gemini_error(resp)}"
            if resp.status_code in (429, 500, 502, 503, 504, 404):
                continue
            raise GeminiAPIError(last_error)

    raise GeminiAPIError(last_error or "Gemini audio transcription failed")
