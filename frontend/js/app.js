/**
 * app.js - Orkestrator Utama Aplikasi Frontend (HTML, CSS, JS Vanilla)
 * Bright Modern Agricultural Console Theme
 */

let wsConnection = null;
let wsReconnectTimeout = null;

document.addEventListener('DOMContentLoaded', () => {
  initNavigation();
  initWebSocket();
  initHeroQuickDetection();
  initHeroPanZoom();
  initDetectionModule();
  initHistoryModule();
  initMonitoringModule();
  refreshDashboardData();

  // Polling status berkala setiap 30 detik
  setInterval(refreshDashboardData, 30000);
});

/**
 * 1. Navigasi Antar Tab (SPA tanpa reload)
 */
function initNavigation() {
  const navButtons = document.querySelectorAll('.rail-nav-btn, .sidebar-nav .nav-item');
  const menuToggleBtn = document.getElementById('menuToggleBtn');
  const consoleRail = document.getElementById('consoleRail') || document.getElementById('sidebar');
  const sidebarOverlay = document.getElementById('sidebarOverlay');

  navButtons.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const tabId = btn.getAttribute('data-tab');
      if (tabId) {
        switchTab(tabId);
      }

      // Close mobile rail if open
      if (consoleRail && consoleRail.classList.contains('open')) {
        closeMobileRail();
      }
    });
  });

  // Mobile drawer handlers
  if (menuToggleBtn && consoleRail) {
    menuToggleBtn.addEventListener('click', () => {
      consoleRail.classList.toggle('open');
      if (sidebarOverlay) sidebarOverlay.classList.toggle('open');
    });
  }

  if (sidebarOverlay && consoleRail) {
    sidebarOverlay.addEventListener('click', closeMobileRail);
  }

  function closeMobileRail() {
    if (consoleRail) consoleRail.classList.remove('open');
    if (sidebarOverlay) sidebarOverlay.classList.remove('open');
  }

  // Handle URL hash on load
  const hash = window.location.hash.replace('#', '');
  if (hash && ['dashboard', 'deteksi', 'riwayat', 'monitoring'].includes(hash)) {
    switchTab(hash);
  }
}

function switchTab(tabId) {
  // Update nav buttons
  document.querySelectorAll('.rail-nav-btn, .sidebar-nav .nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
  });

  // Update tab panes
  document.querySelectorAll('.tab-pane').forEach(pane => {
    pane.classList.toggle('active', pane.id === tabId);
  });

  // Update topbar title
  const pageTitle = document.getElementById('pageTitle');
  const titles = {
    'dashboard': 'Dashboard Sistem',
    'deteksi': 'Deteksi Penyakit Daun Selada',
    'riwayat': 'Riwayat Deteksi Daun Selada',
    'monitoring': 'Monitoring Lingkungan & Sensor'
  };
  if (pageTitle) pageTitle.textContent = titles[tabId] || 'Dashboard Sistem';

  // Update URL hash
  window.location.hash = `#${tabId}`;

  // Tab specific refreshes
  if (tabId === 'riwayat') {
    if (typeof loadHistoryTable === 'function') loadHistoryTable(1);
  } else if (tabId === 'monitoring') {
    if (typeof loadSensorHistory === 'function') loadSensorHistory(currentMonitoringHours || 24);
  }
}

/**
 * 2. Koneksi WebSocket Realtime
 */
