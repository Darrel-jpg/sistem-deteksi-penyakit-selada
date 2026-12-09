/**
 * detection.js - Penanganan Upload File, Live Stream ESP32-CAM, Capture & Inferensi YOLO
 */

let currentInputMode = 'upload';   // 'upload' | 'live'
let uploadSelectedFile = null;     // File dari mode Upload File
let liveCapturedFile = null;       // File hasil Capture dari mode Live ESP32-CAM
let latestLiveBlob = null;         // Blob frame terakhir yang tampil di viewfinder

let liveStreamRunning = false;
let liveStreamSessionId = 0;
let liveFrameTimer = null;
let liveAbortController = null;
let activeLiveObjectUrl = null;

function initDetectionModule() {
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('fileInput');
  const dropzoneContent = document.getElementById('dropzoneContent');
  const previewContent = document.getElementById('previewContent');
  const imagePreview = document.getElementById('imagePreview');
  const btnChangeImage = document.getElementById('btnChangeImage');
  const btnStartDetect = document.getElementById('btnStartDetect');
  const detectSpinner = document.getElementById('detectSpinner');
  const detectError = document.getElementById('detectError');
  const detectInfo = document.getElementById('detectInfo');

  // Switcher & Live Viewfinder Elements
  const tabModeUpload = document.getElementById('tabModeUpload');
  const tabModeLive = document.getElementById('tabModeLive');
  const modePaneUpload = document.getElementById('modePaneUpload');
  const modePaneLive = document.getElementById('modePaneLive');

  const liveCamStage = document.getElementById('liveCamStage');
  const liveCamStreamImg = document.getElementById('liveCamStreamImg');
  const liveCamPlaceholder = document.getElementById('liveCamPlaceholder');
  const liveCamSpinner = document.getElementById('liveCamSpinner');
  const livePlaceholderText = document.getElementById('livePlaceholderText');
  const btnRetryLiveCam = document.getElementById('btnRetryLiveCam');
  const btnCaptureLiveFrame = document.getElementById('btnCaptureLiveFrame');
  const btnResumeLiveCam = document.getElementById('btnResumeLiveCam');

  // --- Mode Switcher ---
  if (tabModeUpload) {
    tabModeUpload.addEventListener('click', () => setInputMode('upload'));
  }
  if (tabModeLive) {
    tabModeLive.addEventListener('click', () => setInputMode('live'));
  }

  function setInputMode(mode) {
    if (mode === currentInputMode) return;
    currentInputMode = mode;
    hideMessages();

    const isLive = (mode === 'live');
    if (tabModeUpload) {
      tabModeUpload.classList.toggle('active', !isLive);
      tabModeUpload.setAttribute('aria-selected', String(!isLive));
    }
    if (tabModeLive) {
      tabModeLive.classList.toggle('active', isLive);
      tabModeLive.setAttribute('aria-selected', String(isLive));
    }
    if (modePaneUpload) modePaneUpload.classList.toggle('active', !isLive);
    if (modePaneLive) modePaneLive.classList.toggle('active', isLive);

    if (isLive) {
      // Jika sudah ada foto yang di-capture sebelumnya, tampilkan status siap analisis
      if (liveCapturedFile) {
        btnStartDetect.disabled = false;
      } else {
        btnStartDetect.disabled = true;
        startLiveStream();
      }
    } else {
      stopLiveStream();
      btnStartDetect.disabled = !uploadSelectedFile;
    }
  }

  // --- Upload File Manual ---
  dropzone.addEventListener('click', (e) => {
    if (e.target !== btnChangeImage && !uploadSelectedFile) {
      fileInput.click();
    }
  });

  if (btnChangeImage) {
    btnChangeImage.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });
  }

  ['dragenter', 'dragover'].forEach(eventName => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
  });

  ['dragleave', 'drop'].forEach(eventName => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
    });
  });

  dropzone.addEventListener('drop', (e) => {
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      handleFileSelected(files[0]);
    }
  });

  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length > 0) {
      handleFileSelected(fileInput.files[0]);
    }
  });

  function handleFileSelected(file) {
    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (!validTypes.includes(file.type)) {
      showError('Format file tidak didukung! Gunakan gambar JPG, PNG, atau WEBP.');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      showError('Ukuran file terlalu besar! Maksimal 10MB.');
      return;
    }

    hideMessages();
    uploadSelectedFile = file;

    const reader = new FileReader();
    reader.onload = (e) => {
      imagePreview.src = e.target.result;
      dropzoneContent.style.display = 'none';
      previewContent.style.display = 'flex';
      if (currentInputMode === 'upload') {
        btnStartDetect.disabled = false;
      }
    };
    reader.readAsDataURL(file);
  }

  // --- Live Camera Stream Engine ---
  function stopLiveStream() {
    liveStreamRunning = false;
    liveStreamSessionId++;
    if (liveFrameTimer) {
      clearTimeout(liveFrameTimer);
      liveFrameTimer = null;
    }
    if (liveAbortController) {
      liveAbortController.abort();
      liveAbortController = null;
    }
  }

  async function startLiveStream() {
    stopLiveStream();
    liveCapturedFile = null;
    latestLiveBlob = null;
    liveStreamRunning = true;
    const sessionId = ++liveStreamSessionId;

    if (liveCamStage) liveCamStage.classList.remove('is-captured');
    if (btnResumeLiveCam) btnResumeLiveCam.style.display = 'none';
    if (btnCaptureLiveFrame) btnCaptureLiveFrame.disabled = true;
    if (currentInputMode === 'live') btnStartDetect.disabled = true;

    if (liveCamPlaceholder && (!liveCamStreamImg || liveCamStreamImg.style.display === 'none')) {
      liveCamPlaceholder.style.display = 'flex';
      if (liveCamSpinner) liveCamSpinner.style.display = 'inline-block';
      if (livePlaceholderText) livePlaceholderText.textContent = 'Menghubungkan ke kamera ESP32-CAM...';
      if (btnRetryLiveCam) btnRetryLiveCam.style.display = 'none';
    }

    const fetchNextFrame = async () => {
      if (!liveStreamRunning || sessionId !== liveStreamSessionId) return;

      liveAbortController = new AbortController();
      try {
        const { blob } = await api.captureFromEsp32(liveAbortController.signal);
        if (!liveStreamRunning || sessionId !== liveStreamSessionId) return;

        latestLiveBlob = blob;
        const nextUrl = URL.createObjectURL(blob);

        await new Promise((resolve) => {
          if (!liveCamStreamImg) {
            resolve();
            return;
          }
          liveCamStreamImg.onload = () => resolve();
          liveCamStreamImg.onerror = () => resolve();
          liveCamStreamImg.src = nextUrl;
        });

        if (activeLiveObjectUrl && activeLiveObjectUrl !== nextUrl) {
          URL.revokeObjectURL(activeLiveObjectUrl);
        }
        activeLiveObjectUrl = nextUrl;

        if (!liveStreamRunning || sessionId !== liveStreamSessionId) return;

        if (liveCamStreamImg) liveCamStreamImg.style.display = 'block';
        if (liveCamPlaceholder) liveCamPlaceholder.style.display = 'none';
        if (btnCaptureLiveFrame) btnCaptureLiveFrame.disabled = false;

        // Jeda antar-frame singkat (~40ms) agar live preview lebih mulus
        liveFrameTimer = setTimeout(fetchNextFrame, 40);
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (!liveStreamRunning || sessionId !== liveStreamSessionId) return;

        liveStreamRunning = false;
        if (btnCaptureLiveFrame) btnCaptureLiveFrame.disabled = true;
        if (liveCamStreamImg) liveCamStreamImg.style.display = 'none';
        if (liveCamPlaceholder) {
          liveCamPlaceholder.style.display = 'flex';
          if (liveCamSpinner) liveCamSpinner.style.display = 'none';
          if (livePlaceholderText) {
            livePlaceholderText.textContent = err.message || 'Kamera ESP32-CAM belum terjangkau.';
          }
          if (btnRetryLiveCam) btnRetryLiveCam.style.display = 'inline-flex';
        }
      }
    };

    fetchNextFrame();
  }

  function captureCurrentLiveFrame() {
    if (!latestLiveBlob) return;

    // Hentikan stream agar gambar membeku & ESP32 beristirahat
    stopLiveStream();

    const filename = `esp32_cam_${Date.now()}.jpg`;
    liveCapturedFile = new File([latestLiveBlob], filename, {
      type: latestLiveBlob.type || 'image/jpeg',
    });

    if (liveCamStage) liveCamStage.classList.add('is-captured');
    if (btnCaptureLiveFrame) btnCaptureLiveFrame.disabled = true;
    if (btnResumeLiveCam) btnResumeLiveCam.style.display = 'inline-flex';
    btnStartDetect.disabled = false;

    showInfo('Foto berhasil di-capture dari Live ESP32-CAM. Klik "Analisis Gambar Daun" untuk mendeteksi.');
  }

  if (btnCaptureLiveFrame) {
    btnCaptureLiveFrame.addEventListener('click', captureCurrentLiveFrame);
  }

  if (btnResumeLiveCam) {
    btnResumeLiveCam.addEventListener('click', () => {
      hideMessages();
      startLiveStream();
    });
  }

  if (btnRetryLiveCam) {
    btnRetryLiveCam.addEventListener('click', () => {
      hideMessages();
      startLiveStream();
    });
  }

  // Kelola otomatis stream saat berpindah tab aplikasi atau minimize browser
  window.onDeteksiTabVisibility = (isActive) => {
    if (!isActive) {
      stopLiveStream();
    } else if (currentInputMode === 'live' && !liveCapturedFile) {
      startLiveStream();
    }
  };

  document.addEventListener('visibilitychange', () => {
    const deteksiPane = document.getElementById('deteksi');
    const isDeteksiOpen = deteksiPane && deteksiPane.classList.contains('active');
    if (document.hidden) {
      stopLiveStream();
    } else if (isDeteksiOpen && currentInputMode === 'live' && !liveCapturedFile) {
      startLiveStream();
    }
  });

  // --- Eksekusi Deteksi YOLO ---
  btnStartDetect.addEventListener('click', executeDetection);

  async function executeDetection() {
    const isLive = (currentInputMode === 'live');
    const targetFile = isLive ? liveCapturedFile : uploadSelectedFile;
    const targetDeviceId = isLive ? 'esp32-cam-01' : null;

    if (!targetFile) return;

    btnStartDetect.disabled = true;
    if (btnResumeLiveCam) btnResumeLiveCam.disabled = true;
    detectSpinner.style.display = 'inline-block';
    hideMessages();

    try {
      const result = await api.predictImage(targetFile, targetDeviceId);
      displayDetectionResult(result);

      if (typeof loadHistoryTable === 'function') loadHistoryTable(1);
      if (typeof refreshDashboardData === 'function') refreshDashboardData();
    } catch (err) {
      showError(err.message || 'Gagal memproses gambar dengan model YOLO.');
    } finally {
      btnStartDetect.disabled = false;
      if (btnResumeLiveCam) btnResumeLiveCam.disabled = false;
      detectSpinner.style.display = 'none';
    }
  }

  function showError(msg) {
    if (detectInfo) detectInfo.style.display = 'none';
    detectError.textContent = msg;
    detectError.style.display = 'block';
  }

  function showInfo(msg) {
    if (!detectInfo) return;
    detectError.style.display = 'none';
    detectInfo.textContent = msg;
    detectInfo.style.display = 'block';
  }

  function hideMessages() {
    detectError.textContent = '';
    detectError.style.display = 'none';
    if (detectInfo) {
      detectInfo.textContent = '';
      detectInfo.style.display = 'none';
    }
  }
}

