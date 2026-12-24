from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "sqlite+pysqlite:///./keynote.db"
    secret_key: str = "change-this-to-a-secure-random-secret-key-32bytes"
    initial_password: str = "keynote-demo-2026"
    cookie_secure: bool = False
    session_hours: int = 12
    allow_reset_sample_data: bool = True


settings = Settings()
