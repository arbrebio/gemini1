/** Daily weather from NASA POWER (satellite and reanalysis, ~50 km grid, 2 to 7 days late). Server side. */
import { dayOfYear, et0Hargreaves, et0PenmanMonteith } from './climate';

export interface NasaDay { date: string; tmax: number | null; tmin: number | null; rh: number | null; wind: number | null; rs: number | null; rain: number | null; et0: number | null; method: 'penman' | 'hargreaves' | null }
export async function nasaDaily(lat: number, lon: number, from: string, to: string, timeout = 45_000): Promise<{ elevation: number; days: NasaDay[] }> {
  const p = new URLSearchParams({
    parameters: 'T2M_MAX,T2M_MIN,RH2M,WS2M,ALLSKY_SFC_SW_DWN,PRECTOTCORR', community: 'AG', format: 'JSON',
    // Rounded to ~1 km: the service grid is far coarser, so the exact site need not be sent.
    latitude: lat.toFixed(2), longitude: lon.toFixed(2), start: from.replace(/-/g, ''), end: to.replace(/-/g, ''),
  });
  const res = await fetch(`https://power.larc.nasa.gov/api/temporal/daily/point?${p}`, { signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`NASA POWER ${res.status}`);
  const d = await res.json(), v = d.properties.parameter, elevation = Number(d.geometry?.coordinates?.[2]) || 0;
  const days = Object.keys(v.T2M_MAX).map((k): NasaDay => {
    const g = (n: string) => { const x = v[n]?.[k]; return typeof x === 'number' && x > -900 ? x : null; };
    const date = `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6)}`, doy = dayOfYear(date);
    const tmax = g('T2M_MAX'), tmin = g('T2M_MIN'), rh = g('RH2M'), wind = g('WS2M'), rs = g('ALLSKY_SFC_SW_DWN'), rain = g('PRECTOTCORR');
    let et0: number | null = null, method: NasaDay['method'] = null;
    if (tmax != null && tmin != null) {
      if (rh != null && wind != null && rs != null) { et0 = et0PenmanMonteith({ tmax, tmin, rhMean: rh, u2: wind, rs, latDeg: lat, elevation, doy }); method = 'penman'; }
      else { et0 = et0Hargreaves(tmax, tmin, lat, doy); method = 'hargreaves'; }
    }
    return { date, tmax, tmin, rh, wind, rs, rain, et0: et0 == null ? null : Number(et0.toFixed(2)), method };
  }).filter((x) => x.tmax != null);
  return { elevation, days };
}

export const normalsKey = (lat: number, lon: number): string => `${lat.toFixed(2)},${lon.toFixed(2)}`;
/** Monthly mean ET0 and rain (mm/day) over the last five full years. */
export async function nasaNormals(lat: number, lon: number, now = new Date()): Promise<{ key: string; et0: number[]; rain: number[]; years: string }> {
  const last = now.getUTCFullYear() - 1, { days } = await nasaDaily(lat, lon, `${last - 4}-01-01`, `${last}-12-31`);
  const mean = (m: number, f: (d: NasaDay) => number | null) => {
    const v = days.filter((d) => Number(d.date.slice(5, 7)) === m + 1).map(f).filter((x): x is number => x != null);
    if (!v.length) throw new Error('NASA POWER: incomplete series');
    return Number((v.reduce((a, b) => a + b, 0) / v.length).toFixed(3));
  };
  const months = [...Array(12).keys()];
  return { key: normalsKey(lat, lon), et0: months.map((m) => mean(m, (d) => d.et0)), rain: months.map((m) => mean(m, (d) => d.rain)), years: `${last - 4}-${last}` };
}
