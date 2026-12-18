# ShareBite

Platform food-sharing: marketplace makanan berlebih, manajemen donasi, reservasi & pengambilan, komunitas (kampanye, poin, badge, peringkat), notifikasi, analitik dampak, serta moderasi admin. Proyek mata kuliah Cloud Computing.

| Bagian | Teknologi | Lokasi | Port |
|---|---|---|---|
| Website | HTML5, CSS3, JavaScript (tanpa framework; design system sendiri) | `frontend/web` | 8080 |
| Food Service | Python, Flask, SQLAlchemy | `services/food-service` | 5001 |
| Request Service | Node.js, Express | `services/request-service` | 5002 |
| Donation + Identity Service | PHP, Laravel 12 | `services/donation-service` | 8003 |
| Android | React Native + Expo SDK 57 (belum diperbarui pada tahap ini) | `frontend/mobile` | – |
| Database | MySQL XAMPP — 3 database terpisah | – | 3306 |

## Menjalankan (Windows)
- **Sudah punya versi sebelumnya?** Ekstrak zip *menimpa* folder lama (file `.env`, `vendor/`, `node_modules/`, `.venv/`, kunci di `keys/`, dan data database tidak ikut ditimpa/dihapus), lalu jalankan **`update.bat`** (sinkron `.env`, `composer install`, `npm install`, `php artisan migrate`). Setelah itu `start-all.bat`.
- **Instalasi baru:** Start MySQL XAMPP → `setup.bat` → `start-all.bat` (membuka http://127.0.0.1:8080).

Akun: admin `admin@sharebite.local` / `Admin12345`; demo `donor@sharebite.local`, `penerima@sharebite.local` / `Rahasia123`. Pengingat pengambilan: `php artisan schedule:work` (opsional) atau `php artisan donations:remind`.

## Docker Compose (segmentasi jaringan)
```bash
node scripts/init-env.js            # membuat .env berisi rahasia acak (sekali; --prod untuk production)
docker compose up -d --build        # lalu buka https://localhost:8443 (sertifikat self-signed)
```
Hanya gateway Nginx yang terbuka ke host (HTTPS 8443, HTTP 8080 → redirect). Food/Request/Donation dan tiga database (`db-food`, `db-request`, `db-donation`)
berada di jaringan `backend` dan `data_*` yang internal. Konfigurasi sebelum perbaikan dibekukan di `docker-compose.baseline.yml` untuk eksperimen.
Detail: [docs/docker.md](docs/docker.md) · penelitian: [docs/penelitian/](docs/penelitian/). Hentikan stack XAMPP/native (`stop-all.bat`) sebelum memakai Docker.

## Eksperimen penelitian
`node experiments/run.js all --profile baseline|segmented --label <nama>` lalu `node experiments/analyze.js <baseline> <segmented>` — lihat [protokol](docs/penelitian/05-protokol-eksperimen.md).

## Dokumentasi
[Docker](docs/docker.md) · [Penelitian](docs/penelitian/01-audit-baseline.md) · [Laporan pengembangan](docs/laporan-pengembangan.md) · [Arsitektur](docs/architecture.md) · [Kontrak API](docs/api-contracts.md) · [Database](docs/database-design.md) · [Setup lokal](docs/setup-local.md) · [Pengujian](docs/testing.md) · [Panduan demo](docs/demo-guide.md) · [Checklist](docs/checklist.md)

## Status verifikasi
Food 39 · Request 47 · Laravel 49 tes lulus; E2E lintas service 102 pemeriksaan lulus; 44 uji pemuatan halaman website lulus. Interaksi di browser sungguhan dan aplikasi Android belum diuji manual — lihat [docs/testing.md](docs/testing.md).
