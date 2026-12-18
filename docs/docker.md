# Menjalankan ShareBite dengan Docker Compose

## Perintah
```bash
docker compose up -d --build     # build image + jalankan semua (pertama kali beberapa menit)
docker compose ps                # semua service harus "healthy"
docker compose logs -f           # log semua service (atau: logs -f donation-service)
docker compose down              # hentikan (data tetap ada di volume)
docker compose down -v           # hentikan DAN hapus data (database, foto, kunci JWT)
```
Opsional: salin `.env.docker.example` menjadi `.env` untuk mengganti port/password. Tanpa `.env`, nilai bawaan pengembangan dipakai.

## Alamat
| Apa | Alamat |
|---|---|
| **Website + gateway** | https://localhost:8443 (HTTP http://localhost:8080 hanya redirect) |
| Food / Request / Donation | hanya lewat gateway: `/food/`, `/request/`, `/identity/` (mis. https://localhost:8443/identity/api/health) |
| Database | tidak dipublikasikan; admin: `docker compose exec db-food mariadb -uroot -p` |

Buat `.env` dulu: `node scripts/init-env.js` (akun admin dicetak sekali; akun demo `donor@sharebite.local`/`penerima@sharebite.local` password `Rahasia123` hanya pada mode development).
Port lokal dapat diubah lewat `WEB_HTTP_PORT`/`WEB_HTTPS_PORT`. Port 5001/5002/8003/3307 **tidak lagi** terbuka; untuk memakai versi lama gunakan `docker-compose.baseline.yml`.

## Isi stack
| Service | Image | Peran |
|---|---|---|
| `db-food`, `db-request`, `db-donation` | mariadb:10.11 | satu container + satu volume per layanan; akun layanan dibuat lewat `MARIADB_USER`; jaringan `data_*` masing-masing |
| `keygen` | node:20-alpine | membuat pasangan kunci JWT RS256 sekali di volume `jwt_keys` (selesai lalu berhenti) |
| `food-service` | python:3.12-slim + gunicorn | Flask; tabel & 6 kategori dibuat otomatis; foto di volume `food_uploads` |
| `request-service` | node:20-alpine | Express; tabel dibuat otomatis; rekonsiliasi berkala di dalam proses |
| `donation-service` | php:8.3-cli | Laravel; entrypoint menunggu DB → `migrate` → seed admin (+demo) → `artisan serve` (4 worker) |
| `donation-scheduler` | image sama | `schedule:work` — pengingat pengambilan tiap jam |
| `web` | nginx:1.27-alpine | website statis + gateway HTTPS (`/food/`, `/request/`, `/identity/`); `/…/internal/` diblokir 403 |

Urutan start: db-* & keygen → food/request/donation → web.

## Keamanan & produksi
- Ganti semua password/kunci di `.env` sebelum dipakai di luar komputer sendiri (`APP_KEY` bawaan hanya untuk pengembangan).
- Kunci privat JWT hanya di volume `jwt_private` (hanya Donation); kunci publik di `jwt_public`.
- Gateway ber-HTTPS; sertifikat self-signed otomatis, ganti dengan sertifikat asli di volume `tls_certs` (lihat docs/penelitian/04-deployment-cloud.md).
- Password database hanya dipakai saat volume dibuat pertama kali; mengubahnya sesudahnya memerlukan `down -v` (menghapus data) atau `ALTER USER` manual.

## Data & pemeliharaan
```bash
docker compose exec db-food sh -c 'mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --databases sharebite_food' > backup-food.sql   # ulangi untuk db-request / db-donation
docker compose exec donation-service php artisan donations:remind        # pengingat manual
docker compose exec donation-service php artisan migrate --force         # setelah update kode
docker compose up -d --build food-service                                # rebuild satu service
```
Jangan menjalankan stack XAMPP/native pada port yang sama (8080/8443) saat Docker aktif — jalankan `stop-all.bat` dulu. Database Docker tidak memakai port host sama sekali.

## Troubleshooting
| Gejala | Solusi |
|---|---|
| `port is already allocated` | ubah `*_PORT` di `.env` atau hentikan proses lain (`stop-all.bat`) |
| `donation-service` unhealthy / lama | `docker compose logs donation-service` — biasanya menunggu DB atau migrasi; tunggu ±1 menit saat pertama |
| `Access denied` ke database | password di `.env` berbeda dari yang dipakai saat volume dibuat → `docker compose down -v` lalu `up` lagi |
| Website tampil tapi login gagal "tidak dapat terhubung" | buka http://localhost:8080 (bukan file HTML langsung); cek `docker compose ps` |
| Build lambat/gagal di `composer install` | butuh internet ke packagist.org; ulangi `docker compose build donation-service` |

## Status verifikasi Docker (jujur)
Lingkungan tempat paket ini disusun **tidak dapat mengunduh image dasar** (Docker Hub tidak terjangkau), sehingga `docker compose build/up` **belum pernah dijalankan end-to-end**. Yang sudah diverifikasi:
- `docker compose config` — file Compose valid (Docker Compose v2.40).
- Daemon Docker menerima konteks build dan mem-parse Dockerfile sampai langkah `FROM` (gagal hanya karena registry tidak terjangkau).
- **Emulasi native dengan topologi identik** — konteks build sesuai `.dockerignore`, langkah `RUN` yang sama (`pip install -r requirements.txt`, `npm ci --omit=dev`), nama host yang sama (`mysql`, `food-service`, `request-service`, `donation-service`), variabel lingkungan yang sama tanpa file `.env`, **skrip init MariaDB asli** (database + user terpisah; isolasi antar-user diperiksa), **entrypoint Laravel asli** (tunggu DB → migrate → seed → serve), `gunicorn --preload -w 2`, `php artisan serve --no-reload` dengan `PHP_CLI_SERVER_WORKERS=4`, dan **nginx dengan `nginx.conf` asli**. Hasil: ketiga service + gateway sehat; E2E lewat gateway **102/102 lulus**; 44 uji halaman lewat gateway lulus.
- Bug yang ditemukan lewat emulasi dan sudah diperbaiki: init DB gagal saat password root kosong; lokasi regex `.png` pada nginx mengalahkan proxy `/food/` (foto tidak terkirim) → memakai `location ^~`.

Belum teruji: kompilasi image sebenarnya (`apt`/`composer install`/`docker-php-ext-install pdo_mysql` di dalam build), izin file pada volume sebagai user non-root, dan perilaku healthcheck di dalam container. Jika `docker compose up` gagal di komputer Anda, kirimkan keluaran `docker compose logs` agar saya perbaiki.

## Catatan perubahan segmentasi
Status di atas ("Status verifikasi Docker") menggambarkan paket awal. Konfigurasi tersegmentasi, TLS, dan skrip eksperimen **belum dijalankan dengan Docker sungguhan** oleh penyusunnya; lihat docs/penelitian/01-audit-baseline.md §E.
