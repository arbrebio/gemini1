/** Calculations on imported layers: measures, statistics, plot summaries, interpolation, gridding. */
import { centre, localFrame, openRing, pointInPolygon, polygonArea, lineLength, toUtm, utmZone, type LonLat, type XY } from '../geo';
import { indexStats, type Grid, type IndexStats } from '../indices';
import { projector, validLonLat, type Crs, type P } from './crs';
import { boxOf, type Raster } from './raster';
import type { Feature, Geom, Layer, Value } from './vector';

const mapGeom = (g: Geom, f: (p: P) => P): Geom => g.kind === 'point' ? { kind: 'point', parts: g.parts.map(f) } : g.kind === 'line' ? { kind: 'line', parts: g.parts.map((l) => l.map(f)) } : { kind: 'polygon', parts: g.parts.map((p) => p.map((r) => r.map(f))) };
export const vertices = (g: Geom): P[] => (g.kind === 'point' ? g.parts : g.kind === 'line' ? g.parts.flat() : g.parts.flat(2));

/** Features in longitude / latitude. Throws when the chosen system puts them outside the Earth. */
export function toWgs84(features: Feature[], crs: Crs): Feature[] {
  const pr = projector(crs), out = features.map((f) => ({ g: mapGeom(f.g, pr.to), p: f.p }));
  for (const f of out) for (const v of vertices(f.g)) if (!validLonLat(v)) throw new RangeError('OUTSIDE');
  return out;
}

const polyArea = (p: LonLat[][]): number => Math.max(0, polygonArea(p[0]) - p.slice(1).reduce((s, h) => s + polygonArea(h), 0));
export const areaOf = (g: Geom): number | null => (g.kind === 'polygon' ? g.parts.reduce((s, p) => s + polyArea(p as LonLat[][]), 0) : null);
export const lengthOf = (g: Geom): number | null => (g.kind === 'line' ? g.parts.reduce((s, l) => s + lineLength(l as LonLat[]), 0) : null);
const inPoly = (p: XY, rings: XY[][]) => pointInPolygon(p, rings[0]) && !rings.slice(1).some((h) => pointInPolygon(p, h));
/** Point standing for a feature: the point, the middle of a line, the centre of a polygon. */
export function anchor(g: Geom): LonLat {
  if (g.kind === 'point') return g.parts[0] as LonLat;
  if (g.kind === 'polygon') return centre(g.parts[0][0] as LonLat[]);
  const l = g.parts[0] as LonLat[], f = localFrame(l[0]), q = l.map(f.to); let half = lineLength(l) / 2;
  for (let i = 1; i < q.length; i++) { const d = Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]); if (d >= half) { const t = d ? half / d : 0; return f.from([q[i - 1][0] + (q[i][0] - q[i - 1][0]) * t, q[i - 1][1] + (q[i][1] - q[i - 1][1]) * t]); } half -= d; }
  return l[l.length - 1];
}

export const numbers = (features: Feature[], field: string): number[] => features.map((f) => f.p[field]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
/** Fields where most filled values are numbers. */
export const numericFields = (l: Layer): string[] => l.fields.filter((k) => { if (/^(fid|ogc_fid|objectid|gid)$/i.test(k)) return false; let n = 0, all = 0; for (const f of l.features) { const v = f.p[k]; if (v == null || v === '') continue; all++; if (typeof v === 'number') n++; } return all > 0 && n / all >= 0.9; });
export const totalsBy = (features: Feature[], field: string | null): { value: string; n: number; length: number; area: number }[] => {
  const m = new Map<string, { n: number; length: number; area: number }>();
  for (const f of features) { const k = field ? String(f.p[field] ?? '–') : '', t = m.get(k) ?? { n: 0, length: 0, area: 0 }; t.n += f.g.kind === 'point' ? f.g.parts.length : 1; t.length += lengthOf(f.g) ?? 0; t.area += areaOf(f.g) ?? 0; m.set(k, t); }
  return [...m].map(([value, t]) => ({ value, ...t })).sort((a, b) => b.length - a.length || b.area - a.area || b.n - a.n);
};

// ── Plots ─────────────────────────────────────────────────────────────────
/** Plot that contains a position. */
export const plotAt = <T extends { boundary: LonLat[] | null }>(p: LonLat, plots: T[]): T | undefined => plots.find((x) => x.boundary && pointInPolygon(p, x.boundary));
interface LocalPoly { rings: XY[][]; box: [number, number, number, number]; i: number }
const localPolys = (features: Feature[], to: (p: LonLat) => XY): LocalPoly[] => features.flatMap((f, i) => (f.g.kind !== 'polygon' ? [] : f.g.parts.map((poly) => { const rings = poly.map((r) => (r as LonLat[]).map(to)), xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]); return { rings, i, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as LocalPoly['box'] }; })));
const at = (ps: LocalPoly[], p: XY) => ps.find((q) => p[0] >= q.box[0] && p[0] <= q.box[2] && p[1] >= q.box[1] && p[1] <= q.box[3] && inPoly(p, q.rings));

