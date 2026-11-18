"""WebSocket endpoint for real-time monitoring."""

import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.services.websocket_manager import ws_manager

logger = logging.getLogger(__name__)

router = APIRouter(tags=["websocket"])


@router.websocket("/ws/monitoring")
async def monitoring_websocket(websocket: WebSocket):
    """WebSocket endpoint for streaming real-time sensor and detection updates.

    Clients connect here to receive:
    - sensor_data: New telemetry readings
    - device_status: Device online/offline changes
    - detection_result: New YOLO detection results
    """
    await ws_manager.connect(websocket)
    try:
        while True:
            # Keep connection alive; listen for client pings or messages
            data = await websocket.receive_text()
            # Could handle client-sent messages here if needed
            logger.debug("WS received: %s", data[:200] if data else "")
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception:
        ws_manager.disconnect(websocket)
