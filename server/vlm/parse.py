from __future__ import annotations

import json
import re
from typing import Any

from pydantic import ValidationError

from server.schemas.contracts import AgentStepResponse, SanitizedContext
from server.services.secrets_check import looks_like_secret, validate_action_secrets

_FENCE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.I)


class VlmParseError(ValueError):
    pass


def extract_json_object(text: str) -> dict[str, Any]:
    stripped = text.strip()
    fenced = _FENCE.search(stripped)
    if fenced:
        stripped = fenced.group(1).strip()
    if not stripped.startswith("{"):
        start = stripped.find("{")
        end = stripped.rfind("}")
        if start == -1 or end == -1 or end <= start:
            raise VlmParseError("VLM output did not contain a JSON object")
        stripped = stripped[start : end + 1]
    try:
        parsed = json.loads(stripped)
    except json.JSONDecodeError as exc:
        raise VlmParseError("VLM output was not valid JSON") from exc
    if not isinstance(parsed, dict):
        raise VlmParseError("VLM JSON must be an object")
    return parsed


def parse_agent_step_response(
    text: str,
    context: SanitizedContext,
) -> AgentStepResponse:
    raw = extract_json_object(text)
    try:
        response = AgentStepResponse.model_validate(raw)
    except ValidationError as exc:
        raise VlmParseError("VLM JSON did not match AgentStepResponse") from exc
    if looks_like_secret(response.rationale):
        raise VlmParseError("rationale looks like a secret and is not allowed")
    try:
        validate_action_secrets(response.action, context.elements)
    except ValueError as exc:
        raise VlmParseError(str(exc)) from exc
    return response
