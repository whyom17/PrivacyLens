from server.schemas.contracts import SanitizedContext
from server.vlm.parse import VlmParseError, parse_agent_step_response


def _context() -> SanitizedContext:
    return SanitizedContext.model_validate(
        {
            "image": {"mime_type": "image/png", "data_base64": "QQ=="},
            "elements": [
                {
                    "id": "submit-claim",
                    "role": "button",
                    "label": "Submit",
                    "bbox": {"x": 1, "y": 1, "width": 10, "height": 10},
                }
            ],
            "redactions": [],
            "page_url": "http://127.0.0.1:8080/reimbursement.html",
            "viewport": {"width": 100, "height": 100},
        }
    )


def test_parse_fenced_json() -> None:
    text = """```json
{"action": {"type": "click", "target": "submit-claim", "value_source": null, "value_placeholder": null, "value": null}, "confidence": 0.91, "rationale": "Submit is visible"}
```"""
    parsed = parse_agent_step_response(text, _context())
    assert parsed.action.type == "click"
    assert parsed.action.target == "submit-claim"


def test_parse_rejects_extra_fields() -> None:
    text = '{"action": {"type": "done", "target": null, "value_source": null, "value_placeholder": null, "value": null, "css": "javascript:alert(1)"}, "confidence": 1, "rationale": "stop"}'
    try:
        parse_agent_step_response(text, _context())
        raised = False
    except VlmParseError:
        raised = True
    assert raised
