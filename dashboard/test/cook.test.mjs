// Run: node test/cook.test.mjs   (from dashboard/). Throws on the first failed assertion.
// Mocked fetch and KV: no network. Search body shape from miaucl/cookidoo-api helpers.py (cookidoo_search_result_from_json).
import assert from 'node:assert/strict';
import { norm, keys, hit, stock, anchors, score, rank, mapSearch, cleanPrefs, PREFS0, handleCook, handleCookPrefs } from '../cook.js';

// ---- matching
assert.equal(norm('Hähnchenschenkel, ohne Haut'), 'haehnchenschenkel ohne haut');
assert.ok(hit('Brokkoli, in Röschen', keys('Broccoli')), 'alias broccoli -> brokkoli');
assert.ok(hit('Blattspinat, frisch', keys('Babyspinat')), 'compound end');
assert.ok(hit('Hähnchenbrust', keys('Hähnchenschenkel')), 'compound start via alias');
assert.ok(hit('Karotten', keys('Karotten')) && hit('Möhren', keys('Karotten')));
assert.ok(hit('Eier', keys('Eier')) && hit('Ei', keys('Eier')));
assert.ok(!hit('Eigelb', keys('Eier')), 'short key matches whole words only');
assert.ok(hit('Gouda, gerieben', keys('Gouda gerieben')));
assert.ok(!hit('Parmesan, gerieben', keys('Gouda gerieben')), 'only the head noun counts');

// ---- stock + anchors: 2026-12-03, receipts from fridge.js sample names
const today = new Date(2026, 11, 3);
const d = n => { const x = new Date(today); x.setDate(x.getDate() - n); return x.toISOString().slice(0, 10); };
const items = [
  { id: 'a', name: 'BABY SPINAT', date: d(2), qty: 1 },   // 3 days -> 1 left, soon
  { id: 'b', name: 'RICOTTA', date: d(5), qty: 1 },       // 7 days -> 2 left, soon
  { id: 'c', name: 'KAROTTE BIO', date: d(1), qty: 1 },   // fresh
  { id: 'd', name: 'EIER M', date: d(1), qty: 1 },
  { id: 'e', name: 'ORZO', date: d(3), qty: 1 },          // pantry section, keeps
  { id: 'f', name: 'NUTELLA 450G', date: d(6), qty: 1 },
  { id: 'g', name: 'ZEWA WISCH', date: d(1), qty: 1 },    // household: not food
  { id: 'h', name: 'GURKE', date: d(1), qty: 1, used: true }
];
const st = stock(items, today, { ...PREFS0, ignore: ['Nutella'] });
const labels = st.map(s => s.label);
assert.ok(labels.includes('Babyspinat') && labels.includes('Orzo'));
assert.ok(!labels.includes('Nutella'), 'ignore list');
assert.ok(!labels.some(l => /zewa/i.test(l)), 'household left out');
assert.ok(!labels.includes('Gurke'), 'used up left out');
assert.deepEqual(anchors(st), ['Babyspinat', 'Ricotta', 'Karotten'], 'use-soon first, soonest first, then fresh');

// ---- score + rank
const R = (id, name, total, ing) => ({ id, name, total, img: 'P', thumb: 'T', level: 'Easy', ingredients: ing.map(n => ({ q: '', name: n, note: '' })) });
const frittata = score(R('f1', 'Frittata', 30, ['Eier', 'Blattspinat', 'Ricotta', 'Salz', 'Milch']), st, PREFS0);
assert.deepEqual(frittata.have, ['Eier', 'Blattspinat', 'Ricotta']);
assert.deepEqual(frittata.miss, ['Milch'], 'Salz is pantry');
assert.deepEqual(frittata.soon.sort(), ['Babyspinat', 'Ricotta']);
assert.deepEqual(frittata.soonIng, ['Blattspinat', 'Ricotta']);
assert.equal(frittata.img, 'T'); assert.equal(frittata.photo, 'P'); assert.equal(frittata.min, 30);
const soup = score(R('s1', 'Suppe', 30, ['Karotten', 'Ingwer', 'Kokosmilch']), st, PREFS0);
const cake = score(R('k1', 'Kuchen', 60, ['Mehl', 'Zucker', 'Schokolade']), st, PREFS0);
const slow = score(R('l1', 'Ofen-Orzo', 90, ['Orzo', 'Ricotta']), st, PREFS0);
assert.deepEqual(rank([soup, cake, frittata]).map(s => s.id), ['f1', 's1'], 'nothing from the fridge = out');
assert.deepEqual(rank([soup, slow, frittata], 45).map(s => s.id), ['f1', 's1'], 'maxMin filter');

