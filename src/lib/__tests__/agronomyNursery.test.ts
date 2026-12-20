import { describe, expect, it } from 'vitest';
import {
  ageOn, available, checkInput, checkObservation, checkTreatment, compare, concentration, doseInLabelUnit, efficacy, germination, inProductUnit, nextCode, readiness,
  sowingPlan, summarize, treatmentAmount, uniformity, varietyTag, type Input, type Lot, type Observation, type ProductInfo, type Transplant, type Treatment,
} from '../agronomy/nursery';
import { NURSERY } from '../agronomy/nurseryServer';
import { parseWorkbook, SHEETS, workbook, cropFromName } from '../agronomy/nurserySheets';
import { readXLSXSheets, writeXLSX } from '../agronomy/sheets';

const lot = (o: Partial<Lot> = {}): Lot => ({ id: 'L1', code: 'PEP-2026-C001-ANI001', crop: 'tomato', variety: 'Anita F1', sown_on: '2026-11-17', seeds_sown: 1000, germinated: 547, germination_counted_on: '2026-11-27', seed_cost: 25_000, target_ready_on: null, target_leaves: null, status: 'active', ...o });
const obs = (day: string, alive: number, dead: number, o: Partial<Observation> = {}): Observation => ({ id: day, observed_on: day, alive, dead_cumulative: dead, affected: null, height_cm: null, true_leaves: null, vigor: null, root_score: null, ...o });
const prod = (o: Partial<ProductInfo> = {}): ProductInfo => ({ id: 'P', name: 'Fongi', kind: 'phyto', unit: 'L', density: null, price: 10_000, crops: ['tomato'], label_checked: true, dose_min: 100, dose_max: 200, dose_unit: 'mL/hL', max_applications: 2, min_interval_days: 7, ...o });
const trt = (day: string, o: Partial<Treatment> = {}): Treatment => ({ id: day, code: 'TRT-2026-001', treated_on: day, reason: 'curative', product_id: 'P', product_name: 'Fongi', category: 'fungicide', dose: 1.5, dose_unit: 'mL/L', volume_l: 5, ...o });
const TODAY = '2026-12-20';

describe('dictionary formulas', () => {
  it('germination rate and not germinated, as in the dictionary example', () => {
    const g = germination(1000, 547);
    expect(g.rate).toBeCloseTo(54.7, 9); expect(g.notGerminated).toBe(453);
    expect(germination(1000, null)).toEqual({ rate: null, notGerminated: null });
  });
  it('days since sowing: 17/11 to 16/12 is 29', () => { expect(ageOn('2026-11-17', '2026-12-16')).toBe(29); expect(ageOn('2026-11-17', '2026-11-17')).toBe(0); });
  it('total concentration: (5 g + 5 g) / 5 L = 2 g/L', () => {
    expect(concentration({ water_l: 5, fertilizers: [{ name: 'Nitrate', product_id: null, quantity: 5, unit: 'g' }, { name: 'NPK', product_id: null, quantity: 5, unit: 'g' }] }, new Map()).gL).toBeCloseTo(2, 9);
  });
  it('liquid fertilizers use the density, or say the figure is incomplete', () => {
    const p = new Map([['F', prod({ id: 'F', kind: 'fertilizer', density: 1.3 })]]);
    expect(concentration({ water_l: 10, fertilizers: [{ name: 'Liq', product_id: 'F', quantity: 10, unit: 'mL' }] }, p).gL).toBeCloseTo(1.3, 9);
    expect(concentration({ water_l: 10, fertilizers: [{ name: 'Liq', product_id: null, quantity: 10, unit: 'mL' }, { name: 'S', product_id: null, quantity: 5, unit: 'g' }] }, new Map())).toEqual({ gL: 0.5, partial: true });
  });
  it('uniformity: mean and coefficient of variation', () => {
    const u = uniformity([8, 10, 12])!;
    expect(u.mean).toBe(10); expect(u.cv).toBeCloseTo(20, 9);
    expect(uniformity([])).toBeNull();
  });
});

