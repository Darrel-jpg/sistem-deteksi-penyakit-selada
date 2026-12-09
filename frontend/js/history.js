/**
 * history.js - Penanganan Riwayat Deteksi, Modal Detail & Modal Hapus Modern
 */

let historyCurrentPage = 1;
const historyPerPage = 10;
let historyTotalPages = 1;
let historyTotalCount = 0;
let historyItemsCache = new Map();

// State modal hapus: { mode: 'single' | 'all', id: number | null }
let pendingDeleteTarget = null;

function initHistoryModule() {
  const btnPrev = document.getElementById('btnPrevPage');
  const btnNext = document.getElementById('btnNextPage');
  const btnRefresh = document.getElementById('btnRefreshHistory');
  const btnDeleteAll = document.getElementById('btnDeleteAllHistory');
  const modalCloseBtn = document.getElementById('modalCloseBtn');
  const modalOverlay = document.getElementById('modalOverlay');

  const deleteModalOverlay = document.getElementById('deleteModalOverlay');
  const deleteModalCloseBtn = document.getElementById('deleteModalCloseBtn');
  const btnCancelDelete = document.getElementById('btnCancelDelete');
  const btnConfirmDelete = document.getElementById('btnConfirmDelete');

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

  if (btnDeleteAll) {
    btnDeleteAll.addEventListener('click', () => {
      if (historyTotalCount > 0) {
        openDeleteAllModal();
      }
    });
  }

  if (modalCloseBtn) modalCloseBtn.addEventListener('click', closeModal);
  if (modalOverlay) modalOverlay.addEventListener('click', closeModal);

  if (deleteModalOverlay) deleteModalOverlay.addEventListener('click', closeDeleteModal);
  if (deleteModalCloseBtn) deleteModalCloseBtn.addEventListener('click', closeDeleteModal);
  if (btnCancelDelete) btnCancelDelete.addEventListener('click', closeDeleteModal);
  if (btnConfirmDelete) btnConfirmDelete.addEventListener('click', executeConfirmedDelete);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const delModal = document.getElementById('deleteConfirmModal');
      if (delModal && delModal.classList.contains('active')) {
        closeDeleteModal();
        return;
      }
      closeModal();
    }
  });
}

/**
 * Muat data riwayat ke dalam tabel
 */
