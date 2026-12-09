"""Monitoring endpoints: latest sensor data, telemetry ingest, on-demand poll, and history."""

import asyncio
import json
import urllib.request
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.db_models import DeviceStatus, SensorReading
from app.schemas.schemas import (
    DeviceStatusSchema,
    LatestReadingsResponse,
    SensorHistoryResponse,
    SensorReadingSchema,
)
from app.services.websocket_manager import ws_manager

router = APIRouter(prefix="/api/monitoring", tags=["monitoring"])


class TelemetryIngestPayload(BaseModel):
    """HTTP telemetry payload from ESP32 (local fallback & IP registration)."""
    device_id: str = "esp32-sensor-01"
    cam_device_id: Optional[str] = "esp32-cam-01"
    temperature_c: Optional[float] = None
    humidity_pct: Optional[float] = None
    soil_moisture_raw: Optional[int] = None
    ip_address: Optional[str] = None
    save_reading: bool = True


@router.post("/telemetry")
async def ingest_http_telemetry(
    payload: TelemetryIngestPayload,
    request: Request,
    db: Session = Depends(get_db),
):
    """Receive sensor telemetry & device IP over HTTP LAN (fallback when MQTT is unreachable)."""
    now = datetime.now()
    client_ip = (
        (payload.ip_address or "").strip()
        or (request.client.host if request.client else None)
    )

    # Upsert status untuk node sensor (dan node kamera pada board all-in-one yang sama)
    device_ids = [payload.device_id]
    if payload.cam_device_id and payload.cam_device_id not in device_ids:
        device_ids.append(payload.cam_device_id)

    for dev_id in device_ids:
        existing = (
            db.query(DeviceStatus)
            .filter(DeviceStatus.device_id == dev_id)
            .first()
        )
        if existing:
            existing.status = "online"
            existing.last_seen = now
            if client_ip:
                existing.ip_address = client_ip
        else:
            db.add(
                DeviceStatus(
                    device_id=dev_id,
                    status="online",
                    last_seen=now,
                    ip_address=client_ip,
                )
            )

    reading = None
    if payload.save_reading:
        reading = SensorReading(
            device_id=payload.device_id,
            timestamp=now,
            temperature_c=payload.temperature_c,
            humidity_pct=payload.humidity_pct,
            soil_moisture_raw=payload.soil_moisture_raw,
        )
        db.add(reading)

    db.commit()
    if reading is not None:
        db.refresh(reading)

    for dev_id in device_ids:
        await ws_manager.broadcast_device_status(
            {
                "device_id": dev_id,
                "status": "online",
                "ip_address": client_ip,
                "timestamp": now.isoformat(),
            }
        )

    if reading is not None:
        await ws_manager.broadcast_sensor_data(
            {
                "device_id": reading.device_id,
                "temperature_c": reading.temperature_c,
                "humidity_pct": reading.humidity_pct,
                "soil_moisture_raw": reading.soil_moisture_raw,
                "timestamp": reading.timestamp.isoformat(),
            }
        )

    return {"status": "ok", "ip_address": client_ip}


def _fetch_esp32_status_sync(status_url: str) -> dict:
    """Fetch JSON status directly from ESP32 /status endpoint."""
    req = urllib.request.Request(status_url, method="GET")
    with urllib.request.urlopen(req, timeout=5) as resp:
        raw = resp.read().decode("utf-8", errors="ignore")
        return json.loads(raw)


