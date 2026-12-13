/**
 * GIS and irrigation-software files. The fixtures were written by GDAL 3.10
 * (the engine of QGIS), rasterio and ezdxf; expected values come from PROJ and
 * shapely, so nothing here is checked against our own calculations.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { openFiles } from '../agronomy/gis/open';
import { crsFromEpsg, crsFromText, crsFromWkt, projector } from '../agronomy/gis/crs';
import { areaOf, evaluate, gridPolygons, interpolate, lengthOf, layerGeoJSON, numericFields, plotGrid, plotRing, rasterInPlot, summarise, toWgs84, totalsBy, vertices } from '../agronomy/gis/process';
import { readGeoJSON, readTable, readWkt } from '../agronomy/gis/vector';
import { localFrame, toDXF, type LonLat } from '../agronomy/geo';
import { indexStats } from '../agronomy/indices';

const DIR = new URL('./fixtures/gis/', import.meta.url), bytes = (n: string) => readFileSync(new URL(n, DIR)), file = (n: string, as = n) => ({ name: as, blob: new Blob([bytes(n)]) });
const E = JSON.parse(bytes('expected.json').toString()), OUTER: LonLat[] = E.outer;
/** Metres between two positions. */
const gap = (a: LonLat, b: LonLat) => Math.hypot(...localFrame(a).to(b));

describe('coordinate systems (against PROJ)', () => {
  for (const c of E.crs) it(`EPSG:${c.epsg}`, () => {
    const p = projector(crsFromEpsg(c.epsg)!);
    expect(gap(p.to(c.xy), c.lonlat)).toBeLessThan(0.01);
    expect(Math.hypot(...p.from(p.to(c.xy)).map((v, i) => Math.abs(v) - Math.abs(c.xy[i])) as [number, number])).toBeLessThan(0.01);
    for (const w of [c.wkt1, c.esri]) {
      const k = crsFromWkt(w)!;
      expect(k, w).toBeTruthy(); expect(k.note).toBeUndefined();
      expect(gap(projector(k).to(c.xy), c.lonlat)).toBeLessThan(0.01);
      // Same grid when the file carries no EPSG code at all.
      const bare = crsFromWkt(w.replace(/,\s*AUTHORITY\["EPSG","\d+"\]/g, ''));
      if (bare) expect(gap(projector(bare).to(c.xy), c.lonlat)).toBeLessThan(0.01);
    }
  });
  it('reads ESRI southern Lo files with negative northings', () => { const c = E.crs.find((x: any) => x.epsg === 2052); expect(gap(projector(crsFromEpsg(2052)!).to([-c.xy[0], -c.xy[1]]), c.lonlat)).toBeLessThan(0.01); });
  it('warns on an unlisted datum and refuses nonsense', () => {
    expect(crsFromWkt('GEOGCS["GCS_Foo",DATUM["D_Foo",SPHEROID["Clarke_1866",6378206.4,294.9786982]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]]')!.note).toBeTruthy();
    expect(crsFromText('32630')!.epsg).toBe(32630); expect(crsFromText('EPSG:999999')).toBeNull(); expect(crsFromText('hello')).toBeNull();
  });
});

describe('shapefile', () => {
  for (const code of [32630, 2041, 4326, 2040]) it(`EPSG:${code}, zipped in a folder`, async () => {
    const r = await openFiles([file(`poly_${code}.zip`)]);
    expect(r.notes).toEqual([]); expect(r.layers).toHaveLength(1);
    const l = r.layers[0], f = toWgs84(l.features, l.crs!);
    expect(l.features.map((x) => x.p.NOM)).toEqual(['Bloc Nord é', 'Bloc Sud']); expect(l.features.map((x) => x.p.RDT)).toEqual([42.5, -3.25]); expect(l.features[1].p.NB).toBeNull();
    expect(f[0].g.kind === 'polygon' && f[0].g.parts[0].length).toBe(2); expect(f[1].g.parts).toHaveLength(2);
    for (const p of E.poly.lonlat) expect(Math.min(...vertices(f[0].g).map((v) => gap(v, p)))).toBeLessThan(0.02);
    f.forEach((x, i) => expect(Math.abs(areaOf(x.g)! / E.poly.area_geod[i] - 1)).toBeLessThan(2e-5));
  });
  it('explains missing parts', async () => { const r = await openFiles([{ name: 'a.dbf', blob: new Blob(['x']) }]); expect(r.notes[0].fr).toContain('.shp'); });
});

