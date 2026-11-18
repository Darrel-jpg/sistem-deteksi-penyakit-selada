# 🥬 Sistem Deteksi Penyakit dan Kekurangan Nutrisi Selada

Sistem IoT berbasis **YOLOv12**, **ESP32**, **MQTT EMQX Cloud**, dan **Website** untuk mendeteksi penyakit dan kekurangan nutrisi pada tanaman selada secara real-time.

Sistem ini mengintegrasikan kamera ESP32-CAM untuk pengambilan gambar daun, sensor DHT22 dan soil moisture untuk monitoring lingkungan, serta model deep learning YOLO untuk klasifikasi otomatis kondisi tanaman.

---

## 📐 Arsitektur Sistem

```mermaid
flowchart LR
    subgraph IoT["🔧 Perangkat IoT"]
        CAM["ESP32-CAM\n(Kamera)"]
        SENSOR["ESP32 Sensor\n(DHT22 + Soil)"]
    end

    subgraph Cloud["☁️ EMQX Cloud"]
        BROKER["MQTT Broker\n(TLS 8883)"]
    end

    subgraph Server["💻 Backend"]
        API["FastAPI\nServer"]
        YOLO["YOLOv12\nModel"]
        DB["SQLite\nDatabase"]
    end

    subgraph Client["🌐 Frontend"]
        WEB["React\nWebsite"]
    end

    CAM -- "HTTP POST\n(gambar JPEG)" --> API
    API --> YOLO
    YOLO --> DB
    SENSOR -- "MQTT TLS\n(telemetry)" --> BROKER
    BROKER -- "MQTT\n(subscribe)" --> API
    API -- "MQTT publish\n(hasil deteksi)" --> BROKER
    API -- "WebSocket\n(real-time)" --> WEB
    API -- "REST API" --> WEB
```

### Alur Data

1. **ESP32-CAM** mengambil foto daun selada dan mengirimnya via **HTTP POST** ke backend
2. **Backend FastAPI** menerima gambar, menjalankan inferensi **YOLOv12**, dan menyimpan hasil ke database
3. **ESP32 Sensor** membaca suhu, kelembapan, dan kelembapan tanah, lalu mengirimnya via **MQTT** ke **EMQX Cloud**
4. **Backend** subscribe ke EMQX Cloud untuk menerima data sensor secara real-time
5. **Backend** broadcast data terbaru ke **Website** via **WebSocket**
6. **Website** menampilkan dashboard monitoring, hasil deteksi, dan grafik sensor

---

## 🔍 Kelas Deteksi

| No | Kelas | Deskripsi |
|----|-------|-----------|
| 1 | **Defisiensi Fosfor** | Daun menunjukkan gejala kekurangan unsur fosfor (P) |
| 2 | **Defisiensi Kalium** | Daun menunjukkan gejala kekurangan unsur kalium (K) |
| 3 | **Defisiensi Nitrogen** | Daun menunjukkan gejala kekurangan unsur nitrogen (N) |
| 4 | **Healthy** | Daun dalam kondisi sehat tanpa gejala kekurangan nutrisi |

---

## 📁 Struktur Folder

