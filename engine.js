/* BLV Captive Risk Score engine: GLM fitting, cross-validation, scoring and captive simulation.
   No dependencies. Runs in the browser and in Node (for tests).
   Four GLMs, all with a log link: claim count (Poisson, offset ln units) and claim size (Gamma, weighted by claims),
   each for property and for general liability. Relativities are shrunk toward 1.00 by a ridge penalty
   whose strength is set by tau, the prior standard deviation of a log relativity. */
(function (root) {
'use strict';
const RESERVED = ['member', 'property', 'year', 'units', 'tiv', 'prop_claims', 'prop_loss', 'gl_claims', 'gl_loss'];
const COVERAGES = [{ k: 'prop', name: 'Property' }, { k: 'gl', name: 'General liability' }];

// ---------- random numbers ----------
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function normal(r) { let u; do { u = r(); } while (u === 0); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
function gamma(r, k) { // Marsaglia-Tsang, scale 1
  if (k < 1) { let u; do { u = r(); } while (u === 0); return gamma(r, k + 1) * Math.pow(u, 1 / k); }
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) { let x, v; do { x = normal(r); v = 1 + c * x; } while (v <= 0); v = v * v * v; const u = r(); if (u > 0 && Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v; }
}
function poisson(r, m) { if (m <= 0) return 0; if (m > 40) return poisson(r, m / 2) + poisson(r, m / 2); const L = Math.exp(-m); let k = 0, p = r(); while (p > L) { k++; p *= r(); } return k; }

// ---------- illustrative data ----------
// Every number here is invented. TRUE holds the relativities used to generate the claims, so tests can check recovery.
const TRUE = {
  prop: { f0: Math.log(0.0085), s0: Math.log(15500), tivPow: 0.45, shape: 0.7,
    f: { building: { 'Scattered homes': 0, 'Small multifamily': .10, 'Large multifamily': -.15, 'Mixed use': .20 }, ownership: { 'Nonprofit rental': 0, 'CLT ground lease': -.10, 'Co-op': -.12, TIC: .10 }, construction: { Frame: 0, Masonry: -.15, 'Fire resistive': -.35 }, roof_age: { '0-10 yrs': 0, '11-20 yrs': .20, '21+ yrs': .50 }, plumbing: { Updated: 0, Original: .45 }, sprinklers: { Yes: 0, No: .05 }, hazard: { Low: 0, Moderate: .20, High: .50 }, maintenance: { 'Written program': 0, 'As needed': .25 } },
    s: { construction: { Masonry: -.10, 'Fire resistive': -.25 }, sprinklers: { No: .40 }, hazard: { Moderate: .10, High: .35 } } },
  gl: { f0: Math.log(0.0022), s0: Math.log(24000), tivPow: 0, shape: 0.5,
    f: { building: { 'Small multifamily': .25, 'Large multifamily': .40, 'Mixed use': .55 }, ownership: { 'CLT ground lease': -.35, 'Co-op': -.15, TIC: .10 }, maintenance: { 'As needed': .40 }, plumbing: { Original: .10 } }, s: { building: { 'Mixed use': .20 } } }
};
const OWN = { 'Scattered homes': { 'CLT ground lease': .7, 'Nonprofit rental': .2, TIC: .1 }, 'Small multifamily': { 'Nonprofit rental': .45, 'Co-op': .3, TIC: .25 }, 'Large multifamily': { 'Nonprofit rental': .7, 'Co-op': .3 }, 'Mixed use': { 'Nonprofit rental': .6, 'Co-op': .25, TIC: .15 } };
function sampleData(seed = 2027) {
  const r = rng(seed), pick = (o) => { let u = r(), k; for (k in o) { u -= o[k]; if (u <= 0) return k; } return k; };
  const rows = [], eff = (t, x) => { let e = 0; for (const f in t) e += t[f][x[f]] || 0; return e; };
  for (let m = 1; m <= 36; m++) {
    const member = 'Member ' + String(m).padStart(2, '0'), anchor = m <= 7, n = anchor ? 32 + Math.floor(r() * 26) : 6 + Math.floor(r() * 18);
    const mEff = 0.15 * normal(r), pm = anchor ? .7 : .35, hz = r() < .3 ? { Low: .2, Moderate: .4, High: .4 } : { Low: .6, Moderate: .3, High: .1 };
    for (let i = 1; i <= n; i++) {
      const b = pick(anchor ? { 'Scattered homes': .25, 'Small multifamily': .35, 'Large multifamily': .3, 'Mixed use': .1 } : { 'Scattered homes': .5, 'Small multifamily': .35, 'Large multifamily': .05, 'Mixed use': .1 });
      const units = b === 'Scattered homes' ? 1 + Math.floor(r() * 12) : b === 'Small multifamily' ? 5 + Math.floor(r() * 30) : b === 'Large multifamily' ? 45 + Math.floor(r() * 80) : 8 + Math.floor(r() * 40);
      const ownership = pick(OWN[b]);
      const x = { building: b, ownership, construction: b === 'Large multifamily' ? pick({ Frame: .4, Masonry: .3, 'Fire resistive': .3 }) : pick({ Frame: .72, Masonry: .25, 'Fire resistive': .03 }), roof_age: pick({ '0-10 yrs': .35, '11-20 yrs': .35, '21+ yrs': .3 }), plumbing: pick({ Updated: .55, Original: .45 }), sprinklers: pick(b === 'Large multifamily' ? { Yes: .75, No: .25 } : { Yes: .25, No: .75 }), hazard: pick(hz), maintenance: r() < pm ? 'Written program' : 'As needed' };
      const tpu = Math.round(260 * Math.exp(.25 * normal(r))) * 1000;
      for (let y = 2021; y <= 2025; y++) {
        const o = { member, property: `M${String(m).padStart(2, '0')}-${String(i).padStart(2, '0')}`, year: y, units, tiv: units * tpu, ...x };
        for (const { k } of COVERAGES) { const t = TRUE[k]; const c = poisson(r, units * Math.exp(t.f0 + eff(t.f, x) + mEff)); let L = 0; const mu = Math.exp(t.s0 + eff(t.s, x) + t.tivPow * Math.log(tpu / 260000)) * Math.pow(1.05, y - 2021); for (let j = 0; j < c; j++) L += mu * gamma(r, t.shape) / t.shape; o[k + '_claims'] = c; o[k + '_loss'] = Math.round(L); }
        rows.push(o);
      }
    }
  }
  return rows;
}

// ---------- CSV ----------
function parseCSV(text) {
  const out = []; let row = [], cell = '', q = false; text = text.replace(/^\uFEFF/, '');
  const delim = (text.split(/\r?\n/, 1)[0].match(/\t/g) || []).length > 2 ? '\t' : ',';
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); out.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c; }
  if (cell !== '' || row.length) { row.push(cell); out.push(row); }
  return out.filter(r => r.some(c => c.trim() !== ''));
}
function readRows(text) {
  const g = parseCSV(text), errors = [], notes = []; if (g.length < 2) return { errors: ['Paste a header row and at least one row of data.'] };
  const head = g[0].map(h => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  const miss = RESERVED.filter(c => !head.includes(c)); if (miss.length) return { errors: ['Missing columns: ' + miss.join(', ') + '.'] };
  const dup = head.filter((h, i) => head.indexOf(h) !== i); if (dup.length) return { errors: ['Repeated columns: ' + dup.join(', ') + '.'] };
  const seen = new Set(), rows = [];
  for (let i = 1; i < g.length; i++) { const o = {}; let bad = null;
    head.forEach((h, j) => { const v = (g[i][j] ?? '').trim(); if (h && !RESERVED.includes(h)) o[h] = v || 'Unknown'; else if (h) { if (h === 'member' || h === 'property') { o[h] = v; if (!v) bad = h + ' is blank'; } else { const s = v.replace(/[$,\s]/g, ''), n = s === '' ? NaN : Number(s); if (!isFinite(n)) bad = `${h} is "${v}"`; else if (n < 0) bad = `${h} is negative`; o[h] = n; } } });
    if (!bad && !(o.units > 0)) bad = 'units must be above 0'; if (!bad && !(o.tiv > 0)) bad = 'tiv must be above 0';
    if (!bad) for (const { k } of COVERAGES) { if (!Number.isInteger(o[k + '_claims'])) bad = k + '_claims must be a whole number'; else if (o[k + '_loss'] > 0 && !o[k + '_claims']) bad = k + '_loss without a claim'; }
    if (!bad) { const id = o.member + '|' + o.property + '|' + o.year; if (seen.has(id)) bad = `${o.property} ${o.year} appears twice`; seen.add(id); }
    if (bad) { if (errors.length < 6) errors.push(`Row ${i + 1}: ${bad}.`); } else rows.push(o); }
  const factors = [];
  for (const h of head) if (h && !RESERVED.includes(h)) { const n = new Set(rows.map(r => r[h])).size; if (n > 12) notes.push(`${h} has ${n} different values, so it was left out. Group it into bands first.`); else if (n > 1) factors.push(h); else notes.push(`${h} never changes, so it was left out.`); }
  if (!errors.length) { if (new Set(rows.map(r => r.member)).size < 5) errors.push('At least 5 members are needed to test the model on members it has not seen.'); for (const { k, name } of COVERAGES) { const c = rows.reduce((s, r) => s + r[k + '_claims'], 0); if (c < 10) errors.push(`${name} has ${c} claims. At least 10 are needed to run, and far more to trust.`); } }
  return { rows, factors, errors, notes };
}
const cell = v => { let s = String(v); if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const toCSV = (rows, cols = Object.keys(rows[0])) => [cols.join(','), ...rows.map(r => cols.map(c => cell(r[c])).join(','))].join('\n');

// ---------- linear algebra ----------
function invert(A) { // symmetric positive definite, Cholesky
  const n = A.length, L = A.map(() => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { let s = A[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]; if (i === j) { if (!(s > 1e-12)) throw new Error('The factors overlap completely. Remove one of them.'); L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j]; }
  const inv = A.map(() => new Float64Array(n));
  for (let c = 0; c < n; c++) { const y = new Float64Array(n); for (let i = 0; i < n; i++) { let s = i === c ? 1 : 0; for (let k = 0; k < i; k++) s -= L[i][k] * y[k]; y[i] = s / L[i][i]; } for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * inv[k][c]; inv[i][c] = s / L[i][i]; } }
  return inv;
}

// ---------- design matrix ----------
function design(rows, factors) {
  const levels = {}, base = {}, terms = [{ f: null, l: 'Intercept' }];
  for (const f of factors) { const w = {}; rows.forEach(r => { w[r[f]] = (w[r[f]] || 0) + r.units; }); levels[f] = Object.keys(w).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })); base[f] = Object.keys(w).sort((a, b) => w[b] - w[a])[0]; for (const l of levels[f]) if (l !== base[f]) terms.push({ f, l }); }
  let s = 0, u = 0; rows.forEach(r => { s += r.units * Math.log(r.tiv / r.units); u += r.units; }); const tivC = s / u;
  const enc = (x, tiv) => { const v = new Float64Array(terms.length + (tiv ? 1 : 0)); terms.forEach((t, i) => { v[i] = i === 0 ? 1 : (x[t.f] === t.l ? 1 : 0); }); if (tiv) v[terms.length] = Math.log(x.tiv / x.units) - tivC; return v; };
  return { levels, base, terms, tivC, enc, factors };
}

