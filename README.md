# SecureLens

Chrome MV3 extension that captures the page, redacts PII on-device, then asks a cloud VLM for the next action. Raw screenshots and secrets never leave the machine.

You need the extension, the FastAPI server, and the mock portal (the extension is allowed only on `127.0.0.1` / `localhost` ports 8080 and 8000).

## Setup

Requires Python 3.11+ and Node 20+. Copy `.env.example` to `.env` and set `VLM_API_KEY`. Do not commit `.env`.

```bash
./models/download_models.sh

python3 -m venv .venv
source .venv/bin/activate
pip install -r server/requirements.txt

cd extension && npm install && npm run build
```

Load unpacked: Chrome → `chrome://extensions` → Developer mode → Load unpacked → `extension/dist`. Reload the extension after each rebuild.

## Run

From the repo root (two terminals):

```bash
npm run server
npm run demo
```

- Portal: http://127.0.0.1:8080/
- Reimbursement form: http://127.0.0.1:8080/reimbursement.html
- Inspector (last sanitized payload): http://127.0.0.1:8000/inspector
- Health: `curl http://127.0.0.1:8000/health`

Open the form, use the extension popup **Run agent**. Confirm Submit on the page overlay. If vision, redaction, or the server fails, the loop stops and nothing unsanitized is sent.

## Layout

| Path | Role |
|------|------|
| `extension/` | Capture, on-device vision, redaction, action execution |
| `server/` | `POST /api/agent/step` on sanitized context only |
| `demo/enterprise-portal/` | Mock pages the extension can automate |
| `models/` | Weights downloaded by `models/download_models.sh` |
