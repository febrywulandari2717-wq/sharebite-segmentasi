# 03 · Matriks komunikasi dan kontrol akses

Prinsip: **default deny**, **least privilege**, **defense in depth**. Setiap aturan di bawah punya alasan dan pengujinya (ID di `experiments/run.js`).

## Matriks komunikasi (diverifikasi terhadap kode)

| ID | Sumber | Tujuan | Port | Status | Alasan | Mekanisme penegak |
|---|---|---|---:|---|---|---|
| – | Internet | Gateway | 443 (80 → redirect) | Diizinkan | Satu-satunya pintu masuk publik | `ports:` hanya di `web` |
| T01 | Gateway | Food | 5001 | Diizinkan | Meneruskan `/food/` | jaringan `backend` |
| T02 | Gateway | Request | 5002 | Diizinkan | Meneruskan `/request/` | `backend` |
| T03 | Gateway | Donation | 8003 | Diizinkan | Meneruskan `/identity/` | `backend` |
| T04 | Food | DB Food | 3306 | Diizinkan | Database miliknya | `data_food` |
| T05 | Request | DB Request | 3306 | Diizinkan | Database miliknya | `data_request` |
| T06 | Donation | DB Donation | 3306 | Diizinkan | Database miliknya | `data_donation` |
| T17 | Request | Food | 5001 | Diizinkan | Reservasi/konfirmasi/pelepasan stok | `backend` + `X-Service-Key` |
| T18 | Request | Donation | 8003 | Diizinkan | Notifikasi & audit (best-effort) | `backend` + `X-Service-Key` |
| T19 | Donation | Request | 5002 | Diizinkan | Callback status donasi; baca permintaan | `backend` + `X-Service-Key` |
| T20 | Food | Donation | 8003 | Diizinkan | Audit log aksi admin | `backend` + `X-Service-Key` |
| T07/T13 | Food | DB Request / DB Donation | 3306 | **Ditolak** | Layanan tidak boleh menyentuh data layanan lain | tidak berbagi jaringan data |
| T08/T14 | Request | DB Food / DB Donation | 3306 | **Ditolak** | idem | idem |
| T15/T16 | Donation | DB Food / DB Request | 3306 | **Ditolak** | idem | idem |
| T09 | Gateway | Semua database | 3306 | **Ditolak** | Gateway tidak perlu data | gateway tidak di jaringan `data_*` |
| H | Host/komputer luar | 5001, 5002, 8003, 3306/3307 | – | **Ditolak** | Layanan internal & DB tidak publik | tidak ada `ports:` |
| A07–A10 | Internet | `/…/internal/…` via gateway | 443 | **Ditolak** (403) | Endpoint internal bukan API publik | `location ^~ …/internal/ { return 403; }` + `X-Service-Key` |
| I01 | Food | Request | 5002 | Tidak ada alur bisnis | Tidak dapat diblokir Docker Network (lihat 02) | `X-Service-Key`/JWT (lapisan aplikasi) |
| I02 | Donation | Food | 5001 | Tidak ada alur bisnis | idem | idem |

## Tiga lapis pertahanan (defense in depth)
1. **Jaringan** — keanggotaan network (nama host tidak ter-resolve lintas segmen), `internal: true`, tanpa `ports:` kecuali gateway.
2. **Host/cloud** — Security Group / firewall host pada VM (tabel di `04-deployment-cloud.md`). *Docker Network ≠ Security Group*: Compose mengatur keanggotaan jaringan, bukan kebijakan per sumber→tujuan.
3. **Aplikasi** — JWT RS256 (401/403), `X-Service-Key` constant-time, akun DB per layanan (tanpa root), gateway memblokir `/internal/`.

## Peran (pemetaan)
| Peran | Boleh menerima dari | Boleh memanggil | Rahasia yang dipegang |
|---|---|---|---|
| Gateway | Internet | Food, Request, Donation | sertifikat TLS |
| Food | Gateway, Request | DB Food, Donation (audit) | `REQUEST_SERVICE_KEY`, `DONATION_SERVICE_KEY`, kunci publik JWT, password DB Food |
| Request | Gateway, Donation | DB Request, Food, Donation | kedua kunci layanan, kunci publik JWT, password DB Request |
| Donation | Gateway, Request, Food | DB Donation, Request | `DONATION_SERVICE_KEY`, **kunci privat** JWT, `APP_KEY`, password DB Donation |
| DB * | hanya layanan pemiliknya | – | password root (administrasi) + password akun layanan |

Catatan: `request-service` memvalidasi panggilan Donation→Request dengan `DONATION_SERVICE_KEY` (bukan kunci tersendiri) dan memanggil Food dengan `REQUEST_SERVICE_KEY`;
skema dua-kunci bawaan dipertahankan agar tidak mengubah kode otentikasi.

## Pemetaan ke Security Group cloud
| Security Group | Inbound | Sumber |
|---|---|---|
| `sg-gateway` | 443, 80 | 0.0.0.0/0 |
| `sg-admin` (bastion/SSH) | 22 | IP administrator saja |
| `sg-app` | 5001/5002/8003 | `sg-gateway`, dan antar `sg-app` sesuai T17–T20 |
| `sg-db` | 3306 | `sg-app` (per layanan bila memakai instance terpisah) |

Pada satu VM tunggal dengan Docker Compose, aturan di atas hanya efektif pada tepi VM (443/80/22). Segmentasi internal tetap dilakukan Docker Network.
Untuk mengevaluasi *Security Group Chaining* sungguhan, layanan/DB harus ditaruh pada instance/subnet terpisah.
