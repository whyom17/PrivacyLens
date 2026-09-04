# Demo script (5 beats)

Target: ~90 seconds, no DevTools needed (see the extension popup/side panel's
Original / Sanitized / Server received toggle). Cold-start setup in the root
`README.md` "Setup" section. Rehearse on a cold Chrome profile before presenting.

Prereqs running: FastAPI server (`:8000`, real `VLM_API_KEY`), demo portal (`:8080`),
unpacked extension loaded and reloaded after the latest build.

## Beat 0 — the pitch line (say this first)

> "Every other browser AI agent — Google's Project Mariner, OpenAI Operator,
> Perplexity Comet — works by screenshotting your whole screen and sending it to
> the cloud, then trusting the company's policy to not misuse whatever's in that
> screenshot: your password, your face, your ID. Google's own Mariner was shut down
> in 2026, and the privacy/cost problem of that screenshot-everything approach is
> part of why. PrivacyLens redacts on the device, before the network call exists —
> so there's no raw screenshot to trust anyone with in the first place."

## Beat 1 — Original (local only)

Open [reimbursement.html](http://127.0.0.1:8080/reimbursement.html) on the portal.
Point out real PII on the form: employee name, ID, email, phone, a face photo,
password field, reimbursement amount, Submit.

Open the extension popup/side panel. Show the **Original** tab — this is the raw
captured frame, labeled "NOT SENT," never leaving the device.

## Beat 2 — Local privacy view (Sanitized)

Switch to the **Sanitized** tab. Point at:

- Face blurred, password blacked out, email/phone/ID masked.
- Detection count tiles (face / email / phone / password / ID) — these are live
  numbers from this capture, not hardcoded.
- Submit button is still clearly visible — redaction does not hide the primary
  action.

> "This is the only version of the screen that is even capable of leaving this
> machine. There is no code path in this extension that can send the Original tab."

## Beat 3 — Server view (what the cloud actually received)

Click **Run agent**. Switch to the **Server received** tab — this is fetched live
from the FastAPI inspector (`GET /api/inspector/last`), not a second local copy.
Point out it is byte-for-byte the same redacted image and metadata as the Sanitized
tab — "what you saw a second ago is what the server actually got, not a curated
version for the demo."

(Optional, for a technical judge: open the inspector directly at
`http://127.0.0.1:8000/inspector` in a second tab.)

## Beat 4 — VLM decision

Show the returned action JSON in the popup: `type: "click"`, target id, confidence,
a non-sensitive `rationale`. Point out the schema — no `value` field carrying a
secret, only a `value_source` name for anything that needs to be typed.

## Beat 5 — Local execution and success

The extension validates the target exists and is on the allowlist, shows the
on-page confirm overlay for the high-risk Submit, click **Confirm**. Portal shows
the **CLAIM SUBMITTED** success state.

Close with the success copy already in the extension UI: **"Task completed. Server
never received password, ID, or face."** Then, if there's time, flip back to
**Server received** once more as a final beat — it's still just the redacted image,
even after the task is done.

## Uniqueness one-liner (repeat if asked "why not just use Mariner/Operator?")

> "They filter or restrict access to raw data *after* trusting the server with it,
> or they ask you to trust a company policy. We never let raw pixels or secrets
> leave the device — it's a type boundary in the code, not a promise."