function initWebSocket() {
  const wsStatusDot = document.getElementById('wsStatusDot');
  const wsStatusText = document.getElementById('wsStatusText');

  const isHttps = window.location.protocol === 'https:';
  const wsProtocol = isHttps ? 'wss:' : 'ws:';
  
  // Deteksi host backend (default ke port 8000 jika via dev static server)
  const host = (window.location.port === '8000') 
    ? window.location.host 
    : 'localhost:8000';

  const wsUrl = `${wsProtocol}//${host}/ws/monitoring`;

  if (wsStatusDot) wsStatusDot.className = 'beacon-pulse connecting status-dot connecting';
  if (wsStatusText) wsStatusText.textContent = 'Menghubungkan WS...';

  try {
    wsConnection = new WebSocket(wsUrl);

    wsConnection.onopen = () => {
      console.log('WebSocket connected to:', wsUrl);
      if (wsStatusDot) wsStatusDot.className = 'beacon-pulse connected status-dot connected';
      if (wsStatusText) wsStatusText.textContent = 'WebSocket Live';
    };

    wsConnection.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        handleWebSocketMessage(payload);
      } catch (e) {
        console.warn('Malformed WS message:', event.data);
      }
    };

    wsConnection.onclose = () => {
      console.warn('WebSocket disconnected. Reconnecting in 3s...');
      if (wsStatusDot) wsStatusDot.className = 'beacon-pulse disconnected status-dot disconnected';
      if (wsStatusText) wsStatusText.textContent = 'WS Terputus (Retry)';

      clearTimeout(wsReconnectTimeout);
      wsReconnectTimeout = setTimeout(initWebSocket, 3000);
    };

    wsConnection.onerror = (err) => {
      console.warn('WebSocket error:', err);
    };

  } catch (err) {
    console.error('Failed to init WebSocket:', err);
    clearTimeout(wsReconnectTimeout);
    wsReconnectTimeout = setTimeout(initWebSocket, 5000);
  }
}

/**
 * Tangani pesan masuk dari WebSocket
 */
function handleWebSocketMessage(msg) {
  const { type, data } = msg;

  if (type === 'sensor_data' && data) {
    // 1. Update capsule telemetry values
    updateTelemetryUI(data);

    // 2. Tambahkan ke grafik live
    if (typeof pushRealtimeSensorData === 'function') {
      pushRealtimeSensorData(data);
    }

  } else if (type === 'device_status' && data) {
    updateDeviceStatusUI(data.device_id, data.status);

  } else if (type === 'detection_result' && data) {
    // Refresh dashboard & hero stage on new detection
    refreshDashboardData();
  }
}

/**
 * Update Tampilan Capsule Telemetri (Nilai & Progress Bar)
 */
function updateTelemetryUI(data) {
  if (data.temperature_c != null) {
    const el = document.getElementById('dashLatestTemp');
    if (el) el.textContent = `${data.temperature_c.toFixed(1)} °C`;
    const bar = document.getElementById('dashTempBar');
    if (bar) {
      const pct = Math.min(100, Math.max(0, (data.temperature_c / 50) * 100));
      bar.style.width = `${pct}%`;
    }
  }

  if (data.humidity_pct != null) {
    const el = document.getElementById('dashLatestHum');
    if (el) el.textContent = `${data.humidity_pct.toFixed(1)} %`;
    const bar = document.getElementById('dashHumBar');
    if (bar) {
      const pct = Math.min(100, Math.max(0, data.humidity_pct));
      bar.style.width = `${pct}%`;
    }
  }

  if (data.soil_moisture_raw != null) {
    const el = document.getElementById('dashLatestSoil');
    if (el) el.textContent = `${data.soil_moisture_raw}`;
    const bar = document.getElementById('dashSoilBar');
    if (bar) {
      // Skala ADC 0-4095
      const pct = Math.min(100, Math.max(0, (data.soil_moisture_raw / 4095) * 100));
      bar.style.width = `${pct}%`;
    }
  }
}

/**
 * 3. Fitur Quick Upload & Deteksi Cepat Langsung di Hero Stage
 */
