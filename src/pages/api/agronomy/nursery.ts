export const prerender = false;

/**
 * Nursery (pépinière).
 * GET    ?lot_id=     → one lot with every row, its summary and photo diagnoses
 * GET    ?cycle_id=   → the nursery lots a crop cycle came from (traceability)
 * GET    [?project_id=][&full=1] → campaigns and lots with their summaries (full: every row too)
 * POST   { kind: campaign|lot|observation|input|treatment|transplant, … }
 *        (an input's own type goes in input_kind: irrigation, fertigation, fertilizer, other)
 * PUT    { kind, id, …changed fields }
 * DELETE { kind, id }
 *
 * Roles: viewer reads; collector records lots and field rows and edits or
 * deletes their own; data_engineer (and admins) can do everything.
 * Rows with a client_id are idempotent, for the offline queue and imports.
 */

import type { APIRoute } from 'astro';
import { requireAgronomy, json } from '../../../lib/staff';
import { firstIssue } from '../../../lib/agronomy/schemas';
import { readId, todayIso } from '../../../lib/agronomy/plantingApi';
import { recalculatePlot } from '../../../lib/agronomy/records';
import { seasonSummary } from '../../../lib/agronomy/season';
import { daysBetween, type Message } from '../../../lib/agronomy/dosing';
import { available, checkInput, checkObservation, checkTreatment, nextCode, uniformity, varietyTag } from '../../../lib/agronomy/nursery';
import { all, checkLotEdit, loadLots, loadProducts, NURSERY, summaryOf, TABLE, type Kind, type LotRow } from '../../../lib/agronomy/nurseryServer';

type Auth = Extract<Awaited<ReturnType<typeof requireAgronomy>>, { ok: true }>;
const KINDS = Object.keys(NURSERY) as Kind[];
const kindOf = (v: unknown): Kind | null => (typeof v === 'string' && (KINDS as string[]).includes(v) ? (v as Kind) : null);
const refused = (errors: Message[]) => json({ error: errors[0].en, issues: errors }, 422);
const notFound = () => json({ error: 'Not found' }, 404);

function nurseryError(e: any, where: string): Response {
  if (['42P01', 'PGRST205', 'PGRST204', '42703'].includes(e?.code)) return json({ error: 'The nursery section is not installed yet (migration 20261220000000).' }, 503);
  if (e?.code === '23505') return json({ error: 'This code is already used' }, 409);
  if (e?.code === '23503' || e?.code === '23001') return json({ error: 'Other data still depends on this item. Delete or move that data first.' }, 409);
  if (e?.code === '23514') return json({ error: 'A value is not allowed (check the dates and counts)' }, 400);
  console.error(`[agronomy nursery ${where}]`, e);
  return json({ error: 'Internal server error' }, 500);
}

