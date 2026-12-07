#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <DHT.h>
#include <ArduinoJson.h>
#include <time.h>
#include "esp_camera.h"

// Konfigurasi WiFi (harus 2.4GHz) -> netsh wlan show interfaces
const char* WIFI_SSID     = "CHAV DISTRICT";
const char* WIFI_PASSWORD = "chavkecilsemua";

// Konfigurasi Backend FastAPI
const char* BACKEND_IP    = "192.168.110.102"; // ipconfig -> ipv4 address
const int   BACKEND_PORT  = 8000;
const char* CAM_DEVICE_ID = "esp32-cam-01";

// Konfigurasi MQTT EMQX Cloud
const char* MQTT_BROKER       = "pd178ddd.ala.asia-southeast1.emqxsl.com";
const int   MQTT_PORT         = 8883;
const char* MQTT_USERNAME     = "darrel";
const char* MQTT_PASSWORD     = "darrel";
const char* MQTT_CLIENT_ID    = "esp32-sensor-01";
const char* MQTT_TOPIC_PREFIX = "lettuce";

// Konfigurasi Pin Sensor
const int SOIL_MOISTURE_PIN = 1;
const int DHT_PIN           = 2;
#define DHT_TYPE DHT22

// Konfigurasi Interval
const unsigned long SENSOR_INTERVAL_MS  = 30000;  // Kirim data sensor tiap 30 detik
const unsigned long CAPTURE_INTERVAL_MS = 60000;  // Ambil & deteksi foto tiap 60 detik
const unsigned long WIFI_RETRY_MS       = 5000;
const unsigned long MQTT_RETRY_MS       = 5000;
const int           MAX_HTTP_RETRY      = 3;
const unsigned long HTTP_RETRY_DELAY_MS = 2000;

// Konfigurasi NTP
const char* NTP_SERVER      = "pool.ntp.org";
const long  GMT_OFFSET_SEC  = 25200;
const int   DAYLIGHT_OFFSET = 0;

// Pin Kamera Freenove ESP32-S3 WROOM N16R8
#define CAM_PWDN  -1
#define CAM_RESET -1
#define CAM_XCLK  15
#define CAM_SIOD  4
#define CAM_SIOC  5

#define CAM_D0    11
#define CAM_D1    9
#define CAM_D2    8
#define CAM_D3    10
#define CAM_D4    12
#define CAM_D5    18
#define CAM_D6    17
#define CAM_D7    16

#define CAM_VSYNC 6
#define CAM_HREF  7
#define CAM_PCLK  13

// VARIABEL GLOBAL
DHT dht(DHT_PIN, DHT_TYPE);

WiFiClientSecure mqttSecureClient;
PubSubClient mqttClient(mqttSecureClient);

char serverUrl[128];
char topicTelemetry[100];
char topicStatus[100];

unsigned long lastSensorTime  = 0;
unsigned long lastCaptureTime = 0;
unsigned long lastWifiRetry   = 0;
unsigned long lastMqttRetry   = 0;

bool ntpSynced   = false;
bool cameraReady = false;

// DEKLARASI FUNGSI
bool initCamera();
void connectWiFi();
void syncNTP();
void connectMQTT();
void readAndSendSensorData();
void captureAndSendPhoto();
bool sendPhoto(camera_fb_t* fb);
void parseDetectionResult(const String& jsonResponse);
void getISO8601Timestamp(char* buffer, size_t bufferSize);
void printMQTTError(int state);

// SETUP
void setup() {
  Serial.begin(115200);
  delay(1000);

  Serial.println();
  Serial.println("==================================================");
  Serial.println("  ESP32-CAM: Selada Monitoring & Cam");
  Serial.println("==================================================");

  // Bangun URL backend & topic MQTT
  snprintf(serverUrl, sizeof(serverUrl), "http://%s:%d/api/detections/predict", BACKEND_IP, BACKEND_PORT);
  snprintf(topicTelemetry, sizeof(topicTelemetry), "%s/%s/telemetry", MQTT_TOPIC_PREFIX, MQTT_CLIENT_ID);
  snprintf(topicStatus, sizeof(topicStatus), "%s/%s/status", MQTT_TOPIC_PREFIX, MQTT_CLIENT_ID);

  Serial.printf("[INFO] Backend URL     : %s\n", serverUrl);
  Serial.printf("[INFO] Topic Telemetry : %s\n", topicTelemetry);
  Serial.printf("[INFO] Topic Status    : %s\n", topicStatus);

  // Inisialisasi sensor
  dht.begin();
  pinMode(SOIL_MOISTURE_PIN, INPUT);
  analogReadResolution(12);  // 0 - 4095

  // Inisialisasi kamera ESP32-S3
  cameraReady = initCamera();
  if (!cameraReady) {
    Serial.println("[WARN] Kamera gagal diinisialisasi, fitur sensor tetap berjalan.");
  }

  // Koneksi WiFi & NTP
  connectWiFi();
  if (WiFi.status() == WL_CONNECTED) {
    syncNTP();
  }

  // Konfigurasi MQTT TLS
  mqttSecureClient.setInsecure();
  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
  mqttClient.setBufferSize(512);
  connectMQTT();

  // Langsung jalankan pembacaan pertama saat startup (jika siap)
  if (WiFi.status() == WL_CONNECTED) {
    readAndSendSensorData();
    if (cameraReady) {
      captureAndSendPhoto();
    }
  }

  lastSensorTime  = millis();
  lastCaptureTime = millis();
}