function initHeroQuickDetection() {
  const btnPlus = document.getElementById('btnHeroQuickPlus');
  const btnUpload = document.getElementById('btnHeroQuickUpload');
  const fileInput = document.getElementById('heroQuickFileInput');

  if (!fileInput) return;

  const triggerPicker = () => fileInput.click();
  if (btnPlus) btnPlus.addEventListener('click', triggerPicker);
  if (btnUpload) btnUpload.addEventListener('click', triggerPicker);

  fileInput.addEventListener('change', async () => {
    if (fileInput.files && fileInput.files.length > 0) {
      const file = fileInput.files[0];
      const validTypes = ['image/jpeg', 'image/png', 'image/webp'];
      if (!validTypes.includes(file.type)) {
        alert('Format file tidak didukung! Gunakan gambar JPG, PNG, atau WEBP.');
        return;
      }

      // Visual feedback in Hero Stage
      const heroIdle = document.getElementById('heroIdleDisplay');
      const heroActive = document.getElementById('heroActiveDisplay');
      const heroTagLabel = document.getElementById('heroTagLabel');
      const heroTagConf = document.getElementById('heroTagConf');

      if (btnUpload) {
        btnUpload.disabled = true;
        btnUpload.innerHTML = '<span class="spinner" style="border-top-color:#10b981; width:14px; height:14px;"></span> Menganalisis...';
      }

      try {
        const result = await api.predictImage(file);
        
        // Update Hero Stage with result
        updateHeroStageWithResult(result);

        // Sync with Deteksi Tab
        if (typeof displayDetectionResult === 'function') {
          displayDetectionResult(result);
        }

        // Refresh stats
        refreshDashboardData();

      } catch (err) {
        alert('Gagal mendeteksi gambar: ' + (err.message || 'Kesalahan server'));
      } finally {
        if (btnUpload) {
          btnUpload.disabled = false;
          btnUpload.innerHTML = '<span class="dock-icon">📷</span><span class="dock-text">Unggah & Deteksi Cepat</span><span class="dock-arrow">&rarr;</span>';
        }
        fileInput.value = '';
      }
    }
  });
}

/**
 * 3.1. Fitur Interaktif Zoom In, Zoom Out & Drag Pan pada Gambar Hero Stage
 */
let heroZoomState = {
  scale: 1,
  minScale: 0.8,
  maxScale: 5,
  pointX: 0,
  pointY: 0,
  isDragging: false,
  startX: 0,
  startY: 0
};