```
deteksi penyakit/
├── backend/                        # Backend API server
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py                 # FastAPI app, startup events, CORS
│   │   ├── config.py               # Konfigurasi dari .env (Pydantic)
│   │   ├── database.py             # SQLAlchemy + SQLite setup
│   │   ├── api/
│   │   │   ├── health.py           # Endpoint health check & MQTT status
│   │   │   ├── detections.py       # Endpoint prediksi & riwayat deteksi
│   │   │   ├── monitoring.py       # Endpoint data sensor
│   │   │   └── websocket.py        # WebSocket real-time monitoring
│   │   ├── models/
│   │   │   └── db_models.py        # Model database SQLAlchemy
│   │   ├── schemas/
│   │   │   └── schemas.py          # Pydantic schemas request/response
│   │   └── services/
│   │       ├── yolo_service.py     # Inferensi model YOLO
│   │       ├── mqtt_service.py     # Koneksi & handler MQTT
│   │       └── websocket_manager.py # Manajemen koneksi WebSocket
│   ├── storage/
│   │   ├── uploads/                # Gambar asli yang diupload
│   │   └── detections/             # Gambar hasil anotasi deteksi
│   ├── weights/                    # Bobot model YOLO untuk backend
│   │   └── best.pt                 # Model aktif hasil training (5.5 MB)
│   ├── requirements.txt            # Dependensi Python
│   ├── .env                        # Konfigurasi aktif (rahasia, gitignored)
│   └── .env.example                # Template konfigurasi environment
│
├── frontend/                       # Website dashboard (HTML5 + CSS3 + Vanilla JavaScript)
│   ├── css/
│   │   └── style.css               # Styling tema modern emerald green & responsif
│   ├── js/
│   │   ├── api.js                  # Klien HTTP REST API ke FastAPI
│   │   ├── app.js                  # Logika aplikasi, navigasi tab, WebSocket
│   │   ├── detection.js            # Upload foto, inferensi YOLO & visualisasi BBox
│   │   ├── history.js              # Tabel riwayat & modal detail deteksi
│   │   └── monitoring.js           # Grafik interaktif sensor (Chart.js)
│   └── index.html                  # Halaman web utama (SPA tanpa build tool)
│
├── iot/                            # Firmware perangkat IoT
│   ├── esp32_sensor/
│   │   └── esp32_sensor.ino        # Firmware sensor (DHT22 + Soil)
│   └── esp32_cam/
│   │   └── esp32_cam.ino           # Firmware kamera (HTTP POST)
│
├── runs/                           # Arsip hasil training & evaluasi
│   ├── detect/train/weights/
│   │   ├── best.pt                 # Model terbaik arsip training
│   │   └── last.pt                 # Model epoch terakhir
│   └── evaluation/                 # Evaluasi metrik & confusion matrix
│
├── dataset/                        # Dataset gambar training
│   └── data.yaml                   # Konfigurasi dataset YOLO
│
├── docs/                           # Dokumentasi teknis & panduan
│   └── STRUKTUR_DAN_PANDUAN.md
├── train.py                        # Script training model YOLO
├── evaluate.py                     # Script evaluasi model
├── app.py                          # (kosong)
├── .gitignore                      # Daftar file yang diabaikan Git
└── README.md                       # Dokumentasi proyek (file ini)
```

---

## ✅ Prasyarat

Sebelum memulai, pastikan komputer Anda telah terpasang:

| Software | Versi Minimum | Kegunaan |
|----------|--------------|----------|
| **Python** | 3.10+ | Backend FastAPI & Inferensi YOLOv12 |
| **Arduino IDE** | 2.x | Upload firmware ke ESP32 & ESP32-CAM (opsional jika memakai IoT) |
| **Git** | 2.x | Clone repository dari GitHub |

> **Catatan Frontend:** Proyek ini menggunakan **Vanilla HTML5, CSS3, dan JavaScript** tanpa dependensi Node.js / React / build tools. Frontend otomatis disajikan langsung oleh server FastAPI.

---

## 🚀 Cara Menjalankan (Paling Praktis)

Setelah Anda melakukan `git clone`:

### Di Windows:
Cukup **klik dua kali (*double click*) file `run.bat`**, atau jalankan lewat terminal:
```powershell
.\run.bat
```
*(Atau `.\run.ps1` untuk pengguna PowerShell).*

**Skrip `run.bat` akan secara otomatis:**
1. Mendeteksi interpreter Python di sistem Anda (virtualenv `.venv`, perintah `python`, atau `py` launcher).
2. Membuat file konfigurasi `backend/.env` secara otomatis dari `.env.example`.
3. Memeriksa dan memasang paket-paket yang dibutuhkan (`pip install -r backend/requirements.txt`) jika belum terpasang.
4. Menjalankan server dan menyajikan antarmuka web di **`http://localhost:8000`**.