// ---- search body + prefs
assert.deepEqual(mapSearch({ data: [{ id: 'r1' }, { id: 'bad id!' }, null, { id: 'r2' }] }), ['r1', 'r2']);
assert.deepEqual(mapSearch({ recipes: [{ id: 'r3' }] }), ['r3']);
assert.deepEqual(mapSearch({}), []);
assert.deepEqual(cleanPrefs({ pantry: [' Salz ', 'Salz', 3], ignore: [], maxMin: '30', tm: 'TM6' }), { pantry: ['Salz'], ignore: [], maxMin: 30, tm: 'TM6' });
assert.equal(cleanPrefs({ pantry: [], ignore: [], tm: 'TM9' }), null);
assert.equal(cleanPrefs({ pantry: 'Salz', ignore: [] }), null);
assert.equal(cleanPrefs({ pantry: [], ignore: [], maxMin: 999 }), null);

// ---- handleCook with mocked Cookidoo
const store = (init = {}) => { const m = new Map(Object.entries(init)); return { get: async (k) => m.has(k) ? m.get(k) : null, put: async (k, v) => { m.set(k, JSON.parse(v)); }, m }; };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
const RAW = (id, title, ings) => ({ id, title, times: [{ type: 'totalTime', quantity: { value: 1800 } }], descriptiveAssets: [],
  recipeIngredientGroups: [{ recipeIngredients: ings.map(n => ({ ingredientNotation: n, quantity: { value: 1 }, unitNotation: 'g' })) }], recipeStepGroups: [] });
const calls = [];
globalThis.fetch = async (url) => {
  url = String(url); calls.push(url);
  if (url.includes('/search/de?ingredients=Babyspinat')) return json({ data: [{ id: 'r1' }, { id: 'r2' }] });
  if (url.includes('/search/de?ingredients=')) return json({ data: [] });
  if (url.includes('/search/de?query=Ricotta')) return json({ data: [{ id: 'r2' }] });
  if (url.includes('/search/de?query=')) return json({ data: [] });
  if (url.endsWith('/recipes/recipe/de-DE/r1')) return json(RAW('r1', 'Frittata', ['Eier', 'Blattspinat', 'Milch']));
  if (url.endsWith('/recipes/recipe/de-DE/r2')) return json(RAW('r2', 'Kuchen', ['Mehl', 'Schokolade']));
  throw new Error('unexpected ' + url);
};
const env = {
  COOKIDOO_HOST: 'cookidoo.de', COOKIDOO_LANG: 'de-DE',
  COOKIDOO_KV: store({ tokens: { access: 'A', exp: 1e12, refresh: 'R' } }),
  FRIDGE_KV: store({ 'rewe:latest': { items: items.filter(i => !i.used) }, 'rewe:used': [], 'cook:prefs': { ignore: ['Nutella'] } })
};
let body = await (await handleCook(env, today)).json();
assert.deepEqual(body.anchors, ['Babyspinat', 'Ricotta', 'Karotten']);
assert.deepEqual(body.suggestions.map(s => s.id), ['r1'], 'cake has nothing from the fridge');
assert.deepEqual(body.suggestions[0].miss, ['Milch']);
assert.ok(calls.some(u => u.includes('pageSize=8')), 'page size sent');
assert.equal(calls.filter(u => u.includes('/recipes/recipe/')).length, 2, 'r2 loaded once');
const n = calls.length;
body = await (await handleCook(env, today)).json();
assert.equal(calls.length, n, 'second call answered from the KV cache');
assert.deepEqual(body.suggestions.map(s => s.id), ['r1']);

// Empty fridge: no Cookidoo call
const empty = { ...env, FRIDGE_KV: store({}) };
body = await (await handleCook(empty, today)).json();
assert.deepEqual(body.suggestions, []); assert.equal(calls.length, n);
assert.equal((await handleCook({}, today)).status, 503);

// ---- prefs route
const fkv = store();
let res = await handleCookPrefs(new Request('https://x/api/cook/prefs'), { FRIDGE_KV: fkv });
assert.deepEqual((await res.json()).pantry, PREFS0.pantry, 'defaults');
res = await handleCookPrefs(new Request('https://x/api/cook/prefs', { method: 'POST', body: JSON.stringify({ pantry: ['Salz'], ignore: ['Nutella'], maxMin: 30, tm: '' }) }), { FRIDGE_KV: fkv });
assert.equal(res.status, 200); assert.deepEqual(fkv.m.get('cook:prefs').ignore, ['Nutella']);
res = await handleCookPrefs(new Request('https://x/api/cook/prefs', { method: 'POST', body: '{"pantry":"x"}' }), { FRIDGE_KV: fkv });
assert.equal(res.status, 400);

console.log('cook tests passed');
