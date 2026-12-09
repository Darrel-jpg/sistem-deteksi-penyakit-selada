#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include "esp_camera.h"
#include <DHT.h>
#include <time.h>
#include <math.h>

// KONFIGURASI WIFI
const char* ssid     = "AGATHON";
const char* password = "00000000";

// KONFIGURASI BACKEND
const char* BACKEND_IP    = "192.168.137.1";
const int   BACKEND_PORT  = 8000;
const char* CAM_DEVICE_ID = "esp32-cam-01";

// KONFIGURASI MQTT EMQX CLOUD
const char* MQTT_BROKER       = "pd178ddd.ala.asia-southeast1.emqxsl.com";
const int   MQTT_PORT         = 8883;
const char* MQTT_USERNAME     = "darrel";
const char* MQTT_PASSWORD     = "darrel";
const char* MQTT_CLIENT_ID    = "esp32-sensor-01";
const char* MQTT_TOPIC_PREFIX = "lettuce";

// KONFIGURASI SENSOR
#define SOIL_PIN 14
#define DHT_PIN 42
#define DHT_TYPE DHT22

DHT dht(DHT_PIN, DHT_TYPE);

const int SOIL_DRY = 3200;
const int SOIL_WET = 1400;

#define CAM_PWDN -1
#define CAM_RESET -1
#define CAM_XCLK 15
#define CAM_SIOD 4
#define CAM_SIOC 5

#define CAM_D0 11
#define CAM_D1 9
#define CAM_D2 8
#define CAM_D3 10
#define CAM_D4 12
#define CAM_D5 18
#define CAM_D6 17
#define CAM_D7 16

#define CAM_VSYNC 6
#define CAM_HREF 7
#define CAM_PCLK 13

// KONFIGURASI INTERVAL (ms)
const unsigned long intervalSensor    = 3000;    // Baca sensor lokal tiap 3 detik
const unsigned long intervalTelemetri = 30000;   // Kirim data sensor ke sistem tiap 30 detik
const unsigned long intervalDeteksi   = 300000;  // Deteksi foto otomatis tiap 5 menit
const unsigned long intervalWifiRetry = 10000;
const unsigned long intervalMqttRetry = 30000;

// NTP WAKTU
const char* NTP_SERVER      = "pool.ntp.org";
const long  GMT_OFFSET_SEC  = 25200;
const int   DAYLIGHT_OFFSET = 0;

// WEB SERVER & MQTT CLIENT
WebServer server(80);
WiFiClientSecure mqttSecureClient;
PubSubClient mqttClient(mqttSecureClient);

char topicTelemetry[100];
char topicStatus[100];

// DATA SENSOR & STATUS
float suhu            = NAN;
float kelembapanUdara = NAN;
int   soilRaw         = 0;
int   kelembapanTanah = 0;

bool kameraSiap       = false;
bool ntpSynced        = false;
bool modeAP           = false;

unsigned long waktuTerakhir          = 0;
unsigned long waktuTelemetriTerakhir = 0;
unsigned long waktuDeteksiTerakhir   = 0;
unsigned long waktuWifiTerakhir      = 0;
unsigned long waktuMqttTerakhir      = 0;
unsigned long waktuStreamCapture     = 0;

// HELPER TIMESTAMP ISO 8601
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

void syncNTP() {
  configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
  struct tm timeinfo;
  if (getLocalTime(&timeinfo, 3000)) {
    ntpSynced = true;
    Serial.printf("[OK] Waktu NTP tersinkronisasi: %04d-%02d-%02d %02d:%02d:%02d\n",
                  timeinfo.tm_year + 1900, timeinfo.tm_mon + 1, timeinfo.tm_mday,
                  timeinfo.tm_hour, timeinfo.tm_min, timeinfo.tm_sec);
  }
}