---

### Cara Manual (Alternatif / Linux / Mac):
1. **Masuk ke folder backend:**
   ```bash
   cd backend
   ```
2. **Buat file `.env`:**
   ```bash
   cp .env.example .env
   ```
3. **Pasang dependensi Python:**
   ```bash
   pip install -r requirements.txt
   ```
4. **Jalankan server:**
   ```bash
   python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
   ```
5. Buka browser di **`http://localhost:8000`**. Dokumentasi Swagger API tersedia di `http://localhost:8000/docs`.

### 2. Frontend (HTML5 + CSS3 + Vanilla JavaScript)

Website frontend dibuat menggunakan **HTML, CSS, dan JavaScript murni** (tanpa framework, tanpa React, tanpa Node.js build, dan tanpa Laravel) sehingga sangat ringan, transparan, dan sangat mudah dipelajari atau dimodifikasi oleh pemula.

**Cara Membuka Website:**
Website otomatis disajikan langsung oleh Backend FastAPI:
1. Jalankan server backend (langkah 1 di atas).
2. Buka browser dan kunjungi: **`http://localhost:8000`**

*(Opsi Alternatif: Anda juga dapat membuka file `frontend/index.html` menggunakan ekstensi **VS Code Live Server** di `http://127.0.0.1:5500`. File `api.js` sudah diprogram otomatis mendeteksi dan menghubungkan request ke backend `http://localhost:8000`).*

### 3. Firmware ESP32

