const config = require('../config');
const { AppError } = require('./errors');

const RETRYABLE_STATUS = new Set([502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Satu percobaan HTTP JSON dengan timeout. Mengembalikan { status, data }. */
async function requestOnce(method, url, { headers = {}, body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.httpTimeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    return { status: res.status, data };
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new AppError('UPSTREAM_TIMEOUT', 'Service tujuan tidak merespons (timeout).', 504);
    }
    throw new AppError('UPSTREAM_UNAVAILABLE', 'Service tujuan tidak dapat dihubungi.', 503);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * HTTP JSON dengan timeout dan retry terbatas.
 * `retries` (default 0) hanya boleh dipakai untuk panggilan IDEMPOTEN. Retry hanya dilakukan untuk
 * gangguan sementara (gagal terhubung, timeout, 502/503/504), dengan jeda 200 ms x percobaan ke-n.
 */
async function requestJson(method, url, opts = {}) {
  const { retries = 0, ...rest } = opts;
  let attempt = 0;
  for (;;) {
    try {
      const res = await requestOnce(method, url, rest);
      if (RETRYABLE_STATUS.has(res.status) && attempt < retries) {
        attempt += 1;
        await sleep(200 * attempt);
        continue;
      }
      return res;
    } catch (err) {
      if (attempt < retries && (err.code === 'UPSTREAM_UNAVAILABLE' || err.code === 'UPSTREAM_TIMEOUT')) {
        attempt += 1;
        await sleep(200 * attempt);
        continue;
      }
      throw err;
    }
  }
}

module.exports = { requestJson };
