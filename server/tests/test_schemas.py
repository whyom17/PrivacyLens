import pytest
from pydantic import ValidationError
from server.schemas.contracts import (
    AgentAction,
    AgentStepRequest,
    BBox,
    RedactionRegion,
    SanitizedContext,
    SanitizedImage,
    TokenMetadata,
    UiElement,
    Viewport,
)


def test_valid_sanitized_context_v2():
    payload = {
        "version": "2",
        "session_id": "sess_12345",
        "image": {
            "mime_type": "image/jpeg",
            "data_base64": "aW1hZ2VfZGF0YQ==",
        },
        "elements": [
            {
                "id": "btn-1",
                "role": "button",
                "label": "Submit",
                "bbox": {"x": 10, "y": 20, "width": 100, "height": 40},
            }
        ],
        "redactions": [
            {
                "id": "r-1",
                "category": "government_id",
                "bbox": {"x": 50, "y": 50, "width": 120, "height": 30},
                "method": "blackout",
                "source": "regex",
                "confidence": 0.92,
            }
        ],
        "tokens": [
            {
                "token_id": "TOKEN_GOV_01",
                "category": "government_id",
                "scope": "session",
            }
        ],
        "page_url": "http://127.0.0.1:8080/portal",
        "viewport": {"width": 1280, "height": 720},
    }
    ctx = SanitizedContext.model_validate(payload)
    assert ctx.version == "2"
    assert ctx.session_id == "sess_12345"
    assert len(ctx.tokens) == 1
    assert ctx.tokens[0].token_id == "TOKEN_GOV_01"
    assert ctx.redactions[0].category == "government_id"
    assert ctx.redactions[0].source == "regex"
    assert ctx.redactions[0].confidence == 0.92


def test_invalid_redaction_category_fails():
    payload = {
        "id": "r-1",
        "category": "unsupported_category",
        "bbox": {"x": 0, "y": 0, "width": 10, "height": 10},
        "method": "blackout",
    }
    with pytest.raises(ValidationError):
        RedactionRegion.model_validate(payload)


def test_extra_field_forbid():
    payload = {
        "mime_type": "image/jpeg",
        "data_base64": "YWJj",
        "forbidden_extra": "leak",
    }
    with pytest.raises(ValidationError):
        SanitizedImage.model_validate(payload)