// MEMBACA SENSOR
void bacaSensor() {
  // Membaca Soil Moisture pada SOIL_PIN (GPIO 14)
  long total = 0;
  int validSamples = 0;

  for (int i = 0; i < 10; i++) {
    int val = analogRead(SOIL_PIN);
    if (val >= 0) {
      total += val;
      validSamples++;
    }
    delay(2);
  }

  if (validSamples > 0) {
    soilRaw = total / validSamples;
  }

  kelembapanTanah = map(soilRaw, SOIL_DRY, SOIL_WET, 0, 100);
  kelembapanTanah = constrain(kelembapanTanah, 0, 100);

  // Membaca DHT22 pada DHT_PIN (GPIO 42)
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (!isnan(t) && !isnan(h)) {
    suhu = t;
    kelembapanUdara = h;
  }

  Serial.println();
  Serial.println("===== DATA TANAMAN =====");
  Serial.print("Soil Raw        : ");
  Serial.println(soilRaw);
  Serial.print("Kelembapan Tanah: ");
  Serial.print(kelembapanTanah);
  Serial.println(" %");

  if (isnan(suhu) || isnan(kelembapanUdara)) {
    Serial.println("DHT22 gagal dibaca!");
  } else {
    Serial.print("Suhu Udara      : ");
    Serial.print(suhu, 1);
    Serial.println(" C");
    Serial.print("Kelembapan Udara: ");
    Serial.print(kelembapanUdara, 1);
    Serial.println(" %");
  }
}

// INISIALISASI KAMERA
bool mulaiKamera() {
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

  config.pin_xclk = CAM_XCLK;
  config.pin_pclk = CAM_PCLK;
  config.pin_vsync = CAM_VSYNC;
  config.pin_href = CAM_HREF;

  config.pin_sccb_sda = CAM_SIOD;
  config.pin_sccb_scl = CAM_SIOC;

  config.pin_pwdn  = CAM_PWDN;
  config.pin_reset = CAM_RESET;

  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;

  config.frame_size   = FRAMESIZE_VGA;
  config.jpeg_quality = 12;
  config.fb_count     = 1;

  config.grab_mode = CAMERA_GRAB_WHEN_EMPTY;

  if (psramFound()) {
    config.fb_location = CAMERA_FB_IN_PSRAM;
  } else {
    config.fb_location = CAMERA_FB_IN_DRAM;
    config.frame_size  = FRAMESIZE_QVGA;
  }

  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("Kamera gagal! Error: 0x%x\n", err);
    return false;
  }

  Serial.println("Kamera berhasil!");
  return true;
}

// KONEKSI MQTT EMQX CLOUD & FALLBACK HTTP
bool connectMQTT() {
  if (modeAP || WiFi.status() != WL_CONNECTED) return false;

  Serial.printf("[INFO] Menghubungkan ke EMQX Cloud (%s:%d)...\n", MQTT_BROKER, MQTT_PORT);

  String lwtPayload = "{\"device_id\":\"" + String(MQTT_CLIENT_ID) + "\",\"status\":\"offline\"}";

  bool connected = mqttClient.connect(
    MQTT_CLIENT_ID,
    MQTT_USERNAME,
    MQTT_PASSWORD,
    topicStatus,
    1,
    true,
    lwtPayload.c_str()
  );

  if (connected) {
    Serial.println("[OK] Terhubung ke EMQX Cloud!");
    String onlinePayload = "{\"device_id\":\"" + String(MQTT_CLIENT_ID) +
                           "\",\"status\":\"online\",\"ip\":\"" + WiFi.localIP().toString() + "\"}";
    mqttClient.publish(topicStatus, onlinePayload.c_str(), true);
    return true;
  }

  Serial.printf("[WARN] EMQX belum terjangkau (state=%d), menggunakan jalur lokal ke Backend.\n",
                mqttClient.state());
  return false;
}

