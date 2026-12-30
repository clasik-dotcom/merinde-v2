(() => {
  'use strict';

  const STORAGE_KEY = 'merinde_v2_state';

  let DATA = {
    asOf: '2026-12-30',
    stores: [],
    ingredients: [],
    recipes: [],
    ingMap: new Map(),
    recipeMap: new Map()
  };

  let state = loadState();
  let modal = null; // { type: 'recipe'|'picker'|'price', ... }

  const DAYS_RO = ['Luni', 'Marți', 'Miercuri', 'Joi', 'Vineri', 'Sâmbătă', 'Duminică'];
  const SLOTS = ['Mic dejun', 'Prânz', 'Cină'];

  function defaultState() {
    return {
      tab: 'plan',
      theme: 'light',
      configOpen: true,
      config: {
        budget: 220,
        people: 2,
        days: 5,
        stores: ['lidl', 'kaufland'],
        prioritizeProtein: true,
        prioritizeFiber: false,
        cuisines: [],
        diet: {
          post: false,
          vegetarian: false,
          vegan: false,
          faraGluten: false,
          faraLactoza: false,
          faraOu: false
        },
        excludedIngredients: []
      },
      plan: [],
      pantry: {},
      pantrySeeded: false,
      checkedGrocery: {},
      priceReports: [],
      recipeSearch: '',
      recipeDietFilter: 'all'
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const def = defaultState();
      return {
        ...def,
        ...parsed,
        config: {
          ...def.config,
          ...(parsed.config || {}),
          diet: { ...def.config.diet, ...((parsed.config && parsed.config.diet) || {}) }
        }
      };
    } catch {
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {}
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function norm(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function fmtLei(v) {
    return `${Number(v || 0).toFixed(2).replace('.', ',')} lei`;
  }

  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function applyTheme() {
    document.documentElement.classList.toggle('dark', state.theme === 'dark');
  }

  function getStoreLabel(storeId) {
    const s = DATA.stores.find((x) => x.id === storeId);
    return s ? s.label : storeId;
  }

  function getBestPrice(ing) {
    const selected = state.config.stores.length ? state.config.stores : ['lidl'];
    let best = { storeId: selected[0], price: Infinity };
    for (const st of selected) {
      const p = ing.priceByStore && ing.priceByStore[st];
      if (typeof p === 'number' && p < best.price) {
        best = { storeId: st, price: p };
      }
    }
    if (!Number.isFinite(best.price)) {
      const fallbackEntry = Object.entries(ing.priceByStore || {})[0] || ['lidl', 10];
      best = { storeId: fallbackEntry[0], price: fallbackEntry[1] };
    }
    return best;
  }

  function computeRecipeMacros(recipe, people = state.config.people) {
    const scale = people / (recipe.servings || 1);
    let kcal = 0, p = 0, c = 0, f = 0, fiber = 0;
    for (const item of recipe.items) {
      const ing = DATA.ingMap.get(item.ing);
      if (!ing) continue;
      const grams = ing.unit === 'buc'
        ? item.qty * scale * (ing.gramsPerUnit || 55)
        : item.qty * scale;
      const factor = grams / 100;
      kcal += (ing.macrosPer100.kcal || 0) * factor;
      p += (ing.macrosPer100.p || 0) * factor;
      c += (ing.macrosPer100.c || 0) * factor;
      f += (ing.macrosPer100.f || 0) * factor;
      fiber += (ing.macrosPer100.fiber || 0) * factor;
    }
    const div = people || 1;
    return {
      kcal: Math.round(kcal / div),
      p: Math.round(p / div),
      c: Math.round(c / div),
      f: Math.round(f / div),
      fiber: Math.round(fiber / div)
    };
  }

  function computeRecipeProportionalCost(recipe, people = state.config.people) {
    const scale = people / (recipe.servings || 1);
    let sum = 0;
    for (const item of recipe.items) {
      const ing = DATA.ingMap.get(item.ing);
      if (!ing) continue;
      const best = getBestPrice(ing);
      sum += ((item.qty * scale) / (ing.packSize || 1)) * best.price;
    }
    return sum;
  }

  function isRecipeAllowed(recipe) {
    const d = state.config.diet;
    if (d.post && !recipe.diet.post) return false;
    if (d.vegetarian && !recipe.diet.vegetarian) return false;
    if (d.vegan && !recipe.diet.vegan) return false;
    if (d.faraGluten && !recipe.diet.faraGluten) return false;
    if (d.faraLactoza && !recipe.diet.faraLactoza) return false;
    if (d.faraOu && !recipe.diet.faraOu) return false;

    const ex = new Set(state.config.excludedIngredients);
    for (const item of recipe.items) {
      if (ex.has(item.ing)) return false;
    }
    return true;
  }

  function computeGroceryFromPlan(plan = state.plan) {
    const totals = new Map();
    const people = state.config.people || 1;

    for (const day of plan) {
      for (const slot of Object.keys(day.meals)) {
        const rec = DATA.recipeMap.get(day.meals[slot]);
        if (!rec) continue;
        const scale = people / (rec.servings || 1);
        for (const item of rec.items) {
          totals.set(item.ing, (totals.get(item.ing) || 0) + item.qty * scale);
        }
      }
    }

    const items = [];
    let totalCost = 0;

    for (const [ingId, rawNeeded] of totals.entries()) {
      const ing = DATA.ingMap.get(ingId);
      if (!ing) continue;
      const totalNeeded = Math.ceil(rawNeeded);
      const inPantry = Number(state.pantry[ingId] || 0);
      const netNeeded = Math.max(0, totalNeeded - inPantry);
      const packsToBuy = netNeeded > 0 ? Math.ceil(netNeeded / ing.packSize) : 0;
      const boughtQty = packsToBuy * ing.packSize;
      const leftover = Math.max(0, inPantry + boughtQty - totalNeeded);
      const best = getBestPrice(ing);
      const cost = packsToBuy * best.price;
      totalCost += cost;

      items.push({
        ing,
        totalNeeded,
        inPantry,
        netNeeded,
        packsToBuy,
        boughtQty,
        leftover,
        bestStoreId: best.storeId,
        bestStoreLabel: getStoreLabel(best.storeId),
        packPrice: best.price,
        cost
      });
    }

    items.sort((a, b) => {
      if ((a.packsToBuy > 0) !== (b.packsToBuy > 0)) return a.packsToBuy > 0 ? -1 : 1;
      return a.ing.category.localeCompare(b.ing.category, 'ro');
    });

    const budget = Number(state.config.budget) || 0;
    const targetBudget = budget * 0.88;
    return {
      items,
      toBuyCount: items.filter((i) => i.packsToBuy > 0).length,
      totalCost,
      targetBudget,
      remaining: budget - totalCost
    };
  }

  function computeDailyAverages(plan = state.plan) {
    if (!plan.length) return { kcal: 0, p: 0, fiber: 0 };
    let kcal = 0, p = 0, fiber = 0;
    for (const day of plan) {
      for (const slot of Object.keys(day.meals)) {
        const rec = DATA.recipeMap.get(day.meals[slot]);
        if (!rec) continue;
        const m = computeRecipeMacros(rec, state.config.people);
        kcal += m.kcal;
        p += m.p;
        fiber += m.fiber;
      }
    }
    return {
      kcal: Math.round(kcal / plan.length),
      p: Math.round(p / plan.length),
      fiber: Math.round(fiber / plan.length)
    };
  }

  function generateMenu() {
    const allowed = DATA.recipes.filter(isRecipeAllowed);
    if (!allowed.length) {
      toast('Nicio rețetă nu respectă toate filtrele alese.');
      return;
    }

    const bySlot = {};
    for (const slot of SLOTS) {
      const list = allowed.filter((r) => r.meal_type === slot);
      bySlot[slot] = list.length ? list : allowed;
    }

    const daysCount = Math.min(7, Math.max(1, Number(state.config.days) || 5));
    const preferredCuisines = new Set(state.config.cuisines);
    const usedIngredients = new Set(Object.keys(state.pantry).filter((k) => state.pantry[k] > 0));
    const recentIds = new Set();

    function scoreRecipe(rec) {
      const m = computeRecipeMacros(rec, state.config.people);
      const cost = computeRecipeProportionalCost(rec, state.config.people);
      let s = 20 - cost * 0.6;
      if (state.config.prioritizeProtein) s += m.p * 0.45;
      if (state.config.prioritizeFiber) s += m.fiber * 1.1;
      if (preferredCuisines.size && preferredCuisines.has(rec.cuisine)) s += 14;
      let reuse = 0;
      for (const it of rec.items) {
        if (usedIngredients.has(it.ing)) reuse++;
      }
      s += reuse * 2.5;
      if (recentIds.has(rec.id)) s -= 18;
      s += Math.random() * 6;
      return s;
    }

    const plan = [];
    for (let d = 0; d < daysCount; d++) {
      const meals = {};
      for (const slot of SLOTS) {
        const candidates = [...bySlot[slot]].sort((a, b) => scoreRecipe(b) - scoreRecipe(a));
        const pick = candidates[0];
        meals[slot] = pick.id;
        recentIds.add(pick.id);
        if (recentIds.size > 9) {
          const first = recentIds.values().next().value;
          recentIds.delete(first);
        }
        pick.items.forEach((it) => usedIngredients.add(it.ing));
      }
      plan.push({ dayIndex: d, dayLabel: DAYS_RO[d] || `Ziua ${d + 1}`, meals });
    }

    // Optimizare pentru încadrarea în buget (lăsând ~12% rezervă)
    const targetBudget = (Number(state.config.budget) || 200) * 0.88;
    for (let step = 0; step < 24; step++) {
      const current = computeGroceryFromPlan(plan);
      if (current.totalCost <= targetBudget) break;

      let bestSwap = null;
      let bestCost = current.totalCost;

      for (let d = 0; d < plan.length; d++) {
        for (const slot of SLOTS) {
          const currentId = plan[d].meals[slot];
          const cheapestCandidates = [...bySlot[slot]]
            .filter((r) => r.id !== currentId)
            .sort((a, b) => computeRecipeProportionalCost(a) - computeRecipeProportionalCost(b))
            .slice(0, 4);

          for (const cand of cheapestCandidates) {
            plan[d].meals[slot] = cand.id;
            const testCost = computeGroceryFromPlan(plan).totalCost;
            if (testCost < bestCost - 0.5) {
              bestCost = testCost;
              bestSwap = { d, slot, id: cand.id };
            }
            plan[d].meals[slot] = currentId;
          }
        }
      }

      if (!bestSwap) break;
      plan[bestSwap.d].meals[bestSwap.slot] = bestSwap.id;
    }

    state.plan = plan;
    state.checkedGrocery = {};
    state.configOpen = false;
    saveState();
    render();

    const finalG = computeGroceryFromPlan(plan);
    if (finalG.remaining >= 0) {
      toast(`Meniu generat! Cost ${fmtLei(finalG.totalCost)} · Rămân ${fmtLei(finalG.remaining)} rezervă.`);
    } else {
      toast(`Cea mai economică variantă găsită costă ${fmtLei(finalG.totalCost)}.`);
    }
  }

  function renderNav(grocery) {
    const tabs = [
      { id: 'plan', ico: '📅', label: 'Plan' },
      { id: 'grocery', ico: '🛒', label: 'Listă', badge: grocery.toBuyCount },
      { id: 'pantry', ico: '🏠', label: 'Cămară' },
      { id: 'recipes', ico: '🍲', label: 'Rețete' }
    ];

    const html = tabs.map((t) => `
      <button type="button" class="nav-item ${state.tab === t.id ? 'active' : ''}" data-tab="${t.id}">
        <span class="nav-ico">${t.ico}</span>
        <span>${t.label}</span>
        ${t.badge ? `<span class="nav-badge">${t.badge}</span>` : ''}
      </button>
    `).join('');

    document.getElementById('bottom-nav').innerHTML = html;
    document.getElementById('desktop-nav').innerHTML = html;
  }

  function renderPlanTab(grocery, macros) {
    const c = state.config;
    const cuisinesList = ['Românească', 'Mediteraneană', 'Internațională', 'Fitness / Simplă'];
    const dietItems = [
      { key: 'post', label: 'De post' },
      { key: 'vegetarian', label: 'Vegetarian' },
      { key: 'vegan', label: 'Vegan' },
      { key: 'faraGluten', label: 'Fără gluten' },
      { key: 'faraLactoza', label: 'Fără lactoză' },
      { key: 'faraOu', label: 'Fără ou' }
    ];

    const configCard = `
      <section class="card">
        <details ${state.configOpen ? 'open' : ''} id="config-details">
          <summary>
            <span>⚙️ Buget, magazine &amp; preferințe</span>
            <span class="small muted">${c.budget} lei · ${c.people} pers · ${c.days} zile</span>
          </summary>

          <div style="margin-top:12px;">
            <div class="grid-3" style="margin-bottom:12px;">
              <div class="field">
                <label for="inp-budget">Buget (lei)</label>
                <input id="inp-budget" class="input" type="number" min="30" step="10" value="${c.budget}" />
              </div>
              <div class="field">
                <label for="inp-people">Persoane</label>
                <input id="inp-people" class="input" type="number" min="1" max="10" value="${c.people}" />
              </div>
              <div class="field">
                <label for="inp-days">Zile</label>
                <input id="inp-days" class="input" type="number" min="1" max="7" value="${c.days}" />
              </div>
            </div>

            <div class="field" style="margin-bottom:12px;">
              <label>🏪 Alege magazinele (ia cel mai bun preț)</label>
              <div class="chips">
                ${DATA.stores.map((s) => `
                  <button type="button" class="chip ${c.stores.includes(s.id) ? 'active' : ''}" data-store="${s.id}">
                    ${c.stores.includes(s.id) ? '✓ ' : ''}${esc(s.label)}
                  </button>
                `).join('')}
              </div>
            </div>

            <div class="field" style="margin-bottom:12px;">
              <label>🎯 Ce contează pentru tine</label>
              <div class="chips">
                <button type="button" class="chip ${c.prioritizeProtein ? 'active' : ''}" data-pref="prioritizeProtein">💪 Proteine</button>
                <button type="button" class="chip ${c.prioritizeFiber ? 'active' : ''}" data-pref="prioritizeFiber">🌾 Fibre</button>
                ${cuisinesList.map((cu) => `
                  <button type="button" class="chip ${c.cuisines.includes(cu) ? 'active' : ''}" data-cuisine="${esc(cu)}">
                    ${esc(cu)}
                  </button>
                `).join('')}
              </div>
            </div>

            <div class="field" style="margin-bottom:12px;">
              <label>🌱 Regim &amp; alergeni</label>
              <div class="chips">
                ${dietItems.map((d) => `
                  <button type="button" class="chip ${c.diet[d.key] ? 'active' : ''}" data-diet="${d.key}">
                    ${c.diet[d.key] ? '✓ ' : ''}${d.label}
                  </button>
                `).join('')}
              </div>
              <div class="tiny muted" style="margin-top:6px;">
                ⚠️ La alergii severe, verifică întotdeauna eticheta produsului în magazin.
              </div>
            </div>

            <details style="margin-bottom:14px;">
              <summary class="small muted">🚫 Ce nu mănânci (${c.excludedIngredients.length} excluse)</summary>
              <div class="chips" style="margin-top:8px;">
                ${DATA.ingredients.map((ing) => `
                  <button type="button" class="chip ${c.excludedIngredients.includes(ing.id) ? 'active' : ''}" data-exclude="${ing.id}">
                    ${c.excludedIngredients.includes(ing.id) ? '✕ ' : ''}${esc(ing.name)}
                  </button>
                `).join('')}
              </div>
            </details>

            <button type="button" id="btn-generate" class="btn btn-primary btn-block">
              🍲 Generează meniul și lista
            </button>
          </div>
        </details>
      </section>
    `;

    if (!state.plan.length) {
      return `
        ${configCard}
        <div class="notice">
          Apasă <strong>„Generează meniul și lista”</strong>. Aplicația lasă automat ~12% din buget liber pentru gustări și diferențe la casă și ține cont de ce ai deja în cămară.
        </div>
      `;
    }

    const remColor = grocery.remaining >= 0 ? 'var(--positive)' : 'var(--negative)';
    const kpiHtml = `
      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-label">Cost estimat coș</div>
          <div class="kpi-val">${fmtLei(grocery.totalCost)}</div>
          <div class="kpi-sub">din ${fmtLei(c.budget)} buget</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Rezervă gustări / casă</div>
          <div class="kpi-val" style="color:${remColor}">${fmtLei(grocery.remaining)}</div>
          <div class="kpi-sub">${grocery.remaining >= 0 ? 'Sub buget' : 'Peste buget'}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Medie / zi · pers</div>
          <div class="kpi-val">${macros.kcal} kcal</div>
          <div class="kpi-sub">💪 ${macros.p}g prot · 🌾 ${macros.fiber}g fibre</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">De cumpărat</div>
          <div class="kpi-val">${grocery.toBuyCount} prod.</div>
          <div class="kpi-sub">Prețuri din ${esc(DATA.asOf)}</div>
        </div>
      </div>
    `;

    const daysHtml = state.plan.map((day, dIdx) => `
      <div class="day-card">
        <div class="day-head">
          <span>${esc(day.dayLabel)}</span>
          <span class="tiny muted">${c.people} ${c.people === 1 ? 'porție' : 'porții'} / masă</span>
        </div>
        ${Object.entries(day.meals).map(([slot, recId]) => {
          const rec = DATA.recipeMap.get(recId);
          if (!rec) return '';
          const m = computeRecipeMacros(rec, c.people);
          return `
            <div class="meal-row">
              <div style="min-width:0; flex:1;">
                <div class="meal-slot">${esc(slot)} · ${rec.prep_min} min</div>
                <div class="meal-title" data-open-recipe="${rec.id}">${esc(rec.title)}</div>
                <div class="tiny muted">${m.kcal} kcal · ${m.p}g prot · ${m.fiber}g fibre</div>
              </div>
              <button type="button" class="btn btn-sm" data-swap-day="${dIdx}" data-swap-slot="${esc(slot)}">
                ↻ Schimbă
              </button>
            </div>
          `;
        }).join('')}
      </div>
    `).join('');

    return `${configCard}${kpiHtml}${daysHtml}`;
  }

  function renderGroceryTab(grocery) {
    if (!state.plan.length) {
      return `
        <div class="card">
          <div class="card-title">🛒 Lista de cumpărături</div>
          <p class="muted small">Generează mai întâi un meniu din tab-ul <strong>Plan</strong> ca să primești lista calculată pe pachete.</p>
          <button type="button" class="btn btn-primary" data-tab="plan">Mergi la Plan</button>
        </div>
      `;
    }

    const toBuy = grocery.items.filter((i) => i.packsToBuy > 0);
    const coveredByPantry = grocery.items.filter((i) => i.packsToBuy === 0);

    return `
      <div class="card">
        <div class="card-title">
          <span>🛒 Listă cumpărături (${toBuy.length})</span>
          <span class="small" style="color:var(--accent)">${fmtLei(grocery.totalCost)}</span>
        </div>
        <div class="tiny muted" style="margin-bottom:10px;">
          Prețuri orientative (data: <strong>${esc(DATA.asOf)}</strong>). Apasă pe un preț dacă vezi altceva la raft.
        </div>

        ${toBuy.map((it) => {
          const checked = !!state.checkedGrocery[it.ing.id];
          return `
            <div class="grocery-row ${checked ? 'checked' : ''}">
              <div style="display:flex; gap:10px; align-items:flex-start; flex:1; min-width:0;">
                <input type="checkbox" class="check-box" data-check-ing="${it.ing.id}" ${checked ? 'checked' : ''} />
                <div>
                  <div style="font-weight:600; font-size:0.92rem;">
                    ${esc(it.ing.name)} · <strong>${it.packsToBuy}×${it.ing.packSize}${it.ing.packUnit}</strong>
                  </div>
                  <div class="tiny muted">
                    Necesar rețete: ${it.totalNeeded}${it.ing.unit}
                    ${it.inPantry ? ` · ai în cămară ${it.inPantry}${it.ing.unit}` : ''}
                    ${it.leftover ? ` · rămân ${it.leftover}${it.ing.unit}` : ''}
                  </div>
                  <div class="tiny" style="color:var(--accent); font-weight:600;">
                    Cel mai bun preț: ${esc(it.bestStoreLabel)}
                  </div>
                </div>
              </div>
              <button type="button" class="price-pill" data-report-price="${it.ing.id}" data-store="${it.bestStoreId}">
                ${fmtLei(it.cost)} ✎
              </button>
            </div>
          `;
        }).join('')}

        ${toBuy.length ? `
          <div style="margin-top:14px;">
            <button type="button" id="btn-commit-pantry" class="btn btn-primary btn-block">
              🏠 Am cumpărat — mută resturile în cămară
            </button>
          </div>
        ` : `<p class="small muted">Tot necesarul este deja acoperit din cămara ta!</p>`}
      </div>

      ${coveredByPantry.length ? `
        <div class="card">
          <div class="card-title">✓ Ai deja în cămară (${coveredByPantry.length})</div>
          <div class="small muted">
            ${coveredByPantry.map((it) => `${esc(it.ing.name)} (${it.inPantry}${it.ing.unit})`).join(' · ')}
          </div>
        </div>
      ` : ''}
    `;
  }

  function renderPantryTab() {
    const activeCount = Object.values(state.pantry).filter((v) => v > 0).length;
    return `
      <div class="card">
        <div class="card-title">
          <span>🏠 Cămara mea (${activeCount} produse)</span>
          <button type="button" id="btn-clear-pantry" class="btn btn-sm">Golește</button>
        </div>
        <p class="tiny muted" style="margin-top:0;">
          Ține minte ce ai în casă ca să nu cumperi de două ori. Bifează rapid un produs sau ajustează cantitatea.
        </p>

        ${DATA.ingredients.map((ing) => {
          const qty = Number(state.pantry[ing.id] || 0);
          return `
            <div class="grocery-row" style="align-items:center;">
              <div style="display:flex; gap:10px; align-items:center; flex:1;">
                <input type="checkbox" class="check-box" data-pantry-toggle="${ing.id}" ${qty > 0 ? 'checked' : ''} />
                <div>
                  <div style="font-weight:600; font-size:0.9rem;">${esc(ing.name)}</div>
                  <div class="tiny muted">${esc(ing.category)} · pachet ${ing.packSize}${ing.packUnit}</div>
                </div>
              </div>
              <div style="display:flex; align-items:center; gap:6px;">
                <button type="button" class="btn btn-sm" data-pantry-step="${ing.id}" data-delta="-${Math.max(1, Math.round(ing.packSize / 4))}">−</button>
                <span style="min-width:56px; text-align:center; font-weight:700; font-size:0.85rem;">${qty}${ing.unit}</span>
                <button type="button" class="btn btn-sm" data-pantry-step="${ing.id}" data-delta="${Math.max(1, Math.round(ing.packSize / 4))}">+</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function getFilteredRecipesForBrowse() {
    const q = norm(state.recipeSearch);
    const f = state.recipeDietFilter;
    return DATA.recipes.filter((r) => {
      if (f !== 'all' && (!r.diet || !r.diet[f])) return false;
      if (q && !norm(r.title).includes(q) && !norm(r.cuisine).includes(q)) return false;
      return true;
    });
  }

  function renderRecipesListHtml() {
    const list = getFilteredRecipesForBrowse();
    if (!list.length) return `<div class="card small muted">Nicio rețetă găsită.</div>`;
    return list.map((rec) => {
      const m = computeRecipeMacros(rec, 1);
      const badges = [];
      if (rec.diet.post) badges.push('Post');
      else if (rec.diet.vegetarian) badges.push('Vegetarian');
      if (rec.diet.faraGluten) badges.push('Fără gluten');
      return `
        <div class="day-card" style="cursor:pointer;" data-open-recipe="${rec.id}">
          <div style="display:flex; justify-content:space-between; gap:8px; align-items:flex-start;">
            <div>
              <div class="meal-slot">${esc(rec.meal_type)} · ${esc(rec.cuisine)} · ${rec.prep_min} min</div>
              <div style="font-weight:700; font-size:0.96rem; margin:3px 0;">${esc(rec.title)}</div>
              <div class="tiny muted">1 porție: ${m.kcal} kcal · 💪 ${m.p}g · 🌾 ${m.fiber}g</div>
            </div>
            <span class="btn btn-sm">Vezi</span>
          </div>
          ${badges.length ? `<div class="tiny muted" style="margin-top:6px;">${badges.join(' · ')}</div>` : ''}
        </div>
      `;
    }).join('');
  }

  function renderRecipesTab() {
    const filters = [
      { id: 'all', label: 'Toate' },
      { id: 'post', label: 'Post' },
      { id: 'vegetarian', label: 'Vegetarian' },
      { id: 'vegan', label: 'Vegan' },
      { id: 'faraGluten', label: 'Fără gluten' },
      { id: 'faraLactoza', label: 'Fără lactoză' },
      { id: 'faraOu', label: 'Fără ou' }
    ];
    return `
      <div class="card">
        <div class="card-title">🍲 Rețete (${DATA.recipes.length})</div>
        <input id="inp-recipe-search" class="input" type="search" placeholder="Caută rețetă sau bucătărie..." value="${esc(state.recipeSearch)}" style="margin-bottom:10px;" />
        <div class="chips">
          ${filters.map((f) => `
            <button type="button" class="chip ${state.recipeDietFilter === f.id ? 'active' : ''}" data-rec-filter="${f.id}">
              ${f.label}
            </button>
          `).join('')}
        </div>
      </div>
      <div id="recipes-list">${renderRecipesListHtml()}</div>
    `;
  }

  function renderModal() {
    const root = document.getElementById('modal-root');
    if (!modal) {
      root.innerHTML = '';
      return;
    }

    if (modal.type === 'recipe') {
      const rec = DATA.recipeMap.get(modal.recipeId);
      if (!rec) { modal = null; root.innerHTML = ''; return; }
      const scale = (state.config.people || 1) / (rec.servings || 1);
      const m = computeRecipeMacros(rec, state.config.people);
      root.innerHTML = `
        <div class="modal-backdrop" data-close-modal="1">
          <div class="modal-sheet">
            <div class="card-title">
              <span>${esc(rec.title)}</span>
              <button type="button" class="btn btn-sm" data-close-modal="1">✕</button>
            </div>
            <div class="small muted" style="margin-bottom:10px;">
              ${esc(rec.meal_type)} · ${rec.prep_min} min · ${state.config.people} porții (${m.kcal} kcal, ${m.p}g prot, ${m.fiber}g fibre / porție)
            </div>
            <div style="font-weight:700; font-size:0.88rem; margin-bottom:6px;">Ingrediente:</div>
            <ul style="margin:0 0 12px; padding-left:18px; font-size:0.88rem;">
              ${rec.items.map((it) => {
                const ing = DATA.ingMap.get(it.ing);
                const q = Math.round(it.qty * scale * 10) / 10;
                return `<li>${esc(ing ? ing.name : it.ing)} — <strong>${q} ${esc(ing ? ing.unit : '')}</strong></li>`;
              }).join('')}
            </ul>
            <div style="font-weight:700; font-size:0.88rem; margin-bottom:6px;">Mod de preparare:</div>
            <ol style="margin:0; padding-left:18px; font-size:0.88rem; line-height:1.45;">
              ${rec.steps.map((st) => `<li style="margin-bottom:4px;">${esc(st)}</li>`).join('')}
            </ol>
          </div>
        </div>
      `;
      return;
    }

    if (modal.type === 'picker') {
      const { dayIdx, slot } = modal;
      const currentId = state.plan[dayIdx]?.meals[slot];
      const candidates = DATA.recipes
        .filter((r) => r.meal_type === slot && isRecipeAllowed(r) && r.id !== currentId);
      const list = candidates.length ? candidates : DATA.recipes.filter((r) => isRecipeAllowed(r) && r.id !== currentId);

      root.innerHTML = `
        <div class="modal-backdrop" data-close-modal="1">
          <div class="modal-sheet">
            <div class="card-title">
              <span>Schimbă: ${esc(slot)} (${esc(state.plan[dayIdx]?.dayLabel || '')})</span>
              <button type="button" class="btn btn-sm" data-close-modal="1">✕</button>
            </div>
            ${list.slice(0, 20).map((r) => {
              const m = computeRecipeMacros(r, state.config.people);
              const approxCost = computeRecipeProportionalCost(r, state.config.people);
              return `
                <div class="meal-row">
                  <div>
                    <div style="font-weight:600; font-size:0.9rem;">${esc(r.title)}</div>
                    <div class="tiny muted">${r.prep_min} min · ~${fmtLei(approxCost)} · ${m.kcal} kcal · ${m.p}g prot</div>
                  </div>
                  <button type="button" class="btn btn-primary btn-sm" data-pick-recipe="${r.id}">Alege</button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
      return;
    }

    if (modal.type === 'price') {
      const ing = DATA.ingMap.get(modal.ingId);
      if (!ing) { modal = null; root.innerHTML = ''; return; }
      const curPrice = ing.priceByStore[modal.storeId] ?? 0;
      root.innerHTML = `
        <div class="modal-backdrop" data-close-modal="1">
          <div class="modal-sheet">
            <div class="card-title">
              <span>Propune alt preț la raft</span>
              <button type="button" class="btn btn-sm" data-close-modal="1">✕</button>
            </div>
            <p class="small muted" style="margin-top:0;">
              <strong>${esc(ing.name)}</strong> (${ing.packSize}${ing.packUnit}) la <strong>${esc(getStoreLabel(modal.storeId))}</strong>.<br/>
              Preț afișat (${esc(DATA.asOf)}): <strong>${fmtLei(curPrice)}</strong>
            </p>
            <div class="field" style="margin-bottom:12px;">
              <label for="inp-new-price">Prețul văzut de tine (lei)</label>
              <input id="inp-new-price" class="input" type="number" step="0.1" min="0.5" value="${curPrice}" />
            </div>
            <button type="button" id="btn-submit-price" class="btn btn-primary btn-block">
              Trimite propunerea
            </button>
          </div>
        </div>
      `;
    }
  }

  function render() {
    applyTheme();
    const grocery = computeGroceryFromPlan();
    const macros = computeDailyAverages();
    renderNav(grocery);

    const main = document.getElementById('main-content');
    if (state.tab === 'plan') main.innerHTML = renderPlanTab(grocery, macros);
    else if (state.tab === 'grocery') main.innerHTML = renderGroceryTab(grocery);
    else if (state.tab === 'pantry') main.innerHTML = renderPantryTab();
    else main.innerHTML = renderRecipesTab();

    renderModal();
  }

  function bindGlobalEvents() {
    document.getElementById('theme-toggle').addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      saveState();
      applyTheme();
    });

    document.body.addEventListener('click', (e) => {
      const target = e.target.closest('[data-tab], [data-store], [data-pref], [data-cuisine], [data-diet], [data-exclude], #btn-generate, [data-open-recipe], [data-swap-day], [data-close-modal], [data-pick-recipe], [data-report-price], #btn-submit-price, #btn-commit-pantry, #btn-clear-pantry, [data-pantry-step], [data-rec-filter]');
      if (!target) return;

      if (target.dataset.tab) {
        state.tab = target.dataset.tab;
        saveState();
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      if (target.dataset.store) {
        const st = target.dataset.store;
        const arr = state.config.stores;
        if (arr.includes(st)) {
          if (arr.length === 1) { toast('Păstrează măcar un magazin.'); return; }
          state.config.stores = arr.filter((x) => x !== st);
        } else {
          state.config.stores = [...arr, st];
        }
        saveState(); render(); return;
      }

      if (target.dataset.pref) {
        const k = target.dataset.pref;
        state.config[k] = !state.config[k];
        saveState(); render(); return;
      }

      if (target.dataset.cuisine) {
        const cu = target.dataset.cuisine;
        const arr = state.config.cuisines;
        state.config.cuisines = arr.includes(cu) ? arr.filter((x) => x !== cu) : [...arr, cu];
        saveState(); render(); return;
      }

      if (target.dataset.diet) {
        const d = target.dataset.diet;
        state.config.diet[d] = !state.config.diet[d];
        saveState(); render(); return;
      }

      if (target.dataset.exclude) {
        const id = target.dataset.exclude;
        const arr = state.config.excludedIngredients;
        state.config.excludedIngredients = arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];
        saveState(); render(); return;
      }

      if (target.id === 'btn-generate') {
        generateMenu();
        return;
      }

      if (target.dataset.openRecipe) {
        modal = { type: 'recipe', recipeId: target.dataset.openRecipe };
        renderModal(); return;
      }

      if (target.dataset.swapDay !== undefined) {
        modal = { type: 'picker', dayIdx: Number(target.dataset.swapDay), slot: target.dataset.swapSlot };
        renderModal(); return;
      }

      if (target.dataset.pickRecipe && modal?.type === 'picker') {
        state.plan[modal.dayIdx].meals[modal.slot] = target.dataset.pickRecipe;
        modal = null;
        saveState(); render();
        toast('Rețetă schimbată și listă actualizată!');
        return;
      }

      if (target.dataset.reportPrice) {
        modal = { type: 'price', ingId: target.dataset.reportPrice, storeId: target.dataset.store };
        renderModal(); return;
      }

      if (target.id === 'btn-submit-price' && modal?.type === 'price') {
        const val = Number(document.getElementById('inp-new-price')?.value);
        if (!val || val <= 0) { toast('Introdu un preț valid.'); return; }
        const ing = DATA.ingMap.get(modal.ingId);
        if (ing) {
          state.priceReports.push({ id: ing.id, store: modal.storeId, newPrice: val, date: new Date().toISOString() });
          ing.priceByStore[modal.storeId] = val;
        }
        modal = null;
        saveState(); render();
        toast('Preț actualizat local! (În curând se trimite și către comunitate)');
        return;
      }

      if (target.id === 'btn-commit-pantry') {
        const g = computeGroceryFromPlan();
        for (const it of g.items) {
          if (it.leftover > 0) state.pantry[it.ing.id] = Math.round(it.leftover);
          else delete state.pantry[it.ing.id];
        }
        state.checkedGrocery = {};
        saveState(); render();
        toast('Resturile au fost salvate în cămara ta!');
        return;
      }

      if (target.id === 'btn-clear-pantry') {
        state.pantry = {};
        saveState(); render();
        toast('Cămara a fost golită.');
        return;
      }

      if (target.dataset.pantryStep) {
        const id = target.dataset.pantryStep;
        const delta = Number(target.dataset.delta);
        const next = Math.max(0, (Number(state.pantry[id]) || 0) + delta);
        if (next === 0) delete state.pantry[id];
        else state.pantry[id] = next;
        saveState(); render(); return;
      }

      if (target.dataset.recFilter) {
        state.recipeDietFilter = target.dataset.recFilter;
        saveState(); render(); return;
      }

      if (target.dataset.closeModal && (e.target === target || target.tagName === 'BUTTON')) {
        modal = null;
        renderModal();
      }
    });

    document.body.addEventListener('change', (e) => {
      const el = e.target;
      if (el.id === 'inp-budget') { state.config.budget = Math.max(30, Number(el.value) || 200); saveState(); render(); }
      else if (el.id === 'inp-people') { state.config.people = Math.min(10, Math.max(1, Number(el.value) || 2)); saveState(); render(); }
      else if (el.id === 'inp-days') { state.config.days = Math.min(7, Math.max(1, Number(el.value) || 5)); saveState(); render(); }
      else if (el.dataset.checkIng) {
        state.checkedGrocery[el.dataset.checkIng] = el.checked;
        saveState(); render();
      } else if (el.dataset.pantryToggle) {
        const id = el.dataset.pantryToggle;
        const ing = DATA.ingMap.get(id);
        if (el.checked && ing) state.pantry[id] = Math.max(1, Math.round(ing.packSize / 2));
        else delete state.pantry[id];
        saveState(); render();
      }
    });

    document.body.addEventListener('input', (e) => {
      if (e.target.id === 'inp-recipe-search') {
        state.recipeSearch = e.target.value;
        saveState();
        const listEl = document.getElementById('recipes-list');
        if (listEl) listEl.innerHTML = renderRecipesListHtml();
      }
    });

    document.body.addEventListener('toggle', (e) => {
      if (e.target.id === 'config-details') {
        state.configOpen = e.target.open;
        saveState();
      }
    }, true);
  }

  function updateOnlineStatus() {
    const el = document.getElementById('status-line');
    if (!el) return;
    el.textContent = navigator.onLine
      ? 'Fără cont · Offline gata'
      : 'Mod Offline · Funcționează normal';
  }

  async function init() {
    applyTheme();
    bindGlobalEvents();
    updateOnlineStatus();
    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    const [ingRes, recRes] = await Promise.all([
      fetch('./data/ingredients.json'),
      fetch('./data/recipes.json')
    ]);
    const ingData = await ingRes.json();
    const recData = await recRes.json();

    DATA.asOf = ingData.asOf || '2026-12-30';
    DATA.stores = ingData.stores || [];
    DATA.ingredients = ingData.items || [];
    DATA.recipes = recData.items || [];
    DATA.ingMap = new Map(DATA.ingredients.map((i) => [i.id, i]));
    DATA.recipeMap = new Map(DATA.recipes.map((r) => [r.id, r]));

    if (!state.pantrySeeded) {
      for (const ing of DATA.ingredients) {
        if (ing.pantryDefault) {
          state.pantry[ing.id] = Math.max(1, Math.round(ing.packSize / 2));
        }
      }
      state.pantrySeeded = true;
      saveState();
    }

    render();
  }

  init().catch((err) => {
    console.error(err);
    document.getElementById('main-content').innerHTML =
      `<div class="card">Eroare la încărcarea datelor: ${esc(err.message)}</div>`;
  });
})();
