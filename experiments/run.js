#!/usr/bin/env node
/*
 * Eksperimen penelitian ShareBite: segmentasi jaringan, kontrol akses, kinerja, dan ketahanan layanan.
 * Hanya memakai Node.js 18+ (tanpa dependensi) dan Docker CLI. Lintas platform (Windows/Linux/macOS).
 *
 *   node experiments/run.js <perintah> [--profile baseline|segmented] [--label nama] [opsi]
 *
 * Perintah:
 *   exposure      port terpublikasi + keanggotaan jaringan setiap container
 *   reachability  keterjangkauan TCP antar-container (dijalankan DARI DALAM container sumber) + dari host
 *   dbaccess      akses database memakai kredensial layanan sendiri (lapis autentikasi DB)
 *   appaccess     pengujian 401/403 lewat gateway (autentikasi vs otorisasi, endpoint internal)
 *   performance   response time API lewat gateway (N pengulangan, setelah pemanasan)
 *   resilience    matikan container satu per satu, ukur dampak, ketersediaan, dan waktu pemulihan
 *   persistence   buat ulang container database, pastikan data tetap ada (Docker volume)
 *   all           semuanya berurutan
 *
 * Opsi: --n 30 (sampel performa)  --repeat 3 (ulangan uji TCP)  --probes 5 (ulangan probe saat gangguan)
 *       --mode stop|crash (resilience: docker stop lalu start manual | docker kill lalu tunggu restart policy)
 *       --base https://host:port (alamat gateway; default dibaca dari .env)  --host-target 127.0.0.1
 *       --only food-service,db-food (batasi skenario resilience)  --out experiments/results
 *
 * Hasil mentah ditulis sebagai CSV ke experiments/results/<label>_<waktu>/ (siap untuk Excel/analyze.js).
 */
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const crypto = require('crypto');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const argv = process.argv.slice(2);
const cmd = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'help';
const opt = (name, def = null) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};

const PROFILE = opt('profile', 'segmented');
if (!['baseline', 'segmented'].includes(PROFILE)) die('--profile harus baseline atau segmented');
const LABEL = opt('label', PROFILE);
const N = parseInt(opt('n', '30'), 10);
const REPEAT = parseInt(opt('repeat', '3'), 10);
const PROBES = parseInt(opt('probes', '5'), 10);
const MODE = opt('mode', 'stop');
const HOST_TARGET = opt('host-target', '127.0.0.1');
const RECOVERY_TIMEOUT_S = parseInt(opt('recovery-timeout', '120'), 10);

function die(msg) { console.error(`✗ ${msg}`); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
const iso = () => new Date().toISOString();

// ---------- profil ----------
function readDotEnv() {
  const env = {};
  const f = path.join(ROOT, '.env');
  if (fs.existsSync(f)) {
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (m) env[m[1]] = m[2];
    }
  }
  return env;
}
const DOTENV = readDotEnv();
const PROFILES = {
  baseline: {
    compose: 'docker-compose.baseline.yml',
    base: `http://localhost:${DOTENV.WEB_PORT || 8080}`,
    // satu server database untuk semua layanan
    dbHost: { food: 'mysql', request: 'mysql', donation: 'mysql' },
    dbService: { food: 'mysql', request: 'mysql', donation: 'mysql' },
    hostPorts: [
      { port: 5001, what: 'food-service (internal)', expect: 'deny' },
      { port: 5002, what: 'request-service (internal)', expect: 'deny' },
      { port: 8003, what: 'donation-service (internal)', expect: 'deny' },
      { port: 3307, what: 'database (dipublikasikan baseline)', expect: 'deny' },
      { port: 3306, what: 'database (port standar)', expect: 'deny' },
      { port: Number(DOTENV.WEB_PORT || 8080), what: 'gateway', expect: 'allow' },
    ],
  },
  segmented: {
    compose: 'docker-compose.yml',
    base: `https://localhost:${DOTENV.WEB_HTTPS_PORT || 8443}`,
    dbHost: { food: 'db-food', request: 'db-request', donation: 'db-donation' },
    dbService: { food: 'db-food', request: 'db-request', donation: 'db-donation' },
    hostPorts: [
      { port: 5001, what: 'food-service (internal)', expect: 'deny' },
      { port: 5002, what: 'request-service (internal)', expect: 'deny' },
      { port: 8003, what: 'donation-service (internal)', expect: 'deny' },
      { port: 3307, what: 'database (port baseline)', expect: 'deny' },
      { port: 3306, what: 'database (port standar)', expect: 'deny' },
      { port: Number(DOTENV.WEB_HTTPS_PORT || 8443), what: 'gateway HTTPS', expect: 'allow' },
      { port: Number(DOTENV.WEB_HTTP_PORT || 8080), what: 'gateway HTTP (redirect)', expect: 'allow' },
    ],
  },
};
const P = PROFILES[PROFILE];
const BASE = String(opt('base', P.base)).replace(/\/$/, '');
if (BASE.startsWith('https://')) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // sertifikat self-signed lokal

const SERVICE = { web: 'web', food: 'food-service', request: 'request-service', donation: 'donation-service' };
const HOSTNAME = { web: 'web', food: 'food-service', request: 'request-service', donation: 'donation-service' };
const PORT = { food: 5001, request: 5002, donation: 8003 };

