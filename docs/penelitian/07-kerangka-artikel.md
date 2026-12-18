# 07 · Kerangka artikel

**Judul kerja (12 kata):** Evaluasi Segmentasi Jaringan dan Kontrol Akses Antar-Layanan pada Microservices ShareBite Berbasis Cloud
Gunakan "Berbasis Cloud" hanya bila eksperimen dijalankan di VM cloud; jika hanya lokal, ganti mis. "…Berbasis Container Docker".

**Rumusan masalah:** (1) kondisi keamanan komunikasi antar-container awal; (2) penerapan segmentasi + least privilege; (3) perubahan keterjangkauan sebelum/sesudah;
(4) efektivitas pemblokiran tanpa mengganggu komunikasi sah. Pendukung: dampak gangguan container terhadap ketersediaan.

**Variabel → sumber data:** segmentasi (`network_membership.csv`), kontrol akses (`reachability.csv`, `db_access.csv`, `app_access.csv`), eksposur (`exposure_ports.csv`),
kinerja (`performance_*.csv`), ketahanan/ketersediaan/pemulihan/dampak (`resilience.csv`), persistensi (`persistence.csv`).

**Struktur:** Pendahuluan · Penelitian terdahulu (cari sendiri sumber ilmiah valid; saya tidak menyediakan daftar pustaka) · Research gap & novelty · Metodologi (baseline vs segmentasi, `05-…`) ·
Implementasi (`02`,`03`) · Hasil (`comparison.md`) · Pembahasan (termasuk batasan Docker Network vs Security Group, baris `I01/I02`, biaya TLS) · Kesimpulan · Referensi.
