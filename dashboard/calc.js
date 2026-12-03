// Pure helpers for the Kitchen and Fridge views (no DOM): pocket calculator, kitchen conversions,
// fridge shelf-life estimates. Imported by js/views/kitchen.js, fridge.js + home.js, checked by test/calc.test.mjs.

// ---- calculator: immediate-execution state machine, like a pocket calculator (no eval)
export const CALC0 = { display: '0', acc: null, op: null, fresh: true };

// 0.1 + 0.2 -> "0.3"; ÷0 / overflow -> "Error"
export function fmt(x) { return isFinite(x) ? String(+x.toPrecision(12)) : 'Error'; }

function apply(a, op, b) {
  if (op === '+') return a + b;
  if (op === '-') return a - b;
  if (op === '*') return a * b;
  return a / b; // '/', b = 0 -> Infinity -> "Error"
}

// key: '0'-'9' '.' '+' '-' '*' '/' '=' '%' 'C' 'back'. Returns a new state.
export function press(s, key) {
  if (key === 'C' || (s.display === 'Error' && !/^[0-9.]$/.test(key))) return { ...CALC0 };
  if (s.display === 'Error') s = CALC0;
  if (/^[0-9]$/.test(key)) {
    if (s.fresh || s.display === '0') return { ...s, display: key, fresh: false };
    return s.display.replace(/[-.]/g, '').length >= 12 ? s : { ...s, display: s.display + key };
  }
  if (key === '.') {
    if (s.fresh) return { ...s, display: '0.', fresh: false };
    return s.display.indexOf('.') > -1 ? s : { ...s, display: s.display + '.' };
  }
  if (key === 'back') {
    if (s.fresh) return s;
    const d = s.display.slice(0, -1);
    return { ...s, display: d === '' || d === '-' ? '0' : d };
  }
  if (key === '%') { // 200 + 10% = 220; otherwise just /100
    const x = +s.display, pct = s.acc !== null && (s.op === '+' || s.op === '-') ? s.acc * x / 100 : x / 100;
    return { ...s, display: fmt(pct), fresh: false };
  }
  if (key === '=') {
    if (s.op === null || s.acc === null) return { ...s, fresh: true };
    return { display: fmt(apply(s.acc, s.op, +s.display)), acc: null, op: null, fresh: true };
  }
  // operator: chain the pending one first (5 + 3 × -> 8 ×); a second operator in a row just replaces it
  if (s.acc !== null && s.op !== null && !s.fresh) {
    const r = fmt(apply(s.acc, s.op, +s.display));
    return r === 'Error' ? { ...CALC0, display: r } : { display: r, acc: +r, op: key, fresh: true };
  }
  return { ...s, acc: +s.display, op: key, fresh: true };
}

// ---- kitchen conversions: [label, fn, from unit, to unit]. No g<->cups: that depends on the ingredient.
const r2 = x => Math.round(x * 100) / 100;
export const CONV = {
  'ml-cup':  ['ml → cup', x => x / 236.588, 'ml', 'cup'],
  'cup-ml':  ['cup → ml', x => x * 236.588, 'cup', 'ml'],
  'ml-tbsp': ['ml → tbsp', x => x / 14.787, 'ml', 'tbsp'],
  'tbsp-ml': ['tbsp → ml', x => x * 14.787, 'tbsp', 'ml'],
  'tsp-ml':  ['tsp → ml', x => x * 4.929, 'tsp', 'ml'],
  'g-oz':    ['g → oz', x => x / 28.3495, 'g', 'oz'],
  'oz-g':    ['oz → g', x => x * 28.3495, 'oz', 'g'],
  'c-f':     ['°C → °F', x => x * 9 / 5 + 32, '°C', '°F'],
  'f-c':     ['°F → °C', x => (x - 32) * 5 / 9, '°F', '°C'],
  'x0.5':    ['× ½', x => x / 2, '', ''],
  'x1.5':    ['× 1.5', x => x * 1.5, '', ''],
  'x2':      ['× 2', x => x * 2, '', '']
};
export function convert(id, x) { return r2(CONV[id][1](x)); }