// LOOP UTAMA
void loop() {
  unsigned long now = millis();

  // 1. Pastikan WiFi selalu terhubung
  if (WiFi.status() != WL_CONNECTED) {
    if (now - lastWifiRetry >= WIFI_RETRY_MS) {
      lastWifiRetry = now;
      Serial.println("[WARN] WiFi terputus, mencoba reconnect...");
      connectWiFi();
      if (WiFi.status() == WL_CONNECTED && !ntpSynced) {
        syncNTP();
      }
    }
    return;
  }

  // 2. Pastikan MQTT EMQX selalu terhubung
  if (!mqttClient.connected()) {
    if (now - lastMqttRetry >= MQTT_RETRY_MS) {
      lastMqttRetry = now;
      connectMQTT();
    }
  } else {
    mqttClient.loop();
  }

  // 3. Kirim data sensor tiap 30 detik
  if (now - lastSensorTime >= SENSOR_INTERVAL_MS) {
    lastSensorTime = now;
    readAndSendSensorData();
  }

  // 4. Ambil foto & kirim ke backend YOLO tiap 60 detik
  if (cameraReady && (now - lastCaptureTime >= CAPTURE_INTERVAL_MS)) {
    lastCaptureTime = now;
    captureAndSendPhoto();
  }
}

// INISIALISASI KAMERA ESP32-S3
bool initCamera() {
  Serial.println("[INFO] Menginisialisasi kamera ESP32-S3...");

  camera_config_t config = {};
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer   = LEDC_TIMER_0;

  config.pin_d0 = CAM_D0;
  config.pin_d1 = CAM_D1;
  config.pin_d2 = CAM_D2;
  config.pin_d3 = CAM_D3;
  config.pin_d4 = CAM_D4;
  config.pin_d5 = CAM_D5;
  config.pin_d6 = CAM_D6;
  config.pin_d7 = CAM_D7;

  config.pin_xclk     = CAM_XCLK;
  config.pin_pclk     = CAM_PCLK;
  config.pin_vsync    = CAM_VSYNC;
  config.pin_href     = CAM_HREF;
  config.pin_sccb_sda = CAM_SIOD;
  config.pin_sccb_scl = CAM_SIOC;
  config.pin_pwdn     = CAM_PWDN;
  config.pin_reset    = CAM_RESET;

  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;
  config.grab_mode    = CAMERA_GRAB_LATEST;

  if (psramFound()) {
    Serial.println("[INFO] PSRAM terdeteksi -> resolusi VGA, buffer di PSRAM");
    config.fb_location  = CAMERA_FB_IN_PSRAM;
    config.frame_size   = FRAMESIZE_VGA;
    config.jpeg_quality = 10;
    config.fb_count     = 2;
  } else {
    Serial.println("[WARN] PSRAM tidak terdeteksi -> resolusi QVGA, buffer di DRAM");
    config.fb_location  = CAMERA_FB_IN_DRAM;
    config.frame_size   = FRAMESIZE_QVGA;
    config.jpeg_quality = 12;
    config.fb_count     = 1;
  }

  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("[ERROR] Kamera gagal diinisialisasi! Error: 0x%x\n", err);
    return false;
  }

  Serial.println("[OK] Kamera ESP32-S3 siap!");
  return true;
}

// KONEKSI WiFi & NTP
void connectWiFi() {
  Serial.printf("[INFO] Menghubungkan ke WiFi: %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 20) {
    delay(500);
    Serial.print(".");
    attempts++;
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[OK] WiFi terhubung! IP ESP32: %s | RSSI: %d dBm\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
  } else {
    Serial.println("[ERROR] Gagal terhubung ke WiFi! Pastikan WiFi 2.4GHz dan SSID/password benar.");
  }
}

