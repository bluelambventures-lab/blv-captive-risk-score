{
const E = Engine, $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const pretty = s => { const t = String(s).replace(/_/g, ' '); return t[0].toUpperCase() + t.slice(1); };
const usd = n => (n < 0 ? '-' : '') + '$' + (Math.abs(n) >= 1e6 ? (Math.abs(n) / 1e6).toFixed(Math.abs(n) >= 1e8 ? 0 : 1) + 'M' : Math.round(Math.abs(n)).toLocaleString('en-US'));
const num = n => Math.round(n).toLocaleString('en-US'), KEY = 'blv-captive-score-1';
const PROG = { retention: ['Captive keeps, per claim', '100,000', '$'], conf: ['Funding confidence', '75', 'sel'], load: ['Reinsurer charge per $1 of losses above that', '1.60', '$'], cat: ['Catastrophe cover, per unit', '240', '$'], opex: ['Running costs per year', '900,000', '$'], market: ['Premium members pay now, per unit', '1,150', '$'], capital: ['Starting capital', '3,000,000', '$'], swing: ['Good-year, bad-year swing (%)', '15', '%'], yield: ['Investment return (%)', '3', '%'] };
const ADJ = { trend: ['Claim cost growth per year (%)', '5'], toYear: ['Policy year to price', ''], ldf: ['Growth still expected on latest-year claims (1 = none)', '1'] };
const WHO = {
  'Nonprofit rental': 'The owner insures the whole building and its liability. Residents carry renters cover.',
  'CLT ground lease': 'The homeowner often insures the house while the land trust holds the land. Include the house only if the captive would insure it.',
  'Co-op': 'The co-op corporation usually insures the building and common areas under one master policy. Members insure their interiors, belongings and personal liability themselves.',
  TIC: 'Tenants in common usually share one building policy, and the TIC agreement says who buys it and how the cost is split. Each co-owner insures their own interior, belongings and liability.' };
const FIX = { roof_age: 'Newer roof', plumbing: 'Update plumbing', sprinklers: 'Add sprinklers', maintenance: 'Written maintenance program' };
let S = { prog: Object.fromEntries(Object.entries(PROG).map(([k, v]) => [k, v[1]])), adj: { trend: '5', toYear: '', ldf: '1' }, tau: 'auto', off: [], prop: null, csv: '' };
let rows, allF, isSample, M, CV, P, avg, scores, sim, alone, adjd, memRows, sortBy = ['cost', -1], stale = true;

const val = (k, d) => { const n = parseFloat(String(S.prog[k]).replace(/[$,%\s]/g, '')); return isFinite(n) && n >= 0 ? n : d; };
const save = () => { try { const { csv, prop, ...r } = S; if (isSample) localStorage.setItem(KEY, JSON.stringify(r)); } catch {} };
const snap = () => window.claude?.hot?.snapshot(() => S);

// ---------- charts ----------
const tip = $('tip');
function svg(el, draw) { const go = () => { const w = el.clientWidth; if (w) { el.innerHTML = draw(w, el.clientHeight); } }; el._go = go; go(); }
const charts = ['hist', 'agg', 'sur', 'lift', 'rel'].map($), ro = new ResizeObserver(es => es.forEach(e => e.target._go?.())); charts.forEach(c => ro.observe(c));
const showTip = (t, x, y) => { tip.textContent = t; tip.hidden = false; tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, x + 12)) + 'px'; tip.style.top = Math.max(8, y - tip.offsetHeight - 10) + 'px'; };
addEventListener('pointermove', e => { const t = e.target.closest?.('[data-t]'); if (t) showTip(t.dataset.t, e.clientX, e.clientY); else tip.hidden = true; });
const bar = (x, y, w, h, fill, t) => h < .5 ? '' : `<path d="M${x},${y + h}V${y + Math.min(4, h)}q0,-${Math.min(4, h)} ${Math.min(4, w / 2)},-${Math.min(4, h)}H${x + w - Math.min(4, w / 2)}q${Math.min(4, w / 2)},0 ${Math.min(4, w / 2)},${Math.min(4, h)}V${y + h}z" fill="${fill}" data-t="${esc(t)}"/>`;
const nice = (m, n) => { const r = m / n, p = 10 ** Math.floor(Math.log10(r)), s = [1, 2, 2.5, 5, 10].find(k => k * p >= r) * p; return s; };
function histogram(vals, wts, lo, hi, n) { const b = Array(n).fill(0); vals.forEach((v, i) => { b[Math.max(0, Math.min(n - 1, Math.floor((v - lo) / (hi - lo) * n)))] += wts ? wts[i] : 1; }); return b; }

