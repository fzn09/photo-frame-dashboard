// Cloudflare Worker — API proxy for home dashboard
// Routes: /api/weather, /api/calendar, /api/shopping (Bring!: GET list, POST write), /api/fridge (REWE receipts in KV: GET list, POST used up), /api/ingest (the REWE job pushes here: bearer key, no cookie), /api/receipt/commit (phone upload page: reviewed receipt lines into KV), /api/chores (TickTick), /api/config (visible views), /api/transit, /api/photos (Unsplash stock stream), /api/meals + /api/meals/recipe + /api/meals/img (Cookidoo week plan, cookidoo.js)// All other paths go to Cloudflare Assets (run_worker_first in wrangler.jsonc, so the gate below covers them).
//
// Access gate: the whole site (page, assets and /api/*) needs the `hq` cookie, which holds DASH_TOKEN.
// Open https://<worker>/?key=<DASH_TOKEN> once on the frame to set it (one year). The page JS carries the
// token too, so gating only /api would protect nothing: anyone with the URL would get the token.

import { parseViews } from './views.js';
import { handleMeals, handleMealRecipe, handleMealImage } from './cookidoo.js';
import { mapIngest, applyUsed, mapManual, mergeManual } from './rewe-map.js';
import { shelf } from './calc.js';

// Same-origin only: no Access-Control-Allow-Origin, so other sites can't read the family's data.
const JSON_CORS = { 'Content-Type': 'application/json' };
const COOKIE_AGE = 365 * 24 * 3600;
// Browsers fetch the web-app manifest without cookies, so these must pass the gate or Firefox can't
// install the dashboard as a full-screen app. They hold only the app name and icons, no family data.
const PUBLIC = new Set(['/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/upload.webmanifest', '/phone.webmanifest',
  '/phone-icon-180.png', '/phone-icon-192.png', '/phone-icon-512.png',
  // the key page's two faces (open-licence fonts, no family data)
  '/fonts/instrument-serif-regular-latin.woff2', '/fonts/archivo-w100-500-latin.woff2']);
// Pages a key link may return to after setting the cookie. A fixed list, so ?key= can never redirect off the site.
const KEY_PAGES = new Set(['/phone.html', '/upload.html']);

