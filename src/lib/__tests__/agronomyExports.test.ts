import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fromArrayBuffer } from 'geotiff';
import * as E from '../agronomy/exports';
import { FORMS, validateRecord } from '../agronomy/forms';
import { fromUtm, polygonArea, type LonLat } from '../agronomy/geo';
import { openFiles } from '../agronomy/gis/open';
import { writeGeoTIFF, type Files } from '../agronomy/gis/write';
import { INDEX_KEYS, indexStats, type Grid } from '../agronomy/indices';
import { balancedRates, extendZones, kmeansBreaks, meanGrid, zonePolygons, zoning } from '../agronomy/vra';
import { zip } from '../agronomy/sheets';

// A 20 × 16 cell field near Yamoussoukro with a gradient, a cloud and cut corners.
const base = { zone: 30, north: true, x0: 250_000, y0: 754_000, pixel: 10, cols: 20, rows: 16 };
const inside = (c: number, r: number) => c + r >= 4 && c < 19 && r < 15;
const wave = (c: number, r: number) => 0.3 + 0.02 * c + 0.05 * Math.sin(r / 2) + ((c * 7 + r * 13) % 5) * 0.004;
const make = (f: (c: number, r: number) => number | null): (number | null)[] => Array.from({ length: base.cols * base.rows }, (_, i) => { const c = i % base.cols, r = Math.floor(i / base.cols), v = inside(c, r) ? f(c, r) : null; return v == null ? null : Math.round(v * 1000) / 1000; });
const cloud = (c: number, r: number) => c > 8 && c < 12 && r > 5 && r < 9;
const values = make((c, r) => (cloud(c, r) ? null : wave(c, r))), grid: Grid = { ...base, values };
const at = (c: number, r: number): LonLat => fromUtm({ x: base.x0 + c * 10, y: base.y0 - r * 10, zone: 30, north: true });
const boundary = [at(4, 0), at(19, 0), at(19, 15), at(0, 15), at(0, 4)];

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const plots: E.PlotRow[] = ['P-A', 'P-B', 'P-C'].map((code, i) => ({ id: id(10 + i), project_id: id(1), code, name: i ? `Parcelle ${code}` : 'Parcelle d\'essai "Éléonore"; n°1', system: 'open_field', area_m2: i === 2 ? null : 27_800, boundary: i === 2 ? null : boundary.map(([x, y]): LonLat => [x + i * 0.003, y]), lat: 6.8, lon: -5.2, soil: null, irrigation: 'drip' }));
const cycles: E.CycleRow[] = plots.map((p, i) => ({ id: id(20 + i), plot_id: p.id, crop: 'tomato', variety: null, planted_on: '2026-08-01', ended_on: null, density_m2: 2.5, target_yield: 60 }));
const records: E.RecordRow[] = [];
for (const [pi, p] of plots.entries()) for (const f of FORMS) for (let w = 0; w < 8; w++) {
  const data: Record<string, any> = {};
  for (const x of f.fields) {
    if (x.type === 'select') data[x.key] = x.options![w % x.options!.length][0];
    else if (x.type === 'text') data[x.key] = w ? `Texte ${w}` : "L'eau; \"test\"\n=1+1 \\ é";
    else if (x.type === 'list') data[x.key] = [2, 2.1, 1.9, 2.05];
    else { const lo = x.lo ?? x.min!, hi = Math.min(x.hi ?? x.max!, 1000); data[x.key] = x.type === 'int' ? Math.round(lo + ((hi - lo) * (w + 1 + pi)) / 12) : Number((lo + ((hi - lo) * ((w * 3 + pi * 2) % 11)) / 12).toFixed(3)); }
  }
  if (f.type === 'soil') Object.assign(data, { sand_pct: 60, silt_pct: 25, clay_pct: 15 });
  if (f.type === 'yield') Object.assign(data, { harvest_kg: 1500 + w * 90 + pi * 200 + (w % 2) * 300, marketable_kg: 1200 });
  if (f.type === 'fertigation') Object.assign(data, { supply_ml: 1000, drain_ml: 200 + w });
  if (f.type === 'health') Object.assign(data, { inspected: 100, affected: w });
  if (f.type === 'input') Object.assign(data, { n_pct: 10 + w, p2o5_pct: 5, k2o_pct: 20 });
  if (f.type === 'climate') Object.assign(data, { tmin: 20 + (w % 3), tmax: 30 + w / 2 });
  const v = validateRecord(f.type, data, { area_m2: p.area_m2, density: 2.5, crop: 'tomato' });
  records.push({ id: id(1000 + records.length), type: f.type, project_id: id(1), plot_id: p.id, cycle_id: cycles[pi].id, recorded_at: `2026-${String(9 + Math.floor(w / 3)).padStart(2, '0')}-${String(5 + w).padStart(2, '0')}T08:30:00+00:00`, treatment: w % 2 ? 'T1' : "T0 (témoin d'essai)", data: v.values, derived: v.derived, notes: w ? null : '=HYPERLINK("x")', source: 'manual', status: 'valid' });
}
const scenes: E.SceneRow[] = plots.slice(0, 2).flatMap((p, i) => ['2026-09-01', '2026-10-01', '2026-11-01'].map((d, k): E.SceneRow => {
  const g = Object.fromEntries(INDEX_KEYS.map((x, j) => [x, values.map((v) => (v == null ? null : Math.round((v + k * 0.05 - j * 0.1) * 1000) / 1000))]));
  return { id: id(500 + i * 10 + k), plot_id: p.id, acquired_at: `${d}T10:50:00+00:00`, clear_pct: 95, stats: Object.fromEntries(INDEX_KEYS.map((x) => [x, indexStats(g[x])])), grid: { ...base, ...g } as E.SceneGrid };
}));
const data: E.Dataset = { projects: [{ id: id(1), name: "Ferme de l'Étang", client_name: null, country: 'CI', location: null, status: 'active', start_date: '2026-08-01', end_date: null }], plots, cycles, records, scenes, today: '2026-12-13' };
const empty: E.Dataset = { projects: [], plots: [], cycles: [], records: [], scenes: [], today: '2026-12-13' };
const get = (f: Files, name: string) => { const x = f.find(([n]) => n === name); if (!x) throw new Error(`${name} missing: ${f.map((y) => y[0]).join(', ')}`); return x[1]; };