export interface PlotSummary { n: number; coverage: number | null; values: Record<string, IndexStats & { sum: number }> }
/**
 * Summary of a layer inside one plot. Points and lines: plain statistics of
 * the features inside. Polygons: area-weighted, sampled on about 20,000 cells.
 */
export function summarise(features: Feature[], ring: LonLat[], fields: string[]): PlotSummary {
  const r = openRing(ring), values: PlotSummary['values'] = {};
  if (features[0]?.g.kind !== 'polygon') {
    const inside = features.filter((f) => pointInPolygon(anchor(f.g), r));
    for (const k of fields) { const v = numbers(inside, k), s = indexStats(v); if (s) values[k] = { ...s, sum: v.reduce((a, b) => a + b, 0) }; }
    return { n: inside.length, coverage: null, values };
  }
  const f = localFrame(centre(r)), poly = r.map(f.to), polys = localPolys(features, f.to), xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]), step = Math.sqrt(polygonArea(r) / 20_000), hits: number[] = []; let cells = 0;
  for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) { if (!pointInPolygon([x, y], poly)) continue; cells++; const h = at(polys, [x, y]); if (h) hits.push(h.i); }
  for (const k of fields) { const v = hits.map((i) => features[i].p[k]).filter((x): x is number => typeof x === 'number'), s = indexStats(v); if (s) values[k] = { ...s, sum: NaN }; }
  return { n: new Set(hits).size, coverage: cells ? (100 * hits.length) / cells : null, values };
}

// ── Gridding ──────────────────────────────────────────────────────────────
const MAX_CELLS = 6000;
/** UTM grid over a plot; the cell size is rounded to 0.5, 1, 2, 5, 10… m. */
export function plotGrid(ring: LonLat[], wanted?: number): Grid & { ring: XY[] } {
  const r = openRing(ring), c = centre(r), zone = utmZone(c[0]), north = c[1] >= 0, poly = r.map((p): XY => { const u = toUtm(p, zone, north); return [u.x, u.y]; }), xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), least = Math.sqrt((w * h) / MAX_CELLS), nice = [0.1, 0.2, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10, 15, 20, 30, 50, 100, 200, 500].find((x) => x >= least) ?? least;
  const pixel = Math.max(wanted ?? nice, least), x0 = Math.floor(Math.min(...xs) / pixel) * pixel, y0 = Math.ceil(Math.max(...ys) / pixel) * pixel, cols = Math.ceil((Math.max(...xs) - x0) / pixel), rows = Math.ceil((y0 - Math.min(...ys)) / pixel);
  return { zone, north, x0, y0, pixel, cols, rows, values: new Array(cols * rows).fill(null), ring: poly };
}
const fill = (g: Grid & { ring: XY[] }, value: (x: number, y: number, i: number) => number | null): Grid => {
  for (let i = 0; i < g.values.length; i++) { const x = g.x0 + ((i % g.cols) + 0.5) * g.pixel, y = g.y0 - (Math.floor(i / g.cols) + 0.5) * g.pixel; if (pointInPolygon([x, y], g.ring)) { const v = value(x, y, i); g.values[i] = v == null || !Number.isFinite(v) ? null : Number(v.toPrecision(6)); } }
  const { ring: _ring, ...grid } = g; return grid;
};