// An app added to the iPhone home screen keeps its own cookies, apart from Safari's, and has no address bar to type a
// key link into. So a gated page answers with a one-field form that sends ?key= to the same page.
function keyPage(url, wrong) {
  const path = KEY_PAGES.has(url.pathname) ? url.pathname : '/';
  return new Response('<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Home HQ</title>' +
    '<style>@font-face{font-family:IS;src:url(/fonts/instrument-serif-regular-latin.woff2) format("woff2")}' +
    '@font-face{font-family:AR;font-weight:500;src:url(/fonts/archivo-w100-500-latin.woff2) format("woff2")}' +
    'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#EEF0F1;color:#2A2018;font:500 17px/1.4 AR,system-ui,sans-serif}' +
    'form{width:min(340px,calc(100% - 32px));display:flex;flex-direction:column;gap:12px}h1{margin:0 0 4px;font:400 44px/1 IS,Georgia,serif}' +
    'p{margin:0;color:#55483D}input,button{height:52px;border-radius:14px;font:inherit;font-size:17px}input{padding:0 16px;border:1px solid #D8D3CD;background:#fff;color:inherit}' +
    'button{border:0;background:#2A2018;color:#EEF0F1;font-weight:600}.e{color:#B42318}</style></head><body>' +
    '<form method="get" action="' + path + '"><h1>Home HQ</h1>' +
    (wrong ? '<p class="e">That key didn’t match. Try again.</p>' : '<p>Enter the dashboard key once on this device.</p>') +
    '<input name="key" type="password" autocomplete="current-password" aria-label="Dashboard key" required autofocus>' +
    '<button type="submit">Open</button></form></body></html>',
    { status: 401, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

function gate(request, env, url) {
  if (!env.DASH_TOKEN) return new Response('DASH_TOKEN is not set', { status: 503 });
  if (PUBLIC.has(url.pathname)) return null;
  const api = url.pathname.startsWith('/api/');
  const key = url.searchParams.get('key');
  if (key !== null) {
    if (key !== env.DASH_TOKEN) return api ? new Response('Wrong key', { status: 401 }) : keyPage(url, true);
    return new Response(null, { status: 302, headers: {
      Location: KEY_PAGES.has(url.pathname) ? url.pathname : '/',
      'Set-Cookie': 'hq=' + encodeURIComponent(env.DASH_TOKEN) + '; Max-Age=' + COOKIE_AGE + '; Path=/; Secure; HttpOnly; SameSite=Lax'
    } });
  }
  const cookie = (request.headers.get('Cookie') || '').split(/;\s*/).find(c => c.startsWith('hq='));
  if (cookie && decodeURIComponent(cookie.slice(3)) === env.DASH_TOKEN) return null;
  return api ? new Response('Open this dashboard with its key link.', { status: 401 }) : keyPage(url, false);
}

// webOS TV app (Apartment Twin: a packaged app on file://, so no cookies). It sends X-TV-Token instead.
// Read-only: GET only. CORS answers only the origins in TV_ORIGINS ("null" is file://). TV_TOKEN unset = route off.
function tvOrigin(request, env) {
  const o = request.headers.get('Origin');
  return o !== null && (env.TV_ORIGINS || 'null').split(/\s+/).includes(o) ? o : null;
}
function withCors(res, origin) {
  if (!origin) return res;
  const out = new Response(res.body, res);
  out.headers.set('Access-Control-Allow-Origin', origin);
  out.headers.append('Vary', 'Origin');
  return out;
}
async function tvRequest(request, env, url) {
  const origin = tvOrigin(request, env);
  if (request.method === 'OPTIONS') {
    if (!origin) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET',
      'Access-Control-Allow-Headers': 'X-TV-Token', 'Access-Control-Max-Age': '86400', Vary: 'Origin'
    } });
  }
  const ok = request.method === 'GET' && await sameSecret(request.headers.get('X-TV-Token'), env.TV_TOKEN);
  if (!ok) return withCors(jsonError('bad token', 401), origin);
  return withCors(await route(request, env, url), origin);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    // Before the gate: the REWE job has no cookie. Its bearer check is the only control on this route.
    if (pathname === '/api/ingest' && request.method === 'POST') {
      try { return await handleIngest(request, env); } catch (err) {
        console.error(pathname, err);
        return new Response('{"error":"upstream failed"}', { status: 502, headers: JSON_CORS });
      }
    }
    if (env.TV_TOKEN && pathname.startsWith('/api/') && (request.method === 'OPTIONS' || request.headers.has('X-TV-Token'))) {
      return tvRequest(request, env, url);
    }
    const denied = gate(request, env, url);
    if (denied) return denied;
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    return route(request, env, url);
  }
};

async function route(request, env, url) {
  const { pathname } = url;
  try {
    // await: the handlers are async, and only an awaited rejection reaches the catch below
    if (pathname === '/api/weather')  return await handleWeather(env);
    if (pathname === '/api/calendar') return await handleCalendar(env);
    if (pathname === '/api/shopping') return await (request.method === 'POST' ? bringWrite(request, env) : bringRead(env));
    if (pathname === '/api/fridge')   return await (request.method === 'POST' ? fridgeWrite(request, env) : fridgeRead(env));
    if (pathname === '/api/receipt/commit' && request.method === 'POST') return await receiptCommit(request, env);
    if (pathname === '/api/chores')   return await (request.method === 'POST' ? choresWrite(request, env) : choresRead(env));
    if (pathname === '/api/config')   return handleConfig(env);
    if (pathname === '/api/transit')  return await handleTransit(env);
    if (pathname === '/api/photos')   return await handlePhotos(env);
    if (pathname === '/api/meals')    return await handleMeals(env);
    if (pathname === '/api/meals/recipe') return await handleMealRecipe(env, url);
    if (pathname === '/api/meals/img') return await handleMealImage(url);
  } catch (err) {
    console.error(pathname, err); // details stay in the Worker logs (wrangler tail), not in the response
    return new Response('{"error":"upstream failed"}', { status: 502, headers: JSON_CORS });
  }
  return new Response('Not found', { status: 404 });
}

// ---- Which views the frame shows (VIEWS var in wrangler.jsonc; no secrets in this response) ---------

function handleConfig(env) {
  return new Response(JSON.stringify({ views: parseViews(env.VIEWS) }), {
    headers: { ...JSON_CORS, 'Cache-Control': 'max-age=60' }
  });
}

