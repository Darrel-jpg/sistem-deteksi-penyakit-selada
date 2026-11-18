"""Pydantic schemas for request/response validation."""

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field


# --- Detection Schemas ---

class BoundingBox(BaseModel):
    """Bounding box coordinates."""
    x1: float
    y1: float
    x2: float
    y2: float


class DetectionItem(BaseModel):
    """Single detection result from YOLO."""
    class_id: int
    class_name: str
    confidence: float
    bbox: BoundingBox


class PredictionResponse(BaseModel):
    """Response for POST /api/detections/predict."""
    id: int
    timestamp: datetime
    detected_at: datetime
    source: str
    device_id: Optional[str] = None
    image_url: str
    original_image_url: Optional[str] = None
    annotated_image_url: Optional[str] = None
    detections: List[DetectionItem]
    total_detections: int


class DetectionListItem(BaseModel):
    """Single item in the detections list."""
    id: int
    timestamp: datetime
    detected_at: datetime
    source: str
    device_id: Optional[str] = None
    image_url: str
    original_image_url: Optional[str] = None
    annotated_image_url: Optional[str] = None
    detections: List[DetectionItem]
    total_detections: int

    class Config:
        from_attributes = True


class DetectionListResponse(BaseModel):
    """Paginated list of detections."""
    items: List[DetectionListItem]
    total: int
    page: int
    per_page: int
    total_pages: int


# --- Sensor / Monitoring Schemas ---

class SensorReadingSchema(BaseModel):
    """Sensor reading data."""
    id: int
    device_id: str
    timestamp: datetime
    temperature_c: Optional[float] = None
    humidity_pct: Optional[float] = None
    soil_moisture_raw: Optional[int] = None

    class Config:
        from_attributes = True


# --- Device Status Schemas ---

class DeviceStatusSchema(BaseModel):
    """Device status information."""
    id: int
    device_id: str
    status: str
    last_seen: datetime
    ip_address: Optional[str] = None

    class Config:
        from_attributes = True


class LatestReadingsResponse(BaseModel):
    """Latest sensor readings per device."""
    sensors: List[SensorReadingSchema] = []
    devices: List[DeviceStatusSchema] = []
    readings: Optional[List[SensorReadingSchema]] = None


class SensorHistoryResponse(BaseModel):
    """Sensor history with time range."""
    items: List[SensorReadingSchema]
    total: int


# --- Health Schemas ---

class HealthResponse(BaseModel):
    """Health check response."""
    status: str
    model_loaded: bool
    model_classes: Optional[List[str]] = None
    mqtt_status: str
    version: str = "1.0.0"


class MQTTStatusResponse(BaseModel):
    """MQTT connection status."""
    configured: bool
    connected: bool
    broker_host: Optional[str] = None
    broker_port: Optional[int] = None
    client_id: Optional[str] = None
    topic_prefix: Optional[str] = None
    subscriptions: List[str] = []


# --- WebSocket Schemas ---

class WSMessage(BaseModel):
    """WebSocket message format."""
    type: str  # "sensor_data", "device_status", "detection_result"
    data: dict
    timestamp: datetime = Field(default_factory=datetime.now)
