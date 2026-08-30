from fastapi.testclient import TestClient

from server.api.main import app
from server.schemas.contracts import AgentStepRequest, SanitizedContext

client = TestClient(app)


def test_health_ok() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "privacylens"


def test_sanitized_context_rejects_unknown_fields() -> None:
    payload = {
        "image": {"mime_type": "image/png", "data_base64": "QQ=="},
        "elements": [],
        "redactions": [],
        "page_url": "http://127.0.0.1:8080/",
        "viewport": {"width": 800, "height": 600},
        "originalText": "secret",
    }
    try:
        SanitizedContext.model_validate(payload)
        raised = False
    except Exception:
        raised = True
    assert raised


def test_agent_step_request_shape() -> None:
    req = AgentStepRequest.model_validate(
        {
            "task": "Submit reimbursement form",
            "step_index": 0,
            "context": {
                "image": {"mime_type": "image/jpeg", "data_base64": "QQ=="},
                "elements": [
                    {
                        "id": "submit",
                        "role": "button",
                        "label": "Submit",
                        "bbox": {"x": 10, "y": 20, "width": 80, "height": 24},
                    }
                ],
                "redactions": [
                    {
                        "id": "r1",
                        "category": "password",
                        "bbox": {"x": 0, "y": 0, "width": 10, "height": 10},
                        "method": "blackout",
                    }
                ],
                "page_url": "http://127.0.0.1:8080/reimbursement.html",
                "viewport": {"width": 1280, "height": 720},
            },
        }
    )
    assert req.context.redactions[0].category == "password"
    assert not hasattr(req.context.redactions[0], "originalText")
