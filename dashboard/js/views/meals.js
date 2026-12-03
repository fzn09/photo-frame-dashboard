// Meals: Cookidoo week plan. Week strip on top, the chosen day's recipes below; a tap opens the recipe sheet,
// which Today and Calendar reuse. The plan has no meal slot or time, so nothing here implies one.
// Second tab, "From the fridge": Cookidoo recipes ranked by what the fridge holds (D.cook from /api/cook, cook.js).
// Planning stays in the Cookidoo app; the only write here is adding missing ingredients to Bring!.
(function () {
  'use strict';
  var D = window.DATA, V = { el: null, day: null, today: null, tab: 'week' }, cache = {};
  var DAYS = [0, 1, 2, 3, 4, 5, 6], RETRY = [3000, 10000];

  function key(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  // The strip rolls: today and the next six days. A Monday-to-Sunday week showed only past days on a Sunday.
  function first() { return App.dayStart(App.now()); }
  function find(id) {
    var hit = null;
    D.meals.days.forEach(function (d) { d.recipes.forEach(function (r) { if (r.id === id) hit = r; }); });
    if (!hit) hit = cookFind(id);
    return hit || { id: id, name: '', min: 0, img: '', photo: '' };
  }
  function cookFind(id) { return D.cook.suggestions.filter(function (s) { return s.id === id; })[0] || null; }
  function mins(m) { return m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : '') : m + ' min'; }
  function pic(src) { return src ? '<img src="' + App.esc(src) + '" alt="">' : '<div class="m-noimg">' + App.icon('utensils', 28) + '</div>'; }

  App.mealsOn = function (day) {
    if (!App.enabled('meals')) return [];
    var k = key(day), m = D.meals.days.filter(function (d) { return d.date === k; })[0];
    return m ? m.recipes : [];
  };
  App.mealThumb = function (r) { return r.img ? '<img src="' + App.esc(r.img) + '" alt="">' : '<span class="m-noimg">' + App.icon('utensils', 20) + '</span>'; };

  // The week feed has no ingredients, so cards and the sheet load the recipe once. Sample meals come from data.js.
  function load(m, tries) {
    tries = tries || 0;
    if (cache[m.id]) return Promise.resolve(cache[m.id]);
    if (D.recipes[m.id]) return Promise.resolve(D.recipes[m.id]);
    return fetch('/api/meals/recipe?id=' + encodeURIComponent(m.id) + (m.custom ? '&custom=1' : ''))
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
      .then(function (r) { cache[m.id] = r; return r; })
      .catch(function (err) {
        if (tries >= RETRY.length) throw err;
        return new Promise(function (ok) { setTimeout(ok, RETRY[tries]); }).then(function () { return load(m, tries + 1); });
      });
  }

  // The kiosk does not retry images: give a picture two more chances, then its tinted box stays.
  document.addEventListener('error', function (e) {
    var im = e.target, n = im.tagName === 'IMG' ? +im.dataset.tries || 0 : 2;
    if (n > 1 || im.src.indexOf('/api/meals/img') < 0) return;
    im.dataset.tries = n + 1;
    setTimeout(function () { im.src = im.src; }, 8000 * (n + 1));
  }, true);

  // ---- recipe sheet
  function fact(label, value) { return value ? [label, value] : null; }
  function recipeBody(r) {
    var f = [fact('Total', r.total && mins(r.total)), fact('Active', r.active && mins(r.active)), fact('Level', r.level),
      fact('Per ' + (r.per || 'portion'), r.kcal && r.kcal + ' kcal')].filter(Boolean);
    return '<div class="r-top">' + pic(r.img) + '<div><h2 class="r-title">' + App.esc(r.name) + '</h2>' +
      '<dl class="r-facts">' + f.map(function (x) { return '<div><dt>' + App.esc(x[0]) + '</dt><dd>' + App.esc(x[1]) + '</dd></div>'; }).join('') + '</dl>' +
      '<p class="r-note">' + App.esc([r.serves, r.tm].filter(Boolean).join(' · ')) + '</p></div></div>' +
      '<div class="r-cols"><div class="r-col"><h3>Ingredients</h3><ul class="r-ing">' + r.ingredients.map(ingredient).join('') + '</ul></div>' +
      '<div class="r-col"><h3>Steps</h3><ol class="r-steps">' + r.steps.map(step).join('') + '</ol></div></div>';
  }
  function ingredient(i) { return '<li><b>' + App.esc(i.q) + '</b><span>' + App.esc(i.name) + (i.note ? ', ' + App.esc(i.note) : '') + '</span></li>'; }
  // A step is [text, settings, text, ...]: odd parts are the Thermomix settings
  function step(parts) { return '<li><span>' + parts.map(function (p, i) { return i % 2 ? '<b class="r-tts">' + App.esc(p) + '</b>' : App.esc(p); }).join('') + '</span></li>'; }

  App.recipeSheet = function (id) {
    var m = find(id);
    App.sheet('<div class="sheet-pad"><div class="r"><div class="r-wait serif">' + (m.name ? App.esc(m.name) : 'Recipe') + '<br><i>Loading recipe…</i></div></div></div>', {
      cls: 'sheet--recipe',
      onMount: function (s) {
        var box = s.querySelector('.r');
        function fill() {
          load(m).then(function (r) { box.innerHTML = recipeBody(r); }).catch(function (err) {
            var hint = err instanceof TypeError ? 'Check the Wi-Fi, then try again.' : 'Cookidoo didn’t answer. Try again in a minute.'; // fetch rejects with TypeError when offline
            box.innerHTML = '<div class="r-wait serif">Couldn’t load this recipe.<br><i>' + hint + '</i><button class="btn" data-retry>Try again</button></div>';
          });
        }
        s.addEventListener('click', function (e) { if (e.target.closest('[data-retry]')) fill(); });
        fill();
      }
    });
  };

  // ---- view
  function tabs() {
    return '<div class="m-seg" role="group" aria-label="Meals">' + [['week', 'Week plan'], ['fridge', 'From the fridge']].map(function (t) {
      return '<button data-tab="' + t[0] + '" aria-pressed="' + (V.tab === t[0]) + '"' + (V.tab === t[0] ? ' class="is-on"' : '') + '>' + t[1] + '</button>';
    }).join('') + '</div>';
  }
  function head() {
    var n = 0, fr = V.tab === 'fridge', age = App.feedAge ? App.feedAge(fr ? 'cook' : 'meals') : 0, c = D.cook;
    DAYS.forEach(function (i) { n += App.mealsOn(App.addDays(first(), i)).length; });
    var sub = fr ? c.suggestions.length + (c.suggestions.length === 1 ? ' recipe' : ' recipes') + ' from ' + c.stock + ' fridge items' + (c.soon ? ' · ' + c.soon + ' to use soon' : '')
      : n ? n + (n === 1 ? ' recipe' : ' recipes') + ' in the next 7 days' : 'Nothing planned for the next 7 days';
    return '<h1 class="serif">Meals</h1><small>' + sub + '</small>' +
      '<span class="m-age"' + (age ? '>Updated ' + (age < 90 ? age + ' min' : Math.round(age / 60) + ' h') + ' ago' : ' hidden>') + '</span>' + tabs() +
      (D.meals.device ? '<div class="m-device">' + App.icon('jug', 24) + '<span><b>Thermomix ' + App.esc(D.meals.device) + '</b></span></div>' : '');
  }
  function strip() {
    var now = App.dayStart(App.now());
    return DAYS.map(function (i) {
      var d = App.addDays(first(), i), k = key(d);
      return '<button class="mc-day' + (+d === +now ? ' is-today' : '') + (d < now ? ' is-past' : '') + (k === V.day ? ' is-on' : '') + '" aria-pressed="' + (k === V.day) + '" data-day="' + k + '">' +
        '<span><b>' + App.fmt.dayShort(d) + '</b><span class="num">' + d.getDate() + '</span></span>' +
        '<span class="mc-th">' + thumbs(App.mealsOn(d)) + '</span></button>';
    }).join('');
  }
  function thumbs(list) {
    if (!list.length) return '';
    if (!list.some(function (r) { return r.img; })) return '<span class="mc-n">' + list.length + (list.length === 1 ? ' recipe' : ' recipes') + '</span>';
    return list.slice(0, 3).map(App.mealThumb).join('');
  }
  function card(r) {
    return '<button class="mc-card card' + (r.photo ? '' : ' mc-card--plain') + '" data-meal="' + App.esc(r.id) + '">' + (r.photo ? pic(r.photo) : '') + '<div class="mc-in"><h2 class="mc-t">' + App.esc(r.name) + '</h2>' +
      '<div class="mc-meta">' + (r.min ? '<b class="num">' + mins(r.min) + '</b>' : '') + '<span data-serves></span></div><ul class="r-ing" data-ing><li class="mc-note">Loading ingredients…</li></ul><span class="mc-more" data-more>Open recipe</span></div></button>';
  }
  function cardRow(i) { return '<li><b>' + App.esc(i.q) + '</b><span>' + App.esc(i.name) + '</span></li>'; } // notes stay in the sheet

  // Ingredients arrive after the card. Rows wrap, so only the rendered card knows how many fit: drop rows from the
  // end until nothing overflows, and name what was left out.
  function fillCard(r, max) {
    function slot(sel) { var c = V.el.querySelector('[data-meal="' + App.esc(r.id) + '"]'); return c && c.querySelector(sel); }
    load(r).then(function (full) {
      var ing = slot('[data-ing]'), rows, card, rest;
      if (!ing) return;
      ing.innerHTML = full.ingredients.slice(0, max).map(cardRow).join('');
      slot('[data-serves]').textContent = full.serves || '';
      rows = ing.children;
      card = ing.parentNode.parentNode;
      while (rows.length > 1 && card.scrollHeight > card.clientHeight) ing.removeChild(rows[rows.length - 1]);
      rest = full.ingredients.length - rows.length;
      if (rest > 0) slot('[data-more]').textContent = 'Open recipe · ' + rest + ' more ingredient' + (rest > 1 ? 's' : '');
      // room left: the first steps, as many as fit (a card is a preview; the sheet has the whole recipe)
      if (!rest && full.steps && full.steps.length) {
        ing.insertAdjacentHTML('afterend', '<h3 class="mc-h">First steps</h3><ol class="r-steps mc-steps">' + full.steps.slice(0, 3).map(step).join('') + '</ol>');
        var ol = card.querySelector('.mc-steps');
        while (ol.children.length && card.scrollHeight > card.clientHeight) ol.removeChild(ol.lastChild);
        if (!ol.children.length) { ol.previousSibling.remove(); ol.remove(); }
      }
    }).catch(function () {
      var ing = slot('[data-ing]');
      if (ing) ing.innerHTML = '<li class="mc-note">Ingredients didn’t load</li>';
    });
  }
  function paintMain() {
    var d = new Date(V.day + 'T12:00:00'), list = App.mealsOn(d);
    var main = V.el.querySelector('.mc-main'), n = list.length;
    main.dataset.n = Math.min(n, 3);
    main.innerHTML = n ? list.map(card).join('') :
      '<div class="m-empty serif"><span>Nothing planned for ' + App.fmt.day(d) + '.<br><i>Plan it in Cookidoo and it shows up here.</i></span></div>';
    list.forEach(function (r) { fillCard(r, n === 1 ? 12 : n === 2 ? 10 : 5); });
  }
  function paintHead() {
    var h = head();
    if (h !== V.head) V.el.querySelector('.m-head').innerHTML = V.head = h; // the minute tick rarely changes it
  }
  function paint() {
    paintHead();
    var fr = V.tab === 'fridge';
    V.el.querySelector('.mc-strip').hidden = fr;
    if (fr) return paintCook();
    V.el.querySelector('.mc-strip').innerHTML = strip();
    paintMain();
  }

  // ---- From the fridge: best match large on the left, the next three as rows
  function onList() {
    var open = {};
    D.groceries.forEach(function (g) { if (!g.done) open[g.name.toLowerCase()] = true; });
    return open;
  }
  function toBuy(s) { var open = onList(); return s.miss.filter(function (n) { return !open[n.toLowerCase()]; }); }
  function count(s) { return s.have.length + '/' + (s.have.length + s.miss.length); }
  function soonTag(s, name) { return (s.soonIng || []).indexOf(name) > -1 ? ' <span class="mk-soon">use soon</span>' : ''; }
  function bringBtn(s) {
    var n = toBuy(s).length;
    if (!s.miss.length) return '';
    return '<span class="btn mk-bring" data-bring="' + App.esc(s.id) + '"' + (n ? '' : ' aria-disabled="true"') + '>' + (n ? 'Add ' + n + ' to Bring!' : 'On the shopping list') + '</span>';
  }
  function cookHero(s) {
    var share = Math.round(100 * s.have.length / Math.max(1, s.have.length + s.miss.length));
    return '<button class="mk-hero card" data-meal="' + App.esc(s.id) + '">' + pic(s.photo) + '<div class="mk-in">' +
      '<h2 class="mc-t">' + App.esc(s.name) + '</h2><div class="mc-meta">' + (s.min ? '<b class="num">' + mins(s.min) + '</b>' : '') + '<span>' + App.esc(s.level || '') + '</span></div>' +
      '<div class="mk-match"><b class="num">' + count(s) + '</b><span>in the fridge</span><i><b style="width:' + share + '%"></b></i></div>' +
      '<ul class="mk-ing">' + s.have.map(function (n) { return '<li class="is-have">' + App.esc(n) + soonTag(s, n) + '</li>'; }).join('') +
      s.miss.map(function (n) { return '<li class="is-miss">' + App.esc(n) + '</li>'; }).join('') + '</ul>' +
      '<div class="mk-act"><span class="mc-more">Open recipe</span>' + bringBtn(s) + '</div></div></button>';
  }
  function cookRow(s) {
    return '<button class="mk-row card" data-meal="' + App.esc(s.id) + '">' + App.mealThumb(s) + '<span class="mk-rt"><b>' + App.esc(s.name) + '</b>' +
      '<small>' + (s.min ? mins(s.min) + ' · ' : '') + (s.miss.length ? 'missing ' + App.esc(s.miss.slice(0, 3).join(', ')) + (s.miss.length > 3 ? ' +' + (s.miss.length - 3) : '') : 'all in the fridge') + '</small>' +
      (s.soon.length ? '<small class="mk-uses">uses ' + App.esc(s.soon.join(', ')) + '</small>' : '') + '</span>' +
      '<span class="mk-n"><b class="num">' + count(s) + '</b><span>in fridge</span></span></button>';
  }
  function paintCook() {
    var list = D.cook.suggestions, main = V.el.querySelector('.mc-main');
    main.dataset.n = 'cook';
    main.innerHTML = list.length ? '<div class="mk">' + cookHero(list[0]) + '<div class="mk-list">' + list.slice(1, 4).map(cookRow).join('') + '</div></div>'
      : '<div class="m-empty serif"><span>' + (D.cook.stock ? 'No Cookidoo recipe matched the fridge.' : 'The fridge list is empty.') +
        '<br><i>' + (D.cook.stock ? 'Change the filters on the phone page, cook.html.' : 'The next REWE receipt fills it.') + '</i></span></div>';
  }
  function toBring(id) {
    var s = cookFind(id), add = s ? toBuy(s) : [];
    if (!add.length) return;
    add.forEach(function (n) {
      var g = { id: D._gid(), name: n, note: '', cat: App.categorize ? App.categorize(n) : 'Other', qty: 1, store: 'grocer', done: false };
      D.groceries.push(g);
      if (App.shopSync) App.shopSync('add', g);
    });
    App.emit('data');
    App.emit('shopping');
    App.toast('Added <b>' + App.esc(add.join(', ')) + '</b> to Bring!', { icon: 'cart', ms: 4000 });
    paintCook();
  }
  function today() { V.today = key(App.now()); V.day = V.today; }

  App.on('meals', function () { if (App.current === 'meals') paint(); });
  App.on('cook', function () { if (App.current === 'meals' && V.el && V.tab === 'fridge') { paintHead(); paintCook(); } });
  App.on('minute', function () {
    if (App.current !== 'meals') return;
    if (key(App.now()) !== V.today) { today(); paint(); return; } // midnight: move on to the new day
    paintHead();
  });

  App.register('meals', {
    show: function (el) {
      if (!V.el) {
        V.el = el;
        el.innerHTML = '<div class="m"><div class="m-head"></div><div class="mc-strip"></div><div class="mc-main"></div></div>';
        el.addEventListener('click', function (e) {
          var t = e.target.closest('[data-bring]');
          if (t) { e.stopPropagation(); return toBring(t.dataset.bring); } // inside a card: don't open the sheet
          if ((t = e.target.closest('[data-tab]'))) { V.tab = t.dataset.tab; V.head = ''; return paint(); }
          t = e.target.closest('[data-day]');
          if (t) {
            V.day = t.dataset.day;
            App.$$('.mc-day', el).forEach(function (b) { b.classList.toggle('is-on', b === t); b.setAttribute('aria-pressed', b === t); });
            return paintMain();
          }
          if ((t = e.target.closest('[data-meal]'))) App.recipeSheet(t.dataset.meal);
        });
      }
      today();
      paint();
    }
  });
})();
