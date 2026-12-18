#!/usr/bin/env node
/*
 * Membandingkan hasil eksperimen baseline (sebelum) dengan segmented (sesudah).
 *   node experiments/analyze.js <folder-baseline> <folder-segmented> [folder-keluaran]
 * Contoh:
 *   node experiments/analyze.js experiments/results/baseline_2026-... experiments/results/segmented_2026-...
 * Keluaran: comparison.csv, comparison.md, dan grafik SVG (chart-*.svg) di folder keluaran
 * (default: experiments/results/comparison_<waktu>/). Hanya menghitung dari data mentah yang ada;
 * tidak ada angka yang diisi manual.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const [, , beforeDir, afterDir, outArg] = process.argv;
if (!beforeDir || !afterDir) { console.error('Pemakaian: node experiments/analyze.js <baseline> <segmented> [keluaran]'); process.exit(1); }
const out = path.resolve(outArg || path.join('experiments', 'results', `comparison_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`));
fs.mkdirSync(out, { recursive: true });

function parseCsv(file) {
  if (!fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
  const rows = []; let cur = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { cur.push(cell); cell = ''; }
    else if (c === '\n') { cur.push(cell); rows.push(cur); cur = []; cell = ''; }
    else cell += c;
  }
  if (cell || cur.length) { cur.push(cell); rows.push(cur); }
  const [head, ...body] = rows.filter((r) => r.length > 1 || r[0] !== '');
  return head ? body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]))) : [];
}
const load = (dir, f) => parseCsv(path.join(dir, f));
const readJson = (dir, f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { return {}; } };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const num = (v) => (v === '' || v === undefined ? null : Number(v));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const r2 = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);

function metrics(dir) {
  const m = {};
  const reach = load(dir, 'reachability.csv').filter((r) => r.scope === 'network' && r.observed !== 'ERROR');
  const allow = reach.filter((r) => r.expected === 'allow'); const deny = reach.filter((r) => r.expected === 'deny');
  m.authorized_total = allow.length; m.authorized_success = allow.filter((r) => r.observed === 'OPEN').length;
  m.authorized_access_success_rate_pct = pct(m.authorized_success, allow.length);
  m.unauthorized_total = deny.length; m.unauthorized_succeeded = deny.filter((r) => r.observed !== 'CLOSED').length;
  m.unauthorized_blocked = deny.length - m.unauthorized_succeeded;
  m.unauthorized_access_blocking_rate_pct = pct(m.unauthorized_blocked, deny.length);
  m.violations = deny.filter((r) => r.observed !== 'CLOSED').map((r) => r.id).join(' ');
  const expo = load(dir, 'exposure_ports.csv').filter((r) => r.host_port);
  m.published_ports_total = expo.length;
  m.published_internal_ports = expo.filter((r) => ['service-internal', 'database'].includes(r.kind)).length;
  const nets = load(dir, 'network_membership.csv');
  m.docker_networks = new Set(nets.flatMap((r) => (r.networks || '').split(' ').filter(Boolean))).size;
  const db = load(dir, 'db_access.csv');
  m.db_policy_met_pct = pct(db.filter((r) => r.policy_met === 'true').length, db.length);
  const app = load(dir, 'app_access.csv');
  m.app_policy_met_pct = pct(app.filter((r) => r.policy_met === 'true').length, app.length);
  const perf = load(dir, 'performance_summary.csv');
  m.perf = Object.fromEntries(perf.map((r) => [r.endpoint, { mean: num(r.mean_ms), p95: num(r.p95_ms), n: num(r.n), errors: num(r.errors) }]));
  m.perf_mean_of_means_ms = r2(mean(perf.map((r) => num(r.mean_ms)).filter((v) => v !== null)));
  const res = load(dir, 'resilience.csv').filter((r) => r.failure_impact_features !== undefined && r.failure_impact_features !== '');
  m.resilience = res;
  m.resilience_mean_failure_impact = r2(mean(res.map((r) => num(r.failure_impact_features))));
  m.resilience_mean_availability_pct = r2(mean(res.map((r) => num(r.service_availability_pct))));
  m.resilience_mean_recovery_s = r2(mean(res.map((r) => num(r.recovery_time_all_features_s)).filter((v) => v !== null)));
  m.resilience_all_recovered = res.length ? res.every((r) => r.recovered_within_timeout === 'true') : null;
  const per = load(dir, 'persistence.csv');
  m.persistence_rate_pct = pct(per.filter((r) => r.data_present_after === 'true').length, per.length);
  return m;
}

const B = metrics(beforeDir); const A = metrics(afterDir);
const rows = [];
const add = (metric, unit, before, after, note = '') => rows.push({ metric, unit, before: before ?? '', after: after ?? '', change: before !== null && after !== null && before !== undefined && after !== undefined && typeof before === 'number' ? r2(after - before) : '', note });
add('Authorized access success rate', '%', B.authorized_access_success_rate_pct, A.authorized_access_success_rate_pct, `${B.authorized_success}/${B.authorized_total} → ${A.authorized_success}/${A.authorized_total}`);
add('Unauthorized access blocking rate', '%', B.unauthorized_access_blocking_rate_pct, A.unauthorized_access_blocking_rate_pct, `${B.unauthorized_blocked}/${B.unauthorized_total} → ${A.unauthorized_blocked}/${A.unauthorized_total}`);
add('Unauthorized access berhasil (pelanggaran)', 'jumlah', B.unauthorized_succeeded, A.unauthorized_succeeded, `sebelum: ${B.violations || '-'}; sesudah: ${A.violations || '-'}`);
add('Port internal/database terbuka ke host', 'jumlah', B.published_internal_ports, A.published_internal_ports);
add('Total port terpublikasi', 'jumlah', B.published_ports_total, A.published_ports_total);
add('Jumlah jaringan Docker', 'jumlah', B.docker_networks, A.docker_networks);
add('Kepatuhan uji akses database (kredensial layanan)', '%', B.db_policy_met_pct, A.db_policy_met_pct);
add('Kepatuhan uji 401/403 lewat gateway', '%', B.app_policy_met_pct, A.app_policy_met_pct);
add('Response time rata-rata (rata-rata semua endpoint)', 'ms', B.perf_mean_of_means_ms, A.perf_mean_of_means_ms, 'sesudah memakai HTTPS (TLS) di gateway; baseline HTTP');
add('Rata-rata fitur terdampak per kegagalan satu container', 'fitur', B.resilience_mean_failure_impact, A.resilience_mean_failure_impact);
add('Ketersediaan layanan rata-rata saat gangguan', '%', B.resilience_mean_availability_pct, A.resilience_mean_availability_pct);
add('Waktu pemulihan rata-rata', 'detik', B.resilience_mean_recovery_s, A.resilience_mean_recovery_s);
add('Semua skenario pulih dalam batas waktu', 'bool', String(B.resilience_all_recovered), String(A.resilience_all_recovered));
add('Persistensi data setelah container DB dibuat ulang', '%', B.persistence_rate_pct, A.persistence_rate_pct);
const cols = ['metric', 'unit', 'before', 'after', 'change', 'note'];
const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
fs.writeFileSync(path.join(out, 'comparison.csv'), [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n');

// ---------- grafik SVG ----------
const COLORS = { before: '#d97757', after: '#2f7d6d' };
function barChart(title, unit, items, file, { max } = {}) {
  const W = 760; const rowH = 46; const left = 250; const top = 64; const H = top + items.length * rowH + 40;
  const vmax = max || Math.max(1, ...items.flatMap((i) => [i.before || 0, i.after || 0])) * 1.15;
  const x = (v) => left + ((W - left - 60) * (v || 0)) / vmax;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Arial, sans-serif" font-size="13"><rect width="100%" height="100%" fill="#fff"/>`;
  s += `<text x="20" y="28" font-size="16" font-weight="600" fill="#222">${title}</text>`;
  s += `<g font-size="12"><rect x="20" y="40" width="12" height="12" fill="${COLORS.before}"/><text x="38" y="51">Sebelum (baseline)</text><rect x="170" y="40" width="12" height="12" fill="${COLORS.after}"/><text x="188" y="51">Sesudah (segmentasi)</text><text x="${W - 20}" y="51" text-anchor="end" fill="#666">satuan: ${unit}</text></g>`;
  items.forEach((it, i) => {
    const y = top + i * rowH;
    s += `<text x="${left - 10}" y="${y + 20}" text-anchor="end" fill="#333">${it.label}</text>`;
    for (const [k, off] of [['before', 0], ['after', 20]]) {
      const v = it[k];
      s += `<rect x="${left}" y="${y + off}" width="${Math.max(1, x(v) - left)}" height="16" rx="2" fill="${COLORS[k]}"/>`;
      s += `<text x="${x(v) + 6}" y="${y + off + 13}" fill="#333" font-size="12">${v === null || v === undefined ? 'n/a' : v}</text>`;
    }
  });
  s += `</svg>`;
  fs.writeFileSync(path.join(out, file), s);
}
const svgEsc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
barChart('Keamanan jaringan: keberhasilan akses', '%', [
  { label: 'Authorized access success', before: B.authorized_access_success_rate_pct, after: A.authorized_access_success_rate_pct },
  { label: 'Unauthorized access blocked', before: B.unauthorized_access_blocking_rate_pct, after: A.unauthorized_access_blocking_rate_pct },
  { label: 'Uji 401/403 gateway terpenuhi', before: B.app_policy_met_pct, after: A.app_policy_met_pct },
], 'chart-access-rates.svg', { max: 100 });
barChart('Eksposur layanan', 'jumlah', [
  { label: 'Port internal/DB terbuka ke host', before: B.published_internal_ports, after: A.published_internal_ports },
  { label: 'Total port terpublikasi', before: B.published_ports_total, after: A.published_ports_total },
  { label: 'Jaringan Docker', before: B.docker_networks, after: A.docker_networks },
], 'chart-exposure.svg');
const endpoints = Object.keys({ ...B.perf, ...A.perf });
if (endpoints.length) {
  barChart('Response time rata-rata per endpoint (lewat gateway)', 'ms', endpoints.map((e) => ({ label: svgEsc(e.replace(/ \(.*\)/, '')), before: B.perf[e] ? r2(B.perf[e].mean) : null, after: A.perf[e] ? r2(A.perf[e].mean) : null })), 'chart-response-time.svg');
}
const scn = [...new Set([...B.resilience, ...A.resilience].map((r) => r.scenario))];
if (scn.length) {
  const f = (set, s, k) => { const r = set.find((x) => x.scenario === s); return r ? num(r[k]) : null; };
  barChart('Dampak kegagalan satu container (fitur terdampak dari 6)', 'fitur', scn.map((s) => ({ label: svgEsc(s), before: f(B.resilience, s, 'failure_impact_features'), after: f(A.resilience, s, 'failure_impact_features') })), 'chart-failure-impact.svg', { max: 6 });
  barChart('Waktu pemulihan layanan', 'detik', scn.map((s) => ({ label: svgEsc(s), before: f(B.resilience, s, 'recovery_time_all_features_s'), after: f(A.resilience, s, 'recovery_time_all_features_s') })), 'chart-recovery-time.svg');
}

// ---------- laporan markdown ----------
const md = [];
md.push('# Perbandingan eksperimen: sebelum vs sesudah segmentasi', '');
md.push(`- Sebelum : \`${beforeDir}\``, `- Sesudah : \`${afterDir}\``, '');
md.push('| Metrik | Satuan | Sebelum | Sesudah | Selisih | Catatan |', '|---|---|---:|---:|---:|---|');
for (const r of rows) md.push(`| ${r.metric} | ${r.unit} | ${r.before} | ${r.after} | ${r.change} | ${r.note} |`);
md.push('', '## Cara membaca', '',
  '- **Authorized access success rate** = akses yang diizinkan dan berhasil / seluruh akses yang diizinkan.',
  '- **Unauthorized access blocking rate** = akses yang tidak diizinkan dan berhasil diblokir / seluruh akses yang tidak diizinkan.',
  '- Baris `I01`/`I02` (Food→Request, Donation→Food) tidak dihitung: jaringan backend bersifat datar, Docker Network tidak dapat memblokir *arah* komunikasi; perlindungannya di lapisan aplikasi (X-Service-Key/JWT).',
  '- Pengujian "komputer luar" dari host yang sama dengan Docker adalah pendekatan; ulangi dari mesin lain dengan `--host-target <IP>` untuk klaim yang lebih kuat.',
  '- Perbedaan response time sesudah perubahan mencakup biaya TLS di gateway; interpretasikan bersama p95 dan simpangan baku di `performance_summary.csv`.',
  '', '## Ketahanan layanan per skenario', '');
md.push('| Skenario | Fitur terdampak (sebelum → sesudah) | Login saat gangguan (sebelum → sesudah) | Ketersediaan % | Pemulihan (detik) |', '|---|---|---|---|---|');
for (const s of scn) {
  const b = B.resilience.find((x) => x.scenario === s) || {}; const a = A.resilience.find((x) => x.scenario === s) || {};
  md.push(`| ${s} | ${b.failure_impact_features ?? 'n/a'} → ${a.failure_impact_features ?? 'n/a'} | ${b.login_during_outage ?? 'n/a'} → ${a.login_during_outage ?? 'n/a'} | ${b.service_availability_pct ?? 'n/a'} → ${a.service_availability_pct ?? 'n/a'} | ${b.recovery_time_all_features_s ?? 'n/a'} → ${a.recovery_time_all_features_s ?? 'n/a'} |`);
}
md.push('', 'Grafik: `chart-access-rates.svg`, `chart-exposure.svg`, `chart-response-time.svg`, `chart-failure-impact.svg`, `chart-recovery-time.svg`.');
fs.writeFileSync(path.join(out, 'comparison.md'), md.join('\n') + '\n');
console.log(`Selesai → ${out}`);
for (const r of rows) console.log(`  ${r.metric}: ${r.before} → ${r.after} ${r.unit}`);
