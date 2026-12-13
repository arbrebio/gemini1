export const prerender = false;

/**
 * GET /api/agronomy/weather?lat=&lon=&from=&to= → daily weather and ET0.
 * Source: NASA POWER (satellite and reanalysis, ~50 km grid, 2 to 7 days
 * late). A site weather station is always better when one exists.
 */

import type { APIRoute } from 'astro';
import { requireAgronomy, json } from '../../../lib/staff';
import { dayOfYear, et0Hargreaves, et0PenmanMonteith } from '../../../lib/agronomy/climate';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const GET: APIRoute = async ({ request, url }) => {
  const auth = await requireAgronomy(request);
  if (!auth.ok) return auth.response;
  const q = url.searchParams, lat = Number(q.get('lat') || NaN), lon = Number(q.get('lon') || NaN), from = q.get('from') ?? '', to = q.get('to') ?? '';
  if (!(Math.abs(lat) <= 66) || !(Math.abs(lon) <= 180)) return json({ error: 'A valid position is required' }, 400);
  const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || !(span >= 0 && span <= 366)) return json({ error: 'Choose a period of at most one year' }, 400);
  try {
    const p = new URLSearchParams({
      parameters: 'T2M_MAX,T2M_MIN,RH2M,WS2M,ALLSKY_SFC_SW_DWN,PRECTOTCORR', community: 'AG', format: 'JSON',
      // Rounded to ~1 km: the service grid is far coarser, so the exact site need not be sent.
      latitude: lat.toFixed(2), longitude: lon.toFixed(2), start: from.replace(/-/g, ''), end: to.replace(/-/g, ''),
    });
    const res = await fetch(`https://power.larc.nasa.gov/api/temporal/daily/point?${p}`, { signal: AbortSignal.timeout(45_000) });
    if (!res.ok) return json({ error: 'The weather service did not answer. Try again later.' }, 502);
    const d = await res.json(), v = d.properties.parameter, elevation = Number(d.geometry?.coordinates?.[2]) || 0;
    const days = Object.keys(v.T2M_MAX).map((k) => {
      const g = (n: string) => { const x = v[n]?.[k]; return typeof x === 'number' && x > -900 ? x : null; };
      const date = `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6)}`, doy = dayOfYear(date);
      const tmax = g('T2M_MAX'), tmin = g('T2M_MIN'), rh = g('RH2M'), wind = g('WS2M'), rs = g('ALLSKY_SFC_SW_DWN'), rain = g('PRECTOTCORR');
      let et0: number | null = null, method: 'penman' | 'hargreaves' | null = null;
      if (tmax != null && tmin != null) {
        if (rh != null && wind != null && rs != null) { et0 = et0PenmanMonteith({ tmax, tmin, rhMean: rh, u2: wind, rs, latDeg: lat, elevation, doy }); method = 'penman'; }
        else { et0 = et0Hargreaves(tmax, tmin, lat, doy); method = 'hargreaves'; }
      }
      return { date, tmax, tmin, rh, wind, rs, rain, et0: et0 == null ? null : Number(et0.toFixed(2)), method };
    }).filter((x) => x.tmax != null);
    return json({ source: 'NASA POWER', elevation, days });
  } catch (e) {
    console.error('[agronomy weather]', e);
    return json({ error: 'The weather service did not answer. Try again later.' }, 502);
  }
};