// ── Reading ───────────────────────────────────────────────────────────────
export const GET: APIRoute = async ({ request, url }) => {
  const auth = await requireAgronomy(request);
  if (!auth.ok) return auth.response;
  const q = url.searchParams, today = todayIso(), db = auth.supabase;
  for (const k of ['lot_id', 'cycle_id', 'project_id']) if (q.get(k) && !readId(q.get(k))) return json({ error: `${k} is not valid` }, 400);
  try {
    const products = await loadProducts(db);
    const productList = [...products.values()].map(({ id, name, kind, unit, density, price, active, active_status }) => ({ id, name, kind, unit, density, price, active, active_status }));

    if (q.get('lot_id')) {
      const { data: lot, error } = await db.from(TABLE.lot).select('*').eq('id', q.get('lot_id')!).maybeSingle();
      if (error) throw error;
      if (!lot) return notFound();
      const [[d], { data: campaign, error: ce }, { data: diagnoses, error: de }] = await Promise.all([
        loadLots(db, [lot]), db.from(TABLE.campaign).select('*').eq('id', lot.campaign_id).single(),
        db.from('agro_diagnoses').select('id, created_at, status, final_diagnosis, result, photos, symptoms').eq('lot_id', lot.id).order('created_at', { ascending: false }).limit(50),
      ]);
      if (ce) throw ce;
      if (de) throw de;
      return json({ today, campaign, ...d, diagnoses: diagnoses ?? [], summary: summaryOf(d, products, today), products: productList });
    }

    if (q.get('cycle_id')) {
      const tps = await all<any>(() => db.from(TABLE.transplant).select('*').eq('cycle_id', q.get('cycle_id')!).order('transplanted_on').order('id'));
      if (!tps.length) return json({ origins: [] });
      const lots = await all<LotRow>(() => db.from(TABLE.lot).select('*').in('id', [...new Set(tps.map((t) => t.lot_id))]).order('id'));
      const data = await loadLots(db, lots);
      return json({
        origins: data.map((d) => {
          const s = summaryOf(d, products, today), mine = tps.filter((t) => t.lot_id === d.lot.id);
          return {
            lot_id: d.lot.id, code: d.lot.code, crop: d.lot.crop, variety: d.lot.variety, sown_on: d.lot.sown_on, seed_origin: d.lot.seed_origin, seed_lot: d.lot.seed_lot, seed_treatment: d.lot.seed_treatment, substrate: d.lot.substrate,
            plants: mine.reduce((a, t) => a + t.plants, 0), transplanted_on: mine[0].transplanted_on, age: daysBetween(d.lot.sown_on, mine[0].transplanted_on),
            germination: s.germinationRate, survival: s.survivalPct, cost_per_plant: s.cost.perPlant,
            treatments: d.treatments.map(({ code, treated_on, product_name, active_ingredient, category, reason }) => ({ code, treated_on, product_name, active_ingredient, category, reason })),
          };
        }),
      });
    }

    let cq = () => db.from(TABLE.campaign).select('*').order('started_on', { ascending: false }).order('id');
    let lq = () => db.from(TABLE.lot).select('*').order('sown_on', { ascending: false }).order('id');
    if (q.get('project_id')) { const p = q.get('project_id')!, c0 = cq, l0 = lq; cq = () => c0().eq('project_id', p); lq = () => l0().eq('project_id', p); }
    const [campaigns, lots] = await Promise.all([all<any>(cq), all<LotRow>(lq)]);
    const data = await loadLots(db, lots);
    // Yield of the crops each lot became, to see which nursery choices pay in the field.
    const cycleIds = [...new Set(data.flatMap((d) => d.transplants.map((t) => t.cycle_id).filter((x): x is string => !!x)))];
    const yields = new Map<string, number | null>();
    if (cycleIds.length) {
      const cycles = await all<any>(() => db.from('agro_cycles').select('id, plot_id, planted_on, ended_on, target_yield').in('id', cycleIds).order('id'));
      const plotIds = [...new Set(cycles.map((c) => c.plot_id))];
      const [plots, recs] = await Promise.all([
        all<any>(() => db.from('agro_plots').select('id, area_m2').in('id', plotIds).order('id')),
        all<any>(() => db.from('agro_records').select('type, plot_id, recorded_at, status, data, derived').in('plot_id', plotIds).eq('type', 'yield').order('recorded_at').order('id')),
      ]);
      for (const c of cycles) yields.set(c.id, seasonSummary(c, plots.find((p) => p.id === c.plot_id)?.area_m2 ?? null, recs, today).yieldTha);
    }
    // Every row as well, for the workbook download.
    const rows = q.get('full') ? { observations: data.flatMap((d) => d.observations), inputs: data.flatMap((d) => d.inputs), treatments: data.flatMap((d) => d.treatments), transplants: data.flatMap((d) => d.transplants) } : undefined;
    return json({
      today, campaigns, products: productList, rows,
      lots: data.map((d) => {
        const first = d.transplants[0]?.transplanted_on, ys = [...new Set(d.transplants.map((t) => t.cycle_id))].map((id) => (id ? yields.get(id) : null)).filter((y): y is number => y != null);
        return { ...d.lot, summary: summaryOf(d, products, today), days_in_nursery: first ? daysBetween(d.lot.sown_on, first) : null, yield_tha: ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : null };
      }),
    });
  } catch (e) { return nurseryError(e, 'GET'); }
};