// ---- fridge sections + estimated shelf life. Receipts carry no expiry date, so `days` is a guess from the
// item type, counted from the purchase date: the view labels it as an estimate. null = keeps, no tag.
// First match wins. [receipt pattern, section, days, readable name (default: title-cased receipt name)]
export const SECTIONS = ['Fruit & veg', 'Meat & fish', 'Dairy & eggs', 'Bread', 'Frozen', 'Pantry', 'Snacks', 'Drinks', 'Household', 'Other'];
const VEG = 'Fruit & veg', MEAT = 'Meat & fish', DAIRY = 'Dairy & eggs', PANTRY = 'Pantry', SNACK = 'Snacks';
const FOODS = [
  [/^MANGO/, VEG, 6, 'Mango'], [/^KAKI/, VEG, 7, 'Kaki'], [/^BANANE/, VEG, 5, 'Bananen'],
  [/^BROCCOLI/, VEG, 5, 'Broccoli'], [/^KAROTTE/, VEG, 14, 'Karotten'], [/^CHAMP/, VEG, 5, 'Champignons'],
  [/^BABY SPINAT/, VEG, 3, 'Babyspinat'], [/^KARTOFFELN/, VEG, 30, 'Kartoffeln'], [/^LAUCHZWIEBELN/, VEG, 7, 'Lauchzwiebeln'],
  [/^GURKE/, VEG, 7, 'Gurke'], [/^BUSCHBOHNE/, VEG, 5, 'Buschbohnen'], [/^PRINZESSBOHNEN/, VEG, 5, 'Prinzessbohnen'],
  [/^KUERBIS/, VEG, 30, 'Hokkaido-Kürbis'], [/^BASILIKUM/, VEG, 5, 'Basilikum'], [/^ZWIEB\.GEMUESE/, VEG, 14, 'Zwiebelgemüse'],
  [/^GEFL\.WUERSTCHEN/, MEAT, 14, 'Geflügelwürstchen'], [/^SCHINKEN NUGGETZ/, MEAT, 14, 'Schinken Nuggetz'],
  [/^JB-GULASCH/, MEAT, 2, 'Gulasch'], [/^HA-UNTERSCHENKEL/, MEAT, 2, 'Hähnchenschenkel'], [/^LACHSFORELLEN/, MEAT, 2, 'Lachsforellenfilet'],
  [/^EIER\b/, DAIRY, 28, 'Eier'], [/BUTTER$/, DAIRY, 60, 'Butter'], [/^EMMENTALER/, DAIRY, 30, 'Emmentaler gerieben'],
  [/^GOUDA GERIEBEN/, DAIRY, 30, 'Gouda gerieben'], [/^PARMIGIANO/, DAIRY, 60, 'Parmigiano Reggiano'], [/^RICOTTA/, DAIRY, 7, 'Ricotta'],
  [/SCHLAGSAHNE/, DAIRY, 7, 'Schlagsahne'],
  [/^KOERNER BALANCE/, 'Bread', 5, 'Körner Balance'],
  [/^CURLY POMMES/, 'Frozen', null, 'Curly Pommes'],
  [/^EIERSPAETZLE/, PANTRY, null, 'Eierspätzle'], [/^GOLDMAIS/, PANTRY, null, 'Goldmais'], [/^ERBSEN MOEHRCHEN/, PANTRY, null, 'Erbsen & Möhrchen'],
  [/^BEANZ/, PANTRY, null, 'Beanz Classic'], [/^ORZO/, PANTRY, null, 'Orzo'], [/^WEIZEN TYPE/, PANTRY, null, 'Weizenmehl Type 55'],
  [/^INSTANTMEHL/, PANTRY, null, 'Instantmehl'], [/MAYONNAISE/, PANTRY, null, 'Mayonnaise'], [/^MIRACEL WHIP/, PANTRY, null, 'Miracel Whip'],
  [/^KONDENSMILCH/, PANTRY, null, 'Kondensmilch'], [/^GEMUESE FOND/, PANTRY, null, 'Gemüsefond'], [/^GEFLUEGEL FOND/, PANTRY, null, 'Geflügelfond'], [/^FRITTIEROEL/, PANTRY, null, 'Frittieröl'],
  [/^NUTELLA/, PANTRY, null, 'Nutella'], [/BROTAUFSTRICH/, PANTRY, null, 'Brotaufstrich'],
  [/BUENO|JELLY|MALTESERS|MELODY POP|PRETZEL|SNACK/, SNACK, null],
  // Keyword rows for products not listed above. Order matters: GARNELEN CHIPS before GARNELEN, ROESTZWIEBELN before ZWIEBEL.
  [/\bTK\b/, 'Frozen', null], [/EIERSALAT/, DAIRY, 5], [/\bPUD\b|PUDDING|GRIESS|MINUSL/, DAIRY, 14],
  [/^KN\b|^CROUTIN/, PANTRY, null],
  [/MINERALWASSER|HAFERDRINK/, 'Drinks', null],
  [/ZEWA|TOILETTENPAPIER|K(UE|Ü)CHENT(UE|Ü)CHER/, 'Household', null],
  [/GARNELEN CHIPS|CRUNCHIPS|GEBAECKSTANGEN|KEKSE|SPEKULATIUS|MADS FRUITS/, SNACK, null],
  [/AUBERGINE|ZUCCHINI|RISPENTOMATE|STAUDENSEL|GRUENE BOHNEN|KOCHBANANEN/, VEG, 7],
  [/SALAT/, VEG, 3], [/APFEL|KNOBLAUCH|SKARTOFFELN|^ZWIEBEL/, VEG, 30], [/INGWER/, VEG, 14],
  [/LACHSFILET|GESCHNETZELTE|HAEHNCHENFLUEGEL/, MEAT, 2], [/HACKFLEISCH|SUSHI/, MEAT, 1],
  [/CHICKEN NUGGETS|CRISPY CHICK|GARNELEN|SCHLEFI/, 'Frozen', null],
  [/PHILADELPHIA|SPRUEHSAHNE/, DAIRY, 14], [/JOGH/, DAIRY, 10],
  [/SANDWICH/, 'Bread', 3], [/KLOSSTEIG/, 'Bread', 5],
  [/MAFALDINE|SPAGHETTINI|PASTA|SARDINE|ERDNUSS|BACKKAKAO|MANDELN|PFEFFER|VANILLE|ROESTZWIEBELN|SOTO AYAM|PANDAN|TRIX|OSTMANN|GARTEN ERBSEN|MOEHRCH/, PANTRY, null]
];
const title = s => s.toLowerCase().replace(/(^|[\s.-])(\S)/g, (m, a, b) => a + b.toUpperCase());