// ---------- compute ----------
const factors = () => allF.filter(f => !S.off.includes(f));
function setData(r, f, sample) { rows = r; allF = f; isSample = sample; S.off = S.off.filter(x => f.includes(x)); if (!sample) S.adj.toYear = ''; S.adj.toYear ||= String(Math.max(...r.map(x => x.year)) + 2); }
function compute() {
  const n = (k, d) => { const v = parseFloat(S.adj[k]); return isFinite(v) && v >= 0 ? v : d; };
  adjd = E.adjust(rows, { trend: n('trend', 5) / 100, toYear: n('toYear', Math.max(...rows.map(r => r.year)) + 2), ldf: n('ldf', 1) || 1 });
  CV = E.crossValidate(adjd, factors()); const tau = S.tau === 'auto' ? CV.best : +S.tau;
  M = E.fit(adjd, factors(), tau); P = E.latest(rows); refresh();
}
function refresh() { const u = P.reduce((s, p) => s + p.units, 0); let t = 0; const lc = P.map(p => { const v = E.predict(M, p).total; t += v * p.units; return v; }); avg = t / u; scores = lc.map(v => v / avg * 100); stale = true; }
function runCaptive() {
  const o = { retention: Math.max(1, val('retention', 1e5)), swing: Math.min(100, val('swing', 15)) / 100 }, q = +S.prog.conf / 100; sim = E.simulate(M, P, o); alone = {}; let a = 0;
  const by = {}; P.forEach(p => (by[p.member] ||= []).push(p)); for (const m in by) { const z = E.simulate(M, by[m], { ...o, sims: 800, seed: 5 }); alone[m] = z.at(q); a += z.at(q); }
  alone.total = a; stale = false;
}
function busy(fn) { $('busy').hidden = false; setTimeout(() => { try { fn(); drawAll(); $('msg').textContent = $('msg').className === 'bad' ? '' : $('msg').textContent; } catch (e) { $('msg').className = 'bad'; $('msg').textContent = e.message; console.error(e); } $('busy').hidden = true; save(); }, 30); }

