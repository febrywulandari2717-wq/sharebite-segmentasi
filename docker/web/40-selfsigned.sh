#!/bin/sh
# Membuat sertifikat self-signed bila belum ada (untuk pengembangan/penelitian).
# Untuk produksi: taruh tls.crt dan tls.key asli (mis. Let's Encrypt) pada volume tls_certs.
set -e
DIR=/etc/nginx/certs
CN="${TLS_CN:-localhost}"
if [ -s "$DIR/tls.crt" ] && [ -s "$DIR/tls.key" ]; then
  echo "[tls] memakai sertifikat yang sudah ada di $DIR"
  exit 0
fi
mkdir -p "$DIR"
SAN="DNS:localhost,IP:127.0.0.1"
if printf '%s' "$CN" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$'; then SAN="$SAN,IP:$CN"; else SAN="$SAN,DNS:$CN"; fi
openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
  -keyout "$DIR/tls.key" -out "$DIR/tls.crt" \
  -subj "/O=ShareBite/CN=$CN" -addext "subjectAltName=$SAN" >/dev/null 2>&1
chmod 600 "$DIR/tls.key"
echo "[tls] sertifikat self-signed dibuat untuk CN=$CN (berlaku 365 hari)"