bool kirimTelemetriHTTP(bool simpanReading) {
  if (modeAP || WiFi.status() != WL_CONNECTED) return false;

  String url = "http://" + String(BACKEND_IP) + ":" + String(BACKEND_PORT) + "/api/monitoring/telemetry";

  String payload = "{";
  payload += "\"device_id\":\"" + String(MQTT_CLIENT_ID) + "\",";
  payload += "\"cam_device_id\":\"" + String(CAM_DEVICE_ID) + "\",";
  payload += "\"temperature_c\":" + (isnan(suhu) ? String("null") : String(suhu, 1)) + ",";
  payload += "\"humidity_pct\":" + (isnan(kelembapanUdara) ? String("null") : String(kelembapanUdara, 1)) + ",";
  payload += "\"soil_moisture_raw\":" + String(soilRaw) + ",";
  payload += "\"ip_address\":\"" + WiFi.localIP().toString() + "\",";
  payload += "\"save_reading\":" + String(simpanReading ? "true" : "false");
  payload += "}";

  WiFiClient plainClient;
  HTTPClient http;
  if (!http.begin(plainClient, url)) return false;
  http.setConnectTimeout(2500);
  http.setTimeout(3500);
  http.addHeader("Content-Type", "application/json");

  int code = http.POST(payload);
  http.end();

  if (code == 200 || code == 201) {
    if (simpanReading) {
      Serial.printf("[OK] Telemetri sensor terkirim ke Backend lokal (%s)\n", url.c_str());
    } else {
      Serial.printf("[OK] IP ESP32 (%s) terdaftar ke Backend untuk Live Camera\n",
                    WiFi.localIP().toString().c_str());
    }
    return true;
  }
  return false;
}

void kirimTelemetriSistem() {
  if (modeAP || WiFi.status() != WL_CONNECTED) return;

  bacaSensor();

  if (mqttClient.connected()) {
    char timestamp[30];
    getISO8601Timestamp(timestamp, sizeof(timestamp));

    String payload = "{";
    payload += "\"device_id\":\"" + String(MQTT_CLIENT_ID) + "\",";
    payload += "\"temperature_c\":" + (isnan(suhu) ? String("null") : String(suhu, 1)) + ",";
    payload += "\"humidity_pct\":" + (isnan(kelembapanUdara) ? String("null") : String(kelembapanUdara, 1)) + ",";
    payload += "\"soil_moisture_raw\":" + String(soilRaw) + ",";
    payload += "\"timestamp\":\"" + String(timestamp) + "\"";
    payload += "}";

    if (mqttClient.publish(topicTelemetry, payload.c_str())) {
      Serial.printf("[OK] Telemetri terkirim ke EMQX (%s)\n", topicTelemetry);
      kirimTelemetriHTTP(false);
      return;
    }
  }

  if (!kirimTelemetriHTTP(true)) {
    Serial.printf("[WARN] Gagal mengirim telemetri ke Backend http://%s:%d\n", BACKEND_IP, BACKEND_PORT);
  }
}

