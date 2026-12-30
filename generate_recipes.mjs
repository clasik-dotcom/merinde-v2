import fs from 'node:fs';

const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) {
  console.error('EROARE: Seteaza intai cheia cu: export GEMINI_API_KEY="cheia_ta"');
  process.exit(1);
}

const batchesRequested = Math.max(1, Number(process.argv[2]) || 9);
const TARGET_TOTAL = 405;
const ingData = JSON.parse(fs.readFileSync('/home/dorin/merinde-v2/data/ingredients.json', 'utf8'));
const recFile = '/home/dorin/merinde-v2/data/recipes.json';
const recData = JSON.parse(fs.readFileSync(recFile, 'utf8'));

const ingMap = new Map(ingData.items.map((i) => [i.id, i]));
const ingListText = ingData.items.map((i) => `${i.id} (${i.name}, ${i.unit})`).join('; ');

const THEMES = [
  'rețete de POST și VEGANE românești și mediteraneene (ciorbe, tocănițe, paste/linte/năut/tofu/vinete, mic dejun fără lactate/ouă)',
  'rețete TRADIȚIONALE românești economice pentru familie (ciorbe, supe, mâncăruri gătite, cuptor)',
  'rețete FĂRĂ GLUTEN, FĂRĂ LACTOZĂ și FĂRĂ OU, gustoase și sățioase (orez, cartofi, hrișcă, quinoa, paste-fara-gluten, mălai, legume, carne, pește, tofu)',
  'rețete bogate în PROTEINE și FIBRE, rapide sub 25 de minute (fitness, boluri, salate calde, mic dejunuri)',
  'rețete MEDITERANEENE și INTERNAȚIONALE (paste, pește, curcan, lipii, curry, wok cu sos-soia/tofu)',
  'GUSTĂRI sănătoase, mic dejunuri dulci/sărate și cine ușoare de 15 minute'
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

async function getAvailableModels() {
  const preferred = ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-helium'];
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${API_KEY}`);
    if (res.ok) {
      const json = await res.json();
      const avail = (json.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => m.name.replace('models/', ''));
      const picked = preferred.filter((p) => avail.includes(p));
      const extras = avail.filter((n) => n.includes('flash') && !n.includes('image') && !n.includes('audio') && !picked.includes(n));
      return [...picked, ...extras].slice(0, 4);
    }
  } catch {}
  return ['gemini-3.5-flash-lite', 'gemini-2.5-flash'];
}

function computeDiet(items) {
  const flags = new Set();
  for (const it of items) {
    const ing = ingMap.get(it.ing);
    if (ing && Array.isArray(ing.flags)) ing.flags.forEach((f) => flags.add(f));
  }
  const hasMeat = flags.has('meat'), hasFish = flags.has('fish');
  const hasDairy = flags.has('dairy'), hasEgg = flags.has('egg');
  const hasHoney = flags.has('honey');
  const hasGluten = flags.has('gluten') || flags.has('gluten-trace');
  return {
    post: !hasMeat && !hasFish && !hasDairy && !hasEgg,
    vegetarian: !hasMeat && !hasFish,
    vegan: !hasMeat && !hasFish && !hasDairy && !hasEgg && !hasHoney,
    faraGluten: !hasGluten,
    faraLactoza: !hasDairy,
    faraOu: !hasEgg
  };
}

const models = await getAvailableModels();
console.log('Modele disponibile:', models.join(', '));

let nextNum = recData.items.length + 1;
const existingTitles = new Set(recData.items.map((r) => norm(r.title)));

for (let b = 0; b < batchesRequested; b++) {
  if (recData.items.length >= TARGET_TOTAL) {
    console.log(`Am atins tinta de ${TARGET_TOTAL} retete!`);
    break;
  }

  const theme = THEMES[b % THEMES.length];
  const sampleTitles = recData.items.slice(-30).map((r) => r.title).join(' | ');
  const prompt = `Ești un bucătar și nutriționist român. Generează EXACT 20 de rețete originale, practice și economice în limba română, pe tema: ${theme}.
Reguli stricte:
1. Folosește EXCLUSIV id-uri de ingrediente din această listă:
${ingListText}
2. Cantitățile (qty) trebuie să fie realiste pentru numărul de porții (servings 1-4), în unitatea ingredientului (g, ml sau buc). Sarea, piperul și apa se pun doar în pași.
3. Împarte echilibrat între "Mic dejun", "Prânz", "Cină" și "Gustare".
4. "cuisine" trebuie să fie una dintre: "Românească", "Mediteraneană", "Internațională", "Fitness / Simplă".
5. Nu repeta aceste titluri: ${sampleTitles}
6. Răspunde DOAR cu un JSON array valid:
[{"title":"...", "meal_type":"Prânz", "prep_min":25, "servings":2, "cuisine":"Românească", "tags":["Buget"], "items":[{"ing":"cartofi","qty":500}], "steps":["Pas 1...","Pas 2..."]}]`;

  console.log(`\nLot ${b + 1}/${batchesRequested}: ${theme.slice(0, 50)}...`);

  let rawText = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const model = models[attempt % models.length];
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.9, responseMimeType: 'application/json' }
      })
    });

    if (res.ok) {
      const payload = await res.json();
      rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || null;
      if (rawText) break;
    } else if (res.status === 503 || res.status === 429) {
      console.log(`  (${model} aglomerat ${res.status}, reincerc peste 4s...)`);
      await sleep(4000);
    } else {
      console.error(`  Eroare (${model} ${res.status})`);
      break;
    }
  }

  if (!rawText) continue;

  let list;
  try {
    list = JSON.parse(rawText);
    if (!Array.isArray(list) && Array.isArray(list.recipes)) list = list.recipes;
  } catch {
    console.log('  JSON incomplet, trec la urmatorul lot.');
    continue;
  }

  let added = 0;
  for (const r of list) {
    if (!r || !r.title || !Array.isArray(r.items) || !Array.isArray(r.steps) || !r.steps.length) continue;
    if (existingTitles.has(norm(r.title))) continue;
    const validItems = r.items.filter((it) => it && ingMap.has(it.ing) && Number(it.qty) > 0)
      .map((it) => ({ ing: it.ing, qty: Math.round(Number(it.qty) * 10) / 10 }));
    if (validItems.length < 2) continue;

    const mealType = ['Mic dejun', 'Prânz', 'Cină', 'Gustare'].includes(r.meal_type) ? r.meal_type : 'Prânz';
    const cuisine = ['Românească', 'Mediteraneană', 'Internațională', 'Fitness / Simplă'].includes(r.cuisine) ? r.cuisine : 'Internațională';

    const cleanRecipe = {
      id: `r${String(nextNum++).padStart(3, '0')}`,
      title: r.title.trim(),
      meal_type: mealType,
      prep_min: Math.max(5, Math.min(120, Math.round(Number(r.prep_min) || 25))),
      servings: Math.max(1, Math.min(6, Math.round(Number(r.servings) || 2))),
      cuisine,
      tags: Array.isArray(r.tags) ? r.tags.slice(0, 3) : [],
      items: validItems,
      steps: r.steps.map((s) => String(s).trim()).filter(Boolean),
      diet: computeDiet(validItems)
    };
    recData.items.push(cleanRecipe);
    existingTitles.add(norm(cleanRecipe.title));
    added++;
  }

  fs.writeFileSync(recFile, JSON.stringify(recData, null, 2));
  console.log(`+ ${added} retete adaugate. Total acum: ${recData.items.length}`);
}

const c = (fn) => recData.items.filter(fn).length;
console.log('\n=== SUMAR FINAL ===');
console.log(`Total retete: ${recData.items.length}`);
console.log(`De post: ${c(r => r.diet.post)} | Vegane: ${c(r => r.diet.vegan)} | Vegetariene: ${c(r => r.diet.vegetarian)}`);
console.log(`Fara gluten: ${c(r => r.diet.faraGluten)} | Fara lactoza: ${c(r => r.diet.faraLactoza)} | Fara ou: ${c(r => r.diet.faraOu)}`);