/**
 * Tampilkan hasil prediksi YOLO di panel kanan
 */
function displayDetectionResult(result) {
  const resultEmpty = document.getElementById('resultEmpty');
  const resultContent = document.getElementById('resultContent');
  const resultImage = document.getElementById('resultImage');
  const resultStatusText = document.getElementById('resultStatusText');
  const resultTotalObjects = document.getElementById('resultTotalObjects');
  const resultTimestamp = document.getElementById('resultTimestamp');
  const detectionsTags = document.getElementById('detectionsTags');
  const resultBadge = document.getElementById('resultBadge');

  resultEmpty.style.display = 'none';
  resultContent.style.display = 'block';

  // Display annotated image (or original image if annotated not available)
  const imgUrl = result.annotated_image_url || result.image_url;
  resultImage.src = api.resolveImageUrl(imgUrl);

  const total = result.total_detections || (result.detections ? result.detections.length : 0);
  resultTotalObjects.textContent = `${total} bagian terdeteksi`;

  const dateStr = result.detected_at || result.timestamp;
  resultTimestamp.textContent = api.formatDate(dateStr, {
    dateStyle: 'medium',
    timeStyle: 'medium'
  });

  // Badge status & Tag list
  detectionsTags.innerHTML = '';

  if (total === 0) {
    resultBadge.textContent = 'Tidak Ada Objek';
    resultBadge.className = 'badge warning';
    resultStatusText.textContent = 'Tidak ditemukan gejala penyakit atau daun pada threshold saat ini.';
    detectionsTags.innerHTML = '<div class="empty-state">Tidak ada daun bergejala yang terdeteksi.</div>';
  } else {
    resultBadge.textContent = 'Berhasil Terdeteksi';
    resultBadge.className = 'badge success';
    resultStatusText.textContent = 'Selesai dianalisis oleh YOLOv12';

    result.detections.forEach((det, idx) => {
      const confPct = (det.confidence * 100).toFixed(1);
      const tagItem = document.createElement('div');
      tagItem.className = 'detection-tag-item';

      let colorClass = 'emerald';
      if (det.class_name.includes('Fosfor')) colorClass = 'orange';
      else if (det.class_name.includes('Kalium')) colorClass = 'blue';
      else if (det.class_name.includes('Nitrogen')) colorClass = 'green';

      tagItem.innerHTML = `
        <div class="tag-left">
          <span class="tag-name">${idx + 1}. ${det.class_name}</span>
          ${det.bbox ? `<span style="font-size:0.75rem; color:#64748b; display:block;">BBox: [${det.bbox.x1}, ${det.bbox.y1}, ${det.bbox.x2}, ${det.bbox.y2}]</span>` : ''}
        </div>
        <span class="tag-badge ${colorClass}">Keyakinan: ${confPct}%</span>
      `;
      detectionsTags.appendChild(tagItem);
    });
  }
}