// ---- Open-Meteo (free, no API key) ----------------------------------------
// https://open-meteo.com — WMO weather interpretation codes → app condition strings

function mapWMO(code, hour) {
  const isDay = hour >= 6 && hour < 21;
  if (code === 0) return isDay ? 'sun' : 'moon';
  if (code <= 2)  return 'partly';
  if (code <= 48) return 'cloud';  // 3=overcast, 45/48=fog
  return 'rain';                   // 51–99: drizzle, rain, snow, thunderstorm
}

async function handleWeather(env) {
  const lat = env.WEATHER_LAT;
  const lon = env.WEATHER_LON;
  const tz  = env.WEATHER_TZ || 'auto';
  if (!lat || !lon) return new Response('{}', { status: 503, headers: JSON_CORS });

  const url = `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${lat}&longitude=${lon}` +
    `&hourly=temperature_2m,apparent_temperature,precipitation_probability,weathercode` +
    `&daily=temperature_2m_max,temperature_2m_min,sunrise,sunset` +
    `&timezone=${encodeURIComponent(tz)}` +
    `&forecast_days=2`;
  const aqUrl = `https://air-quality-api.open-meteo.com/v1/air-quality` +
    `?latitude=${lat}&longitude=${lon}&current=european_aqi&timezone=${encodeURIComponent(tz)}`;

  // air quality is a nice-to-have: never let it fail the weather response
  const [res, aq] = await Promise.all([fetch(url), fetch(aqUrl).then(r => r.json()).catch(() => ({}))]);
  const data = await res.json();

  // Open-Meteo returns 48 hourly entries (2 days); keep both. Index 0 = midnight today local time, 24 = midnight
  // tomorrow. The page reads 0-23 as "today" and uses 24+ only so the evening hour strip doesn't wrap to this morning.
  const t = data.hourly.temperature_2m.slice(0, 48).map(Math.round);
  const p = (data.hourly.precipitation_probability || new Array(48).fill(0)).slice(0, 48);
  const c = data.hourly.weathercode.slice(0, 48).map((code, h) => mapWMO(code, h % 24));
  const f = (data.hourly.apparent_temperature || []).slice(0, 48).map(Math.round); // feels-like, same hours as t

  const hi = Math.round(data.daily.temperature_2m_max[0]);
  const lo = Math.round(data.daily.temperature_2m_min[0]);

  const sun = (data.daily.sunset?.[0] || '').slice(11, 16); // "HH:MM" local, tz was requested above
  const rise = (data.daily.sunrise?.[0] || '').slice(11, 16);
  const aqi = aq.current?.european_aqi ?? null;

  return new Response(JSON.stringify({ hi, lo, t, c, p, f, sun, rise, aqi }), {
    headers: { ...JSON_CORS, 'Cache-Control': 'max-age=1800, s-maxage=1800' }
  });
}

// ---- Google Calendar (service account) ------------------------------------

async function getGoogleToken(env) {
  const now = Math.floor(Date.now() / 1000);
  function b64url(str) {
    return btoa(str).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  }
  const hdr = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const pay = b64url(JSON.stringify({
    iss:   env.GOOGLE_SERVICE_EMAIL,
    scope: 'https://www.googleapis.com/auth/calendar.readonly',
    aud:   'https://oauth2.googleapis.com/token',
    exp:   now + 3600,
    iat:   now
  }));
  const toSign = `${hdr}.${pay}`;

  // also strip literal "\n" — the JSON key pasted into .dev.vars / wrangler secret keeps them escaped
  const pem = env.GOOGLE_SERVICE_KEY.replace(/-----[A-Z ]+-----/g, '').replace(/\\n|\s/g, '');
  const der = Uint8Array.from(atob(pem), ch => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    'pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(toSign));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${toSign}.${sigB64}`
  });
  const { access_token } = await res.json();
  return access_token;
}

// Travel time in minutes for an event: TRAVEL_DEFAULT_MIN for a timed event with a location, else null. The page turns it
// into "Leave in N min" (Home's Next up, Ambient) and shows departures near leave time. Exported for test/travel.test.mjs.
const ONLINE = /https?:|zoom|meet\.google|teams\.microsoft|webex/i; // a call, not a place: no travel
export function travelFor(ev, def) {
  var m = parseInt(def, 10);
  return ev && !ev.start?.date && ev.location && !ONLINE.test(ev.location) && m > 0 ? m : null;
}

