"""Detection endpoints: predict, list, and detail."""

import json
import math
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, File, Header, HTTPException, Query, Request, UploadFile
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models.db_models import Detection, DeviceStatus
from app.schemas.schemas import (
    DetectionItem,
    DetectionListItem,
    DetectionListResponse,
    PredictionResponse,
)
from app.services.mqtt_service import mqtt_service
from app.services.websocket_manager import ws_manager
from app.services.yolo_service import yolo_service

router = APIRouter(prefix="/api/detections", tags=["detections"])

ALLOWED_CONTENT_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/jpg",
}


@router.post("/predict", response_model=PredictionResponse)
async def predict(
    request: Request,
    file: UploadFile = File(...),
    device_id: Optional[str] = None,
    x_device_id: Optional[str] = Header(default=None, alias="X-Device-ID"),
    db: Session = Depends(get_db),
):
    """Upload an image and run YOLO disease detection.

    Accepts multipart/form-data with an image file (jpg, png, webp).
    Returns detection results with bounding boxes and annotated image.
    """
    resolved_device_id = (device_id or x_device_id or "").strip() or None
    # Validate content type
    content_type = file.content_type or ""
    if content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid file type: {content_type}. Allowed: jpg, png, webp.",
        )

    # Read and validate size
    image_bytes = await file.read()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="Empty file uploaded.")

    if len(image_bytes) > settings.max_upload_size_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File too large. Maximum size: {settings.MAX_UPLOAD_SIZE_MB}MB.",
        )

    # Run YOLO inference
    try:
        result = await yolo_service.predict(
            image_bytes=image_bytes,
            original_filename=file.filename or "image.jpg",
            device_id=resolved_device_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e))

    # Save to database
    now = datetime.now()
    detection_source = "esp32-cam" if resolved_device_id else "web"
    detection_record = Detection(
        timestamp=now,
        original_image_path=result["original_image_path"],
        annotated_image_path=result["annotated_image_path"],
        detections_json=json.dumps(result["detections"]),
        device_id=resolved_device_id,
        source=detection_source,
    )
    db.add(detection_record)

    # Update device status if request came from an IoT device (e.g., ESP32-CAM)
    client_ip = request.client.host if request.client else None
    if resolved_device_id:
        existing_device = (
            db.query(DeviceStatus)
            .filter(DeviceStatus.device_id == resolved_device_id)
            .first()
        )
        if existing_device:
            existing_device.status = "online"
            existing_device.last_seen = now
            if client_ip:
                existing_device.ip_address = client_ip
        else:
            db.add(
                DeviceStatus(
                    device_id=resolved_device_id,
                    status="online",
                    last_seen=now,
                    ip_address=client_ip,
                )
            )

    db.commit()
    db.refresh(detection_record)

    # Parse detections for response
    detections = [DetectionItem(**d) for d in result["detections"]]

    response = PredictionResponse(
        id=detection_record.id,
        timestamp=detection_record.timestamp,
        detected_at=detection_record.timestamp,
        source=detection_record.source,
        device_id=resolved_device_id,
        image_url=f"/{result['original_image_path']}",
        original_image_url=f"/{result['original_image_path']}",
        annotated_image_url=(
            f"/{result['annotated_image_path']}"
            if result["annotated_image_path"]
            else None
        ),
        detections=detections,
        total_detections=len(detections),
    )

    # Publish to MQTT if device_id provided
    if resolved_device_id and mqtt_service.is_connected:
        mqtt_service.publish_detection(
            resolved_device_id,
            {
                "detection_id": detection_record.id,
                "detections": result["detections"],
                "total": len(detections),
                "timestamp": detection_record.timestamp.isoformat(),
            },
        )

    # Broadcast device status & detection result via WebSocket
    if resolved_device_id:
        await ws_manager.broadcast_device_status(
            {
                "device_id": resolved_device_id,
                "status": "online",
                "ip_address": client_ip,
                "timestamp": now.isoformat(),
            }
        )

    # Broadcast via WebSocket
    await ws_manager.broadcast_detection_result(
        {
            "detection_id": detection_record.id,
            "detections": result["detections"],
            "total": len(detections),
            "image_url": response.image_url,
            "annotated_image_url": response.annotated_image_url,
        }
    )

    return response


@router.get("", response_model=DetectionListResponse)
async def list_detections(
    page: int = Query(1, ge=1, description="Page number"),
    per_page: int = Query(20, ge=1, le=100, description="Items per page"),
    db: Session = Depends(get_db),
):
    """List all detections with pagination, newest first."""
    total = db.query(Detection).count()
    total_pages = max(1, math.ceil(total / per_page))
    offset = (page - 1) * per_page

    records = (
        db.query(Detection)
        .order_by(Detection.timestamp.desc())
        .offset(offset)
        .limit(per_page)
        .all()
    )

    items = []
    for record in records:
        dets = record.detections_list
        items.append(
            DetectionListItem(
                id=record.id,
                timestamp=record.timestamp,
                detected_at=record.timestamp,
                source=record.source,
                device_id=record.device_id,
                image_url=f"/{record.original_image_path}",
                original_image_url=f"/{record.original_image_path}",
                annotated_image_url=(
                    f"/{record.annotated_image_path}"
                    if record.annotated_image_path
                    else None
                ),
                detections=[DetectionItem(**d) for d in dets],
                total_detections=len(dets),
            )
        )

    return DetectionListResponse(
        items=items,
        total=total,
        page=page,
        per_page=per_page,
        total_pages=total_pages,
    )


@router.get("/{detection_id}", response_model=DetectionListItem)
async def get_detection(
    detection_id: int,
    db: Session = Depends(get_db),
):
    """Get a single detection by ID."""
    record = db.query(Detection).filter(Detection.id == detection_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Detection not found.")

    dets = record.detections_list
    return DetectionListItem(
        id=record.id,
        timestamp=record.timestamp,
        detected_at=record.timestamp,
        source=record.source,
        device_id=record.device_id,
        image_url=f"/{record.original_image_path}",
        original_image_url=f"/{record.original_image_path}",
        annotated_image_url=(
            f"/{record.annotated_image_path}"
            if record.annotated_image_path
            else None
        ),
        detections=[DetectionItem(**d) for d in dets],
        total_detections=len(dets),
    )
