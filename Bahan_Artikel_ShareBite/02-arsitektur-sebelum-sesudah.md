# 02 · Arsitektur sebelum dan sesudah

## Sebelum (baseline) — satu jaringan, semua port terbuka

```mermaid
flowchart LR
  H[Host / Internet] -->|8080 HTTP| W[web · Nginx]
  H -->|5001| F
  H -->|5002| R
  H -->|8003| D
  H -->|3307| M[(mysql · 1 server, 3 database)]
  subgraph default[Satu jaringan default Compose]
    W --> F[food-service · Flask]
    W --> R[request-service · Node]
    W --> D[donation-service · Laravel]
    F --> M
    R --> M
    D --> M
    R -->|X-Service-Key| F
    R -->|X-Service-Key| D
    D -->|X-Service-Key| R
    F -->|X-Service-Key| D
  end
```

Semua container berada di satu jaringan sehingga mis. `web → mysql` dan `food → mysql(sharebite_request)` terjangkau di lapisan jaringan;
pembatas satu-satunya adalah akun database.

## Sesudah — edge / backend / data

```mermaid
flowchart TB
  I[Internet] -->|HTTPS 443 / HTTP 80 → redirect| W
  subgraph edge[edge · publik]
    W[web · Nginx gateway]
  end
  subgraph backend[backend · internal, tanpa rute keluar]
    F[food-service · Flask :5001]
    R[request-service · Node :5002]
    D[donation-service · Laravel :8003]
    S[donation-scheduler]
  end
  W --> F
  W --> R
  W --> D
  R -->|X-Service-Key| F
  R -->|X-Service-Key| D
  D -->|X-Service-Key| R
  F -->|X-Service-Key| D
  subgraph df[data_food · internal]
    DBF[(db-food)]
  end
  subgraph dr[data_request · internal]
    DBR[(db-request)]
  end
  subgraph dd[data_donation · internal]
    DBD[(db-donation)]
  end
  F --- DBF
  R --- DBR
  D --- DBD
  S --- DBD
```

Keanggotaan jaringan (sumber: `docker-compose.yml`):

| Container | edge | backend | data_food | data_request | data_donation | Port ke host |
|---|:-:|:-:|:-:|:-:|:-:|---|
| web (gateway) | ✔ | ✔ | | | | 80, 443 |
| food-service | | ✔ | ✔ | | | – |
| request-service | | ✔ | | ✔ | | – |
| donation-service, donation-scheduler | | ✔ | | | ✔ | – |
| db-food | | | ✔ | | | – |
| db-request | | | | ✔ | | – |
| db-donation | | | | | ✔ | – |
| keygen (sekali jalan) | `network_mode: none` | | | | | – |

**Mengapa tiga jaringan `data_*`, bukan satu `data`?** Dengan satu jaringan `data` bersama, Food dapat menjangkau `db-request` di lapisan jaringan dan hanya
dihentikan oleh password. Memecahnya menjadi satu jaringan per database membuat nama `db-request` bahkan tidak ter-resolve dari Food — sesuai
pengujian #7/#8 ("Food mengakses DB Request: ditolak"). Ketiganya tetap satu *tier* (data).

**Batasan yang jujur:** jaringan `backend` datar. Food↔Request dan Donation↔Food tetap saling terjangkau di lapisan jaringan karena minimal satu arah
komunikasi sah ada di antara setiap pasangan (Request→Food, Food→Donation, Donation↔Request). Docker Network tidak dapat membatasi *arah*
atau membuat aturan per sumber→tujuan; baris `I01`/`I02` di eksperimen mencatatnya sebagai informasi. Penegakan arah dilakukan di lapisan aplikasi
(`X-Service-Key`, JWT) dan, pada VM cloud, dapat ditambah firewall host (lihat `04-deployment-cloud.md`).

## Alur request (diagram)

```mermaid
sequenceDiagram
  participant B as Browser
  participant G as Gateway (edge)
  participant D as Donation/Identity
  participant F as Food
  participant R as Request
  B->>G: HTTPS POST /identity/api/v1/auth/login
  G->>D: HTTP /api/v1/auth/login
  D-->>B: access_token (JWT RS256, 15 menit)
  B->>G: HTTPS POST /request/api/v1/requests (Bearer JWT + Idempotency-Key)
  G->>R: /api/v1/requests
  R->>R: verifikasi JWT (kunci publik, offline)
  R->>F: POST /internal/v1/foods/{id}/reservations (X-Service-Key, timeout 5s, retry ≤1)
  F-->>R: reservasi
  R-->>B: 201 permintaan pending
  B->>G: HTTPS POST /food/internal/... (dari luar)
  G-->>B: 403 (diblokir gateway)
```

## Perubahan konfigurasi pada kode aplikasi
- `request-service`: retry terbatas (`HTTP_RETRIES`, default 0 di kode / 1 di compose) hanya untuk panggilan idempoten ke Food; timeout 5 dtk (`HTTP_TIMEOUT_MS`).
- Ketiga layanan: guard "secure-by-default" untuk kunci layanan bawaan di `production`.
- `donation-service`: batas login dapat dikonfigurasi (`LOGIN_RATE_LIMIT`, bawaan 10) — hanya untuk eksperimen ketahanan.
- Kode bisnis (fitur login, makanan, reservasi, donasi), bahasa, dan skema database **tidak diubah**.
