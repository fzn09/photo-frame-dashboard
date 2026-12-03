// Phone page cook.html: the same ranked list as the frame's Meals > From the fridge (GET /api/cook), with the
// filters, pantry staples and ignore list (GET/POST /api/cook/prefs). Writes: prefs, and missing ingredients to
// Bring! (POST /api/shopping). Planning stays in Cookidoo: each recipe links there. Not part of the frame bundle.
const TOKEN = import.meta.env.VITE_DASH_TOKEN || '';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
let data = null, sending = false;

function status(text, kind = 'info') {
  $('status').textContent = text;
  $('status').dataset.kind = kind;
  $('status').hidden = !text;
}
async function get(path) {
  const r = await fetch('/api/' + path, { cache: 'no-store' });
  if (r.status === 503) throw new Error('Cookidoo or the fridge feed is not set up on the Worker (SETUP.md).');
  if (!r.ok) throw new Error('The Worker answered ' + r.status + '. Try again in a minute.');
  return r.json();
}
async function post(path, body) {
  const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dash-Token': TOKEN }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('Write failed (' + r.status + ')');
  return r.json();
}
const mins = m => m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min';
const list = s => s.split(/[,\n]/).map(x => x.trim()).filter(Boolean);

function card(s, i) {
  const n = s.have.length + s.miss.length;
  return `<li><details class="ck-card"${i === 0 ? ' open' : ''}><summary>` +
    (s.img ? `<img class="ck-img" src="${esc(s.img)}" alt="" loading="lazy">` : '<span class="ck-img"></span>') +
    `<span class="ck-t"><b>${esc(s.name)}</b><small>${s.min ? mins(s.min) + ' · ' : ''}${s.miss.length ? 'missing ' + esc(s.miss.join(', ')) : 'all in the fridge'}</small>` +
    (s.soon.length ? `<small class="ck-soon">uses ${esc(s.soon.join(', '))}</small>` : '') + '</span>' +
    `<span class="ck-n">${s.have.length}/${n}<small>in fridge</small></span></summary><div class="ck-body">` +
    '<ul class="ck-ing">' + s.have.map(x => `<li class="y">${esc(x)}</li>`).join('') + s.miss.map(x => `<li class="n">${esc(x)}</li>`).join('') + '</ul>' +
    (s.miss.length ? `<button class="up-btn up-btn--main" type="button" data-bring="${i}">Add ${s.miss.length} missing to Bring!</button>` : '') +
    (data.recipeBase ? `<a class="up-btn" href="${esc(data.recipeBase + encodeURIComponent(s.id))}" target="_blank" rel="noopener">Open in Cookidoo to plan</a>` : '') +
    '</div></details></li>';
}

async function load() {
  status('Searching Cookidoo…');
  try {
    data = await get('cook');
    const s = data.suggestions || [];
    $('sub').textContent = `${s.length} ${s.length === 1 ? 'recipe' : 'recipes'} from ${data.stock} fridge items` +
      (data.soon ? `, ${data.soon} to use soon` : '') + (data.anchors && data.anchors.length ? `. Searched for ${data.anchors.join(', ')}.` : '.');
    $('list').innerHTML = s.map(card).join('');
    status(s.length ? '' : data.stock ? 'No recipe matched. Loosen the filters below.' : 'The fridge list is empty. Upload a receipt first.', s.length ? 'info' : 'warn');
  } catch (e) { status(e.message, 'error'); }
}

async function loadPrefs() {
  try {
    const p = await get('cook/prefs');
    $('maxMin').value = String(p.maxMin || 0);
    $('tm').value = p.tm || '';
    $('pantry').value = (p.pantry || []).join(', ');
    $('ignore').value = (p.ignore || []).join(', ');
  } catch (e) { /* load() reports the same problem */ }
}

$('list').addEventListener('click', async e => {
  const b = e.target.closest('[data-bring]');
  if (!b || sending) return;
  const s = data.suggestions[+b.dataset.bring];
  sending = true; b.disabled = true;
  let done = 0;
  try {
    for (const name of s.miss) { await post('shopping', { op: 'add', name, qty: 1, note: '' }); done++; } // one at a time, like the frame
    b.textContent = 'On the shopping list';
    status(`Added ${s.miss.join(', ')} to Bring!`, 'ok');
  } catch (err) {
    b.disabled = false;
    status(`${err.message}. ${done} of ${s.miss.length} added.`, 'error');
  }
  sending = false;
});

$('prefs').addEventListener('submit', async e => {
  e.preventDefault();
  $('save').disabled = true;
  try {
    await post('cook/prefs', { maxMin: +$('maxMin').value, tm: $('tm').value, pantry: list($('pantry').value), ignore: list($('ignore').value) });
    await load();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) { status(err.message, 'error'); }
  $('save').disabled = false;
});

loadPrefs();
load();