describe('quantities and labels', () => {
  it('treatment amount from a dose per litre, per 10 L or in total', () => {
    expect(treatmentAmount({ dose: 2, dose_unit: 'mL/L', volume_l: 5 })).toEqual({ amount: 10, unit: 'mL' });
    expect(treatmentAmount({ dose: 20, dose_unit: 'g/10L', volume_l: 5 })).toEqual({ amount: 10, unit: 'g' });
    expect(treatmentAmount({ dose: 7, dose_unit: 'g', volume_l: null })).toEqual({ amount: 7, unit: 'g' });
    expect(treatmentAmount({ dose: 2, dose_unit: 'mL/L', volume_l: null })).toBeNull();
  });
  it('converts to the register unit, with density when the state differs', () => {
    expect(inProductUnit(500, 'g', { unit: 'kg', density: null })).toBe(0.5);
    expect(inProductUnit(500, 'mL', { unit: 'L', density: null })).toBe(0.5);
    expect(inProductUnit(1300, 'g', { unit: 'L', density: 1.3 })).toBeCloseTo(1, 9);
    expect(inProductUnit(1000, 'mL', { unit: 'kg', density: null })).toBeNull();
  });
  it('compares a nursery dose with the label per hectolitre', () => {
    expect(doseInLabelUnit(2, 'mL/L', 'mL/hL')).toBe(200);
    expect(doseInLabelUnit(2, 'mL/L', 'L/hL')).toBeCloseTo(0.2, 9);
    expect(doseInLabelUnit(20, 'g/10L', 'g/hL')).toBe(200);
    expect(doseInLabelUnit(2, 'mL/L', 'kg/hL')).toBeNull();
    expect(doseInLabelUnit(2, 'mL/L', 'L/ha')).toBeNull();
    expect(doseInLabelUnit(2, 'mL', 'mL/hL')).toBeNull();
  });
  it('warns about label overdose, interval, number of applications and crop', () => {
    const past = [trt('2026-12-01', { id: 'a' }), trt('2026-12-10', { id: 'b' })];
    const w = checkTreatment(lot(), trt('2026-12-14', { dose: 3 }), prod(), past, TODAY).warnings.map((x) => x.en).join(' | ');
    expect(w).toMatch(/above the label: 300 mL\/hL/); expect(w).toMatch(/allows 2/); expect(w).toMatch(/Only 4 day/);
    expect(checkTreatment(lot({ crop: 'pepper' }), trt('2026-12-14'), prod(), [], TODAY).warnings.map((x) => x.en)).toContain('Crop not on the product label.');
    expect(checkTreatment(lot(), trt('2026-12-14'), prod(), [], TODAY)).toEqual({ errors: [], warnings: [] });
  });
  it('refuses impossible treatments only', () => {
    expect(checkTreatment(lot(), trt('2026-11-10', { product_id: null }), null, [], TODAY).errors).toHaveLength(1);
    expect(checkTreatment(lot(), trt('2026-12-14'), null, [], TODAY).errors[0].en).toMatch(/not found in the register/);
    expect(checkTreatment(lot(), trt('2026-12-14', { volume_l: null, product_id: null }), null, [], TODAY).errors[0].en).toMatch(/spray volume/);
  });
});

