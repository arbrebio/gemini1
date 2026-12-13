export const prerender = false;

/**
 * POST /api/agronomy/import — bulk field records from a CSV, Excel or
 * KoboToolbox export already parsed in the browser.
 * Body: { records: RecordInput[] } (max 500 per call)
 * Every row goes through the same checks as manual entry; bad rows are
 * reported with their position and the good ones are saved. Re-importing the
 * same file adds nothing (unique client_id).
 */

import type { APIRoute } from 'astro';
import { requireAgronomy, json } from '../../../lib/staff';
import { recordInput, firstIssue } from '../../../lib/agronomy/schemas';
import { loadPlots, prepareRecord } from '../../../lib/agronomy/records';

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  const input = Array.isArray(body?.records) ? body.records : null;
  if (!input?.length) return json({ error: 'No records to import' }, 400);
  if (input.length > 500) return json({ error: 'Send at most 500 records at a time' }, 400);
  try {
    const rejected: { index: number; fr: string; en: string }[] = [];
    const parsed = input.map((r: unknown, index: number) => {
      const p = recordInput.safeParse(r);
      if (p.success) return { index, r: p.data };
      const m = firstIssue(p.error);
      rejected.push({ index, fr: m, en: m });
      return null;
    }).filter((x: unknown) => x) as { index: number; r: import('../../../lib/agronomy/schemas').RecordInput }[];
    const plots = parsed.length ? await loadPlots(auth.supabase, parsed.map((x) => x.r.plot_id)) : new Map();
    const rows = new Map<string, Record<string, unknown>>();
    let repeated = 0;
    for (const { index, r } of parsed) {
      const res = prepareRecord(r, plots.get(r.plot_id), auth.userId);
      if (!res.row) rejected.push({ index, fr: res.errors.map((e) => e.fr).join(' · '), en: res.errors.map((e) => e.en).join(' · ') });
      else if (rows.has(r.client_id)) repeated++;
      else rows.set(r.client_id, res.row);
    }
    let saved = 0;
    if (rows.size) {
      const { data, error } = await auth.supabase.from('agro_records').upsert([...rows.values()], { onConflict: 'client_id', ignoreDuplicates: true }).select('id');
      if (error) throw error;
      saved = data?.length ?? 0;
    }
    return json({ saved, duplicates: rows.size - saved + repeated, rejected: rejected.sort((a, b) => a.index - b.index) });
  } catch (e) {
    console.error('[agronomy import]', e);
    return json({ error: 'Internal server error' }, 500);
  }
};
