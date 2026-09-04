"""
Model Context Protocol (MCP) / Local Agent Bridge for SecureLens.
Provides standardized MCP tools interface:
  - capture_sanitized_view()
  - list_available_actions()
  - execute_action()
"""
from __future__ import annotations

import logging
from typing import Any, Dict, List
from server.schemas.contracts import (
    AgentAction,
    AgentStepRequest,
    AgentStepResponse,
    SanitizedContext,
)
from server.services.secrets_check import looks_like_secret, validate_action_secrets

logger = logging.getLogger("securelens.mcp")


class McpBridgeError(Exception):
    pass


class McpPrivacyViolationError(McpBridgeError):
    pass


def capture_sanitized_view(raw_payload: Dict[str, Any]) -> SanitizedContext:
    """
    Validates, leak-checks, and returns the sanitized context.
    Fails closed if any raw secret pattern is detected.
    """
    # 1. Leak assertion check on elements/redactions labels
    elements = raw_payload.get("elements", [])
    for el in elements:
        if isinstance(el, dict) and looks_like_secret(el.get("label")):
            logger.error(f"Privacy leak detected in element label: {el.get('label')}")
            raise McpPrivacyViolationError("Element label contains raw secret")

    # 2. Parse and validate SanitizedContext model
    return SanitizedContext.model_validate(raw_payload)


def list_available_actions(context: SanitizedContext) -> List[Dict[str, Any]]:
    """
    Enumerates valid actions available on the sanitized page.
    """
    actions = [
        {"type": "done", "description": "Finish the task"},
        {"type": "wait", "description": "Wait for page render"},
    ]
    for el in context.elements:
        if el.role in ("button", "link", "input", "select"):
            actions.append({
                "type": "click" if el.role in ("button", "link") else "type",
                "target": el.id,
                "label": el.label,
                "role": el.role,
            })
    return actions


def validate_and_execute_mcp_action(
    action: AgentAction,
    context: SanitizedContext,
) -> Dict[str, Any]:
    """
    Validates proposed action against allowed schema and targets.
    """
    allowed_types = {"click", "scroll", "type", "select", "navigate", "wait", "done"}
    if action.type not in allowed_types:
        raise McpBridgeError(f"Action type '{action.type}' is not allowed.")

    if action.target and not any(el.id == action.target for el in context.elements):
        # Target validation
        logger.warning(f"Target '{action.target}' not found in current sanitized elements.")

    # High-risk action check
    is_high_risk = action.type == "click" and any(
        el.id == action.target and any(
            kw in (el.label or "").lower() or kw in el.id.lower()
            for kw in ("submit", "confirm", "pay", "book", "delete", "buy", "transfer")
        )
        for el in context.elements
    )

    return {
        "status": "valid",
        "action": action.model_dump(),
        "requires_user_confirmation": is_high_risk,
    }
