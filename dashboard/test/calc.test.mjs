// Run: node test/calc.test.mjs   (from dashboard/). Throws on the first failed assertion.
import assert from 'node:assert/strict';
import { CALC0, press, fmt, convert, fridgeItem, fridgeRows, shelf, restockRows, sortRows, categorize } from '../calc.js';

const run = keys => keys.split(' ').reduce(press, CALC0).display;

assert.equal(run('0 . 1 + 0 . 2 ='), '0.3', 'float noise hidden');
assert.equal(run('5 + 3 * 2 ='), '16', 'immediate execution, like a pocket calculator');
assert.equal(run('5 + * 2 ='), '10', 'second operator replaces the first');
assert.equal(run('1 / 0 ='), 'Error');
assert.equal(run('1 / 0 = 7'), '7', 'digit after Error starts over');
assert.equal(run('1 / 0 = +'), '0', 'operator after Error resets');
assert.equal(run('2 0 0 + 1 0 %'), '20', '% of the running total');
assert.equal(run('2 0 0 + 1 0 % ='), '220');
assert.equal(run('5 0 %'), '0.5');
assert.equal(run('1 2 3 back back'), '1');
assert.equal(run('7 back'), '0');
assert.equal(run('1 . . 5'), '1.5', 'one decimal point only');
assert.equal(run('9 = 3'), '3', 'typing after = starts a new number');
assert.equal(run('1 2 3 4 5 6 7 8 9 0 1 2 3'), '123456789012', '12 digit cap');
assert.equal(fmt(1 / 3), '0.333333333333');

assert.equal(convert('c-f', 180), 356);
assert.equal(convert('f-c', 356), 180);
assert.equal(convert('cup-ml', 1), 236.59);
assert.equal(convert('x0.5', 250), 125);

// fridge estimates, counted from the purchase date
const nov6 = new Date(2026, 10, 6, 12);
assert.deepEqual(shelf('BROCCOLI BIO'), { label: 'Broccoli', section: 'Fruit & veg', days: 5 }, 'shelf: the fields /api/fridge adds');
assert.deepEqual(shelf('NUTELLA 450G').days, null, 'shelf: keeps');
assert.deepEqual(fridgeItem({ name: 'BROCCOLI BIO', date: '2026-11-04' }, nov6), { label: 'Broccoli', section: 'Fruit & veg', age: 2, left: 3 });
assert.equal(fridgeItem({ name: 'LACHSFORELLENFI.', date: '2026-10-26' }, nov6).left, -9, 'past the estimate');
assert.equal(fridgeItem({ name: 'NUTELLA 450G', date: '2026-10-26' }, nov6).left, null, 'keeps: no estimate');
assert.equal(fridgeItem({ name: 'WEIHENST. BUTTER', date: '2026-10-21' }, nov6).section, 'Dairy & eggs');
assert.deepEqual(fridgeItem({ name: 'XYZ UNBEKANNT', date: '2026-11-06' }, nov6), { label: 'Xyz Unbekannt', section: 'Other', age: 0, left: null }, 'unknown item: title case, no guess');
const sec = n => shelf(n).section;
assert.deepEqual(shelf('DE CECCO MAFALDINE 500G 1 B 2,69'), { label: 'De Cecco Mafaldine', section: 'Pantry', days: null }, 'OCR tail (size, price) is stripped');
assert.equal(sec('SARDINES IN TOMATEN SAUCE MEGA SG 155G VA'), 'Pantry');
assert.deepEqual([shelf('SB-LACHSFILET').section, shelf('SB-LACHSFILET').days], ['Meat & fish', 2]);
assert.equal(sec('MGLIK HAFERDRINK BARISTA 1L 8 A 1,99'), 'Drinks');
assert.equal(sec('ZEWA PREMIUM TOILETTENPAPIER 5-LAGIG 6X110 BLATT 2 A 4,49'), 'Household');
assert.equal(sec('GARNELEN CHIPS UDANG 809G'), 'Snacks');
assert.equal(sec('ROESTZWIEBELN'), 'Pantry');
assert.equal(sec('CHICKEN NUGGETS'), 'Frozen');
const lots = fridgeRows([
  { id: 'a', name: 'KAROTTE BIO', qty: 1, date: '2026-11-04' },
  { id: 'b', name: 'KAROTTE BIO', qty: 2, date: '2026-10-27' },
  { id: 'c', name: 'KAROTTE BIO', qty: 1, date: '2026-10-21' },
  { id: 'd', name: 'MANGO', qty: 1, date: '2026-11-04' },
  { id: 'e', name: 'MANGO 7ER', qty: 1, date: '2026-11-04' },
  { id: 'f', name: 'BROCCOLI BIO', qty: 1, date: '2026-11-04' }
], nov6);
assert.deepEqual(lots.map(r => [r.label, r.state, r.qty, r.ids.join('')]), [
  ['Broccoli', 'soon', 1, 'f'], ['Karotten', 'past', 1, 'c'], ['Karotten', '', 3, 'ab'], ['Mango', '', 2, 'de']
], 'same food merges, freshness splits, soon sorts first');
assert.deepEqual([lots[2].newest, lots[2].age, lots[2].left], [2, 10, 4], 'the oldest pack drives the estimate');
const marked = [
  { id: 'a', name: 'KAKI', qty: 1, total: 1.5, date: '2026-11-04' },
  { id: 'b', name: 'KAKI', qty: 1, total: 1.25, date: '2026-11-04', used: true },
  { id: 'c', name: 'KAKI', qty: 1, date: '2026-11-04' }
];
assert.deepEqual(fridgeRows(marked, nov6).map(r => [r.ids.join(''), r.total]), [['ac', 1.5]], 'used lines left out, a missing price counts as 0');
assert.deepEqual(fridgeRows(marked, nov6, true).map(r => r.ids.join('')), ['b'], 'or only the used ones');
const lab = m => sortRows(lots, m).map(r => r.label + r.state);
assert.deepEqual(lab('expiry'), ['Broccolisoon', 'Karottenpast', 'Karotten', 'Mango']);
assert.deepEqual(lab('newest'), ['Broccolisoon', 'Karotten', 'Mango', 'Karottenpast'],'newest bought first, ties keep expiry order');
assert.deepEqual(lab('oldest'), ['Karottenpast', 'Karotten', 'Broccolisoon', 'Mango'], 'oldest pack first');
assert.deepEqual(lab('az'), ['Broccolisoon', 'Karottenpast', 'Karotten', 'Mango']);
console.log('calc ok');