// Live door-to-door time (BVG journey planner, from HOME_LAT/HOME_LON) replaces the default for events in the next 12 h.
// Of the journeys that arrive by start − ARRIVE_EARLY_MIN, the latest to leave wins: travel = start − leaving home.
// via = the first ride, for the leave-by chip. Exported for test/travel.test.mjs.
export function pickJourney(journeys, start, deadline) {
  const t = (leg, k) => +new Date(leg[k] || leg['planned' + k[0].toUpperCase() + k.slice(1)]);
  const ok = (journeys || []).filter(j => j.legs?.length);
  const onTime = ok.filter(j => t(j.legs[j.legs.length - 1], 'arrival') <= +new Date(deadline)); // live delays can make one late
  const best = (onTime.length ? onTime : ok).reduce((a, j) => !a || t(j.legs[0], 'departure') > t(a.legs[0], 'departure') ? j : a, null);
  if (!best) return null;
  const ride = best.legs.find(l => !l.walking);
  return {
    travel: Math.ceil((+new Date(start) - t(best.legs[0], 'departure')) / 60000),
    via: ride ? { line: ride.line?.name || '?', direction: ride.direction || '', stop: ride.origin?.name || '',
      when: ride.departure || ride.plannedDeparture, delay: Math.round((ride.departureDelay || 0) / 60) } : null
  };
}