// ---- Shopping categories, shared: Shopping files Bring! names with it, and the Fridge falls back to it when FOODS
// has no receipt pattern. [name, category]; English and Bring!'s German catalog keys.
export const CATALOG = [
  ['Apples', 'Veg & Fruits'], ['Avocados', 'Veg & Fruits'], ['Bananas', 'Veg & Fruits'], ['Baby spinach', 'Veg & Fruits'], ['Blueberries', 'Veg & Fruits'],
  ['Broccoli', 'Veg & Fruits'], ['Carrots', 'Veg & Fruits'], ['Cucumber', 'Veg & Fruits'], ['Garlic', 'Veg & Fruits'], ['Grapes', 'Veg & Fruits'],
  ['Lemons', 'Veg & Fruits'], ['Limes', 'Veg & Fruits'], ['Onions', 'Veg & Fruits'], ['Potatoes', 'Veg & Fruits'], ['Strawberries', 'Veg & Fruits'],
  ['Tomatoes', 'Veg & Fruits'], ['Bread', 'Bakery'], ['Bagels', 'Bakery'], ['Croissants', 'Bakery'], ['Sourdough loaf', 'Bakery'],
  ['Tortillas', 'Bakery'], ['Hamburger buns', 'Bakery'], ['Bacon', 'Meat & Fish'], ['Ham', 'Meat & Fish'], ['Chicken breasts', 'Meat & Fish'],
  ['Chicken thighs', 'Meat & Fish'], ['Ground beef', 'Meat & Fish'], ['Salmon fillets', 'Meat & Fish'], ['Shrimp', 'Meat & Fish'],
  ['Butter', 'Dairy & Eggs'], ['Cheddar', 'Dairy & Eggs'], ['Cream cheese', 'Dairy & Eggs'], ['Eggs', 'Dairy & Eggs'],
  ['Greek yogurt', 'Dairy & Eggs'], ['Milk 2%', 'Dairy & Eggs'], ['Oat milk', 'Dairy & Eggs'], ['Parmesan', 'Dairy & Eggs'],
  ['Black beans', 'Pantry'], ['Cereal', 'Pantry'], ['Coffee beans', 'Pantry'], ['Flour', 'Pantry'], ['Honey', 'Pantry'],
  ['Maple syrup', 'Pantry'], ['Olive oil', 'Pantry'], ['Pasta sauce', 'Pantry'], ['Peanut butter', 'Pantry'], ['Rice', 'Pantry'],
  ['Rigatoni', 'Pantry'], ['Spaghetti', 'Pantry'], ['Sugar', 'Pantry'], ['Tea', 'Pantry'], ['Frozen peas', 'Frozen'],
  ['Frozen berries', 'Frozen'], ['Ice cream', 'Frozen'], ['Pizza', 'Frozen'], ['Waffles', 'Frozen'], ['Chips', 'Snacks'],
  ['Crackers', 'Snacks'], ['Dark chocolate', 'Snacks'], ['Goldfish crackers', 'Snacks'], ['Granola bars', 'Snacks'],
  ['Popcorn', 'Snacks'], ['Dish soap', 'Household'], ['Dishwasher pods', 'Household'], ['Garbage bags', 'Household'],
  ['Laundry detergent', 'Household'], ['Paper towels', 'Household'], ['Toilet paper', 'Household'], ['Toothpaste', 'Household'],
  // Bring! item ids are German catalog keys ("Milch", "Eier"), so the German names categorise too. Suggestions show
  // them as well, and adding one writes the key Bring! knows (its own icon and section in the phone app).
  ['Äpfel', 'Veg & Fruits'], ['Bananen', 'Veg & Fruits'], ['Birnen', 'Veg & Fruits'], ['Zitronen', 'Veg & Fruits'], ['Limetten', 'Veg & Fruits'], ['Orangen', 'Veg & Fruits'], ['Trauben', 'Veg & Fruits'], ['Erdbeeren', 'Veg & Fruits'], ['Heidelbeeren', 'Veg & Fruits'], ['Himbeeren', 'Veg & Fruits'], ['Avocado', 'Veg & Fruits'], ['Tomaten', 'Veg & Fruits'], ['Gurke', 'Veg & Fruits'], ['Paprika', 'Veg & Fruits'], ['Zwiebeln', 'Veg & Fruits'], ['Knoblauch', 'Veg & Fruits'], ['Kartoffeln', 'Veg & Fruits'], ['Süßkartoffeln', 'Veg & Fruits'], ['Karotten', 'Veg & Fruits'], ['Möhren', 'Veg & Fruits'], ['Brokkoli', 'Veg & Fruits'], ['Blumenkohl', 'Veg & Fruits'], ['Zucchini', 'Veg & Fruits'], ['Aubergine', 'Veg & Fruits'], ['Spinat', 'Veg & Fruits'], ['Salat', 'Veg & Fruits'], ['Rucola', 'Veg & Fruits'], ['Champignons', 'Veg & Fruits'], ['Pilze', 'Veg & Fruits'], ['Ingwer', 'Veg & Fruits'], ['Lauch', 'Veg & Fruits'], ['Sellerie', 'Veg & Fruits'], ['Frühlingszwiebeln', 'Veg & Fruits'], ['Basilikum', 'Veg & Fruits'], ['Petersilie', 'Veg & Fruits'], ['Koriander', 'Veg & Fruits'], ['Schnittlauch', 'Veg & Fruits'], ['Kräuter', 'Veg & Fruits'], ['Obst', 'Veg & Fruits'], ['Gemüse', 'Veg & Fruits'],
  ['Brot', 'Bakery'], ['Brötchen', 'Bakery'], ['Toast', 'Bakery'], ['Toastbrot', 'Bakery'], ['Vollkornbrot', 'Bakery'], ['Croissants', 'Bakery'], ['Baguette', 'Bakery'], ['Brezeln', 'Bakery'], ['Laugenbrezel', 'Bakery'], ['Wraps', 'Bakery'], ['Tortillas', 'Bakery'],
  ['Hähnchen', 'Meat & Fish'], ['Hähnchenbrust', 'Meat & Fish'], ['Hähnchenschenkel', 'Meat & Fish'], ['Hackfleisch', 'Meat & Fish'], ['Rinderhack', 'Meat & Fish'], ['Schinken', 'Meat & Fish'], ['Salami', 'Meat & Fish'], ['Wurst', 'Meat & Fish'], ['Würstchen', 'Meat & Fish'], ['Speck', 'Meat & Fish'], ['Aufschnitt', 'Meat & Fish'], ['Lachs', 'Meat & Fish'], ['Fisch', 'Meat & Fish'], ['Thunfisch', 'Meat & Fish'], ['Garnelen', 'Meat & Fish'],
  ['Milch', 'Dairy & Eggs'], ['Hafermilch', 'Dairy & Eggs'], ['Eier', 'Dairy & Eggs'], ['Butter', 'Dairy & Eggs'], ['Käse', 'Dairy & Eggs'], ['Gouda', 'Dairy & Eggs'], ['Emmentaler', 'Dairy & Eggs'], ['Mozzarella', 'Dairy & Eggs'], ['Feta', 'Dairy & Eggs'], ['Parmesan', 'Dairy & Eggs'], ['Joghurt', 'Dairy & Eggs'], ['Quark', 'Dairy & Eggs'], ['Sahne', 'Dairy & Eggs'], ['Schmand', 'Dairy & Eggs'], ['Frischkäse', 'Dairy & Eggs'], ['Skyr', 'Dairy & Eggs'], ['Ricotta', 'Dairy & Eggs'],
  ['Nudeln', 'Pantry'], ['Spaghetti', 'Pantry'], ['Penne', 'Pantry'], ['Reis', 'Pantry'], ['Basmatireis', 'Pantry'], ['Mehl', 'Pantry'], ['Zucker', 'Pantry'], ['Salz', 'Pantry'], ['Pfeffer', 'Pantry'], ['Öl', 'Pantry'], ['Olivenöl', 'Pantry'], ['Essig', 'Pantry'], ['Kaffee', 'Pantry'], ['Kaffeebohnen', 'Pantry'], ['Tee', 'Pantry'], ['Müsli', 'Pantry'], ['Haferflocken', 'Pantry'], ['Honig', 'Pantry'], ['Marmelade', 'Pantry'], ['Nutella', 'Pantry'], ['Tomatenmark', 'Pantry'], ['Passata', 'Pantry'], ['Dosentomaten', 'Pantry'], ['Linsen', 'Pantry'], ['Kichererbsen', 'Pantry'], ['Bohnen', 'Pantry'], ['Brühe', 'Pantry'], ['Senf', 'Pantry'], ['Ketchup', 'Pantry'], ['Mayonnaise', 'Pantry'], ['Gewürze', 'Pantry'], ['Backpulver', 'Pantry'], ['Hefe', 'Pantry'], ['Tofu', 'Pantry'],
  ['Tiefkühlpizza', 'Frozen'], ['Pommes', 'Frozen'], ['Fischstäbchen', 'Frozen'], ['Speiseeis', 'Frozen'], ['Eis', 'Frozen'], ['TK-Erbsen', 'Frozen'], ['TK-Gemüse', 'Frozen'], ['TK-Beeren', 'Frozen'],
  ['Chips', 'Snacks'], ['Schokolade', 'Snacks'], ['Kekse', 'Snacks'], ['Nüsse', 'Snacks'], ['Gummibärchen', 'Snacks'], ['Cracker', 'Snacks'], ['Salzstangen', 'Snacks'],
  ['Wasser', 'Drinks'], ['Mineralwasser', 'Drinks'], ['Saft', 'Drinks'], ['Apfelsaft', 'Drinks'], ['Orangensaft', 'Drinks'], ['Bier', 'Drinks'], ['Wein', 'Drinks'], ['Cola', 'Drinks'], ['Limonade', 'Drinks'],
  ['Spülmittel', 'Household'], ['Spülmaschinentabs', 'Household'], ['Müllbeutel', 'Household'], ['Küchenrolle', 'Household'], ['Toilettenpapier', 'Household'], ['Waschmittel', 'Household'], ['Weichspüler', 'Household'], ['Zahnpasta', 'Household'], ['Zahnbürste', 'Household'], ['Shampoo', 'Household'], ['Duschgel', 'Household'], ['Seife', 'Household'], ['Taschentücher', 'Household'], ['Alufolie', 'Household'], ['Frischhaltefolie', 'Household'], ['Backpapier', 'Household'], ['Schwämme', 'Household'], ['Batterien', 'Household'],
  // Gaps seen in real receipts and lists (Dec 2026). Receipts truncate and drop umlauts; categorize() copes with both.
  ['Porree', 'Veg & Fruits'], ['Lauch', 'Veg & Fruits'], ['Petersilie', 'Veg & Fruits'], ['Koriander', 'Veg & Fruits'], ['Ananas', 'Veg & Fruits'],
  ['Rote Bete', 'Veg & Fruits'], ['Schalotten', 'Veg & Fruits'], ['Ingwer', 'Veg & Fruits'],
  ['Brustfilet', 'Meat & Fish'], ['Steak', 'Meat & Fish'],
  ['Camembert', 'Dairy & Eggs'], ['Geramont', 'Dairy & Eggs'], ['Pudding', 'Dairy & Eggs'],
  ['Gnocchi', 'Pantry'], ['Pesto', 'Pantry'], ['Sauce', 'Pantry'], ['Knorr', 'Pantry'], ['Noodles', 'Pantry'], ['Algen', 'Pantry'], ['Seaweed', 'Pantry'], ['Sesam', 'Pantry'], ['Sesame', 'Pantry'],
  ['Gyoza', 'Frozen'], ['Cremissimo', 'Frozen'],
  ['Choc', 'Snacks'], ['Twix', 'Snacks'], ['M&Ms', 'Snacks'], ['Lays', 'Snacks'], ['Chesters', 'Snacks'], ['Tuc', 'Snacks'], ['Napolitaner', 'Snacks'], ['Nuss', 'Snacks'], ['Kerupuk', 'Snacks'],
  ['Ziplock', 'Household'], ['Gefrierbeutel', 'Household'], ['Taschenlampe', 'Household'], ['Shower cap', 'Household'], ['Duschhaube', 'Household'], ['Jepitan', 'Household']
];
// Receipts spell umlauts out (BROETCHEN) and use dots and dashes as spaces (KOCH-SAHNE, KR. PETERSILIE)
const norm = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
const CAT = CATALOG.map(([name, cat]) => [norm(name), cat]);
// Name -> category, or 'Other'. In order:
// 1. exact name;
// 2. the longest catalog name inside it: German puts the noun last, so "Basmatireis" is Pantry via "reis", not Frozen
//    via "eis"; names under 3 letters never match inside a word;
// 3. a word of it is a cut-off catalog name, at most 2 letters short: receipts write ZITRONE, ERDBEERE for Zitronen,
//    Erdbeeren. The limit keeps "Baby spoon" out of Babyspinat. No looser guess: Other is honest, a wrong shelf isn't.
export function categorize(name) {
  const n = norm(name), words = n.split(' ');
  const hit = CAT.find(c => c[0] === n) ||
    CAT.filter(c => c[0].length > 2 && (n.includes(c[0]) || c[0].split(' ').includes(n)))
      .sort((a, b) => b[0].length - a[0].length)[0] ||
    CAT.filter(c => words.some(w => w.length > 3 && c[0].startsWith(w) && c[0].length - w.length <= 2))
      .sort((a, b) => a[0].length - b[0].length)[0];
  return hit ? hit[1] : 'Other';
}
// Shopping's names back to the Fridge's section names (/api/fridge keeps those for the TV app), and a shelf-life
// guess for fallback items so fresh food still gets a "use soon" tag. ponytail: one number per section, a FOODS row when it's off.
const TO_SECTION = { 'Veg & Fruits': VEG, 'Meat & Fish': MEAT, 'Dairy & Eggs': DAIRY, Bakery: 'Bread' };
const GUESS_DAYS = { [VEG]: 7, [MEAT]: 2, [DAIRY]: 10, Bread: 4 };