const zones = zoning(grid, { k: 3, method: 'kmeans', minHa: 0.05, boundary })!, rates = balancedRates(zones.counts, 100, 20, 'low');
const vra = (unit = 'kg/ha'): E.Vra => ({ task: { plot: { code: 'P-A', name: plots[0].name, area_m2: 27_800, boundary }, farm: 'Ferme', product: 'Urée 46 %', unit }, grid, zoning: zones, rates, layer: 'NDVI', date: '2026-11-01' });

describe('zoning', () => {
  it('k-means separates obvious groups and never changes', () => { const v = [1, 1.1, 0.9, 5, 5.2, 4.8, 9, 9.1]; const b = kmeansBreaks(v, 3); expect(b[0]).toBeCloseTo(3, 1); expect(b[1]).toBeCloseTo(7, 0); expect(kmeansBreaks([...v].reverse(), 3)).toEqual(b); });
  it('fills clouded cells, keeps every cell of the plot and removes small patches', () => {
    expect(zones.filled).toBe(9);
    expect(zones.counts.reduce((a, b) => a + b)).toBe(values.filter((v) => v != null).length + 9);
    for (const p of zonePolygons(grid, zones.zones)) expect(p.cells * 0.01).toBeGreaterThanOrEqual(0.05 - 1e-9);
    expect(zones.means[0]).toBeLessThan(zones.means[1]); expect(zones.means[1]).toBeLessThan(zones.means[2]); expect(zones.r2).toBeGreaterThan(0.7);
  });
  it('a uniform field or too few pixels gives no zones', () => { expect(zoning({ ...grid, values: values.map((v) => (v == null ? null : 0.5)) }, { k: 3, method: 'kmeans' })).toBeNull(); expect(zoning({ ...base, cols: 2, rows: 2, values: [1, 2, 3, 4] }, { k: 3, method: 'quantile' })).toBeNull(); });
  it('combining dates ignores the level of each date and clouds', () => {
    const full = make(wave), m = meanGrid([{ ...base, values: full }, { ...base, values: full.map((v, i) => (v == null || i % 20 > 14 ? null : v + 0.2)) }])!, i = 10 * 20 + 3, j = 10 * 20 + 13;
    expect(m.used).toBe(2);
    expect(m.grid.values[j]! - m.grid.values[i]!).toBeCloseTo(full[j]! - full[i]!, 3);
  });
  it('outlines have exactly the area of their cells, gaps included', () => {
    const z = Array(25).fill(0); z[12] = 1; z[0] = null; z[6] = null; // a hole, a missing corner and a diagonal contact
    const g: Grid = { ...base, cols: 5, rows: 5, values: z };
    for (const p of zonePolygons(g, z)) expect((polygonArea(p.rings[0]) - p.rings.slice(1).reduce((s, r) => s + polygonArea(r), 0)) / (p.cells * 100)).toBeCloseTo(1, 2);
    expect(zonePolygons(g, z).find((p) => p.zone === 0)!.rings.length).toBeGreaterThan(1);
  });
  it('suggested rates keep the total and follow the direction', () => {
    const q = (r: number[]) => r.reduce((s, x, i) => s + x * zones.counts[i], 0) / zones.counts.reduce((a, b) => a + b);
    expect(q(rates)).toBeCloseTo(100, 9); expect(rates[0]).toBeGreaterThan(rates[2]); expect(rates[0] / rates[2]).toBeCloseTo(1.5, 9);
    const h = balancedRates(zones.counts, 100, 20, 'high'); expect(q(h)).toBeCloseTo(100, 9); expect(h[0]).toBeLessThan(h[2]);
  });
});

