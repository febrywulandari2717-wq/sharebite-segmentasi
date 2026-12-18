# 04 · Deployment pada VM cloud (templat dokumentasi)

> Bagian ini adalah **panduan dan templat**. Belum ada VM yang dipakai; isi kolom "Nilai aktual" saat deployment dilakukan.
> Jika belum ada VM, penelitian hanya boleh mengklaim *evaluasi segmentasi jaringan container (Docker Compose lokal)*, bukan "berbasis cloud".

## Spesifikasi (isi)
| Item | Nilai aktual |
|---|---|
| Penyedia / region | |
| Tipe instance (vCPU/RAM/disk) | |
| OS (disarankan Ubuntu Server 22.04/24.04 LTS) | |
| Docker Engine / Compose | `docker --version` / `docker compose version` |
| IP publik / domain | |
| Security Group / firewall | lihat tabel di bawah |

## Instalasi (Ubuntu)
```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER && newgrp docker
git clone <repo> sharebite && cd sharebite
node scripts/init-env.js --prod --tls-cn=<domain-atau-IP> --https-port=443 --http-port=80   # butuh Node.js, atau salin .env.example lalu isi manual
docker compose up -d --build
docker compose ps
```
Tanpa Node di VM: jalankan `docker run --rm -v "$PWD":/w -w /w node:20-alpine node scripts/init-env.js --prod --https-port=443 --http-port=80`.
Untuk eksperimen (butuh akun demo tidak, tetapi butuh login berulang) set sementara `LOGIN_RATE_LIMIT=1000` di `.env`, lalu kembalikan.

## Security Group / firewall (default deny)
| Arah | Port | Sumber | Alasan |
|---|---|---|---|
| Inbound | 443/tcp | 0.0.0.0/0 | HTTPS publik |
| Inbound | 80/tcp | 0.0.0.0/0 | redirect ke HTTPS (boleh dihapus bila tidak perlu) |
| Inbound | 22/tcp | IP administrator /32 (atau hanya dari bastion) | administrasi |
| Inbound | lainnya | – | ditolak (5001, 5002, 8003, 3306 tidak pernah dibuka) |
| Outbound | 443, 80, 53 | 0.0.0.0/0 | pembaruan paket / pull image |

**Peringatan Docker + ufw:** port yang dipublikasikan Docker melewati aturan `ufw`. Karena hanya gateway yang memakai `ports:`, risikonya kecil;
tetap batasi di Security Group cloud (lapisan di luar VM) dan jangan menambah `ports:` pada layanan internal.

## HTTPS
- Bawaan: sertifikat self-signed dibuat otomatis (`docker/web/40-selfsigned.sh`), tersimpan di volume `tls_certs`.
- Produksi: letakkan `tls.crt` dan `tls.key` (mis. dari Let's Encrypt/certbot) ke volume tersebut sebelum start, atau ke path yang di-mount, lalu `docker compose restart web`.
  Skrip tidak menimpa sertifikat yang sudah ada.

## Administrasi
- SSH hanya dengan key, `PasswordAuthentication no`, `PermitRootLogin no`; batasi sumber lewat Security Group.
- Bastion host (opsional): VM kecil di subnet publik; VM aplikasi hanya menerima 22 dari Security Group bastion.
- Akses database administrasi: `docker compose exec db-food mariadb -uroot -p"$MARIADB_ROOT_PASSWORD"` (tanpa membuka port).
- Cadangan (di luar fokus penelitian): `docker compose exec db-food sh -c 'mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --databases sharebite_food' > food.sql`.

## Verifikasi dari komputer lain
```bash
node experiments/run.js reachability --profile segmented --label cloud --base https://<IP> --host-target <IP>
nmap -Pn -p 22,80,443,3306,3307,5001,5002,8003 <IP>     # hanya 22 (dari IP admin), 80, 443 yang boleh open
```
Pengujian #12 ("akses administrasi tanpa izin"): coba `ssh` dari IP yang tidak diizinkan → harus timeout/ditolak. Catat dan lampirkan screenshot.
