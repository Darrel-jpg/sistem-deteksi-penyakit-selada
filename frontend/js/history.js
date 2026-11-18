/**
 * history.js - Penanganan Riwayat Deteksi & Modal Detail
 */

let historyCurrentPage = 1;
const historyPerPage = 10;
let historyTotalPages = 1;

function initHistoryModule() {
  const btnPrev = document.getElementById('btnPrevPage');
  const btnNext = document.getElementById('btnNextPage');
  const btnRefresh = document.getElementById('btnRefreshHistory');
  const modalCloseBtn = document.getElementById('modalCloseBtn');
  const modalOverlay = document.getElementById('modalOverlay');

  if (btnPrev) {
    btnPrev.addEventListener('click', () => {
      if (historyCurrentPage > 1) {
        loadHistoryTable(historyCurrentPage - 1);
      }
    });
  }

  if (btnNext) {
    btnNext.addEventListener('click', () => {
      if (historyCurrentPage < historyTotalPages) {
        loadHistoryTable(historyCurrentPage + 1);
      }
    });
  }

  if (btnRefresh) {
    btnRefresh.addEventListener('click', () => {
      loadHistoryTable(historyCurrentPage);
    });
  }

  if (modalCloseBtn) modalCloseBtn.addEventListener('click', closeModal);
  if (modalOverlay) modalOverlay.addEventListener('click', closeModal);
}

/**
 * Muat data riwayat ke dalam tabel
 */
async function loadHistoryTable(page = 1) {
  const tbody = document.getElementById('historyTableBody');
  const pageInfo = document.getElementById('pageInfo');
  const btnPrev = document.getElementById('btnPrevPage');
  const btnNext = document.getElementById('btnNextPage');

  tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted" style="padding: 2rem;">Memuat data riwayat...</td></tr>';

  try {
    const data = await api.getDetections(page, historyPerPage);
    historyCurrentPage = data.page || page;
    historyTotalPages = data.total_pages || 1;

    // Update pagination controls
    if (pageInfo) pageInfo.textContent = `Halaman ${historyCurrentPage} dari ${historyTotalPages} (Total: ${data.total || 0})`;
    if (btnPrev) btnPrev.disabled = (historyCurrentPage <= 1);
    if (btnNext) btnNext.disabled = (historyCurrentPage >= historyTotalPages);

    const items = data.items || [];
    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted" style="padding: 2rem;">Belum ada riwayat deteksi tersimpan.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    items.forEach((item, index) => {
      const row = document.createElement('tr');
      const rowNumber = (historyCurrentPage - 1) * historyPerPage + (index + 1);
      const dateStr = item.detected_at || item.timestamp;
      const formattedDate = dateStr ? api.formatDate(dateStr, { dateStyle: 'medium', timeStyle: 'short' }) : '-';
      const imgSrc = api.resolveImageUrl(item.annotated_image_url || item.image_url);

      // Summary of detected classes
      let classSummary = '<span class="text-muted">-</span>';
      let confSummary = '-';
      if (item.detections && item.detections.length > 0) {
        classSummary = item.detections.map(d => `<span class="badge success" style="margin-right: 4px; display:inline-block; margin-bottom: 2px;">${d.class_name}</span>`).join('');
        const topConf = Math.max(...item.detections.map(d => d.confidence));
        confSummary = `${(topConf * 100).toFixed(1)}%`;
      }

      const sourceLabel = item.source === 'esp32-cam' ? '📷 ESP32-CAM' : '🌐 Web Upload';

      row.innerHTML = `
        <td>${rowNumber}</td>
        <td>${formattedDate}</td>
        <td>
          <img src="${imgSrc}" class="table-thumb" alt="Thumb" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' width=\\'50\\' height=\\'50\\'><rect width=\\'100%\\' height=\\'100%\\' fill=\\'%23eee\\'/></svg>'">
        </td>
        <td>${classSummary}</td>
        <td><strong>${confSummary}</strong></td>
        <td>${sourceLabel}</td>
        <td>
          <button class="btn-secondary btn-sm" onclick="showDetectionDetailModal(${item.id})">Detail</button>
        </td>
      `;
      tbody.appendChild(row);
    });

  } catch (err) {
    console.error('Error loading history:', err);
    tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted" style="padding: 2rem; color: #ef4444;">Gagal memuat data: ${err.message}</td></tr>`;
  }
}

/**
 * Tampilkan modal detail deteksi
 */
async function showDetectionDetailModal(detectionId) {
  const modal = document.getElementById('detailModal');
  const modalBody = document.getElementById('modalBody');
  const modalTitle = document.getElementById('modalTitle');

  modalTitle.textContent = `Detail Deteksi #${detectionId}`;
  modalBody.innerHTML = '<div class="text-center text-muted" style="padding:2rem;">Memuat detail...</div>';
  modal.classList.add('active');

  try {
    const item = await api.getDetectionDetail(detectionId);
    const imgSrc = api.resolveImageUrl(item.annotated_image_url || item.image_url);
    const dateStr = item.detected_at || item.timestamp;
    const formattedDate = dateStr ? api.formatDate(dateStr, { dateStyle: 'medium', timeStyle: 'short' }) : '-';

    let tagsHtml = '';
    if (item.detections && item.detections.length > 0) {
      tagsHtml = item.detections.map((d, i) => `
        <div class="detection-tag-item" style="margin-bottom: 0.5rem;">
          <div>
            <strong>${i + 1}. ${d.class_name}</strong>
            ${d.bbox ? `<div style="font-size:0.75rem; color:#64748b;">Koordinat BBox: [X1: ${d.bbox.x1}, Y1: ${d.bbox.y1}, X2: ${d.bbox.x2}, Y2: ${d.bbox.y2}]</div>` : ''}
          </div>
          <span class="tag-badge green">Keyakinan: ${(d.confidence * 100).toFixed(1)}%</span>
        </div>
      `).join('');
    } else {
      tagsHtml = '<div class="empty-state">Tidak ada objek berpenyakit terdeteksi pada daun ini.</div>';
    }

    modalBody.innerHTML = `
      <div style="background:#000; border-radius:8px; overflow:hidden; text-align:center; margin-bottom:1rem; max-height:360px;">
        <img src="${imgSrc}" style="max-width:100%; max-height:360px; object-fit:contain; display:block; margin:0 auto;" alt="Annotated">
      </div>
      <div style="margin-bottom:1rem;">
        <div class="detail-row"><span class="detail-label">Waktu:</span><span class="detail-val">${formattedDate}</span></div>
        <div class="detail-row"><span class="detail-label">Sumber Input:</span><span class="detail-val">${item.source} (${item.device_id || 'Browser'})</span></div>
        <div class="detail-row"><span class="detail-label">Total Objek Terdeteksi:</span><span class="detail-val">${item.total_detections || (item.detections ? item.detections.length : 0)}</span></div>
      </div>
      <h4 style="font-size:0.95rem; font-weight:600; margin-bottom:0.5rem;">Daftar Diagnosa Bagian Daun:</h4>
      ${tagsHtml}
    `;
  } catch (err) {
    modalBody.innerHTML = `<div class="alert alert-error">Gagal mengambil data detail: ${err.message}</div>`;
  }
}

function closeModal() {
  const modal = document.getElementById('detailModal');
  if (modal) modal.classList.remove('active');
}
