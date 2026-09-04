from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import ValidationError

from server.agent.step import run_agent_step
from server.schemas.contracts import AgentStepRequest
from server.services.inspector_store import LastRequest, store
from server.services.settings import Settings, get_settings
from server.vlm.client import VlmClient, VlmConfigError, VlmError, build_vlm_client
from server.vlm.parse import VlmParseError

logger = logging.getLogger("privacylens")
STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    timeout = httpx.Timeout(settings.vlm_timeout_s)
    async with httpx.AsyncClient(timeout=timeout) as http:
        app.state.http = http
        app.state.settings = settings
        yield


app = FastAPI(
    title="PrivacyLens",
    version="0.3.0",
    description="Cloud VLM on sanitized visual context only. No secret strings.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^(chrome-extension://.*|http://127\.0\.0\.1:(8000|8080|3000)|http://localhost:(8000|8080|3000))$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


def _settings(request: Request) -> Settings:
    return request.app.state.settings


def _vlm(request: Request) -> VlmClient:
    override = getattr(request.app.state, "vlm_override", None)
    if override is not None:
        return override
    return build_vlm_client(_settings(request), request.app.state.http)


def _inspector_payload(entry: LastRequest) -> dict[str, Any]:
    try:
        parsed = json.loads(entry.raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        parsed = None
    return {
        "received_at": entry.received_at.isoformat(),
        "raw_byte_length": len(entry.raw_body),
        "sha256": entry.sha256,
        "body": parsed,
    }


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "privacylens"}


@app.get("/inspector")
def inspector_page() -> FileResponse:
    path = STATIC_DIR / "inspector.html"
    if not path.is_file():
        raise HTTPException(status_code=500, detail="Inspector UI is missing.")
    return FileResponse(path, media_type="text/html")


@app.get("/api/inspector/last")
def inspector_last() -> JSONResponse:
    entry = store.get()
    if entry is None:
        return JSONResponse({"received": False, "body": None})
    return JSONResponse({"received": True, **_inspector_payload(entry)})


@app.post("/api/agent/step")
async def agent_step(request: Request) -> JSONResponse:
    raw = await request.body()
    settings = _settings(request)
    if len(raw) > settings.inspector_max_bytes:
        raise HTTPException(
            status_code=413,
            detail="Sanitized payload exceeds inspector size cap.",
        )
    recorded = store.record(raw)
    logger.info(
        "agent_step_received",
        extra={"raw_byte_length": len(raw), "sha256": recorded.sha256},
    )
    try:
        payload = AgentStepRequest.model_validate_json(raw)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors()) from exc

    try:
        vlm = _vlm(request)
    except VlmConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    try:
        result = await run_agent_step(payload, vlm)
    except VlmParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except VlmError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    logger.info(
        "agent_step_action",
        extra={
            "action_type": result.action.type,
            "target": result.action.target,
            "confidence": result.confidence,
            "sha256": recorded.sha256,
        },
    )
    return JSONResponse(result.model_dump())
