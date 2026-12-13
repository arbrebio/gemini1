export const prerender = false;

/**
 * POST /api/agronomy/diagnose
 * Body: { photos: string[] (paths from /api/agronomy/media), crop, plot_id?, symptoms?, lang }
 * Analyses the photos with Claude, adds the plot's recent readings as
 * context, and stores the result as "pending" until a person reviews it.
 */

import type { APIRoute } from 'astro';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { requireAgronomy, json } from '../../../lib/staff';
import { RateLimiter } from '../../../lib/securityHeaders';
import { photoPaths, firstIssue } from '../../../lib/agronomy/schemas';
import { cropById } from '../../../lib/agronomy/crops';
import { DIAGNOSIS_JSON_SCHEMA, DIAGNOSIS_SYSTEM, diagnosisSchema } from '../../../lib/agronomy/diagnosis';

const MODEL = 'claude-opus-5-5';
const limiter = new RateLimiter(30, 3_600_000, 'agro-diagnose'); // per person per hour
const input = z.object({ photos: photoPaths.min(1).max(4), crop: z.string().max(40), plot_id: z.guid().nullish().or(z.literal('').transform(() => null)), symptoms: z.string().max(1500).optional(), lang: z.enum(['fr', 'en']).default('fr') });

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  const key = import.meta.env.ANTHROPIC_API_KEY;
  if (!key) return json({ error: 'Photo diagnosis is not configured (ANTHROPIC_API_KEY is missing on the server).' }, 503);
  const p = input.safeParse(await request.json().catch(() => null));
  if (!p.success) return json({ error: firstIssue(p.error) }, 400);
  const { photos, plot_id, symptoms, lang } = p.data, crop = cropById(p.data.crop);
  if (!crop) return json({ error: 'Choose the crop' }, 400);
  if (!(await limiter.check(auth.userId))) return json({ error: 'Limit of 30 diagnoses per hour reached. Try again later.' }, 429);

  try {
    const context: string[] = [`Crop: ${crop.en}`];
    let projectId: string | null = null;
    if (plot_id) {
      const since = new Date(Date.now() - 21 * 86_400_000).toISOString();
      const [{ data: plot, error: pe }, { data: cyc }, { data: recs }] = await Promise.all([
        auth.supabase.from('agro_plots').select('project_id, system, soil, irrigation, lat').eq('id', plot_id).maybeSingle(),
        auth.supabase.from('agro_cycles').select('variety, planted_on').eq('plot_id', plot_id).is('ended_on', null).order('planted_on', { ascending: false }).limit(1),
        auth.supabase.from('agro_records').select('type, recorded_at, data, derived').eq('plot_id', plot_id).neq('status', 'rejected').gte('recorded_at', since)
          .in('type', ['fertigation', 'climate', 'irrigation', 'health', 'treatment', 'phenology', 'input']).order('recorded_at', { ascending: false }).limit(25),
      ]);
      if (pe) throw pe;
      if (!plot) return json({ error: 'Plot not found' }, 404);
      projectId = plot.project_id;
      context.push(`Growing system: ${plot.system}; soil: ${plot.soil ?? 'unknown'}; irrigation: ${plot.irrigation ?? 'unknown'}`);
      if (cyc?.[0]) context.push(`Variety: ${cyc[0].variety ?? 'unknown'}; planted on ${cyc[0].planted_on} (today is ${new Date().toISOString().slice(0, 10)})`);
      if (recs?.length) context.push('Readings of the last 3 weeks:', ...recs.map((r) => `- ${r.recorded_at.slice(0, 10)} ${r.type}: ${JSON.stringify({ ...r.data, ...r.derived })}`));
    }
    if (symptoms?.trim()) context.push(`Field remarks: ${symptoms.trim()}`);

    const images = await Promise.all(photos.map(async (path) => {
      const { data, error } = await auth.supabase.storage.from('agronomy-media').download(path);
      if (error || !data) throw new Error('PHOTO_MISSING');
      const media_type = path.endsWith('.png') ? 'image/png' as const : path.endsWith('.webp') ? 'image/webp' as const : 'image/jpeg' as const;
      return { type: 'image' as const, source: { type: 'base64' as const, media_type, data: Buffer.from(await data.arrayBuffer()).toString('base64') } };
    }));

    const message = await new Anthropic({ apiKey: key, timeout: 240_000, maxRetries: 1 }).messages.stream({
      model: MODEL, max_tokens: 16_000, system: DIAGNOSIS_SYSTEM,
      output_config: { effort: 'high', format: { type: 'json_schema', schema: DIAGNOSIS_JSON_SCHEMA } },
      messages: [{ role: 'user', content: [...images, { type: 'text', text: `<field_context>\n${context.join('\n').replace(/<\/?field_context>/gi, '')}\n</field_context>\n\nDiagnose the plant. Write every text value in ${lang === 'fr' ? 'French' : 'English'}.` }] }],
    }).finalMessage();

    if (message.stop_reason === 'refusal' || message.stop_reason === 'max_tokens') {
      console.warn('[agronomy diagnose] stopped with', message.stop_reason);
      return json({ error: 'The analysis could not be completed. Try again with another photo.' }, 502);
    }
    const block = message.content.find((b) => b.type === 'text');
    let raw: unknown = null;
    try { raw = JSON.parse(block?.type === 'text' ? block.text : ''); } catch { /* handled below */ }
    const result = diagnosisSchema.safeParse(raw);
    if (!result.success) { console.error('[agronomy diagnose] unexpected answer', firstIssue(result.error)); return json({ error: 'The analysis gave an unreadable answer. Try again.' }, 502); }

    const { data: row, error } = await auth.supabase.from('agro_diagnoses').insert({
      project_id: projectId, plot_id: plot_id ?? null, crop: crop.id, symptoms: symptoms?.trim() || null, photos, result: result.data, model: MODEL, created_by: auth.userId, updated_by: auth.userId,
    }).select().single();
    if (error) throw error;
    return json({ row }, 201);
  } catch (e) {
    if (e instanceof Error && e.message === 'PHOTO_MISSING') return json({ error: 'A photo could not be read. Add it again.' }, 400);
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'The analysis service is busy. Try again in a minute.' }, 503);
    if (e instanceof Anthropic.APIError) { console.error('[agronomy diagnose] API', e.status, e.message); return json({ error: 'The analysis service did not answer. Try again.' }, 502); }
    console.error('[agronomy diagnose]', e);
    return json({ error: 'Internal server error' }, 500);
  }
};
