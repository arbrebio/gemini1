/**
 * Within-field zoning and variable-rate application (VRA): combined dates,
 * k-means or equal-count classes, clean-up of tiny patches, rates that keep
 * the total, and zone outlines.
 */
import { fromUtm, toUtm, openRing, pointInPolygon, type LonLat, type XY } from './geo';
import type { Grid } from './indices';
import { quantile } from './stats';

const frame = (g: Grid) => [g.zone, g.north, g.x0, g.y0, g.pixel, g.cols, g.rows].join('|');

/**
 * Average of several dates of the same plot. Each date is centred on its own
 * mean first, so that a cloud hiding part of one image does not create a false
 * zone. A cell needs a value on at least half of the dates.
 */
export function meanGrid(grids: Grid[]): { grid: Grid; used: number } | null {
  const last = grids[0];
  if (!last) return null;
  const same = grids.filter((g) => frame(g) === frame(last)), n = last.values.length, sum = new Float64Array(n), count = new Uint16Array(n);
  let level = 0, used = 0;
  for (const g of same) {
    const v = g.values.filter((x): x is number => x != null);
    if (!v.length) continue;
    const m = v.reduce((s, x) => s + x, 0) / v.length;
    level += m; used++;
    g.values.forEach((x, i) => { if (x != null) { sum[i] += x - m; count[i]++; } });
  }
  if (!used) return null;
  return { used, grid: { ...last, values: Array.from(sum, (s, i) => (count[i] && count[i] * 2 >= used ? Math.round((level / used + s / count[i]) * 10_000) / 10_000 : null)) } };
}

/** One-dimensional k-means, started from the quantiles so the result never changes between two runs. Returns the class limits. */
export function kmeansBreaks(values: number[], k: number): number[] {
  const v = [...values].sort((a, b) => a - b);
  let c = Array.from({ length: k }, (_, i) => quantile(v, (i + 0.5) / k));
  for (let turn = 0; turn < 200; turn++) {
    const sum = Array(k).fill(0), n = Array(k).fill(0);
    let j = 0;
    for (const x of v) { while (j < k - 1 && Math.abs(c[j + 1] - x) < Math.abs(c[j] - x)) j++; sum[j] += x; n[j]++; }
    const next = c.map((x, i) => (n[i] ? sum[i] / n[i] : x));
    if (next.every((x, i) => Math.abs(x - c[i]) < 1e-9)) break;
    c = next;
  }
  return c.slice(1).map((x, i) => (x + c[i]) / 2);
}

export interface ZoningOptions { k: number; method: 'kmeans' | 'quantile'; /** Patches smaller than this join their neighbour, ha */ minHa?: number; /** Plot outline: cells without a value inside it take the nearest zone */ boundary?: LonLat[] | null }
export interface Zoning {
  breaks: number[]; /** 0 = lowest values */ zones: (number | null)[]; counts: number[]; means: number[];
  /** Cells hidden by clouds that took the nearest zone */ filled: number; /** Share of the variance explained by the zones, 0-1 */ r2: number;
}

/** Neighbours sharing an edge. */
const around = (g: Grid, i: number): number[] => { const c = i % g.cols, o: number[] = []; if (c) o.push(i - 1); if (c < g.cols - 1) o.push(i + 1); if (i >= g.cols) o.push(i - g.cols); if (i + g.cols < g.values.length) o.push(i + g.cols); return o; };

function patches(g: Grid, zones: (number | null)[]): number[][] {
  const seen = new Uint8Array(zones.length), out: number[][] = [];
  for (let i = 0; i < zones.length; i++) {
    if (seen[i] || zones[i] == null) continue;
    const p = [i]; seen[i] = 1;
    for (let q = 0; q < p.length; q++) for (const j of around(g, p[q])) if (!seen[j] && zones[j] === zones[i]) { seen[j] = 1; p.push(j); }
    out.push(p);
  }
  return out;
}

/** Nearest assigned cell, spreading outwards; `allow` limits where it may go. */
function spread(g: Grid, zones: (number | null)[], allow: (i: number) => boolean, steps = Infinity): number {
  let edge = zones.flatMap((z, i) => (z == null ? [] : [i])), added = 0;
  for (let s = 0; edge.length && s < steps; s++) {
    const next: number[] = [];
    for (const i of edge) for (const j of around(g, i)) if (zones[j] == null && allow(j)) { zones[j] = zones[i]; next.push(j); added++; }
    edge = next;
  }
  return added;
}

