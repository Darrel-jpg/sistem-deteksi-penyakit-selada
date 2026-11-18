"""Health check and MQTT status endpoints."""

from fastapi import APIRouter

from app.schemas.schemas import HealthResponse, MQTTStatusResponse
from app.services.mqtt_service import mqtt_service
from app.services.yolo_service import yolo_service

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health", response_model=HealthResponse)
async def health_check():
    """Check backend health: status, model, and MQTT."""
    mqtt_status = "not_configured"
    if mqtt_service.is_configured:
        mqtt_status = "connected" if mqtt_service.is_connected else "disconnected"

    return HealthResponse(
        status="ok",
        model_loaded=yolo_service.is_loaded,
        model_classes=yolo_service.class_names if yolo_service.is_loaded else None,
        mqtt_status=mqtt_status,
    )


@router.get("/mqtt/status", response_model=MQTTStatusResponse)
async def mqtt_status():
    """Get detailed MQTT connection status."""
    status = mqtt_service.get_status()
    return MQTTStatusResponse(**status)