// ── Saving ────────────────────────────────────────────────────────────────
const year = (d: string) => d.slice(0, 4);
async function codesLike(auth: Auth, table: string, prefix: string): Promise<string[]> {
  const rows = await all<{ code: string }>(() => auth.supabase.from(table).select('code').ilike('code', `${prefix.replace(/[%_\\]/g, '\\$&')}%`).order('id'));
  return rows.map((r) => r.code);
}

/** Checks a full row (new, or the current one with the changes) and stores it. */
async function save(auth: Auth, kind: Kind, input: Record<string, any>, current: Record<string, any> | null): Promise<Response> {
  // Inputs have their own "kind" column (irrigation, fertigation…), sent as input_kind.
  if (kind === 'input' && 'input_kind' in input) input = { ...input, kind: input.input_kind };
  const p = NURSERY[kind].safeParse(input);
  if (!p.success) return json({ error: firstIssue(p.error) }, 400);
  const v: Record<string, any> = { ...p.data }, db = auth.supabase, today = todayIso();
  let warnings: Message[] = [], prefix: string | null = null, createCycle = false, plotArea: number | null = null;

  if (!current && 'client_id' in v) {
    const { data: dup, error } = await db.from(TABLE[kind]).select('*').eq('client_id', v.client_id).maybeSingle();
    if (error) throw error;
    if (dup) return json({ row: dup, duplicate: true, warnings: [] }, 200);
  }
  if (current && 'lot_id' in v && v.lot_id !== current.lot_id) return json({ error: 'A row cannot move to another lot. Delete it and enter it again.' }, 400);

  // The lot every field row belongs to.
  let lot: LotRow | null = null;
  if (kind !== 'campaign' && kind !== 'lot') {
    const { data, error } = await db.from(TABLE.lot).select('*').eq('id', v.lot_id).maybeSingle();
    if (error) throw error;
    if (!data) return json({ error: 'Lot not found' }, 404);
    lot = data;
    if (!current && data.status !== 'active') return refused([{ fr: 'Ce lot est clôturé : rouvrez-le pour ajouter des données.', en: 'This lot is closed: reopen it to add data.' }]);
  }
  const lotData = lot ? (await loadLots(db, [lot]))[0] : null;

  switch (kind) {
    case 'campaign': {
      if (!v.code) prefix = `PEP-${year(v.started_on)}-C`;
      break;
    }
    case 'lot': {
      const { data: camp, error } = await db.from(TABLE.campaign).select('id, code, project_id').eq('id', v.campaign_id).maybeSingle();
      if (error) throw error;
      if (!camp) return json({ error: 'Campaign not found' }, 404);
      v.project_id = camp.project_id;
      const errors: Message[] = [];
      if (v.sown_on > today) errors.push({ fr: 'La date de semis est dans le futur.', en: 'The sowing date is in the future.' });
      if (v.germinated != null && v.germinated > v.seeds_sown) errors.push({ fr: 'Plus de plants germés que de graines semées.', en: 'More germinated plants than seeds sown.' });
      if (v.germination_counted_on && (v.germination_counted_on < v.sown_on || v.germination_counted_on > today)) errors.push({ fr: 'La date du comptage doit être entre le semis et aujourd’hui.', en: 'The count date must be between sowing and today.' });
      if (v.target_ready_on && v.target_ready_on <= v.sown_on) errors.push({ fr: 'La date cible de repiquage doit suivre le semis.', en: 'The target transplanting date must come after sowing.' });
      if (v.germinated != null && !v.germination_counted_on) v.germination_counted_on = current?.germination_counted_on ?? today;
      if (v.destination_plot_id) {
        const { data: plot, error: pe } = await db.from('agro_plots').select('id').eq('id', v.destination_plot_id).maybeSingle();
        if (pe) throw pe;
        if (!plot) errors.push({ fr: 'Parcelle de destination introuvable.', en: 'Destination plot not found.' });
      }
      if (current) { const [d] = await loadLots(db, [current as LotRow]); errors.push(...checkLotEdit(v as LotRow, d)); }
      if (errors.length) return refused(errors);
      if (!v.code) prefix = `${camp.code}-${varietyTag(v.variety)}`;
      break;
    }
    case 'observation': {
      if (v.heights?.length && v.height_cm == null) v.height_cm = Math.round(uniformity(v.heights)!.mean * 100) / 100;
      if (!v.heights?.length) v.heights = null;
      const c = checkObservation(lot!, { ...(v as any), id: current?.id }, lotData!.observations, lotData!.transplants, today);
      if (c.errors.length) return refused(c.errors);
      warnings = c.warnings;
      break;
    }
    case 'input': {
      const products = await loadProducts(db), c = checkInput(lot!, v as any, products, today);
      if (c.errors.length) return refused(c.errors);
      warnings = c.warnings;
      break;
    }
    case 'treatment': {
      const products = await loadProducts(db), product = v.product_id ? products.get(v.product_id) ?? null : null;
      if (product) v.active_ingredient ??= product.active;
      const c = checkTreatment(lot!, { ...(v as any), id: current?.id }, product, lotData!.treatments, today);
      if (c.errors.length) return refused(c.errors);
      warnings = c.warnings;
      v.warnings = warnings;
      if (!v.code) prefix = `TRT-${year(v.treated_on)}-`;
      break;
    }
    case 'transplant': {
      const errors: Message[] = [];
      createCycle = !!v.create_cycle;
      delete v.create_cycle;
      if (createCycle && auth.role !== 'data_engineer') return json({ error: 'Your role does not allow this action' }, 403);
      if (createCycle && v.cycle_id) return json({ error: 'Choose an existing crop or create one, not both' }, 400);
      if (v.transplanted_on < lot!.sown_on) errors.push({ fr: 'La date de repiquage précède le semis.', en: 'The transplanting date is before sowing.' });
      if (v.transplanted_on > today) errors.push({ fr: 'La date de repiquage est dans le futur.', en: 'The transplanting date is in the future.' });
      const { data: plot, error } = await db.from('agro_plots').select('id, area_m2').eq('id', v.plot_id).maybeSingle();
      if (error) throw error;
      if (!plot) errors.push({ fr: 'Parcelle introuvable.', en: 'Plot not found.' });
      plotArea = plot?.area_m2 ?? null;
      if (v.cycle_id) {
        const { data: cyc, error: ye } = await db.from('agro_cycles').select('plot_id, crop').eq('id', v.cycle_id).maybeSingle();
        if (ye) throw ye;
        if (!cyc || cyc.plot_id !== v.plot_id) errors.push({ fr: 'Cette plantation n’est pas sur la parcelle choisie.', en: 'This planting is not on the chosen plot.' });
        else if (cyc.crop !== lot!.crop) errors.push({ fr: 'Cette plantation n’est pas de la même culture que le lot.', en: 'This planting is not the same crop as the lot.' });
      }
      const left = available(lot!, lotData!.observations, lotData!.transplants, v.transplanted_on, current?.id);
      if (left == null) errors.push({ fr: 'Comptez d’abord les plants (germination ou observation).', en: 'Count the plants first (germination or observation).' });
      else if (v.plants > left) errors.push({ fr: `Seulement ${left} plant(s) disponible(s) à cette date.`, en: `Only ${left} plant(s) available on that day.` });
      if (errors.length) return refused(errors);
      break;
    }
  }

  // New crop cycle on the plot, planted on the transplanting day.
  if (createCycle) {
    const { data: cyc, error } = await db.from('agro_cycles').insert({ plot_id: v.plot_id, crop: lot!.crop, variety: lot!.variety, planted_on: v.transplanted_on, notes: `Plants du lot de pépinière ${lot!.code}`, plan: { plant_count: v.plants }, density_m2: plotArea ? Number((v.plants / plotArea).toFixed(5)) : null, created_by: auth.userId, updated_by: auth.userId }).select('id').single();
    if (error) throw error;
    v.cycle_id = cyc.id;
    await recalculatePlot(db, v.plot_id, auth.userId);
  }

  for (let attempt = 0; ; attempt++) {
    if (prefix) v.code = current?.code && !input.code ? current.code : (await (async () => { const used = await codesLike(auth, TABLE[kind], prefix!); return nextCode(prefix!, used); })());
    const query = current
      ? db.from(TABLE[kind]).update({ ...v, updated_by: auth.userId }).eq('id', current.id).select().maybeSingle()
      : db.from(TABLE[kind]).insert({ ...v, created_by: auth.userId, updated_by: auth.userId }).select().single();
    const { data, error } = await query;
    if (error?.code === '23505' && prefix && attempt < 3) continue; // someone took the same code meanwhile
    if (error?.code === '23505' && 'client_id' in v && /client_id/.test(`${error.message} ${error.details}`)) {
      const { data: dup } = await db.from(TABLE[kind]).select('*').eq('client_id', v.client_id).maybeSingle();
      return json({ row: dup, duplicate: true, warnings: [] }, 200);
    }
    if (error && createCycle) { await db.from('agro_cycles').delete().eq('id', v.cycle_id); await recalculatePlot(db, v.plot_id, auth.userId); }
    if (error) throw error;
    if (!data) return notFound();
    return json({ row: data, warnings, cycle_created: createCycle ? v.cycle_id : null }, current ? 200 : 201);
  }
}