async function loadHistoryTable(page = 1) {
  const tbody = document.getElementById('historyTableBody');
  const pageInfo = document.getElementById('pageInfo');
  const btnPrev = document.getElementById('btnPrevPage');
  const btnNext = document.getElementById('btnNextPage');
  const btnDeleteAll = document.getElementById('btnDeleteAllHistory');

  tbody.innerHTML = '<tr><td colspan="7" class="table-empty-cell">Memuat data riwayat...</td></tr>';

  try {
    const data = await api.getDetections(page, historyPerPage);
    historyCurrentPage = data.page || page;
    historyTotalPages = data.total_pages || 1;
    historyTotalCount = data.total || 0;

    // Update pagination & tombol hapus semua
    if (pageInfo) pageInfo.textContent = `Halaman ${historyCurrentPage} dari ${historyTotalPages} (Total: ${historyTotalCount})`;
    if (btnPrev) btnPrev.disabled = (historyCurrentPage <= 1);
    if (btnNext) btnNext.disabled = (historyCurrentPage >= historyTotalPages);
    if (btnDeleteAll) btnDeleteAll.disabled = (historyTotalCount === 0);

    const items = data.items || [];
    historyItemsCache.clear();

    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="table-empty-cell">Belum ada riwayat deteksi tersimpan.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    items.forEach((item, index) => {
      historyItemsCache.set(item.id, item);

      const row = document.createElement('tr');
      const rowNumber = (historyCurrentPage - 1) * historyPerPage + (index + 1);
      const dateStr = item.detected_at || item.timestamp;
      let datePart = '-';
      let timePart = '';
      if (dateStr) {
        const parsed = api.parseDate(dateStr);
        datePart = parsed.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
        timePart = parsed.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      }
      const imgSrc = api.resolveImageUrl(item.annotated_image_url || item.image_url);

      // Ringkasan kelas terdeteksi (dikelompokkan agar rapi)
      let classSummary = '<span class="diagnosis-empty">Tidak Terdeteksi</span>';
      let confSummary = '<span class="text-muted">-</span>';
      if (item.detections && item.detections.length > 0) {
        const counts = new Map();
        item.detections.forEach(d => {
          counts.set(d.class_name, (counts.get(d.class_name) || 0) + 1);
        });
        const pills = [];
        counts.forEach((count, clsName) => {
          const label = count > 1 ? `${clsName} (${count})` : clsName;
          pills.push(`<span class="badge success">${label}</span>`);
        });
        classSummary = `<div class="diagnosis-badges">${pills.join('')}</div>`;

        const topConf = Math.max(...item.detections.map(d => d.confidence));
        confSummary = `<span class="conf-value">${(topConf * 100).toFixed(1)}%</span>`;
      }

      const isEsp32 = item.source === 'esp32-cam';
      const sourceText = isEsp32 ? 'ESP32-CAM' : 'Web Upload';
      const sourceClass = isEsp32 ? 'source-label esp32' : 'source-label web';

      row.innerHTML = `
        <td class="col-no"><span class="row-num">${rowNumber}</span></td>
        <td class="col-time">
          <div class="time-cell">
            <span class="time-date">${datePart}</span>
            ${timePart ? `<span class="time-clock">${timePart}</span>` : ''}
          </div>
        </td>
        <td class="col-preview">
          <img src="${imgSrc}" class="table-thumb" alt="Thumb" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' width=\\'50\\' height=\\'50\\'><rect width=\\'100%\\' height=\\'100%\\' fill=\\'%23eee\\'/></svg>'">
        </td>
        <td class="col-diagnosis">${classSummary}</td>
        <td class="col-conf">${confSummary}</td>
        <td class="col-source"><span class="${sourceClass}">${sourceText}</span></td>
        <td class="col-actions">
          <div class="table-actions-cell">
            <button type="button" class="btn-secondary btn-sm" onclick="showDetectionDetailModal(${item.id})">Detail</button>
            <button type="button" class="btn-danger-icon btn-sm" onclick="openDeleteModal(${item.id})" title="Hapus Riwayat">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
              </svg>
              <span>Hapus</span>
            </button>
          </div>
        </td>
      `;
      tbody.appendChild(row);
    });

  } catch (err) {
    console.error('Error loading history:', err);
    tbody.innerHTML = `<tr><td colspan="7" class="table-empty-cell" style="color: #ef4444;">Gagal memuat data: ${err.message}</td></tr>`;
  }
}

/**
 * Buka modal konfirmasi hapus untuk satu riwayat deteksi
 */
function openDeleteModal(detectionId) {
  const modal = document.getElementById('deleteConfirmModal');
  const titleEl = document.getElementById('deleteModalTitle');
  const descEl = document.getElementById('deleteModalDesc');
  const previewEl = document.getElementById('deleteModalPreview');
  const confirmText = document.getElementById('confirmDeleteText');

  if (!modal) return;

  pendingDeleteTarget = { mode: 'single', id: detectionId };

  if (titleEl) titleEl.textContent = 'Hapus Riwayat Deteksi?';
  if (descEl) descEl.textContent = 'Data hasil pemindaian beserta gambar anotasinya akan dihapus permanen dan tidak dapat dikembalikan.';
  if (confirmText) confirmText.textContent = 'Ya, Hapus';

  const item = historyItemsCache.get(detectionId);
  if (previewEl && item) {
    const imgSrc = api.resolveImageUrl(item.annotated_image_url || item.image_url);
    const dateStr = item.detected_at || item.timestamp;
    const formattedDate = dateStr ? api.formatDate(dateStr, { dateStyle: 'medium', timeStyle: 'short' }) : '-';
    const topClass = (item.detections && item.detections.length > 0)
      ? item.detections[0].class_name
      : 'Tanpa Gejala Terdeteksi';
    const sourceLabel = item.source === 'esp32-cam' ? 'ESP32-CAM' : 'Web Upload';

    previewEl.innerHTML = `
      <img src="${imgSrc}" class="delete-preview-thumb" alt="Preview" onerror="this.style.display='none'">
      <div class="delete-preview-info">
        <span class="delete-preview-title">${topClass}</span>
        <span class="delete-preview-meta">${formattedDate} &bull; ${sourceLabel}</span>
      </div>
    `;
    previewEl.style.display = 'flex';
  } else if (previewEl) {
    previewEl.style.display = 'none';
  }

  modal.classList.add('active');
}