type Sample = { x: number; y: number; v: number };
/** Inverse-distance weighting on the 12 nearest points (power 2). */
function idw(near: { d2: number; v: number }[]): number {
  if (near[0].d2 < 1e-6) return near[0].v;
  let s = 0, w = 0; for (const n of near) { s += n.v / n.d2; w += 1 / n.d2; } return s / w;
}
class Index {
  private cells = new Map<string, number[]>(); private size: number; private reach: number;
  constructor(public s: Sample[]) {
    const xs = s.map((p) => p.x), ys = s.map((p) => p.y), lo = (a: number[]) => a.reduce((m, v) => Math.min(m, v), Infinity), hi = (a: number[]) => a.reduce((m, v) => Math.max(m, v), -Infinity), w = hi(xs) - lo(xs), h = hi(ys) - lo(ys);
    this.size = Math.max(0.01, Math.sqrt((Math.max(w, 0.1) * Math.max(h, 0.1)) / s.length) * 2); this.reach = Math.ceil(Math.max(w, h) / this.size) + 2;
    s.forEach((p, i) => { const k = this.key(p.x, p.y); const c = this.cells.get(k); if (c) c.push(i); else this.cells.set(k, [i]); });
  }
  private key(x: number, y: number) { return `${Math.floor(x / this.size)},${Math.floor(y / this.size)}`; }
  nearest(x: number, y: number, k: number, skip = -1): { d2: number; v: number }[] {
    const cx = Math.floor(x / this.size), cy = Math.floor(y / this.size), out: { d2: number; v: number }[] = []; let seen = 0;
    const total = this.s.length - (skip >= 0 ? 1 : 0);
    for (let r = 0; ; r++) {
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) { if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue; for (const q of this.cells.get(`${cx + i},${cy + j}`) ?? []) { if (q === skip) continue; seen++; const p = this.s[q]; out.push({ d2: (p.x - x) ** 2 + (p.y - y) ** 2, v: p.v }); } }
      // Rings already visited cover every point closer than r cells.
      if (seen >= total || r > this.reach * 4) break;
      if (out.length >= k) { out.sort((a, b) => a.d2 - b.d2); if (out[k - 1].d2 <= (r * this.size) ** 2) break; }
    }
    return out.sort((a, b) => a.d2 - b.d2).slice(0, k);
  }
}
export interface Interpolated { grid: Grid; /** Cells farther than this from every point stay empty, m */ limit: number; n: number; /** Typical error when each point is estimated from the others */ rmse: number | null; sd: number }
export function interpolate(features: Feature[], field: string, ring: LonLat[]): Interpolated | null {
  const g = plotGrid(ring), samples: Sample[] = [], seen = new Map<string, { s: Sample; n: number }>();
  const margin = 20; const xs = g.ring.map((p) => p[0]), ys = g.ring.map((p) => p[1]), box = [Math.min(...xs) - margin, Math.min(...ys) - margin, Math.max(...xs) + margin, Math.max(...ys) + margin];
  for (const f of features) {
    const v = f.p[field]; if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const u = toUtm(anchor(f.g), g.zone, g.north); if (u.x < box[0] || u.x > box[2] || u.y < box[1] || u.y > box[3]) continue;
    // Repeated positions count once, with their mean.
    const k = `${u.x.toFixed(2)},${u.y.toFixed(2)}`, e = seen.get(k); if (e) { e.s.v = (e.s.v * e.n + v) / (e.n + 1); e.n++; } else { const s = { x: u.x, y: u.y, v }; seen.set(k, { s, n: 1 }); samples.push(s); }
  }
  if (samples.length < 3) return null;
  const ix = new Index(samples), every = Math.max(1, Math.floor(samples.length / 1500)); let e2 = 0, m = 0; const gaps: number[] = [];
  for (let i = 0; i < samples.length; i += every) { const p = samples[i], near = ix.nearest(p.x, p.y, 12, i); if (near.length) { gaps.push(Math.sqrt(near[0].d2)); e2 += (idw(near) - p.v) ** 2; m++; } }
  const st = indexStats(samples.map((s) => s.v))!;
  // No value is made up far from the measurements: 2.5 times the usual distance between points.
  const sx = samples.map((s) => s.x), sy = samples.map((s) => s.y), span = (a: number[]) => a.reduce((h, v) => Math.max(h, v), -Infinity) - a.reduce((h, v) => Math.min(h, v), Infinity);
  const limit = 2.5 * Math.max(Math.sqrt((span(sx) * span(sy)) / samples.length), gaps.sort((a, b) => a - b)[gaps.length >> 1] ?? 0);
  return { limit, grid: fill(g, (x, y) => { const near = ix.nearest(x, y, 12); return near[0].d2 > limit * limit ? null : idw(near); }), n: samples.length, rmse: m ? Math.sqrt(e2 / m) : null, sd: st.sd };
}
/** Value of the polygon under each cell (soil map, management zones). */
export function gridPolygons(features: Feature[], field: string, ring: LonLat[]): Grid {
  const g = plotGrid(ring), polys = localPolys(features, (p) => { const u = toUtm(p, g.zone, g.north); return [u.x, u.y]; });
  return fill(g, (x, y) => { const h = at(polys, [x, y]), v = h && features[h.i].p[field]; return typeof v === 'number' ? v : null; });
}

