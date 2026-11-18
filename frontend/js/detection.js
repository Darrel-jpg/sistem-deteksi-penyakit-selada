/**
 * detection.js - Penanganan Upload Foto & Inferensi YOLO
 */

let selectedFile = null;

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

  // Trigger file dialog
  dropzone.addEventListener('click', (e) => {
    if (e.target !== btnChangeImage && !selectedFile) {
      fileInput.click();
    }
  });

  if (btnChangeImage) {
    btnChangeImage.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });
  }

  // Handle Drag & Drop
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

  // Handle file input change
  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length > 0) {
      handleFileSelected(fileInput.files[0]);
    }
  });

  // Handle click Deteksi
  btnStartDetect.addEventListener('click', executeDetection);

  function handleFileSelected(file) {
    const validTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!validTypes.includes(file.type)) {
      showError('Format file tidak didukung! Gunakan gambar JPG, PNG, atau WEBP.');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      showError('Ukuran file terlalu besar! Maksimal 10MB.');
      return;
    }

    hideError();
    selectedFile = file;

    // Show preview
    const reader = new FileReader();
    reader.onload = (e) => {
      imagePreview.src = e.target.result;
      dropzoneContent.style.display = 'none';
      previewContent.style.display = 'flex';
      btnStartDetect.disabled = false;
    };
    reader.readAsDataURL(file);
  }

  async function executeDetection() {
    if (!selectedFile) return;

    btnStartDetect.disabled = true;
    detectSpinner.style.display = 'inline-block';
    hideError();

    try {
      const result = await api.predictImage(selectedFile);
      displayDetectionResult(result);

      // Refresh riwayat & dashboard jika modul ada
      if (typeof loadHistoryTable === 'function') loadHistoryTable(1);
      if (typeof refreshDashboardData === 'function') refreshDashboardData();
    } catch (err) {
      showError(err.message || 'Gagal memproses gambar dengan model YOLO.');
    } finally {
      btnStartDetect.disabled = false;
      detectSpinner.style.display = 'none';
    }
  }

  function showError(msg) {
    detectError.textContent = msg;
    detectError.style.display = 'block';
  }

  function hideError() {
    detectError.textContent = '';
    detectError.style.display = 'none';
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
