from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ActionType = Literal["click", "scroll", "type", "select", "navigate", "wait", "done"]
ValueSource = Literal["local_vault", "user_prompt", "existing_value"]
RedactionCategory = Literal[
    "face",
    "password",
    "secret",
    "email",
    "phone",
    "id",
    "name",
    "address",
    "payment_data",
    "government_id",
    "credential",
    "authentication_token",
    "other_pii",
]
RedactionMethod = Literal["blackout", "blur", "mask"]
DetectionSource = Literal["dom", "regex", "vision", "ner", "checksum"]
TokenScope = Literal["session", "tab", "origin"]
UiElementRole = Literal["button", "input", "select", "link", "heading", "other"]
ImageMimeType = Literal["image/png", "image/jpeg"]


class BBox(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: float
    y: float
    width: float
    height: float


class RedactionRegion(BaseModel):
    """Region metadata only — never originalText or secret strings."""

    model_config = ConfigDict(extra="forbid")

    id: str
    category: RedactionCategory
    bbox: BBox
    method: RedactionMethod
    source: DetectionSource | None = None
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)


class TokenMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token_id: str
    category: RedactionCategory
    scope: TokenScope = "session"


class UiElement(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    role: UiElementRole
    label: str
    bbox: BBox
    group: str | None = None
    selected: str | None = None
    disabled: bool | None = None
    invalid: bool | None = None


class SanitizedImage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mime_type: ImageMimeType
    data_base64: str = Field(min_length=1)


class Viewport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    width: int = Field(gt=0)
    height: int = Field(gt=0)


class SanitizedContext(BaseModel):
    """Wire format for a redacted screenshot plus non-secret UI metadata."""

    model_config = ConfigDict(extra="forbid")

    version: str | None = "2"
    session_id: str | None = None
    image: SanitizedImage
    elements: list[UiElement]
    redactions: list[RedactionRegion]
    tokens: list[TokenMetadata] = Field(default_factory=list)
    page_url: str
    viewport: Viewport


class AgentAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: ActionType
    target: str | None = None
    value_source: ValueSource | None = None
    value_placeholder: str | None = None
    value: str | None = None
    token_id: str | None = None


class AgentStepRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task: str
    context: SanitizedContext
    step_index: int = Field(default=0, ge=0)


class AgentStepResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: AgentAction
    confidence: float = Field(ge=0.0, le=1.0)
    rationale: str

