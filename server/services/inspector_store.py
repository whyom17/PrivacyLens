"""In-memory last agent request. Stores the exact received bytes, not a re-encode."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import UTC, datetime
from threading import Lock


@dataclass(frozen=True)
class LastRequest:
    received_at: datetime
    raw_body: bytes
    sha256: str


class InspectorStore:
    def __init__(self) -> None:
        self._lock = Lock()
        self._last: LastRequest | None = None

    def record(self, raw_body: bytes) -> LastRequest:
        entry = LastRequest(
            received_at=datetime.now(UTC),
            raw_body=raw_body,
            sha256=hashlib.sha256(raw_body).hexdigest(),
        )
        with self._lock:
            self._last = entry
        return entry

    def get(self) -> LastRequest | None:
        with self._lock:
            return self._last


store = InspectorStore()
