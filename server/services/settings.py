from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    vlm_api_key: str = ""
    vlm_model: str = "gemini-flash-latest"
    vlm_provider: str = "gemini"
    vlm_base_url: str = ""
    vlm_timeout_s: float = 45.0
    inspector_max_bytes: int = 8_000_000


@lru_cache
def get_settings() -> Settings:
    return Settings()