// Receipt name -> { label, section, days (estimated shelf life from the purchase date, null = keeps) }.
// The Worker adds these fields to /api/fridge items, so the webOS TV app needs no copy of FOODS.
export function shelf(name) {
  // Phone-upload OCR lines carry the pack size and price: "DE CECCO MAFALDINE 500G 1 B 2,69". Drop that tail.
  name = name.replace(/\s+(\d+[.,]?\d*\s?(G|KG|ML|L)|\d+X\d+)\b.*$/i, '').trim();
  const f = FOODS.find(x => x[0].test(name));
  if (f) return { label: f[3] || title(name), section: f[1], days: f[2] };
  const cat = categorize(name), section = TO_SECTION[cat] || cat;
  return { label: title(name), section, days: GUESS_DAYS[section] ?? null };
}

// Receipt line + today -> { label, section, age (days since bought), left (estimated days to use, null = keeps) }
export function fridgeItem(item, today) {
  const { label, section, days } = shelf(item.name);
  const [y, m, d] = item.date.split('-').map(Number);
  const t = new Date(today); t.setHours(0, 0, 0, 0);
  const age = Math.round((t - new Date(y, m - 1, d)) / 864e5);
  return { label, section, age, left: days !== null ? days - age : null };
}

// Receipt lines -> one row per food and freshness, so a fresh pack never inherits an old pack's tag.
// state: 'soon' (use within SOON days), 'past' (past the estimate), '' (fine). Sorted soon, past, rest.
// Holds what's still in the fridge; used = true gives the used-up lines instead.
const SOON = 3;
export function fridgeRows(items, today, used = false) {
  const rows = {};
  for (const item of items) {
    if (!!item.used !== used) continue;
    const f = fridgeItem(item, today);
    const state = f.left === null ? '' : f.left < 0 ? 'past' : f.left <= SOON ? 'soon' : '';
    const r = rows[f.label + state] ||= { ...f, state, qty: 0, total: 0, ids: [], newest: f.age };
    r.qty += item.qty; r.total += item.total || 0; r.ids.push(item.id);
    r.newest = Math.min(r.newest, f.age); r.age = Math.max(r.age, f.age);
    if (f.left !== null) r.left = Math.min(r.left, f.left);
  }
  const rank = r => r.state === 'soon' ? r.left : r.state === 'past' ? 100 - r.left : r.left === null ? 9999 : 1000 + r.left;
  return Object.values(rows).sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'de'));
}