describe('GeoPackage', () => {
  it('reads every row, long text, big integers and 3D points', async () => {
    const r = await openFiles([file('projet.gpkg')]), l = r.layers.find((x) => x.name === 'points rendement')!, f = toWgs84(l.features, l.crs!);
    expect(r.layers).toHaveLength(2); expect(l.features).toHaveLength(E.gpkg.n);
    expect(gap(f[0].g.parts[0] as LonLat, E.gpkg.first)).toBeLessThan(0.01); expect(gap(f.at(-1)!.g.parts[0] as LonLat, E.gpkg.last)).toBeLessThan(0.01);
    expect(l.features.reduce((s, x) => s + (x.p.rendement as number), 0)).toBeCloseTo(E.gpkg.sum, 6);
    expect((l.features[0].p.note as string).length).toBe(E.gpkg.note0); expect(l.features.at(-1)!.p.i).toBe(E.gpkg.ilast); expect(l.features[10].p.z).toBeCloseTo(1.01, 6);
    expect(numericFields(l)).toEqual(expect.arrayContaining(['rendement', 'i', 'z'])); expect(numericFields(l)).not.toContain('note');
    const s = summarise(f, OUTER, ['rendement']);
    expect(s.n).toBe(E.gpkg.inOuter.n); expect(s.values.rendement.mean).toBeCloseTo(E.gpkg.inOuter.mean, 6); expect(s.values.rendement.sum).toBeCloseTo(E.gpkg.inOuter.sum, 5);
  });
  it('interpolates a known surface and reports its error', async () => {
    const r = await openFiles([file('projet.gpkg')]), l = r.layers.find((x) => x.name === 'points rendement')!, m = interpolate(toWgs84(l.features, l.crs!), 'rendement', OUTER)!, g = m.grid;
    const err = g.values.flatMap((v, i) => (v == null ? [] : [v - (20 + 0.05 * (g.x0 + ((i % g.cols) + 0.5) * g.pixel - 248400) + 0.02 * (g.y0 - (Math.floor(i / g.cols) + 0.5) * g.pixel - 754400))]));
    expect(err.length).toBeGreaterThan(3000); expect(Math.sqrt(err.reduce((s, e) => s + e * e, 0) / err.length)).toBeLessThan(0.1); expect(m.rmse!).toBeLessThan(0.15); expect(m.sd).toBeGreaterThan(2);
  });
  it('leaves cells far from every point empty', async () => {
    const r = await openFiles([file('projet.gpkg')]), l = r.layers.find((x) => x.name === 'points rendement')!, f = toWgs84(l.features, l.crs!).filter((x) => (x.g.parts[0] as LonLat)[0] < OUTER[0][0] + 0.0009), m = interpolate(f, 'rendement', OUTER)!, all = interpolate(toWgs84(l.features, l.crs!), 'rendement', OUTER)!, n = (g: typeof m) => g.grid.values.filter((v) => v != null).length;
    expect(n(m) / n(all)).toBeGreaterThan(0.45); expect(n(m) / n(all)).toBeLessThan(0.6);
  });
  it('refuses a damaged file without hiding the others', async () => { const r = await openFiles([{ name: 'bad.gpkg', blob: new Blob([bytes('projet.gpkg').subarray(0, 60_000)]) }, file('wgs.geojson')]); expect(r.notes).toHaveLength(1); expect(r.layers).toHaveLength(1); });
});

