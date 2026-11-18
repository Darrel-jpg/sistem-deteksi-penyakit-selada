"""MQTT service for EMQX Cloud communication."""

import json
import logging
import ssl
import threading
import time
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional

from app.config import settings

logger = logging.getLogger(__name__)


class MQTTService:
    """Singleton MQTT service for connecting to EMQX Cloud.

    Handles TLS connections, auto-reconnect, LWT, and message routing.
    Runs gracefully without MQTT if broker host is not configured.
    """

    def __init__(self):
        self._client = None
        self._connected = False
        self._subscriptions: List[str] = []
        self._on_telemetry_callback: Optional[Callable] = None
        self._on_status_callback: Optional[Callable] = None
        self._lock = threading.Lock()

    @property
    def is_configured(self) -> bool:
        """Whether MQTT broker is configured."""
        return settings.mqtt_configured

    @property
    def is_connected(self) -> bool:
        """Whether the client is connected to the broker."""
        return self._connected

    @property
    def subscriptions(self) -> List[str]:
        """Active topic subscriptions."""
        return list(self._subscriptions)

    def set_telemetry_callback(self, callback: Callable) -> None:
        """Set callback for incoming telemetry messages."""
        self._on_telemetry_callback = callback

    def set_status_callback(self, callback: Callable) -> None:
        """Set callback for incoming device status messages."""
        self._on_status_callback = callback

    def connect(self) -> None:
        """Connect to the MQTT broker.

        Does nothing if MQTT is not configured.
        """
        if not self.is_configured:
            logger.info("MQTT broker not configured. Running without MQTT.")
            return

        try:
            import paho.mqtt.client as paho_mqtt

            self._client = paho_mqtt.Client(
                paho_mqtt.CallbackAPIVersion.VERSION2,
                client_id=settings.MQTT_CLIENT_ID,
                protocol=paho_mqtt.MQTTv5,
            )

            # Set credentials
            if settings.MQTT_USERNAME:
                self._client.username_pw_set(
                    settings.MQTT_USERNAME, settings.MQTT_PASSWORD
                )

            # TLS setup
            if settings.MQTT_USE_TLS:
                self._client.tls_set(
                    cert_reqs=ssl.CERT_REQUIRED,
                    tls_version=ssl.PROTOCOL_TLS_CLIENT,
                )

            # LWT (Last Will and Testament) for offline notification
            lwt_topic = f"{settings.MQTT_TOPIC_PREFIX}/backend/status"
            lwt_payload = json.dumps(
                {"status": "offline", "timestamp": datetime.now().isoformat()}
            )
            self._client.will_set(lwt_topic, lwt_payload, qos=1, retain=True)

            # Callbacks
            self._client.on_connect = self._on_connect
            self._client.on_disconnect = self._on_disconnect
            self._client.on_message = self._on_message

            # Enable auto-reconnect
            self._client.reconnect_delay_set(min_delay=1, max_delay=60)

            # Connect
            logger.info(
                "Connecting to MQTT broker at %s:%d (TLS=%s)...",
                settings.MQTT_BROKER_HOST,
                settings.MQTT_BROKER_PORT,
                settings.MQTT_USE_TLS,
            )
            self._client.connect(
                settings.MQTT_BROKER_HOST,
                settings.MQTT_BROKER_PORT,
                keepalive=60,
            )

            # Start network loop in a background thread
            self._client.loop_start()

        except Exception as e:
            logger.error("Failed to connect to MQTT broker: %s", e)
            self._connected = False

    def _on_connect(self, client, userdata, flags, reason_code, properties=None):
        """Callback when connected to broker."""
        if reason_code == 0:
            self._connected = True
            logger.info("Connected to MQTT broker successfully.")

            # Subscribe to wildcard topics
            prefix = settings.MQTT_TOPIC_PREFIX
            topics = [
                (f"{prefix}/+/telemetry", 1),
                (f"{prefix}/+/status", 1),
            ]
            for topic, qos in topics:
                client.subscribe(topic, qos=qos)
                self._subscriptions.append(topic)
                logger.info("Subscribed to: %s", topic)

            # Publish online status
            status_topic = f"{prefix}/backend/status"
            status_payload = json.dumps(
                {"status": "online", "timestamp": datetime.now().isoformat()}
            )
            client.publish(status_topic, status_payload, qos=1, retain=True)
        else:
            self._connected = False
            logger.error("MQTT connection failed with reason code: %s", reason_code)

    def _on_disconnect(self, client, userdata, flags, reason_code, properties=None):
        """Callback when disconnected from broker."""
        self._connected = False
        self._subscriptions.clear()
        if reason_code != 0:
            logger.warning(
                "Unexpected MQTT disconnection (rc=%s). Auto-reconnect enabled.",
                reason_code,
            )
        else:
            logger.info("Disconnected from MQTT broker.")

    def _on_message(self, client, userdata, msg):
        """Callback when a message is received."""
        try:
            topic = msg.topic
            payload_str = msg.payload.decode("utf-8")

            # Validate JSON
            try:
                payload = json.loads(payload_str)
            except json.JSONDecodeError:
                logger.warning("Invalid JSON on topic %s: %s", topic, payload_str[:200])
                return

            # Route message based on topic
            parts = topic.split("/")
            if len(parts) >= 3:
                device_id = parts[-2]
                msg_type = parts[-1]

                if msg_type == "telemetry" and self._on_telemetry_callback:
                    self._on_telemetry_callback(device_id, payload)
                elif msg_type == "status" and self._on_status_callback:
                    self._on_status_callback(device_id, payload)

        except Exception as e:
            logger.error("Error processing MQTT message: %s", e)

    def publish(self, topic: str, payload: Dict[str, Any], qos: int = 1) -> bool:
        """Publish a message to a topic.

        Args:
            topic: MQTT topic.
            payload: Dict to serialize as JSON.
            qos: Quality of Service level.

        Returns:
            True if published successfully, False otherwise.
        """
        if not self.is_configured or not self._connected or self._client is None:
            logger.debug("Cannot publish: MQTT not connected.")
            return False

        try:
            payload_str = json.dumps(payload, default=str)
            result = self._client.publish(topic, payload_str, qos=qos)
            return result.rc == 0
        except Exception as e:
            logger.error("Failed to publish to %s: %s", topic, e)
            return False

    def publish_detection(
        self, device_id: str, detection_data: Dict[str, Any]
    ) -> bool:
        """Publish a detection result to the device's detection topic.

        Args:
            device_id: Device identifier.
            detection_data: Detection result data.

        Returns:
            True if published successfully.
        """
        topic = f"{settings.MQTT_TOPIC_PREFIX}/{device_id}/detection"
        return self.publish(topic, detection_data)

    def disconnect(self) -> None:
        """Gracefully disconnect from the MQTT broker."""
        if self._client is not None:
            try:
                # Publish offline status before disconnecting
                if self._connected:
                    status_topic = f"{settings.MQTT_TOPIC_PREFIX}/backend/status"
                    status_payload = json.dumps(
                        {
                            "status": "offline",
                            "timestamp": datetime.now().isoformat(),
                        }
                    )
                    self._client.publish(status_topic, status_payload, qos=1, retain=True)

                self._client.loop_stop()
                self._client.disconnect()
                logger.info("MQTT client disconnected gracefully.")
            except Exception as e:
                logger.warning("Error during MQTT disconnect: %s", e)
            finally:
                self._connected = False
                self._subscriptions.clear()

    def get_status(self) -> Dict[str, Any]:
        """Get current MQTT connection status."""
        return {
            "configured": self.is_configured,
            "connected": self._connected,
            "broker_host": settings.MQTT_BROKER_HOST if self.is_configured else None,
            "broker_port": settings.MQTT_BROKER_PORT if self.is_configured else None,
            "client_id": settings.MQTT_CLIENT_ID if self.is_configured else None,
            "topic_prefix": settings.MQTT_TOPIC_PREFIX if self.is_configured else None,
            "subscriptions": list(self._subscriptions),
        }


# Singleton instance
mqtt_service = MQTTService()
