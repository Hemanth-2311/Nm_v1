import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const htmlPath = path.resolve(process.cwd(), 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const startMarker = '// === PURE_LOGIC_START ===';
const endMarker = '// === PURE_LOGIC_END ===';
const startIdx = html.indexOf(startMarker);
const endIdx = html.indexOf(endMarker);

assert.ok(startIdx !== -1 && endIdx !== -1 && endIdx > startIdx, 'PURE_LOGIC markers must exist in index.html');

const logicSource = html.slice(startIdx + startMarker.length, endIdx);
const sandbox: Record<string, unknown> = { Math, Number, String, Array, Object, Set, Date, JSON, isNaN, isFinite };
vm.createContext(sandbox);
vm.runInContext(
  logicSource +
    '\n;globalThis.__api = { SEED_FOODS, GOAL_META, CUISINE_META, GROCERY_CATEGORIES, DAYS_OF_WEEK, escapeHtml, safeJsonParse, convertHeightToCm, cmToFtIn, convertWeightToKg, kgToLbs, normalizeMacroSplit, calculateTargets, isFoodAllowedForDiet, isFoodAllowedForCuisine, matchesMacroPriority, getPer100, getNutritionForGrams, formatWeight, formatPortionLabel, computeDayTotals, generateMealPlanDay, findSmartSwaps, aggregateGroceryList, analyzeWeightTrend, calculateStreak, buildTextSummary };',
  sandbox
);

const api = sandbox.__api as any;

test('seed database has >= 75 IFCT-anchored foods with valid per100 macros and unique IDs', () => {
  assert.ok(api.SEED_FOODS.length >= 75, `Expected >= 75 foods, got ${api.SEED_FOODS.length}`);
  const ids = new Set<string>();
  for (const f of api.SEED_FOODS) {
    assert.ok(!ids.has(f.id), `Duplicate food id: ${f.id}`);
    ids.add(f.id);
    assert.ok(typeof f.name === 'string' && f.name.length > 0);
    assert.ok(f.per100 && f.per100.kcal >= 0 && f.per100.protein >= 0 && f.per100.carbs >= 0 && f.per100.fats >= 0 && f.per100.fiber >= 0);
    assert.ok(f.unitGrams > 0, `Food ${f.id} must have positive unitGrams`);
    assert.ok(Array.isArray(f.tags) && f.tags.length > 0);
    assert.ok(api.GROCERY_CATEGORIES.includes(f.group), `Food ${f.id} has invalid grocery group ${f.group}`);
  }
});

test('standard South Indian household serving weights match specification', () => {
  const byId = Object.fromEntries(api.SEED_FOODS.map((f: any) => [f.id, f]));
  assert.equal(byId.idli.unitGrams, 40);
  assert.equal(byId.plain_dosa.unitGrams, 80);
  assert.equal(byId.masala_dosa.unitGrams, 180);
  assert.equal(byId.pesarattu.unitGrams, 90);
  assert.equal(byId.ragi_dosa.unitGrams, 85);
  assert.equal(byId.white_rice.unitGrams, 150);
  assert.equal(byId.arachuvitta_sambar.unitGrams, 150);
  assert.equal(byId.tomato_rasam.unitGrams, 150);
  assert.equal(byId.curd.unitGrams, 150);
  assert.equal(byId.chapati.unitGrams, 35);
  assert.equal(byId.ragi_mudde.unitGrams, 150);
  assert.equal(byId.coconut_chutney.unitGrams, 15);
  assert.equal(byId.desi_ghee.unitGrams, 5);
  assert.equal(byId.boiled_egg.unitGrams, 50);
  assert.equal(byId.egg_white.unitGrams, 33);
  assert.equal(byId.buttermilk.unitGrams, 200);
});

test('getNutritionForGrams calculates exact (per100 * grams) / 100 to 1 decimal place', () => {
  const byId = Object.fromEntries(api.SEED_FOODS.map((f: any) => [f.id, f]));
  const twoIdlis = api.getNutritionForGrams(byId.idli, 80);
  assert.equal(twoIdlis.grams, 80);
  assert.equal(twoIdlis.units, 2);
  assert.equal(twoIdlis.kcal, 116);
  assert.equal(twoIdlis.protein, 3.2);
  assert.equal(api.formatPortionLabel(byId.idli, 80), '2 Idli (medium) (80g)');
  assert.equal(api.formatWeight(1500, false), '1.5kg');
  assert.equal(api.formatWeight(200, true), '200ml');
});

test('escapeHtml neutralizes XSS vectors and safeJsonParse handles malformed JSON', () => {
  const clean = api.escapeHtml(`<script>alert("x")</script><img src=x onerror='y'>&`);
  assert.equal(clean.includes('<'), false);
  assert.equal(clean.includes('&lt;script&gt;'), true);
  assert.deepEqual(api.safeJsonParse('{bad json', { ok: false }), { ok: false });
  assert.deepEqual(api.safeJsonParse('{"kcal":2000}', {}), { kcal: 2000 });
});

test('calculateTargets supports Low-GI South Indian goal, Mifflin-St Jeor, fiber, and water', () => {
  assert.ok(api.GOAL_META.low_gi_si);
  const t = api.calculateTargets({
    age: 30, sex: 'male', heightUnit: 'cm', heightCm: 175, weightUnit: 'kg', weightValue: 70, targetWeightValue: 70,
    activity: 'moderate', goal: 'low_gi_si', diet: 'vegetarian', cuisineFocus: 'south_indian', useManualMacros: false,
  });
  assert.equal(t.bmr, 1649);
  assert.ok(t.fiberG >= 25 && t.fiberG <= 38);
  assert.equal(t.macroPct.protein + t.macroPct.carbs + t.macroPct.fats, 100);
});

test('normalizeMacroSplit keeps total exactly 100% and unit conversions round-trip', () => {
  const res = api.normalizeMacroSplit({ protein: 45, carbs: 42, fats: 28 }, 'protein');
  assert.equal(res.protein + res.carbs + res.fats, 100);
  assert.ok(Math.abs(api.convertWeightToKg(154.3, 'lbs') - 70) < 0.2);
  assert.equal(api.cmToFtIn(175.3).ft, 5);
});

test('isFoodAllowedForDiet enforces dietary restrictions accurately', () => {
  const byId = Object.fromEntries(api.SEED_FOODS.map((f: any) => [f.id, f]));
  assert.equal(api.isFoodAllowedForDiet(byId.andhra_chicken, 'vegetarian'), false);
  assert.equal(api.isFoodAllowedForDiet(byId.boiled_egg, 'vegetarian'), false);
  assert.equal(api.isFoodAllowedForDiet(byId.boiled_egg, 'eggetarian'), true);
  assert.equal(api.isFoodAllowedForDiet(byId.paneer_raw, 'vegan'), false);
  assert.equal(api.isFoodAllowedForDiet(byId.pesarattu, 'vegan'), true);
  assert.equal(api.isFoodAllowedForDiet(byId.masala_dosa, 'jain'), false);
  assert.equal(api.isFoodAllowedForDiet(byId.chapati, 'gf_df'), false);
  assert.equal(api.isFoodAllowedForDiet(byId.ragi_dosa, 'gf_df'), true);
});

test('generateMealPlanDay builds 6 South Indian slots honoring diet and Low-GI goal', () => {
  const targets = { calories: 2000, proteinG: 120, carbsG: 210, fatsG: 65, fiberG: 28, waterMl: 2700 };
  const byId = Object.fromEntries(api.SEED_FOODS.map((f: any) => [f.id, f]));
  for (const diet of ['vegetarian', 'vegan', 'jain', 'eggetarian', 'omnivore']) {
    const day = api.generateMealPlanDay(api.SEED_FOODS, targets, diet, 'low_gi_si', 'south_indian', 5);
    assert.equal(day.slots.length, 6);
    for (const slot of day.slots) {
      for (const it of slot.items) {
        assert.equal(api.isFoodAllowedForDiet(byId[it.foodId], diet), true, `Invalid food ${it.foodId} for ${diet}`);
        assert.ok(it.grams > 0);
      }
    }
    const totals = api.computeDayTotals(day, byId);
    assert.ok(totals.kcal > 1100 && totals.kcal < 2800, `Unexpected kcal ${totals.kcal} for ${diet}`);
  }
});

test('findSmartSwaps suggests culturally matching calorie-balanced alternatives', () => {
  const byId = Object.fromEntries(api.SEED_FOODS.map((f: any) => [f.id, f]));
  const swaps = api.findSmartSwaps(byId.white_rice, api.SEED_FOODS, 'vegetarian', 'south_indian', 150, 6);
  assert.equal(swaps.length, 6);
  for (const s of swaps) {
    assert.notEqual(s.food.id, 'white_rice');
    assert.ok(s.suggestedGrams > 0);
    assert.equal(api.isFoodAllowedForDiet(s.food, 'vegetarian'), true);
  }
});

test('aggregateGroceryList groups exact weights across 5 South Indian categories', () => {
  const byId = Object.fromEntries(api.SEED_FOODS.map((f: any) => [f.id, f]));
  assert.deepEqual(Array.from(api.GROCERY_CATEGORIES), [
    'Grains & Millets',
    'Dals & Pulses',
    'Vegetables & Greens',
    'Dairy & Eggs/Meat',
    'Nuts & Condiments',
  ]);
  const singlePlan = {
    mode: 'single',
    templateDay: {
      slots: [
        { id: 's1', name: 'Breakfast', items: [{ id: 'i1', foodId: 'idli', grams: 120 }, { id: 'i2', foodId: 'drumstick_sambar', grams: 150 }] },
        { id: 's2', name: 'Snack', items: [{ id: 'i3', foodId: 'buttermilk', grams: 200 }, { id: 'i4', foodId: 'coconut_chutney', grams: 30 }] },
      ],
    },
  };
  const grocery = api.aggregateGroceryList(singlePlan, byId);
  assert.equal(grocery['Grains & Millets'][0].totalGrams, 840);
  assert.equal(grocery['Dals & Pulses'][0].totalGrams, 1050);
  assert.equal(grocery['Dairy & Eggs/Meat'][0].totalGrams, 1400);
  assert.equal(grocery['Nuts & Condiments'][0].totalGrams, 210);
});

test('analyzeWeightTrend and calculateStreak behave cleanly', () => {
  const plateau = api.analyzeWeightTrend(
    [{ date: '2026-12-01', weightKg: 75.0 }, { date: '2026-12-15', weightKg: 75.0 }],
    2000,
    'moderate_loss'
  );
  assert.equal(plateau.status, 'adjust');
  assert.equal(
    api.calculateStreak({ '2026-12-28': { loggedKcal: 1950 }, '2026-12-29': { loggedKcal: 2050 }, '2026-12-30': { loggedKcal: 1980 } }, 2000, '2026-12-30'),
    3
  );
});
