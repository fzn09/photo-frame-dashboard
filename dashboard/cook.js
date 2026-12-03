// Cook from the fridge: Cookidoo recipes ranked by what the REWE fridge list holds (Meals tab + cook.html).
// Read-only towards Cookidoo. The search call is a port of search_recipes in miaucl/cookidoo-api (unofficial,
// added May 2026): GET <host>/search/<locale>?ingredients=...  Its hits carry no ingredients, so the top hits
// are loaded with the recipe call the Meals sheet already uses, then matched against the fridge here.
// Pure parts (norm, keys, stock, anchors, score, rank, mapSearch, cleanPrefs) are tested in test/cook.test.mjs.
import { fridgeRows } from './calc.js';
import { applyUsed } from './rewe-map.js';
import { cookidooToken, mapRecipe, api, cfg } from './cookidoo.js';

const JSON_H = { 'Content-Type': 'application/json' };
const CACHE_KEY = 'cook:cache', PREFS_KEY = 'cook:prefs';
const CACHE_MS = 6 * 36e5;
const MAX_ANCHORS = 3, PAGE = 8, MAX_LOAD = 10, MAX_OUT = 12;

// Never counted as missing. The phone page edits this list (KV cook:prefs).
export const PREFS0 = {
  pantry: ['Salz', 'Pfeffer', 'Wasser', 'Zucker', 'Öl', 'Olivenöl', 'Mehl', 'Zwiebel', 'Knoblauch', 'Gemüsebrühe', 'Muskat', 'Paprikapulver'],
  ignore: [], maxMin: 0, tm: ''
};
// Sections that count as cooking ingredients, and the perishable ones a search may start from
const FOOD = new Set(['Fruit & veg', 'Meat & fish', 'Dairy & eggs', 'Bread', 'Frozen', 'Pantry']);
const ANCHOR = new Set(['Fruit & veg', 'Meat & fish', 'Dairy & eggs']);
// Fridge label (normalised) -> the words Cookidoo uses for it
const ALIAS = {
  broccoli: ['brokkoli'], karotten: ['karotte', 'moehre'], babyspinat: ['spinat', 'blattspinat'],
  haehnchenschenkel: ['haehnchen', 'haehnchenkeule'], lachsforellenfilet: ['lachsforelle', 'forelle'],
  'hokkaido kuerbis': ['kuerbis'], champignons: ['champignon', 'pilze'], eier: ['ei'],
  'parmigiano reggiano': ['parmesan'], lauchzwiebeln: ['lauchzwiebel', 'fruehlingszwiebel'],
  'emmentaler gerieben': ['emmentaler'], 'gouda gerieben': ['gouda'], gulasch: ['rindfleisch'],
  buschbohnen: ['bohnen'], prinzessbohnen: ['bohnen'], schlagsahne: ['sahne']
};

export function norm(s) {
  return String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z]+/g, ' ').trim();
}
function stem(w) { return w.length > 4 ? w.replace(/(en|n|e|s)$/, '') : w; }

// Words that identify a fridge or pantry item in a recipe ingredient. German labels lead with the noun
// ("Gouda gerieben"), so only the first word counts, plus the aliases.
export function keys(label) {
  const n = norm(label), head = n.split(' ')[0] || '';
  const list = [head].concat(ALIAS[n] || ALIAS[head] || []);
  return [...new Set(list.flatMap(k => [k, stem(k)]).filter(Boolean))];
}
// "Brokkoli, in Röschen" vs keys of "Broccoli". Long keys also match at either end of a compound
// ("Blattspinat", "Hähnchenbrust"); short ones only as the whole word ("Ei").
export function hit(name, ks) {
  return norm(name).split(' ').some(w => ks.some(k => w === k || (k.length >= 4 && w.startsWith(k)) || (k.length >= 5 && w.endsWith(k))));
}

// Fridge items (not used up) -> [{label, section, soon, left, keys}], food only, minus the ignore list
export function stock(items, today, prefs) {
  const ign = (prefs.ignore || []).map(keys);
  return fridgeRows(items, today).filter(r => FOOD.has(r.section) && !ign.some(k => hit(r.label, k)))
    .map(r => ({ label: r.label, section: r.section, soon: r.state === 'soon', left: r.left, keys: keys(r.label) }));
}

// Up to three items to search by: use-soon first (soonest first), then other fresh food
export function anchors(st) {
  const soon = st.filter(s => s.soon).sort((a, b) => a.left - b.left);
  const fresh = st.filter(s => !s.soon && ANCHOR.has(s.section));
  return [...new Set(soon.concat(fresh).map(s => s.label))].slice(0, MAX_ANCHORS);
}

// Mapped recipe (cookidoo.js mapRecipe) -> what the fridge covers. Pantry staples are left out of both lists.
// soon: fridge labels due soon that it uses; soonIng: the recipe's names for them (the frame tags those rows).
export function score(r, st, prefs) {
  const pantry = (prefs.pantry || []).map(keys), have = [], miss = [], soon = new Set(), soonIng = [];
  for (const i of r.ingredients || []) {
    const s = st.find(x => hit(i.name, x.keys));
    if (s) { have.push(i.name); if (s.soon) { soon.add(s.label); soonIng.push(i.name); } } else if (!pantry.some(k => hit(i.name, k))) miss.push(i.name);
  }
  return {
    id: r.id, name: r.name, min: r.total || 0, img: r.thumb || '', photo: r.img || '', level: r.level || '',
    have: [...new Set(have)], miss: [...new Set(miss)], soon: [...soon], soonIng: [...new Set(soonIng)]
  };
}
// Most use-soon items first, then the larger share in the fridge, then fewer to buy. Nothing from the fridge = out.
export function rank(list, maxMin) {
  const share = s => s.have.length / Math.max(1, s.have.length + s.miss.length);
  return list.filter(s => s.have.length && (!maxMin || !s.min || s.min <= maxMin))
    .sort((a, b) => b.soon.length - a.soon.length || share(b) - share(a) || a.miss.length - b.miss.length).slice(0, MAX_OUT);
}

