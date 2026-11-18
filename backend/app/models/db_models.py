"""SQLAlchemy database models."""

import json
from datetime import datetime

from sqlalchemy import Column, DateTime, Float, Integer, String, Text
from sqlalchemy.sql import func

from app.database import Base


class Detection(Base):
    """Detection result from YOLO inference."""

    __tablename__ = "detections"

    id = Column(Integer, primary_key=True, autoincrement=True)
    timestamp = Column(DateTime, default=datetime.now, nullable=False, index=True)
    original_image_path = Column(String(500), nullable=False)
    annotated_image_path = Column(String(500), nullable=True)
    detections_json = Column(Text, nullable=False, default="[]")
    device_id = Column(String(100), nullable=True, index=True)
    source = Column(String(50), default="web", nullable=False)  # "web" or "mqtt"

    @property
    def detections_list(self) -> list:
        """Parse detections JSON string into a list."""
        try:
            return json.loads(self.detections_json)
        except (json.JSONDecodeError, TypeError):
            return []

    def __repr__(self) -> str:
        return f"<Detection(id={self.id}, timestamp={self.timestamp}, source={self.source})>"


class SensorReading(Base):
    """Sensor telemetry data from IoT devices."""

    __tablename__ = "sensor_readings"

    id = Column(Integer, primary_key=True, autoincrement=True)
    device_id = Column(String(100), nullable=False, index=True)
    timestamp = Column(DateTime, default=datetime.now, nullable=False, index=True)
    temperature_c = Column(Float, nullable=True)
    humidity_pct = Column(Float, nullable=True)
    soil_moisture_raw = Column(Integer, nullable=True)

    def __repr__(self) -> str:
        return f"<SensorReading(id={self.id}, device={self.device_id}, temp={self.temperature_c})>"


class DeviceStatus(Base):
    """IoT device connection status."""

    __tablename__ = "device_statuses"

    id = Column(Integer, primary_key=True, autoincrement=True)
    device_id = Column(String(100), nullable=False, unique=True, index=True)
    status = Column(String(20), default="offline", nullable=False)  # online/offline
    last_seen = Column(DateTime, default=datetime.now, nullable=False)
    ip_address = Column(String(45), nullable=True)

    def __repr__(self) -> str:
        return f"<DeviceStatus(device={self.device_id}, status={self.status})>"