const ownRow = (auth: Auth, row: Record<string, any>) => auth.role === 'data_engineer' || row.created_by === auth.userId;

export const POST: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => null), kind = kindOf(body?.kind);
  if (!kind) return json({ error: 'kind is not valid' }, 400);
  const auth = await requireAgronomy(request, kind === 'campaign' ? ['data_engineer'] : ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  try { return await save(auth, kind, body, null); } catch (e) { return nurseryError(e, `${kind} POST`); }
};

export const PUT: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => null), kind = kindOf(body?.kind), id = readId(body?.id);
  if (!kind || !id) return json({ error: 'kind and id are required' }, 400);
  const auth = await requireAgronomy(request, kind === 'campaign' ? ['data_engineer'] : ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  try {
    const { data: cur, error } = await auth.supabase.from(TABLE[kind]).select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!cur) return notFound();
    if (!ownRow(auth, cur)) return json({ error: 'You can only change what you entered yourself' }, 403);
    // Only the fields of the form; identity, codes generated and audit stay.
    const { id: _i, kind: _k, client_id: _c, created_by: _b, created_at: _a, updated_at: _u, updated_by: _ub, project_id: _p, warnings: _w, ...changes } = body;
    const { id: _ci, created_by: _cb, created_at: _ca, updated_at: _cu, updated_by: _cub, project_id: _cp, warnings: _cw, ...base } = cur;
    return await save(auth, kind, { ...base, ...changes }, cur);
  } catch (e) { return nurseryError(e, `${kind} PUT`); }
};

