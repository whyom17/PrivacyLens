from __future__ import annotations

import hashlib
import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from server.api.main import app

CLICK_JSON = json.dumps(
    {
        "action": {
            "type": "click",
            "target": "submit-claim",
            "value_source": None,
            "value_placeholder": None,
            "value": None,
        },
        "confidence": 0.92,
        "rationale": "Submit control is visible on the sanitized form.",
    }
)


def sample_body() -> dict[str, Any]:
    return {
        "task": "Submit reimbursement form",
        "step_index": 0,
        "context": {
            "image": {"mime_type": "image/jpeg", "data_base64": "QQ=="},
            "elements": [
                {
                    "id": "submit-claim",
                    "role": "button",
                    "label": "Submit",
                    "bbox": {"x": 10, "y": 20, "width": 80, "height": 24},
                },
                {
                    "id": "claim-category",
                    "role": "select",
                    "label": "Conference",
                    "bbox": {"x": 10, "y": 80, "width": 120, "height": 24},
                },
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


class FakeVlm:
    def __init__(self, text: str) -> None:
        self.text = text
        self.calls = 0

    async def complete(self, **kwargs: object) -> str:
        self.calls += 1
        return self.text


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        app.state.vlm_override = None
        yield test_client
        app.state.vlm_override = None


def test_step_returns_click_and_inspector_matches_bytes(client: TestClient) -> None:
    fake = FakeVlm(CLICK_JSON)
    app.state.vlm_override = fake
    raw = json.dumps(sample_body(), separators=(",", ":")).encode("utf-8")
    response = client.post(
        "/api/agent/step",
        content=raw,
        headers={"content-type": "application/json"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["action"]["type"] == "click"
    assert body["action"]["target"] == "submit-claim"
    assert fake.calls == 1

    last = client.get("/api/inspector/last")
    assert last.status_code == 200
    payload = last.json()
    assert payload["received"] is True
    assert payload["raw_byte_length"] == len(raw)
    assert payload["sha256"] == hashlib.sha256(raw).hexdigest()
    assert payload["body"]["task"] == "Submit reimbursement form"
    assert payload["body"]["context"]["image"]["data_base64"] == "QQ=="


def test_step_rejects_secret_value(client: TestClient) -> None:
    app.state.vlm_override = FakeVlm(
        json.dumps(
            {
                "action": {
                    "type": "type",
                    "target": "employee-email",
                    "value_source": "local_vault",
                    "value_placeholder": None,
                    "value": "demo.employee@isro.example",
                },
                "confidence": 0.9,
                "rationale": "fill email",
            }
        )
    )
    response = client.post("/api/agent/step", json=sample_body())
    assert response.status_code == 422


def test_step_rejects_unknown_action_type(client: TestClient) -> None:
    app.state.vlm_override = FakeVlm(
        json.dumps(
            {
                "action": {
                    "type": "exfiltrate",
                    "target": "submit-claim",
                    "value_source": None,
                    "value_placeholder": None,
                    "value": None,
                },
                "confidence": 0.9,
                "rationale": "no",
            }
        )
    )
    response = client.post("/api/agent/step", json=sample_body())
    assert response.status_code == 422


def test_step_allows_visible_select_value(client: TestClient) -> None:
    app.state.vlm_override = FakeVlm(
        json.dumps(
            {
                "action": {
                    "type": "select",
                    "target": "claim-category",
                    "value_source": None,
                    "value_placeholder": None,
                    "value": "Conference",
                },
                "confidence": 0.8,
                "rationale": "Category already shown as Conference.",
            }
        )
    )
    response = client.post("/api/agent/step", json=sample_body())
    assert response.status_code == 200, response.text
    assert response.json()["action"]["value"] == "Conference"


def test_missing_api_key_fails_closed(client: TestClient) -> None:
    app.state.vlm_override = None
    app.state.settings.vlm_api_key = ""
    response = client.post("/api/agent/step", json=sample_body())
    assert response.status_code == 503


def test_inspector_page(client: TestClient) -> None:
    response = client.get("/inspector")
    assert response.status_code == 200
    assert b"What the server received" in response.content