describe('GeoJSON, KML, GPX, ISOXML, WKT', () => {
  it('projected and plain GeoJSON, KML agree', async () => {
    for (const n of ['utm.geojson', 'wgs.geojson', 'parcelles.kml']) {
      const l = (await openFiles([file(n)])).layers[0], f = toWgs84(l.features, l.crs!);
      expect(f).toHaveLength(2); expect(Math.abs(areaOf(f[0].g)! / E.poly.area_geod[0] - 1), n).toBeLessThan(2e-5); if (!n.endsWith('kml')) expect(f[0].p.RDT, n).toBe(42.5); else expect(f[0].p.name).toBe('Bloc Nord é'); // this KML writer shuffles its own attributes
    }
  });
  it('GPX track', async () => { const l = (await openFiles([file('piste.gpx')])).layers[0]; expect(l.kind).toBe('line'); expect(lengthOf(l.features[0].g)).toBeGreaterThan(200); });
  it('ISOXML field', async () => { const l = (await openFiles([file('TASKDATA.XML')])).layers[0]; expect(l.features[0].p).toMatchObject({ name: 'Champ 1', code: 'P-01' }); expect(areaOf(l.features[0].g)! / (E.poly.area_geod[0] + 900)).toBeCloseTo(1, 3); });
  it('WKT', () => { expect(readWkt('MULTIPOLYGON (((0 0,4 0,4 4,0 0),(1 1,2 1,2 2,1 1)),((9 9,10 9,10 10,9 9)))')!.parts.map((p: any) => p.length)).toEqual([2, 1]); expect(readWkt('POINT Z (1 2 3)')!.parts[0]).toEqual([1, 2]); expect(readWkt('x')).toBeNull(); });
  it('export and re-import keep the geometry', async () => { const l = (await openFiles([file('poly_4326.zip')])).layers[0], b = readGeoJSON('x', JSON.stringify(layerGeoJSON(l.features)))[0]; expect(b.features).toEqual(l.features); });
});

describe('DXF', () => {
  it('drawing in millimetres: layers, arcs, blocks, attributes', async () => {
    const r = await openFiles([file('plan_mm.dxf')]), line = r.layers.find((l) => l.kind === 'line')!, poly = r.layers.find((l) => l.kind === 'polygon')!, pt = r.layers.find((l) => l.kind === 'point')!;
    const flat = (g: any) => g.parts.reduce((s: number, p: any) => s + p.slice(1).reduce((t: number, q: any, i: number) => t + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0), 0), by = (la: string) => line.features.filter((f) => f.p.layer === la);
    expect(line.crs).toBeNull(); expect(line.notes.some((n) => n.fr.includes('mm'))).toBe(true);
    expect(flat(by('MAIN_PIPE')[0].g)).toBeCloseTo(150, 6); expect(flat(by('MAIN_PIPE')[1].g)).toBeCloseTo(50, 6);
    expect(flat(by('Conduite_é')[0].g) / (Math.PI * 10)).toBeCloseTo(1, 2); expect(flat(by('Conduite_é')[1].g) / (Math.PI * 10)).toBeCloseTo(1, 2);
    const arc = by('Conduite_é')[0].g.parts[0] as [number, number][]; expect(Math.min(...arc.map((p) => p[1]))).toBeCloseTo(754390, 1); // positive bulge runs counter-clockwise
    const block = line.features.filter((f) => f.p.block === 'RESEAU'); expect(block).toHaveLength(13); expect(flat(block[0].g)).toBeCloseTo(20, 6); expect((block[1].g.parts[0] as any)[0]).toEqual([expect.closeTo(248458, 6), expect.closeTo(754460, 6)]);
    expect(poly.features.filter((f) => f.p.layer === 'SERRE')).toHaveLength(2);
    expect(pt.features.find((f) => f.p.block === 'POMPE')!.p).toMatchObject({ DEBIT: 12.5, layer: 'PUMP' }); expect(pt.features.find((f) => f.p.text)!.p.text).toBe('Vanne Ø63');
  });
  it('old R12 drawing', async () => { const r = await openFiles([file('plan_r12.dxf')]); expect(r.layers.find((l) => l.kind === 'polygon')!.features[0].g.parts[0]).toHaveLength(1); expect(r.layers.find((l) => l.kind === 'point')!.features[0].p.z).toBe(310.5); });
  it('our own export comes back at the same place', async () => {
    const l = (await openFiles([{ name: 'a.dxf', blob: new Blob([toDXF([{ layer: 'plot', name: 'a', kind: 'polygon', coords: OUTER }, { layer: 'main', name: 'b', kind: 'line', coords: OUTER.slice(0, 2) }])]) }])).layers.find((x) => x.kind === 'polygon')!;
    vertices(toWgs84(l.features, l.crs!)[0].g).forEach((v, i) => expect(gap(v, OUTER[i])).toBeLessThan(0.002));
  });
});

