"""WebSocket connection manager for real-time updates."""

import json
import logging
from datetime import datetime
from typing import Any, Dict, List

from fastapi import WebSocket

logger = logging.getLogger(__name__)


class WebSocketManager:
    """Manages WebSocket connections and broadcasts messages."""

    def __init__(self):
        self._connections: List[WebSocket] = []

    @property
    def active_connections(self) -> int:
        """Number of active WebSocket connections."""
        return len(self._connections)

    async def connect(self, websocket: WebSocket) -> None:
        """Accept and register a new WebSocket connection."""
        await websocket.accept()
        self._connections.append(websocket)
        logger.info(
            "WebSocket connected. Active connections: %d", len(self._connections)
        )

    def disconnect(self, websocket: WebSocket) -> None:
        """Remove a WebSocket connection."""
        if websocket in self._connections:
            self._connections.remove(websocket)
        logger.info(
            "WebSocket disconnected. Active connections: %d", len(self._connections)
        )

    async def broadcast(self, message_type: str, data: Dict[str, Any]) -> None:
        """Broadcast a message to all connected clients."""
        if not self._connections:
            return

        payload = json.dumps(
            {
                "type": message_type,
                "data": data,
                "timestamp": datetime.now().isoformat(),
            },
            default=str,
        )

        disconnected: List[WebSocket] = []
        for ws in self._connections:
            try:
                await ws.send_text(payload)
            except Exception:
                disconnected.append(ws)

        # Clean up broken connections
        for ws in disconnected:
            self.disconnect(ws)

    async def broadcast_sensor_data(self, data: Dict[str, Any]) -> None:
        """Broadcast sensor telemetry data."""
        await self.broadcast("sensor_data", data)

    async def broadcast_device_status(self, data: Dict[str, Any]) -> None:
        """Broadcast device status update."""
        await self.broadcast("device_status", data)

    async def broadcast_detection_result(self, data: Dict[str, Any]) -> None:
        """Broadcast detection result."""
        await self.broadcast("detection_result", data)


# Singleton instance
ws_manager = WebSocketManager()