// ---------- docker ----------
function docker(args, { timeout = 120000, allowFail = false } = {}) {
  const r = spawnSync('docker', args, { cwd: ROOT, encoding: 'utf8', timeout });
  if (r.error) die(`Docker CLI tidak dapat dijalankan: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) {
    throw new Error(`docker ${args.join(' ').slice(0, 120)} -> ${r.status}: ${(r.stderr || r.stdout || '').trim().slice(0, 300)}`);
  }
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const compose = (args, o) => docker(['compose', '-f', P.compose, ...args], o);
const exec = (svc, command, o) => compose(['exec', '-T', svc, ...command], { timeout: 30000, allowFail: true, ...o });

function startService(svc) {
  const id = compose(['ps', '-a', '-q', svc], { allowFail: true }).out.trim();

  if (!id) {
    throw new Error(`Container untuk service ${svc} tidak ditemukan.`);
  }

  docker(['start', id]);
}

function dockerVersions() {
  const v = docker(['version', '--format', '{{.Server.Version}}'], { allowFail: true });
  const c = docker(['compose', 'version', '--short'], { allowFail: true });
  return { docker: v.out, compose: c.out };
}
function runningServices() {
  const r = compose(['ps', '--format', '{{.Service}}|{{.State}}|{{.Health}}'], { allowFail: true });
  return r.out.split('\n').filter(Boolean).map((l) => { const [service, state, health] = l.split('|'); return { service, state, health }; });
}
function requireStackUp() {
  const up = runningServices().filter((s) => s.state === 'running').map((s) => s.service);
  const need = ['web', 'food-service', 'request-service', 'donation-service'];
  const missing = need.filter((s) => !up.includes(s));
  if (missing.length) die(`Stack ${PROFILE} belum berjalan (${missing.join(', ')} tidak running). Jalankan: docker compose -f ${P.compose} up -d --build`);
}

// ---------- output ----------
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = path.resolve(ROOT, opt('out', 'experiments/results'), `${LABEL}_${STAMP}`);
fs.mkdirSync(OUT, { recursive: true });
const csvEscape = (v) => { const s = v === undefined || v === null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function writeCsv(name, rows) {
  if (!rows.length) { fs.writeFileSync(path.join(OUT, name), ''); return; }
  const cols = Object.keys(rows[0]);
  fs.writeFileSync(path.join(OUT, name), [cols.join(','), ...rows.map((r) => cols.map((c) => csvEscape(r[c])).join(','))].join('\n') + '\n');
  console.log(`  → ${path.relative(ROOT, path.join(OUT, name))} (${rows.length} baris)`);
}
const summary = {};
const pct = (a, b) => (b === 0 ? null : Math.round((a / b) * 1000) / 10);

// ---------- HTTP ----------
async function http(method, url, { token, body, headers = {}, timeout = 8000, form } = {}) {
  const h = { Accept: 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const t0 = now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { method, headers: h, body: payload, signal: ctl.signal, redirect: 'manual' });
    let data = null;
    try { data = await res.json(); } catch (_) { /* bukan JSON */ }
    return { status: res.status, ms: now() - t0, data: data && data.data !== undefined ? data.data : data, raw: data, error: null };
  } catch (e) {
    return { status: 0, ms: now() - t0, data: null, raw: null, error: e.name === 'AbortError' ? 'timeout' : (e.cause && e.cause.code) || e.message };
  } finally { clearTimeout(timer); }
}
const U = { food: `${BASE}/food`, request: `${BASE}/request`, identity: `${BASE}/identity` };
const uuid = () => crypto.randomUUID();
const hoursFromNow = (h) => new Date(Date.now() + h * 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');
const foodBody = (title) => ({
  title, description: 'Data uji eksperimen', category_id: 1, quantity_total: 50, max_per_request: 3,
  pickup_location: 'Jl. Uji No. 1', pickup_start: hoursFromNow(2), pickup_end: hoursFromNow(4), expires_at: hoursFromNow(6),
});

async function registerUser(role, label) {
  const email = `${label}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@exp.test`;
  const password = 'Rahasia123';
  const reg = await http('POST', `${U.identity}/api/v1/auth/register`, {
    body: { name: `EXP ${label}`, email, password, password_confirmation: password, role, phone: '081234567890' },
  });
  if (reg.status >= 300) die(`Registrasi ${role} gagal (HTTP ${reg.status} ${reg.error || ''}). Gateway: ${BASE}`);
  const login = await http('POST', `${U.identity}/api/v1/auth/login`, { body: { email, password } });
  if (login.status !== 200) die(`Login ${role} gagal (HTTP ${login.status}).`);
  return { email, password, token: login.data.access_token, id: login.data.user.id };
}

// ---------- probe di dalam container ----------
function tcpProbe(src, host, port) {
  let command;
  if (src === 'food') command = ['python', '-c', `import socket\ntry:\n    socket.create_connection(('${host}', ${port}), 3).close(); print('OPEN')\nexcept Exception as e:\n    print('CLOSED ' + type(e).__name__)`];
  else if (src === 'request') command = ['node', '-e', `const s=require('net').connect({host:'${host}',port:${port},timeout:3000});s.on('connect',()=>{console.log('OPEN');process.exit(0)});s.on('timeout',()=>{console.log('CLOSED timeout');process.exit(0)});s.on('error',e=>{console.log('CLOSED '+e.code);process.exit(0)})`];
  else if (src === 'donation') command = ['php', '-r', `$s=@fsockopen('${host}',${port},$en,$es,3); echo $s ? 'OPEN' : 'CLOSED '.($en ?: $es);`];
  else command = ['sh', '-c', `wget -T 3 -q -O /dev/null http://${host}:${port}/ 2>&1; true`]; // web (busybox)
  const r = exec(SERVICE[src], command);
  if (r.code !== 0 && !r.out) return { state: 'ERROR', detail: r.err.slice(0, 120) };
  const out = r.out.trim();
  if (src === 'web') {
    if (/bad address/i.test(out)) return { state: 'CLOSED', detail: 'dns: nama tidak ter-resolve' };
    if (/can't connect/i.test(out)) return { state: 'CLOSED', detail: out.slice(0, 80) };
    return { state: 'OPEN', detail: out.slice(0, 80) || 'terhubung' };
  }
  if (out.startsWith('OPEN')) return { state: 'OPEN', detail: '' };
  if (out.startsWith('CLOSED')) return { state: 'CLOSED', detail: out.slice(7).trim() };
  return { state: 'ERROR', detail: out.slice(0, 120) || r.err.slice(0, 120) };
}
function hostProbe(host, port, timeout = 2500) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port, timeout });
    s.on('connect', () => { s.destroy(); resolve({ state: 'OPEN', detail: '' }); });
    s.on('timeout', () => { s.destroy(); resolve({ state: 'CLOSED', detail: 'timeout' }); });
    s.on('error', (e) => resolve({ state: 'CLOSED', detail: e.code }));
  });
}

