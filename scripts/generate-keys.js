// Membuat pasangan kunci RSA untuk JWT RS256 tanpa perlu OpenSSL.
// Lokal :  node scripts/generate-keys.js                (keduanya ke ./keys)
// Docker:  KEYS_PRIVATE_DIR=/keys-private KEYS_PUBLIC_DIR=/keys-public node generate-keys.js
//          -> kunci privat dan publik ditaruh di volume TERPISAH, sehingga hanya Donation
//             Service (penerbit token) yang pernah melihat kunci privat (least privilege).
// Kompatibilitas lama: KEYS_DIR mengisi keduanya sekaligus.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const fallback = process.env.KEYS_DIR || path.join(__dirname, '..', 'keys');
const privDir = process.env.KEYS_PRIVATE_DIR || fallback;
const pubDir = process.env.KEYS_PUBLIC_DIR || fallback;
const priv = path.join(privDir, 'jwt_private.pem');
const pub = path.join(pubDir, 'jwt_public.pem');

if (fs.existsSync(priv) && fs.existsSync(pub) && !process.argv.includes('--force')) {
  console.log('Kunci sudah ada. Gunakan --force untuk membuat ulang.');
  process.exit(0);
}
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
fs.mkdirSync(privDir, { recursive: true });
fs.mkdirSync(pubDir, { recursive: true });
// Kunci publik memang boleh dibaca semua (0644). Kunci privat:
//  - di container sebagai root + volume privat terpisah : 0640, grup 33 (www-data di image PHP);
//  - di container sebagai root dengan KEYS_DIR (mode lama/baseline): 0644 agar user non-root dapat membaca;
//  - di luar container (pengembangan lokal): 0600.
const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;
let privMode = 0o600;
if (asRoot) privMode = process.env.KEYS_PRIVATE_DIR ? 0o640 : 0o644;
fs.writeFileSync(priv, privateKey, { mode: privMode });
if (asRoot && process.env.KEYS_PRIVATE_DIR) {
  try { fs.chownSync(priv, 0, 33); } catch (_) { fs.chmodSync(priv, 0o644); }
}
fs.writeFileSync(pub, publicKey, { mode: 0o644 });
console.log(`Kunci dibuat: ${priv} dan ${pub}`);
