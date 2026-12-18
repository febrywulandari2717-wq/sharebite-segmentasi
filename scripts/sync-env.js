// Menyinkronkan kunci antar-service dari .env root.
// Variabel lain seperti password database dan APP_KEY tidak diubah.

const fs = require('fs');
const path = require('path');

const projectRoot = path.join(__dirname, '..');
const servicesRoot = path.join(projectRoot, 'services');
const rootEnvPath = path.join(projectRoot, '.env');

const serviceKeys = {
  'food-service': [
    'REQUEST_TO_FOOD_KEY',
    'FOOD_TO_DONATION_KEY',
  ],
  'request-service': [
    'REQUEST_TO_FOOD_KEY',
    'REQUEST_TO_DONATION_KEY',
    'DONATION_TO_REQUEST_KEY',
  ],
  'donation-service': [
    'REQUEST_TO_DONATION_KEY',
    'FOOD_TO_DONATION_KEY',
    'DONATION_TO_REQUEST_KEY',
  ],
};

const obsoleteKeys = [
  'REQUEST_SERVICE_KEY',
  'DONATION_SERVICE_KEY',
];

function parse(text) {
  return Object.fromEntries(
    text.split(/\r?\n/)
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => {
        const index = line.indexOf('=');
        return [line.slice(0, index), line.slice(index + 1)];
      })
  );
}

if (!fs.existsSync(rootEnvPath)) {
  console.error('.env root tidak ditemukan. Jalankan node scripts/init-env.js terlebih dahulu.');
  process.exit(1);
}

const rootValues = parse(fs.readFileSync(rootEnvPath, 'utf8'));
const allKeys = [...new Set(Object.values(serviceKeys).flat())];

const missingRootKeys = allKeys.filter((key) => !rootValues[key]);

if (missingRootKeys.length > 0) {
  console.error(`Kunci kosong atau belum tersedia di .env root: ${missingRootKeys.join(', ')}`);
  console.error('Periksa .env root sebelum melanjutkan.');
  process.exit(1);
}

let changed = 0;

for (const [service, keys] of Object.entries(serviceKeys)) {
  const serviceDir = path.join(servicesRoot, service);
  const examplePath = path.join(serviceDir, '.env.example');
  const envPath = path.join(serviceDir, '.env');

  if (!fs.existsSync(examplePath)) {
    console.error(`${service}: .env.example tidak ditemukan; dilewati.`);
    continue;
  }

  if (!fs.existsSync(envPath)) {
    fs.copyFileSync(examplePath, envPath);
    console.log(`${service}: .env dibuat dari template.`);
  }

  const content = fs.readFileSync(envPath, 'utf8');
  const lines = content.split(/\r?\n/);

  // Hapus nama kunci lama dari file layanan.
  const filteredLines = lines.filter((line) => {
    const match = /^([A-Z0-9_]+)=/.exec(line);
    return !match || !obsoleteKeys.includes(match[1]);
  });

  // Perbarui atau tambahkan hanya kunci yang memang dibutuhkan layanan.
  for (const key of keys) {
    const expectedLine = `${key}=${rootValues[key]}`;
    const matchingIndexes = [];

    filteredLines.forEach((line, index) => {
      if (line.startsWith(`${key}=`)) matchingIndexes.push(index);
    });

    if (matchingIndexes.length > 0) {
      const firstIndex = matchingIndexes[0];

      if (filteredLines[firstIndex] !== expectedLine) {
        filteredLines[firstIndex] = expectedLine;
        changed++;
      }

      // Hilangkan duplikat variabel yang sama.
      for (let i = matchingIndexes.length - 1; i >= 1; i--) {
        filteredLines.splice(matchingIndexes[i], 1);
        changed++;
      }
    } else {
      filteredLines.push(expectedLine);
      changed++;
    }
  }

  fs.writeFileSync(envPath, filteredLines.join('\n'));
  console.log(`${service}: ${keys.length} kunci disinkronkan; kunci lama dibersihkan.`);
}

console.log(`Selesai. ${changed} perubahan dilakukan.`);