// The search answers {data:[...]} or {recipes:[...]} (library helpers.py). Ids only: the details come later.
export function mapSearch(body) {
  const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.recipes) ? body.recipes : [];
  return list.map(x => x && x.id).filter(id => typeof id === 'string' && /^[\w.-]{1,64}$/.test(id));
}

// Untrusted POST body -> prefs, or null
export function cleanPrefs(p) {
  if (!p || typeof p !== 'object') return null;
  const list = v => Array.isArray(v) ? [...new Set(v.filter(x => typeof x === 'string').map(x => x.trim().slice(0, 40)).filter(Boolean))].slice(0, 40) : null;
  const pantry = list(p.pantry), ignore = list(p.ignore), maxMin = +p.maxMin || 0, tm = p.tm || '';
  if (!pantry || !ignore || !(maxMin >= 0 && maxMin <= 240) || !['', 'TM5', 'TM6', 'TM7'].includes(tm)) return null;
  return { pantry, ignore, maxMin: Math.round(maxMin), tm };
}

async function prefsOf(env) { return { ...PREFS0, ...((await env.FRIDGE_KV.get(PREFS_KEY, 'json')) || {}) }; }

async function fridgeItems(env) {
  const kv = env.FRIDGE_KV;
  const [latest, manual, used] = await Promise.all([kv.get('rewe:latest', 'json'), kv.get('manual:items', 'json'), kv.get('rewe:used', 'json')]);
  return applyUsed([...((latest && latest.items) || []), ...(manual || [])], used || []);
}

// One search per anchor; ingredients= first, the free-text query if that finds nothing
async function search(env, token, label, prefs) {
  const { lang } = cfg(env), locale = lang.split('-')[0];
  const extra = '&pageSize=' + PAGE + (prefs.maxMin ? '&totalTime=' + prefs.maxMin * 60 : '') + (prefs.tm ? '&tmv=' + prefs.tm : '');
  for (const p of ['ingredients', 'query']) {
    const r = await api(env, token, `search/${locale}?${p}=${encodeURIComponent(label)}${extra}`);
    if (!r.ok) throw new Error('Cookidoo search ' + r.status);
    const ids = mapSearch(await r.json());
    if (ids.length) return ids;
  }
  return [];
}

// Round-robin over the anchors' hits, so each anchor gets recipes in the first few
function interleave(lists) {
  const out = [];
  for (let i = 0; i < PAGE; i++) for (const l of lists) if (l[i] && !out.includes(l[i])) out.push(l[i]);
  return out;
}

export async function handleCook(env, now = new Date()) {
  if (!env.COOKIDOO_KV || !env.FRIDGE_KV) return new Response('{"suggestions":[],"error":"not configured"}', { status: 503, headers: JSON_H });
  const prefs = await prefsOf(env), st = stock(await fridgeItems(env), now, prefs), an = anchors(st);
  const { host, lang } = cfg(env);
  // recipeBase: the phone page links each recipe to Cookidoo, where you plan it
  const base = { stock: st.length, soon: st.filter(s => s.soon).length, anchors: an, recipeBase: `https://${host}/recipes/recipe/${lang}/` };
  if (!an.length) return new Response(JSON.stringify({ ...base, updatedAt: now.toISOString(), suggestions: [] }), { headers: JSON_H });

  // Same fridge, same prefs, same day, under 6 h old: answer from KV, so polls cost Cookidoo nothing
  const key = JSON.stringify([now.toISOString().slice(0, 10), st.map(s => s.label + (s.soon ? '!' : '')), prefs]);
  const cached = await env.COOKIDOO_KV.get(CACHE_KEY, 'json');
  if (cached && cached.key === key && now - new Date(cached.body.updatedAt) < CACHE_MS) {
    return new Response(JSON.stringify(cached.body), { headers: { ...JSON_H, 'Cache-Control': 'no-store' } });
  }

  const token = await cookidooToken(env);
  const ids = interleave(await Promise.all(an.map(a => search(env, token, a, prefs)))).slice(0, MAX_LOAD);
  const loaded = await Promise.all(ids.map(async id => {
    try {
      const r = await api(env, token, `recipes/recipe/${lang}/${id}`);
      return r.ok ? mapRecipe(await r.json()) : null;
    } catch (e) { console.error('cook recipe', e); return null; }
  }));
  const body = { ...base, updatedAt: now.toISOString(), suggestions: rank(loaded.filter(Boolean).map(r => score(r, st, prefs)), prefs.maxMin) };
  await env.COOKIDOO_KV.put(CACHE_KEY, JSON.stringify({ key, body }));
  return new Response(JSON.stringify(body), { headers: { ...JSON_H, 'Cache-Control': 'no-store' } });
}

// GET returns the prefs; POST (X-Dash-Token checked by the Worker) replaces them
export async function handleCookPrefs(request, env) {
  if (!env.FRIDGE_KV) return new Response('{"error":"not configured"}', { status: 503, headers: JSON_H });
  if (request.method !== 'POST') return new Response(JSON.stringify(await prefsOf(env)), { headers: { ...JSON_H, 'Cache-Control': 'no-store' } });
  const p = cleanPrefs(await request.json().catch(() => null));
  if (!p) return new Response('{"error":"bad request"}', { status: 400, headers: JSON_H });
  await env.FRIDGE_KV.put(PREFS_KEY, JSON.stringify(p));
  return new Response(JSON.stringify(p), { headers: JSON_H });
}