describe('observation checks', () => {
  const prev = [obs('2026-12-01', 530, 10), obs('2026-12-10', 520, 20)];
  it('accepts a consistent count', () => { expect(checkObservation(lot(), obs('2026-12-16', 510, 30), prev, [], TODAY).errors).toEqual([]); });
  it('refuses a cumulative dead count that goes down', () => { expect(checkObservation(lot(), obs('2026-12-16', 520, 15), prev, [], TODAY).errors[0].en).toMatch(/cannot go down/); });
  it('refuses a count above the next observation', () => { expect(checkObservation(lot(), obs('2026-12-05', 525, 25), prev, [], TODAY).errors[0].en).toMatch(/next observation/); });
  it('refuses more plants than germinated, counting transplants', () => {
    expect(checkObservation(lot(), obs('2026-12-16', 540, 20), prev, [], TODAY).errors[0].en).toMatch(/exceed the germinated/);
    const t: Transplant[] = [{ transplanted_on: '2026-12-12', plants: 300, plot_id: 'x', cycle_id: null }];
    expect(checkObservation(lot(), obs('2026-12-16', 220, 25), prev, t, TODAY).errors).toEqual([]);
    expect(checkObservation(lot(), obs('2026-12-16', 520, 25), prev, t, TODAY).errors[0].en).toMatch(/\+ transplanted/);
  });
  it('refuses more affected than alive, dates before sowing or in the future', () => {
    expect(checkObservation(lot(), obs('2026-12-16', 10, 30, { affected: 11 }), prev, [], TODAY).errors.map((e) => e.en)).toContain('More affected plants than living plants.');
    expect(checkObservation(lot(), obs('2026-11-01', 0, 0), [], [], TODAY).errors[0].en).toMatch(/before the sowing/);
    expect(checkObservation(lot(), obs('2026-12-21', 500, 30), prev, [], TODAY).errors[0].en).toMatch(/future/);
  });
  it('ignores the observation being edited', () => { expect(checkObservation(lot(), obs('2026-12-10', 520, 18, { id: '2026-12-10' }), prev, [], TODAY).errors).toEqual([]); });
  it('warns about plants missing from the count', () => { expect(checkObservation(lot(), obs('2026-12-16', 500, 30), prev, [], TODAY).warnings[0].en).toMatch(/17 germinated plant/); });
});

describe('input checks', () => {
  const i = (o: Partial<Input>): Input => ({ applied_on: '2026-12-16', kind: 'fertigation', water_l: 5, fertilizers: [{ name: 'NPK', product_id: null, quantity: 5, unit: 'g' }], ph: 6.2, ec: 1.3, ...o });
  it('accepts the dictionary example', () => { expect(checkInput(lot(), i({}), new Map(), TODAY)).toEqual({ errors: [], warnings: [] }); });
  it('keeps the types apart', () => {
    expect(checkInput(lot(), i({ kind: 'irrigation' }), new Map(), TODAY).errors[0].en).toMatch(/no fertilizer/);
    expect(checkInput(lot(), i({ water_l: null }), new Map(), TODAY).errors[0].en).toMatch(/water volume and at least one/);
    expect(checkInput(lot(), i({ kind: 'fertilizer', fertilizers: [] }), new Map(), TODAY).errors[0].en).toMatch(/at least one fertilizer/);
  });
  it('warns about pH, EC and strong solutions', () => {
    const w = checkInput(lot(), i({ ph: 7.5, ec: 3.2, fertilizers: [{ name: 'NPK', product_id: null, quantity: 20, unit: 'g' }] }), new Map(), TODAY).warnings.map((x) => x.en).join(' | ');
    expect(w).toMatch(/pH 7.5/); expect(w).toMatch(/EC 3.2/); expect(w).toMatch(/4 g\/L/);
  });
});