// UPLOAD FOTO KE BACKEND FASTAPI (YOLOv12)
String kirimFotoKeBackend() {
  if (!kameraSiap) return "Kamera belum siap.";
  if (modeAP || WiFi.status() != WL_CONNECTED) return "WiFi belum terhubung.";

  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb) {
    Serial.println("[ERROR] Gagal mengambil gambar dari kamera.");
    return "Gagal mengambil gambar.";
  }

  if (fb->len < 100) {
    esp_camera_fb_return(fb);
    return "Ukuran gambar tidak valid.";
  }

  String url = "http://" + String(BACKEND_IP) + ":" + String(BACKEND_PORT) +
               "/api/detections/predict?device_id=" + String(CAM_DEVICE_ID);

  String boundary  = "----ESP32S3Boundary";
  String bodyStart = "--" + boundary + "\r\n";
  bodyStart += "Content-Disposition: form-data; name=\"file\"; filename=\"capture.jpg\"\r\n";
  bodyStart += "Content-Type: image/jpeg\r\n\r\n";
  String bodyEnd = "\r\n--" + boundary + "--\r\n";

  size_t totalLen  = bodyStart.length() + fb->len + bodyEnd.length();
  uint8_t* payload = (uint8_t*)(psramFound() ? ps_malloc(totalLen) : malloc(totalLen));
  if (!payload) {
    esp_camera_fb_return(fb);
    return "Gagal alokasi memori foto.";
  }

  size_t offset = 0;
  memcpy(payload + offset, bodyStart.c_str(), bodyStart.length());
  offset += bodyStart.length();
  memcpy(payload + offset, fb->buf, fb->len);
  offset += fb->len;
  memcpy(payload + offset, bodyEnd.c_str(), bodyEnd.length());

  size_t fotoSize = fb->len;
  esp_camera_fb_return(fb);

  WiFiClient plainClient;
  HTTPClient http;
  http.begin(plainClient, url);
  http.setTimeout(20000);
  http.addHeader("Content-Type", "multipart/form-data; boundary=" + boundary);
  http.addHeader("X-Device-ID", CAM_DEVICE_ID);

  Serial.printf("[INFO] Mengirim foto (%u bytes) ke %s\n", (unsigned int)fotoSize, url.c_str());
  int httpCode = http.POST(payload, totalLen);
  free(payload);

  if (httpCode == 200 || httpCode == 201) {
    String resp = http.getString();
    http.end();
    Serial.println("[OK] Foto berhasil dianalisis oleh Backend YOLOv12!");
    return resp;
  }

  String err = (httpCode > 0)
                 ? ("HTTP " + String(httpCode) + ": " + http.getString())
                 : ("Koneksi gagal: " + http.errorToString(httpCode));
  http.end();
  Serial.printf("[WARN] Upload foto gagal: %s\n", err.c_str());
  return err;
}

// ENDPOINT WEB SERVER LOKAL ESP32
void handleStatus() {
  if (millis() - waktuTerakhir > 1500) {
    bacaSensor();
    waktuTerakhir = millis();
  }
  String json = "{";
  json += "\"suhu\":" + (isnan(suhu) ? String("null") : String(suhu, 1));
  json += ",\"kelembapan_udara\":" + (isnan(kelembapanUdara) ? String("null") : String(kelembapanUdara, 1));
  json += ",\"soil_raw\":" + String(soilRaw);
  json += ",\"kelembapan_tanah\":" + String(kelembapanTanah);
  json += ",\"mqtt_connected\":" + String(mqttClient.connected() ? "true" : "false");
  json += "}";

  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(200, "application/json", json);
}

void handleCapture() {
  if (!kameraSiap) {
    server.send(503, "text/plain", "Kamera belum siap");
    return;
  }

  waktuStreamCapture = millis();

  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb) {
    server.send(503, "text/plain", "Gagal mengambil gambar");
    return;
  }

  server.sendHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.setContentLength(fb->len);
  server.send(200, "image/jpeg", "");

  WiFiClient client = server.client();
  client.setNoDelay(true);

  size_t offset = 0;
  while (offset < fb->len && client.connected()) {
    size_t ukuran   = min((size_t)4096, fb->len - offset);
    size_t terkirim = client.write(fb->buf + offset, ukuran);
    if (terkirim == 0) break;
    offset += terkirim;
  }

  esp_camera_fb_return(fb);
}

void handleDetect() {
  String hasil = kirimFotoKeBackend();
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(200, "application/json", hasil);
}

// KONEKSI WIFI
void mulaiWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);

  Serial.print("Menghubungkan WiFi");

  unsigned long mulai = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - mulai < 20000) {
    delay(500);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    modeAP = false;
    Serial.println();
    Serial.println("WiFi terhubung!");
    Serial.print("Alamat IP ESP32 : ");
    Serial.println(WiFi.localIP());
    Serial.printf("Target Backend  : http://%s:%d\n", BACKEND_IP, BACKEND_PORT);
    syncNTP();
  } else {
    modeAP = true;
    Serial.println();
    Serial.println("WiFi gagal, membuat hotspot.");
    WiFi.mode(WIFI_AP);
    WiFi.softAP("SmartPlant-ESP32", "tanaman123");
    Serial.print("IP Hotspot: ");
    Serial.println(WiFi.softAPIP());
  }
}

