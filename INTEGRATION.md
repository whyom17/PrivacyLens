# SecureLens — Cloud Agent Integration Workflow

**Natural Language Agent Integration with Zero-Trust On-Device PII Protection**

This document provides a phase-wise execution manual for integrating SecureLens with external **Natural Language Cloud Agents** (e.g. OpenAI GPT-4o, Anthropic Claude, LangChain, or custom autonomous orchestrators).

It enables high-level natural language commands such as:
> *"Book me a flight from Delhi to Bangalore on 12th Oct"*  
> *"Submit a travel expense reimbursement of ₹4,500"*

while strictly enforcing that **raw user PII, credentials, passport numbers, names, and face photos NEVER cross the network boundary to the cloud agent.**

---

## Architectural Principles

```
+-----------------------------------------------------------------------------------+
|                                  LOCAL BROWSER                                    |
|                                                                                   |
|  [ User Prompt ]                                                                  |
|   "Book flight..."                                                                |
|          |                                                                        |
|          v                                                                        |
|   +--------------+      On-Device ML       +--------------------+                 |
|   | Raw DOM /    |  -------------------->  | Local Vision / PII |                 |
|   | Screenshot   |  (YOLO + Regex + DOM)   | Redaction Filter   |                 |
|   +--------------+                         +--------------------+                 |
|                                                      |                            |
|                                                      v                            |
|                                            +--------------------+                 |
|                                            |  SanitizedContext  |                 |
|                                            +--------------------+                 |
+------------------------------------------------------+----------------------------+
                                                       | (ONLY Sanitized Payload)
                                                       v
                                            +--------------------+
                                            | Cloud VLM Agent    |
                                            | (Planner/Reasoner) |
                                            +--------------------+
                                                       |
                                                       v
                                            +--------------------+
                                            |  Action Intent     |
                                            | (Abstract Targets) |
                                            +--------------------+
                                                       |
+------------------------------------------------------+----------------------------+
|                                                      v                            |
|                                            +--------------------+                 |
|                                            | Extension Exec     |                 |
|                                            | Local Vault / Gate |                 |
|                                            +--------------------+                 |
|                                                      |                            |
|                                                      v                            |
|                                               [ Web Page DOM ]                    |
+-----------------------------------------------------------------------------------+
```

1. **Local Vision & PII Scrubber (Authoritative Boundary):** Screen captures and DOM trees are processed strictly on-device using ONNX Runtime Web / WASM models and local regex patterns before payload dispatch.
2. **Opaque Wire Payloads (`SanitizedContext`):** The network layer accepts only sanitized PNG/JPEG frames (with blacked-out PII boxes) and tokenized metadata.
3. **Value Source Delegation (`local_vault`):** Cloud agents specify form filling intents via reference keys (`value_source: "local_vault"`, `vault_key: "passport_number"`). Cloud agents never generate, receive, or process raw secrets.
4. **Local Execution & Confirmation Gate:** Proposed actions are validated and executed by the browser extension locally. High-risk actions (`submit`, `pay`) trigger on-device confirmation dialogs.

---

## Overview of Implementation Phases

| Phase | Title | Objective | Primary Deliverables |
|-------|-------|-----------|----------------------|
| **Phase 1** | Agent Protocol & Interface Bridge | Establish standardized REST/MCP endpoints between Orchestrator and PrivacyLens | Agent Step Schema, MCP Tools, `/api/agent/step` contract |
| **Phase 2** | Intent Planner & Sub-Goal Engine | Transform high-level NL goals into visual step-by-step web browsing plans | Cloud Agent Orchestrator Prompting, Goal Tracker |
| **Phase 3** | Vault & Local Entity Resolution | Enable secret form filling without disclosing values to the cloud | Extension Local Storage Vault, Token Resolver |
| **Phase 4** | State Verification & Loop Guard | Maintain multi-step execution stability across page navigations | Execution Loop Guard, State Transition Detector |
| **Phase 5** | Risk Authorization Gate | Gate high-impact actions (Booking/Payments) behind user approval | Native Permission Modal, Action Risk Classifier |
| **Phase 6** | End-to-End Verification & Benchmarking | Validate NL flight/reimbursement tasks against zero-leakage test suite | E2E Task Test Suite, Server Inspector Audit |

---

