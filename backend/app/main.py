"""FastAPI application entry point."""

import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.database import SessionLocal, create_tables
from app.models.db_models import DeviceStatus, SensorReading
from app.services.mqtt_service import mqtt_service
from app.services.websocket_manager import ws_manager
from app.services.yolo_service import yolo_service

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

# Storage directories
STORAGE_DIR = Path(__file__).resolve().parent.parent / "storage"

_main_loop: Optional[asyncio.AbstractEventLoop] = None


def _handle_telemetry(device_id: str, payload: dict) -> None:
    """Handle incoming telemetry MQTT message — save to DB and broadcast."""
    try:
        db = SessionLocal()
        reading = SensorReading(
            device_id=device_id,
            timestamp=datetime.now(),
            temperature_c=payload.get("temperature_c") or payload.get("temperature"),
            humidity_pct=payload.get("humidity_pct") or payload.get("humidity"),
            soil_moisture_raw=payload.get("soil_moisture_raw") or payload.get("soil_moisture"),
        )
        db.add(reading)
        db.commit()
        db.refresh(reading)
        db.close()

        # Schedule broadcast on the main event loop
        data = {
            "device_id": device_id,
            "temperature_c": reading.temperature_c,
            "humidity_pct": reading.humidity_pct,
            "soil_moisture_raw": reading.soil_moisture_raw,
            "timestamp": reading.timestamp.isoformat() if reading.timestamp else None,
        }
        if _main_loop and _main_loop.is_running():
            asyncio.run_coroutine_threadsafe(
                ws_manager.broadcast_sensor_data(data), _main_loop
            )
    except Exception as e:
        logger.error("Error handling telemetry from %s: %s", device_id, e)


def _handle_device_status(device_id: str, payload: dict) -> None:
    """Handle incoming device status MQTT message — upsert in DB and broadcast."""
    try:
        db = SessionLocal()
        status_val = payload.get("status", "online")
        ip_addr = payload.get("ip_address") or payload.get("ip")

        existing = (
            db.query(DeviceStatus)
            .filter(DeviceStatus.device_id == device_id)
            .first()
        )
        if existing:
            existing.status = status_val
            existing.last_seen = datetime.now()
            if ip_addr:
                existing.ip_address = ip_addr
        else:
            device = DeviceStatus(
                device_id=device_id,
                status=status_val,
                last_seen=datetime.now(),
                ip_address=ip_addr,
            )
            db.add(device)

        db.commit()
        db.close()

        data = {
            "device_id": device_id,
            "status": status_val,
            "ip_address": ip_addr,
            "timestamp": datetime.now().isoformat(),
        }
        if _main_loop and _main_loop.is_running():
            asyncio.run_coroutine_threadsafe(
                ws_manager.broadcast_device_status(data), _main_loop
            )
    except Exception as e:
        logger.error("Error handling device status from %s: %s", device_id, e)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan: startup and shutdown events."""
    global _main_loop
    _main_loop = asyncio.get_running_loop()
    # --- Startup ---
    logger.info("Starting Lettuce Disease Detection Backend...")

    # Ensure storage directories exist
    (STORAGE_DIR / "uploads").mkdir(parents=True, exist_ok=True)
    (STORAGE_DIR / "detections").mkdir(parents=True, exist_ok=True)

    # Create database tables
    create_tables()
    logger.info("Database tables created/verified.")

    # Load YOLO model
    try:
        yolo_service.load_model()
    except Exception as e:
        logger.error("Failed to load YOLO model on startup: %s", e)
        logger.warning("Server will start but predictions will not work until model is loaded.")

    # Start MQTT if configured
    if mqtt_service.is_configured:
        mqtt_service.set_telemetry_callback(_handle_telemetry)
        mqtt_service.set_status_callback(_handle_device_status)
        mqtt_service.connect()
    else:
        logger.info("MQTT not configured. Skipping MQTT connection.")

    yield

    # --- Shutdown ---
    logger.info("Shutting down...")
    mqtt_service.disconnect()
    logger.info("Shutdown complete.")


# Create FastAPI app
app = FastAPI(
    title="Lettuce Disease Detection API",
    description="IoT-based lettuce disease detection using YOLOv12 with MQTT and real-time monitoring.",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount storage as static files
app.mount("/storage", StaticFiles(directory=str(STORAGE_DIR)), name="storage")

# Include routers
from app.api.health import router as health_router
from app.api.detections import router as detections_router
from app.api.monitoring import router as monitoring_router
from app.api.websocket import router as ws_router

app.include_router(health_router)
app.include_router(detections_router)
app.include_router(monitoring_router)
app.include_router(ws_router)

# Mount frontend HTML, CSS, JS static files at root
FRONTEND_DIR = settings.project_root / "frontend"
if (FRONTEND_DIR / "index.html").is_file():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")

