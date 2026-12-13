/** Vegetation indices, zoning and prescription maps. Reflectances are 0-1. */
import { fromUtm, type LonLat } from './geo';
import { quantile } from './stats';

const nd = (a: number, b: number): number | null => (a + b > 0 ? (a - b) / (a + b) : null);
export const ndvi = (nir: number, red: number) => nd(nir, red);
/** Red-edge index (Sentinel-2 B8A and B5): less saturation than NDVI in dense canopies, sensitive to nitrogen. */
export const ndre = (nir: number, redEdge: number) => nd(nir, redEdge);
/** Canopy moisture (Sentinel-2 B8A and B11). */
export const ndmi = (nir: number, swir: number) => nd(nir, swir);

/** Soil-adjusted index (Huete 1988) for open canopies where bare soil shows; needs reflectances, not raw pixel numbers. */
export const savi = (nir: number, red: number, l = 0.5): number | null => (nir + red > 0 ? ((1 + l) * (nir - red)) / (nir + red + l) : null);
/** Open water and waterlogged soil (McFeeters 1996). Not the Gao index of the same name, which is the NDMI above. */
export const ndwi = (green: number, nir: number) => nd(green, nir);

/** Indices calculated for every Sentinel-2 image, with the bands used. */
export const INDICES = {
  ndvi: { fr: 'Vigueur et couverture végétale', en: 'Vigour and canopy cover', bands: '(B08 - B04) / (B08 + B04)', pixel: 10 },
  ndre: { fr: 'Azote et couverts denses, quand le NDVI sature', en: 'Nitrogen and dense canopies, when NDVI saturates', bands: '(B8A - B05) / (B8A + B05)', pixel: 20 },
  savi: { fr: 'Jeunes cultures et couverts ouverts : corrige l’effet du sol nu', en: 'Young crops and open canopies: corrects for bare soil', bands: '1.5 * (B08 - B04) / (B08 + B04 + 0.5)', pixel: 10 },
  ndwi: { fr: 'Eau de surface et sols engorgés (McFeeters)', en: 'Surface water and waterlogged soil (McFeeters)', bands: '(B03 - B08) / (B03 + B08)', pixel: 10 },
  ndmi: { fr: 'Eau dans le feuillage (aussi appelé NDWI de Gao)', en: 'Canopy water (also called Gao NDWI)', bands: '(B8A - B11) / (B8A + B11)', pixel: 20 },
} as const;
export type IndexKey = keyof typeof INDICES;
export const INDEX_KEYS = Object.keys(INDICES) as IndexKey[];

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

export interface Prescription { total: number; areaHa: number; zones: { zone: number; rate: number; areaHa: number; quantity: number }[]; uniformTotal: number }
/** Quantity per zone for variable-rate application; rates in unit/ha. */
export function prescription(counts: number[], pixel: number, rates: number[]): Prescription {
  const cell = (pixel * pixel) / 10_000;
  const zones = counts.map((n, zone) => ({ zone, rate: rates[zone] ?? 0, areaHa: n * cell, quantity: n * cell * (rates[zone] ?? 0) }));
  const areaHa = zones.reduce((s, z) => s + z.areaHa, 0);
  return { zones, areaHa, total: zones.reduce((s, z) => s + z.quantity, 0), uniformTotal: areaHa * (rates.reduce((s, r) => s + r, 0) / rates.length) };
}
