export const prerender = false;

/**
 * POST /api/agronomy/task-action
 *   { action: 'program', cycle_id, day }                      calculates the day's irrigation and fertilizer
 *   { action: 'treatment', cycle_id, day, product_id, dose?, spray_l_ha?, area_m2?, target }
 *   { action: 'note', cycle_id, day, title }                  free task
 * PUT { id, status: approved|skipped|done, done_on?, done_quantity?, done_notes? }
 *   done also writes the field record, so stock, season totals and intervals follow.
 * DELETE { id }  a proposal or a free task that was not done.
 */

import type { APIRoute } from 'astro';
import { requireAgronomy, json } from '../../../lib/staff';
import { checkTreatment } from '../../../lib/agronomy/dosing';
import { loadPlots, prepareRecord } from '../../../lib/agronomy/records';
import { dailyProgram, loadCycle, saveProposals, treatmentTask, type Task } from '../../../lib/agronomy/plantingServer';
import { plantingError, readDay, readId, todayIso } from '../../../lib/agronomy/plantingApi';

const num = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? v : null);
const str = (v: unknown, max: number): string => String(v ?? '').trim().slice(0, max);

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer']);
  if (!auth.ok) return auth.response;
  const b = await request.json().catch(() => null), id = readId(b?.cycle_id), day = readDay(b?.day);
  if (!id || !day) return json({ error: 'cycle_id and day are required' }, 400);
  try {
    const c = await loadCycle(auth.supabase, id, day);
    if (!c) return json({ error: 'Not found' }, 404);
    if (b.action === 'program') {
      const { rows, notes } = dailyProgram(c);
      await saveProposals(auth.supabase, c, rows, ['plan'], auth.userId);
      return json({ created: rows.length, notes });
    }
    if (b.action === 'treatment') {
      const p = c.products.find((x) => x.id === b.product_id), target = str(b.target, 200);
      if (!p) return json({ error: 'Choose a product' }, 400);
      if (!target) return json({ error: 'Enter the target' }, 400);
      const r = treatmentTask(c, p, { dose: num(b.dose, 1e5) ?? undefined, sprayLHa: num(b.spray_l_ha, 1e4), areaM2: num(b.area_m2, 1e9), target, reason: str(b.reason, 1000), source: 'manual' });
      if (!r.row) return json({ error: r.errors[0]?.en ?? 'Treatment refused', issues: r.errors }, 422);
      if (c.tasks.some((t) => t.key === r.row!.key && t.status !== 'proposed')) return json({ error: 'This product is already planned on this day' }, 409);
      await saveProposals(auth.supabase, c, [r.row], [], auth.userId);
      return json({ ok: true }, 201);
    }
    if (b.action === 'note') {
      const title = str(b.title, 300);
      if (!title) return json({ error: 'Enter the task' }, 400);
      await saveProposals(auth.supabase, c, [{ key: `note:${crypto.randomUUID()}`, due_on: day, kind: 'action', source: 'manual', title, reason: str(b.reason, 1000) || null, details: {}, warnings: [] }], [], auth.userId);
      return json({ ok: true }, 201);
    }
    return json({ error: 'action is not valid' }, 400);
  } catch (e) { return plantingError(e, 'task POST'); }
};