export const DELETE: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => null), kind = kindOf(body?.kind), id = readId(body?.id);
  if (!kind || !id) return json({ error: 'kind and id are required' }, 400);
  const auth = await requireAgronomy(request, kind === 'campaign' ? ['data_engineer'] : ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  try {
    const { data: cur, error } = await auth.supabase.from(TABLE[kind]).select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!cur) return notFound();
    if (!ownRow(auth, cur)) return json({ error: 'You can only change what you entered yourself' }, 403);
    if (kind === 'observation') {
      // A transplant must keep the plants it took.
      const { data: lot } = await auth.supabase.from(TABLE.lot).select('*').eq('id', cur.lot_id).single();
      const [d] = await loadLots(auth.supabase, [lot]), rest = d.observations.filter((o) => o.id !== id);
      for (const t of d.transplants) {
        const left = available(lot, rest, d.transplants.filter((x) => x.id !== t.id && x.transplanted_on <= t.transplanted_on), t.transplanted_on);
        if (left != null && t.plants > left) return refused([{ fr: `Le repiquage du ${t.transplanted_on} (${t.plants} plants) dépend de cette observation.`, en: `The transplant of ${t.transplanted_on} (${t.plants} plants) depends on this observation.` }]);
      }
    }
    // The previous version stays in agro_history (database trigger).
    const { error: e2 } = await auth.supabase.from(TABLE[kind]).delete().eq('id', id);
    if (e2) throw e2;
    return json({ ok: true });
  } catch (e) { return nurseryError(e, `${kind} DELETE`); }
};