// ── Rasters ───────────────────────────────────────────────────────────────
export type Formula = { kind: 'band'; a: number } | { kind: 'nd'; a: number; b: number } | { kind: 'vari'; r: number; g: number; b: number };
export function evaluate(f: Formula, bands: Float32Array[], i: number): number {
  if (f.kind === 'band') return bands[f.a][i];
  if (f.kind === 'nd') { const a = bands[f.a][i], b = bands[f.b][i]; return a + b > 0 ? (a - b) / (a + b) : NaN; }
  const r = bands[f.r][i], g = bands[f.g][i], b = bands[f.b][i], d = g + r - b; return d > 0 ? (g - r) / d : NaN;
}
export interface RasterSummary { stats: IndexStats; grid: Grid; pixels: number; /** Size of the pixels read, m */ step: number; coverage: number; full: boolean }
/** Statistics of every pixel inside a plot (up to 4 million) and the mean per grid cell. */
export async function rasterInPlot(r: Raster, f: Formula, ring: LonLat[], max = 4_000_000): Promise<RasterSummary | null> {
  const w = await r.read(boxOf(r, openRing(ring)), max);
  if (!w) return null;
  const pr = projector(r.crs!), poly = openRing(ring).flatMap((a, i, all) => { const b = all[(i + 1) % all.length]; return [0, 0.5].map((t) => pr.from([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])); });
  const mid = pr.to([w.x0 + (w.w * w.px) / 2, w.y0 - (w.h * w.py) / 2]), step = lineLength([mid, pr.to([w.x0 + (w.w * w.px) / 2 + w.px, w.y0 - (w.h * w.py) / 2])]);
  const g = plotGrid(ring), g2 = plotGrid(ring, Math.max(g.pixel, step * 0.999)), sum = new Float64Array(g2.values.length), cnt = new Uint32Array(sum.length), vals: number[] = []; let inside = 0;
  for (let row = 0; row < w.h; row++) {
    const y = w.y0 - (row + 0.5) * w.py, cross: number[] = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i][1] > y !== poly[j][1] > y) cross.push(((poly[j][0] - poly[i][0]) * (y - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]);
    if (!cross.length) continue;
    cross.sort((a, b) => a - b);
    // Cell position along a row: exact at 33 stations, straight in between (under 1 mm over a field).
    const N = 32, st = Array.from({ length: N + 1 }, (_, k) => { const u = toUtm(pr.to([w.x0 + (k / N) * w.w * w.px, y]), g2.zone, g2.north); return [u.x, u.y]; });
    for (let s = 0; s + 1 < cross.length; s += 2) for (let c = Math.max(0, Math.ceil((cross[s] - w.x0) / w.px - 0.5)); c < w.w && w.x0 + (c + 0.5) * w.px < cross[s + 1]; c++) {
      inside++;
      const v = evaluate(f, w.bands, row * w.w + c); if (!Number.isFinite(v)) continue;
      vals.push(v);
      const t = ((c + 0.5) / w.w) * N, k = Math.min(N - 1, Math.floor(t)), q = t - k, ux = st[k][0] + (st[k + 1][0] - st[k][0]) * q, uy = st[k][1] + (st[k + 1][1] - st[k][1]) * q, gc = Math.floor((ux - g2.x0) / g2.pixel), gr = Math.floor((g2.y0 - uy) / g2.pixel);
      if (gc >= 0 && gc < g2.cols && gr >= 0 && gr < g2.rows) { const z = gr * g2.cols + gc; sum[z] += v; cnt[z]++; }
    }
  }
  const stats = indexStats(vals);
  if (!stats) return null;
  for (let i = 0; i < sum.length; i++) g2.values[i] = cnt[i] ? Number((sum[i] / cnt[i]).toPrecision(6)) : null;
  const { ring: _ring, ...grid } = g2, area = inside * step * lineLength([mid, pr.to([w.x0 + (w.w * w.px) / 2, w.y0 - (w.h * w.py) / 2 + w.py])]);
  return { stats, grid, pixels: vals.length, step, coverage: Math.min(100, (100 * (vals.length / inside) * area) / polygonArea(ring)), full: w.px <= r.px * 1.0001 };
}

