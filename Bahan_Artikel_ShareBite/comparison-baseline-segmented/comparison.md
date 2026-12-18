# Perbandingan eksperimen: sebelum vs sesudah segmentasi

- Sebelum : `.\experiments\results\baseline-comparison-ready`
- Sesudah : `.\experiments\results\segmented-final_2026-11-19T03-27-42`

| Metrik | Satuan | Sebelum | Sesudah | Selisih | Catatan |
|---|---|---:|---:|---:|---|
| Authorized access success rate | % | 100 | 100 | 0 | 11/11 → 12/12 |
| Unauthorized access blocking rate | % | 7.1 | 100 | 92.9 | 1/14 → 14/14 |
| Unauthorized access berhasil (pelanggaran) | jumlah | 13 | 0 | -13 | sebelum: T07 T08 T09 T09b T09c T13 T14 T15 T16 H5001 H5002 H8003 H3307; sesudah: - |
| Port internal/database terbuka ke host | jumlah | 8 | 0 | -8 |  |
| Total port terpublikasi | jumlah | 10 | 4 | -6 |  |
| Jumlah jaringan Docker | jumlah | 1 | 5 | 4 |  |
| Kepatuhan uji akses database (kredensial layanan) | % | 100 | 100 | 0 |  |
| Kepatuhan uji 401/403 lewat gateway | % | 100 | 100 | 0 |  |
| Response time rata-rata (rata-rata semua endpoint) | ms | 9.25 | 10.29 | 1.04 | sesudah memakai HTTPS (TLS) di gateway; baseline HTTP |
| Rata-rata fitur terdampak per kegagalan satu container | fitur | 3.2 | 2.29 | -0.91 |  |
| Ketersediaan layanan rata-rata saat gangguan | % | 46.68 | 61.91 | 15.23 |  |
| Waktu pemulihan rata-rata | detik | 2.4 | 2.5 | 0.1 |  |
| Semua skenario pulih dalam batas waktu | bool | true | true |  |  |
| Persistensi data setelah container DB dibuat ulang | % | 100 | 100 | 0 |  |

## Cara membaca

- **Authorized access success rate** = akses yang diizinkan dan berhasil / seluruh akses yang diizinkan.
- **Unauthorized access blocking rate** = akses yang tidak diizinkan dan berhasil diblokir / seluruh akses yang tidak diizinkan.
- Baris `I01`/`I02` (Food→Request, Donation→Food) tidak dihitung: jaringan backend bersifat datar, Docker Network tidak dapat memblokir *arah* komunikasi; perlindungannya di lapisan aplikasi (X-Service-Key/JWT).
- Pengujian "komputer luar" dari host yang sama dengan Docker adalah pendekatan; ulangi dari mesin lain dengan `--host-target <IP>` untuk klaim yang lebih kuat.
- Perbedaan response time sesudah perubahan mencakup biaya TLS di gateway; interpretasikan bersama p95 dan simpangan baku di `performance_summary.csv`.

## Ketahanan layanan per skenario

| Skenario | Fitur terdampak (sebelum → sesudah) | Login saat gangguan (sebelum → sesudah) | Ketersediaan % | Pemulihan (detik) |
|---|---|---|---|---|
| food-service | 2 → 2 | BERFUNGSI → BERFUNGSI | 66.7 → 66.7 | 2.6 → 2.63 |
| request-service | 1 → 1 | BERFUNGSI → BERFUNGSI | 83.3 → 83.3 | 2.47 → 2.58 |
| donation-service | 2 → 2 | GAGAL → GAGAL | 66.7 → 66.7 | 3.53 → 3.62 |
| database(mysql, semua layanan) | 5 → n/a | GAGAL → n/a | 16.7 → n/a | 2.3 → n/a |
| web (gateway) | 6 → 6 | GAGAL → GAGAL | 0 → 0 | 1.12 → 1.24 |
| db-food | n/a → 2 | n/a → BERFUNGSI | n/a → 66.7 | n/a → 2.54 |
| db-request | n/a → 1 | n/a → BERFUNGSI | n/a → 83.3 | n/a → 2.49 |
| db-donation | n/a → 2 | n/a → GAGAL | n/a → 66.7 | n/a → 2.4 |

Grafik: `chart-access-rates.svg`, `chart-exposure.svg`, `chart-response-time.svg`, `chart-failure-impact.svg`, `chart-recovery-time.svg`.