describe('transplants, efficacy and readiness', () => {
  it('plants available after an observation and the transplants since', () => {
    const o = [obs('2026-12-10', 520, 20)], t: Transplant[] = [{ id: 't1', transplanted_on: '2026-12-12', plants: 300, plot_id: 'x', cycle_id: null }];
    expect(available(lot(), o, t, '2026-12-15')).toBe(220);
    expect(available(lot(), o, t, '2026-12-15', 't1')).toBe(520);
    expect(available(lot(), [], [], '2026-12-15')).toBe(547);
    expect(available(lot({ germinated: null }), [], [], '2026-12-15')).toBeNull();
  });
  it('efficacy of a treatment from affected plants before and after', () => {
    const o = [obs('2026-12-08', 500, 10, { affected: 50 }), obs('2026-12-15', 495, 15, { affected: 10 })];
    const e = efficacy({ treated_on: '2026-12-09' }, o);
    expect(e.verdict).toBe('better'); expect(e.before!.pct).toBe(10); expect(e.reductionPct!).toBeCloseTo(100 * (10 - 1000 / 495) / 10, 6);
    expect(efficacy({ treated_on: '2026-12-09' }, [obs('2026-12-08', 500, 10, { affected: 5 }), obs('2026-12-15', 495, 15, { affected: 40 })]).verdict).toBe('worse');
    expect(efficacy({ treated_on: '2026-12-09' }, o.slice(0, 1)).verdict).toBe('unknown');
  });
  it('ready only when age, leaves and a recent visit agree', () => {
    const good = [obs('2026-12-10', 520, 20, { true_leaves: 3, height_cm: 9 }), obs('2026-12-18', 515, 25, { true_leaves: 4.5, height_cm: 14, vigor: 4, root_score: 4, affected: 5 })];
    const r = readiness(lot(), good, TODAY);
    expect(r.targetDay).toBe(25); expect(r.targetLeaves).toBe(4); expect(r.ready).toBe(true); expect(r.score).toBe(1);
    expect(readiness(lot(), good, '2026-12-25').ready).toBe(false); // last visit 7 days old
    expect(readiness(lot(), [good[0]], '2026-12-13').ready).toBe(false);
    expect(readiness(lot({ target_leaves: 6 }), good, TODAY).forecast).toBe('2026-12-26'); // 1.5 leaf to go at 0.1875 leaf/day → 8 days after 18/12
  });
});

describe('lot summary', () => {
  it('survival counts transplanted plants, cost is per plant produced', () => {
    const o = [obs('2026-12-10', 520, 20, { affected: 26 })], t: Transplant[] = [{ transplanted_on: '2026-12-15', plants: 500, plot_id: 'x', cycle_id: null }];
    const ins: Input[] = [{ applied_on: '2026-12-01', kind: 'fertigation', water_l: 10, fertilizers: [{ name: 'NPK', product_id: 'N', quantity: 1000, unit: 'g' }], ph: null, ec: null }];
    const s = summarize(lot(), o, ins, [], t, new Map([['N', prod({ id: 'N', kind: 'fertilizer', unit: 'kg', price: 1000 })]]), TODAY);
    expect(s.survivalPct).toBeCloseTo((100 * 520) / 547, 9); expect(s.transplanted).toBe(500); expect(s.remaining).toBe(20);
    expect(s.cost.total).toBe(26_000); expect(s.cost.perPlant).toBeCloseTo(26_000 / 520, 9); expect(s.affectedPct).toBe(5);
    expect(s.waterL).toBe(10); expect(s.fertilizerG).toBe(1000);
  });
  it('flags germination below the certified minimum and missing visits', () => {
    const a = summarize(lot(), [], [], [], [], new Map(), TODAY).alerts.map((x) => x.text.en).join(' | ');
    expect(a).toMatch(/Germination 54.7 %: below the certified seed minimum \(75 %\)/); expect(a).toMatch(/No observation since sowing/);
  });
  it('flags a mortality jump and old plants', () => {
    const o = [obs('2026-12-01', 530, 10), obs('2026-12-05', 480, 60)];
    const s = summarize(lot({ sown_on: '2026-10-01', germinated: 547 }), o, [], [], [], new Map(), '2026-12-05');
    expect(s.alerts.map((x) => x.text.en).join(' | ')).toMatch(/50 plants died/); expect(s.phase).toBe('overdue');
  });
});