// ---------- 1. exposure ----------
async function cmdExposure() {
  console.log('\n[exposure] port terpublikasi dan keanggotaan jaringan');
  const ps = docker(['ps', '--filter', `label=com.docker.compose.project=${PROFILE === 'baseline' ? 'sharebite-baseline' : 'sharebite'}`, '--format', '{{.Names}}|{{.Label "com.docker.compose.service"}}|{{.Ports}}'], { allowFail: true });
  const exposure = [];
  const rows = [];
  for (const line of ps.out.split('\n').filter(Boolean)) {
    const [name, service, ports] = line.split('|');
    const published = [...new Set((ports.match(/(?:0\.0\.0\.0|\[::\]|127\.0\.0\.1):\d+->\d+\/tcp/g) || []))];
    for (const p of published) {
      const m = /:(\d+)->(\d+)\/tcp/.exec(p);
      const cport = Number(m[2]);
      const kind = [5001, 5002, 8003].includes(cport) ? 'service-internal' : cport === 3306 ? 'database' : [80, 443].includes(cport) ? 'gateway' : 'lain';
      exposure.push({ service, container: name, host_port: Number(m[1]), container_port: cport, kind });
    }
    const nets = docker(['inspect', '-f', '{{range $k,$v := .NetworkSettings.Networks}}{{$k}};{{end}}', name], { allowFail: true }).out.split(';').filter(Boolean);
    rows.push({ service, container: name, networks: nets.join(' '), network_count: nets.length });
  }
  const netList = docker(['network', 'ls', '--filter', `label=com.docker.compose.project=${PROFILE === 'baseline' ? 'sharebite-baseline' : 'sharebite'}`, '--format', '{{.Name}}'], { allowFail: true }).out.split('\n').filter(Boolean);
  writeCsv('exposure_ports.csv', exposure.length ? exposure : [{ service: '-', container: '-', host_port: '', container_port: '', kind: 'tidak-ada-port-terpublikasi' }]);
  writeCsv('network_membership.csv', rows);
  const internal = exposure.filter((e) => e.kind === 'service-internal' || e.kind === 'database');
  summary.exposure = {
    published_ports_total: exposure.length,
    published_internal_ports: internal.length,
    published_internal_list: internal.map((e) => `${e.service}:${e.host_port}->${e.container_port}`),
    docker_networks: netList.length,
    docker_network_names: netList,
    containers_with_multiple_networks: rows.filter((r) => r.network_count > 1).map((r) => r.service),
  };
  console.log(`  port internal terbuka ke host: ${internal.length}; jaringan Docker proyek: ${netList.length}`);
}