Lihat bagian [Konfigurasi Firmware ESP32](#-konfigurasi-firmware-esp32) di bawah.

---

## ☁️ Konfigurasi EMQX Cloud

### Langkah 1: Buat Deployment

1. Buka [https://cloud.emqx.com](https://cloud.emqx.com) dan buat akun
2. Buat deployment baru (pilih **Serverless** untuk gratis)
3. Catat informasi koneksi:
   - **Broker Host** — contoh: `xyz.ala.emqxsl.com`
   - **Port TLS** — `8883`

### Langkah 2: Buat Authentication

1. Di dashboard EMQX Cloud, buka menu **Authentication**
2. Tambahkan credentials baru:
   - **Username** — pilih username Anda
   - **Password** — pilih password yang kuat

### Langkah 3: Konfigurasi Backend

Edit file `backend/.env` dan isi informasi EMQX Cloud:

```env
MQTT_BROKER_HOST=xyz.ala.emqxsl.com
MQTT_BROKER_PORT=8883
MQTT_USERNAME=username_anda
MQTT_PASSWORD=password_anda
MQTT_USE_TLS=true
MQTT_TOPIC_PREFIX=lettuce
```

---

## 🔧 Konfigurasi Firmware ESP32

### Persiapan Arduino IDE

1. Tambahkan board ESP32 di Arduino IDE:
   - Buka **File → Preferences**
   - Di **Additional Board Manager URLs**, tambahkan:
     ```
     https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json
     ```
   - Buka **Tools → Board → Boards Manager**, cari "ESP32" dan install

2. Install library yang dibutuhkan via **Tools → Manage Libraries**:

   **Untuk ESP32 Sensor (`esp32_sensor.ino`):**
   | Library | Penulis |
   |---------|---------|
   | PubSubClient | Nick O'Leary |
   | DHT sensor library | Adafruit |
   | ArduinoJson | Benoit Blanchon |

   **Untuk ESP32-CAM (`esp32_cam.ino`):**
   - Tidak perlu library tambahan (semua built-in)

### Konfigurasi ESP32 Sensor

Buka file `iot/esp32_sensor/esp32_sensor.ino` dan ubah konstanta di bagian atas:

```cpp
// --- Konfigurasi WiFi ---
const char* WIFI_SSID     = "NamaWiFiAnda";     // SSID WiFi (harus 2.4GHz)
const char* WIFI_PASSWORD = "PasswordWiFi";       // Password WiFi

// --- Konfigurasi MQTT (EMQX Cloud) ---
const char* MQTT_BROKER   = "xyz.ala.emqxsl.com"; // Host EMQX Cloud
const int   MQTT_PORT     = 8883;                  // Port TLS
const char* MQTT_USERNAME = "username_emqx";       // Username EMQX
const char* MQTT_PASSWORD = "password_emqx";       // Password EMQX

// --- Konfigurasi Pin (ubah jika berbeda) ---
const int DHT_PIN           = 4;    // GPIO untuk DHT22
const int SOIL_MOISTURE_PIN = 34;   // GPIO untuk soil moisture
```

Upload dengan board **"ESP32 Dev Module"**.

### Konfigurasi ESP32-CAM

Buka file `iot/esp32_cam/esp32_cam.ino` dan ubah konstanta di bagian atas:

```cpp
// --- Konfigurasi WiFi ---
const char* WIFI_SSID     = "NamaWiFiAnda";
const char* WIFI_PASSWORD = "PasswordWiFi";

// --- Konfigurasi Backend ---
const char* BACKEND_IP   = "192.168.1.100";  // IP LAN komputer Anda
const int   BACKEND_PORT = 8000;
```

**Cara menemukan IP LAN komputer:**

```powershell
ipconfig
# Cari "IPv4 Address" di adapter WiFi yang aktif
# Contoh output: IPv4 Address. . . . . . . . . . . : 192.168.1.100
```

> ⚠️ **Penting:** Pastikan laptop/komputer dan ESP32 terhubung ke **jaringan WiFi yang sama**. Jangan gunakan `localhost` atau `127.0.0.1` di firmware ESP32.

Upload ESP32-CAM dengan board **"AI Thinker ESP32-CAM"** menggunakan FTDI programmer.

### Mengubah Pin Sensor

Jika wiring berbeda dari default, ubah konstanta pin di bagian atas file `.ino`:

| Sensor | Default Pin | Lokasi di Kode |
|--------|-------------|----------------|
| DHT22 | GPIO 4 | `DHT_PIN` di `esp32_sensor.ino` |
| Soil Moisture | GPIO 34 | `SOIL_MOISTURE_PIN` di `esp32_sensor.ino` |
| Kamera | AI Thinker | Definisi `#define` di `esp32_cam.ino` |

---

## 📡 Daftar Topic MQTT & Format Payload

### Topic MQTT

| Topic | Arah | Deskripsi |
|-------|------|-----------|
| `lettuce/{device_id}/telemetry` | Sensor → EMQX → Backend | Data sensor (suhu, kelembapan, soil) |
| `lettuce/{device_id}/status` | Sensor → EMQX → Backend | Status perangkat (online/offline) |
| `lettuce/{device_id}/detection` | Backend → EMQX | Hasil deteksi penyakit |

### Format Payload

#### Telemetry (dari ESP32 Sensor)

```json
{
  "device_id": "esp32-sensor-01",
  "temperature_c": 28.5,
  "humidity_pct": 75.2,
  "soil_moisture_raw": 1830,
  "timestamp": "2026-11-18T10:30:00Z"
}
```

| Field | Tipe | Deskripsi |
|-------|------|-----------|
| `device_id` | string | ID unik perangkat |
| `temperature_c` | float | Suhu udara dalam Celsius |
| `humidity_pct` | float | Kelembapan udara dalam persen |
| `soil_moisture_raw` | integer | Nilai mentah ADC soil moisture (0-4095) |
| `timestamp` | string | Waktu pengukuran (ISO 8601, UTC) |

#### Status Perangkat

```json
{
  "device_id": "esp32-sensor-01",
  "status": "online",
  "ip": "192.168.1.50"
}
```

#### LWT (Last Will and Testament) — Otomatis saat terputus

```json
{
  "device_id": "esp32-sensor-01",
  "status": "offline"
}
```

#### Hasil Deteksi (dari Backend)

```json
{
  "detection_id": 1,
  "device_id": "esp32-cam-01",
  "timestamp": "2026-11-18T10:30:00Z",
  "detections": [
    {
      "class_name": "Defisiensi Nitrogen",
      "confidence": 0.85,
      "bbox": [120, 50, 380, 310]
    }
  ],
  "image_url": "/storage/detections/det_001.jpg"
}
```

---

## 🧪 Menguji Deteksi Tanpa ESP32

Anda dapat menguji sistem deteksi tanpa perangkat ESP32 fisik:

### Melalui Website

1. Jalankan backend dan frontend
2. Buka website di browser
3. Upload gambar daun selada melalui halaman deteksi
4. Lihat hasil deteksi secara langsung

### Melalui curl (PowerShell)

```powershell
# Kirim gambar untuk dideteksi
curl -X POST -F "file=@gambar_daun.jpg" http://localhost:8000/api/detections/predict
```

### Melalui Swagger UI

1. Buka `http://localhost:8000/docs` di browser
2. Cari endpoint `POST /api/detections/predict`
3. Klik **"Try it out"**
4. Upload file gambar dan klik **"Execute"**

---

## 🔧 Troubleshooting

### Koneksi EMQX Cloud

| Masalah | Solusi |
|---------|--------|
| Connection refused | Periksa host dan port di `.env`. Pastikan port TLS `8883` |
| Authentication failed | Periksa username dan password di EMQX Console |
| Timeout | Periksa koneksi internet, pastikan firewall tidak memblokir port |

### WiFi ESP32

| Masalah | Solusi |
|---------|--------|
| Gagal konek WiFi | Pastikan SSID benar dan jaringan menggunakan **2.4GHz** (bukan 5GHz) |
| WiFi sering terputus | Pastikan sinyal WiFi kuat, dekatkan ESP32 ke router |
| IP tidak muncul | Restart ESP32 dan periksa output Serial Monitor |

### Kamera ESP32-CAM

| Masalah | Solusi |
|---------|--------|
| Camera init failed | Periksa pin mapping sesuai board (AI Thinker default) |
| Foto blur/gelap | Sesuaikan brightness/contrast di konfigurasi sensor |
| Brownout detector triggered | Gunakan power supply 5V dengan arus minimal 500mA |
| Upload gagal | Pastikan GPIO 0 terhubung ke GND saat upload, lalu lepas untuk run |

### Model YOLO

| Masalah | Solusi |
|---------|--------|
| Model not found | Pastikan file `runs/detect/train/weights/best.pt` ada |
| Inference error | Periksa apakah `ultralytics` terinstall: `pip install ultralytics` |
| Confidence rendah | Coba gambar dengan pencahayaan lebih baik dan fokus pada daun |

### WebSocket & Frontend

| Masalah | Solusi |
|---------|--------|
| WebSocket gagal konek | Pastikan backend berjalan dan CORS dikonfigurasi |
| Data sensor tidak muncul | Periksa koneksi MQTT backend ke EMQX Cloud |
| Frontend error | Jalankan `npm install` ulang dan periksa console browser |

### ESP32 Tidak Bisa Mengirim ke Backend

```powershell
# 1. Cek IP LAN komputer Anda
ipconfig
# Cari IPv4 Address di adapter WiFi

# 2. Pastikan backend berjalan dan bisa diakses
curl http://IP_ANDA:8000/api/health

# 3. Pastikan firewall Windows mengizinkan port 8000
# Buka Windows Defender Firewall → Advanced Settings
# Tambahkan Inbound Rule untuk port 8000 (TCP)
```

---

## 📄 Lisensi

Proyek ini dibuat untuk keperluan akademis dan penelitian di bidang IoT dan pertanian.
