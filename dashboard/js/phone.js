// Phone shell (phone.html only; index.html never loads this). Today is the app: its cards open their views,
// which rise over it as full-screen layers (css/phone.css), and a "More" list after the cards reaches the views
// that have no card of their own (rows with no heading). Every view module runs unchanged underneath.
(function () {
  'use strict';
  if (!App.phone) return;
  var $ = App.$, D = window.DATA;

  // ------------------------------------------------------------ back to Today
  // The bar sits outside the views, so view repaints never touch it. An installed iOS web app has no browser back
  // button, so this is the way home from every view.
  $('#pBar').addEventListener('click', function (e) {
    if (e.target.closest('[data-back]')) { App.go('home'); return; }
    var g = e.target.closest('[data-go]');
    if (g) App.go(g.dataset.go);
  });

  // ------------------------------------------------------------ "More" doors: views without a Today card
  var DOORS = [
    { go: 'calendar', icon: 'calendar', name: 'Calendar', meta: calMeta },
    { go: 'meals', icon: 'utensils', name: 'Meals', meta: mealMeta },
    { go: 'kitchen', icon: 'clock', name: 'Kitchen', meta: kitchenMeta }
  ];
  function calMeta() {
    var now = App.now(), left = App.timedOn(now).filter(function (e) { return e.end > now; }).length;
    return left ? left + ' more today' : 'Week and month';
  }
  function mealMeta() {
    var m = App.mealsOn ? App.mealsOn(App.now()) : [];
    return m.length ? App.esc(m[0].name) : 'This week’s plan';
  }
  function kitchenMeta() {
    var n = App.timers ? App.timers().length : 0;
    return n ? '<b>' + n + (n === 1 ? ' timer' : ' timers') + ' running</b>' : 'Timers and calculator';
  }
  function doors() {
    var home = $('#view-home .home');
    if (!home) return;
    var box = home.querySelector('.p-doors');
    if (!box) {
      box = document.createElement('nav');
      box.className = 'p-doors card';
      box.setAttribute('aria-label', 'More');
      home.appendChild(box);
    }
    var list = DOORS.filter(function (d) { return App.enabled(d.go); });
    box.hidden = !list.length;
    box.innerHTML = list.map(function (d) {
      return '<button class="p-door" data-go="' + d.go + '"><span class="h-ico">' + App.icon(d.icon, 20) + '</span>' +
        '<span class="p-door-t"><b class="serif">' + d.name + '</b><small>' + d.meta() + '</small></span>' + App.icon('right', 20, 'p-door-c') + '</button>';
    }).join('');
  }

  // Today builds once and repaints its own parts; the door list rides on its show, data and minute.
  var home = App.views.home, show = home.show;
  home.show = function (el, opts) { show(el, opts); doors(); };
  App.on('data', doors);
  App.on('views', doors);
  App.on('minute', doors);

  // ------------------------------------------------------------ running timer on the bar (rail is hidden here)
  App.on('second', function () {
    var b = $('#pTimer'), t = App.timers ? App.timers() : [];
    if (!t.length || App.current === 'kitchen') { if (!b.hidden) b.hidden = true; return; }
    var end = t.sort(function (a, c) { return a.end - c.end; })[0].end, s = Math.max(0, Math.round((end - App.now()) / 1000));
    b.hidden = false;
    b.textContent = Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2);
    b.setAttribute('aria-label', 'Kitchen timer, ' + b.textContent + ' left');
  });

  // ------------------------------------------------------------ status bar colour follows the clock's palette
  var meta = document.querySelector('meta[name="theme-color"]');
  function tint() {
    var c = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim();
    if (c && meta.content !== c) meta.content = c;
  }
  App.on('ready', tint);
  App.on('minute', tint);
  App.on('data', tint);

  // A view layer opened from Today starts at its top, not where it was left last time.
  App.on('ready', function () {
    var go = App.go;
    App.go = function (name, opts) {
      var from = App.current;
      go(name, opts);
      if (from === 'home' && name !== 'home') { var v = $('#view-' + App.current); if (v) v.scrollTop = 0; }
    };
  });
})();
