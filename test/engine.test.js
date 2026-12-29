// Run with: node --test
const test = require('node:test'), assert = require('node:assert'), E = require('../docs/engine.js');
const rows = E.sampleData(), factors = Object.keys(E.TRUE.prop.f), adj = E.adjust(rows, { trend: .05, toYear: 2027, ldf: 1 });

test('unpenalized fit reproduces total claims for each level (Poisson score equations)', () => {
  const M = E.fit(adj, factors, Infinity);
  for (const f of factors) for (const l of M.D.levels[f]) { const r = adj.filter(x => x[f] === l), a = r.reduce((s, x) => s + x.prop_claims, 0), p = r.reduce((s, x) => s + E.predict(M, x).prop.f * x.units, 0); assert.ok(Math.abs(a - p) < 1e-4 * a, `${f} ${l}: ${a} vs ${p}`); }
});
test('fits recover the relativities used to generate the sample', () => {
  const M = E.fit(adj, factors, Infinity); let hit = 0, n = 0;
  for (const k of ['prop', 'gl']) for (const z of ['f', 's']) M.D.terms.forEach((t, i) => { if (!i) return; const T = E.TRUE[k][z][t.f] || {}, truth = (T[t.l] || 0) - (T[M.D.base[t.f]] || 0), m = M.cov[k][z]; n++; if (Math.abs(m.b[i] - truth) < 1.96 * m.se[i]) hit++; });
  assert.ok(hit / n > .85, `${hit} of ${n}`);
});
test('a stronger penalty pulls relativities toward 1.00', () => {
  const size = t => E.fit(adj, factors, t).cov.prop.f.b.slice(1).reduce((s, b) => s + b * b, 0); assert.ok(size(.05) < size(.2) && size(.2) < size(.8));
});
test('model separates risk on held-out members', () => {
  const cv = E.crossValidate(adj, factors), L = E.lift(adj, cv.pred); assert.ok(L.gini > .1); assert.ok(L.bins[4].act > 1.5 * L.bins[0].act);
});
test('simulation: mean matches the model, retention caps losses, percentiles rise', () => {
  const M = E.fit(adj, factors, .2), P = E.latest(rows), exp = P.reduce((s, p) => s + E.predict(M, p).total * p.units, 0);
  const a = E.simulate(M, P, { retention: 1e12, swing: .15 }), b = E.simulate(M, P, { retention: 1e5, swing: .15 });
  assert.ok(Math.abs(a.mean / exp - 1) < .03); assert.ok(b.mean < b.gross); assert.ok(b.at(.5) < b.at(.75) && b.at(.75) < b.at(.95));
});
test('CSV round trip, and bad rows are rejected', () => {
  const r = E.readRows(E.toCSV(rows)); assert.deepStrictEqual(r.errors, []); assert.strictEqual(r.rows.length, rows.length); assert.deepStrictEqual(r.factors.sort(), [...factors].sort());
  assert.match(E.readRows('a,b\n1,2').errors[0], /Missing columns/);
});
