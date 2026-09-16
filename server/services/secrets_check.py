"""Reject secret-like strings in VLM action payloads. Never log the matched text."""

from __future__ import annotations

import re

from server.schemas.contracts import AgentAction, UiElement

_EMAIL = re.compile(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", re.I)
_PHONE = re.compile(r"(?:\+91[\s-]?)?[6-9]\d{9}\b|\b\d{5}[\s-]?\d{5}\b")
_EMPLOYEE_ID = re.compile(r"\b(?:ISRO|EMP)[-_]?[A-Z0-9]{3,}\b", re.I)
_PASSWORDISH = re.compile(
    r"(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S+",
    re.I,
)


def looks_like_secret(text: str | None) -> bool:
    if not text:
        return False
    sample = text.strip()
    if not sample:
        return False
    if _EMAIL.search(sample) or _PHONE.search(sample):
        return True
    if _EMPLOYEE_ID.search(sample):
        return True
    if _PASSWORDISH.search(sample):
        return True
    return False


def visible_nonsecret_values(elements: list[UiElement]) -> set[str]:
    allowed: set[str] = set()
    for el in elements:
        label = el.label.strip()
        if label and not looks_like_secret(label):
            allowed.add(label)
            allowed.add(label.lower())
            
            if el.role == "select" and ":" in label:
                _, options = label.split(":", 1)
                for opt in options.split(","):
                    cleaned = opt.strip()
                    if cleaned and not looks_like_secret(cleaned):
                        allowed.add(cleaned)
                        allowed.add(cleaned.lower())
        selected = (el.selected or "").strip()
        if selected and not looks_like_secret(selected):
            allowed.add(selected)
            allowed.add(selected.lower())
    return allowed


def validate_action_secrets(action: AgentAction, elements: list[UiElement]) -> None:
    if looks_like_secret(action.value):
        raise ValueError("action.value looks like a secret and is not allowed")
    if action.type == "type":
        if action.value is not None:
            raise ValueError("type actions must not include value; use value_source")
        if action.value_source is None:
            raise ValueError("type actions require value_source")
    if action.value:
        allowed = visible_nonsecret_values(elements)
        if action.value not in allowed and action.value.lower() not in allowed:
            raise ValueError(
                "action.value is only allowed when it already appears in sanitized UI labels"
            )
