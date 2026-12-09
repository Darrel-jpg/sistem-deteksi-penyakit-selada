/**
 * api.js - Klien API REST untuk komunikasi dengan Backend FastAPI
 */

// Tentukan API Base URL: jika dibuka via FastAPI (port 8000), gunakan relative path.
// Jika dibuka via Live Server (port 5500, dll) atau file, arahkan ke http://localhost:8000
const API_BASE = (window.location.port === '8000') 
  ? '' 
  : 'http://localhost:8000';

const api = {
  /**
   * Health check backend & model
   */
  async getHealth() {
    const res = await fetch(`${API_BASE}/api/health`);
    if (!res.ok) throw new Error(`Health check failed: ${res.status}`);
    return await res.json();
  },

  /**
   * Status koneksi MQTT EMQX
   */
  async getMqttStatus() {
    const res = await fetch(`${API_BASE}/api/mqtt/status`);
    if (!res.ok) throw new Error(`MQTT status check failed: ${res.status}`);
    return await res.json();
  },

  /**
   * Upload gambar & jalankan deteksi YOLO
   * @param {File} file 
   * @param {string|null} deviceId 
   */
  async predictImage(file, deviceId = null) {
    const formData = new FormData();
    formData.append('file', file);

    const query = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
    const headers = deviceId ? { 'X-Device-ID': deviceId } : {};

    const res = await fetch(`${API_BASE}/api/detections/predict${query}`, {
      method: 'POST',
      headers,
      body: formData,
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Deteksi gagal (Status: ${res.status})`);
    }

    return await res.json();
  },

  /**
   * Ambil 1 frame foto langsung dari kamera ESP32-CAM melalui backend
   * @param {AbortSignal|null} signal
   */
  async captureFromEsp32(signal = null) {
    const res = await fetch(`${API_BASE}/api/detections/esp32-capture?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      signal,
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Gagal memotret dari ESP32-CAM (Status: ${res.status})`);
    }

    const blob = await res.blob();
    const esp32Ip = res.headers.get('X-ESP32-IP') || '';
    return { blob, esp32Ip };
  },

  /**
   * Ambil riwayat deteksi dengan pagination
   * @param {number} page 
   * @param {number} perPage 
   */
  async getDetections(page = 1, perPage = 10) {
    const res = await fetch(`${API_BASE}/api/detections?page=${page}&per_page=${perPage}`);
    if (!res.ok) throw new Error(`Gagal mengambil riwayat deteksi: ${res.status}`);
    return await res.json();
  },

  /**
   * Ambil detail satu deteksi berdasarkan ID
   * @param {number} id 
   */
  async getDetectionDetail(id) {
    const res = await fetch(`${API_BASE}/api/detections/${id}`);
    if (!res.ok) throw new Error(`Gagal mengambil detail deteksi #${id}`);
    return await res.json();
  },

  /**
   * Hapus satu riwayat deteksi berdasarkan ID
   * @param {number} id
   */
  async deleteDetection(id) {
    const res = await fetch(`${API_BASE}/api/detections/${id}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Gagal menghapus riwayat #${id}`);
    }
    return await res.json();
  },

  /**
   * Hapus seluruh riwayat deteksi
   */
  async deleteAllDetections() {
    const res = await fetch(`${API_BASE}/api/detections`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || 'Gagal menghapus seluruh riwayat deteksi');
    }
    return await res.json();
  },

  /**
   * Ambil data sensor & status perangkat terbaru
   */
  async getLatestMonitoring() {
    const res = await fetch(`${API_BASE}/api/monitoring/latest`);
    if (!res.ok) throw new Error(`Gagal mengambil monitoring terbaru: ${res.status}`);
    return await res.json();
  },

  /**
   * Minta pembacaan sensor terbaru langsung dari ESP32 saat ini juga
   */
  async pollSensorNow() {
    const res = await fetch(`${API_BASE}/api/monitoring/poll-now`, {
      method: 'POST',
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Gagal mengambil data sensor (Status: ${res.status})`);
    }
    return await res.json();
  },

  /**
   * Ambil riwayat sensor berdasarkan rentang waktu
   * @param {string} start ISO string
   * @param {string} end ISO string
   */
  async getSensorHistory(start, end) {
    const url = `${API_BASE}/api/monitoring/history?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Gagal mengambil riwayat sensor: ${res.status}`);
    const data = await res.json();
    return Array.isArray(data) ? data : (data.items || []);
  },

  /**
   * Helper URL gambar statis
   * @param {string} path 
   */
  resolveImageUrl(path) {
    if (!path) return '';
    if (path.startsWith('http://') || path.startsWith('https://')) return path;
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    return `${API_BASE}${cleanPath}`;
  },

  /**
   * Helper parsing tanggal lokal yang konsisten
   * @param {string|Date} dateStr 
   */
  parseDate(dateStr) {
    if (!dateStr) return new Date();
    if (typeof dateStr === 'string') {
      const normalized = dateStr.includes(' ') && !dateStr.includes('T') ? dateStr.replace(' ', 'T') : dateStr;
      const d = new Date(normalized);
      if (!isNaN(d.getTime())) return d;
    }
    return new Date(dateStr);
  },

  /**
   * Helper format tanggal ke string lokal Indonesia
   * @param {string|Date} dateStr 
   * @param {object} options 
   */
  formatDate(dateStr, options = {}) {
    const d = this.parseDate(dateStr);
    return d.toLocaleString('id-ID', options);
  }
};