## Detailed Phase Execution Plan

### Phase 1 — Agent Protocol & Interface Bridge

**Goal:** Establish a bi-directional, standardized communication bridge between the Natural Language Cloud Agent and the PrivacyLens browser extension via Model Context Protocol (MCP) or REST endpoints.

#### Deliverables
1. **MCP Bridge Service:** Expose three standard tools for the Cloud Agent:
   - `capture_sanitized_view()` -> Returns latest `SanitizedContext` (sanitized screenshot + tokenized DOM).
   - `list_available_actions()` -> Returns list of interactive UI elements with non-sensitive labels.
   - `execute_action(action)` -> Submits proposed step for client-side validation and execution.
2. **Shared Data Schema:** Ensure `AgentStepRequest` and `AgentStepResponse` are locked across TypeScript (`extension/`) and Python (`server/`).
3. **Session Context Manager:** Allow multi-step task tracking (`session_id`, `goal`, `step_index`).

#### Action Protocol Contract
```json
{
  "session_id": "sess_89f2a",
  "action": {
    "type": "click | scroll | type | select | navigate | wait | done",
    "target": "#element_selector",
    "value_source": "local_vault | user_prompt | existing_value",
    "vault_key": "optional_vault_identifier",
    "text": "non_sensitive_string_if_existing_value"
  },
  "confidence": 0.95,
  "rationale": "Navigating to search page for flight booking"
}
```

#### Definition of Done
- [x] Client and Server validate schema using Pydantic / Zod.
- [x] MCP interface endpoint handles agent requests gracefully.
- [x] Server rejects any step request containing unredacted raw screenshot strings.

---

### Phase 2 — Intent Planner & Sub-Goal Engine

**Goal:** Enable a Cloud Agent (e.g. GPT-4o or Claude 3.5 Sonnet) to receive a high-level natural language prompt (e.g., *"Book a flight from Delhi to Bangalore"*) and formulate discrete UI navigation steps based *only* on sanitized context.

#### Deliverables
1. **VLM System Prompt Configuration:**
   - Instruct model that black boxes and `[REDACTED_*]` tokens hide sensitive PII.
   - Instruct model to emit structured JSON actions from the permitted action list.
   - Instruct model to use `value_source: "local_vault"` when interacting with identity or payment fields.
2. **Sub-Goal Decomposition Engine:**
   - Decompose high-level request into task phases: `Search` -> `Select Flight` -> `Passenger Info` -> `Payment/Confirm`.
   - Maintain current phase state in task history.

#### Cloud Agent Prompt Snippet
```text
You are a web automation reasoner operating via SecureLens.
You will receive a sanitized screenshot where all PII (names, emails, faces, card numbers) has been redacted locally by the user's browser.

TASK: "Book me a flight from Delhi to Bangalore"

RULES:
1. Formulate actions based strictly on visible, non-redacted UI controls.
2. When filling sensitive fields (Name, Email, Phone, Passport), specify:
   {"type": "type", "target": "<selector>", "value_source": "local_vault", "vault_key": "<key_name>"}
3. DO NOT attempt to guess or output actual user identity values.
```

#### Definition of Done
- [x] VLM correctly identifies flight search inputs on sanitized travel pages.
- [x] VLM generates valid `value_source: "local_vault"` actions for passenger form fields.

---

### Phase 3 — Vault & Local Entity Resolution

**Goal:** Allow the browser extension to automatically resolve sensitive data requirements (e.g. Passenger Full Name, Passport Number, Email) locally without revealing data to the Cloud Agent.

#### Deliverables
1. **Extension Local Vault Storage:**
   - Secure local storage interface in Chrome MV3 extension (`chrome.storage.local`).
   - Profile fields: `full_name`, `email`, `phone_number`, `passport_number`, `dob`.
2. **Value Source Interceptor:**
   - When action received with `value_source: "local_vault"`, content script looks up key in vault.
   - Inject secret string into target DOM input element directly on user's device.
   - Clear secret from memory immediately after DOM injection.
3. **`user_prompt` Fallback:**
   - If key missing from local vault, pause execution and display extension popup asking user to fill missing value on-device.