describe('EPANET, tables, QGIS project', () => {
  it('network with bends', async () => { const r = await openFiles([file('reseau.inp')]), l = r.layers.find((x) => x.kind === 'line')!; expect(l.features[0].g.parts[0]).toHaveLength(3); expect(l.features[1].p).toMatchObject({ id: 'P2', diameter: 63, length: 60 }); expect(totalsBy(l.features, 'diameter').map((t) => t.value)).toEqual(expect.arrayContaining(['90', '63'])); });
  it('French CSV in Windows encoding', async () => { const l = (await openFiles([file('rendement.csv')])).layers[0]; expect(l.features).toHaveLength(30); expect(l.crs!.epsg).toBe(4326); expect(gap(l.features[0].g.parts[0] as LonLat, E.gpkg.first)).toBeLessThan(0.01); expect(l.features[0].p['Variété']).toBe('Cobra é'); expect(typeof l.features[0].p['Rendement (t/ha)']).toBe('number'); });
  it('survey file without titles', async () => { const l = (await openFiles([file('survey.txt')])).layers[0]; expect(l.crs).toBeNull(); expect(l.features[1].g.parts[0]).toEqual([248410, 754405]); expect(l.features[1].p).toMatchObject({ z: 251, code: 'BORNE' }); });
  it('table without coordinates is not a layer', () => expect(readTable('x', [['Date', 'Parcelle', 'Hauteur'], ['2026-01-01', 'P-A', '12']])).toBeNull());
  it('links a .qgz project to its files', async () => {
    const z = await openFiles([file('ferme.qgz'), file('projet.gpkg')]);
    expect(z.project!.title).toBe('Ferme pilote'); expect(z.project!.layers.map((l) => l.found)).toEqual([false, true, false]); expect(z.layers.some((l) => l.name === 'Moisson')).toBe(true);
  });
  it('never reads a truncated file in silence', async () => {
    for (const n of ['ndvi.tif', 'multi.tif', 'plan_mm.dxf', 'plan_r12.dxf', 'parcelles.kml', 'piste.gpx', 'TASKDATA.XML', 'wgs.geojson', 'poly_32630.zip', 'grille.asc', 'projet.gpkg', 'ferme.qgz']) for (const part of [0.3, 0.6, 0.97]) {
      const b = bytes(n), r = await openFiles([{ name: n, blob: new Blob([b.subarray(0, Math.floor(b.length * part))]) }]);
      expect(r.layers.length + r.rasters.length, `${n} ${part}`).toBe(0); expect(r.notes.length, `${n} ${part}`).toBeGreaterThan(0);
    }
  });
  it('closed formats explain the way out', async () => { const r = await openFiles([{ name: 'x.dwg', blob: new Blob(['x']) }, { name: 'y.dez', blob: new Blob(['x']) }, { name: 'z.abc', blob: new Blob(['x']) }]); expect(r.notes.map((n) => n.fr).join()).toMatch(/DXF.*IRRICAD.*non géré/s); });
});

