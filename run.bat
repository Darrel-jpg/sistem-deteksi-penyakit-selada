@echo off
setlocal enabledelayedexpansion
title Server Deteksi Penyakit Selada dan IoT
echo ===================================================
echo   Memulai Server Deteksi Penyakit Selada dan IoT
echo ===================================================

:: 1. Deteksi Interpreter Python secara Otomatis
set "PYTHON_EXE="

if exist "%~dp0.venv\Scripts\python.exe" (
    set "PYTHON_EXE=%~dp0.venv\Scripts\python.exe"
) else if exist "%~dp0backend\.venv\Scripts\python.exe" (
    set "PYTHON_EXE=%~dp0backend\.venv\Scripts\python.exe"
) else if exist "%~dp0venv\Scripts\python.exe" (
    set "PYTHON_EXE=%~dp0venv\Scripts\python.exe"
)

if "%PYTHON_EXE%"=="" (
    python --version >nul 2>&1
    if !errorlevel! equ 0 set "PYTHON_EXE=python"
)

if "%PYTHON_EXE%"=="" (
    py --version >nul 2>&1
    if !errorlevel! equ 0 set "PYTHON_EXE=py"
)

if "%PYTHON_EXE%"=="" (
    if exist "%LOCALAPPDATA%\Python\pythoncore-3.14-64\python.exe" (
        set "PYTHON_EXE=%LOCALAPPDATA%\Python\pythoncore-3.14-64\python.exe"
    )
)

if "%PYTHON_EXE%"=="" (
    echo [ERROR] Python tidak ditemukan di komputer ini!
    echo Silakan install Python 3.10+ dari https://www.python.org/
    echo dan pastikan centang opsi "Add Python to PATH" saat instalasi.
    echo.
    pause
    exit /b 1
)

:: 2. Buat backend\.env otomatis jika belum ada (dari .env.example)
if not exist "%~dp0backend\.env" (
    if exist "%~dp0backend\.env.example" (
        echo [INFO] Membuat file backend\.env dari template .env.example...
        copy "%~dp0backend\.env.example" "%~dp0backend\.env" >nul
    )
)

:: 3. Cek apakah package uvicorn & fastapi sudah terpasang
"%PYTHON_EXE%" -c "import uvicorn, fastapi" >nul 2>&1
if !errorlevel! neq 0 (
    echo [INFO] Modul belum lengkap. Memasang dependencies dari backend\requirements.txt...
    "%PYTHON_EXE%" -m pip install -r "%~dp0backend\requirements.txt"
    if !errorlevel! neq 0 (
        echo [ERROR] Gagal memasang modul. Coba pasang manual dengan: pip install -r backend\requirements.txt
        pause
        exit /b 1
    )
)

echo Interpreter  : %PYTHON_EXE%
echo Akses website: http://localhost:8000
echo Tekan Ctrl+C untuk menghentikan server.
echo ===================================================
echo.

cd /d "%~dp0backend"
"%PYTHON_EXE%" -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
pause
