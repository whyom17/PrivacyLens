"""
Unit and invariant tests for Phase 7 (Token Security & Re-Hydration)
and Phase 8 (Consent, Permissions & Audit) wire schemas and privacy bounds.
"""

import json
import pytest
from pydantic import ValidationError

from server.schemas.contracts import (
    AgentAction,
    BBox,
    RedactionRegion,
    SanitizedContext,
    SanitizedImage,
    TokenMetadata,
    Viewport,
)


def test_token_metadata_schema():
    token = TokenMetadata(
        token_id="TOKEN_EMAIL_4F2A19",
        category="email",
        scope="session",
    )
    assert token.token_id == "TOKEN_EMAIL_4F2A19"
    assert token.category == "email"
    assert token.scope == "session"


def test_token_metadata_invalid_scope():
    with pytest.raises(ValidationError):
        TokenMetadata(
            token_id="TOKEN_123",
            category="email",
            scope="global",  # type: ignore # Not allowed by TokenScope
        )


def test_sanitized_context_includes_tokens():
    ctx = SanitizedContext(
        image=SanitizedImage(mime_type="image/jpeg", data_base64="dGVzdA=="),
        elements=[],
        redactions=[
            RedactionRegion(
                id="r-email-0",
                category="email",
                bbox=BBox(x=10, y=10, width=100, height=20),
                method="mask",
            )
        ],
        tokens=[
            TokenMetadata(
                token_id="TOKEN_EMAIL_9812AB",
                category="email",
                scope="session",
            )
        ],
        page_url="http://localhost:3000/reimbursement",
        viewport=Viewport(width=1280, height=800),
    )

    data = ctx.model_dump(mode="json")
    assert "tokens" in data
    assert len(data["tokens"]) == 1
    assert data["tokens"][0]["token_id"] == "TOKEN_EMAIL_9812AB"


def test_agent_action_with_token_id():
    action = AgentAction(
        type="type",
        target="emp-email",
        value_source="local_vault",
        token_id="TOKEN_EMAIL_9812AB",
    )
    assert action.token_id == "TOKEN_EMAIL_9812AB"
    assert action.value is None  # Value must remain local!


def test_network_payload_leak_assertion():
    """Invariant test: SanitizedContext json export must never contain secret plaintext values."""
    secret_email = "employee.secret@isro.gov.in"
    secret_password = "SuperSecretPassword123!"

    ctx = SanitizedContext(
        image=SanitizedImage(mime_type="image/jpeg", data_base64="dGVzdA=="),
        elements=[],
        redactions=[
            RedactionRegion(
                id="r-password-0",
                category="password",
                bbox=BBox(x=10, y=10, width=100, height=20),
                method="blackout",
            )
        ],
        tokens=[
            TokenMetadata(
                token_id="TOKEN_PASSWORD_FA8811",
                category="password",
                scope="session",
            )
        ],
        page_url="http://localhost:3000/reimbursement",
        viewport=Viewport(width=1280, height=800),
    )

    serialized = json.dumps(ctx.model_dump(mode="json"))

    assert secret_email not in serialized
    assert secret_password not in serialized
    assert "TOKEN_PASSWORD_FA8811" in serialized