describe('rasters (against rasterio)', () => {
  it('NDVI inside a plot: statistics, no-data and position', async () => {
    const r = (await openFiles([file('ndvi.tif')])).rasters[0], s = (await rasterInPlot(r, { kind: 'band', a: 0 }, OUTER))!;
    expect(r.crs!.epsg).toBe(32630); expect(Math.abs(s.pixels / E.ndvi.n - 1)).toBeLessThan(3e-4);
    expect(s.stats.mean).toBeCloseTo(E.ndvi.mean, 4); expect(s.stats.sd).toBeCloseTo(E.ndvi.sd, 4); expect(s.stats.min).toBeCloseTo(E.ndvi.min, 3); expect(s.stats.max).toBeCloseTo(E.ndvi.max, 3); expect(s.full).toBe(true); expect(s.coverage).toBeGreaterThan(99);
    const g = s.grid, e = g.values.flatMap((v, i) => (v == null ? [] : [Math.abs(v - (0.3 + 0.002 * (g.x0 + ((i % g.cols) + 0.5) * g.pixel - 248400) + 0.001 * (g.y0 - (Math.floor(i / g.cols) + 0.5) * g.pixel - 754400)))])); expect(e.length).toBeGreaterThan(1000); expect(indexStats(e)!.p90).toBeLessThan(0.0012);
  });
  it('NDVI calculated from bands in a national grid', async () => { const r = (await openFiles([file('multi.tif')])).rasters[0]; expect(r.crs!.epsg).toBe(2041); expect((await rasterInPlot(r, { kind: 'nd', a: 1, b: 0 }, OUTER))!.stats.mean).toBeCloseTo(E.multi.mean, 4); });
  it('transparent pixels of an orthophoto are left out', async () => { const r = (await openFiles([file('ortho.tif')])).rasters[0], s = (await rasterInPlot(r, { kind: 'vari', r: 0, g: 1, b: 2 }, OUTER))!; expect(r.bands).toBe(3); expect(s.stats.mean).toBeCloseTo(60 / 180, 6); expect(s.coverage).toBeGreaterThan(40); expect(s.coverage).toBeLessThan(60); });
  it('JPEG orthophoto: true colours and internal mask', async () => {
    const r = (await openFiles([file('drone_jpeg.tif')])).rasters[0], m = async (f: any) => (await rasterInPlot(r, f, OUTER))!;
    for (const [k, a] of [['r', 0], ['g', 1], ['b', 2]] as const) expect((await m({ kind: 'band', a })).stats.mean, k).toBeCloseTo(E.jpeg[k], 0);
    const v = await m({ kind: 'vari', r: 0, g: 1, b: 2 }); expect(Math.abs(v.stats.mean - E.jpeg.vari)).toBeLessThan(0.005); expect(Math.abs(v.coverage - E.jpeg.cover)).toBeLessThan(0.5);
    expect(Math.abs((await rasterInPlot(r, { kind: 'vari', r: 0, g: 1, b: 2 }, OUTER, 40_000))!.stats.mean - E.jpeg.vari)).toBeLessThan(0.02);
  });
  it('pixel-is-point and ASCII grids', async () => {
    const r = (await openFiles([file('point.tif')])).rasters[0]; expect([r.x0, r.y0]).toEqual([E.point[2], E.point[5]]);
    const a = (await openFiles([file('grille.asc')])).rasters[0], w = (await a.read([248400, 754400, 248440, 754430], 1e6))!; expect([a.x0, a.y0]).toEqual([248400, 754430]); expect([...w.bands[0]]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, NaN, 11, 12]);
  });
  it('a plot outside the image gives nothing', async () => { const r = (await openFiles([file('ndvi.tif')])).rasters[0]; expect(await rasterInPlot(r, { kind: 'band', a: 0 }, OUTER.map(([x, y]) => [x + 1, y]))).toBeNull(); });
  it('a zero denominator is no data', () => expect(evaluate({ kind: 'nd', a: 0, b: 1 }, [new Float32Array([0]), new Float32Array([0])], 0)).toBeNaN());
});

describe('plots from layers', () => {
  it('polygon layer: area-weighted mean and cover', async () => {
    const l = (await openFiles([file('poly_32630.zip')])).layers[0], f = toWgs84(l.features, l.crs!), s = summarise(f, OUTER, ['RDT']);
    expect(s.values.RDT.mean).toBeCloseTo(42.5, 9); expect(s.coverage! / (100 * E.poly.area_geod[0] / (E.poly.area_geod[0] + 900))).toBeCloseTo(1, 2);
    const g = gridPolygons(f, 'RDT', OUTER); expect(new Set(g.values)).toEqual(new Set([null, 42.5]));
  });
  it('grids stay small and simplified outlines say by how much', () => {
    const g = plotGrid(OUTER); expect(g.cols * g.rows).toBeLessThanOrEqual(6200);
    const ring = Array.from({ length: 9000 }, (_, i): LonLat => [-5.27 + 0.002 * Math.cos(i / 9000 * 2 * Math.PI), 6.82 + 0.002 * Math.sin(i / 9000 * 2 * Math.PI)]), p = plotRing(ring);
    expect(p.ring.length).toBeLessThanOrEqual(2000); expect(p.tolerance).toBeLessThan(0.2); expect(plotRing(OUTER).tolerance).toBe(0);
  });
});