describe('GIS and machine files', () => {
  it('GeoTIFF keeps position, values and empty pixels', async () => {
    const t = writeGeoTIFF(base, [{ name: 'NDVI', values }, { name: 'Ré <b>', values: values.map((v) => (v == null ? null : -v)) }]), img = await (await fromArrayBuffer(t.buffer as ArrayBuffer)).getImage();
    expect(img.getOrigin().slice(0, 2)).toEqual([250_000, 754_000]); expect((img.getGeoKeys() as any).ProjectedCSTypeGeoKey).toBe(32630); expect(img.getGDALNoData()).toBe(-9999);
    const [a, b] = (await img.readRasters()) as unknown as Float32Array[];
    values.forEach((v, i) => { expect(a[i]).toBeCloseTo(v ?? -9999, 5); expect(b[i]).toBeCloseTo(v == null ? -9999 : -v, 5); });
  });
  it('the Shapefile is read back with the same zones, rates and area', async () => {
    const f = E.vraPack(vra(), 'fr').filter(([n]) => n.startsWith('Rx/')), r = await openFiles([{ name: 'rx.zip', blob: new Blob([zip(f) as BlobPart]) }]), l = r.layers[0];
    expect(l.features.length).toBe(zonePolygons(grid, zones.zones).length);
    expect(l.features.reduce((s, x) => s + Number(x.p.quantity), 0)).toBeCloseTo(zones.counts.reduce((s, n, i) => s + n * 0.01 * rates[i], 0), 3);
    expect(l.features[0].p.product).toBe('Urée 46 %');
  });
  it('ISOXML holds the dose in official ISOBUS units, from south to north', () => {
    for (const [unit, per] of [['kg/ha', 100], ['L/ha', 10_000], ['plants/ha', 0.1]] as const) {
      const f = E.vraPack(vra(unit), 'fr'), x = String(get(f, 'TASKDATA/TASKDATA.XML')), b = get(f, 'TASKDATA/GRD00001.bin') as Uint8Array, d = new DataView(b.buffer), a = (k: string) => x.match(new RegExp(`<GRD[^>]* ${k}="([^"]+)"`))![1];
      const cols = Number(a('E')), rows = Number(a('F')); expect(b.length).toBe(cols * rows * 4); expect(Number(a('H'))).toBe(b.length);
      const seen = new Set<number>(); for (let i = 0; i < cols * rows; i++) seen.add(d.getInt32(i * 4, true));
      expect([...seen].sort((p, q) => p - q)).toEqual([0, ...rates.map((r) => Math.round(r * per))].sort((p, q) => p - q));
      // A known point: centre of cell (15, 3).
      const [lon, lat] = at(15.5, 3.5), c = Math.floor((lon - Number(a('B'))) / Number(a('D'))), r = Math.floor((lat - Number(a('A'))) / Number(a('C')));
      expect(d.getInt32((r * cols + c) * 4, true)).toBe(Math.round(rates[zones.zones[3 * 20 + 15]!] * per));
    }
    expect(() => E.vraPack({ ...vra('m³/ha'), rates: [500, 1, 1] }, 'fr')).toThrow(/ISOBUS/);
  });
  it('the machine map reaches one cell past the plot', () => { const w = extendZones(grid, zones.zones); expect(w[3 * 20 + 19]).toBe(zones.zones[3 * 20 + 18]); expect(w[0]).toBeNull(); });
});