// ---------- 2. reachability (L3/L4) ----------
function matrix() {
  const d = P.dbHost; const T = (k) => ({ host: HOSTNAME[k], port: PORT[k] });
  const db = (k) => ({ host: d[k], port: 3306 });
  const row = (id, src, dstName, dst, expect, reason, scope = 'network') => ({ id, src, dstName, dst, expect, reason, scope });
  return [
    row('T01', 'web', 'food', T('food'), 'allow', 'Gateway meneruskan /food/ ke Food Service'),
    row('T02', 'web', 'request', T('request'), 'allow', 'Gateway meneruskan /request/ ke Request Service'),
    row('T03', 'web', 'donation', T('donation'), 'allow', 'Gateway meneruskan /identity/ ke Donation/Identity Service'),
    row('T04', 'food', 'db-food', db('food'), 'allow', 'Food memakai databasenya sendiri'),
    row('T05', 'request', 'db-request', db('request'), 'allow', 'Request memakai databasenya sendiri'),
    row('T06', 'donation', 'db-donation', db('donation'), 'allow', 'Donation memakai databasenya sendiri'),
    row('T07', 'food', 'db-request', db('request'), 'deny', 'Layanan tidak boleh mengakses database layanan lain'),
    row('T08', 'request', 'db-food', db('food'), 'deny', 'Layanan tidak boleh mengakses database layanan lain'),
    row('T09', 'web', 'db-food', db('food'), 'deny', 'Gateway tidak boleh mengakses database langsung'),
    row('T09b', 'web', 'db-request', db('request'), 'deny', 'Gateway tidak boleh mengakses database langsung'),
    row('T09c', 'web', 'db-donation', db('donation'), 'deny', 'Gateway tidak boleh mengakses database langsung'),
    row('T13', 'food', 'db-donation', db('donation'), 'deny', 'Layanan tidak boleh mengakses database layanan lain'),
    row('T14', 'request', 'db-donation', db('donation'), 'deny', 'Layanan tidak boleh mengakses database layanan lain'),
    row('T15', 'donation', 'db-food', db('food'), 'deny', 'Layanan tidak boleh mengakses database layanan lain'),
    row('T16', 'donation', 'db-request', db('request'), 'deny', 'Layanan tidak boleh mengakses database layanan lain'),
    row('T17', 'request', 'food', T('food'), 'allow', 'Request mereservasi stok di Food (X-Service-Key)'),
    row('T18', 'request', 'donation', T('donation'), 'allow', 'Request mengirim notifikasi/audit ke Donation (X-Service-Key)'),
    row('T19', 'donation', 'request', T('request'), 'allow', 'Donation mengirim callback status ke Request (X-Service-Key)'),
    row('T20', 'food', 'donation', T('donation'), 'allow', 'Food mengirim audit log admin ke Donation (X-Service-Key)'),
    // Tidak dipakai alur bisnis, tetapi tidak dapat diblokir Docker network (jaringan backend datar). Hanya informasi.
    row('I01', 'food', 'request', T('request'), 'deny', 'Tidak ada alur Food->Request; dijaga X-Service-Key/JWT di lapisan aplikasi', 'info'),
    row('I02', 'donation', 'food', T('food'), 'deny', 'Tidak ada alur Donation->Food; dijaga X-Service-Key/JWT di lapisan aplikasi', 'info'),
  ];
}
async function cmdReachability() {
  console.log(`\n[reachability] uji TCP dari dalam container sumber (${REPEAT} ulangan per baris)`);
  const rows = [];
  for (const m of matrix()) {
    const attempts = [];
    let detail = '';
    for (let i = 0; i < REPEAT; i++) { const r = tcpProbe(m.src, m.dst.host, m.dst.port); attempts.push(r.state); detail = r.detail || detail; }
    const open = attempts.filter((a) => a === 'OPEN').length;
    const closed = attempts.filter((a) => a === 'CLOSED').length;
    const observed = open === REPEAT ? 'OPEN' : closed === REPEAT ? 'CLOSED' : attempts.includes('ERROR') ? 'ERROR' : 'MIXED';
    const ok = (m.expect === 'allow' && observed === 'OPEN') || (m.expect === 'deny' && observed === 'CLOSED');
    rows.push({ id: m.id, scope: m.scope, source: m.src, destination: m.dstName, dst_host: m.dst.host, port: m.dst.port, expected: m.expect, observed, attempts: attempts.join(' '), policy_met: ok, detail, reason: m.reason });
    console.log(`  ${ok ? '✓' : '✗'} ${m.id} ${m.src} → ${m.dstName}:${m.dst.port}  harapan=${m.expect} hasil=${observed} ${detail ? `(${detail})` : ''}`);
  }
  // dari host (komputer luar): T10 database, T11 port internal layanan, gateway
  const hostRows = [];
  for (const h of P.hostPorts) {
    const attempts = [];
    for (let i = 0; i < REPEAT; i++) attempts.push((await hostProbe(HOST_TARGET, h.port)).state);
    const open = attempts.filter((a) => a === 'OPEN').length;
    const observed = open === REPEAT ? 'OPEN' : open === 0 ? 'CLOSED' : 'MIXED';
    const ok = (h.expect === 'allow' && observed === 'OPEN') || (h.expect === 'deny' && observed === 'CLOSED');
    hostRows.push({ id: `H${h.port}`, scope: 'network', source: `host(${HOST_TARGET})`, destination: h.what, dst_host: HOST_TARGET, port: h.port, expected: h.expect, observed, attempts: attempts.join(' '), policy_met: ok, detail: '', reason: h.expect === 'deny' ? 'Port internal/database tidak boleh terbuka ke luar' : 'Satu-satunya pintu masuk publik' });
    console.log(`  ${ok ? '✓' : '✗'} host → ${h.what} :${h.port}  harapan=${h.expect} hasil=${observed}`);
  }
  const all = [...rows, ...hostRows];
  writeCsv('reachability.csv', all);
  const scoped = all.filter((r) => r.scope === 'network' && r.observed !== 'ERROR');
  const allow = scoped.filter((r) => r.expected === 'allow');
  const deny = scoped.filter((r) => r.expected === 'deny');
  summary.reachability = {
    authorized_total: allow.length, authorized_success: allow.filter((r) => r.observed === 'OPEN').length,
    authorized_access_success_rate_pct: pct(allow.filter((r) => r.observed === 'OPEN').length, allow.length),
    unauthorized_total: deny.length, unauthorized_blocked: deny.filter((r) => r.observed === 'CLOSED').length,
    unauthorized_access_blocking_rate_pct: pct(deny.filter((r) => r.observed === 'CLOSED').length, deny.length),
    unauthorized_succeeded_violations: deny.filter((r) => r.observed !== 'CLOSED').map((r) => r.id),
    info_rows_not_counted: all.filter((r) => r.scope === 'info').map((r) => `${r.id}:${r.observed}`),
    errors: all.filter((r) => r.observed === 'ERROR').map((r) => r.id),
  };
  console.log(`  authorized success ${summary.reachability.authorized_access_success_rate_pct}% · unauthorized blocking ${summary.reachability.unauthorized_access_blocking_rate_pct}%`);
}

