/**
 * monitoring.js - Penanganan Visualisasi Grafik Sensor (Chart.js)
 */

let miniChartInstance = null;
let tempChartInstance = null;
let humChartInstance = null;
let soilChartInstance = null;

let currentMonitoringHours = 24;

function initMonitoringModule() {
  initCharts();
  setupFilterToolbar();
  loadSensorHistory(currentMonitoringHours);
}

/**
 * Inisialisasi instance Chart.js
 */
function initCharts() {
  const commonOptions = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: 'index',
      intersect: false,
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#0f172a',
        titleFont: { size: 12, family: 'Inter' },
        bodyFont: { size: 12, family: 'Inter' },
        padding: 10,
        cornerRadius: 6,
      }
    },
    scales: {
      x: {
        grid: { color: '#f1f5f9' },
        ticks: { font: { size: 10, family: 'Inter' }, color: '#64748b' }
      },
      y: {
        grid: { color: '#f1f5f9' },
        ticks: { font: { size: 10, family: 'Inter' }, color: '#64748b' }
      }
    }
  };

  // 1. Mini Chart Dashboard (Suhu + Hum)
  const miniCtx = document.getElementById('miniSensorChart');
  if (miniCtx) {
    miniChartInstance = new Chart(miniCtx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          {
            label: 'Suhu (°C)',
            data: [],
            borderColor: '#f97316',
            backgroundColor: 'rgba(249, 115, 22, 0.1)',
            fill: true,
            tension: 0.3,
            borderWidth: 2,
            pointRadius: 2,
          },
          {
            label: 'Kelembapan (%)',
            data: [],
            borderColor: '#0284c7',
            backgroundColor: 'rgba(2, 132, 199, 0.1)',
            fill: true,
            tension: 0.3,
            borderWidth: 2,
            pointRadius: 2,
          }
        ]
      },
      options: {
        ...commonOptions,
        plugins: {
          ...commonOptions.plugins,
          legend: { display: true, position: 'top' }
        }
      }
    });
  }

  // 2. Temp Chart
  const tempCtx = document.getElementById('tempChart');
  if (tempCtx) {
    tempChartInstance = new Chart(tempCtx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [{
          label: 'Suhu Udara (°C)',
          data: [],
          borderColor: '#f97316',
          backgroundColor: 'rgba(249, 115, 22, 0.1)',
          fill: true,
          tension: 0.3,
          borderWidth: 2,
          pointRadius: 3,
        }]
      },
      options: commonOptions
    });
  }

  // 3. Humidity Chart
  const humCtx = document.getElementById('humChart');
  if (humCtx) {
    humChartInstance = new Chart(humCtx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [{
          label: 'Kelembapan Udara (%)',
          data: [],
          borderColor: '#0284c7',
          backgroundColor: 'rgba(2, 132, 199, 0.1)',
          fill: true,
          tension: 0.3,
          borderWidth: 2,
          pointRadius: 3,
        }]
      },
      options: commonOptions
    });
  }

  // 4. Soil Chart
  const soilCtx = document.getElementById('soilChart');
  if (soilCtx) {
    soilChartInstance = new Chart(soilCtx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [{
          label: 'Soil Moisture (ADC Raw)',
          data: [],
          borderColor: '#10b981',
          backgroundColor: 'rgba(16, 185, 129, 0.1)',
          fill: true,
          tension: 0.3,
          borderWidth: 2,
          pointRadius: 3,
        }]
      },
      options: commonOptions
    });
  }
}

/**
 * Filter rentang waktu monitoring
 */
function setupFilterToolbar() {
  const buttons = document.querySelectorAll('#timeFilterButtons .btn-filter');
  buttons.forEach(btn => {
    btn.addEventListener('click', () => {
      buttons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentMonitoringHours = parseInt(btn.getAttribute('data-hours'), 10) || 24;
      loadSensorHistory(currentMonitoringHours);
    });
  });
}