describe('planning, codes and comparison', () => {
  it('seeds to sow and sowing date', () => {
    expect(sowingPlan({ plants: 1000, germinationPct: 80, survivalPct: 90, safetyPct: 10, transplantOn: '2027-01-30', nurseryDays: 30 })).toEqual({ seeds: 1528, sowOn: '2026-12-31', germinationPct: 80, survivalPct: 90, plantsExpected: 1100 });
    expect(sowingPlan({ plants: 1000, germinationPct: 100, survivalPct: 100, safetyPct: 0, transplantOn: null, nurseryDays: null })!.seeds).toBe(1000);
    expect(sowingPlan({ plants: 1000, germinationPct: 0, survivalPct: 90, safetyPct: 10, transplantOn: null, nurseryDays: null })).toBeNull();
  });
  it('next code in a series and variety tag', () => {
    expect(nextCode('PEP-2026-C001-ANI', ['PEP-2026-C001-ANI001', 'pep-2026-c001-ani003', 'PEP-2026-C001-COB009'])).toBe('PEP-2026-C001-ANI004');
    expect(nextCode('TRT-2026-', [])).toBe('TRT-2026-001');
    expect(varietyTag('Anita F1')).toBe('ANI'); expect(varietyTag('Cœur de bœuf')).toBe('CUR'); expect(varietyTag('F1')).toBe('FXX');
  });
  it('groups lots by variety', () => {
    const s = (g: number | null) => ({ ...summarize(lot({ germinated: g }), [], [], [], [], new Map(), TODAY) });
    const groups = compare([{ lot: lot({ variety: 'A', germinated: 900 }), summary: s(900), daysInNursery: 30, yieldTha: 50 }, { lot: lot({ variety: 'A', germinated: 700 }), summary: s(700), daysInNursery: 32, yieldTha: null }, { lot: lot({ variety: 'B' }), summary: s(547), daysInNursery: null, yieldTha: null }], 'variety');
    expect(groups.map((g) => g.key)).toEqual(['A', 'B']); expect(groups[0].germination).toBe(80); expect(groups[0].days).toBe(31); expect(groups[0].yieldTha).toBe(50);
  });
});

describe('what the API accepts', () => {
  it('lot, observation and input shapes', () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect(NURSERY.lot.safeParse({ campaign_id: id, crop: 'tomato', variety: 'Anita', sown_on: '2026-11-17', seeds_sown: 1000 }).success).toBe(true);
    expect(NURSERY.lot.safeParse({ campaign_id: id, crop: 'tomato', variety: 'Anita', sown_on: '2026-11-17', seeds_sown: 10.5 }).success).toBe(false);
    expect(NURSERY.observation.safeParse({ client_id: 'nursery:obs:abc123', lot_id: id, observed_on: '2026-12-16', alive: 520, dead_cumulative: 27, vigor: 6 }).success).toBe(false);
    expect(NURSERY.input.safeParse({ client_id: 'nursery:in:abc123', lot_id: id, applied_on: '2026-12-16', kind: 'fertigation', water_l: 5, fertilizers: [{ name: 'NPK', quantity: 5, unit: 'kg' }] }).success).toBe(false);
    expect(NURSERY.treatment.safeParse({ client_id: 'nursery:trt:abc123', lot_id: id, treated_on: '2026-12-16', reason: 'curative', product_name: 'X', category: 'fungicide', dose: 2, dose_unit: 'mL/L', volume_l: 5, method: 'spray' }).success).toBe(true);
  });
});

