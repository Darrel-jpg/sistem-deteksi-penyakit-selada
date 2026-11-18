# Script Otomatis Menjalankan Server Deteksi Selada & IoT
Write-Host "===================================================" -ForegroundColor Green
Write-Host "  Memulai Server Deteksi Penyakit Selada & IoT" -ForegroundColor Green
Write-Host "===================================================" -ForegroundColor Green

# 1. Deteksi path Python secara dinamis
$PythonExe = ""

if (Test-Path "$PSScriptRoot\.venv\Scripts\python.exe") {
    $PythonExe = "$PSScriptRoot\.venv\Scripts\python.exe"
} elseif (Test-Path "$PSScriptRoot\backend\.venv\Scripts\python.exe") {
    $PythonExe = "$PSScriptRoot\backend\.venv\Scripts\python.exe"
} elseif (Test-Path "$PSScriptRoot\venv\Scripts\python.exe") {
    $PythonExe = "$PSScriptRoot\venv\Scripts\python.exe"
} else {
    try {
        $null = & python --version 2>$null
        if ($LASTEXITCODE -eq 0) { $PythonExe = "python" }
    } catch {}
    
    if (-not $PythonExe) {
        try {
            $null = & py --version 2>$null
            if ($LASTEXITCODE -eq 0) { $PythonExe = "py" }
        } catch {}
    }
    
    if (-not $PythonExe -and (Test-Path "$env:LOCALAPPDATA\Python\pythoncore-3.14-64\python.exe")) {
        $PythonExe = "$env:LOCALAPPDATA\Python\pythoncore-3.14-64\python.exe"
    }
}

if (-not $PythonExe) {
    Write-Host "[ERROR] Python tidak ditemukan di komputer ini!" -ForegroundColor Red
    Write-Host "Silakan install Python 3.10+ dari https://www.python.org/ dan centang 'Add Python to PATH'." -ForegroundColor Yellow
    Pause
    exit 1
}

# 2. Buat backend/.env otomatis jika belum ada
if (-not (Test-Path "$PSScriptRoot\backend\.env") -and (Test-Path "$PSScriptRoot\backend\.env.example")) {
    Write-Host "[INFO] Membuat file backend\.env dari .env.example..." -ForegroundColor Cyan
    Copy-Item "$PSScriptRoot\backend\.env.example" "$PSScriptRoot\backend\.env"
}

# 3. Cek apakah package uvicorn & fastapi sudah ada
$testModule = & $PythonExe -c "import uvicorn, fastapi" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "[INFO] Memasang dependencies dari backend\requirements.txt..." -ForegroundColor Cyan
    & $PythonExe -m pip install -r "$PSScriptRoot\backend\requirements.txt"
}

Write-Host "Interpreter  : $PythonExe" -ForegroundColor Gray
Write-Host "Akses website: http://localhost:8000" -ForegroundColor Cyan
Write-Host "Tekan Ctrl+C untuk menghentikan server." -ForegroundColor Yellow
Write-Host "===================================================" -ForegroundColor Green
Write-Host ""

Set-Location "$PSScriptRoot\backend"
& $PythonExe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
