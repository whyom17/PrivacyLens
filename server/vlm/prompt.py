from server.schemas.contracts import AgentStepRequest, RedactionRegion, UiElement


def _redaction_legend(regions: list[RedactionRegion]) -> str:
    if not regions:
        return "No redaction regions reported."
    lines = []
    for r in regions:
        b = r.bbox
        lines.append(
            f"- {r.id}: category={r.category} method={r.method} "
            f"bbox=({b.x},{b.y},{b.width},{b.height})"
        )
    return "\n".join(lines)


def _elements_block(elements: list[UiElement]) -> str:
    if not elements:
        return "No UI elements reported."
    lines = []
    for el in elements:
        b = el.bbox
        extra = []
        if el.group:
            extra.append(f"group={el.group}")
        if el.selected:
            extra.append(f"selected={el.selected!r}")
        if el.disabled:
            extra.append("disabled")
        if el.invalid:
            extra.append("invalid")
        suffix = f" {' '.join(extra)}" if extra else ""
        lines.append(
            f"- id={el.id} role={el.role} label={el.label!r} "
            f"bbox=({b.x},{b.y},{b.width},{b.height}){suffix}"
        )
    return "\n".join(lines)


def build_planner_prompt(request: AgentStepRequest) -> str:
    ctx = request.context
    return f"""You are a browser-agent planner. You see a SANITIZED screenshot only.

Rules:
- Black boxes, blur, and masks are PII that was already redacted on-device. Do not ask for hidden values.
- Colored/labeled bars on those boxes (FACE, PASSWORD, EMAIL, ID, PHONE, and similar) are category tags for the redaction scheme, not recoverable secret text. Do not treat those glyphs as the hidden values.
- Do not invent, guess, or output secret string values (such as passwords, tokens, SSNs, credit card numbers, or full names).
- Reply with a single JSON object only (no markdown) matching:
  {{
    "action": {{
      "type": "click | scroll | type | select | navigate | wait | done",
      "target": "element_id or null",
      "value_source": "local_vault | user_prompt | existing_value | null",
      "value_placeholder": null,
      "value": null
    }},
    "confidence": 0.0,
    "rationale": "non-sensitive explanation"
  }}
- Use `target` from the provided UI element id list.
- Element metadata may include `group` (nearest heading), `selected` (current non-secret choice), `disabled`, and `invalid`. Use these for hierarchy, current values, and error states. Never treat redacted pixels as recoverable text.
- To fill a field, use `type` with `value_source` (`local_vault` for stored profile/credential fields, `user_prompt` if requesting user input, `existing_value` if already filled). Never put secrets in `value`.
- Redacted fields (e.g. password or secret inputs) appear blacked out. A blacked-out field is already pre-filled.
- Do not repeatedly re-type into fields that are already filled or redacted unless the user explicitly requested a change.
- When the requested task is fully accomplished or a final confirmation/success screen is reached, return type=done.
- `value` is allowed only for non-secret UI choices already visible in the metadata or explicit user input.
- Unknown action types are invalid. High-risk submit actions use `click` on the Submit/Confirm control.

User task: {request.task}
Step index: {request.step_index}
Page URL: {ctx.page_url}
Viewport: {ctx.viewport.width}x{ctx.viewport.height}

Redaction legend (PII is unreadable in the image):
{_redaction_legend(ctx.redactions)}

UI elements (non-secret labels):
{_elements_block(ctx.elements)}
"""
