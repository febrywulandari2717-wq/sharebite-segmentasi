@echo off
rem BASELINE (sebelum perbaikan) untuk eksperimen penelitian. Hentikan docker-up.bat dahulu (port sama).
docker compose -f docker-compose.baseline.yml up -d --build || goto :error
timeout /t 30 >nul
docker compose -f docker-compose.baseline.yml ps
goto :eof
:error
echo Gagal. Jalankan: docker compose -f docker-compose.baseline.yml logs
exit /b 1
