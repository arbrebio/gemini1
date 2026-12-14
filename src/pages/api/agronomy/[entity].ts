export const prerender = false;

/**
 * CRUD for the agronomy platform.
 *   /api/agronomy/{projects|plots|cycles|records|designs|recommendations|diagnoses|satellite|products|stock|tasks|checkins}/
 * tasks and checkins are created by task-action, daily and assess.
 *
 * GET    filters: id, project_id, plot_id, type, status, from, to
 * POST   create            (records are idempotent on client_id)
 * PUT    { id, …fields }   partial update
 * DELETE { id }
 *
 * Roles: viewer reads; collector also creates records and edits their own
 * pending ones; data_engineer (and admins) can do everything.
 */

import type { APIRoute } from 'astro';
import { requireAgronomy, json } from '../../../lib/staff';
import { SCHEMAS, recordInput, firstIssue } from '../../../lib/agronomy/schemas';
import { loadPlots, prepareRecord, recalculatePlot } from '../../../lib/agronomy/records';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE = 1000, MAX_ROWS = 20_000;

const ENTITIES = {
  projects: { table: 'agro_projects', select: '*', order: 'created_at' },
  plots: { table: 'agro_plots', select: '*', order: 'created_at' },
  cycles: { table: 'agro_cycles', select: '*', order: 'planted_on' },
  records: { table: 'agro_records', select: '*', order: 'recorded_at' },
  designs: { table: 'agro_designs', select: '*', order: 'created_at' },
  recommendations: { table: 'agro_recommendations', select: '*', order: 'created_at' },
  diagnoses: { table: 'agro_diagnoses', select: '*', order: 'created_at' },
  products: { table: 'agro_products', select: '*', order: 'created_at' },
  stock: { table: 'agro_stock', select: '*', order: 'moved_on' },
  tasks: { table: 'agro_tasks', select: '*', order: 'due_on' },
  checkins: { table: 'agro_checkins', select: '*', order: 'day' },
  satellite: { table: 'agro_satellite', select: 'id, plot_id, scene_id, acquired_at, clear_pct, stats', order: 'acquired_at' },
} as const;
type Entity = keyof typeof ENTITIES;
const entityOf = (p: string | undefined): Entity | null => (p && Object.hasOwn(ENTITIES, p) ? (p as Entity) : null);
const notFound = () => json({ error: 'Not found' }, 404);

function dbError(e: any, where: string): Response {
  if (e?.code === '23505') return json({ error: where.startsWith('products') ? 'A product with this name already exists' : 'This code is already used by another plot' }, 409);
  if (e?.code === '23503' || e?.code === '23001') return json({ error: 'Other data still depends on this item. Delete or move that data first.' }, 409);
  if (e?.code === '23514') return json({ error: 'A value is not allowed (check that the end date is after the start date)' }, 400);
  if (['42P01', 'PGRST205', 'PGRST204', '42703'].includes(e?.code)) return json({ error: /^(projects|plots|records)/.test(where) ? 'The agronomy database is not installed yet (migration 20261213000000).' : 'The planting section is not installed yet (migration 20261214000000).' }, 503);
  console.error(`[agronomy ${where}]`, e);
  return json({ error: 'Internal server error' }, 500);
}

