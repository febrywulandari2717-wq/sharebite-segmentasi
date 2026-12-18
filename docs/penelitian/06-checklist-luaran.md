# 06 · Checklist luaran dan status

| No | Luaran | Status |
|---|---|---|
| 1 | Source code ShareBite diperbaiki | **Ada** (repo ini) – belum diuji dengan Docker sungguhan |
| 2 | Docker Compose terbaru | **Ada** `docker-compose.yml` (+ `docker-compose.baseline.yml`) |
| 3 | Diagram arsitektur sebelum/sesudah | **Ada** `02-arsitektur-sebelum-sesudah.md` |
| 4 | Matriks komunikasi jaringan | **Ada** `03-…` |
| 5 | Dokumentasi aturan kontrol akses | **Ada** `03-…` |
| 6 | Screenshot pengujian koneksi | **Perlu Anda**: jalankan `run.js`, tangkap layar |
| 7 | Data eksperimen CSV | **Perlu Anda**: dihasilkan `run.js` |
| 8 | Grafik perbandingan | **Alat ada** (`analyze.js`); data dari eksekusi Anda |
| 9 | Analisis hasil | **Perlu Anda** |
| 10 | Artikel ilmiah | **Perlu Anda**; kerangka di `07-kerangka-artikel.md` |
| 11 | Dokumentasi ketergantungan antar-container | **Ada** `01-…` §D (hipotesis; dibuktikan `resilience.csv`) |
| 12 | Tabel skenario container failure | **Ada** (dalam `resilience.csv` setelah dijalankan) |
| 13 | Screenshot saat container dimatikan | **Perlu Anda** |
| 14 | Data waktu pemulihan | **Perlu Anda** (`resilience.csv`) |
| 15 | Hasil uji login & fitur lain | **Perlu Anda** (`resilience.csv`) |
| – | VM cloud + Security Group nyata | **Perlu Anda** (`04-…`) |

## Status 11 bagian perbaikan
| Bagian | Status |
|---|---|
| 1 Infrastruktur cloud | Panduan & templat saja; VM belum ada |
| 2 Docker Network & segmentasi | Selesai di konfigurasi |
| 3 Kontrol akses/Security Group | Docker-level selesai; Security Group nyata perlu VM |
| 4 API & komunikasi | Timeout sudah ada; retry terbatas ditambah; endpoint internal diblokir di gateway |
| 5 JWT | Diaudit, sudah benar, tidak diubah |
| 6 Database & persistence | Tiga DB terpisah, volume, akun layanan, tanpa port publik |
| 7 Konfigurasi & rahasia | `.env.example`, `init-env.js`, guard, tanpa default |
| 8 HTTPS & akses publik | HTTPS + redirect, gateway satu-satunya pintu; SSH/bastion = panduan |
| 9 Monitoring & dokumentasi | Dokumen ini + CSV mentah |
| 10 Pengujian keamanan | Otomatis kecuali #12 (SSH) manual |
| 11 Ketahanan | Resolver dinamis, restart policy, depends_on dilonggarkan, skenario uji otomatis |

Tidak diubah (sesuai bagian E): bahasa/framework, UI, skema DB, fitur bisnis; tidak memakai Kubernetes/ML.