// ponytail: cf.cacheTtl is a no-op on *.workers.dev, so every calendar poll asks BVG again (a few calls per 5 min,
// well under its 100/min). Move the geocode into FRIDGE_KV if calendars grow many located events.
async function bvg(path, ttl) {
  const r = await fetch('https://v6.bvg.transport.rest' + path, { cf: { cacheTtl: ttl, cacheEverything: true }, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error('BVG ' + r.status);
  return r.json();
}

// BVG's search is fuzzy: "Padel Factory" returns "Pasta Factory". Accept a place only if every word of some comma part of
// the location appears in its name or address ("PadelCity Berlin, Emma-Herwegh-Straße 10" matches on the street part).
const PLACE_STOP = new Set(['berlin', 'germany', 'deutschland']);
export function placeMatches(loc, place) {
  const words = s => (s.toLowerCase().match(/\p{L}{3,}/gu) || []).filter(w => !PLACE_STOP.has(w));
  const t = ((place.name || '') + ' ' + (place.address || '')).toLowerCase();
  return loc.split(',').map(words).some(ws => ws.length && ws.every(w => t.includes(w)));
}

export async function routeFor(e, env) {
  const found = await bvg('/locations?' + new URLSearchParams({ query: e.loc, results: '5', addresses: 'true', poi: 'true' }), 30 * 86400);
  const to = found.find(p => placeMatches(e.loc, p));
  if (!to) return null; // unknown place: keep the default rather than route somewhere else
  const p = to.location || to; // stops nest their coordinates
  const deadline = new Date(+new Date(e.start) - (+env.ARRIVE_EARLY_MIN || 0) * 60000).toISOString();
  const q = new URLSearchParams({ 'from.latitude': env.HOME_LAT, 'from.longitude': env.HOME_LON, 'from.address': 'Home',
    'to.latitude': p.latitude, 'to.longitude': p.longitude, 'to.address': to.address || to.name || e.loc,
    arrival: deadline, results: '3', stopovers: 'false', remarks: 'false' });
  const soon = +new Date(e.start) - Date.now() < 3600e3;
  return pickJourney((await bvg('/journeys?' + q, soon ? 120 : 600)).journeys, e.start, deadline);
}

async function fetchCalEvents(calId, personId, token, timeMin, timeMax, travelDef) {
  const q = new URLSearchParams({ timeMin, timeMax, singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events?${q}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) return [];
  const data = await res.json();
  return (data.items || []).map(ev => {
    const allDay = !!ev.start.date;
    return {
      iCalUID: ev.iCalUID,
      id:      ev.id,
      title:   ev.summary || '(No title)',
      start:   allDay ? ev.start.date + 'T00:00:00Z' : ev.start.dateTime,
      end:     allDay ? ev.end.date   + 'T00:00:00Z' : ev.end.dateTime,
      allDay,
      people:  [personId],
      loc:     ev.location  || null,
      notes:   ev.description || null,
      travel:  travelFor(ev, travelDef)
    };
  });
}

async function handleCalendar(env) {
  if (!env.GOOGLE_SERVICE_EMAIL || !env.GOOGLE_SERVICE_KEY) {
    return new Response('[]', { status: 503, headers: JSON_CORS });
  }
  const token   = await getGoogleToken(env);
  const timeMin = new Date(Date.now() - 86400000).toISOString(); // yesterday → catches today regardless of TZ
  const timeMax = new Date(Date.now() + 14 * 86400000).toISOString();

  const calMap = { alex: env.CAL_ALEX, jordan: env.CAL_JORDAN }; // Fauzan, Amanda
  const fetches = Object.entries(calMap)
    .filter(([, id]) => id)
    .map(([person, id]) => fetchCalEvents(id, person, token, timeMin, timeMax, env.TRAVEL_DEFAULT_MIN));
  const all = (await Promise.all(fetches)).flat();

  // Merge events that appear in multiple calendars (shared invites) by iCalUID
  const seen = {};
  all.forEach(ev => {
    if (!seen[ev.iCalUID]) {
      seen[ev.iCalUID] = ev;
    } else {
      seen[ev.iCalUID].people = [...new Set(seen[ev.iCalUID].people.concat(ev.people))];
    }
  });

  const events = Object.values(seen);
  if (env.HOME_LAT && env.HOME_LON) {
    const now = Date.now();
    await Promise.all(events
      .filter(e => !e.allDay && e.loc && !ONLINE.test(e.loc) && +new Date(e.start) > now && +new Date(e.start) - now < 12 * 3600e3)
      .sort((a, b) => new Date(a.start) - new Date(b.start))
      .slice(0, 8) // 2 BVG calls each; the free plan allows 50 subrequests per request, Google's included
      .map(e => routeFor(e, env).then(r => r && Object.assign(e, r)).catch(err => console.warn('route', err.message)))); // BVG down: default stays
  }

  return new Response(JSON.stringify(events), {
    headers: { ...JSON_CORS, 'Cache-Control': 'max-age=300, s-maxage=300' }
  });
}

// ---- Bring! shopping list --------------------------------------------------

// Flow mirrors the python bring_api package used by D:\Projects\shoplister
const BRING = 'https://api.getbring.com/rest/';

// Login + headers + target list. Throws on auth failure; list is null if the account has none.
async function bringSession(env) {
  const authRes = await fetch(BRING + 'v2/bringauth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: env.BRING_EMAIL, password: env.BRING_PASSWORD })
  });
  if (!authRes.ok) throw new Error('Bring! login failed: ' + authRes.status);
  const auth = await authRes.json();
  const H = {
    'Authorization': `${auth.token_type} ${auth.access_token}`,
    'X-BRING-API-KEY': 'cof4Nc6D8saplXjE3h3HXqHH8m7VU2i1Gs0g85Sp', // public key shipped in bring_api
    'X-BRING-CLIENT': 'android',
    'X-BRING-APPLICATION': 'bring',
    'X-BRING-COUNTRY': 'DE',
    'X-BRING-USER-UUID': auth.uuid,
    'X-BRING-PUBLIC-USER-UUID': auth.publicUuid
  };
  // List named BRING_LIST (default "home", like shoplister), else the first list.
  const { lists } = await (await fetch(`${BRING}bringusers/${auth.uuid}/lists`, { headers: H })).json();
  const want = (env.BRING_LIST || 'home').toLowerCase();
  const list = (lists || []).find(l => (l.name || '').trim().toLowerCase() === want) || (lists || [])[0] || null;
  return { H, list };
  // ponytail: re-authenticates on every request; use Workers KV to cache the token if Bring! rate-limits
}

async function bringRead(env) {
  if (!env.BRING_EMAIL || !env.BRING_PASSWORD) {
    return new Response('[]', { status: 503, headers: JSON_CORS });
  }
  const { H, list } = await bringSession(env);
  if (!list) return new Response('{"error":"no Bring! list"}', { status: 404, headers: JSON_CORS });

  const data = await (await fetch(`${BRING}v2/bringlists/${list.listUuid}`, { headers: H })).json();
  // itemId is Bring!'s (German) catalog key or the free-text name typed. Quantity lives in the
  // specification as a leading "2× " (written by bringWrite) because Bring! has no quantity field.
  const items = (data.items?.purchase || []).map(item => {
    const m = /^(\d+)×\s*/.exec(item.specification || '');
    return { name: item.itemId, note: (item.specification || '').replace(/^\d+×\s*/, ''), qty: m ? +m[1] : 1 };
  });
  return new Response(JSON.stringify(items), { headers: { ...JSON_CORS, 'Cache-Control': 'no-store' } });
}

// Write calls need the X-Dash-Token header to match the DASH_TOKEN secret, on top of the site gate.
function guard(request, env) {
  if (!env.DASH_TOKEN) return new Response('{"error":"writes disabled: DASH_TOKEN not set"}', { status: 503, headers: JSON_CORS });
  if (request.headers.get('X-Dash-Token') !== env.DASH_TOKEN) return new Response('{"error":"bad token"}', { status: 401, headers: JSON_CORS });
  return null;
}

const BRING_OPS = { add: 'TO_PURCHASE', done: 'TO_RECENTLY', remove: 'REMOVE' };

// POST {op:'add'|'done'|'remove', name, qty?, note?}. 'add' also covers qty/note change and "add back".
async function bringWrite(request, env) {
  const denied = guard(request, env);
  if (denied) return denied;
  const { op, name, qty = 1, note = '' } = await request.json();
  if (!BRING_OPS[op] || !name) return new Response('{"error":"bad request"}', { status: 400, headers: JSON_CORS });
  const { H, list } = await bringSession(env);
  if (!list) return new Response('{"error":"no Bring! list"}', { status: 404, headers: JSON_CORS });
  const res = await fetch(`${BRING}v2/bringlists/${list.listUuid}/items`, {
    method: 'PUT',
    headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      changes: [{
        accuracy: '0.0', altitude: '0.0', latitude: '0.0', longitude: '0.0',
        itemId: name,
        spec: op === 'remove' ? '' : (qty > 1 ? qty + '× ' : '') + note,
        operation: BRING_OPS[op]
      }],
      sender: ''
    })
  });
  if (!res.ok) throw new Error('Bring! write failed: ' + res.status);
  return new Response('{"ok":true}', { headers: JSON_CORS });
}