export function zoning(g: Grid, o: ZoningOptions): Zoning | null {
  const v = g.values.filter((x): x is number => x != null).sort((a, b) => a - b), k = o.k;
  if (v.length < k * 2 || v[0] === v[v.length - 1]) return null;
  const breaks = o.method === 'kmeans' ? kmeansBreaks(v, k) : Array.from({ length: k - 1 }, (_, i) => quantile(v, (i + 1) / k));
  const zones = g.values.map((x) => (x == null ? null : breaks.filter((b) => x > b).length));
  let filled = 0;
  if (o.boundary) {
    const ring = openRing(o.boundary).map((p): XY => { const u = toUtm(p, g.zone, g.north); return [u.x, u.y]; });
    filled = spread(g, zones, (i) => pointInPolygon([g.x0 + ((i % g.cols) + 0.5) * g.pixel, g.y0 - (Math.floor(i / g.cols) + 0.5) * g.pixel], ring));
  }
  const min = ((o.minHa ?? 0) * 10_000) / g.pixel ** 2;
  // Smallest patch first; each one joins the neighbour it touches most.
  for (let turn = 0; turn < 10_000 && min > 1; turn++) {
    const small = patches(g, zones).filter((p) => p.length < min - 1e-9).sort((a, b) => a.length - b.length);
    let moved = false;
    for (const p of small) {
      const from = zones[p[0]], touch = new Map<number, number>();
      for (const i of p) for (const j of around(g, i)) { const z = zones[j]; if (z != null && z !== from) touch.set(z, (touch.get(z) ?? 0) + 1); }
      if (!touch.size) continue; // an island: nothing to join
      const to = [...touch].sort((a, b) => b[1] - a[1] || Math.abs(a[0] - from!) - Math.abs(b[0] - from!))[0][0];
      for (const i of p) zones[i] = to;
      moved = true;
      break;
    }
    if (!moved) break;
  }
  const counts = Array(k).fill(0), n = Array(k).fill(0), sum = Array(k).fill(0), mean = v.reduce((s, x) => s + x, 0) / v.length;
  zones.forEach((z, i) => { if (z == null) return; counts[z]++; const x = g.values[i]; if (x != null) { n[z]++; sum[z] += x; } });
  const means = sum.map((s, i) => (n[i] ? s / n[i] : NaN));
  let within = 0, total = 0;
  g.values.forEach((x, i) => { if (x == null) return; total += (x - mean) ** 2; within += (x - means[zones[i]!]) ** 2; });
  return { breaks, zones, counts, means, filled, r2: total ? Math.max(0, 1 - within / total) : 0 };
}

/**
 * Rates around a mean dose, evenly stepped from one zone to the next, then
 * scaled so that the plot receives exactly mean dose × area.
 * `more` says which zones get the higher dose.
 */
export function balancedRates(counts: number[], mean: number, variation: number, more: 'low' | 'high'): number[] {
  const k = counts.length, raw = counts.map((_, i) => { const t = k > 1 ? (2 * i) / (k - 1) - 1 : 0; return 1 + (variation / 100) * (more === 'high' ? t : -t); });
  const cells = counts.reduce((s, n) => s + n, 0), w = counts.reduce((s, n, i) => s + n * raw[i], 0);
  return raw.map((x) => (w ? (mean * x * cells) / w : 0));
}

/** Extends the zones outwards so that machines have a dose up to the plot edge. */
export function extendZones(g: Grid, zones: (number | null)[], steps = 1): (number | null)[] {
  const z = [...zones];
  spread(g, z, () => true, steps);
  return z;
}

export interface ZonePolygon { zone: number; cells: number; /** Outer ring then gaps, [lon, lat], open rings */ rings: LonLat[][] }
/** Outlines of every connected patch, following the cell edges exactly. */
export function zonePolygons(g: Grid, zones: (number | null)[]): ZonePolygon[] {
  const W = g.cols + 1, at = (c: number, r: number) => r * W + c;
  return patches(g, zones).map((p) => {
    const own = new Set(p), edges = new Map<number, number[]>(), add = (a: number, b: number) => { const e = edges.get(a); if (e) e.push(b); else edges.set(a, [b]); };
    for (const i of p) {
      const c = i % g.cols, r = Math.floor(i / g.cols);
      // Counter-clockwise on the ground (north up): the patch stays on the left.
      if (!(r < g.rows - 1 && own.has(i + g.cols))) add(at(c, r + 1), at(c + 1, r + 1));
      if (!(c < g.cols - 1 && own.has(i + 1))) add(at(c + 1, r + 1), at(c + 1, r));
      if (!(r > 0 && own.has(i - g.cols))) add(at(c + 1, r), at(c, r));
      if (!(c > 0 && own.has(i - 1))) add(at(c, r), at(c, r + 1));
    }
    const rings: XY[][] = [];
    while (edges.size) {
      const start = edges.keys().next().value!, ring: XY[] = [];
      let cur = start, dir = 0;
      do {
        ring.push([cur % W, Math.floor(cur / W)]);
        const e = edges.get(cur)!;
        // Two patches corners meeting: turn left, so that rings touch but never cross.
        const left = dir === 1 ? -W : dir === -W ? -1 : dir === -1 ? W : 1, pick = e.length > 1 ? Math.max(0, e.findIndex((x) => x - cur === left)) : 0, next = e[pick];
        e.splice(pick, 1); if (!e.length) edges.delete(cur);
        dir = next - cur; cur = next;
      } while (cur !== start);
      rings.push(ring.filter((q, i) => { const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length]; return (q[0] - a[0]) * (b[1] - q[1]) !== (q[1] - a[1]) * (b[0] - q[0]); }));
    }
    // Rows grow southwards, so a counter-clockwise outer ring has a negative sum here.
    const area = (r: XY[]) => r.reduce((s, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return s + x * v - u * y; }, 0);
    rings.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
    return { zone: zones[p[0]]!, cells: p.length, rings: rings.map((r) => r.map(([c, l]) => fromUtm({ x: g.x0 + c * g.pixel, y: g.y0 - l * g.pixel, zone: g.zone, north: g.north }))) };
  });
}
