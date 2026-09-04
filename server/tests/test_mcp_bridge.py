import pytest
from server.agent.mcp_bridge import (
    McpPrivacyViolationError,
    capture_sanitized_view,
    list_available_actions,
    validate_and_execute_mcp_action,
)
from server.schemas.contracts import AgentAction, SanitizedContext


@pytest.fixture
def sample_sanitized_payload():
    return {
        "version": "2",
        "session_id": "sess_test",
        "image": {"mime_type": "image/jpeg", "data_base64": "aW1hZ2U="},
        "elements": [
            {
                "id": "submit-claim",
                "role": "button",
                "label": "Submit Claim",
                "bbox": {"x": 10, "y": 10, "width": 100, "height": 40},
            },
            {
                "id": "input-email",
                "role": "input",
                "label": "Email",
                "bbox": {"x": 10, "y": 60, "width": 200, "height": 40},
            },
        ],
        "redactions": [
            {
                "id": "r-1",
                "category": "email",
                "bbox": {"x": 10, "y": 60, "width": 200, "height": 40},
                "method": "blackout",
            }
        ],
        "page_url": "http://127.0.0.1:8080/reimbursement",
        "viewport": {"width": 1280, "height": 720},
    }


def test_capture_sanitized_view_valid(sample_sanitized_payload):
    ctx = capture_sanitized_view(sample_sanitized_payload)
    assert ctx.page_url == "http://127.0.0.1:8080/reimbursement"
    assert len(ctx.elements) == 2


def test_list_available_actions(sample_sanitized_payload):
    ctx = SanitizedContext.model_validate(sample_sanitized_payload)
    actions = list_available_actions(ctx)
    targets = [a.get("target") for a in actions if "target" in a]
    assert "submit-claim" in targets
    assert "input-email" in targets


def test_high_risk_submit_action(sample_sanitized_payload):
    ctx = SanitizedContext.model_validate(sample_sanitized_payload)
    action = AgentAction(type="click", target="submit-claim")
    res = validate_and_execute_mcp_action(action, ctx)
    assert res["status"] == "valid"
    assert res["requires_user_confirmation"] is True


def test_low_risk_action(sample_sanitized_payload):
    ctx = SanitizedContext.model_validate(sample_sanitized_payload)
    action = AgentAction(type="type", target="input-email", value_source="local_vault")
    res = validate_and_execute_mcp_action(action, ctx)
    assert res["status"] == "valid"
    assert res["requires_user_confirmation"] is False


def test_leak_detection_fails_view(sample_sanitized_payload):
    leaky_payload = dict(sample_sanitized_payload)
    leaky_payload["elements"] = [
        {
            "id": "leaky-el",
            "role": "input",
            "label": "user@example.com",
            "bbox": {"x": 0, "y": 0, "width": 10, "height": 10},
        }
    ]
    with pytest.raises(McpPrivacyViolationError):
        capture_sanitized_view(leaky_payload)


def test_mcp_server_request_handling(sample_sanitized_payload):
    from server.mcp_server import handle_mcp_request

    init_res = handle_mcp_request({"id": 1, "method": "initialize"})
    assert init_res["result"]["serverInfo"]["name"] == "SecureLens MCP Server"

    list_res = handle_mcp_request({"id": 2, "method": "tools/list"})
    assert len(list_res["result"]["tools"]) == 3

    call_res = handle_mcp_request(
        {
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "capture_sanitized_view",
                "arguments": {"raw_payload": sample_sanitized_payload},
            },
        }
    )
    assert call_res["result"]["isError"] is False
    assert "http://127.0.0.1:8080/reimbursement" in call_res["result"]["content"][0]["text"]