// ---- REWE fridge feed: the job pushes receipts here, the page reads them (KV: rewe:latest, rewe:used) -----

const MAX_INGEST = 256 * 1024;
const jsonError = (msg, status) => new Response(JSON.stringify({ error: msg }), { status, headers: JSON_CORS });

async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a || '')), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(x, y);
}

// status "ok" replaces the items. "error" keeps the last good items and records what went wrong.
async function handleIngest(request, env) {
  if (!env.INGEST_KEY || !env.FRIDGE_KV) return jsonError('ingest not configured', 503);
  if (!await sameSecret(request.headers.get('Authorization') || '', 'Bearer ' + env.INGEST_KEY)) return jsonError('bad key', 401);
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_INGEST) return jsonError('too large', 413);
  let feed;
  try { feed = mapIngest(JSON.parse(new TextDecoder().decode(raw))); } catch { feed = null; }
  if (!feed) return jsonError('bad payload', 400);

  const kv = env.FRIDGE_KV;
  if (feed.status === 'error') {
    const last = await kv.get('rewe:latest', 'json');
    await kv.put('rewe:latest', JSON.stringify({ items: [], updatedAt: null, ...last, status: 'error', message: feed.message, failedAt: new Date().toISOString() }));
    return new Response('{"ok":true}', { headers: JSON_CORS });
  }
  await kv.put('rewe:latest', JSON.stringify(feed));
  // Used-up flags of phone uploads share rewe:used, so their ids must survive the prune too
  const manual = (await kv.get('manual:items', 'json')) || [];
  const ids = new Set([...feed.items, ...manual].map(i => i.id));
  const used = (await kv.get('rewe:used', 'json')) || [];
  const kept = used.filter(id => ids.has(id));
  if (kept.length !== used.length) await kv.put('rewe:used', JSON.stringify(kept));
  return new Response('{"ok":true}', { headers: JSON_CORS });
}

