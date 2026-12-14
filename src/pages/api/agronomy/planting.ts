export const prerender = false;

/** GET /api/agronomy/planting?cycle_id=&day= → plan, needs of the day, tasks, checks, stock and production of one crop cycle. */

import type { APIRoute } from 'astro';
import { requireAgronomy, json } from '../../../lib/staff';
import { findInsights } from '../../../lib/agronomy/insights';
import { seasonSummary } from '../../../lib/agronomy/season';
import { dayNumber, nutrientNeed, nutrientSource, seasonPlan, setup, stageOn, waterNeed } from '../../../lib/agronomy/planting';
import { dailyProgram, loadCycle, ownRecords } from '../../../lib/agronomy/plantingServer';
import { plantingError, readDay, readId } from '../../../lib/agronomy/plantingApi';

export const GET: APIRoute = async ({ request, url }) => {
  const auth = await requireAgronomy(request);
  if (!auth.ok) return auth.response;
  const id = readId(url.searchParams.get('cycle_id')), day = readDay(url.searchParams.get('day'));
  if (!id || !day) return json({ error: 'cycle_id and day are required' }, 400);
  try {
    const c = await loadCycle(auth.supabase, id, day);
    if (!c) return json({ error: 'Not found' }, 404);
    const { data: checkins, error } = await auth.supabase.from('agro_checkins').select('*').eq('cycle_id', id).lte('day', day).order('day', { ascending: false }).order('created_at', { ascending: false }).limit(60);
    if (error) throw error;
    const s = setup(c.cycle, c.plot), n = dayNumber(c.cycle, day), program = dailyProgram(c), records = c.records as any[], price = new Map(c.products.map((p) => [p.id, p.price]));
    const used = c.tasks.filter((t) => t.status === 'done' && t.product_id && t.done_on! <= day);
    const inputs = [...new Set(used.map((t) => t.product_id!))].map((pid) => { const q = used.filter((t) => t.product_id === pid).reduce((a, t) => a + (t.done_quantity ?? 0), 0), p = price.get(pid); return { product_id: pid, quantity: q, cost: p == null ? null : q * p }; });
    return json({
      day, cycle: c.cycle, plot: c.plot, number: n, stage: stageOn(s.crop, n), weather_ok: c.weatherOk,
      setup: { area: s.area, plants: s.plants, length: s.length, stages: s.crop.stages, efficiency: s.efficiency, leaching: s.leaching, drain: s.drain, et_factor: s.etFactor, interval: s.interval, rates: s.rates, uptake: s.uptake, missing: s.missing, source: nutrientSource(c.cycle.crop), approx: !!s.crop.approx },
      water: waterNeed(c, day), nutrients: nutrientNeed(c, day), notes: program.notes, plan: seasonPlan(c, 'stage', day), weeks: seasonPlan(c, 'week', day),
      tasks: c.tasks, checkins, products: c.products, stock: Object.fromEntries(c.stock), inputs,
      season: seasonSummary(c.cycle, c.plot.area_m2, records, day), alerts: findInsights({ plots: [c.plot], cycles: [c.cycle], records: ownRecords(c) as any, now: Date.parse(`${day}T12:00:00Z`) }),
      records: records.filter((r) => r.recorded_at.slice(0, 10) === day && r.status !== 'rejected').map(({ id, type, data, derived, notes }) => ({ id, type, data, derived, notes })),
    });
  } catch (e) { return plantingError(e, 'planting GET'); }
};