void syncNTP() {
  Serial.println("[INFO] Sinkronisasi waktu NTP...");
  configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);

  struct tm timeinfo;
  if (getLocalTime(&timeinfo, 10000)) {
    Serial.printf("[OK] Waktu NTP: %04d-%02d-%02d %02d:%02d:%02d\n",
                  timeinfo.tm_year + 1900, timeinfo.tm_mon + 1, timeinfo.tm_mday,
                  timeinfo.tm_hour, timeinfo.tm_min, timeinfo.tm_sec);
    ntpSynced = true;
  } else {
    Serial.println("[WARN] Gagal sinkronisasi NTP");
  }
}

// KONEKSI MQTT EMQX CLOUD
void connectMQTT() {
  if (strcmp(MQTT_BROKER, "isi_endpoint_emqx") == 0 || strlen(MQTT_BROKER) == 0) {
    Serial.println("[WARN] MQTT_BROKER belum diisi, melewati koneksi EMQX.");
    return;
  }

  Serial.printf("[INFO] Menghubungkan ke EMQX Cloud: %s:%d...\n", MQTT_BROKER, MQTT_PORT);

  StaticJsonDocument<128> lwtDoc;
  lwtDoc["device_id"] = MQTT_CLIENT_ID;
  lwtDoc["status"]    = "offline";
  char lwtPayload[128];
  serializeJson(lwtDoc, lwtPayload);

  bool connected = mqttClient.connect(
    MQTT_CLIENT_ID,
    MQTT_USERNAME,
    MQTT_PASSWORD,
    topicStatus,
    1,
    true,
    lwtPayload
  );

  if (connected) {
    Serial.println("[OK] Terhubung ke EMQX Cloud!");

    StaticJsonDocument<128> statusDoc;
    statusDoc["device_id"] = MQTT_CLIENT_ID;
    statusDoc["status"]    = "online";
    statusDoc["ip"]        = WiFi.localIP().toString();
    char statusPayload[128];
    serializeJson(statusDoc, statusPayload);

    mqttClient.publish(topicStatus, statusPayload, true);
    Serial.printf("[INFO] Status online dipublish ke: %s\n", topicStatus);
  } else {
    Serial.printf("[ERROR] Gagal konek EMQX! Kode: %d\n", mqttClient.state());
    printMQTTError(mqttClient.state());
  }
}

// BACA SENSOR & PUBLISH KE EMQX
void readAndSendSensorData() {
  Serial.println("\n--- Membaca Sensor ---");

  float temperature     = dht.readTemperature();
  float humidity        = dht.readHumidity();
  int   soilMoistureRaw = analogRead(SOIL_MOISTURE_PIN);

  if (isnan(temperature) || isnan(humidity)) {
    Serial.println("[ERROR] Gagal membaca DHT22! Periksa kabel/pin GPIO 2.");
    return;
  }

  Serial.printf("[DATA] Suhu: %.1f C | Kelembapan: %.1f %% | Soil Raw: %d\n",
                temperature, humidity, soilMoistureRaw);

  char timestamp[30];
  getISO8601Timestamp(timestamp, sizeof(timestamp));

  StaticJsonDocument<256> doc;
  doc["device_id"]         = MQTT_CLIENT_ID;
  doc["temperature_c"]     = round(temperature * 10.0) / 10.0;
  doc["humidity_pct"]      = round(humidity * 10.0) / 10.0;
  doc["soil_moisture_raw"] = soilMoistureRaw;
  doc["timestamp"]         = timestamp;

  char payload[256];
  serializeJson(doc, payload);

  if (mqttClient.connected()) {
    if (mqttClient.publish(topicTelemetry, payload)) {
      Serial.printf("[OK] Telemetri terkirim ke %s\n", topicTelemetry);
    } else {
      Serial.println("[ERROR] Gagal publish telemetri ke MQTT!");
    }
  } else {
    Serial.println("[WARN] MQTT belum terhubung, data sensor belum terkirim.");
  }
}

// AMBIL FOTO & KIRIM KE BACKEND FASTAPI
void captureAndSendPhoto() {
  Serial.println("\n--- Mengambil Foto Daun ---");

  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb) {
    Serial.println("[ERROR] Gagal mengambil frame dari kamera!");
    return;
  }

  Serial.printf("[OK] Foto diambil (%d bytes, %dx%d)\n", fb->len, fb->width, fb->height);

  if (fb->len < 100) {
    Serial.println("[ERROR] Ukuran foto terlalu kecil / corrupt.");
    esp_camera_fb_return(fb);
    return;
  }

  bool success = false;
  for (int attempt = 1; attempt <= MAX_HTTP_RETRY; attempt++) {
    Serial.printf("[INFO] Mengirim foto ke backend (percobaan %d/%d)...\n", attempt, MAX_HTTP_RETRY);
    if (sendPhoto(fb)) {
      success = true;
      break;
    }
    if (attempt < MAX_HTTP_RETRY) {
      delay(HTTP_RETRY_DELAY_MS);
    }
  }

  if (!success) {
    Serial.println("[ERROR] Gagal mengirim foto ke backend setelah semua percobaan.");
  }

  esp_camera_fb_return(fb);
}