// Job items (rewe:latest) plus phone uploads (manual:items). 503 while both are empty, so the page keeps its
// sample data. updatedAt and status stay the job's: the view's "overdue" hint is about the job.
async function fridgeRead(env) {
  const kv = env.FRIDGE_KV;
  if (!kv) return new Response('', { status: 503 });
  const [latest, manual] = await Promise.all([kv.get('rewe:latest', 'json'), kv.get('manual:items', 'json')]);
  if (!latest && !(manual && manual.length)) return new Response('', { status: 503 });
  const used = (await kv.get('rewe:used', 'json')) || [];
  const base = latest || { status: 'ok', message: '', updatedAt: null, items: [] };
  // label, section, days: the shelf-life estimate from calc.js, for clients without that table (the TV app)
  const items = applyUsed([...base.items, ...(manual || [])], used).map(i => ({ ...i, ...shelf(i.name) }));
  return new Response(JSON.stringify({ ...base, items }), {
    headers: { ...JSON_CORS, 'Cache-Control': 'no-store' }
  });
}

// POST {purchase_date, items:[{name, qty, total_price}]} from upload.html, after the user reviewed the OCR draft.
// Not touched by the job's ingest, which replaces rewe:latest on every run.
const MAX_RECEIPT = 64 * 1024;
async function receiptCommit(request, env) {
  const denied = guard(request, env);
  if (denied) return denied;
  if (!env.FRIDGE_KV) return jsonError('fridge not configured', 503);
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_RECEIPT) return jsonError('too large', 413);
  let items;
  try { items = mapManual(JSON.parse(new TextDecoder().decode(raw))); } catch { items = null; }
  if (!items) return jsonError('bad payload', 400);
  const kv = env.FRIDGE_KV;
  const merged = mergeManual(await kv.get('manual:items', 'json'), items, Date.now());
  await kv.put('manual:items', JSON.stringify(merged));
  return new Response(JSON.stringify({ ok: true, added: items.length }), { headers: JSON_CORS });
}

// POST {op:'use'|'unuse', ids:[...]}. Several ids in one write: a view row can hold several purchases, and KV
// takes one write per second per key. Read-modify-write is fine for one household (fetch.js sends in sequence).
async function fridgeWrite(request, env) {
  const denied = guard(request, env);
  if (denied) return denied;
  if (!env.FRIDGE_KV) return new Response('{}', { status: 503, headers: JSON_CORS });
  const { op, ids } = (await request.json().catch(() => null)) || {};
  const good = Array.isArray(ids) && ids.length && ids.length <= 200 && ids.every(id => typeof id === 'string' && /^\w{1,16}$/.test(id));
  if ((op !== 'use' && op !== 'unuse') || !good) return jsonError('bad request', 400);
  const used = new Set((await env.FRIDGE_KV.get('rewe:used', 'json')) || []);
  ids.forEach(id => { if (op === 'use') used.add(id); else used.delete(id); });
  await env.FRIDGE_KV.put('rewe:used', JSON.stringify([...used]));
  return new Response('{"ok":true}', { headers: JSON_CORS });
}

// ---- TickTick chores (free Open API, OAuth token from SETUP.md) -------------

const TICK = 'https://api.ticktick.com/open/v1/';

// The list named TICKTICK_PROJECT (default "Chores", a leading emoji in the name is ignored), or null.
async function tickProject(env, H) {
  const res = await fetch(TICK + 'project', { headers: H });
  if (!res.ok) throw new Error('TickTick projects: ' + res.status); // 401 = token expired, redo the SETUP.md step
  const want = (env.TICKTICK_PROJECT || 'chores').toLowerCase();
  return (await res.json()).find(p => (p.name || '').replace(/^[^\p{L}\p{N}]+/u, '').trim().toLowerCase() === want) || null;
}
const NO_LIST = () => new Response('{"error":"no TickTick list"}', { status: 404, headers: JSON_CORS });

