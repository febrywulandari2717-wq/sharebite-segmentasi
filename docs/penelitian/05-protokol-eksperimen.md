# 05 · Protokol eksperimen

## Prasyarat
- Docker Desktop/Engine + Compose v2, Node.js 18+, `git`.
- Satu stack aktif pada satu waktu (port host sama). Matikan stack lain dulu.
- Untuk `resilience`: tambahkan `LOGIN_RATE_LIMIT=1000` di `.env` (sementara), karena login diuji berulang. Kembalikan setelah selesai.

## Tahap 1 — Baseline (sebelum)
```bash
node scripts/init-env.js                                   # .env (sekali)
docker compose -f docker-compose.baseline.yml up -d --build
node experiments/run.js all --profile baseline --label baseline
docker compose -f docker-compose.baseline.yml down        # data tetap; tambahkan -v bila ingin mulai bersih
```
## Tahap 2–3 — Segmentasi lalu pengujian ulang (sesudah)
```bash
docker compose up -d --build
node experiments/run.js all --profile segmented --label segmented
```
Gunakan `--n`, `--repeat`, `--probes`, dan kondisi mesin yang sama di kedua profil (jumlah ulangan konsisten; hasil mentah disimpan).
## Tahap 4 — Ketahanan
Termasuk dalam `all` (mode `stop`). Ulangi dengan `--mode crash` untuk menguji restart policy:
```bash
node experiments/run.js resilience --profile segmented --label segmented-crash --mode crash
```
## Tahap 5 — Analisis
```bash
node experiments/analyze.js experiments/results/baseline_<waktu> experiments/results/segmented_<waktu>
```
Menghasilkan `comparison.csv/md` dan grafik `chart-*.svg`.

## Apa yang diukur
| Berkas | Isi | Indikator |
|---|---|---|
| `exposure_ports.csv`, `network_membership.csv` | port terpublikasi, jaringan per container | Eksposur layanan, jumlah jaringan |
| `reachability.csv` | uji TCP **dari dalam container sumber** + dari host | Authorized access success rate, Unauthorized access blocking rate |
| `db_access.csv` | koneksi DB dengan kredensial layanan sendiri | lapis ke-3; menunjukkan *di lapis mana* akses diblokir |
| `app_access.csv` | 401/403, endpoint internal via gateway | autentikasi vs otorisasi |
| `performance_raw/summary.csv` | N sampel/endpoint (mean, sd, median, p95) | Response time |
| `resilience.csv` | per skenario: fitur terdampak, login, ketersediaan, waktu pemulihan, kesesuaian dengan peta ketergantungan | Ketahanan, ketersediaan, recovery time, failure impact |
| `persistence.csv` | data marker setelah container DB dibuat ulang | Persistensi (volume) |
| `meta.json`, `summary.json` | versi Docker/Node/OS, opsi, ringkasan | reprodusibilitas |

Rumus: *Authorized success* = akses diizinkan & berhasil ÷ akses diizinkan; *Unauthorized blocking* = akses tidak diizinkan & terblokir ÷ akses tidak diizinkan;
*Service availability* = probe sukses ÷ total probe selama gangguan; *Recovery time* = detik dari `docker start` (atau `kill` pada mode crash) sampai semua fitur sukses.

## Validitas dan batasan (tulis di artikel)
1. Uji "komputer luar" dari host Docker hanya aproksimasi; ulangi dari mesin lain (`--host-target`) untuk VM cloud.
2. Docker Network bukan Security Group; hasil lokal = evaluasi segmentasi **container**. Klaim Security Group hanya bila diuji pada cloud sungguhan.
3. Response time sesudah mencakup TLS; baseline HTTP. Jelaskan, atau ukur baseline lewat HTTPS dengan `--base`.
4. Pada baseline satu server DB: skenario "DB mati" mematikan ketiga database sekaligus (satu skenario `mysql`); sesudah, tiga skenario terpisah — itu sendiri bagian temuan.
5. Login dibatasi 10x/15 menit per IP+email; `rate_limited_invalid=true` pada CSV berarti data tidak valid — ulangi dengan `LOGIN_RATE_LIMIT` dinaikkan.
6. Jalankan beberapa kali (mis. 3 sesi) dan laporkan variasi; satu sesi bukan bukti statistik.
7. Tidak ada angka hasil di repositori ini: semua harus berasal dari eksekusi Anda.

## Pengujian manual yang tetap diperlukan
Screenshot `docker compose ps`, hasil `run.js`, browser (login & fitur saat container dimatikan), `nmap`, dan uji SSH tanpa izin (VM cloud).
Aplikasi Android (`frontend/mobile`) memakai alamat port langsung (`src/config.js`) dan **perlu diarahkan ke gateway HTTPS** bila dipakai; tidak diuji.