bool sendPhoto(camera_fb_t* fb) {
  if (WiFi.status() != WL_CONNECTED) return false;

  WiFiClient client;
  HTTPClient http;
  if (!http.begin(client, serverUrl)) {
    Serial.println("[ERROR] Gagal memulai koneksi HTTP ke backend.");
    return false;
  }
  http.setTimeout(15000);

  String boundary    = "----ESP32S3Boundary";
  String contentType = "multipart/form-data; boundary=" + boundary;
  http.addHeader("Content-Type", contentType);
  http.addHeader("X-Device-ID", CAM_DEVICE_ID);

  String bodyStart = "--" + boundary + "\r\n";
  bodyStart += "Content-Disposition: form-data; name=\"file\"; filename=\"capture.jpg\"\r\n";
  bodyStart += "Content-Type: image/jpeg\r\n\r\n";
  String bodyEnd = "\r\n--" + boundary + "--\r\n";

  size_t totalLen = bodyStart.length() + fb->len + bodyEnd.length();
  uint8_t* payload = psramFound() ? (uint8_t*)ps_malloc(totalLen) : (uint8_t*)malloc(totalLen);
  if (!payload) {
    Serial.println("[ERROR] Gagal alokasi memori payload foto!");
    http.end();
    return false;
  }

  size_t offset = 0;
  memcpy(payload + offset, bodyStart.c_str(), bodyStart.length());
  offset += bodyStart.length();
  memcpy(payload + offset, fb->buf, fb->len);
  offset += fb->len;
  memcpy(payload + offset, bodyEnd.c_str(), bodyEnd.length());

  Serial.printf("[INFO] Mengirim %d bytes ke %s\n", (int)totalLen, serverUrl);
  int httpCode = http.POST(payload, totalLen);
  free(payload);

  if (httpCode > 0) {
    Serial.printf("[INFO] HTTP Response Code: %d\n", httpCode);
    if (httpCode == HTTP_CODE_OK || httpCode == 200 || httpCode == 201) {
      String response = http.getString();
      Serial.println("[OK] Foto berhasil dideteksi backend!");
      parseDetectionResult(response);
      http.end();
      return true;
    } else {
      Serial.printf("[ERROR] Backend merespon %d: %s\n", httpCode, http.getString().c_str());
    }
  } else {
    Serial.printf("[ERROR] Koneksi HTTP gagal: %s\n", http.errorToString(httpCode).c_str());
  }

  http.end();
  return false;
}

void parseDetectionResult(const String& jsonResponse) {
  DynamicJsonDocument doc(2048);
  if (deserializeJson(doc, jsonResponse)) {
    Serial.println("[WARN] Gagal parse JSON hasil deteksi.");
    return;
  }

  if (doc.containsKey("detections")) {
    JsonArray detections = doc["detections"].as<JsonArray>();
    Serial.printf("--- Hasil Deteksi (%d objek) ---\n", detections.size());
    for (JsonObject det : detections) {
      const char* cls  = det["class_name"] | "unknown";
      float       conf = det["confidence"] | 0.0f;
      Serial.printf("  - %s (%.1f%%)\n", cls, conf * 100.0f);
    }
  }
}

// HELPER
void getISO8601Timestamp(char* buffer, size_t bufferSize) {
  struct tm timeinfo;
  if (ntpSynced && getLocalTime(&timeinfo)) {
    time_t now = time(nullptr);
    gmtime_r(&now, &timeinfo);
    strftime(buffer, bufferSize, "%Y-%m-%dT%H:%M:%SZ", &timeinfo);
  } else {
    snprintf(buffer, bufferSize, "1970-01-01T00:00:00Z");
  }
}

void printMQTTError(int state) {
  switch (state) {
    case -4: Serial.println("  -> MQTT_CONNECTION_TIMEOUT"); break;
    case -3: Serial.println("  -> MQTT_CONNECTION_LOST"); break;
    case -2: Serial.println("  -> MQTT_CONNECT_FAILED"); break;
    case -1: Serial.println("  -> MQTT_DISCONNECTED"); break;
    case  4: Serial.println("  -> MQTT_CONNECT_BAD_CREDENTIALS"); break;
    case  5: Serial.println("  -> MQTT_CONNECT_UNAUTHORIZED"); break;
    default: Serial.printf("  -> Kode MQTT: %d\n", state); break;
  }
}