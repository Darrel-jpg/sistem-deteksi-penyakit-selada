"""Monitoring endpoints: latest sensor data and history."""

from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, Query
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

router = APIRouter(prefix="/api/monitoring", tags=["monitoring"])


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
        query = query.filter(SensorReading.timestamp >= start)
    if end:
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