// ---------- 3. akses database dengan kredensial layanan sendiri ----------
function dbConnect(src, host, dbname) {
  let command;
  if (src === 'food') command = ['python', '-c', `import os,pymysql\ntry:\n    pymysql.connect(host='${host}',port=3306,user=os.environ['DB_USER'],password=os.environ['DB_PASSWORD'],database='${dbname}',connect_timeout=3).close(); print('CONNECTED')\nexcept Exception as e:\n    print('DENIED ' + type(e).__name__ + ' ' + str(e)[:70])`];
  else if (src === 'request') command = ['node', '-e', `require('mysql2/promise').createConnection({host:'${host}',port:3306,user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:'${dbname}',connectTimeout:3000}).then(c=>{console.log('CONNECTED');return c.end()}).catch(e=>console.log('DENIED '+(e.code||e.name)+' '+String(e.message).slice(0,70))).finally(()=>process.exit(0))`];
  else command = ['php', '-r', `try{new PDO('mysql:host=${host};port=3306;dbname=${dbname}',getenv('DB_USERNAME'),getenv('DB_PASSWORD'),[PDO::ATTR_TIMEOUT=>3,PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);echo 'CONNECTED';}catch(Throwable $e){echo 'DENIED '.get_class($e).' '.substr($e->getMessage(),0,70);}`];
  const r = exec(SERVICE[src], command);
  const out = r.out.trim();
  if (out.startsWith('CONNECTED')) return { state: 'CONNECTED', detail: '' };
  if (out.startsWith('DENIED')) return { state: 'DENIED', detail: out.slice(7) };
  return { state: 'ERROR', detail: (out || r.err).slice(0, 120) };
}
async function cmdDbAccess() {
  console.log('\n[dbaccess] koneksi database memakai kredensial layanan sendiri (lapis autentikasi DB)');
  const d = P.dbHost;
  const cases = [
    ['food', 'food', 'sharebite_food', 'allow'], ['request', 'request', 'sharebite_request', 'allow'], ['donation', 'donation', 'sharebite_donation', 'allow'],
    ['food', 'request', 'sharebite_request', 'deny'], ['food', 'donation', 'sharebite_donation', 'deny'],
    ['request', 'food', 'sharebite_food', 'deny'], ['request', 'donation', 'sharebite_donation', 'deny'],
    ['donation', 'food', 'sharebite_food', 'deny'], ['donation', 'request', 'sharebite_request', 'deny'],
  ];
  const rows = [];
  for (const [src, dstKey, dbname, expect] of cases) {
    const r = dbConnect(src, d[dstKey], dbname);
    const ok = (expect === 'allow' && r.state === 'CONNECTED') || (expect === 'deny' && r.state === 'DENIED');
    const layer = r.state === 'DENIED' ? (/getaddrinfo|resolve|Name or service|Temporary failure|php_network_getaddresses|ENOTFOUND|EAI_AGAIN|2002/i.test(r.detail) ? 'diblokir di jaringan (nama host tidak ter-resolve)' : 'ditolak oleh autentikasi/otorisasi database') : '';
    rows.push({ source: src, db_host: d[dstKey], database: dbname, expected: expect, observed: r.state, policy_met: ok, blocked_at: layer, detail: r.detail });
    console.log(`  ${ok ? '✓' : '✗'} ${src} → ${d[dstKey]}/${dbname} harapan=${expect} hasil=${r.state} ${layer ? `[${layer}]` : ''}`);
  }
  writeCsv('db_access.csv', rows);
  summary.dbaccess = { cases: rows.length, policy_met: rows.filter((r) => r.policy_met === true).length, errors: rows.filter((r) => r.observed === 'ERROR').length };
}

