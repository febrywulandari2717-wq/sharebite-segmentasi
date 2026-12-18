@echo off
rem Menjalankan ShareBite (versi segmentasi jaringan) dengan Docker Compose. Docker Desktop harus berjalan.
if not exist .env (
  echo Membuat .env berisi rahasia acak...
  node scripts\init-env.js || goto :error
)
docker compose up -d --build || goto :error
echo Menunggu semua service sehat...
timeout /t 30 >nul
docker compose ps
echo Gateway HTTPS memakai sertifikat self-signed: peringatan browser itu normal untuk lokal.
start https://localhost:8443
goto :eof
:error
echo Gagal. Jalankan: docker compose logs
exit /b 1
