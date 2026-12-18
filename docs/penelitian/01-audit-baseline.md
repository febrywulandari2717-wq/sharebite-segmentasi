# 01 · Audit ShareBite sebelum perbaikan (baseline)

Sumber: `docker-compose.baseline.yml` (salinan beku konfigurasi awal), `docker/baseline/*`, dan kode tiap layanan.
Semua temuan di bawah berasal dari pembacaan berkas; **stack baseline belum dijalankan oleh penyusun dokumen ini** (lihat
"Status verifikasi" di akhir). Angka eksperimen sebenarnya harus berasal dari `experiments/run.js`.

## A. Temuan jaringan dan eksposur

| # | Temuan baseline | Dampak | Perbaikan |
|---|---|---|---|
| N1 | Satu jaringan bawaan Compose untuk semua container | Setiap container dapat menjangkau semua container lain, termasuk gateway → database | Jaringan `edge`, `backend`, `data_food`, `data_request`, `data_donation` |
| N2 | Port `5001`, `5002`, `8003` dipublikasikan ke host | Layanan internal dapat diakses langsung, melewati gateway | Dihapus; hanya `web` yang punya `ports:` |
| N3 | Port database `3307` dipublikasikan | Database terbuka ke host/jaringan | Dihapus; akses admin via `docker compose exec` |
| N4 | **Satu** server MariaDB berisi tiga database | Satu titik kegagalan; segmentasi jaringan antar-database tidak mungkin | Tiga container `db-food`, `db-request`, `db-donation`, masing-masing volume sendiri |
| N5 | Gateway Nginx hanya HTTP | Token JWT dan password terkirim tanpa enkripsi | HTTPS (TLS 1.2/1.3), HTTP hanya redirect |
| N6 | Gateway meneruskan semua path termasuk `/food/internal/`, `/request/internal/`, `/identity/api/v1/internal/` | Endpoint internal terjangkau dari luar (hanya dijaga `X-Service-Key`) | Diblokir 403 di gateway; `X-Service-Key` dikosongkan pada proxy |
| N7 | `proxy_pass` memakai nama host statis | Nginx me-resolve IP **sekali saat start**: gateway gagal start bila satu layanan mati, dan 502 menetap bila container dibuat ulang (IP berubah) | `resolver 127.0.0.11` + `proxy_pass` berbasis variabel |
| N8 | `backend`/`data` tidak punya batasan keluar | Container dapat membuka koneksi ke internet | Jaringan `internal: true` (tanpa rute keluar) |

## B. Temuan kontrol akses, rahasia, dan autentikasi

| # | Temuan baseline | Perbaikan |
|---|---|---|
| S1 | Password DB, kunci layanan, `APP_KEY`, dan password admin memiliki **nilai bawaan di compose** (mis. `root-dev-password`, `Admin12345`) | Compose memakai `${VAR:?}` tanpa default; `node scripts/init-env.js` membuat rahasia acak |
| S2 | Aplikasi memakai akun per layanan (bagus) tetapi `MARIADB_ROOT_PASSWORD` tunggal dan `GRANT ALL` pada DB masing-masing | Akun layanan dibuat oleh image (`MARIADB_USER`) pada DB-nya sendiri; password root terpisah per DB |
| S3 | `REQUEST_SERVICE_KEY` dan `DONATION_SERVICE_KEY` disuntikkan ke **semua** layanan | Tiap layanan hanya menerima kunci yang dibutuhkan (Donation hanya `DONATION_SERVICE_KEY`) |
| S4 | Satu volume `jwt_keys` (berisi kunci **privat**) dipasang pada Food dan Request | Volume dipisah: `jwt_private` hanya ke Donation, `jwt_public` ke semua |
| S5 | Kode memakai nilai kunci bawaan bila environment kosong | Guard: di `production` layanan menolak start bila kunci kosong/bawaan |
| S6 | Akun demo (`SEED_DEMO=true`) aktif secara bawaan | Bawaan `false`; `init-env.js` hanya mengaktifkannya pada mode development |
| S7 | Container berjalan dengan capability bawaan | `cap_drop: ALL` pada layanan aplikasi, `no-new-privileges` pada semua |
| S8 | `.gitignore` tidak menyediakan `.env.example` yang aman | `.env.example` tanpa nilai; `.env` tetap di-ignore |

