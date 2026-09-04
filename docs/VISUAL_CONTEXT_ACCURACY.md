# SecureLens — Visual Context Accuracy Specification

## Overview & Objectives

Visual Context Accuracy evaluates how effectively the SecureLens browser perception layer retains useful, non-sensitive page structure, UI controls, labels, and page hierarchy while redacting all PII and sensitive data on-device.

A privacy pipeline that destroys page context renders external agents unable to navigate, understand, or execute actions on the page. SecureLens guarantees **precise, surgical redaction** combined with rich structural DOM metadata so that downstream agents receive complete operational context without receiving any raw sensitive values.

---

## Context Preservation Scoring Methodology

The visual context preservation score ($S_{context}$) evaluates three key dimensions across sanitized page contexts:

1. **Control Retention Rate ($C_{retention}$)**
   The proportion of non-sensitive interactive controls (buttons, links, inputs, select dropdowns) retained intact in `elements[]`.
   $$C_{retention} = \frac{\text{Non-sensitive Interactive Controls Retained}}{\text{Total Non-sensitive Interactive Controls}}$$

2. **Label & Heading Retention Rate ($L_{retention}$)**
   The proportion of non-sensitive field labels, section titles, and headings (`h1`–`h6`) extracted cleanly into `elements[]`.
   $$L_{retention} = \frac{\text{Non-sensitive Labels \& Headings Retained}}{\text{Total Non-sensitive Labels \& Headings}}$$

3. **Structural Hierarchy Score ($H_{retention}$)**
   Retention of page hierarchy, role classifications (`button`, `input`, `select`, `link`, `heading`), and primary action availability.
   $$H_{retention} = \frac{\text{Valid Roles Assigned} + \text{Primary Action Preserved}}{2}$$

### Composite Context Preservation Score

$$S_{context} = 0.40 \cdot C_{retention} + 0.30 \cdot L_{retention} + 0.30 \cdot H_{retention}$$

Target threshold for Phase 4: **$S_{context} \ge 90.0\%$**.

---

## Privacy & Redaction Invariants

- **Surgical Value Masking**: Bounding box calculations target the specific sensitive string or input element value. Control containers and form field labels are not obscured.
- **Primary Action Protection**: Interactive submit/confirm buttons are explicitly protected from accidental redaction coverage (`protectSubmitControl`), ensuring actionability.
- **Tokenized Value References**: Sensitive input fields generate tab-scoped tokens (e.g. `TOKEN_EMAIL_01`) allowing agent reasoning without transmitting raw secret values.

---

## Evaluation Benchmark

The evaluation script `benchmark/evaluation/visual_context_eval.mjs` runs Playwright with the built unpacked extension loaded over all labeled benchmark pages in `benchmark/datasets/pages/` to verify:
- Non-sensitive control retention
- Non-sensitive label retention
- Primary action control availability (Submit/Export/Continue)
- Absence of over-redaction
- Final context preservation score per page and aggregated across datasets

Reports are generated dynamically at:
- `benchmark/reports/visual_context_benchmark.json`
- `benchmark/reports/visual_context_benchmark.md`
