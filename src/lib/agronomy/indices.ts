/** Vegetation indices, zoning and prescription maps. Reflectances are 0-1. */
import { fromUtm, type LonLat } from './geo';
import { quantile } from './stats';

const nd = (a: number, b: number): number | null => (a + b > 0 ? (a - b) / (a + b) : null);
export const ndvi = (nir: number, red: number) => nd(nir, red);
/** Red-edge index (Sentinel-2 B8A and B5): less saturation than NDVI in dense canopies, sensitive to nitrogen. */
export const ndre = (nir: number, redEdge: number) => nd(nir, redEdge);
/** Canopy moisture (Sentinel-2 B8A and B11). */
export const ndmi = (nir: number, swir: number) => nd(nir, swir);

export interface Grid { zone: number; north: boolean; /** Upper-left corner, UTM metres */ x0: number; y0: number; pixel: number; cols: number; rows: number; /** Row-major; null = outside the plot, cloud or no data */ values: (number | null)[] }
export interface IndexStats { n: number; mean: number; sd: number; cv: number | null; min: number; p10: number; median: number; p90: number; max: number }

export function indexStats(values: (number | null)[]): IndexStats | null {
  const v = values.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mean = v.reduce((s, x) => s + x, 0) / v.length, sd = v.length > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / (v.length - 1)) : 0;
  return { n: v.length, mean, sd, cv: mean ? (100 * sd) / Math.abs(mean) : null, min: v[0], p10: quantile(v, 0.1), median: quantile(v, 0.5), p90: quantile(v, 0.9), max: v[v.length - 1] };
}

/** Corner coordinates of one grid cell. */
export function cellRing(g: Grid, index: number): LonLat[] {
  const c = index % g.cols, r = Math.floor(index / g.cols), x = g.x0 + c * g.pixel, y = g.y0 - r * g.pixel, p = g.pixel;
  return ([[x, y], [x + p, y], [x + p, y - p], [x, y - p]] as const).map(([a, b]) => fromUtm({ x: a, y: b, zone: g.zone, north: g.north }));
}

/** Splits valid cells into k equal-count classes: 0 = weakest vegetation. */
export function managementZones(g: Grid, k = 3): { breaks: number[]; zones: (number | null)[]; counts: number[] } | null {
  const v = g.values.filter((x): x is number => x != null).sort((a, b) => a - b);
  if (v.length < k * 2) return null;
  const breaks = Array.from({ length: k - 1 }, (_, i) => quantile(v, (i + 1) / k));
  const zones = g.values.map((x) => (x == null ? null : breaks.filter((b) => x > b).length));
  return { breaks, zones, counts: Array.from({ length: k }, (_, i) => zones.filter((z) => z === i).length) };
}

export interface Prescription { total: number; areaHa: number; zones: { zone: number; rate: number; areaHa: number; quantity: number }[]; uniformTotal: number }
/** Quantity per zone for variable-rate application; rates in unit/ha. */
export function prescription(counts: number[], pixel: number, rates: number[]): Prescription {
  const cell = (pixel * pixel) / 10_000;
  const zones = counts.map((n, zone) => ({ zone, rate: rates[zone] ?? 0, areaHa: n * cell, quantity: n * cell * (rates[zone] ?? 0) }));
  const areaHa = zones.reduce((s, z) => s + z.areaHa, 0);
  return { zones, areaHa, total: zones.reduce((s, z) => s + z.quantity, 0), uniformTotal: areaHa * (rates.reduce((s, r) => s + r, 0) / rates.length) };
}
