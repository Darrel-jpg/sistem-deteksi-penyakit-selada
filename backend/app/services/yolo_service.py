"""YOLO inference service for lettuce disease detection."""

import logging
import os
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from PIL import Image

from app.config import settings

logger = logging.getLogger(__name__)

# Storage directories (relative to backend/)
STORAGE_DIR = Path(__file__).resolve().parent.parent.parent / "storage"
UPLOADS_DIR = STORAGE_DIR / "uploads"
DETECTIONS_DIR = STORAGE_DIR / "detections"

# Set Ultralytics config dir to avoid permission issues and offline font errors
os.environ.setdefault("YOLO_CONFIG_DIR", str(STORAGE_DIR / "ultralytics"))


class YOLOService:
    """Service for loading and running YOLO model inference."""

    def __init__(self):
        self._model = None
        self._class_names: Dict[int, str] = {}
        self._loaded = False

    @property
    def is_loaded(self) -> bool:
        """Whether the model is loaded and ready."""
        return self._loaded

    @property
    def class_names(self) -> List[str]:
        """List of class names the model detects."""
        return list(self._class_names.values())

    def load_model(self) -> None:
        """Load the YOLO model from disk.

        Raises:
            FileNotFoundError: If the model weights file does not exist.
            RuntimeError: If the model fails to load.
        """
        model_path = settings.resolved_model_path

        if not model_path.exists():
            error_msg = (
                f"Model YOLO tidak ditemukan!\n"
                f"- Path konfigurasi (.env): {settings.YOLO_MODEL_PATH}\n"
                f"- Path absolut dicari: {model_path}\n"
                f"- Direktori backend: {settings.backend_dir}\n"
                f"- Solusi: Pastikan model 'best.pt' telah disalin ke '{settings.backend_dir / 'weights' / 'best.pt'}' "
                f"atau perbarui konfigurasi YOLO_MODEL_PATH pada file backend/.env."
            )
            logger.error(error_msg)
            raise FileNotFoundError(error_msg)

        try:
            from ultralytics import YOLO

            self._model = YOLO(str(model_path))
            self._class_names = dict(self._model.names)
            self._loaded = True
            logger.info(
                "YOLO model loaded from %s. Classes: %s",
                model_path,
                list(self._class_names.values()),
            )
        except Exception as e:
            self._loaded = False
            logger.error("Failed to load YOLO model: %s", e)
            raise RuntimeError(f"Failed to load YOLO model: {e}") from e

    def _ensure_storage_dirs(self) -> None:
        """Create storage directories if they don't exist."""
        UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
        DETECTIONS_DIR.mkdir(parents=True, exist_ok=True)

    async def predict(
        self,
        image_bytes: bytes,
        original_filename: str,
        device_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Run YOLO inference on an image.

        Args:
            image_bytes: Raw image bytes.
            original_filename: Original filename for reference.
            device_id: Optional device ID if from IoT device.

        Returns:
            Dict with keys: original_image_path, annotated_image_path, detections

        Raises:
            ValueError: If the image is invalid or empty.
            RuntimeError: If the model is not loaded or inference fails.
        """
        if not self._loaded or self._model is None:
            raise RuntimeError("YOLO model is not loaded. Cannot run inference.")

        if not image_bytes:
            raise ValueError("Empty image file provided.")

        self._ensure_storage_dirs()

        # Generate unique filenames
        file_id = uuid.uuid4().hex
        ext = Path(original_filename).suffix.lower() or ".jpg"
        original_save_name = f"{file_id}_original{ext}"
        annotated_save_name = f"{file_id}_annotated{ext}"

        original_path = UPLOADS_DIR / original_save_name
        annotated_path = DETECTIONS_DIR / annotated_save_name

        # Save original image
        original_path.write_bytes(image_bytes)

        # Validate image can be opened
        try:
            img = Image.open(original_path)
            img.verify()
            # Re-open after verify (verify closes the file)
            img = Image.open(original_path)
        except Exception as e:
            # Clean up invalid file
            original_path.unlink(missing_ok=True)
            raise ValueError(f"Invalid image file: {e}") from e

        # Run inference
        try:
            results = self._model.predict(
                source=str(original_path),
                conf=settings.YOLO_CONFIDENCE_THRESHOLD,
                save=False,
                verbose=False,
            )
        except Exception as e:
            logger.error("YOLO inference failed: %s", e)
            raise RuntimeError(f"Inference failed: {e}") from e

        # Parse results
        detections: List[Dict[str, Any]] = []
        result = results[0] if results else None

        if result is not None and result.boxes is not None and len(result.boxes) > 0:
            boxes = result.boxes
            for i in range(len(boxes)):
                box = boxes[i]
                cls_id = int(box.cls[0].item())
                conf = float(box.conf[0].item())
                xyxy = box.xyxy[0].tolist()

                detections.append(
                    {
                        "class_id": cls_id,
                        "class_name": self._class_names.get(cls_id, f"class_{cls_id}"),
                        "confidence": round(conf, 4),
                        "bbox": {
                            "x1": round(xyxy[0], 2),
                            "y1": round(xyxy[1], 2),
                            "x2": round(xyxy[2], 2),
                            "y2": round(xyxy[3], 2),
                        },
                    }
                )

        # Save annotated image
        annotated_saved = False
        try:
            if result is not None:
                annotated_img = result.plot()  # numpy array BGR
                from PIL import Image as PILImage
                import numpy as np

                annotated_pil = PILImage.fromarray(annotated_img[..., ::-1])  # BGR→RGB
                annotated_pil.save(str(annotated_path))
                annotated_saved = True
        except Exception as e:
            logger.warning("Failed to save annotated image: %s", e)

        return {
            "original_image_path": f"storage/uploads/{original_save_name}",
            "annotated_image_path": (
                f"storage/detections/{annotated_save_name}" if annotated_saved else None
            ),
            "detections": detections,
        }


# Singleton instance
yolo_service = YOLOService()