/**
 * Buka modal konfirmasi hapus seluruh riwayat deteksi
 */
function openDeleteAllModal() {
  const modal = document.getElementById('deleteConfirmModal');
  const titleEl = document.getElementById('deleteModalTitle');
  const descEl = document.getElementById('deleteModalDesc');
  const previewEl = document.getElementById('deleteModalPreview');
  const confirmText = document.getElementById('confirmDeleteText');

  if (!modal) return;

  pendingDeleteTarget = { mode: 'all', id: null };

  if (titleEl) titleEl.textContent = 'Hapus Semua Riwayat?';
  if (descEl) descEl.textContent = 'Seluruh arsip deteksi daun selada beserta semua file gambar yang tersimpan akan dihapus secara permanen.';
  if (confirmText) confirmText.textContent = 'Hapus Semua';

  if (previewEl) {
    previewEl.innerHTML = `
      <div class="delete-preview-info" style="text-align:center; width:100%;">
        <span class="delete-preview-title">Total ${historyTotalCount} Riwayat Pemindaian</span>
        <span class="delete-preview-meta">Tindakan ini akan mengosongkan daftar riwayat</span>
      </div>
    `;
    previewEl.style.display = 'flex';
  }

  modal.classList.add('active');
}

function closeDeleteModal() {
  const modal = document.getElementById('deleteConfirmModal');
  const btnConfirm = document.getElementById('btnConfirmDelete');
  const btnCancel = document.getElementById('btnCancelDelete');
  const spinner = document.getElementById('deleteSpinner');

  if (btnConfirm && btnConfirm.dataset.loading === 'true') return;

  pendingDeleteTarget = null;
  if (spinner) spinner.style.display = 'none';
  if (btnConfirm) btnConfirm.disabled = false;
  if (btnCancel) btnCancel.disabled = false;
  if (modal) modal.classList.remove('active');
}

async function executeConfirmedDelete() {
  if (!pendingDeleteTarget) return;

  const btnConfirm = document.getElementById('btnConfirmDelete');
  const btnCancel = document.getElementById('btnCancelDelete');
  const spinner = document.getElementById('deleteSpinner');
  const confirmText = document.getElementById('confirmDeleteText');
  const descEl = document.getElementById('deleteModalDesc');

  if (btnConfirm) {
    btnConfirm.disabled = true;
    btnConfirm.dataset.loading = 'true';
  }
  if (btnCancel) btnCancel.disabled = true;
  if (spinner) spinner.style.display = 'inline-block';
  if (confirmText) confirmText.textContent = 'Menghapus...';

  try {
    const target = pendingDeleteTarget;
    if (target.mode === 'all') {
      await api.deleteAllDetections();
    } else if (target.id != null) {
      await api.deleteDetection(target.id);
    }

    if (btnConfirm) btnConfirm.dataset.loading = 'false';
    closeDeleteModal();

    // Hitung halaman tujuan agar tidak tertinggal di halaman kosong
    let nextPage = 1;
    if (target.mode === 'single') {
      const remainingOnPage = historyItemsCache.size - 1;
      nextPage = (remainingOnPage <= 0 && historyCurrentPage > 1)
        ? historyCurrentPage - 1
        : historyCurrentPage;
    }

    await loadHistoryTable(nextPage);
    if (typeof refreshDashboardData === 'function') refreshDashboardData();
  } catch (err) {
    if (btnConfirm) {
      btnConfirm.disabled = false;
      btnConfirm.dataset.loading = 'false';
    }
    if (btnCancel) btnCancel.disabled = false;
    if (spinner) spinner.style.display = 'none';
    if (confirmText) confirmText.textContent = 'Coba Lagi';
    if (descEl) {
      descEl.textContent = err.message || 'Gagal menghapus data riwayat. Silakan coba lagi.';
    }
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