/** Outline usable as a plot: one ring, 2,000 corners at most. Returns how far the simplified line moved, in metres. */
export function plotRing(ring: LonLat[]): { ring: LonLat[]; tolerance: number } {
  const r = openRing(ring).filter((p, i, a) => { const q = a[(i + 1) % a.length]; return p[0] !== q[0] || p[1] !== q[1]; });
  if (r.length <= 2000) return { ring: r, tolerance: 0 };
  const f = localFrame(centre(r)), xy = r.map(f.to), closed = [...xy, xy[0]];
  const dp = (tol: number) => { const keep = new Uint8Array(closed.length); keep[0] = keep[closed.length - 1] = 1; const far = closed.reduce((m, p, i) => (Math.hypot(p[0] - closed[0][0], p[1] - closed[0][1]) > Math.hypot(closed[m][0] - closed[0][0], closed[m][1] - closed[0][1]) ? i : m), 0); keep[far] = 1; const st: [number, number][] = [[0, far], [far, closed.length - 1]]; while (st.length) { const [a, b] = st.pop()!, [x1, y1] = closed[a], [x2, y2] = closed[b], L = Math.hypot(x2 - x1, y2 - y1); let best = tol, at2 = -1; for (let i = a + 1; i < b; i++) { const d = L ? Math.abs((x2 - x1) * (y1 - closed[i][1]) - (x1 - closed[i][0]) * (y2 - y1)) / L : Math.hypot(closed[i][0] - x1, closed[i][1] - y1); if (d > best) { best = d; at2 = i; } } if (at2 > 0) { keep[at2] = 1; st.push([a, at2], [at2, b]); } } return r.filter((_, i) => keep[i]); };
  let tol = 0.05, out = dp(tol); while (out.length > 2000) { tol *= 1.6; out = dp(tol); }
  return { ring: out, tolerance: tol };
}

// ── Export ────────────────────────────────────────────────────────────────
export const layerGeoJSON = (features: Feature[]) => ({
  type: 'FeatureCollection' as const,
  features: features.map((f) => {
    const close = (r: P[]) => [...r, r[0]], g = f.g, one = g.parts.length === 1;
    return { type: 'Feature' as const, properties: f.p as Record<string, Value>, geometry: g.kind === 'point' ? (one ? { type: 'Point', coordinates: g.parts[0] } : { type: 'MultiPoint', coordinates: g.parts }) : g.kind === 'line' ? (one ? { type: 'LineString', coordinates: g.parts[0] } : { type: 'MultiLineString', coordinates: g.parts }) : one ? { type: 'Polygon', coordinates: g.parts[0].map(close) } : { type: 'MultiPolygon', coordinates: g.parts.map((p) => p.map(close)) } };
  }),
});
