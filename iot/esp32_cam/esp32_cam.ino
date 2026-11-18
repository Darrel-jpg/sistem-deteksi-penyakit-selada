/*
 * ============================================================
 * Firmware ESP32-CAM - Deteksi Penyakit Daun Selada
 * ============================================================
 * Mengambil foto daun selada secara berkala dan mengirimnya
 * ke backend FastAPI via HTTP POST untuk dianalisis oleh YOLO.
 *
 * Libraries yang dibutuhkan:
 *   - WiFi (built-in ESP32)
 *   - esp_camera (built-in ESP32-CAM)
 *   - HTTPClient (built-in ESP32)
 *
 * Board: AI Thinker ESP32-CAM
 *   Di Arduino IDE: pilih "AI Thinker ESP32-CAM"
 *   atau "ESP32 Wrover Module" dengan PSRAM enabled
 * ============================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include "esp_camera.h"

// ============================================================
// KONFIGURASI - Ubah sesuai kebutuhan Anda
// ============================================================

// --- Konfigurasi WiFi ---
const char* WIFI_SSID     = "SSID_ANDA";       // Ganti dengan SSID WiFi Anda (harus 2.4GHz)
const char* WIFI_PASSWORD = "PASSWORD_ANDA";    // Ganti dengan password WiFi Anda

// --- Konfigurasi Backend ---
// PENTING: Gunakan IP LAN komputer yang menjalankan backend, BUKAN localhost!
// Cara menemukan IP LAN: buka PowerShell, ketik 'ipconfig', cari IPv4 Address
const char* BACKEND_IP   = "192.168.1.100";     // Ganti dengan IP LAN komputer Anda
const int   BACKEND_PORT = 8000;
// URL endpoint prediksi
// Akan dibangun menjadi: http://192.168.1.100:8000/api/detections/predict

// --- Konfigurasi Interval ---
const unsigned long CAPTURE_INTERVAL_MS = 60000;  // Interval pengambilan foto (60 detik)
const unsigned long WIFI_RETRY_MS       = 5000;   // Interval retry koneksi WiFi
const int           MAX_RETRY           = 3;       // Maksimal retry pengiriman foto
const unsigned long RETRY_DELAY_MS      = 2000;    // Delay antar retry

// --- Konfigurasi Device ---
const char* DEVICE_ID = "esp32-cam-01";  // ID unik untuk perangkat ini

// ============================================================
// PIN MAPPING KAMERA - AI Thinker ESP32-CAM (Default)
// ============================================================
// Jika menggunakan board ESP32-CAM lain, ubah pin mapping di bawah ini.
// Contoh board lain: M5Stack Camera, TTGO T-Camera, Freenove ESP32-WROVER

#define PWDN_GPIO_NUM     32
#define RESET_GPIO_NUM    -1
#define XCLK_GPIO_NUM      0
#define SIOD_GPIO_NUM     26
#define SIOC_GPIO_NUM     27

#define Y9_GPIO_NUM       35
#define Y8_GPIO_NUM       34
#define Y7_GPIO_NUM       39
#define Y6_GPIO_NUM       36
#define Y5_GPIO_NUM       21
#define Y4_GPIO_NUM       19
#define Y3_GPIO_NUM       18
#define Y2_GPIO_NUM        5
#define VSYNC_GPIO_NUM    25
#define HREF_GPIO_NUM     23
#define PCLK_GPIO_NUM     22

// LED Flash (built-in pada AI Thinker)
#define FLASH_LED_PIN      4

// ============================================================
// VARIABEL GLOBAL
// ============================================================

unsigned long lastCaptureTime = 0;
unsigned long lastWifiRetry = 0;
char serverUrl[128];  // Buffer untuk URL endpoint
int captureCount = 0;
int successCount = 0;
int failCount = 0;

// ============================================================
// FUNGSI SETUP
// ============================================================

void setup() {
  Serial.begin(115200);
  delay(1000);

  Serial.println();
  Serial.println("============================================");
  Serial.println("  ESP32-CAM - Deteksi Penyakit Selada");
  Serial.println("============================================");
  Serial.println();

  // Bangun URL endpoint
  snprintf(serverUrl, sizeof(serverUrl), "http://%s:%d/api/detections/predict", BACKEND_IP, BACKEND_PORT);
  Serial.printf("[INFO] Backend URL: %s\n", serverUrl);

  // Konfigurasi LED Flash
  pinMode(FLASH_LED_PIN, OUTPUT);
  digitalWrite(FLASH_LED_PIN, LOW);

  // Inisialisasi kamera
  if (!initCamera()) {
    Serial.println("[FATAL] Gagal inisialisasi kamera! Restarting...");
    delay(3000);
    ESP.restart();
  }

  // Koneksi WiFi
  connectWiFi();

  Serial.println();
  Serial.printf("[INFO] Interval capture: %lu detik\n", CAPTURE_INTERVAL_MS / 1000);
  Serial.println("[INFO] Setup selesai, memulai loop utama...");
  Serial.println();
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
    }
    return;  // Jangan lanjut jika WiFi belum tersambung
  }

  // Ambil dan kirim foto secara berkala
  if (now - lastCaptureTime >= CAPTURE_INTERVAL_MS) {
    lastCaptureTime = now;
    captureAndSend();
  }
}

// ============================================================
// FUNGSI INISIALISASI KAMERA
// ============================================================

bool initCamera() {
  Serial.println("[INFO] Menginisialisasi kamera...");

  camera_config_t config;
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer   = LEDC_TIMER_0;
  config.pin_d0       = Y2_GPIO_NUM;
  config.pin_d1       = Y3_GPIO_NUM;
  config.pin_d2       = Y4_GPIO_NUM;
  config.pin_d3       = Y5_GPIO_NUM;
  config.pin_d4       = Y6_GPIO_NUM;
  config.pin_d5       = Y7_GPIO_NUM;
  config.pin_d6       = Y8_GPIO_NUM;
  config.pin_d7       = Y9_GPIO_NUM;
  config.pin_xclk     = XCLK_GPIO_NUM;
  config.pin_pclk     = PCLK_GPIO_NUM;
  config.pin_vsync    = VSYNC_GPIO_NUM;
  config.pin_href     = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn     = PWDN_GPIO_NUM;
  config.pin_reset    = RESET_GPIO_NUM;
  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;
  config.grab_mode    = CAMERA_GRAB_LATEST;

  // Resolusi dan kualitas berdasarkan ketersediaan PSRAM
  if (psramFound()) {
    Serial.println("[INFO] PSRAM ditemukan, menggunakan resolusi tinggi");
    config.frame_size   = FRAMESIZE_XGA;    // 1024x768
    config.jpeg_quality = 10;               // Kualitas tinggi (0-63, lebih rendah = lebih baik)
    config.fb_count     = 2;                // Double buffering
  } else {
    Serial.println("[WARN] PSRAM tidak ditemukan, menggunakan resolusi rendah");
    config.frame_size   = FRAMESIZE_SVGA;   // 800x600
    config.jpeg_quality = 12;
    config.fb_count     = 1;
  }

  // Inisialisasi kamera
  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("[ERROR] Inisialisasi kamera gagal! Error: 0x%x\n", err);
    Serial.println("[INFO] Periksa:");
    Serial.println("  - Pin mapping kamera sesuai dengan board Anda");
    Serial.println("  - Kamera terpasang dengan benar");
    Serial.println("  - Power supply mencukupi (5V, minimal 500mA)");
    return false;
  }

  // Konfigurasi sensor kamera
  sensor_t* sensor = esp_camera_sensor_get();
  if (sensor) {
    sensor->set_brightness(sensor, 0);   // Brightness: -2 sampai 2
    sensor->set_contrast(sensor, 0);     // Contrast: -2 sampai 2
    sensor->set_saturation(sensor, 0);   // Saturation: -2 sampai 2
    sensor->set_whitebal(sensor, 1);     // White balance: 0 = disable, 1 = enable
    sensor->set_awb_gain(sensor, 1);     // AWB gain: 0 = disable, 1 = enable
    sensor->set_exposure_ctrl(sensor, 1); // Exposure control: auto
  }

  Serial.println("[OK] Kamera berhasil diinisialisasi");
  return true;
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
// FUNGSI AMBIL FOTO & KIRIM KE BACKEND
// ============================================================

void captureAndSend() {
  captureCount++;
  Serial.println();
  Serial.printf("=== Capture #%d ===\n", captureCount);

  // Nyalakan flash LED sebentar untuk pencahayaan
  digitalWrite(FLASH_LED_PIN, HIGH);
  delay(200);  // Beri waktu LED menyala penuh

  // Ambil foto
  Serial.println("[INFO] Mengambil foto...");
  camera_fb_t* fb = esp_camera_fb_get();

  // Matikan flash LED
  digitalWrite(FLASH_LED_PIN, LOW);

  if (!fb) {
    Serial.println("[ERROR] Gagal mengambil foto! Kamera mungkin bermasalah.");
    failCount++;
    printStats();
    return;
  }

  Serial.printf("[OK] Foto diambil - Ukuran: %d bytes, Resolusi: %dx%d\n",
                fb->len, fb->width, fb->height);

  // Validasi ukuran foto
  if (fb->len < 100) {
    Serial.println("[ERROR] Foto terlalu kecil, kemungkinan corrupt. Mencoba ulang...");
    esp_camera_fb_return(fb);
    failCount++;
    printStats();
    return;
  }

  // Kirim foto ke backend dengan retry
  bool success = false;
  for (int attempt = 1; attempt <= MAX_RETRY; attempt++) {
    Serial.printf("[INFO] Mengirim foto ke backend (percobaan %d/%d)...\n", attempt, MAX_RETRY);

    if (sendPhoto(fb)) {
      success = true;
      successCount++;
      break;
    }

    if (attempt < MAX_RETRY) {
      Serial.printf("[WARN] Gagal mengirim, retry dalam %lu ms...\n", RETRY_DELAY_MS);
      delay(RETRY_DELAY_MS);
    }
  }

  if (!success) {
    Serial.println("[ERROR] Gagal mengirim foto setelah semua percobaan!");
    failCount++;
  }

  // Kembalikan frame buffer
  esp_camera_fb_return(fb);

  printStats();
  Serial.printf("[INFO] Capture berikutnya dalam %lu detik\n", CAPTURE_INTERVAL_MS / 1000);
}

// ============================================================
// FUNGSI KIRIM FOTO VIA HTTP POST (multipart/form-data)
// ============================================================

bool sendPhoto(camera_fb_t* fb) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[ERROR] WiFi tidak terhubung!");
    return false;
  }

  HTTPClient http;
  http.begin(serverUrl);
  http.setTimeout(15000);  // Timeout 15 detik (inference YOLO bisa lambat)

  // Bangun multipart/form-data secara manual
  String boundary = "----ESP32CAMBoundary";
  String contentType = "multipart/form-data; boundary=" + boundary;
  http.addHeader("Content-Type", contentType);

  // Tambahkan header device_id
  http.addHeader("X-Device-ID", DEVICE_ID);

  // Bangun body multipart
  String bodyStart = "--" + boundary + "\r\n";
  bodyStart += "Content-Disposition: form-data; name=\"file\"; filename=\"capture.jpg\"\r\n";
  bodyStart += "Content-Type: image/jpeg\r\n\r\n";

  String bodyEnd = "\r\n--" + boundary + "--\r\n";

  // Hitung total ukuran
  size_t totalLen = bodyStart.length() + fb->len + bodyEnd.length();

  // Alokasi buffer untuk seluruh body
  uint8_t* payload = (uint8_t*)malloc(totalLen);
  if (!payload) {
    Serial.println("[ERROR] Gagal alokasi memori untuk payload!");
    http.end();
    return false;
  }

  // Salin data ke buffer
  size_t offset = 0;
  memcpy(payload + offset, bodyStart.c_str(), bodyStart.length());
  offset += bodyStart.length();
  memcpy(payload + offset, fb->buf, fb->len);
  offset += fb->len;
  memcpy(payload + offset, bodyEnd.c_str(), bodyEnd.length());

  // Kirim HTTP POST
  Serial.printf("[INFO] Mengirim %d bytes ke %s\n", totalLen, serverUrl);
  int httpCode = http.POST(payload, totalLen);

  // Bebaskan buffer
  free(payload);

  // Proses response
  if (httpCode > 0) {
    Serial.printf("[INFO] HTTP Response Code: %d\n", httpCode);

    if (httpCode == HTTP_CODE_OK || httpCode == 200 || httpCode == 201) {
      String response = http.getString();
      Serial.println("[OK] Deteksi berhasil!");
      Serial.println("[RESULT] Response dari backend:");
      Serial.println(response);

      // Parse dan tampilkan hasil deteksi
      parseDetectionResult(response);

      http.end();
      return true;
    } else {
      Serial.printf("[ERROR] Server merespon dengan kode: %d\n", httpCode);
      String response = http.getString();
      if (response.length() > 0) {
        Serial.printf("[ERROR] Response: %s\n", response.c_str());
      }
    }
  } else {
    Serial.printf("[ERROR] Koneksi HTTP gagal! Error: %s\n", http.errorToString(httpCode).c_str());
    Serial.println("[INFO] Periksa:");
    Serial.printf("  - Backend berjalan di %s:%d\n", BACKEND_IP, BACKEND_PORT);
    Serial.println("  - ESP32-CAM dan laptop di jaringan WiFi yang sama");
    Serial.println("  - Firewall tidak memblokir port backend");
  }

  http.end();
  return false;
}

// ============================================================
// FUNGSI PARSE HASIL DETEKSI
// ============================================================

void parseDetectionResult(String jsonResponse) {
  // Parse JSON response dari backend
  // Format yang diharapkan:
  // {
  //   "id": 1,
  //   "detections": [
  //     {"class_name": "Defisiensi Nitrogen", "confidence": 0.85, "bbox": [x1,y1,x2,y2]}
  //   ],
  //   "image_url": "/storage/detections/xxx.jpg"
  // }

  DynamicJsonDocument doc(2048);
  DeserializationError error = deserializeJson(doc, jsonResponse);

  if (error) {
    Serial.printf("[WARN] Gagal parse JSON response: %s\n", error.c_str());
    return;
  }

  Serial.println();
  Serial.println("--- Hasil Deteksi ---");

  if (doc.containsKey("id")) {
    Serial.printf("  Detection ID : %d\n", doc["id"].as<int>());
  }

  if (doc.containsKey("detections")) {
    JsonArray detections = doc["detections"].as<JsonArray>();
    int count = detections.size();
    Serial.printf("  Jumlah objek : %d\n", count);

    for (int i = 0; i < count; i++) {
      JsonObject det = detections[i];
      const char* className = det["class_name"] | "unknown";
      float confidence = det["confidence"] | 0.0f;
      Serial.printf("  [%d] %s (%.1f%%)\n", i + 1, className, confidence * 100.0);
    }

    if (count == 0) {
      Serial.println("  Tidak ada objek terdeteksi");
    }
  }

  Serial.println("---------------------");
}

// ============================================================
// FUNGSI CETAK STATISTIK
// ============================================================

void printStats() {
  Serial.printf("[STATS] Total: %d | Berhasil: %d | Gagal: %d\n",
                captureCount, successCount, failCount);
}