describe('workbook', () => {
  it('uses the exact sheet and column names of the template', () => {
    expect(SHEETS.sowing.head).toEqual(['Campagne', 'ID_lot', 'Culture', 'Variété', 'Date_semis', 'Graines_semées', 'Plants_germés', 'Non_germés', 'Taux_de_germination en %', 'Substrat', 'Destination', 'Origine_semences', 'Observations_initiales']);
    expect(SHEETS.treatment.head).toContain('Volume (L)');
    expect(cropFromName('Tomate')).toBe('tomato'); expect(cropFromName('piment')).toBe('pepper'); expect(cropFromName('Banane')).toBe('banana'); expect(cropFromName('xyz')).toBeNull();
  });
  it('reads back what it writes, and the template as filled by hand', async () => {
    const book = workbook({
      products: new Map(),
      lots: [{ ...lot(), campaign: 'PEP-2026-C001', substrate: 'Fibre de coco', destination: 'Serre 1', seed_origin: 'Fournisseur', initial_notes: 'Plaques alvéolées', seed_lot: 'A12', seed_treatment: null, container: 'Plaque 104', seed_cost: 25000, target_ready_on: null, target_leaves: null }],
      observations: [{ lot: lot().code, sown_on: '2026-11-17', observed_on: '2026-12-16', alive: 520, dead_cumulative: 27, affected: 12, symptoms: 'Flétrissement', height_cm: 8.5, heights: [8, 9], true_leaves: 3.2, vigor: 4, notes: 'Croissance hétérogène', stem_mm: null, root_score: 3, temp_min: null, temp_max: null, rh_pct: null, moisture: 'good' }],
      inputs: [{ lot: lot().code, applied_on: '2026-12-16', kind: 'fertigation', water_l: 5, fertilizers: [{ name: 'Nitrate', product_id: null, quantity: 5, unit: 'g' }, { name: 'NPK', product_id: null, quantity: 5, unit: 'g' }], ph: 6.2, ec: 1.3, method: 'manual', notes: null }],
      treatments: [{ lot: lot().code, code: 'TRT-2026-001', treated_on: '2026-12-16', reason: 'curative', product_name: 'Produit', active_ingredient: 'Matière', category: 'fungicide', dose: 2, dose_unit: 'mL/L', volume_l: 5, method: 'spray', target: null, operator: null, notes: null, warnings: [] }],
      transplants: [],
    });
    expect(book[0].rows[1].slice(7, 9)).toEqual([453, 54.7]);
    expect(book[1].rows[1][2]).toBe(29); expect(book[2].rows[1][8]).toBe(2);
    const p = parseWorkbook(await readXLSXSheets(writeXLSX(book)), null);
    expect(p.problems).toEqual([]);
    expect(p.lots[0]).toMatchObject({ campaign: 'PEP-2026-C001', code: lot().code, crop: 'tomato', variety: 'Anita F1', sown_on: '2026-11-17', seeds_sown: 1000, germinated: 547, seed_lot: 'A12', seed_cost: 25000 });
    expect(p.observations[0]).toMatchObject({ observed_on: '2026-12-16', alive: 520, dead_cumulative: 27, affected: 12, height_cm: 8.5, heights: [8, 9], true_leaves: 3.2, vigor: 4, root_score: 3 });
    expect(p.inputs[0]).toMatchObject({ kind: 'fertigation', water_l: 5, ph: 6.2, ec: 1.3, method: 'manual', fertilizers: [{ name: 'Nitrate', quantity: 5, unit: 'g' }, { name: 'NPK', quantity: 5, unit: 'g' }] });
    expect(p.treatments[0]).toMatchObject({ code: 'TRT-2026-001', reason: 'curative', category: 'fungicide', dose: 2, dose_unit: 'mL/L', volume_l: 5, method: 'spray' });
    // The hand-filled template has no dose unit column: the user picks one, else the row waits.
    const bare = [{ name: 'Traitement', rows: [['ID_traitement', 'Date_traitement', 'ID_lot', 'Motif', 'Nom_commercial_produit', 'Matière_active', 'Catégorie_produit', 'Dose_appliquée', 'Volume (L)', 'Méthode_application'], ['', '16/12/2026', 'L1', 'Curatif', 'X', '', 'fongicide', '2', '5', 'pulvérisateur']] }];
    expect(parseWorkbook(bare, null).problems[0].en).toMatch(/dose unit/);
    expect(parseWorkbook(bare, 'g/L').treatments[0]).toMatchObject({ treated_on: '2026-12-16', method: 'spray', dose_unit: 'g/L', code: null });
    // Rows with only a campaign and a lot code (as in the template) are reported, not imported.
    expect(parseWorkbook([{ name: 'Sémis', rows: [[...SHEETS.sowing.head], ['PEP-2026-C002', 'PEP-2026-C001-ANI002']] }], null).problems[0].en).toMatch(/no crop, variety or date/);
  });
});