export const PUT: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  const b = await request.json().catch(() => null), id = readId(b?.id), status = b?.status;
  if (!id || !['approved', 'skipped', 'done'].includes(status)) return json({ error: 'status is not valid' }, 400);
  try {
    const { data: t, error } = await auth.supabase.from('agro_tasks').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!t) return json({ error: 'Not found' }, 404);
    const task = t as Task & { cycle_id: string; plot_id: string };
    if (task.status === 'done') return json({ error: 'This task is already done. Correct its field record instead.' }, 409);
    if (auth.role === 'collector' && (status !== 'done' || task.status !== 'approved')) return json({ error: 'Only tasks approved by the engineer can be completed' }, 403);
    // A treatment always goes through the engineer's approval first.
    if (status === 'done' && task.kind === 'treatment' && task.status !== 'approved') return json({ error: 'Approve the treatment first' }, 409);
    const base = { updated_by: auth.userId };
    if (status !== 'done') {
      if (status === 'approved' && task.kind === 'treatment') {
        // Checked again: the sheet, the stock or a past treatment may have changed since the proposal.
        const c = await loadCycle(auth.supabase, task.cycle_id, task.due_on), p = c?.products.find((x) => x.id === task.product_id);
        const r = c && p ? checkTreatment({ product: p, crop: c.cycle.crop, day: task.due_on, dose: task.dose!, sprayLHa: task.spray_l_ha, areaM2: task.details.area_m2, harvestFrom: c.cycle.plan?.harvest_from ?? null, past: c.past, stock: c.stock.get(p.id) ?? null }) : null;
        if (!r || r.errors.length) return json({ error: r?.errors[0]?.en ?? 'Not found', issues: r?.errors }, 422);
      }
      const { data, error: e } = await auth.supabase.from('agro_tasks').update({ ...base, status, ...(status === 'approved' ? { approved_by: auth.userId, approved_at: new Date().toISOString() } : {}), ...(b.done_notes ? { done_notes: str(b.done_notes, 1000) } : {}) }).eq('id', id).eq('status', task.status).select().maybeSingle();
      if (e) throw e;
      return data ? json({ row: data }) : json({ error: 'This task changed in the meantime. Reload the page.' }, 409);
    }

    const on = readDay(b.done_on ?? todayIso()), q = b.done_quantity == null ? task.quantity : num(b.done_quantity, 1e7);
    if (!on || on > todayIso()) return json({ error: 'Date is in the future' }, 400);
    if (task.kind !== 'action' && q == null) return json({ error: 'Enter the quantity applied' }, 400);
    const at = on === todayIso() ? new Date().toISOString() : `${on}T12:00:00Z`, notes = str(b.done_notes, 1000) || null;
    if (task.kind !== 'action') {
      const { data: p, error: pe } = task.product_id ? await auth.supabase.from('agro_products').select('*').eq('id', task.product_id).single() : { data: null, error: null };
      if (pe) throw pe;
      const plot = (await loadPlots(auth.supabase, [task.plot_id])).get(task.plot_id), area = task.details.area_m2 ?? plot?.area_m2;
      const data = task.kind === 'irrigation' ? { volume_m3: q, duration_min: task.details.minutes || undefined }
        : task.kind === 'fertilization' ? { product: p.name, quantity_kg: p.unit === 'L' ? q! * p.density : q, n_pct: p.n ?? undefined, p2o5_pct: p.p2o5 ?? undefined, k2o_pct: p.k2o ?? undefined, cao_pct: p.cao ?? undefined, mgo_pct: p.mgo ?? undefined }
          : { product: p.name, active: p.active ?? undefined, target: task.target, dose: (q! * 10_000) / area, dose_unit: p.unit === 'L' ? 'L/ha' : 'kg/ha', area_m2: area, spray_l_ha: task.spray_l_ha ?? undefined, phi_days: p.phi_days, reentry_h: p.reentry_h ?? undefined };
      const r = prepareRecord({ client_id: `task-${task.id}`, type: { irrigation: 'irrigation', fertilization: 'input', treatment: 'treatment' }[task.kind]!, plot_id: task.plot_id, recorded_at: at, data, photos: [], notes, source: 'manual' }, plot, auth.userId);
      if (!r.row) return json({ error: r.errors[0].en, issues: r.errors }, 422);
      // The record is written first: if the next step fails, trying again cannot create it twice.
      const { error: re } = await auth.supabase.from('agro_records').upsert({ ...r.row, status: auth.role === 'data_engineer' ? 'valid' : 'pending' }, { onConflict: 'client_id', ignoreDuplicates: true });
      if (re) throw re;
    }
    const { data, error: e } = await auth.supabase.from('agro_tasks').update({ ...base, status, done_on: on, done_quantity: q, done_notes: notes, done_by: auth.userId }).eq('id', id).select().single();
    if (e) throw e;
    return json({ row: data });
  } catch (e) { return plantingError(e, 'task PUT'); }
};

export const DELETE: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer']);
  if (!auth.ok) return auth.response;
  const id = readId((await request.json().catch(() => null))?.id);
  if (!id) return json({ error: 'id required' }, 400);
  try {
    const { data, error } = await auth.supabase.from('agro_tasks').delete().eq('id', id).neq('status', 'done').select('id');
    if (error) throw error;
    return data?.length ? json({ ok: true }) : json({ error: 'Not found' }, 404);
  } catch (e) { return plantingError(e, 'task DELETE'); }
};
