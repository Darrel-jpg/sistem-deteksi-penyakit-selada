/*
 * ============================================================
 * Firmware ESP32 Sensor - Monitoring Suhu, Kelembapan & Tanah
 * ============================================================
 * Membaca sensor DHT22 (suhu & kelembapan udara) dan soil moisture
 * via ADC, lalu mengirim data ke MQTT broker (EMQX Cloud) via TLS.
 *
 * Libraries yang dibutuhkan:
 *   - WiFi (built-in ESP32)
 *   - WiFiClientSecure (built-in ESP32)
 *   - PubSubClient oleh Nick O'Leary
 *   - DHT sensor library oleh Adafruit
 *   - ArduinoJson oleh Benoit Blanchon
 *
 * Board: ESP32 DevKit (pilih di Arduino IDE: "ESP32 Dev Module")
 * ============================================================
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <DHT.h>
#include <ArduinoJson.h>
#include <time.h>

// ============================================================
// KONFIGURASI - Ubah sesuai kebutuhan Anda
// ============================================================

// --- Konfigurasi WiFi ---
const char* WIFI_SSID     = "SSID_ANDA";       // Ganti dengan SSID WiFi Anda (harus 2.4GHz)
const char* WIFI_PASSWORD = "PASSWORD_ANDA";    // Ganti dengan password WiFi Anda

// --- Konfigurasi MQTT (EMQX Cloud) ---
const char* MQTT_BROKER   = "broker.emqx.io";  // Ganti dengan host EMQX Cloud Anda
const int   MQTT_PORT     = 8883;               // Port TLS EMQX Cloud
const char* MQTT_USERNAME = "USERNAME_ANDA";     // Ganti dengan username EMQX
const char* MQTT_PASSWORD = "PASSWORD_ANDA";     // Ganti dengan password EMQX
const char* MQTT_CLIENT_ID = "esp32-sensor-01";  // ID unik untuk perangkat ini

// --- Konfigurasi Topic MQTT ---
const char* MQTT_TOPIC_PREFIX = "lettuce";       // Prefix topic MQTT
// Topic akan menjadi: lettuce/esp32-sensor-01/telemetry dan lettuce/esp32-sensor-01/status

// --- Konfigurasi Pin Sensor ---
const int DHT_PIN           = 4;    // GPIO pin untuk sensor DHT22
const int SOIL_MOISTURE_PIN = 34;   // GPIO pin ADC untuk sensor soil moisture

// --- Konfigurasi Interval ---
const unsigned long SEND_INTERVAL_MS = 30000;  // Interval pengiriman data (30 detik)
const unsigned long WIFI_RETRY_MS    = 5000;   // Interval retry koneksi WiFi
const unsigned long MQTT_RETRY_MS    = 5000;   // Interval retry koneksi MQTT

// --- Konfigurasi NTP (untuk timestamp) ---
const char* NTP_SERVER       = "pool.ntp.org";
const long  GMT_OFFSET_SEC   = 25200;  // UTC+7 (WIB) = 7 * 3600
const int   DAYLIGHT_OFFSET  = 0;

// ============================================================
// VARIABEL GLOBAL - Jangan ubah bagian ini
// ============================================================

#define DHT_TYPE DHT22
DHT dht(DHT_PIN, DHT_TYPE);

WiFiClientSecure espClient;
PubSubClient mqttClient(espClient);

unsigned long lastSendTime = 0;
unsigned long lastWifiRetry = 0;
unsigned long lastMqttRetry = 0;
bool ntpSynced = false;

// Buffer untuk topic MQTT
char topicTelemetry[100];
char topicStatus[100];
char topicLWT[100];

// ============================================================
// FUNGSI SETUP
// ============================================================

void setup() {
  Serial.begin(115200);
  delay(1000);

  Serial.println();
  Serial.println("============================================");
  Serial.println("  ESP32 Sensor - Monitoring Selada");
  Serial.println("============================================");
  Serial.println();

  // Bangun string topic MQTT
  snprintf(topicTelemetry, sizeof(topicTelemetry), "%s/%s/telemetry", MQTT_TOPIC_PREFIX, MQTT_CLIENT_ID);
  snprintf(topicStatus, sizeof(topicStatus), "%s/%s/status", MQTT_TOPIC_PREFIX, MQTT_CLIENT_ID);
  snprintf(topicLWT, sizeof(topicLWT), "%s/%s/status", MQTT_TOPIC_PREFIX, MQTT_CLIENT_ID);

  Serial.printf("[INFO] Topic telemetry: %s\n", topicTelemetry);
  Serial.printf("[INFO] Topic status: %s\n", topicStatus);

  // Inisialisasi sensor DHT22
  dht.begin();
  Serial.println("[INFO] Sensor DHT22 diinisialisasi");

  // Konfigurasi ADC untuk soil moisture
  analogReadResolution(12);  // Resolusi 12-bit (0-4095)
  Serial.println("[INFO] ADC soil moisture diinisialisasi");

  // Koneksi WiFi
  connectWiFi();

  // Sinkronisasi waktu via NTP
  if (WiFi.status() == WL_CONNECTED) {
    syncNTP();
  }

  // Konfigurasi MQTT
  // Gunakan TLS tanpa verifikasi sertifikat (untuk kemudahan setup)
  // Untuk produksi, tambahkan root CA certificate EMQX Cloud
  espClient.setInsecure();

  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
  mqttClient.setBufferSize(512);  // Buffer lebih besar untuk JSON payload

  // Koneksi MQTT
  connectMQTT();
}

// ============================================================
// FUNGSI LOOP UTAMA
// ============================================================

void loop() {
  unsigned long now = millis();

  // Periksa koneksi WiFi
  if (WiFi.status() != WL_CONNECTED) {
    if (now - lastWifiRetry >= WIFI_RETRY_MS) {
      lastWifiRetry = now;
      Serial.println("[WARN] WiFi terputus, mencoba reconnect...");
      connectWiFi();
      if (WiFi.status() == WL_CONNECTED && !ntpSynced) {
        syncNTP();
      }
    }
    return;  // Jangan lanjut jika WiFi belum tersambung
  }

  // Periksa koneksi MQTT
  if (!mqttClient.connected()) {
    if (now - lastMqttRetry >= MQTT_RETRY_MS) {
      lastMqttRetry = now;
      connectMQTT();
    }
  } else {
    mqttClient.loop();  // Proses MQTT
  }

  // Kirim data sensor secara berkala
  if (now - lastSendTime >= SEND_INTERVAL_MS) {
    lastSendTime = now;
    readAndSendSensorData();
  }
}

// ============================================================
// FUNGSI KONEKSI WiFi
// ============================================================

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

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println();
    Serial.printf("[OK] WiFi terhubung! IP: %s\n", WiFi.localIP().toString().c_str());
    Serial.printf("[INFO] RSSI: %d dBm\n", WiFi.RSSI());
  } else {
    Serial.println();
    Serial.println("[ERROR] Gagal terhubung ke WiFi!");
    Serial.println("[INFO] Pastikan SSID dan password benar, dan jaringan 2.4GHz");
  }
}

// ============================================================
// FUNGSI SINKRONISASI NTP
// ============================================================

void syncNTP() {
  Serial.println("[INFO] Sinkronisasi waktu via NTP...");
  configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);

  struct tm timeinfo;
  if (getLocalTime(&timeinfo, 10000)) {  // Timeout 10 detik
    Serial.printf("[OK] Waktu tersinkronisasi: %04d-%02d-%02d %02d:%02d:%02d\n",
                  timeinfo.tm_year + 1900, timeinfo.tm_mon + 1, timeinfo.tm_mday,
                  timeinfo.tm_hour, timeinfo.tm_min, timeinfo.tm_sec);
    ntpSynced = true;
  } else {
    Serial.println("[WARN] Gagal sinkronisasi NTP, timestamp mungkin tidak akurat");
  }
}

// ============================================================
// FUNGSI KONEKSI MQTT
// ============================================================

void connectMQTT() {
  Serial.printf("[INFO] Menghubungkan ke MQTT broker: %s:%d\n", MQTT_BROKER, MQTT_PORT);

  // Siapkan pesan LWT (Last Will and Testament)
  StaticJsonDocument<128> lwtDoc;
  lwtDoc["device_id"] = MQTT_CLIENT_ID;
  lwtDoc["status"] = "offline";
  char lwtPayload[128];
  serializeJson(lwtDoc, lwtPayload);

  // Koneksi dengan LWT
  bool connected = mqttClient.connect(
    MQTT_CLIENT_ID,
    MQTT_USERNAME,
    MQTT_PASSWORD,
    topicLWT,       // LWT topic
    1,              // LWT QoS
    true,           // LWT retain
    lwtPayload      // LWT message
  );

  if (connected) {
    Serial.println("[OK] MQTT terhubung!");

    // Kirim status online
    StaticJsonDocument<128> statusDoc;
    statusDoc["device_id"] = MQTT_CLIENT_ID;
    statusDoc["status"] = "online";
    statusDoc["ip"] = WiFi.localIP().toString();
    char statusPayload[128];
    serializeJson(statusDoc, statusPayload);

    mqttClient.publish(topicStatus, statusPayload, true);  // retain = true
    Serial.printf("[INFO] Status online dipublish ke: %s\n", topicStatus);
  } else {
    Serial.printf("[ERROR] Gagal koneksi MQTT! Kode error: %d\n", mqttClient.state());
    Serial.println("[INFO] Periksa broker host, port, username, dan password");
    printMQTTError(mqttClient.state());
  }
}

// ============================================================
// FUNGSI BACA & KIRIM DATA SENSOR
// ============================================================

void readAndSendSensorData() {
  Serial.println();
  Serial.println("--- Membaca Sensor ---");

  // Baca sensor DHT22
  float temperature = dht.readTemperature();
  float humidity = dht.readHumidity();

  // Baca sensor soil moisture (nilai mentah ADC)
  int soilMoistureRaw = analogRead(SOIL_MOISTURE_PIN);

  // Validasi pembacaan DHT22
  if (isnan(temperature) || isnan(humidity)) {
    Serial.println("[ERROR] Gagal membaca sensor DHT22! Periksa koneksi sensor.");
    Serial.println("[INFO] Pastikan pin DHT22 terhubung dengan benar dan ada resistor pull-up 10K");
    return;  // Jangan kirim data NaN
  }

  // Tampilkan pembacaan di Serial
  Serial.printf("[DATA] Suhu       : %.1f °C\n", temperature);
  Serial.printf("[DATA] Kelembapan : %.1f %%\n", humidity);
  Serial.printf("[DATA] Soil Raw   : %d\n", soilMoistureRaw);

  // Dapatkan timestamp ISO 8601
  char timestamp[30];
  getISO8601Timestamp(timestamp, sizeof(timestamp));

  // Bangun JSON payload
  StaticJsonDocument<256> doc;
  doc["device_id"] = MQTT_CLIENT_ID;
  doc["temperature_c"] = round(temperature * 10.0) / 10.0;  // 1 desimal
  doc["humidity_pct"] = round(humidity * 10.0) / 10.0;       // 1 desimal
  doc["soil_moisture_raw"] = soilMoistureRaw;
  doc["timestamp"] = timestamp;

  char payload[256];
  serializeJson(doc, payload);

  // Kirim ke MQTT jika terhubung
  if (mqttClient.connected()) {
    bool success = mqttClient.publish(topicTelemetry, payload);
    if (success) {
      Serial.printf("[OK] Data terkirim ke: %s\n", topicTelemetry);
      Serial.printf("[INFO] Payload: %s\n", payload);
    } else {
      Serial.println("[ERROR] Gagal mengirim data ke MQTT!");
    }
  } else {
    Serial.println("[WARN] MQTT tidak terhubung, data tidak terkirim");
  }

  Serial.printf("[INFO] Pengiriman berikutnya dalam %lu detik\n", SEND_INTERVAL_MS / 1000);
}

// ============================================================
// FUNGSI HELPER - Mendapatkan Timestamp ISO 8601
// ============================================================

void getISO8601Timestamp(char* buffer, size_t bufferSize) {
  struct tm timeinfo;
  if (ntpSynced && getLocalTime(&timeinfo)) {
    // Format: 2026-11-18T10:30:00Z (UTC)
    time_t now = time(nullptr);
    gmtime_r(&now, &timeinfo);  // Konversi ke UTC
    strftime(buffer, bufferSize, "%Y-%m-%dT%H:%M:%SZ", &timeinfo);
  } else {
    // Fallback: gunakan millis sebagai penanda
    snprintf(buffer, bufferSize, "1970-01-01T00:00:00Z");
    Serial.println("[WARN] NTP belum tersinkronisasi, timestamp default digunakan");
  }
}

// ============================================================
// FUNGSI HELPER - Print Error MQTT
// ============================================================

void printMQTTError(int state) {
  switch (state) {
    case -4: Serial.println("  -> MQTT_CONNECTION_TIMEOUT"); break;
    case -3: Serial.println("  -> MQTT_CONNECTION_LOST"); break;
    case -2: Serial.println("  -> MQTT_CONNECT_FAILED"); break;
    case -1: Serial.println("  -> MQTT_DISCONNECTED"); break;
    case  1: Serial.println("  -> MQTT_CONNECT_BAD_PROTOCOL"); break;
    case  2: Serial.println("  -> MQTT_CONNECT_BAD_CLIENT_ID"); break;
    case  3: Serial.println("  -> MQTT_CONNECT_UNAVAILABLE"); break;
    case  4: Serial.println("  -> MQTT_CONNECT_BAD_CREDENTIALS"); break;
    case  5: Serial.println("  -> MQTT_CONNECT_UNAUTHORIZED"); break;
    default: Serial.printf("  -> Kode tidak dikenal: %d\n", state); break;
  }
}
