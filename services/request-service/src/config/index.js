const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
require('dotenv').config({ path: path.join(ROOT, '.env') });

const resolvePath = (p) => (path.isAbsolute(p) ? p : path.resolve(ROOT, p));

const DEFAULT_KEYS = ['request-secret-key-2026', 'donation-secret-key-2026'];
const serviceKeys = {
  requestToFood: process.env.REQUEST_TO_FOOD_KEY || '',
  requestToDonation: process.env.REQUEST_TO_DONATION_KEY || '',
  donationToRequest: process.env.DONATION_TO_REQUEST_KEY || '',
};

// Secure-by-default: di production, seluruh kunci wajib diisi.
if (
  process.env.NODE_ENV === 'production' &&
  Object.values(serviceKeys).some((key) => !key)
) {
  throw new Error(
    'REQUEST_TO_FOOD_KEY / REQUEST_TO_DONATION_KEY / DONATION_TO_REQUEST_KEY belum diisi. Jalankan node scripts/init-env.js.'
  );
}

module.exports = {
  root: ROOT,
  host: process.env.HOST || '0.0.0.0',
  port: parseInt(process.env.PORT || '5002', 10),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT || '3306', 10),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'sharebite_request',
  },
  jwt: {
    publicKeyPath: resolvePath(process.env.JWT_PUBLIC_KEY_PATH || '../../keys/jwt_public.pem'),
    issuer: process.env.JWT_ISSUER || 'sharebite-identity',
    audience: process.env.JWT_AUDIENCE || 'sharebite-api',
  },
  serviceKeys,
  donationServiceUrl: (process.env.DONATION_SERVICE_URL || 'http://127.0.0.1:8003').replace(/\/$/, ''),
  foodServiceUrl: (process.env.FOOD_SERVICE_URL || 'http://127.0.0.1:5001').replace(/\/$/, ''),
  httpTimeoutMs: parseInt(process.env.HTTP_TIMEOUT_MS || '5000', 10),
  // Retry terbatas (maks. 3) HANYA untuk panggilan idempoten ke Food Service; 0 = nonaktif.
  httpRetries: Math.min(3, Math.max(0, parseInt(process.env.HTTP_RETRIES || '0', 10) || 0)),
  reconcileIntervalSeconds: parseInt(process.env.RECONCILE_INTERVAL_SECONDS || '60', 10),
  holdHours: 24,
};
