/**
 * Sentinel-2 L2A indices for one plot, read straight from the public
 * cloud-optimised images (Earth Search catalogue, AWS open data). Only the
 * pixels around the plot are downloaded.
 */
import { fromUrl } from 'geotiff';
import { centre, openRing, pointInPolygon, toUtm, type LonLat, type XY } from './geo';
import { indexStats, ndmi, ndre, ndvi, type IndexStats } from './indices';

const STAC = 'https://earth-search.aws.element84.com/v1/search';
const COG = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/';
const MAX_CELLS = 10_000;
/** Scene classes kept: vegetation, bare soil, water, unclassified. Cloud, cirrus, shadow, saturated and no-data are dropped. */
const CLEAR = new Set([4, 5, 6, 7]);

export interface Scene { id: string; datetime: string; cloud: number; epsg: number; offset: number; assets: Record<'red' | 'nir' | 'nir08' | 'rededge1' | 'swir16' | 'scl', string> }
export interface SceneIndices {
  clearPct: number; stats: { ndvi: IndexStats | null; ndre: IndexStats | null; ndmi: IndexStats | null };
  grid: { zone: number; north: boolean; x0: number; y0: number; pixel: number; cols: number; rows: number; ndvi: (number | null)[]; ndre: (number | null)[]; ndmi: (number | null)[] };
}

export async function findScenes(ring: LonLat[], from: string, to: string, maxCloud: number): Promise<Scene[]> {
  const res = await fetch(STAC, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      collections: ['sentinel-2-l2a'], intersects: { type: 'Point', coordinates: centre(ring) }, datetime: `${from}T00:00:00Z/${to}T23:59:59Z`, limit: 60,
      query: { 'eo:cloud_cover': { lt: maxCloud } }, sortby: [{ field: 'properties.datetime', direction: 'desc' }],
    }),
  });
  if (!res.ok) throw new Error(`Earth Search ${res.status}`);
  const seen = new Set<string>(), out: Scene[] = [];
  for (const f of (await res.json()).features ?? []) {
    const p = f.properties, epsg = Number(p['proj:epsg'] ?? String(p['proj:code'] ?? '').split(':')[1]);
    const day = String(p.datetime).slice(0, 10);
    const keys = ['red', 'nir', 'nir08', 'rededge1', 'swir16', 'scl'] as const;
    const assets = Object.fromEntries(keys.map((k) => [k, f.assets?.[k]?.href])) as Scene['assets'];
    // One image per day: neighbouring tiles overlap. Only the expected host is read.
    if (seen.has(day) || !(epsg > 32600 && epsg < 32761) || keys.some((k) => !assets[k]?.startsWith(COG))) continue;
    seen.add(day);
    // Since processing baseline 04.00 images carry a +1000 offset, unless the host already removed it.
    const offset = Number(p['s2:processing_baseline']) >= 4 && !p['earthsearch:boa_offset_applied'] ? -1000 : 0;
    out.push({ id: f.id, datetime: p.datetime, cloud: p['eo:cloud_cover'], epsg, offset, assets });
  }
  return out;
}

export async function computeIndices(ring: LonLat[], s: Scene): Promise<SceneIndices | null> {
  const north = s.epsg < 32700, zone = s.epsg % 100;
  const poly = openRing(ring).map((p) => { const u = toUtm(p, zone, north); return [u.x, u.y] as XY; });
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  // Snap to the 20 m grid so 10 m and 20 m bands line up.
  const x0 = Math.floor(Math.min(...xs) / 20) * 20, x1 = Math.ceil(Math.max(...xs) / 20) * 20, y0 = Math.ceil(Math.max(...ys) / 20) * 20, y1 = Math.floor(Math.min(...ys) / 20) * 20;
  const w = (x1 - x0) / 10, h = (y0 - y1) / 10;
  if (w * h > 4_000_000) throw new Error('PLOT_TOO_LARGE');

  const read = async (href: string, res: 10 | 20) => {
    const img = await (await fromUrl(href)).getImage(), [ox, oy] = img.getOrigin();
    const left = Math.round((x0 - ox) / res), top = Math.round((oy - y0) / res), cw = (x1 - x0) / res, ch = (y0 - y1) / res;
    if (left < 0 || top < 0 || left + cw > img.getWidth() || top + ch > img.getHeight()) return null; // plot crosses the tile edge
    const r = await img.readRasters({ window: [left, top, left + cw, top + ch], samples: [0], interleave: true });
    return { v: r as unknown as ArrayLike<number>, cw };
  };
  const [red, nir, n8a, re, swir, scl] = await Promise.all([read(s.assets.red, 10), read(s.assets.nir, 10), read(s.assets.nir08, 20), read(s.assets.rededge1, 20), read(s.assets.swir16, 20), read(s.assets.scl, 20)]);
  if (!red || !nir || !n8a || !re || !swir || !scl) return null;

  const refl = (dn: number) => (dn === 0 ? null : Math.max(0, (dn + s.offset) / 10_000));
  const f = Math.max(1, Math.ceil(Math.sqrt((w * h) / MAX_CELLS))), cols = Math.ceil(w / f), rows = Math.ceil(h / f);
  const acc = { ndvi: new Float64Array(cols * rows), ndre: new Float64Array(cols * rows), ndmi: new Float64Array(cols * rows), n: new Uint32Array(cols * rows) };
  const all = { ndvi: [] as number[], ndre: [] as number[], ndmi: [] as number[] };
  let inside = 0, clear = 0;
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    if (!pointInPolygon([x0 + c * 10 + 5, y0 - r * 10 - 5], poly)) continue;
    inside++;
    const i = r * w + c, j = (r >> 1) * scl.cw + (c >> 1);
    if (!CLEAR.has(scl.v[j])) continue;
    const [a, b, d, e, g] = [refl(nir.v[i]), refl(red.v[i]), refl(n8a.v[j]), refl(re.v[j]), refl(swir.v[j])];
    if (a == null || b == null || d == null || e == null || g == null) continue;
    const v1 = ndvi(a, b), v2 = ndre(d, e), v3 = ndmi(d, g);
    if (v1 == null || v2 == null || v3 == null) continue;
    clear++;
    all.ndvi.push(v1); all.ndre.push(v2); all.ndmi.push(v3);
    const k = Math.floor(r / f) * cols + Math.floor(c / f);
    acc.ndvi[k] += v1; acc.ndre[k] += v2; acc.ndmi[k] += v3; acc.n[k]++;
  }
  if (!inside) return null;
  const out = (a: Float64Array) => Array.from(a, (v, k) => (acc.n[k] ? Math.round((v / acc.n[k]) * 1000) / 1000 : null));
  return {
    clearPct: (100 * clear) / inside, stats: { ndvi: indexStats(all.ndvi), ndre: indexStats(all.ndre), ndmi: indexStats(all.ndmi) },
    grid: { zone, north, x0, y0, pixel: 10 * f, cols, rows, ndvi: out(acc.ndvi), ndre: out(acc.ndre), ndmi: out(acc.ndmi) },
  };
}
