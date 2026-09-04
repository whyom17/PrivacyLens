from __future__ import annotations

from typing import Protocol

import httpx

from server.services.settings import Settings


class VlmError(RuntimeError):
    pass


class VlmConfigError(VlmError):
    pass


class VlmClient(Protocol):
    async def complete(
        self,
        *,
        prompt: str,
        image_mime: str,
        image_base64: str,
    ) -> str: ...


class GeminiVlm:
    def __init__(self, settings: Settings, http: httpx.AsyncClient) -> None:
        self._settings = settings
        self._http = http

    async def complete(
        self,
        *,
        prompt: str,
        image_mime: str,
        image_base64: str,
    ) -> str:
        model = self._settings.vlm_model
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model}:generateContent"
        )
        payload = {
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {"text": prompt},
                        {
                            "inlineData": {
                                "mimeType": image_mime,
                                "data": image_base64,
                            }
                        },
                    ],
                }
            ],
            "generationConfig": {
                "temperature": 0.1,
                "responseMimeType": "application/json",
            },
        }
        try:
            response = await self._http.post(
                url,
                params={"key": self._settings.vlm_api_key},
                json=payload,
            )
        except httpx.TimeoutException as exc:
            raise VlmError("VLM request timed out") from exc
        except httpx.HTTPError as exc:
            raise VlmError("VLM request failed") from exc
        if response.status_code >= 400:
            raise VlmError(_provider_http_error(response))
        body = response.json()
        try:
            parts = body["candidates"][0]["content"]["parts"]
            texts = [p.get("text", "") for p in parts if isinstance(p, dict)]
            text = "".join(texts).strip()
        except (KeyError, IndexError, TypeError) as exc:
            raise VlmError("VLM provider response was missing text") from exc
        if not text:
            raise VlmError("VLM provider returned empty text")
        return text


class OpenAICompatVlm:
    def __init__(self, settings: Settings, http: httpx.AsyncClient) -> None:
        self._settings = settings
        self._http = http

    async def complete(
        self,
        *,
        prompt: str,
        image_mime: str,
        image_base64: str,
    ) -> str:
        base = self._settings.vlm_base_url.rstrip("/")
        if not base:
            raise VlmConfigError("VLM_BASE_URL is required for the openai provider")
        url = f"{base}/chat/completions"
        data_url = f"data:{image_mime};base64,{image_base64}"
        payload = {
            "model": self._settings.vlm_model,
            "temperature": 0.1,
            "response_format": {"type": "json_object"},
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {
                            "type": "image_url",
                            "image_url": {"url": data_url},
                        },
                    ],
                }
            ],
        }
        headers = {
            "Authorization": f"Bearer {self._settings.vlm_api_key}",
            "Content-Type": "application/json",
        }
        try:
            response = await self._http.post(url, headers=headers, json=payload)
        except httpx.TimeoutException as exc:
            raise VlmError("VLM request timed out") from exc
        except httpx.HTTPError as exc:
            raise VlmError("VLM request failed") from exc
        if response.status_code >= 400:
            raise VlmError(_provider_http_error(response))
        body = response.json()
        try:
            text = body["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise VlmError("VLM provider response was missing text") from exc
        if not isinstance(text, str) or not text.strip():
            raise VlmError("VLM provider returned empty text")
        return text


class AnthropicVlm:
    def __init__(self, settings: Settings, http: httpx.AsyncClient) -> None:
        self._settings = settings
        self._http = http

    async def complete(
        self,
        *,
        prompt: str,
        image_mime: str,
        image_base64: str,
    ) -> str:
        url = "https://api.anthropic.com/v1/messages"
        payload = {
            "model": self._settings.vlm_model or "claude-3-5-sonnet-20240620",
            "max_tokens": 1024,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": image_mime,
                                "data": image_base64,
                            },
                        },
                        {"type": "text", "text": prompt},
                    ],
                }
            ],
        }
        headers = {
            "x-api-key": self._settings.vlm_api_key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        }
        try:
            response = await self._http.post(url, headers=headers, json=payload)
        except httpx.TimeoutException as exc:
            raise VlmError("VLM request timed out") from exc
        except httpx.HTTPError as exc:
            raise VlmError("VLM request failed") from exc
        if response.status_code >= 400:
            raise VlmError(_provider_http_error(response))
        body = response.json()
        try:
            text = body["content"][0]["text"]
        except (KeyError, IndexError, TypeError) as exc:
            raise VlmError("VLM provider response was missing text") from exc
        if not isinstance(text, str) or not text.strip():
            raise VlmError("VLM provider returned empty text")
        return text


def _provider_http_error(response: httpx.Response) -> str:
    hint = ""
    try:
        payload = response.json()
        err = payload.get("error") if isinstance(payload, dict) else None
        if isinstance(err, dict) and isinstance(err.get("message"), str):
            hint = err["message"].split("\n")[0][:180]
        elif isinstance(payload, dict) and isinstance(payload.get("detail"), str):
            hint = payload["detail"][:180]
    except ValueError:
        hint = ""
    if hint:
        return f"VLM provider returned HTTP {response.status_code}: {hint}"
    return f"VLM provider returned HTTP {response.status_code}"


_KNOWN_PROVIDERS = {
    "gemini": "gemini",
    "google": "gemini",
    "openai": "openai",
    "openai_compat": "openai",
    "anthropic": "anthropic",
    "claude": "anthropic",
    "ollama": "openai",
    "vllm": "openai",
    "local": "openai",
    "lmstudio": "openai",
    "deepseek": "openai",
    "custom": "openai",
}


def build_vlm_client(settings: Settings, http: httpx.AsyncClient) -> VlmClient:
    provider_raw = settings.vlm_provider.strip().lower()
    if not settings.vlm_api_key.strip() and provider_raw not in ("local", "ollama", "lmstudio", "vllm"):
        raise VlmConfigError("VLM_API_KEY is not set")
    provider = _KNOWN_PROVIDERS.get(provider_raw)
    if provider is None:
        raise VlmConfigError(
            f"Unknown VLM_PROVIDER '{settings.vlm_provider}'. "
            f"Known values: {sorted(_KNOWN_PROVIDERS)}."
        )
    if provider == "openai":
        return OpenAICompatVlm(settings, http)
    elif provider == "anthropic":
        return AnthropicVlm(settings, http)
    return GeminiVlm(settings, http)
