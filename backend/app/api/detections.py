"""Detection endpoints: predict, capture from ESP32-CAM, list, detail, and delete."""

import asyncio
import json
import math
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, Header, HTTPException, Query, Request, Response, UploadFile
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


def _remove_detection_files(record: Detection) -> None:
    """Safely remove stored original and annotated image files for a detection."""
    storage_root = (settings.backend_dir / "storage").resolve()
    for rel_path in (record.original_image_path, record.annotated_image_path):
        if not rel_path:
            continue
        try:
            target = (settings.backend_dir / rel_path.lstrip("/\\")).resolve()
            if storage_root in target.parents and target.is_file():
                target.unlink(missing_ok=True)
        except Exception:
            pass


_esp32_capture_lock = asyncio.Lock()
_cached_esp32_ip: Optional[str] = None
_last_cam_status_touch: float = 0.0


def _resolve_esp32_ip_from_db(db: Session) -> str:
    """Find the most recent valid ESP32 IP recorded in DeviceStatus."""
    cam_dev = (
        db.query(DeviceStatus)
        .filter(
            DeviceStatus.device_id.ilike("%cam%"),
            DeviceStatus.ip_address.isnot(None),
            DeviceStatus.ip_address != "",
            ~DeviceStatus.ip_address.in_(("127.0.0.1", "localhost", "::1")),
        )
        .order_by(DeviceStatus.last_seen.desc())
        .first()
    )
    if cam_dev and cam_dev.ip_address:
        return cam_dev.ip_address.strip()

    any_dev = (
        db.query(DeviceStatus)
        .filter(
            DeviceStatus.ip_address.isnot(None),
            DeviceStatus.ip_address != "",
            ~DeviceStatus.ip_address.in_(("127.0.0.1", "localhost", "::1")),
        )
        .order_by(DeviceStatus.last_seen.desc())
        .first()
    )
    if any_dev and any_dev.ip_address:
        return any_dev.ip_address.strip()

    return ""


def _fetch_esp32_frame_sync(capture_url: str) -> bytes:
    """Fetch a single JPEG frame from ESP32 local /capture endpoint."""
    req = urllib.request.Request(capture_url, method="GET")
    with urllib.request.urlopen(req, timeout=5) as resp:
        return resp.read()


@router.get("/esp32-capture")
async def capture_from_esp32(
    ip: Optional[str] = Query(None, description="Optional ESP32 IP override"),
    db: Session = Depends(get_db),
):
    """Trigger ESP32-CAM /capture endpoint and return the captured JPEG image.

    Serialized via lock and throttled on DB/WebSocket writes so continuous
    live viewfinder polling stays smooth without overloading ESP32 or SQLite.
    """
    global _cached_esp32_ip, _last_cam_status_touch

    override_ip = (ip or "").strip()
    target_ip = override_ip or _cached_esp32_ip or _resolve_esp32_ip_from_db(db)

    if not target_ip:
        raise HTTPException(
            status_code=503,
            detail="Alamat IP ESP32-CAM belum terdeteksi. Pastikan ESP32-CAM menyala dan satu jaringan WiFi dengan laptop.",
        )

    async with _esp32_capture_lock:
        capture_url = f"http://{target_ip}/capture"
        try:
            frame_bytes = await asyncio.to_thread(_fetch_esp32_frame_sync, capture_url)
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="ignore").strip()
            except Exception:
                pass
            raise HTTPException(
                status_code=502,
                detail=err_body or f"ESP32-CAM merespons error HTTP {e.code} saat memotret.",
            )
        except Exception as e:
            # Jika pakai cached IP dan gagal, cek ulang DB barangkali IP ESP32 berubah
            fresh_db_ip = _resolve_esp32_ip_from_db(db) if not override_ip else ""
            if fresh_db_ip and fresh_db_ip != target_ip:
                target_ip = fresh_db_ip
                try:
                    frame_bytes = await asyncio.to_thread(
                        _fetch_esp32_frame_sync, f"http://{target_ip}/capture"
                    )
                except Exception as retry_err:
                    _cached_esp32_ip = None
                    raise HTTPException(
                        status_code=503,
                        detail=f"Tidak dapat menghubungi ESP32-CAM di {target_ip}. Pastikan ESP32 menyala dan berada di WiFi yang sama.",
                    ) from retry_err
            else:
                _cached_esp32_ip = None
                raise HTTPException(
                    status_code=503,
                    detail=f"Tidak dapat menghubungi ESP32-CAM di {target_ip}. Pastikan ESP32 menyala dan berada di WiFi yang sama.",
                ) from e

    if not frame_bytes or len(frame_bytes) < 100:
        raise HTTPException(
            status_code=502,
            detail="Hasil tangkapan kamera ESP32-CAM kosong atau tidak valid.",
        )

    _cached_esp32_ip = target_ip

    # Throttle DB commit & WebSocket broadcast (maksimal 1x tiap 30 detik selama live stream)
    mono_now = time.monotonic()
    if mono_now - _last_cam_status_touch >= 30.0:
        _last_cam_status_touch = mono_now
        now = datetime.now()
        cam_status = (
            db.query(DeviceStatus)
            .filter(DeviceStatus.device_id == "esp32-cam-01")
            .first()
        )
        if cam_status:
            cam_status.status = "online"
            cam_status.last_seen = now
            cam_status.ip_address = target_ip
        else:
            db.add(
                DeviceStatus(
                    device_id="esp32-cam-01",
                    status="online",
                    last_seen=now,
                    ip_address=target_ip,
                )
            )
        db.commit()

        await ws_manager.broadcast_device_status(
            {
                "device_id": "esp32-cam-01",
                "status": "online",
                "ip_address": target_ip,
                "timestamp": now.isoformat(),
            }
        )

    return Response(
        content=frame_bytes,
        media_type="image/jpeg",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "X-ESP32-IP": target_ip,
        },
    )


@router.delete("")
async def delete_all_detections(db: Session = Depends(get_db)):
    """Delete all detection history records and their stored images."""
    records = db.query(Detection).all()
    deleted_count = len(records)
    for record in records:
        _remove_detection_files(record)
        db.delete(record)
    db.commit()
    return {"status": "ok", "deleted": deleted_count}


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


@router.delete("/{detection_id}")
async def delete_detection(
    detection_id: int,
    db: Session = Depends(get_db),
):
    """Delete a single detection by ID and clean up its image files."""
    record = db.query(Detection).filter(Detection.id == detection_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Riwayat deteksi tidak ditemukan.")

    _remove_detection_files(record)
    db.delete(record)
    db.commit()
    return {"status": "ok", "id": detection_id}
