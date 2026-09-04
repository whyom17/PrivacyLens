# SecureLens Protocol & Wire Data Contract

> **Specification Version:** 2.0.0  
> **Status:** Standardized  
> **Phase:** Phase 1 — Protocol & Data Contract  

---

## 1. Executive Summary

This document specifies the exact, model-agnostic wire protocol between the **SecureLens browser extension (Privacy Boundary)** and external **VLM agents / local MCP bridges**.

### Key Protocol Invariants
1. **Model Agnostic**: Structured JSON schemas independent of LLM / VLM architecture.
2. **Zero Raw Leakage**: `SanitizedContext` contains only redacted base64 images and non-sensitive DOM metadata.
3. **Structured Action Protocol**: Agents return typed JSON actions (`click`, `type`, `select`, `scroll`, `navigate`, `wait`, `done`). No arbitrary code execution.
4. **Token Isolation**: Entity tokens (`TOKEN_EMAIL_01`, `TOKEN_PERSON_01`) are session/origin/tab scoped. Raw values remain strictly inside browser local storage (`chrome.storage.local`).

---

## 2. Wire Format Specification

### 2.1 `SanitizedContext` Schema

The request sent from browser to agent:

```json
{
  "version": "2",
  "session_id": "sess_8f9a2b1c",
  "page_url": "http://127.0.0.1:8080/reimbursement",
  "viewport": {
    "width": 1280,
    "height": 720
  },
  "image": {
    "mime_type": "image/jpeg",
    "data_base64": "/9j/4AAQSkZJRg..."
  },
  "elements": [
    {
      "id": "input-claim-amount",
      "role": "input",
      "label": "Claim Amount",
      "bbox": { "x": 100, "y": 200, "width": 300, "height": 40 }
    }
  ],
  "redactions": [
    {
      "id": "r-email-0",
      "category": "email",
      "bbox": { "x": 100, "y": 150, "width": 300, "height": 40 },
      "method": "blackout",
      "source": "dom",
      "confidence": 0.95
    }
  ],
  "tokens": [
    {
      "token_id": "TOKEN_EMAIL_01",
      "category": "email",
      "scope": "session"
    }
  ]
}
```

### 2.2 Category & Method Definitions

#### Redaction Categories
- `face`: Human faces (MediaPipe / vision models).
- `password`: Password input fields and secret credentials.
- `email`: Email address formats.
- `phone`: Telephone numbers.
- `id`: Government IDs, Employee IDs, national identifiers.
- `name`: Full personal names.
- `secret`: API keys, tokens, auth headers.
- `address`: Street / physical addresses.
- `payment_data`: Credit card numbers, CVVs, IBANs.
- `government_id`: Passports, SSNs, Aadhaar, PAN.
- `credential`: Access keys, OAuth tokens.
- `authentication_token`: Session cookies, bearer tokens.
- `other_pii`: Any other detected sensitive value.

#### Redaction Methods
- `blackout`: Solid opaque black rectangle overlaid on image canvas.
- `blur`: High-radius Gaussian blur (legacy/optional).
- `mask`: Abstract shape overlay with category watermark.

---

## 3. Token Model & Resolution Rules

When an agent needs to refer to sensitive entities across multiple steps without knowing the raw value, SecureLens utilizes **Scoped Entity Tokens**:

```text
TOKEN_<CATEGORY>_<RANDOM_HEX>
```

### Token Invariants
- **Cryptographic Randomness**: Internal token IDs generated using `crypto.getRandomValues()`.
- **Isolation**: Bound to `(session_id, tab_id, origin)`.
- **Local Resolution Only**: Only `extension/actions/vault.ts` resolves `TOKEN_EMAIL_01` -> `user@example.com` during DOM execution.
- **Fail Closed**: Unknown, expired, or cross-tab tokens immediately throw an unhandled error and abort the step loop.

---

## 4. Agent Action Schema

Actions proposed by the agent back to the browser:

```json
{
  "action": {
    "type": "type",
    "target": "input-email",
    "value_source": "local_vault",
    "value_placeholder": "TOKEN_EMAIL_01",
    "value": null
  },
  "confidence": 0.98,
  "rationale": "Typing user email into email field using local vault token."
}
```

### Allowed Action Types
- `click`: Click control matching `target` ID or bounding box.
- `type`: Type text or resolve token into input field matching `target`.
- `select`: Choose option from drop-down menu.
- `scroll`: Scroll viewport up/down.
- `navigate`: Navigate to URL on allowed origin.
- `wait`: Pause execution for dynamic DOM load.
- `done`: Mark multi-step task complete.

---

## 5. Security & Validation Rules

1. **Model Parameter Filtering**: Any `value` string directly supplied by the model when `value_source == "local_vault"` is stripped or rejected.
2. **Schema Rejection**: Any action type not in the allowlist is dropped with `invalid_action_type`.
3. **High-Risk Intercept**: Action types targeting submission buttons (`#submit-claim`, type `submit`) trigger an overlay modal requiring human user confirmation.