export const GET: APIRoute = async ({ request, params, url }) => {
  const entity = entityOf(params.entity);
  if (!entity) return notFound();
  const auth = await requireAgronomy(request);
  if (!auth.ok) return auth.response;
  const e = ENTITIES[entity], q = url.searchParams;
  const uid = (k: string) => { const v = q.get(k); return v && UUID_RE.test(v) ? v : null; };
  for (const k of ['id', 'project_id', 'plot_id', 'cycle_id']) if (q.get(k) && !uid(k)) return json({ error: `${k} is not valid` }, 400);
  try {
    const id = uid('id');
    const build = () => {
      // One full satellite row (with its pixel grid) is only sent when asked for by id.
      let s = auth.supabase.from(e.table).select(entity === 'satellite' && id ? '*' : e.select).order(e.order, { ascending: false }).order('id');
      if (id) s = s.eq('id', id);
      if (uid('project_id') && !['projects', 'cycles', 'satellite', 'products'].includes(entity)) s = s.eq('project_id', uid('project_id')!);
      if (uid('cycle_id') && ['records', 'tasks', 'checkins'].includes(entity)) s = s.eq('cycle_id', uid('cycle_id')!);
      if (uid('plot_id') && !['projects', 'plots', 'products', 'stock'].includes(entity)) s = s.eq('plot_id', uid('plot_id')!);
      if (entity === 'records') {
        if (q.get('type')) s = s.eq('type', q.get('type')!);
        if (q.get('status')) s = s.eq('status', q.get('status')!);
        if (DATE_RE.test(q.get('from') ?? '')) s = s.gte('recorded_at', `${q.get('from')}T00:00:00Z`);
        if (DATE_RE.test(q.get('to') ?? '')) s = s.lte('recorded_at', `${q.get('to')}T23:59:59.999Z`);
      }
      return s;
    };
    const limit = Math.min(MAX_ROWS, Number(q.get('limit')) || MAX_ROWS), rows: unknown[] = [];
    let truncated = false;
    for (let from = 0; from < limit; from += PAGE) {
      const want = Math.min(PAGE, limit - from);
      const { data, error } = await build().range(from, from + want - 1);
      if (error) throw error;
      rows.push(...(data ?? []));
      if ((data?.length ?? 0) < want) break;
      truncated = from + want >= limit;
    }
    return json({ rows, truncated });
  } catch (err) { return dbError(err, `${entity} GET`); }
};

export const POST: APIRoute = async ({ request, params }) => {
  const entity = entityOf(params.entity);
  if (!entity || !Object.hasOwn(SCHEMAS, entity) && entity !== 'records') return notFound();
  const auth = await requireAgronomy(request, entity === 'records' ? ['data_engineer', 'collector'] : ['data_engineer']);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  try {
    if (entity === 'records') {
      const p = recordInput.safeParse(body);
      if (!p.success) return json({ error: firstIssue(p.error) }, 400);
      const plots = await loadPlots(auth.supabase, [p.data.plot_id]);
      const r = prepareRecord(p.data, plots.get(p.data.plot_id), auth.userId);
      if (!r.row) return json({ error: r.errors[0].en, issues: r.errors }, 422);
      const { data, error } = await auth.supabase.from('agro_records').upsert(r.row, { onConflict: 'client_id', ignoreDuplicates: true }).select();
      if (error) throw error;
      return json({ row: data?.[0] ?? null, duplicate: !data?.length }, 201);
    }
    const p = SCHEMAS[entity as keyof typeof SCHEMAS].safeParse(body);
    if (!p.success) return json({ error: firstIssue(p.error) }, 400);
    const { data, error } = await auth.supabase.from(ENTITIES[entity].table).insert({ ...p.data, created_by: auth.userId, updated_by: auth.userId }).select().single();
    if (error) throw error;
    if (entity === 'cycles') await recalculatePlot(auth.supabase, data.plot_id, auth.userId);
    return json({ row: data }, 201);
  } catch (err) { return dbError(err, `${entity} POST`); }
};