// ---------- score view ----------
function buildForm() {
  $('pick').innerHTML = P.map((p, i) => `<option value="${i}">${esc(p.property)} (${esc(p.member)}), score ${Math.round(scores[i])}</option>`).join('');
  $('form').innerHTML = `<div><label for="x_units">Units</label><input id="x_units" type="text" inputmode="numeric" data-x="units"></div><div><label for="x_tpu">Insured value per unit</label><input id="x_tpu" type="text" inputmode="numeric" data-x="tpu"></div>` + allF.map((f, i) => `<div><label for="x_f${i}">${esc(pretty(f))}</label><select id="x_f${i}" data-f="${esc(f)}">${[...new Set(rows.map(r => r[f]))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(l => `<option>${esc(l)}</option>`).join('')}</select></div>`).join('');
  const ok = S.prop && allF.every(f => rows.some(r => r[f] === S.prop[f])); if (!ok) { let i = P.findIndex((p, j) => scores[j] > 135 && scores[j] < 175 && p.units > 12 && p.units < 40); S.prop = { ...P[Math.max(0, i)] }; }
  putForm(); drawOwn();
}
function putForm() { $('x_units').value = num(S.prop.units); $('x_tpu').value = num(S.prop.tiv / S.prop.units); document.querySelectorAll('[data-f]').forEach(e => e.value = S.prop[e.dataset.f]); const i = P.findIndex(p => p.member === S.prop.member && p.property === S.prop.property); if (i >= 0) $('pick').value = i; }
function drawScore() {
  const x = S.prop, q = E.predict(M, x, true), s = q.total / avg * 100, lo = s * Math.exp(-1.28 * q.seLog), hi = s * Math.exp(1.28 * q.seLog), above = scores.filter(v => v < s).length / scores.length;
  $('sc').textContent = Math.round(s); $('scText').innerHTML = `<b>${Math.abs(s - 100) < 3 ? 'About average.' : `Expected losses per unit are ${Math.abs(Math.round(s - 100))}% ${s > 100 ? 'above' : 'below'} the portfolio average.`}</b> Riskier than ${Math.round(above * 100)}% of properties in the data. The likely range is ${Math.round(lo)} to ${Math.round(hi)}.`;
  const max = Math.max(250, Math.min(400, Math.ceil(Math.max(s * 1.08, E.pct([...scores].sort((a, b) => a - b), .99)) / 50) * 50)), n = max / 10, H = histogram(scores, null, 0, max, n), top = Math.max(...H);
  svg($('hist'), (w, h) => { const X = v => v / max * w, y0 = h - 24, y1 = 30, bw = w / n; let o = H.map((c, i) => bar(i * bw + 1, y0 - c / top * (y0 - y1), bw - 2, c / top * (y0 - y1), (i + .5) * 10 < s ? 'var(--teal)' : 'var(--line)', `Score ${i * 10}${i === n - 1 ? ' or more' : ' to ' + (i + 1) * 10}: ${c} properties`)).join('');
    o += `<line x1="0" x2="${w}" y1="${y0}" y2="${y0}" stroke="var(--line)"/>`; for (let v = 0; v <= max; v += w < 420 ? 100 : 50) o += `<text x="${X(v)}" y="${h - 5}" text-anchor="${v === 0 ? 'start' : v === max ? 'end' : 'middle'}">${v === 100 ? '100 average' : v}</text>`;
    const m = Math.min(w - 2, X(s)); return o + `<line x1="${m}" x2="${m}" y1="20" y2="${y0}" stroke="var(--ink)" stroke-width="2"/><text class="v" x="${m}" y="13" text-anchor="${m > w - 70 ? 'end' : m < 70 ? 'start' : 'middle'}">This property</text>`; });
  $('who').hidden = !WHO[x.ownership]; $('who').textContent = WHO[x.ownership] || '';
  $('scTiles').innerHTML = [[usd(q.total * x.units), 'expected losses next year'], [usd(q.prop.lc * x.units), 'of that from property claims'], [usd(q.gl.lc * x.units), 'from liability claims'], [((q.prop.f + q.gl.f) * x.units).toFixed(2), 'claims expected per year']].map(([a, b]) => `<div><b>${a}</b>${b}</div>`).join('');
  const w = {}; P.forEach(p => factors().forEach(f => { (w[f] ||= {})[p[f]] = (w[f][p[f]] || 0) + p.units; })); const U = P.reduce((a, p) => a + p.units, 0);
  const ef = factors().map(f => { let m = 0; for (const l in w[f]) m += w[f][l] / U * E.predict(M, { ...x, [f]: l }).total; return [pretty(f) + ': ' + x[f], q.total / m - 1]; });
  ef.push(['Insured value per unit', q.total / E.predict(M, { ...x, tiv: x.units * Math.exp(M.D.tivC) }).total - 1]); ef.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])); const mx = Math.max(.25, ...ef.map(e => Math.abs(e[1])));
  $('eff').innerHTML = ef.map(([a, v]) => `<span>${esc(a)}</span><i class="${v < 0 ? 'dn' : ''}" style="--w:${(Math.abs(v) / mx * 48).toFixed(1)}%"></i><b>${v > 0 ? '+' : ''}${Math.round(v * 100)}%</b>`).join('');
  const fx = []; for (const f of factors()) if (f in FIX) { const b = M.D.levels[f].map(l => [l, E.predict(M, { ...x, [f]: l }).total]).sort((a, c) => a[1] - c[1])[0]; if (b[0] !== x[f]) fx.push([`${FIX[f]} (${b[0]})`, b[1] / avg * 100, (q.total - b[1]) * x.units]); }
  fx.sort((a, b) => b[2] - a[2]); $('fix').innerHTML = `<thead><tr><th>Change</th><th>New score</th><th>Losses avoided per year</th></tr></thead><tbody>${fx.map(r => `<tr><td>${esc(r[0])}</td><td>${Math.round(r[1])}</td><td>${usd(r[2])}</td></tr>`).join('') || '<tr><td colspan="3">This property already has the best level of every factor its owner can change.</td></tr>'}</tbody>`;
}