/**
 * Ambil riwayat sensor dan perbarui grafik
 */
async function loadSensorHistory(hours = 24) {
  const end = new Date().toISOString();
  const start = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

  try {
    const data = await api.getSensorHistory(start, end);
    updateChartsData(data);
  } catch (err) {
    console.warn('Sensor history not available yet:', err.message);
  }
}

/**
 * Render data array ke semua grafik
 */
function updateChartsData(records) {
  if (!Array.isArray(records)) return;

  const labels = [];
  const tempData = [];
  const humData = [];
  const soilData = [];

  records.forEach(r => {
    const d = (typeof api !== 'undefined' && api.parseDate) ? api.parseDate(r.timestamp) : new Date(r.timestamp);
    const timeLabel = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    labels.push(timeLabel);
    tempData.push(r.temperature_c);
    humData.push(r.humidity_pct);
    soilData.push(r.soil_moisture_raw);
  });

  // Update Mini Chart
  if (miniChartInstance) {
    miniChartInstance.data.labels = labels.slice(-20);
    miniChartInstance.data.datasets[0].data = tempData.slice(-20);
    miniChartInstance.data.datasets[1].data = humData.slice(-20);
    miniChartInstance.update();
  }

  // Update Temp Chart
  if (tempChartInstance) {
    tempChartInstance.data.labels = labels;
    tempChartInstance.data.datasets[0].data = tempData;
    tempChartInstance.update();
  }

  // Update Hum Chart
  if (humChartInstance) {
    humChartInstance.data.labels = labels;
    humChartInstance.data.datasets[0].data = humData;
    humChartInstance.update();
  }

  // Update Soil Chart
  if (soilChartInstance) {
    soilChartInstance.data.labels = labels;
    soilChartInstance.data.datasets[0].data = soilData;
    soilChartInstance.update();
  }

  // Update live badges
  if (records.length > 0) {
    const latest = records[records.length - 1];
    const bTemp = document.getElementById('currentTempBadge');
    const bHum = document.getElementById('currentHumBadge');
    const bSoil = document.getElementById('currentSoilBadge');

    if (bTemp && latest.temperature_c != null) bTemp.textContent = `${latest.temperature_c.toFixed(1)} °C`;
    if (bHum && latest.humidity_pct != null) bHum.textContent = `${latest.humidity_pct.toFixed(1)} %`;
    if (bSoil && latest.soil_moisture_raw != null) bSoil.textContent = `${latest.soil_moisture_raw}`;
  }
}

/**
 * Menerima satu data telemetry baru dari WebSocket dan menambahkannya ke grafik secara live
 */
function pushRealtimeSensorData(reading) {
  const d = (typeof api !== 'undefined' && api.parseDate) ? api.parseDate(reading.timestamp || Date.now()) : new Date(reading.timestamp || Date.now());
  const timeLabel = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

  [miniChartInstance, tempChartInstance, humChartInstance, soilChartInstance].forEach(chart => {
    if (!chart) return;
    if (chart.data.labels.length > 50) {
      chart.data.labels.shift();
    }
    chart.data.labels.push(timeLabel);
  });

  if (miniChartInstance) {
    miniChartInstance.data.datasets[0].data.push(reading.temperature_c);
    miniChartInstance.data.datasets[1].data.push(reading.humidity_pct);
    miniChartInstance.update();
  }

  if (tempChartInstance && reading.temperature_c != null) {
    tempChartInstance.data.datasets[0].data.push(reading.temperature_c);
    tempChartInstance.update();
  }

  if (humChartInstance && reading.humidity_pct != null) {
    humChartInstance.data.datasets[0].data.push(reading.humidity_pct);
    humChartInstance.update();
  }

  if (soilChartInstance && reading.soil_moisture_raw != null) {
    soilChartInstance.data.datasets[0].data.push(reading.soil_moisture_raw);
    soilChartInstance.update();
  }
}