describe('data packs', () => {
  it('every measurement points to a known record, plot and variable, once', () => {
    const t = Object.fromEntries(E.buildTables(data).map((x) => [x.name, x])), ids = (n: string) => new Set(t[n].rows.map((r) => r[0])), R = ids('records'), P = ids('plots'), V = ids('variables');
    expect(V.size).toBe(t.variables.rows.length); expect(t.measurements.rows.length).toBeGreaterThan(1000);
    expect(t.measurements.rows.every((r) => R.has(r[0]) && P.has(r[1]) && V.has(r[2]))).toBe(true);
    expect(new Set(t.measurements.rows.map((r) => `${r[0]}|${r[2]}`)).size).toBe(t.measurements.rows.length);
    // Every calculated number of the platform is exported.
    for (const r of records) for (const [k, v] of Object.entries(r.derived)) if (typeof v === 'number') expect(V.has(`${r.type}.${k}`), `${r.type}.${k}`).toBe(true);
    for (const x of Object.values(t)) for (const r of x.rows) expect(r.length, x.name).toBe(x.columns.length);
  });
  it('all packs build, in both languages, with and without data', () => {
    for (const d of [data, empty]) for (const lang of ['fr', 'en'] as const) for (const make of [E.workspacePack, E.sqlPack, E.rPack, E.pythonPack, E.powerBiPack, E.qgisPack, E.koboPack]) {
      const f = make(d, lang), names = f.map((x) => x[0]);
      expect(new Set(names).size).toBe(names.length); expect(names).toContain(lang === 'fr' ? 'LISEZ-MOI.txt' : 'README.txt');
      for (const [n, c] of f) if (typeof c === 'string') expect(c, n).not.toMatch(/undefined|\[object|NaN\b/);
    }
  });
});

// AGRO_DUMP=folder writes the packs to disk, to open them in other software.
it.runIf(process.env.AGRO_DUMP)('dump', () => {
  const write = (dir: string, f: Files) => { for (const [n, c] of f) { const p = join(process.env.AGRO_DUMP!, dir, n); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, c); } writeFileSync(join(process.env.AGRO_DUMP!, `${dir}.zip`), zip(f)); };
  write('full', E.workspacePack(data, 'fr')); write('empty', E.workspacePack(empty, 'fr'));
  for (const u of ['kg/ha', 'L/ha']) write(`vra-${u.slice(0, 2).replace('/', '')}`, E.vraPack(vra(u), 'fr'));
});
