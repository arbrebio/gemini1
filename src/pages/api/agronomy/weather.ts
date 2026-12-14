export const prerender = false;

/**
 * GET /api/agronomy/weather?lat=&lon=&from=&to= → daily weather and ET0.
 * Source: NASA POWER (satellite and reanalysis, ~50 km grid, 2 to 7 days
 * late). A site weather station is always better when one exists.
 */

import type { APIRoute } from 'astro';
import { requireAgronomy, json } from '../../../lib/staff';
import { nasaDaily } from '../../../lib/agronomy/nasa';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const GET: APIRoute = async ({ request, url }) => {
  const auth = await requireAgronomy(request);
  if (!auth.ok) return auth.response;
  const q = url.searchParams, lat = Number(q.get('lat') || NaN), lon = Number(q.get('lon') || NaN), from = q.get('from') ?? '', to = q.get('to') ?? '';
  if (!(Math.abs(lat) <= 66) || !(Math.abs(lon) <= 180)) return json({ error: 'A valid position is required' }, 400);
  const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || !(span >= 0 && span <= 366)) return json({ error: 'Choose a period of at most one year' }, 400);
  try {
    return json({ source: 'NASA POWER', ...(await nasaDaily(lat, lon, from, to)) });
  } catch (e) {
    console.error('[agronomy weather]', e);
    return json({ error: 'The weather service did not answer. Try again later.' }, 502);
  }
};