function drawOwn() {
  const has = allF.includes('ownership'); $('ownP').hidden = !has; if (!has) return; $('ownS').hidden = !isSample; const g = {};
  P.forEach((p, i) => { const o = g[p.ownership] ||= { n: 0, u: 0, s: 0, c: 0 }; o.n++; o.u += p.units; o.s += scores[i] * p.units; }); rows.forEach(r => { if (g[r.ownership]) g[r.ownership].c += r.prop_claims + r.gl_claims; });
  const on = factors().includes('ownership');
  $('own').innerHTML = `<thead><tr><th>Ownership</th><th>Properties</th><th>Units</th><th>Past claims</th><th>Average score</th><th>Effect of ownership alone</th></tr></thead><tbody>${Object.entries(g).sort((a, b) => a[1].s / a[1].u - b[1].s / b[1].u).map(([k, o]) => { let m = 0, a = 0; P.forEach(p => { m += E.predict(M, { ...p, ownership: k }).total * p.units; a += E.predict(M, p).total * p.units; }); const v = Math.round((m / a - 1) * 100); return `<tr><td>${esc(k)}</td><td>${num(o.n)}</td><td>${num(o.u)}</td><td>${num(o.c)}</td><td>${num(o.s / o.u)}</td><td>${on ? (v > 0 ? '+' : '') + v + '%' : 'Not in model'}</td></tr>`; }).join('')}</tbody>`;
}

