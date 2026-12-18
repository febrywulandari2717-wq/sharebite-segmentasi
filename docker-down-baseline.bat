@echo off
docker compose -f docker-compose.baseline.yml down
echo Selesai (data tetap ada). Untuk menghapus data: docker compose -f docker-compose.baseline.yml down -v