function initHeroPanZoom() {
  const stage = document.getElementById('heroPanZoomStage');
  const img = document.getElementById('heroPreviewImg');
  const btnZoomIn = document.getElementById('btnHeroZoomIn');
  const btnZoomOut = document.getElementById('btnHeroZoomOut');
  const btnReset = document.getElementById('btnHeroZoomReset');
  const btnResetFit = document.getElementById('btnHeroResetFit');

  if (!stage || !img) return;

  function updateTransform(animate = false) {
    if (animate) {
      img.style.transition = 'transform 0.18s cubic-bezier(0.2, 0, 0, 1)';
    } else {
      img.style.transition = 'none';
    }
    img.style.transform = `translate(${heroZoomState.pointX}px, ${heroZoomState.pointY}px) scale(${heroZoomState.scale})`;
    const zoomText = document.getElementById('heroZoomLevelText');
    if (zoomText) {
      zoomText.textContent = `${Math.round(heroZoomState.scale * 100)}%`;
    }
  }

  function zoomBy(delta, originX = 0, originY = 0) {
    const prevScale = heroZoomState.scale;
    let newScale = prevScale + delta;
    newScale = Math.min(heroZoomState.maxScale, Math.max(heroZoomState.minScale, newScale));
    if (newScale === prevScale) return;

    // Zoom terpusat ke posisi cursor / pusat
    const ratio = newScale / prevScale;
    heroZoomState.pointX = originX - (originX - heroZoomState.pointX) * ratio;
    heroZoomState.pointY = originY - (originY - heroZoomState.pointY) * ratio;
    heroZoomState.scale = newScale;
    updateTransform(true);
  }

  function resetZoom() {
    heroZoomState.scale = 1;
    heroZoomState.pointX = 0;
    heroZoomState.pointY = 0;
    updateTransform(true);
  }

  window.resetHeroImageZoom = resetZoom;

  // Tombol Zoom In & Zoom Out
  if (btnZoomIn) {
    btnZoomIn.addEventListener('click', (e) => {
      e.stopPropagation();
      zoomBy(0.3);
    });
  }

  if (btnZoomOut) {
    btnZoomOut.addEventListener('click', (e) => {
      e.stopPropagation();
      zoomBy(-0.3);
    });
  }

  if (btnReset) {
    btnReset.addEventListener('click', (e) => {
      e.stopPropagation();
      resetZoom();
    });
  }

  if (btnResetFit) {
    btnResetFit.addEventListener('click', (e) => {
      e.stopPropagation();
      resetZoom();
    });
  }

  // Mouse Wheel: Scroll untuk Zoom In / Out
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = stage.getBoundingClientRect();
    const originX = e.clientX - rect.left - rect.width / 2;
    const originY = e.clientY - rect.top - rect.height / 2;
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    zoomBy(delta, originX, originY);
  }, { passive: false });

  // Mouse Drag: Klik & Geser ke Kiri, Kanan, Atas, Bawah
  stage.addEventListener('mousedown', (e) => {
    if (e.target.closest('button') || e.target.closest('.hero-zoom-toolbar') || e.target.closest('.hero-overlay-tags') || e.target.closest('.hero-dock-bar')) {
      return;
    }
    e.preventDefault();
    heroZoomState.isDragging = true;
    heroZoomState.startX = e.clientX - heroZoomState.pointX;
    heroZoomState.startY = e.clientY - heroZoomState.pointY;
    stage.classList.add('grabbing');
  });

  window.addEventListener('mousemove', (e) => {
    if (!heroZoomState.isDragging) return;
    e.preventDefault();
    heroZoomState.pointX = e.clientX - heroZoomState.startX;
    heroZoomState.pointY = e.clientY - heroZoomState.startY;
    updateTransform(false);
  });

  window.addEventListener('mouseup', () => {
    if (heroZoomState.isDragging) {
      heroZoomState.isDragging = false;
      stage.classList.remove('grabbing');
    }
  });

  // Double Click: Toggle Zoom 100% / 200%
  stage.addEventListener('dblclick', (e) => {
    if (e.target.closest('button')) return;
    if (heroZoomState.scale > 1.2) {
      resetZoom();
    } else {
      const rect = stage.getBoundingClientRect();
      const originX = e.clientX - rect.left - rect.width / 2;
      const originY = e.clientY - rect.top - rect.height / 2;
      zoomBy(0.8, originX, originY);
    }
  });

  // Touch Support: Drag & Pinch to Zoom untuk Tablet / Mobile
  let initialTouchDist = 0;
  let initialTouchScale = 1;

  stage.addEventListener('touchstart', (e) => {
    if (e.target.closest('button') || e.target.closest('.hero-dock-bar')) return;
    if (e.touches.length === 1) {
      heroZoomState.isDragging = true;
      heroZoomState.startX = e.touches[0].clientX - heroZoomState.pointX;
      heroZoomState.startY = e.touches[0].clientY - heroZoomState.pointY;
    } else if (e.touches.length === 2) {
      heroZoomState.isDragging = false;
      initialTouchDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      initialTouchScale = heroZoomState.scale;
    }
  }, { passive: true });

  stage.addEventListener('touchmove', (e) => {
    if (heroZoomState.isDragging && e.touches.length === 1) {
      e.preventDefault();
      heroZoomState.pointX = e.touches[0].clientX - heroZoomState.startX;
      heroZoomState.pointY = e.touches[0].clientY - heroZoomState.startY;
      updateTransform(false);
    } else if (e.touches.length === 2 && initialTouchDist > 0) {
      e.preventDefault();
      const currentDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const factor = currentDist / initialTouchDist;
      let newScale = initialTouchScale * factor;
      newScale = Math.min(heroZoomState.maxScale, Math.max(heroZoomState.minScale, newScale));
      heroZoomState.scale = newScale;
      updateTransform(false);
    }
  }, { passive: false });

  stage.addEventListener('touchend', () => {
    heroZoomState.isDragging = false;
    initialTouchDist = 0;
  });
}

function updateHeroStageWithResult(result) {
  const heroIdle = document.getElementById('heroIdleDisplay');
  const heroActive = document.getElementById('heroActiveDisplay');
  const heroImg = document.getElementById('heroPreviewImg');
  const heroTagLabel = document.getElementById('heroTagLabel');
  const heroTagConf = document.getElementById('heroTagConf');
  const heroTagTime = document.getElementById('heroTagTime');

  if (!heroActive || !heroImg) return;

  const imgSrc = api.resolveImageUrl(result.annotated_image_url || result.image_url);
  heroImg.src = imgSrc;
  if (window.resetHeroImageZoom) window.resetHeroImageZoom();

  const topDet = (result.detections && result.detections.length > 0) ? result.detections[0] : null;
  const className = topDet ? topDet.class_name : 'Tidak Terdeteksi';
  const confText = topDet ? `${(topDet.confidence * 100).toFixed(1)}%` : '-';
  const timeText = result.timestamp ? api.formatDate(result.timestamp, { hour: '2-digit', minute: '2-digit' }) : 'Baru saja';

  if (heroTagLabel) heroTagLabel.textContent = className;
  if (heroTagConf) heroTagConf.textContent = confText;
  if (heroTagTime) heroTagTime.textContent = timeText;

  if (heroIdle) heroIdle.style.display = 'none';
  heroActive.style.display = 'flex';
}