export const PUT: APIRoute = async ({ request, params }) => {
  const entity = entityOf(params.entity);
  if (!entity || ['satellite', 'tasks', 'checkins'].includes(entity)) return notFound();
  const auth = await requireAgronomy(request, entity === 'records' ? ['data_engineer', 'collector'] : ['data_engineer']);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || !UUID_RE.test(String(body.id ?? ''))) return json({ error: 'id required' }, 400);
  const { table } = ENTITIES[entity];
  try {
    let patch: Record<string, unknown>;
    let previousPlot: string | null = null;
    if (entity === 'diagnoses') {
      // Human review of the AI proposal.
      if (!['confirmed', 'corrected', 'rejected', 'pending'].includes(body.status)) return json({ error: 'status is not valid' }, 400);
      const final = String(body.final_diagnosis ?? '').trim().slice(0, 300);
      if (body.status === 'corrected' && !final) return json({ error: 'Enter the correct diagnosis' }, 400);
      patch = { status: body.status, final_diagnosis: final || null, review_notes: String(body.review_notes ?? '').trim().slice(0, 4000) || null, reviewed_by: auth.userId, reviewed_at: new Date().toISOString() };
    } else if (entity === 'records') {
      const { data: cur, error } = await auth.supabase.from('agro_records').select('*').eq('id', body.id).maybeSingle();
      if (error) throw error;
      if (!cur) return notFound();
      if (auth.role === 'collector' && (cur.created_by !== auth.userId || cur.status !== 'pending' || 'status' in body)) return json({ error: 'You can only edit your own records that are still pending' }, 403);
      patch = {};
      if ('status' in body) {
        if (!['pending', 'valid', 'rejected'].includes(body.status)) return json({ error: 'status is not valid' }, 400);
        patch.status = body.status;
      }
      if (['data', 'recorded_at', 'plot_id', 'treatment', 'notes', 'photos'].some((k) => k in body)) {
        const p = recordInput.safeParse({
          client_id: cur.client_id, type: cur.type, source: cur.source, plot_id: body.plot_id ?? cur.plot_id, data: body.data ?? cur.data, recorded_at: body.recorded_at ?? cur.recorded_at,
          treatment: 'treatment' in body ? body.treatment : cur.treatment, notes: 'notes' in body ? body.notes : cur.notes, photos: body.photos ?? cur.photos,
        });
        if (!p.success) return json({ error: firstIssue(p.error) }, 400);
        const r = prepareRecord(p.data, (await loadPlots(auth.supabase, [p.data.plot_id])).get(p.data.plot_id), auth.userId);
        if (!r.row) return json({ error: r.errors[0].en, issues: r.errors }, 422);
        const { created_by: _keep, client_id: _id, ...rest } = r.row;
        // Edited figures must be checked again unless the editor sets the status.
        patch = { status: 'pending', ...rest, ...patch };
      }
    } else {
      // Only the fields that were sent, checked with the same rules (no defaults added).
      const s = SCHEMAS[entity as keyof typeof SCHEMAS], keys = Object.keys(s.shape).filter((k) => k in body);
      if (!keys.length) return json({ error: 'Nothing to update' }, 400);
      const p = (s as any).pick(Object.fromEntries(keys.map((k) => [k, true]))).safeParse(body);
      if (!p.success) return json({ error: firstIssue(p.error) }, 400);
      patch = p.data;
      if (entity === 'cycles' && 'plot_id' in patch) previousPlot = (await auth.supabase.from('agro_cycles').select('plot_id').eq('id', body.id).maybeSingle()).data?.plot_id ?? null;
    }
    if (!Object.keys(patch).length) return json({ error: 'Nothing to update' }, 400);
    const { data, error } = await auth.supabase.from(table).update({ ...patch, updated_by: auth.userId }).eq('id', body.id).select().maybeSingle();
    if (error) throw error;
    if (!data) return notFound();
    if (entity === 'plots' && ('area_m2' in patch || 'project_id' in patch)) await recalculatePlot(auth.supabase, data.id, auth.userId);
    if (entity === 'cycles') for (const id of new Set([data.plot_id, previousPlot ?? data.plot_id])) await recalculatePlot(auth.supabase, id, auth.userId);
    return json({ row: data });
  } catch (err) { return dbError(err, `${entity} PUT`); }
};

export const DELETE: APIRoute = async ({ request, params }) => {
  const entity = entityOf(params.entity);
  if (!entity) return notFound();
  const auth = await requireAgronomy(request, entity === 'records' ? ['data_engineer', 'collector'] : ['data_engineer']);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || !UUID_RE.test(String(body.id ?? ''))) return json({ error: 'id required' }, 400);
  try {
    // The previous version stays in agro_history (database trigger).
    let q = auth.supabase.from(ENTITIES[entity].table).delete().eq('id', body.id);
    if (auth.role === 'collector') q = q.eq('created_by', auth.userId).eq('status', 'pending');
    const { data, error } = await q.select(entity === 'cycles' ? 'id, plot_id' : 'id');
    if (error) throw error;
    if (!data?.length) return notFound();
    if (entity === 'cycles') await recalculatePlot(auth.supabase, (data[0] as any).plot_id, auth.userId);
    return json({ ok: true });
  } catch (err) { return dbError(err, `${entity} DELETE`); }
};