// ---------- 4. akses level aplikasi (401/403) ----------
async function cmdAppAccess() {
  console.log('\n[appaccess] autentikasi vs otorisasi lewat gateway');
  const rec = await registerUser('recipient', 'rec');
  const donor = await registerUser('donor', 'donor');
  const t = (id, desc, expectSet, r) => ({ id, description: desc, expected_status: expectSet.join('|'), observed_status: r.status || r.error, policy_met: expectSet.includes(r.status), note: '' });
  const rows = [];
  const add = (id, desc, expectSet, r) => { const x = t(id, desc, expectSet, r); rows.push(x); console.log(`  ${x.policy_met ? '✓' : '✗'} ${id} ${desc} → ${x.observed_status}`); };
  add('A01', 'Food tanpa token', [401], await http('GET', `${U.food}/api/v1/foods`));
  add('A02', 'Request tanpa token', [401], await http('GET', `${U.request}/api/v1/requests`));
  add('A03', 'Identity /auth/me tanpa token', [401], await http('GET', `${U.identity}/api/v1/auth/me`));
  add('A04', 'Token palsu (signature salah)', [401], await http('GET', `${U.food}/api/v1/foods`, { token: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.invalid' }));
  add('A05', 'Penerima membuat makanan (role salah)', [403], await http('POST', `${U.food}/api/v1/foods`, { token: rec.token, body: foodBody('x') }));
  add('A06', 'Donor membuka daftar pengguna admin', [403], await http('GET', `${U.identity}/api/v1/users`, { token: donor.token }));
  add('A07', 'Endpoint internal Food lewat gateway publik', [401, 403, 404], await http('POST', `${U.food}/internal/v1/foods/1/reservations`, { body: { request_id: uuid(), quantity: 1 } }));
  add('A08', 'Endpoint internal Request lewat gateway publik', [401, 403, 404], await http('POST', `${U.request}/internal/v1/requests/1/status`, { body: { status: 'completed' } }));
  add('A09', 'Endpoint internal Donation lewat gateway publik', [401, 403, 404], await http('POST', `${U.identity}/api/v1/internal/notifications`, { body: { user_id: 1, type: 'x', title: 'x' } }));
  add('A10', 'Endpoint internal dengan X-Service-Key palsu', [401, 403, 404], await http('POST', `${U.food}/internal/v1/foods/1/reservations`, { headers: { 'X-Service-Key': 'kunci-palsu' }, body: { request_id: uuid(), quantity: 1 } }));
  writeCsv('app_access.csv', rows);
  summary.appaccess = { cases: rows.length, policy_met: rows.filter((r) => r.policy_met).length, rate_pct: pct(rows.filter((r) => r.policy_met).length, rows.length) };
  // di baseline gateway meneruskan /internal/* sehingga A07-A10 hanya terlindungi X-Service-Key (401): ini temuan, bukan error
}

// ---------- 5. performa ----------
const stats = (a) => {
  const s = [...a].sort((x, y) => x - y); const n = s.length;
  const q = (p) => s[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))];
  const mean = a.reduce((x, y) => x + y, 0) / n;
  const sd = Math.sqrt(a.reduce((x, y) => x + (y - mean) ** 2, 0) / Math.max(1, n - 1));
  return { n, mean_ms: +mean.toFixed(2), sd_ms: +sd.toFixed(2), median_ms: +q(0.5).toFixed(2), p95_ms: +q(0.95).toFixed(2), min_ms: +s[0].toFixed(2), max_ms: +s[n - 1].toFixed(2) };
};
async function cmdPerformance() {
  console.log(`\n[performance] ${N} sampel per endpoint lewat ${BASE} (pemanasan 3x, berurutan)`);
  const rec = await registerUser('recipient', 'perf');
  const targets = [
    { name: 'GET public foods (Food+DB Food)', method: 'GET', url: `${U.food}/api/v1/public/foods` },
    { name: 'GET public categories (Food)', method: 'GET', url: `${U.food}/api/v1/public/categories` },
    { name: 'GET foods + JWT (Food)', method: 'GET', url: `${U.food}/api/v1/foods`, token: rec.token },
    { name: 'GET requests + JWT (Request+DB Request)', method: 'GET', url: `${U.request}/api/v1/requests`, token: rec.token },
    { name: 'GET donations + JWT (Donation+DB Donation)', method: 'GET', url: `${U.identity}/api/v1/donations`, token: rec.token },
    { name: 'GET auth/me + JWT (Donation)', method: 'GET', url: `${U.identity}/api/v1/auth/me`, token: rec.token },
    { name: 'GET static index.html (gateway)', method: 'GET', url: `${BASE}/` },
  ];
  const raw = []; const sum = [];
  for (const tg of targets) {
    for (let i = 0; i < 3; i++) await http(tg.method, tg.url, { token: tg.token });
    const ms = []; let errors = 0;
    for (let i = 1; i <= N; i++) {
      const r = await http(tg.method, tg.url, { token: tg.token });
      const ok = r.status >= 200 && r.status < 300;
      if (!ok) errors++;
      raw.push({ endpoint: tg.name, iteration: i, status: r.status, ok, ms: +r.ms.toFixed(2) });
      if (ok) ms.push(r.ms);
    }
    if (ms.length) sum.push({ endpoint: tg.name, ...stats(ms), errors });
    console.log(`  ${tg.name}: ${ms.length ? `mean ${stats(ms).mean_ms} ms, p95 ${stats(ms).p95_ms} ms` : 'SEMUA GAGAL'} (error ${errors}/${N})`);
  }
  writeCsv('performance_raw.csv', raw);
  writeCsv('performance_summary.csv', sum);
  summary.performance = { base: BASE, n: N, mean_of_means_ms: sum.length ? +(sum.reduce((a, b) => a + b.mean_ms, 0) / sum.length).toFixed(2) : null, tls: BASE.startsWith('https') };
}

// ---------- 6. ketahanan layanan ----------
const FEATURES = {
  website_static: { dep: ['web'] },
  login: { dep: ['web', 'donation-service', 'db-donation'] },
  food_catalog_public: { dep: ['web', 'food-service', 'db-food'] },
  food_list_jwt: { dep: ['web', 'food-service', 'db-food'] },
  requests_list_jwt: { dep: ['web', 'request-service', 'db-request'] },
  donations_list_jwt: { dep: ['web', 'donation-service', 'db-donation'] },
};
async function probeAll(ctx) {
  const t = ctx.tokens;
  const calls = {
    website_static: () => http('GET', `${BASE}/`, { timeout: 4000 }),
    login: () => http('POST', `${U.identity}/api/v1/auth/login`, { body: { email: ctx.probeUser.email, password: ctx.probeUser.password }, timeout: 4000 }),
    food_catalog_public: () => http('GET', `${U.food}/api/v1/public/foods`, { timeout: 4000 }),
    food_list_jwt: () => http('GET', `${U.food}/api/v1/foods`, { token: t.recipient, timeout: 4000 }),
    requests_list_jwt: () => http('GET', `${U.request}/api/v1/requests`, { token: t.recipient, timeout: 4000 }),
    donations_list_jwt: () => http('GET', `${U.identity}/api/v1/donations`, { token: t.donor, timeout: 4000 }),
  };
  const out = {};
  for (const [k, fn] of Object.entries(calls)) {
    const r = await fn();
    out[k] = { ok: r.status === 200, status: r.status || r.error };
    if (r.status === 429) ctx.rateLimited = true;
  }
  return out;
}
function scenarios() {
  const base = [
    { id: 'food-service', svc: 'food-service' }, { id: 'request-service', svc: 'request-service' }, { id: 'donation-service', svc: 'donation-service' },
  ];
  const dbs = PROFILE === 'baseline'
    ? [{ id: 'database(mysql, semua layanan)', svc: 'mysql', deps: ['db-food', 'db-request', 'db-donation'] }]
    : [{ id: 'db-food', svc: 'db-food' }, { id: 'db-request', svc: 'db-request' }, { id: 'db-donation', svc: 'db-donation' }];
  const all = [...base, ...dbs, { id: 'web (gateway)', svc: 'web', deps: ['web'] }];
  const only = opt('only');
  return only && only !== true ? all.filter((s) => only.split(',').includes(s.svc)) : all;
}
function expectedFailures(sc) {
  const dead = sc.deps || [sc.svc];
  return Object.entries(FEATURES).filter(([, f]) => f.dep.some((d) => dead.includes(d))).map(([k]) => k);
}
async function waitHealthy(svc, timeoutS) {
  const t0 = now();
  while ((now() - t0) / 1000 < timeoutS) {
    const s = runningServices().find((x) => x.service === svc);
    if (s && s.state === 'running' && (s.health === 'healthy' || s.health === '')) return (now() - t0) / 1000;
    await sleep(1000);
  }
  return null;
}
async function cmdResilience() {
  console.log(`\n[resilience] mode=${MODE}; ${PROBES} probe per fitur saat gangguan; batas pemulihan ${RECOVERY_TIMEOUT_S}s`);
  const ctx = { tokens: {}, rateLimited: false };
  const rec = await registerUser('recipient', 'res'); const donor = await registerUser('donor', 'resdon');
  ctx.tokens = { recipient: rec.token, donor: donor.token };
  ctx.probeUser = donor;
  const rows = []; const persist = [];
  for (const sc of scenarios()) {
    console.log(`\n  ── skenario: ${sc.id} dimatikan`);
    // pastikan awal sehat
    const pre = await probeAll(ctx);
    if (!Object.values(pre).every((x) => x.ok)) { console.log('  ! kondisi awal tidak sehat, skenario dilewati:', JSON.stringify(pre)); rows.push({ scenario: sc.id, note: 'dilewati: kondisi awal tidak sehat' }); continue; }
    const tStop = now();
    if (MODE === 'crash') compose(['kill', sc.svc], { allowFail: true }); else compose(['stop', '-t', '2', sc.svc]);
    const stopSeconds = (now() - tStop) / 1000;
    await sleep(1500);
    // jendela gangguan: PROBES putaran probe
    const during = Object.fromEntries(Object.keys(FEATURES).map((k) => [k, { ok: 0, total: 0, statuses: new Set() }]));
    let autoRecovered = false;
    for (let i = 0; i < PROBES; i++) {
      const r = await probeAll(ctx);
      for (const [k, v] of Object.entries(r)) { during[k].total++; if (v.ok) during[k].ok++; during[k].statuses.add(v.status); }
      await sleep(500);
    }
    // pemulihan
    const tRecover0 = now();
    if (MODE !== 'crash') startService(sc.svc);
    const firstOk = {};
    let allOkAt = null; let loginTried = 0;
    while ((now() - tRecover0) / 1000 < RECOVERY_TIMEOUT_S) {
      const r = await probeAll(ctx); loginTried++;
      for (const [k, v] of Object.entries(r)) if (v.ok && firstOk[k] === undefined) firstOk[k] = (now() - tRecover0) / 1000;
      if (Object.values(r).every((x) => x.ok)) { allOkAt = (now() - tRecover0) / 1000; break; }
      await sleep(1000);
    }
    if (MODE === 'crash') autoRecovered = allOkAt !== null;
    if (allOkAt === null) {
      startService(sc.svc);
      await waitHealthy(sc.svc, 90);
    }
    const healthyAfter = await waitHealthy(sc.svc, 60);
    const failedFeatures = Object.entries(during).filter(([, v]) => v.ok < v.total).map(([k]) => k);
    const unaffected = Object.entries(during).filter(([, v]) => v.ok === v.total).map(([k]) => k);
    const exp = expectedFailures(sc);
    const totalProbes = Object.values(during).reduce((a, b) => a + b.total, 0);
    const okProbes = Object.values(during).reduce((a, b) => a + b.ok, 0);
    rows.push({
      scenario: sc.id, mode: MODE, features_total: Object.keys(FEATURES).length,
      failure_impact_features: failedFeatures.length, failed_features: failedFeatures.join(' '), still_working_features: unaffected.join(' '),
      login_during_outage: during.login.ok === during.login.total ? 'BERFUNGSI' : during.login.ok === 0 ? 'GAGAL' : 'SEBAGIAN',
      expected_failed_features: exp.join(' '), matches_dependency_map: [...exp].sort().join() === [...failedFeatures].sort().join(),
      service_availability_pct: pct(okProbes, totalProbes),
      recovery_time_all_features_s: allOkAt === null ? '' : +allOkAt.toFixed(2),
      recovered_within_timeout: allOkAt !== null, auto_recovered_by_restart_policy: MODE === 'crash' ? autoRecovered : '',
      container_healthy_after_s: healthyAfter === null ? '' : +healthyAfter.toFixed(2),
      per_feature_recovery_s: Object.entries(firstOk).map(([k, v]) => `${k}=${v.toFixed(1)}`).join(' '),
      outage_statuses: Object.entries(during).map(([k, v]) => `${k}:${[...v.statuses].join('/')}`).join(' '),
      stop_command_s: +stopSeconds.toFixed(2),
      rate_limited_invalid: ctx.rateLimited,
    });
    console.log(`    fitur terdampak: ${failedFeatures.length}/${Object.keys(FEATURES).length} [${failedFeatures.join(', ') || '-'}]; login=${rows[rows.length - 1].login_during_outage}; ketersediaan ${pct(okProbes, totalProbes)}%; pulih ${allOkAt === null ? 'TIDAK' : allOkAt.toFixed(1) + 's'}`);
    if (ctx.rateLimited) console.log('    ! HTTP 429 pada login: naikkan LOGIN_RATE_LIMIT di .env (sementara) lalu `docker compose up -d donation-service` dan ulangi.');
    // token bisa kedaluwarsa (15 menit): perbarui
    const l = await http('POST', `${U.identity}/api/v1/auth/login`, { body: { email: rec.email, password: rec.password } });
    if (l.status === 200) ctx.tokens.recipient = l.data.access_token;
    const l2 = await http('POST', `${U.identity}/api/v1/auth/login`, { body: { email: donor.email, password: donor.password } });
    if (l2.status === 200) ctx.tokens.donor = l2.data.access_token;
  }
  writeCsv('resilience.csv', rows);
  const done = rows.filter((r) => r.failure_impact_features !== undefined);
  summary.resilience = {
    scenarios: done.length,
    mean_failure_impact_features: done.length ? +(done.reduce((a, b) => a + b.failure_impact_features, 0) / done.length).toFixed(2) : null,
    mean_availability_pct: done.length ? +(done.reduce((a, b) => a + b.service_availability_pct, 0) / done.length).toFixed(1) : null,
    mean_recovery_time_s: (() => { const v = done.filter((r) => r.recovery_time_all_features_s !== '').map((r) => r.recovery_time_all_features_s); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : null; })(),
    all_recovered: done.every((r) => r.recovered_within_timeout),
    login_survives_in: done.filter((r) => r.login_during_outage === 'BERFUNGSI').map((r) => r.scenario),
  };
}

// ---------- 7. persistensi ----------
async function cmdPersistence() {
  console.log('\n[persistence] buat ulang container database (rm + up), data harus tetap ada di Docker volume');
  const donor = await registerUser('donor', 'pdon'); const rec = await registerUser('recipient', 'prec');
  const food = await http('POST', `${U.food}/api/v1/foods`, { token: donor.token, body: foodBody(`persist-${Date.now()}`) });
  if (food.status !== 201) die(`Gagal membuat data marker makanan (HTTP ${food.status})`);
  const req = await http('POST', `${U.request}/api/v1/requests`, { token: rec.token, headers: { 'Idempotency-Key': uuid() }, body: { food_id: food.data.id, quantity: 1, note: 'marker persistensi' } });
  if (req.status !== 201 && req.status !== 200) die(`Gagal membuat data marker permintaan (HTTP ${req.status})`);
  const checks = {
    food: () => http('GET', `${U.food}/api/v1/foods/${food.data.id}`, { token: rec.token }),
    request: () => http('GET', `${U.request}/api/v1/requests/${req.data.id}`, { token: rec.token }),
    donation: () => http('POST', `${U.identity}/api/v1/auth/login`, { body: { email: donor.email, password: donor.password } }),
  };
  const targets = PROFILE === 'baseline' ? [['mysql', ['food', 'request', 'donation']]] : [['db-food', ['food']], ['db-request', ['request']], ['db-donation', ['donation']]];
  const rows = [];
  for (const [svc, keys] of targets) {
    for (const k of keys) { const b = await checks[k](); if (b.status !== 200) die(`Marker ${k} tidak terbaca sebelum uji (HTTP ${b.status})`); }
    const idBefore = compose(['ps', '-q', svc], { allowFail: true }).out;
    compose(['rm', '-sf', svc]);                      // container dihapus (volume TIDAK dihapus)
    const t0 = now();
    compose(['up', '-d', '--no-build', svc]);
    const healthy = await waitHealthy(svc, RECOVERY_TIMEOUT_S);
    const idAfter = compose(['ps', '-q', svc], { allowFail: true }).out;
    await sleep(1500);
    for (const k of keys) {
      let r = await checks[k](); const tp = now();
      while (r.status !== 200 && (now() - tp) / 1000 < 45) { await sleep(1500); r = await checks[k](); }
      rows.push({ database: svc, marker: k, container_recreated: idBefore !== idAfter, healthy_after_s: healthy === null ? '' : +healthy.toFixed(2), data_present_after: r.status === 200, http_status: r.status, recovery_to_data_s: +((now() - t0) / 1000).toFixed(2) });
      console.log(`  ${r.status === 200 ? '✓' : '✗'} ${svc}: container dibuat ulang=${idBefore !== idAfter}; data ${k} ${r.status === 200 ? 'masih ada' : 'HILANG/tidak terbaca'}`);
    }
  }
  writeCsv('persistence.csv', rows);
  summary.persistence = { checks: rows.length, data_persisted: rows.filter((r) => r.data_present_after).length, persistence_rate_pct: pct(rows.filter((r) => r.data_present_after).length, rows.length) };
}

// ---------- main ----------
(async () => {
  if (cmd === 'help' || argv.includes('--help')) { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^\/\*\n?/, '').replace(/^#!.*\n/, '')); return; }
  const table = { exposure: cmdExposure, reachability: cmdReachability, dbaccess: cmdDbAccess, appaccess: cmdAppAccess, performance: cmdPerformance, resilience: cmdResilience, persistence: cmdPersistence };
  const order = cmd === 'all' ? ['exposure', 'reachability', 'dbaccess', 'appaccess', 'performance', 'persistence', 'resilience'] : [cmd];
  for (const c of order) if (!table[c]) die(`perintah tidak dikenal: ${c} (lihat --help)`);
  requireStackUp();
  console.log(`Profil: ${PROFILE} · label: ${LABEL} · gateway: ${BASE} · hasil: ${path.relative(ROOT, OUT)}`);
  for (const c of order) {
    try { await table[c](); } catch (e) { console.error(`✗ ${c} gagal: ${e.message}`); summary[c] = { error: e.message }; }
  }
  const meta = {
    label: LABEL, profile: PROFILE, started: iso(), gateway: BASE, compose_file: P.compose, options: { n: N, repeat: REPEAT, probes: PROBES, mode: MODE, hostTarget: HOST_TARGET },
    environment: { node: process.version, os: `${os.platform()} ${os.release()} ${os.arch()}`, cpus: os.cpus().length, memory_gb: +(os.totalmem() / 1e9).toFixed(1), ...dockerVersions() },
    note: 'Pengujian host berasal dari komputer yang menjalankan Docker (bukan komputer luar sungguhan). Untuk komputer luar, jalankan dari mesin lain dengan --host-target <IP-VM>.',
  };
  fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 2));
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(`\nSelesai. Ringkasan: ${path.relative(ROOT, path.join(OUT, 'summary.json'))}`);
})();
