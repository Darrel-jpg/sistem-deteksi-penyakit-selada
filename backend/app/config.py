"""Application configuration using Pydantic BaseSettings."""

from pathlib import Path
from typing import List, Optional

from pydantic_settings import BaseSettings

# Absolute paths to key directories
BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    """Application settings loaded from environment variables / .env file."""

    # YOLO Model
    YOLO_MODEL_PATH: str = "weights/best.pt"
    YOLO_CONFIDENCE_THRESHOLD: float = 0.25

    # MQTT EMQX Cloud
    MQTT_BROKER_HOST: str = ""
    MQTT_BROKER_PORT: int = 8883
    MQTT_USERNAME: str = ""
    MQTT_PASSWORD: str = ""
    MQTT_CLIENT_ID: str = "lettuce-backend"
    MQTT_USE_TLS: bool = True
    MQTT_TOPIC_PREFIX: str = "lettuce"

    # Database
    DATABASE_URL: str = "sqlite:///./lettuce.db"

    # CORS
    CORS_ORIGINS: str = "*"

    # Upload
    MAX_UPLOAD_SIZE_MB: int = 10

    @property
    def backend_dir(self) -> Path:
        """Absolute path to the backend directory."""
        return BACKEND_DIR

    @property
    def project_root(self) -> Path:
        """Absolute path to the project root directory."""
        return PROJECT_ROOT

    @property
    def cors_origins_list(self) -> List[str]:
        """Parse comma-separated CORS origins into a list."""
        if self.CORS_ORIGINS.strip() == "*":
            return ["*"]
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    @property
    def max_upload_size_bytes(self) -> int:
        """Max upload size in bytes."""
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def mqtt_configured(self) -> bool:
        """Check if MQTT broker host is configured."""
        host = self.MQTT_BROKER_HOST.strip()
        return bool(host and host not in ("", "isi_endpoint_emqx"))

    @property
    def resolved_database_url(self) -> str:
        """Resolve SQLite relative path relative to backend directory.

        Ensures that database file is located at the same place whether the server
        is started from project root or from backend/ directory.
        """
        if self.DATABASE_URL.startswith("sqlite:///./"):
            db_rel = self.DATABASE_URL.replace("sqlite:///./", "", 1)
            abs_db = (BACKEND_DIR / db_rel).resolve().as_posix()
            return f"sqlite:///{abs_db}"
        return self.DATABASE_URL

    @property
    def resolved_model_path(self) -> Path:
        """Resolve model path consistently and safely.

        Resolution order:
        1. If absolute path, use as-is.
        2. Resolve relative to backend_dir (e.g. backend/weights/best.pt).
        3. If not found at backend_dir, check project_root as fallback (e.g. runs/detect/train/weights/best.pt).
        4. If still not found, return primary path (backend_dir / raw_path) so error reporting
           clearly indicates where the backend expected it.
        """
        raw_path = Path(self.YOLO_MODEL_PATH)
        if raw_path.is_absolute():
            return raw_path

        # 1. Primary: relative to backend/ directory
        backend_resolved = (BACKEND_DIR / raw_path).resolve()
        if backend_resolved.is_file():
            return backend_resolved

        # 2. Fallback: relative to project root
        root_resolved = (PROJECT_ROOT / raw_path).resolve()
        if root_resolved.is_file():
            return root_resolved

        # Return primary path for error reporting
        return backend_resolved

    model_config = {
        # Check backend/.env first, then root .env, then current working directory .env
        "env_file": [
            str(BACKEND_DIR / ".env"),
            str(PROJECT_ROOT / ".env"),
            ".env",
        ],
        "env_file_encoding": "utf-8",
        "case_sensitive": True,
        "extra": "ignore",
    }


# Singleton settings instance
settings = Settings()
