export const prerender = false;

/**
 * POST /api/agronomy/assess { checkin_id, lang }
 * The AI engineer reads the day's photos, measurements and calculated needs.
 * The server then calculates every quantity and refuses what the product
 * label does not allow. Results are proposals until an engineer approves.
 */

import type { APIRoute } from 'astro';
import Anthropic from '@anthropic-ai/sdk';
import { requireAgronomy, json } from '../../../lib/staff';
import { RateLimiter } from '../../../lib/securityHeaders';
import { firstIssue } from '../../../lib/agronomy/schemas';
import { cropById } from '../../../lib/agronomy/crops';
import { findInsights } from '../../../lib/agronomy/insights';
import { photoBlocks } from '../../../lib/agronomy/photoBlocks';
import { ASSESSMENT_JSON_SCHEMA, ASSESSMENT_SYSTEM, assessmentSchema } from '../../../lib/agronomy/assessment';
import { loadCycle, ownRecords } from '../../../lib/agronomy/plantingServer';
import { applyAssessment, fieldData } from '../../../lib/agronomy/assessServer';
import { plantingError, readId } from '../../../lib/agronomy/plantingApi';

const MODEL = 'claude-opus-5-5';
const limiter = new RateLimiter(30, 3_600_000, 'agro-assess'); // per person per hour

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  const key = import.meta.env.ANTHROPIC_API_KEY;
  if (!key) return json({ error: 'Photo diagnosis is not configured (ANTHROPIC_API_KEY is missing on the server).' }, 503);
  const body = await request.json().catch(() => null), id = readId(body?.checkin_id), lang = body?.lang === 'en' ? 'en' : 'fr';
  if (!id) return json({ error: 'id required' }, 400);
  try {
    const { data: check, error } = await auth.supabase.from('agro_checkins').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!check) return json({ error: 'Not found' }, 404);
    if (['confirmed', 'corrected'].includes(check.status)) return json({ error: 'This check was already reviewed by the engineer' }, 409);
    if (!(await limiter.check(auth.userId))) return json({ error: 'Limit of 30 diagnoses per hour reached. Try again later.' }, 429);
    const c = (await loadCycle(auth.supabase, check.cycle_id, check.day))!;
    const { data: before, error: be } = await auth.supabase.from('agro_checkins').select('day, photos, measures, result, engineer_view').eq('cycle_id', check.cycle_id).lt('day', check.day).order('day', { ascending: false }).limit(3);
    if (be) throw be;
    const insights = findInsights({ plots: [c.plot], cycles: [c.cycle], records: ownRecords(c) as any, now: Date.parse(`${check.day}T12:00:00Z`) });
    const { text, refs } = fieldData(c, check, before ?? [], insights), old = before?.find((b) => b.photos.length);
    const [now, then] = await Promise.all([photoBlocks(auth.supabase, check.photos), photoBlocks(auth.supabase, old ? old.photos.slice(0, 1) : [])]);

    const message = await new Anthropic({ apiKey: key, timeout: 240_000, maxRetries: 1 }).messages.stream({
      model: MODEL, max_tokens: 16_000, system: ASSESSMENT_SYSTEM,
      output_config: { effort: 'high', format: { type: 'json_schema', schema: ASSESSMENT_JSON_SCHEMA } },
      messages: [{ role: 'user', content: [
        ...(then.length ? [{ type: 'text' as const, text: `Previous check, ${old!.day}:` }, ...then] : []),
        { type: 'text', text: now.length ? `Photos of ${check.day}:` : `No photo on ${check.day}.` }, ...now,
        { type: 'text', text: `<field_data>\n${text}\n</field_data>\n\nAssess the ${cropById(c.cycle.crop)?.en ?? 'crop'} and decide the next steps. Write every text value in ${lang === 'fr' ? 'French' : 'English'}.` },
      ] }],
    }).finalMessage();
    if (message.stop_reason === 'refusal' || message.stop_reason === 'max_tokens') return json({ error: 'The analysis could not be completed. Try again with another photo.' }, 502);
    const block = message.content.find((b) => b.type === 'text');
    let raw: unknown = null;
    try { raw = JSON.parse(block?.type === 'text' ? block.text : ''); } catch { /* handled below */ }
    const result = assessmentSchema.safeParse(raw);
    if (!result.success) { console.error('[agronomy assess] unexpected answer', firstIssue(result.error)); return json({ error: 'The analysis gave an unreadable answer. Try again.' }, 502); }
    return json({ row: await applyAssessment(auth.supabase, c, check, result.data, refs, MODEL, auth.userId) });
  } catch (e) {
    if (e instanceof Error && e.message === 'PHOTO_MISSING') return json({ error: 'A photo could not be read. Add it again.' }, 400);
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'The analysis service is busy. Try again in a minute.' }, 503);
    if (e instanceof Anthropic.APIError) { console.error('[agronomy assess] API', e.status, e.message); return json({ error: 'The analysis service did not answer. Try again.' }, 502); }
    return plantingError(e, 'assess');
  }
};