@router.post("/poll-now", response_model=SensorReadingSchema)
async def poll_sensor_now(db: Session = Depends(get_db)):
    """Trigger an immediate sensor reading fetch from the active ESP32 device."""
    dev = (
        db.query(DeviceStatus)
        .filter(
            DeviceStatus.ip_address.isnot(None),
            DeviceStatus.ip_address != "",
            ~DeviceStatus.ip_address.in_(("127.0.0.1", "localhost", "::1")),
        )
        .order_by(DeviceStatus.last_seen.desc())
        .first()
    )

    if not dev or not dev.ip_address:
        raise HTTPException(
            status_code=503,
            detail="IP perangkat ESP32 belum terdeteksi. Pastikan ESP32 menyala dan satu jaringan WiFi.",
        )

    target_ip = dev.ip_address.strip()
    status_url = f"http://{target_ip}/status"

    try:
        esp_data = await asyncio.to_thread(_fetch_esp32_status_sync, status_url)
    except Exception as e:
        raise HTTPException(
            status_code=503,
            detail=f"Tidak dapat menghubungi sensor ESP32 di {target_ip}. Pastikan perangkat menyala.",
        ) from e

    temp_val = esp_data.get("temperature_c")
    if temp_val is None:
        temp_val = esp_data.get("suhu")

    hum_val = esp_data.get("humidity_pct")
    if hum_val is None:
        hum_val = esp_data.get("kelembapan_udara")

    soil_val = esp_data.get("soil_moisture_raw")
    if soil_val is None:
        soil_val = esp_data.get("soil_raw")

    now = datetime.now()
    sensor_device_id = str(esp_data.get("sensor_device_id") or "esp32-sensor-01")

    reading = SensorReading(
        device_id=sensor_device_id,
        timestamp=now,
        temperature_c=float(temp_val) if temp_val is not None else None,
        humidity_pct=float(hum_val) if hum_val is not None else None,
        soil_moisture_raw=int(soil_val) if soil_val is not None else None,
    )
    db.add(reading)

    sensor_dev = (
        db.query(DeviceStatus)
        .filter(DeviceStatus.device_id == sensor_device_id)
        .first()
    )
    if sensor_dev:
        sensor_dev.status = "online"
        sensor_dev.last_seen = now
        sensor_dev.ip_address = target_ip
    else:
        db.add(
            DeviceStatus(
                device_id=sensor_device_id,
                status="online",
                last_seen=now,
                ip_address=target_ip,
            )
        )

    db.commit()
    db.refresh(reading)

    await ws_manager.broadcast_device_status(
        {
            "device_id": sensor_device_id,
            "status": "online",
            "ip_address": target_ip,
            "timestamp": now.isoformat(),
        }
    )
    await ws_manager.broadcast_sensor_data(
        {
            "device_id": reading.device_id,
            "temperature_c": reading.temperature_c,
            "humidity_pct": reading.humidity_pct,
            "soil_moisture_raw": reading.soil_moisture_raw,
            "timestamp": reading.timestamp.isoformat(),
        }
    )

    return SensorReadingSchema.model_validate(reading)


@router.get("/latest", response_model=LatestReadingsResponse)
async def get_latest_readings(db: Session = Depends(get_db)):
    """Get the latest sensor reading per device and all device statuses."""
    # Subquery: max timestamp per device
    subq = (
        db.query(
            SensorReading.device_id,
            func.max(SensorReading.timestamp).label("max_ts"),
        )
        .group_by(SensorReading.device_id)
        .subquery()
    )

    readings = (
        db.query(SensorReading)
        .join(
            subq,
            (SensorReading.device_id == subq.c.device_id)
            & (SensorReading.timestamp == subq.c.max_ts),
        )
        .all()
    )

    devices = db.query(DeviceStatus).all()

    sensor_schemas = [SensorReadingSchema.model_validate(r) for r in readings]
    device_schemas = [DeviceStatusSchema.model_validate(d) for d in devices]

    return LatestReadingsResponse(
        sensors=sensor_schemas,
        devices=device_schemas,
        readings=sensor_schemas,
    )


@router.get("/history", response_model=SensorHistoryResponse)
async def get_sensor_history(
    device_id: Optional[str] = Query(None, description="Filter by device ID"),
    start: Optional[datetime] = Query(None, description="Start time (ISO 8601)"),
    end: Optional[datetime] = Query(None, description="End time (ISO 8601)"),
    page: int = Query(1, ge=1, description="Page number"),
    per_page: int = Query(100, ge=1, le=1000, description="Items per page"),
    db: Session = Depends(get_db),
):
    """Get sensor history with optional time range and device filter."""
    query = db.query(SensorReading)

    if device_id:
        query = query.filter(SensorReading.device_id == device_id)
    if start:
        if start.tzinfo is not None:
            start = start.astimezone().replace(tzinfo=None)
        query = query.filter(SensorReading.timestamp >= start)
    if end:
        if end.tzinfo is not None:
            end = end.astimezone().replace(tzinfo=None)
        query = query.filter(SensorReading.timestamp <= end)

    total = query.count()
    offset = (page - 1) * per_page

    items = (
        query.order_by(SensorReading.timestamp.desc())
        .offset(offset)
        .limit(per_page)
        .all()
    )

    return SensorHistoryResponse(
        items=[SensorReadingSchema.model_validate(r) for r in items],
        total=total,
    )