// ---------- captive view ----------
function drawCaptive() {
  if (stale) runCaptive(); const q = +S.prog.conf / 100, U = P.reduce((s, p) => s + p.units, 0), fund = sim.at(q), re = Math.max(0, sim.gross - sim.mean) * val('load', 0) + val('cat', 0) * U, op = val('opex', 0), cost = fund + re + op, mk = val('market', 0) * U, d = mk - cost, y = val('yield', 0) / 100, g = (parseFloat(S.adj.trend) || 0) / 100, cap = val('capital', 0);
  $('capHead').textContent = mk > 0 ? `On these assumptions the program costs ${usd(Math.abs(d))} a year ${d >= 0 ? 'less' : 'more'} than members pay now` : `On these assumptions the program costs ${usd(cost)} a year`;
  $('capTiles').innerHTML = [[usd(cost), `total program cost, or ${usd(cost / U)} per unit`], [usd(fund), `to fund retained losses at ${S.prog.conf}% confidence`], [usd(sim.mean), 'expected retained losses'], [usd(re), 'reinsurance and catastrophe cover'], [Math.round(sim.mean / cost * 100) + '%', 'expected loss ratio'], [usd(Math.max(0, alone.total - fund)), `less loss funding than if ${Object.keys(alone).length - 1} members each funded alone`]].map(([a, b]) => `<div><b>${a}</b>${b}</div>`).join('');
  const lo = sim.net[0], hi = sim.at(.998), n = 36, H = histogram(sim.net, null, lo, hi, n), top = Math.max(...H); $('aggNote').textContent = `In ${100 - S.prog.conf} years out of 100, losses would pass the ${usd(fund)} funded. A one-in-20 year costs ${usd(sim.at(.95))}.`;
  svg($('agg'), (w, h) => { const X = v => (v - lo) / (hi - lo) * w, y0 = h - 24, bw = w / n, st = nice(hi - lo, w < 420 ? 3 : 5); let o = H.map((c, i) => { const a = lo + i * (hi - lo) / n, b = a + (hi - lo) / n; return bar(i * bw + 1, y0 - c / top * (y0 - 34), bw - 2, c / top * (y0 - 34), (a + b) / 2 <= fund ? 'var(--teal)' : 'var(--up)', `${usd(a)} to ${usd(b)}: ${(c / sim.net.length * 100).toFixed(1)}% of years`); }).join('') + `<line x1="0" x2="${w}" y1="${y0}" y2="${y0}" stroke="var(--line)"/>`;
    for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) if (X(v) > 14 && X(v) < w - 14) o += `<text x="${X(v)}" y="${h - 5}" text-anchor="middle">${usd(v)}</text>`; const m = X(fund); return o + `<line x1="${m}" x2="${m}" y1="20" y2="${y0}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="6 4"/><text class="v" x="${m}" y="13" text-anchor="${m > w - 80 ? 'end' : m < 80 ? 'start' : 'middle'}">Funded ${usd(fund)}</text>`; });
  const r = E.rng(3), N = 4000, paths = Array.from({ length: 6 }, () => new Float64Array(N)); let broke = 0;
  for (let i = 0; i < N; i++) { let s = cap, b = false; paths[0][i] = s; for (let t = 1; t <= 5; t++) { const k = (1 + g) ** (t - 1), L = sim.net[Math.floor(r() * N)] * k, C = fund * k; s = s + C - L + Math.max(0, s + C / 2 - L / 2) * y; if (s < 0) b = true; paths[t][i] = s; } if (b) broke++; }
  paths.forEach(p => p.sort()); const ln = [.95, .5, .05].map(z => paths.map(p => E.pct(p, z))), mn = Math.min(0, ...ln[2]), mxx = Math.max(1, ...ln[0]); $('surNote').textContent = `Starting capital of ${usd(cap)} runs out at some point in ${broke / N < .01 && broke ? 'under 1' : Math.round(broke / N * 100)}% of simulated futures. Contributions rise with claim costs.`;
  svg($('sur'), (w, h) => { const Lm = 52, Rm = 82, X = t => Lm + t / 5 * (w - Lm - Rm), Y = v => h - 26 - (v - mn) / (mxx - mn) * (h - 42), st = nice(mxx - mn, 4); let o = ''; for (let v = Math.ceil(mn / st) * st; v <= mxx; v += st) o += `<line x1="${Lm}" x2="${w - Rm}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v === 0 ? 'var(--soft)' : 'var(--grid)'}"/><text x="${Lm - 6}" y="${Y(v) + 4}" text-anchor="end">${usd(v)}</text>`;
    for (let t = 0; t <= 5; t++) o += `<text x="${X(t)}" y="${h - 5}" text-anchor="middle">${t ? 'Yr ' + t : 'Start'}</text>`; o += `<path d="M${ln[0].map((v, t) => X(t) + ',' + Y(v)).join('L')}L${ln[2].map((v, t) => X(t) + ',' + Y(v)).reverse().join('L')}z" fill="var(--blue)" opacity=".12"/>`;
    [['Good', 'var(--teal)'], ['Middle', 'var(--blue)'], ['Adverse', 'var(--up)']].forEach(([nm, c], i) => { o += `<path d="M${ln[i].map((v, t) => X(t) + ',' + Y(v)).join('L')}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>` + ln[i].map((v, t) => `<circle cx="${X(t)}" cy="${Y(v)}" r="4" fill="${c}" stroke="var(--surface)" stroke-width="2" data-t="${nm} outcome, ${t ? 'year ' + t : 'start'}: ${usd(v)}"/><circle cx="${X(t)}" cy="${Y(v)}" r="13" fill="transparent" data-t="${nm} outcome, ${t ? 'year ' + t : 'start'}: ${usd(v)}"/>`).join('') + `<text class="v" x="${X(5) + 9}" y="${Y(ln[i][5]) + 4}">${nm}</text>`; }); return o; });
  const by = {}; P.forEach((p, i) => { const m = by[p.member] ||= { member: p.member, units: 0, s: 0, claims: 0 }; m.units += p.units; m.s += scores[i] * p.units; }); rows.forEach(r => { if (by[r.member]) by[r.member].claims += r.prop_claims + r.gl_claims; });
  memRows = Object.values(by).map(m => { const sh = (sim.byMember[m.member] || 0) / sim.mean; return { member: m.member, units: m.units, score: m.s / m.units, claims: m.claims, weight: Math.min(1, Math.sqrt(m.claims / 1082)), cost: sh * cost, perUnit: sh * cost / m.units }; }); drawMembers();
}
function drawMembers() { const C = [['member', 'Member', esc], ['units', 'Units', num], ['score', 'Score', num], ['claims', 'Past claims', num], ['weight', 'Own-data weight', v => Math.round(v * 100) + '%'], ['cost', 'Contribution per year', usd], ['perUnit', 'Per unit', usd]], [k, d] = sortBy; memRows.sort((a, b) => (typeof a[k] === 'string' ? a[k].localeCompare(b[k], 'en', { numeric: true }) : a[k] - b[k]) * d);
  $('mem').innerHTML = `<thead><tr>${C.map(([c, n]) => `<th aria-sort="${c === k ? (d > 0 ? 'ascending' : 'descending') : 'none'}"><button data-s="${c}">${n}${c === k ? (d > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}</tr></thead><tbody>${memRows.map(m => `<tr>${C.map(([c, , f]) => `<td>${f(m[c])}</td>`).join('')}</tr>`).join('')}</tbody>`; }

// ---------- model view ----------
function drawModel() {
  const tau = M.tau, pr = (CV.byTau.find(t => t.tau === tau) || CV).pred, L = E.lift(adjd, pr), a = L.bins[0].act, b = L.bins[4].act, ratio = b / a, tc = M.cov.prop.claims + M.cov.gl.claims;
  $('liftHead').textContent = ratio > 1.15 ? `The riskiest fifth cost ${isFinite(ratio) ? ratio.toFixed(1) + ' times' : 'far more than'} the safest fifth` : 'The model does not separate high from low risk on this data';
  svg($('lift'), (w, h) => { const mx = Math.max(...L.bins.flatMap(x => [x.act, x.pred])) * 1.12, y0 = h - 24, Y = v => y0 - v / mx * (y0 - 12), g = (w - 34) / 5, bw = Math.min(24, g / 2 - 6); let o = ''; for (let v = 0; v <= mx; v += nice(mx, 4)) o += `<line x1="34" x2="${w}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="28" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
    L.bins.forEach((x, i) => { const c = 34 + g * (i + .5); o += bar(c - bw - 1, Y(x.pred), bw, y0 - Y(x.pred), 'var(--blue)', `Predicted: ${Math.round(x.pred)}`) + bar(c + 1, Y(x.act), bw, y0 - Y(x.act), 'var(--olive)', `Actual: ${Math.round(x.act)}, from ${x.claims} claims`) + `<text x="${c}" y="${h - 5}" text-anchor="middle">${['Safest', '2nd', '3rd', '4th', 'Riskiest'][i]}</text>`; }); return o; });
  const N = { .05: 'Very little', .1: 'A little', .2: 'Moderately', .4: 'A lot', .8: 'Almost freely' }; $('tau').innerHTML = `<option value="auto">Automatic (${N[CV.best].toLowerCase()})</option>` + E.TAUS.map(t => `<option value="${t}">${N[t]}</option>`).join(''); $('tau').value = S.tau;
  $('tauNote').textContent = 'Automatic picks the setting that best predicts members the model has not seen. Stricter settings suit small datasets.';
  $('facs').innerHTML = allF.map((f, i) => `<label for="fc${i}"><input type="checkbox" id="fc${i}" data-c="${esc(f)}" ${S.off.includes(f) ? '' : 'checked'}>${esc(pretty(f))}</label>`).join('');
  $('modTiles').innerHTML = [[num(M.cov.prop.claims), 'property claims'], [num(M.cov.gl.claims), 'liability claims'], [L.gini.toFixed(2), 'Gini on unseen members (0 is no better than one flat rate)']].map(([x, y]) => `<div><b>${x}</b>${y}</div>`).join(''); drawRel();
}
function drawRel() {
  const [k, z] = $('which').value.split('.'), m = M.cov[k][z], it = []; let last = null;
  M.D.terms.forEach((t, i) => { if (!i) return; if (t.f !== last) { it.push({ h: pretty(t.f), base: M.D.base[t.f] }); last = t.f; } it.push({ l: t.l, r: Math.exp(m.b[i]), lo: Math.exp(m.b[i] - 1.96 * m.se[i]), hi: Math.exp(m.b[i] + 1.96 * m.se[i]) }); });
  const RH = 28, H = it.length * RH + 30, el = $('rel'); el.style.height = H + 'px'; const v = it.filter(x => x.r), lo = Math.min(.6, ...v.map(x => x.lo)), hi = Math.max(1.6, ...v.map(x => x.hi));
  svg(el, w => { const Lm = Math.min(190, w * .4), X = r => Lm + 8 + (Math.log(r) - Math.log(lo)) / (Math.log(hi) - Math.log(lo)) * (w - Lm - 60); let o = ''; for (const t of [.25, .5, 1, 1.5, 2, 3, 4]) if (t >= lo && t <= hi) o += `<line x1="${X(t)}" x2="${X(t)}" y1="0" y2="${H - 26}" stroke="${t === 1 ? 'var(--soft)' : 'var(--grid)'}"/><text x="${X(t)}" y="${H - 8}" text-anchor="middle">${t.toFixed(2)}</text>`;
    it.forEach((x, i) => { const y = i * RH + 18; if (x.h) { o += `<text class="v" x="0" y="${y + 4}">${esc(x.h)}<tspan font-weight="400" fill="var(--soft)"> vs ${esc(x.base)}</tspan></text>`; return; } const weak = x.lo < 1 && x.hi > 1, t = esc(`${x.l}: ${x.r.toFixed(2)}, range ${x.lo.toFixed(2)} to ${x.hi.toFixed(2)}`);
      o += `<text x="12" y="${y + 4}">${esc(x.l)}</text><line x1="${X(x.lo)}" x2="${X(x.hi)}" y1="${y}" y2="${y}" stroke="var(--blue)" stroke-width="2"/><circle cx="${X(x.r)}" cy="${y}" r="5" fill="${weak ? 'var(--surface)' : 'var(--blue)'}" stroke="var(--blue)" stroke-width="2"/><rect x="${Lm}" y="${y - RH / 2}" width="${w - Lm}" height="${RH}" fill="transparent" data-t="${t}"/><text class="v" x="${w}" y="${y + 4}" text-anchor="end">${x.r.toFixed(2)}</text>`; }); return o; });
}