// Open tasks of the chores list. Filtering to today and mapping to people happens in the page.
async function choresRead(env) {
  if (!env.TICKTICK_TOKEN) return new Response('[]', { status: 503, headers: JSON_CORS });
  const H = { Authorization: 'Bearer ' + env.TICKTICK_TOKEN };
  const p = await tickProject(env, H);
  if (!p) return NO_LIST();

  const r = await fetch(`${TICK}project/${p.id}/data`, { headers: H });
  if (!r.ok) throw new Error('TickTick data: ' + r.status); // 502, so the page keeps the last good chores
  const data = await r.json();
  // dueDate looks like "2026-11-03T22:00:00.000+0000"; add the colon so any Date parser takes it
  const tasks = (data.tasks || []).filter(t => t.status === 0).map(t => ({
    id: t.id,
    projectId: t.projectId,
    title: t.title || '',
    due: t.dueDate ? new Date(t.dueDate.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')).toISOString() : null,
    allDay: !!t.isAllDay,
    tags: t.tags || []
  }));
  return new Response(JSON.stringify(tasks), { headers: { ...JSON_CORS, 'Cache-Control': 'no-store' } });
}

// POST {id, projectId}: complete the task. Recurring tasks move on to their next date, like in the app.
// POST {op:'add', title, tag?}: new undated task in the chores list, tagged with the person's name.
async function choresWrite(request, env) {
  const denied = guard(request, env);
  if (denied) return denied;
  if (!env.TICKTICK_TOKEN) return new Response('{}', { status: 503, headers: JSON_CORS });
  const H = { Authorization: 'Bearer ' + env.TICKTICK_TOKEN };
  const { op, id, projectId, title, tag } = await request.json();
  if (op === 'add') {
    if (!title || title.length > 200) return new Response('{"error":"bad request"}', { status: 400, headers: JSON_CORS });
    const p = await tickProject(env, H);
    if (!p) return NO_LIST();
    const res = await fetch(TICK + 'task', {
      method: 'POST',
      headers: { ...H, 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: p.id, title, tags: tag ? [tag] : [] })
    });
    if (!res.ok) throw new Error('TickTick add failed: ' + res.status);
    return new Response('{"ok":true}', { headers: JSON_CORS });
  }
  if (!/^\w+$/.test(id || '') || !/^\w+$/.test(projectId || '')) return new Response('{"error":"bad request"}', { status: 400, headers: JSON_CORS });
  const res = await fetch(`${TICK}project/${projectId}/task/${id}/complete`, {
    method: 'POST', headers: H
  });
  if (!res.ok) throw new Error('TickTick complete failed: ' + res.status);
  return new Response('{"ok":true}', { headers: JSON_CORS });
}

// ---- BVG transit departures ------------------------------------------------

async function handleTransit(env) {
  const stopId = env.BVG_STOP_ID;
  if (!stopId) return new Response(JSON.stringify({ stop: '', departures: [] }), { status: 503, headers: JSON_CORS });

  // Skip departures that leave before you could walk to the stop
  const when = new Date(Date.now() + (+env.BVG_WALK_MIN || 0) * 60e3).toISOString();
  const res  = await fetch(`https://v6.bvg.transport.rest/stops/${stopId}/departures?results=6&duration=45&when=${when}`);
  const data = await res.json();

  const departures = (data.departures || []).slice(0, 6).map(d => ({
    line:      d.line?.name      || '?',
    direction: d.direction       || '?',
    when:      d.when,
    delay:     Math.round((d.delay || 0) / 60),
    product:   d.line?.product   || 'bus',
    platform:  d.platform        || null
  }));

  return new Response(JSON.stringify({ stop: env.BVG_STOP_NAME || stopId, departures }), {
    headers: { ...JSON_CORS, 'Cache-Control': 'max-age=60, s-maxage=60' }
  });
}

// ---- Unsplash stock photos for the slideshow (key stays here) --------------

async function handlePhotos(env) {
  // /photos/random returns a new set on every call. Search and the editorial feed return the same
  // top 30 each time, so the slideshow never saw new photos. Orientation is not filtered here:
  // the frame prefers landscape (it fills the screen) and shows a portrait whole only when nothing else is left.
  const q = env.PHOTO_QUERY;
  const api = 'https://api.unsplash.com/photos/random?count=30' + (q ? '&query=' + encodeURIComponent(q) : '');
  const r = await fetch(api, { headers: { Authorization: 'Client-ID ' + (env.UNSPLASH_KEY || '') } });
  if (!r.ok) throw new Error('Unsplash ' + r.status);
  const body = await r.json();
  const out = (Array.isArray(body) ? body : [body]).map(p => ({
    id: p.id,
    o: p.height > p.width ? 'p' : 'l',
    url: p.urls.raw,
    photographer: p.user.name,
    alt: p.alt_description || ''
  }));
  // Short cache: the frame refetches hourly and a 3600 s cache could serve it the previous set.
  return new Response(JSON.stringify(out), { headers: { ...JSON_CORS, 'Cache-Control': 'max-age=600' } });
}
