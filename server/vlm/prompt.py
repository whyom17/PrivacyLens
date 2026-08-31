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
        lines.append(
            f"- id={el.id} role={el.role} label={el.label!r} "
            f"bbox=({b.x},{b.y},{b.width},{b.height})"
        )
    return "\n".join(lines)


def build_planner_prompt(request: AgentStepRequest) -> str:
    ctx = request.context
    return f"""You are a browser-agent planner. You see a SANITIZED screenshot only.

Rules:
- Black boxes, blur, and masks are PII that was already redacted. Do not ask for hidden values.
- Do not invent, guess, or output passwords, emails, phone numbers, IDs, names, or face content.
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
- Use `target` from the element id list.
- If the page is the portal home, click or navigate `nav-reimbursement` (or `nav-reimbursement-empty`) to open the form.
- To fill a field, use `type` with `value_source` (`local_vault` for demo profile fields, `existing_value` if already filled). Never put secrets in `value`.
- To choose a category, use `select` on `claim-category` with `value` matching a visible option label such as Conference.
- When the reimbursement form is ready, click `submit-claim`.
- After the success page, return type=done.
- `value` is allowed only for non-secret UI already visible in the metadata (for example select option "Conference").
- Unknown action types are invalid. High-risk submit is still just `click` on the Submit control.

User task: {request.task}
Step index: {request.step_index}
Page URL: {ctx.page_url}
Viewport: {ctx.viewport.width}x{ctx.viewport.height}

Redaction legend (PII is unreadable in the image):
{_redaction_legend(ctx.redactions)}

UI elements (non-secret labels):
{_elements_block(ctx.elements)}
"""