// ---------- shell ----------
const VIEWS = ['score', 'captive', 'model', 'data', 'build']; let view = 'score';
function drawView() { if (view === 'score') drawScore(); else if (view === 'captive') drawCaptive(); else if (view === 'model') drawModel(); }
function route() { const h = location.hash.slice(1); view = VIEWS.includes(h) ? h : 'score'; VIEWS.forEach(v => { $('v-' + v).hidden = v !== view; }); document.querySelectorAll('nav a').forEach(a => a.hash === '#' + view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')); if (M) drawView(); }
function drawAll() {
  const mem = new Set(P.map(p => p.member)).size, ys = rows.map(r => r.year);
  $('intro').textContent = `One number for how much a building is likely to cost a shared insurance captive, where 100 is average. It comes from generalized linear models (GLMs) fitted to ${num(rows.reduce((s, r) => s + r.prop_claims + r.gl_claims, 0))} claims at ${num(P.length)} properties.`;
  $('src').textContent = isSample ? `Sample data: ${mem} invented members, not real organizations or rates` : `Your data: ${mem} members, ${Math.min(...ys)} to ${Math.max(...ys)}`;
  buildForm(); $('adj').innerHTML = Object.entries(ADJ).map(([k, [n]]) => `<div><label for="a_${k}">${n}</label><input id="a_${k}" type="text" inputmode="decimal" data-a="${k}" value="${esc(S.adj[k])}"></div>`).join(''); drawView();
}
$('prog').innerHTML = Object.entries(PROG).map(([k, [n, , t]]) => `<div><label for="p_${k}">${n}</label>${t === 'sel' ? `<select id="p_${k}" data-p="${k}">${[50, 60, 75, 80, 90, 95].map(v => `<option value="${v}">${v}%</option>`).join('')}</select>` : `<input id="p_${k}" type="text" inputmode="decimal" data-p="${k}">`}</div>`).join('');

const readN = v => { const n = parseFloat(v.replace(/[$,\s]/g, '')); return n > 0 ? n : null; };
document.addEventListener('input', e => { const d = e.target.dataset;
  if (d.x || d.f) { const u = readN($('x_units').value), t = readN($('x_tpu').value); if (d.f) S.prop[d.f] = e.target.value; if (u && t) { S.prop.units = u; S.prop.tiv = u * t; } drawScore(); snap(); } });
let timer; document.addEventListener('change', e => { const d = e.target.dataset;
  if (d.p) { S.prog[d.p] = e.target.value; if (['retention', 'swing', 'conf'].includes(d.p)) { stale = true; busy(() => {}); } else drawCaptive(); }
  else if (d.a) { S.adj[d.a] = e.target.value; busy(compute); }
  else if (d.c) { const off = e.target.checked ? S.off.filter(f => f !== d.c) : [...S.off, d.c]; if (off.length >= allF.length) { e.target.checked = true; return; } S.off = off; clearTimeout(timer); timer = setTimeout(() => busy(compute), 350); }
  save(); snap(); });
$('pick').onchange = e => { S.prop = { ...P[+e.target.value] }; putForm(); drawScore(); snap(); };
$('tau').onchange = e => { S.tau = e.target.value; M = E.fit(adjd, factors(), S.tau === 'auto' ? CV.best : +S.tau); refresh(); drawAll(); save(); snap(); };
$('which').onchange = drawRel;
$('mem').onclick = e => { const k = e.target.dataset?.s; if (k) { sortBy = [k, sortBy[0] === k ? -sortBy[1] : k === 'member' ? 1 : -1]; drawMembers(); $('mem').querySelector(`[data-s="${k}"]`).focus(); } };
const copy = async (b, t) => { const o = b.textContent; try { await navigator.clipboard.writeText(t); b.textContent = 'Copied'; } catch { b.textContent = 'Copying was blocked'; } setTimeout(() => b.textContent = o, 1800); };
$('copyMem').onclick = e => copy(e.target, E.toCSV(memRows.map(m => ({ member: m.member, units: m.units, score: Math.round(m.score), past_claims: m.claims, own_data_weight: m.weight.toFixed(2), contribution: Math.round(m.cost), per_unit: Math.round(m.perUnit) }))));
$('copyT').onclick = e => copy(e.target, E.toCSV(E.sampleData()));
function loadCSV(text) { const r = E.readRows(text), m = $('msg'); if (r.errors.length) { m.className = 'bad'; m.textContent = r.errors.join('\n'); return; } if (!r.factors.length) { m.className = 'bad'; m.textContent = 'Add at least one factor column, such as construction or roof_age.'; return; }
  const old = { rows, allF, isSample, prop: S.prop, csv: S.csv, adj: { ...S.adj }, off: S.off, tau: S.tau }; m.className = ''; m.textContent = [`Loaded ${num(r.rows.length)} rows. Open Score a property or Check the model to see the result.`, ...r.notes].join('\n');
  busy(() => { try { S.prop = null; S.tau = 'auto'; S.off = []; setData(r.rows, r.factors, false); compute(); S.csv = text; snap(); } catch (e) { ({ rows, allF, isSample } = old); Object.assign(S, { prop: old.prop, csv: old.csv, adj: old.adj, off: old.off, tau: old.tau }); compute(); drawAll(); throw e; } }); }
$('load').onclick = () => loadCSV($('csv').value);
$('file').onchange = async e => { const f = e.target.files[0]; if (!f) return; const t = await f.text(); $('csv').value = t; e.target.value = ''; loadCSV(t); };
$('reset').onclick = () => { S.csv = ''; S.prop = null; S.off = []; S.adj = { trend: '5', toYear: '', ldf: '1' }; $('csv').value = ''; $('msg').className = ''; $('msg').textContent = 'Sample data restored.'; const s = E.sampleData(); setData(s, Object.keys(s[0]).filter(c => !E.RESERVED.includes(c)), true); busy(compute); snap(); };
addEventListener('hashchange', () => { route(); scrollTo(0, 0); });

function start(d) {
  try { const o = JSON.parse(localStorage.getItem(KEY)); if (o?.prog) S = { ...S, ...o, prog: { ...S.prog, ...o.prog }, adj: { ...S.adj, ...o.adj } }; } catch {}
  if (d?.prog) S = { ...S, ...d }; Object.keys(PROG).forEach(k => $('p_' + k).value = S.prog[k]);
  const r = S.csv ? E.readRows(S.csv) : null, s = r && !r.errors.length ? null : E.sampleData(); if (s) { S.csv = ''; setData(s, Object.keys(s[0]).filter(c => !E.RESERVED.includes(c)), true); } else { const y = S.adj.toYear; setData(r.rows, r.factors, false); S.adj.toYear = y || S.adj.toYear; $('csv').value = S.csv; }
  route(); busy(compute);
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