// Re-sort fridgeRows output for the view's sort button. Stable, so ties keep the expiry order.
export const SORTS = [['expiry', 'Expiry'], ['newest', 'Newest'], ['oldest', 'Oldest'], ['az', 'A–Z']];
export function sortRows(rows, mode) {
  const by = {
    newest: (a, b) => a.newest - b.newest,
    oldest: (a, b) => b.age - a.age,
    az: (a, b) => a.label.localeCompare(b.label, 'de')
  }[mode];
  return by ? rows.slice().sort(by) : rows;
}

// Shopping's restock cards: used up lately (by purchase date: KV keeps no used-at time) and not bought again,
// then what's past its estimate. One card per label, used first, 12 max (the tile grid).
export function restockRows(items, today, maxAge = 14) {
  const have = fridgeRows(items, today), seen = new Set(have.filter(r => r.state !== 'past').map(r => r.label));
  const used = fridgeRows(items, today, true).filter(r => r.newest <= maxAge).sort((a, b) => a.newest - b.newest)
    .map(r => ({ label: r.label, kind: 'used', age: r.newest }));
  const past = have.filter(r => r.state === 'past').map(r => ({ label: r.label, kind: 'past', age: r.age }));
  return used.concat(past).filter(r => !seen.has(r.label) && seen.add(r.label)).slice(0, 12);
}