// ---------- penalized IRLS ----------
// fam 'poisson': y counts, w exposure (rate = y/w). fam 'gamma': y mean size, w claims. Log link for both.
function irls(X, y, w, fam, P) {
  const n = X.length, p = X[0].length; let sy = 0, sw = 0; for (let i = 0; i < n; i++) { sy += y[i] * w[i]; sw += w[i]; }
  let b = new Float64Array(p), inv, it, conv = false; b[0] = Math.log(sy / sw);
  for (it = 0; it < 60; it++) { const A = Array.from({ length: p }, () => new Float64Array(p)), g = new Float64Array(p);
    for (let i = 0; i < n; i++) { if (!w[i]) continue; const x = X[i]; let e = 0; for (let j = 0; j < p; j++) if (x[j]) e += x[j] * b[j]; e = Math.max(-30, Math.min(30, e)); const mu = Math.exp(e), W = fam === 'poisson' ? w[i] * mu : w[i], z = e + (y[i] - mu) / mu;
      for (let j = 0; j < p; j++) if (x[j]) { const q = W * x[j]; g[j] += q * z; for (let k = 0; k <= j; k++) A[j][k] += q * x[k]; } }
    for (let j = 0; j < p; j++) { if (j) A[j][j] += P; for (let k = 0; k < j; k++) A[k][j] = A[j][k]; }
    inv = invert(A); let d = 0; const nb = new Float64Array(p); for (let j = 0; j < p; j++) { for (let k = 0; k < p; k++) nb[j] += inv[j][k] * g[k]; d = Math.max(d, Math.abs(nb[j] - b[j])); } b = nb; if (d < 1e-9) { conv = true; break; } }
  let chi = 0, m = 0; for (let i = 0; i < n; i++) if (w[i]) { let e = 0; for (let j = 0; j < p; j++) e += X[i][j] * b[j]; const mu = Math.exp(e); chi += fam === 'poisson' ? w[i] * (y[i] - mu) ** 2 / mu : w[i] * ((y[i] - mu) / mu) ** 2; m++; }
  return { b, inv, phi: chi / Math.max(1, m - p), n: m, conv };
}
function fitOne(X, y, w, fam, tau) {
  let phi = irls(X, y, w, fam, 1).phi; const floor = fam === 'poisson' ? 1 : .05; phi = Math.max(floor, phi);
  const P = tau === Infinity ? 0 : phi / (tau * tau), m = irls(X, y, w, fam, P); phi = Math.max(floor, m.phi);
  return { ...m, phi, cov: m.inv.map(r => Array.from(r, v => v * phi)), se: Array.from(m.b, (_, j) => Math.sqrt(m.inv[j][j] * phi)) };
}
/* rows must already carry adjusted losses (see adjust) */
function fit(rows, factors, tau, D = design(rows, factors)) {
  const M = { D, tau, cov: {} }, X0 = rows.map(r => D.enc(r, false)), X1 = rows.map(r => D.enc(r, true)), units = rows.map(r => r.units);
  for (const { k } of COVERAGES) { const c = rows.map(r => r[k + '_claims']);
    M.cov[k] = { f: fitOne(X0, rows.map((r, i) => c[i] / units[i]), units, 'poisson', tau), s: fitOne(k === 'prop' ? X1 : X0, rows.map((r, i) => c[i] ? Math.max(1, r[k + '_loss'] / c[i]) : 1), c, 'gamma', tau), claims: c.reduce((a, b) => a + b, 0) }; }
  return M;
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const quad = (x, C) => { let s = 0; for (let i = 0; i < x.length; i++) if (x[i]) for (let j = 0; j < x.length; j++) if (x[j]) s += x[i] * C[i][j] * x[j]; return s; };
/* per-unit, per-year prediction for one property */
function predict(M, x, withSE) {
  const o = { total: 0 }; let v = 0;
  for (const { k } of COVERAGES) { const m = M.cov[k], a = M.D.enc(x, false), b = k === 'prop' ? M.D.enc(x, true) : a, f = Math.exp(dot(a, m.f.b)), s = Math.exp(dot(b, m.s.b)); o[k] = { f, s, lc: f * s }; o.total += f * s; if (withSE) v += (f * s) ** 2 * (quad(a, m.f.cov) + quad(b, m.s.cov)); }
  if (withSE) o.seLog = Math.sqrt(v) / o.total; return o;
}
const adjust = (rows, { trend, toYear, ldf }) => { const mx = Math.max(...rows.map(r => r.year)); return rows.map(r => { const a = Math.pow(1 + trend, toYear - r.year) * (r.year === mx ? ldf : 1); return { ...r, prop_loss: r.prop_loss * a, gl_loss: r.gl_loss * a }; }); };
const actual = r => r.prop_loss + r.gl_loss;

// ---------- cross-validation: whole members are held out ----------
const TAUS = [.05, .1, .2, .4, .8];
function crossValidate(rows, factors, taus = TAUS, K = 5) {
  const D = design(rows, factors), size = {}; rows.forEach(r => { size[r.member] = (size[r.member] || 0) + r.units; });
  const fold = {}, load = Array(K).fill(0); Object.keys(size).sort((a, b) => size[b] - size[a]).forEach(m => { const j = load.indexOf(Math.min(...load)); fold[m] = j; load[j] += size[m]; });
  const res = taus.map(tau => { const pred = new Float64Array(rows.length); let dev = 0;
    for (let j = 0; j < K; j++) { const tr = rows.filter(r => fold[r.member] !== j); if (!tr.length || COVERAGES.some(({ k }) => !tr.some(r => r[k + '_claims'] && r[k + '_loss'] > 0))) continue; const M = fit(tr, factors, tau, D); rows.forEach((r, i) => { if (fold[r.member] === j) pred[i] = predict(M, r).total; }); }
    rows.forEach((r, i) => { const y = actual(r) / r.units, m = Math.max(1e-6, pred[i]); dev += r.units * 2 * (Math.pow(y, .5) / (-.25) - y * Math.pow(m, -.5) / (-.5) + Math.pow(m, .5) / .5); }); // Tweedie, p = 1.5
    return { tau, dev: dev / rows.length, pred }; });
  const best = res.reduce((a, b) => b.dev < a.dev ? b : a); return { best: best.tau, scores: res.map(({ tau, dev }) => ({ tau, dev })), pred: best.pred, byTau: res };
}
function lift(rows, pred, bins = 5) {
  const ix = rows.map((_, i) => i).sort((a, b) => pred[a] - pred[b]), U = rows.reduce((s, r) => s + r.units, 0), A = rows.reduce((s, r) => s + actual(r), 0), Pt = rows.reduce((s, r, i) => s + pred[i] * r.units, 0);
  const out = Array.from({ length: bins }, () => ({ units: 0, act: 0, pred: 0, claims: 0 })); let cu = 0, ca = 0, area = 0;
  for (const i of ix) { const r = rows[i], b = out[Math.min(bins - 1, Math.floor((cu + r.units / 2) / U * bins))]; b.units += r.units; b.act += actual(r); b.pred += pred[i] * r.units; b.claims += r.prop_claims + r.gl_claims; const a = actual(r); area += r.units / U * (ca + a / 2) / A; cu += r.units; ca += a; }
  return { bins: out.map(b => ({ act: b.act / b.units / (A / U) * 100, pred: b.pred / b.units / (Pt / U) * 100, claims: b.claims, units: b.units })), gini: 1 - 2 * area };
}

// ---------- captive ----------
const latest = rows => { const m = new Map(); rows.forEach(r => { const id = r.member + '|' + r.property, q = m.get(id); if (!q || r.year > q.year) m.set(id, r); }); const mx = Math.max(...rows.map(r => r.year)); return [...m.values()].filter(r => r.year === mx); };
const pct = (s, q) => { const h = (s.length - 1) * q, i = Math.floor(h); return s[i] + (h - i) * ((s[i + 1] ?? s[i]) - s[i]); };
/* Simulates one policy year many times. swing = coefficient of variation of a shock shared by all claims in a year. */
function simulate(M, props, { retention, swing, sims = 4000, seed = 11 }) {
  const r = rng(seed), risks = []; let tot = 0;
  for (const p of props) { const q = predict(M, p); for (const { k } of COVERAGES) { const l = q[k].f * p.units; tot += l; risks.push({ c: tot, mu: q[k].s, shape: 1 / M.cov[k].s.phi, m: p.member }); } }
  const net = new Float64Array(sims); let gross = 0, sum = 0; const sh = swing > 0 ? 1 / swing ** 2 : 0, byM = {};
  for (let i = 0; i < sims; i++) { const n = poisson(r, tot * (sh ? gamma(r, sh) / sh : 1)); let t = 0;
    for (let j = 0; j < n; j++) { const u = r() * tot; let a = 0, b = risks.length - 1; while (a < b) { const m = (a + b) >> 1; if (risks[m].c < u) a = m + 1; else b = m; } const q = risks[a], x = q.mu * gamma(r, q.shape) / q.shape, y = Math.min(x, retention); gross += x; t += y; byM[q.m] = (byM[q.m] || 0) + y; }
    net[i] = t; sum += t; }
  net.sort(); for (const m in byM) byM[m] /= sims;
  return { net, mean: sum / sims, gross: gross / sims, claims: tot, byMember: byM, at: q => pct(net, q) };
}
const api = { RESERVED, COVERAGES, TRUE, TAUS, rng, gamma, poisson, sampleData, parseCSV, readRows, toCSV, design, irls, fit, fitOne, predict, adjust, actual, crossValidate, lift, latest, simulate, pct };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Engine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
