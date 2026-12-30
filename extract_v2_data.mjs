import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('/home/dorin/merinde-ro-standalone/index.html', 'utf8');

function extractArray(name) {
  const marker = `const ${name} = [`;
  const start = html.indexOf(marker);
  if (start === -1) throw new Error(`Nu am gasit ${name}`);
  const tail = html.slice(start);
  const endMatch = tail.match(/^\s*\];/m);
  if (!endMatch) throw new Error(`Nu am gasit finalul pentru ${name}`);
  const code = tail.slice(0, endMatch.index + endMatch[0].length) + `\n${name};`;
  return vm.runInNewContext(code, {});
}

const FIBER_PER_100 = {
  'ardei-gras': 2.1, avocado: 6.7, banana: 2.6, broccoli: 2.6, bulion: 1.9,
  cartofi: 2.2, castraveti: 0.5, ceapa: 1.7, ciuperci: 1.0, dovlecel: 1.0,
  fasole: 6.4, hrisca: 10.0, lamaie: 2.8, linte: 10.7, malai: 7.3,
  mere: 2.4, morcovi: 2.8, naut: 7.6, nuci: 6.7, orez: 1.3,
  ovaz: 10.6, 'paine-secara': 6.0, paste: 6.5, rosii: 1.2, 'rosii-cuburi': 1.4,
  spanac: 2.2, usturoi: 2.1, varza: 2.5
};

const FLAGS = {
  'oua': ['egg'],
  'lapte': ['dairy'], 'iaurt-grecesc': ['dairy'], 'branza-feta': ['dairy'],
  'branza-vacii': ['dairy'], 'cascaval': ['dairy'], 'unt': ['dairy'],
  'piept-pui': ['meat'], 'pulpe-pui': ['meat'], 'carne-vita': ['meat'], 'muschi-porc': ['meat'],
  'somon': ['fish'], 'ton-conserva': ['fish'],
  'paste': ['gluten'], 'paine-secara': ['gluten'], 'ovaz': ['gluten-trace'],
  'miere': ['honey']
};

const rawIngredients = extractArray('INGREDIENTS');
const rawRecipes = extractArray('RECIPES');

const ingredients = rawIngredients.map((ing) => {
  const lidl = ing.priceByStore.lidl ?? 5.0;
  const carrefour = ing.priceByStore.carrefour ?? lidl * 1.1;
  return {
    ...ing,
    priceByStore: {
      lidl: ing.priceByStore.lidl,
      kaufland: ing.priceByStore.kaufland,
      carrefour: ing.priceByStore.carrefour,
      penny: Math.round(lidl * 1.03 * 10) / 10,
      mega_image: Math.round(carrefour * 1.06 * 10) / 10
    },
    macrosPer100: {
      ...ing.macrosPer100,
      fiber: FIBER_PER_100[ing.id] ?? 0
    },
    flags: FLAGS[ing.id] ?? []
  };
});

const ingMap = new Map(ingredients.map((i) => [i.id, i]));

const recipes = rawRecipes.map((rec) => {
  const allFlags = new Set();
  for (const item of rec.items) {
    const ing = ingMap.get(item.ing);
    if (ing) ing.flags.forEach((f) => allFlags.add(f));
  }

  const hasMeat = allFlags.has('meat');
  const hasFish = allFlags.has('fish');
  const hasDairy = allFlags.has('dairy');
  const hasEgg = allFlags.has('egg');
  const hasHoney = allFlags.has('honey');
  const hasGluten = allFlags.has('gluten') || allFlags.has('gluten-trace');

  let cuisine = 'Internațională';
  if (rec.tags.includes('Tradițional')) cuisine = 'Românească';
  else if (rec.tags.includes('Mediteranean')) cuisine = 'Mediteraneană';
  else if (rec.tags.includes('Fitness')) cuisine = 'Fitness / Simplă';

  return {
    ...rec,
    cuisine,
    diet: {
      post: !hasMeat && !hasFish && !hasDairy && !hasEgg,
      vegetarian: !hasMeat && !hasFish,
      vegan: !hasMeat && !hasFish && !hasDairy && !hasEgg && !hasHoney,
      faraGluten: !hasGluten,
      faraLactoza: !hasDairy,
      faraOu: !hasEgg
    }
  };
});

const stores = [
  { id: 'lidl', label: 'Lidl' },
  { id: 'kaufland', label: 'Kaufland' },
  { id: 'carrefour', label: 'Carrefour' },
  { id: 'penny', label: 'Penny' },
  { id: 'mega_image', label: 'Mega Image' }
];

fs.writeFileSync(
  '/home/dorin/merinde-v2/data/ingredients.json',
  JSON.stringify({ asOf: '2026-12-30', currency: 'RON', stores, items: ingredients }, null, 2)
);

fs.writeFileSync(
  '/home/dorin/merinde-v2/data/recipes.json',
  JSON.stringify({ items: recipes }, null, 2)
);

const count = (fn) => recipes.filter(fn).length;
console.log(`Ingrediente extrase: ${ingredients.length}`);
console.log(`Retete extrase: ${recipes.length}`);
console.log(`- De post: ${count(r => r.diet.post)}`);
console.log(`- Vegetariene: ${count(r => r.diet.vegetarian)}`);
console.log(`- Vegane: ${count(r => r.diet.vegan)}`);
console.log(`- Fara gluten: ${count(r => r.diet.faraGluten)}`);
console.log(`- Fara lactoza: ${count(r => r.diet.faraLactoza)}`);
console.log(`- Fara ou: ${count(r => r.diet.faraOu)}`);