#### Extension Resolution Flow
```typescript
async function resolveAndExecuteTypeAction(action: AgentAction): Promise<void> {
  let textToInject: string | null = null;
  
  if (action.value_source === 'local_vault') {
    textToInject = await localVault.get(action.vault_key);
    if (!textToInject) {
      textToInject = await promptUserForInput(action.vault_key);
    }
  } else if (action.value_source === 'existing_value') {
    textToInject = action.text;
  }

  if (textToInject) {
    await executeDomType(action.target, textToInject);
  }
}
```

#### Definition of Done
- [x] Extension injects local vault data into target fields.
- [x] Zero plain-text vault values are logged or transmitted off-device.

---

### Phase 4 — State Verification & Loop Guard

**Goal:** Ensure smooth execution of multi-step travel and booking workflows, preventing the Cloud Agent from getting stuck in submission loops or repeating actions.

#### Deliverables
1. **DOM Redundancy Guard:**
   - Detect repeated identical actions (e.g. typing into a redacted field multiple times).
   - Automatically escalate redundant `type` actions on form fields to a `click` on the primary action button.
2. **Navigation State Detector:**
   - Wait for network idle and DOM mutation after `click` or `navigate` actions before capturing next sanitized frame.
3. **Step Timeout & Backoff:**
   - Enforce 30-second per-step timeout. Fail closed if page fails to respond.

#### Definition of Done
- [x] Multi-step navigation proceeds smoothly across 4+ consecutive pages.
- [x] Loop guard breaks redundant action loops automatically.

---

### Phase 5 — Risk Authorization Gate

**Goal:** Enforce human-in-the-loop authorization before executing high-impact actions (e.g., flight booking submission, payment confirmation, account changes).

#### Deliverables
1. **Action Risk Classifier:**
   - **Low Risk:** `scroll`, `wait`, `select` -> Execute automatically.
   - **Medium Risk:** `type`, `navigate` -> Validate selector and value source before execution.
   - **High Risk:** `submit`, click on `#confirm_booking`, `#pay_now`, or buttons containing `"Pay"`, `"Book"`, `"Submit"` -> Require User Authorization.
2. **Native Authorization Modal:**
   - Render clean Chrome extension overlay/modal summarizing action details:
     > **SecureLens Authorization Required**  
     > **Goal:** Book flight Delhi -> Bangalore  
     > **Action:** Submit Booking Form (Price: ₹4,500)  
     > `[ Allow Action ]` `[ Deny & Stop ]`

#### Definition of Done
- [x] High-risk actions automatically pause the agent loop and prompt user.
- [x] User rejection aborts task safely without state corruption.

---

### Phase 6 — End-to-End Verification & Benchmarking

**Goal:** Validate the complete Natural Language Cloud Agent integration against real/mock flight booking portals, measuring performance and verifying zero PII leakage.

#### Deliverables
1. **Mock Travel Portal:**
   - Multi-step booking portal containing:
     - Search Page (From/To, Date, Flight List)
     - Passenger Page (Name, Email, Phone, Passport ID, Face Photo upload)
     - Payment & Confirmation Page.
2. **Audit & Verification Script:**
   - Run full NL command flow: *"Book me a flight from Delhi to Bangalore"*.
   - Verify local extension telemetry (inference speed, RAM).
   - Inspect server audit logs to verify **SHA256 & byte payload inspector** contains strictly blacked-out images and tokenized metadata.

#### Verification Checklist
```bash
# 1. Start Server & Demo Portal
npm run demo &
uvicorn server.api.main:app --reload

# 2. Run E2E NL Agent Task Suite
python -m benchmark.evaluation --test-nl-flight-booking

# 3. Verify Server Inspector
curl http://127.0.0.1:8000/api/inspector/last
```

#### Definition of Done
- [x] Flight booking flow completes successfully end-to-end.
- [x] Server inspector logs confirm zero unredacted PII reached the cloud.
- [x] Benchmark suite outputs accuracy, latency, and redaction precision scores.

---

## Verification Summary for Developers

When demonstrating or testing this integration:
1. Open Chrome DevTools Network Tab during an agent session. Confirm **no unredacted PNG/JPEG or secret string** is emitted.
2. Open `http://127.0.0.1:8000/inspector` in a parallel tab. Confirm the server receives only blacked-out bounding boxes over names, emails, and faces.
3. Observe the client browser executing clicks and typing local vault values autonomously until high-risk submission triggers user confirmation.