/**
 * 4. Ambil dan Perbarui Data Dashboard Berkala
 */
async function refreshDashboardData() {
  // A. Health & Backend status
  try {
    const health = await api.getHealth();
    const backendBadge = document.getElementById('backendBadge');
    const statusValBackend = document.getElementById('statusValBackend');

    if (backendBadge) {
      backendBadge.textContent = 'Backend: Online';
    }
    if (statusValBackend) {
      statusValBackend.textContent = health.model_loaded ? 'Online (YOLOv12)' : 'Online (Model Standby)';
      statusValBackend.className = 'status-indicator online';
    }
  } catch (err) {
    const backendBadge = document.getElementById('backendBadge');
    const statusValBackend = document.getElementById('statusValBackend');
    if (backendBadge) backendBadge.textContent = 'Backend: Offline';
    if (statusValBackend) {
      statusValBackend.textContent = 'Offline';
      statusValBackend.className = 'status-indicator offline';
    }
  }

  // B. MQTT Broker Status
  try {
    const mqtt = await api.getMqttStatus();
    const mqttBadge = document.getElementById('mqttBadge');
    const statusValMqtt = document.getElementById('statusValMqtt');

    if (mqtt.connected) {
      if (mqttBadge) mqttBadge.textContent = 'MQTT: Connected';
      if (statusValMqtt) { statusValMqtt.textContent = 'Connected (TLS)'; statusValMqtt.className = 'status-indicator online'; }
    } else if (mqtt.configured) {
      if (mqttBadge) mqttBadge.textContent = 'MQTT: Terputus';
      if (statusValMqtt) { statusValMqtt.textContent = 'Terputus dari Broker'; statusValMqtt.className = 'status-indicator offline'; }
    } else {
      if (mqttBadge) mqttBadge.textContent = 'MQTT: Not Configured';
      if (statusValMqtt) { statusValMqtt.textContent = 'Belum Dikonfigurasi'; statusValMqtt.className = 'status-indicator'; }
    }
  } catch {
    const mqttBadge = document.getElementById('mqttBadge');
    if (mqttBadge) mqttBadge.textContent = 'MQTT: Error';
  }

  // C. Total Detections & Layered Recent Cards
  try {
    const detData = await api.getDetections(1, 4);
    const totalEl = document.getElementById('dashTotalDetections');
    const todayEl = document.getElementById('dashTodayDetections');
    const recentList = document.getElementById('recentDetectionsList');

    if (totalEl) totalEl.textContent = detData.total || 0;

    // Hitung scan hari ini
    const todayStr = new Date().toDateString();
    const todayCount = (detData.items || []).filter(item => {
      const d = new Date(item.detected_at || item.timestamp);
      return d.toDateString() === todayStr;
    }).length;
    if (todayEl) todayEl.textContent = todayCount;

    // Render hero stage dengan deteksi teranyar (jika ada)
    if (detData.items && detData.items.length > 0) {
      const latestItem = detData.items[0];
      const heroIdle = document.getElementById('heroIdleDisplay');
      const heroActive = document.getElementById('heroActiveDisplay');
      const heroImg = document.getElementById('heroPreviewImg');
      const heroTagLabel = document.getElementById('heroTagLabel');
      const heroTagConf = document.getElementById('heroTagConf');
      const heroTagTime = document.getElementById('heroTagTime');

      if (heroActive && heroImg) {
        const newSrc = api.resolveImageUrl(latestItem.annotated_image_url || latestItem.image_url);
        if (heroImg.getAttribute('data-loaded-src') !== newSrc) {
          heroImg.src = newSrc;
          heroImg.setAttribute('data-loaded-src', newSrc);
          if (window.resetHeroImageZoom) window.resetHeroImageZoom();
        }
        const topDet = (latestItem.detections && latestItem.detections.length > 0) ? latestItem.detections[0] : null;
        const className = topDet ? topDet.class_name : 'Hasil Bersih';
        const confText = topDet ? `${(topDet.confidence * 100).toFixed(1)}%` : '-';
        const dateStr = latestItem.detected_at || latestItem.timestamp;
        const formattedDate = dateStr ? api.formatDate(dateStr, { hour: '2-digit', minute: '2-digit' }) : '-';

        if (heroTagLabel) heroTagLabel.textContent = className;
        if (heroTagConf) heroTagConf.textContent = confText;
        if (heroTagTime) heroTagTime.textContent = formattedDate;

        if (heroIdle) heroIdle.style.display = 'none';
        heroActive.style.display = 'flex';
      }
    }

    // Render kartu di Galeri Deteksi Terkini
    if (recentList) {
      if (!detData.items || detData.items.length === 0) {
        recentList.innerHTML = `
          <div class="empty-deck-state">
            <div class="empty-deck-icon">🥬</div>
            <p>Belum ada riwayat deteksi daun.</p>
            <button class="btn-sm btn-primary-soft" onclick="switchTab('deteksi')">+ Mulai Deteksi</button>
          </div>
        `;
      } else {
        recentList.innerHTML = '';
        detData.items.forEach(item => {
          const card = document.createElement('div');
          card.className = 'recent-item-card';

          const imgSrc = api.resolveImageUrl(item.annotated_image_url || item.image_url);
          const topClass = (item.detections && item.detections.length > 0) ? item.detections[0].class_name : 'Tidak Ada Penyakit';
          const topConf = (item.detections && item.detections.length > 0) ? `${(item.detections[0].confidence * 100).toFixed(1)}%` : '-';
          const dateStr = item.detected_at || item.timestamp;
          const formattedDate = dateStr ? api.formatDate(dateStr, { dateStyle: 'short', timeStyle: 'short' }) : '-';

          card.innerHTML = `
            <img src="${imgSrc}" class="recent-item-thumb" alt="Thumbnail Daun" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' width=\\'44\\' height=\\'44\\'><rect width=\\'44\\' height=\\'44\\' fill=\\'%23f1f5f9\\'/><text x=\\'50%\\' y=\\'50%\\' dominant-baseline=\\'middle\\' text-anchor=\\'middle\\' font-size=\\'18\\'>🥬</text></svg>'">
            <div class="recent-item-body">
              <h5 class="recent-item-title">${topClass} (${topConf})</h5>
              <span class="recent-item-sub">${formattedDate} &bull; ${item.source || 'Manual'}</span>
            </div>
            <button class="btn-secondary btn-sm" onclick="showDetectionDetailModal(${item.id})">Lihat</button>
          `;
          recentList.appendChild(card);
        });
      }
    }
  } catch (err) {
    console.warn('Failed to load recent detections:', err);
  }

  // D. Latest Sensor & Devices
  try {
    const monData = await api.getLatestMonitoring();
    const sensors = monData.sensors || [];
    const devices = monData.devices || [];

    if (sensors.length > 0) {
      updateTelemetryUI(sensors[0]);
    }

    devices.forEach(d => {
      updateDeviceStatusUI(d.device_id, d.status);
    });
  } catch (err) {
    console.warn('Failed to load latest monitoring data:', err);
  }
}

function updateDeviceStatusUI(deviceId, status) {
  const isOnline = (status === 'online');
  if (deviceId.includes('cam')) {
    const el = document.getElementById('statusValCam');
    if (el) {
      el.textContent = isOnline ? 'Online (Terkoneksi)' : 'Offline';
      el.className = `status-indicator ${isOnline ? 'online' : 'offline'}`;
    }
  } else if (deviceId.includes('sensor')) {
    const el = document.getElementById('statusValSensor');
    if (el) {
      el.textContent = isOnline ? 'Online (Mengirim Data)' : 'Offline';
      el.className = `status-indicator ${isOnline ? 'online' : 'offline'}`;
    }
  }
}
