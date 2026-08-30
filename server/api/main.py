from fastapi import FastAPI

app = FastAPI(
    title="PrivacyLens",
    version="0.0.1",
    description="Cloud VLM on sanitized visual context only. No secret strings.",
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "privacylens"}