// SETUP
void setup() {
  Serial.begin(115200);
  delay(1000);

  Serial.println();
  Serial.println("==========================================");
  Serial.println("  SMART PLANT MONITORING & DETEKSI YOLO");
  Serial.println("==========================================");

  snprintf(topicTelemetry, sizeof(topicTelemetry), "%s/%s/telemetry", MQTT_TOPIC_PREFIX, MQTT_CLIENT_ID);
  snprintf(topicStatus, sizeof(topicStatus), "%s/%s/status", MQTT_TOPIC_PREFIX, MQTT_CLIENT_ID);

  pinMode(SOIL_PIN, INPUT);
  analogReadResolution(12);
  analogSetPinAttenuation(SOIL_PIN, ADC_11db);

  dht.begin();

  kameraSiap = mulaiKamera();
  if (!kameraSiap) {
    Serial.println("Periksa konfigurasi pin kamera & aktifkan OPI PSRAM di Arduino IDE.");
  }

  mulaiWiFi();

  // Konfigurasi MQTT TLS dengan timeout singkat (3 detik)
  mqttSecureClient.setInsecure();
  mqttSecureClient.setTimeout(3);
  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
  mqttClient.setBufferSize(512);
  mqttClient.setSocketTimeout(3);

  if (!modeAP && WiFi.status() == WL_CONNECTED) {
    connectMQTT();
  }

  server.on("/", HTTP_GET, []() {
    server.send_P(200, "text/html", halamanWeb);
  });
  server.on("/status", HTTP_GET, handleStatus);
  server.on("/capture", HTTP_GET, handleCapture);
  server.on("/detect", HTTP_GET, handleDetect);
  server.begin();

  Serial.println("Web server aktif!");

  // Kirim pembacaan sensor & daftarkan IP ke Backend saat baru menyala
  kirimTelemetriSistem();

  unsigned long now      = millis();
  waktuTerakhir          = now;
  waktuTelemetriTerakhir = now;
  waktuDeteksiTerakhir   = now;
  waktuWifiTerakhir      = now;
  waktuMqttTerakhir      = now;
}

// LOOP UTAMA
void loop() {
  server.handleClient();
  unsigned long sekarang = millis();

  bool sedangLiveStream = (waktuStreamCapture != 0) && (sekarang - waktuStreamCapture < 2500);

  if (!modeAP && WiFi.status() != WL_CONNECTED) {
    if (sekarang - waktuWifiTerakhir >= intervalWifiRetry) {
      waktuWifiTerakhir = sekarang;
      Serial.println("[WARN] WiFi terputus, mencoba reconnect...");
      WiFi.disconnect();
      WiFi.begin(ssid, password);
    }
    return;
  }

  if (mqttClient.connected()) {
    mqttClient.loop();
  } else if (!modeAP && !sedangLiveStream && (sekarang - waktuMqttTerakhir >= intervalMqttRetry)) {
    waktuMqttTerakhir = sekarang;
    connectMQTT();
  }

  if (!sedangLiveStream && (sekarang - waktuTerakhir >= intervalSensor)) {
    waktuTerakhir = sekarang;
    bacaSensor();
  }

  if (!sedangLiveStream && (sekarang - waktuTelemetriTerakhir >= intervalTelemetri)) {
    waktuTelemetriTerakhir = sekarang;
    kirimTelemetriSistem();
  }

  if (kameraSiap && !sedangLiveStream && intervalDeteksi > 0 &&
      (sekarang - waktuDeteksiTerakhir >= intervalDeteksi)) {
    waktuDeteksiTerakhir = sekarang;
    kirimFotoKeBackend();
  }
}