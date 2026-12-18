// Membuat .env dari .env.example tanpa menimpa konfigurasi yang sudah ada.
// Jika .env sudah ada, hanya menambahkan kunci antar-service yang belum tersedia.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const target = path.join(root, '.env');
const template = path.join(root, '.env.example');
const args = process.argv.slice(2);
const opt = (name) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.split('=')[1] : null;
};

const rand = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');

const serviceKeyNames = [
  'REQUEST_TO_FOOD_KEY',
  'REQUEST_TO_DONATION_KEY',
  'FOOD_TO_DONATION_KEY',
  'DONATION_TO_REQUEST_KEY',
];

// Jangan membuat ulang password database atau APP_KEY jika .env sudah ada.
if (fs.existsSync(target) && !args.includes('--force')) {
  const current = fs.readFileSync(target, 'utf8');
  const existing = new Set(
    current.split(/\r?\n/)
      .map((line) => /^([A-Z0-9_]+)=/.exec(line))
      .filter(Boolean)
      .map((match) => match[1])
  );

  const missing = serviceKeyNames.filter((name) => !existing.has(name));

  if (missing.length === 0) {
    console.log('.env sudah memiliki empat kunci antar-service. Tidak ada perubahan.');
    process.exit(0);
  }

  const additions = missing.map((name) => `${name}=${rand(32)}`);

  fs.appendFileSync(
    target,
    `${current.endsWith('\n') ? '' : '\n'}\n# Kunci antar-service baru\n${additions.join('\n')}\n`
  );

  console.log(`Migrasi .env selesai. Ditambahkan ${missing.length} kunci baru.`);
  console.log('Password database, APP_KEY, dan konfigurasi lain tidak diubah.');
  process.exit(0);
}

const prod = args.includes('--prod');

const values = {
  DB_FOOD_ROOT_PASSWORD: rand(),
  DB_REQUEST_ROOT_PASSWORD: rand(),
  DB_DONATION_ROOT_PASSWORD: rand(),
  FOOD_DB_PASSWORD: rand(),
  REQUEST_DB_PASSWORD: rand(),
  DONATION_DB_PASSWORD: rand(),

  REQUEST_TO_FOOD_KEY: rand(32),
  REQUEST_TO_DONATION_KEY: rand(32),
  FOOD_TO_DONATION_KEY: rand(32),
  DONATION_TO_REQUEST_KEY: rand(32),

  APP_KEY: `base64:${crypto.randomBytes(32).toString('base64')}`,
  ADMIN_PASSWORD: `${rand(9)}A1`,
  SEED_DEMO: prod ? 'false' : 'true',
};

if (opt('tls-cn')) values.TLS_CN = opt('tls-cn');
if (opt('https-port')) values.WEB_HTTPS_PORT = opt('https-port');
if (opt('http-port')) values.WEB_HTTP_PORT = opt('http-port');

if (opt('https-port') || opt('tls-cn')) {
  const host = opt('tls-cn') || 'localhost';
  const port = opt('https-port') || '8443';
  values.PUBLIC_URL = `https://${host}${port === '443' ? '' : `:${port}`}`;
}

const out = fs.readFileSync(template, 'utf8')
  .split(/\r?\n/)
  .map((line) => {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    return match && values[match[1]] !== undefined
      ? `${match[1]}=${values[match[1]]}`
      : line;
  })
  .join('\n');

fs.writeFileSync(target, out, { mode: 0o600 });

try {
  fs.chmodSync(target, 0o600);
} catch (_) {
  // Windows: izin file mengikuti NTFS.
}

console.log(`.env dibuat (${prod ? 'production' : 'development'}).`);
console.log(`Akun admin: admin@sharebite.local / ${values.ADMIN_PASSWORD}`);
if (!prod) {
  console.log('Akun demo: donor@sharebite.local dan penerima@sharebite.local / Rahasia123');
}