## C. Hasil audit JWT (tidak diubah karena sudah benar)

| Pemeriksaan | Hasil | Bukti |
|---|---|---|
| Token ditandatangani | RS256 (asimetris) | `JwtService.php`: `JWT::encode(..., 'RS256')` |
| Algoritma dipaksa (anti `alg=none`/downgrade) | Ya | `auth.py`: `algorithms=["RS256"]`; `auth.js`: `algorithms: ['RS256']`; `Key(..., 'RS256')` |
| Signature, `iss`, `aud`, `exp` divalidasi | Ya | `auth.py`/`auth.js` memeriksa issuer & audience; `ExpiredSignatureError` ditangani |
| Access token berumur pendek | 900 detik (15 menit); refresh token 7 hari, di-hash & dirotasi | `JWT_ACCESS_TTL=900` |
| Food/Request hanya memegang kunci **publik** | Ya (setelah perbaikan S4 juga secara volume) | compose |
| 401 vs 403 dibedakan | Ya (`UNAUTHENTICATED` 401, `FORBIDDEN` 403) | `errors.js`, `AppError` |
| Endpoint internal memakai `X-Service-Key` | Ya, perbandingan *constant-time* | `service_key.py`, `serviceKey.js`, `ServiceKeyMiddleware.php` |
| Identitas dari klaim `sub`, bukan body | Ya | `docs/architecture.md` §2 |

Batasan yang diketahui (tercatat di `docs/architecture.md`): token yang sudah terbit tetap valid di Food/Request sampai kedaluwarsa walau akun
dinonaktifkan. Tidak diubah karena menyentuh desain autentikasi, bukan deployment/jaringan.

## D. Ketergantungan antar-layanan (dari kode)

```
Login/refresh/JWT (Donation)  ── hanya  Donation + db-donation        (Food & Request memverifikasi JWT secara offline dengan kunci publik)
Katalog makanan (Food)         ── hanya  Food + db-food
Buat permintaan (Request)      ── Request + db-request  → Food + db-food   (reservasi stok sinkron; saga + kompensasi)
Notifikasi/audit dari Request  ── best-effort ke Donation (gagal = dicatat, operasi utama tetap jalan)
Audit admin dari Food          ── best-effort ke Donation (thread terpisah, timeout 3 dtk)
Jadwalkan donasi (Donation)    ── Donation + db-donation → Request (getRequest sinkron: Request mati ⇒ 503; callback status gagal ⇒ sync_pending)
Gateway                        ── semua fitur lewat gateway; gateway mati ⇒ seluruh akses web terhenti
```

Konsekuensi untuk hipotesis uji ketahanan: mematikan Food **tidak** seharusnya mematikan login; mematikan Donation mematikan login tetapi tidak katalog.
Ini hanyalah hipotesis dari pembacaan kode — kolom `matches_dependency_map` pada `resilience.csv` membandingkannya dengan hasil nyata.

## E. Status verifikasi
- Dokumentasi asli (`docs/docker.md`) menyatakan `docker compose build/up` belum pernah dijalankan end-to-end oleh penyusunnya; hanya emulasi native.
- Perubahan pada paket ini divalidasi dengan: parsing YAML Compose, `node --check`, uji unit kecil untuk retry/guard rahasia, dan uji alur skrip eksperimen
  terhadap Docker CLI tiruan. **Belum dijalankan** dengan Docker sungguhan: build image, `up`, konfigurasi nginx (`nginx -t`), dan seluruh eksperimen.
  Jalankan langkah di `05-protokol-eksperimen.md` pada mesin Anda dan laporkan bila ada yang gagal.