// restock: used lately and not re-bought, then past the estimate; used first
const day = (id, name, date, used) => ({ id, name, qty: 1, date, used });
const re = restockRows([
  day('a', 'MANGO', '2026-11-04', true), day('b', 'GURKE', '2026-10-01', true),        // used recently / too long ago
  day('c', 'BANANE', '2026-11-03', true), day('d', 'BANANE', '2026-11-05'),             // used but bought again
  day('e', 'BASILIKUM', '2026-10-20'), day('f', 'BROCCOLI', '2026-11-05', true)          // past est. / used, newer
], new Date(2026, 10, 6));
assert.deepEqual(re.map(r => r.label + ':' + r.kind), ['Broccoli:used', 'Mango:used', 'Basilikum:past']);
console.log('restock ok');

// Shared word list: Fridge falls back to Shopping's categories when FOODS has no receipt pattern
assert.deepEqual(shelf('ZITRONE'), { label: 'Zitrone', section: 'Fruit & veg', days: 7 }, 'cut-off plural (Zitronen) + guessed shelf life');
assert.equal(sec('TOASTBROETCHEN'), 'Bread', 'umlauts spelled out');
assert.equal(sec('KOCH-SAHNE 15%'), 'Dairy & eggs', 'dash as space');
assert.equal(sec('EIERSALAT'), 'Dairy & eggs', 'not Fruit & veg via SALAT');
assert.equal(sec('BIO TK HEIDELBEE'), 'Frozen');
assert.equal(sec('ZEWA WISCH & WEG KUECHENTUECHER SPARBLATT 4X74 BLATT 1 A 2,99'), 'Household');
assert.equal(shelf('ZEWA WISCH & WEG KUECHENTUECHER SPARBLATT 4X74 BLATT 1 A 2,99').label, 'Zewa Wisch & Weg Kuechentuecher Sparblatt', 'pack size like 4X74 is stripped');
assert.equal(shelf('XYZ UNBEKANNT').days, null, 'Other: no guess');
assert.equal(categorize('Baby spoon'), 'Other', 'no loose guess (was Produce via Baby spinach)');
assert.equal(categorize('Orange'), 'Veg & Fruits', 'shortest cut-off match: Orangen, not Orangensaft');
assert.equal(categorize('Basmatireis'), 'Pantry', 'longest inside match: reis, not eis');
assert.equal(categorize('Oat milk'), 'Dairy & Eggs');
