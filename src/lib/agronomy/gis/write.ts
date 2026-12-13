/** GIS and machine files written by the platform: GeoTIFF, Shapefile, ISOXML (ISO 11783-10) and QGIS styles. */
import { closeRing, fromUtm, openRing, polygonArea, toUtm, type LonLat } from '../geo';
import type { Grid } from '../indices';

export type Files = [name: string, content: string | Uint8Array][];
const xml = (s: unknown) => String(s ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const NODATA = -9999;

/** Uncompressed 32-bit GeoTIFF in UTM WGS 84, one band per grid. All grids must share the same frame. */
export function writeGeoTIFF(g: Omit<Grid, 'values'>, bands: { name: string; values: (number | null)[] }[]): Uint8Array {
  const n = g.cols * g.rows, b = bands.length, enc = new TextEncoder();
  const ascii = (s: string) => enc.encode(s + '\0');
  const meta = `<GDALMetadata>${bands.map((x, i) => `<Item name="DESCRIPTION" sample="${i}" role="description">${xml(x.name)}</Item>`).join('')}</GDALMetadata>`;
  const epsg = (g.north ? 32600 : 32700) + g.zone;
  // [tag, type, values]; types: 2 ASCII, 3 short, 4 long, 12 double.
  const tags: [number, number, number[] | Uint8Array][] = [
    [256, 4, [g.cols]], [257, 4, [g.rows]], [258, 3, Array(b).fill(32)], [259, 3, [1]], [262, 3, [1]], [273, 4, bands.map((_, i) => i)], [277, 3, [b]], [278, 4, [g.rows]], [279, 4, Array(b).fill(n * 4)],
    [284, 3, [2]], ...(b > 1 ? [[338, 3, Array(b - 1).fill(0)] as [number, number, number[]]] : []), [339, 3, Array(b).fill(3)], [33550, 12, [g.pixel, g.pixel, 0]], [33922, 12, [0, 0, 0, g.x0, g.y0, 0]],
    [34735, 3, [1, 1, 0, 4, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg, 3076, 0, 1, 9001]], [42112, 2, ascii(meta)], [42113, 2, ascii(String(NODATA))],
  ];
  const size = { 2: 1, 3: 2, 4: 4, 12: 8 } as Record<number, number>;
  let extra = 8 + 2 + tags.length * 12 + 4;
  const where = tags.map(([, t, v]) => { const len = v.length * size[t]; if (len <= 4) return 0; extra += extra % 8 ? 8 - (extra % 8) : 0; const at = extra; extra += len; return at; });
  const start = extra + (extra % 8 ? 8 - (extra % 8) : 0), out = new Uint8Array(start + n * 4 * b), d = new DataView(out.buffer);
  tags.find((t) => t[0] === 273)![2] = bands.map((_, i) => start + i * n * 4);
  d.setUint16(0, 0x4949, true); d.setUint16(2, 42, true); d.setUint32(4, 8, true); d.setUint16(8, tags.length, true);
  tags.forEach(([tag, t, v], i) => {
    const p = 10 + i * 12, at = where[i] || p + 8;
    d.setUint16(p, tag, true); d.setUint16(p + 2, t, true); d.setUint32(p + 4, v.length, true);
    if (where[i]) d.setUint32(p + 8, where[i], true);
    for (let k = 0; k < v.length; k++) { if (t === 2) d.setUint8(at + k, v[k]); else if (t === 3) d.setUint16(at + k * 2, v[k], true); else if (t === 4) d.setUint32(at + k * 4, v[k], true); else d.setFloat64(at + k * 8, v[k], true); }
  });
  bands.forEach((x, j) => { for (let i = 0; i < n; i++) d.setFloat32(start + (j * n + i) * 4, x.values[i] ?? NODATA, true); });
  return out;
}

// ── Shapefile ─────────────────────────────────────────────────────────────
export const WGS84_PRJ = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
export interface PolygonRow { /** Outer ring then gaps */ rings: LonLat[][]; row: Record<string, string | number | null> }

/** Polygon Shapefile (WGS 84). Field names: 10 characters at most, as the format requires. */
export function writeShapefile(base: string, rows: PolygonRow[]): Files {
  const names = Object.keys(rows[0]?.row ?? {}), enc = new TextEncoder();
  const turn = (r: LonLat[], clockwise: boolean) => { const s = r.reduce((a, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return a + x * v - u * y; }, 0); return s < 0 === clockwise ? r : [...r].reverse(); };
  const box = (p: LonLat[]) => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];
  const recs = rows.map(({ rings }) => {
    const parts = rings.map((r, i) => closeRing(turn(openRing(r), i === 0))), pts = parts.flat(), len = 44 + parts.length * 4 + pts.length * 16, o = new Uint8Array(len), d = new DataView(o.buffer);
    d.setInt32(0, 5, true); box(pts).forEach((v, i) => d.setFloat64(4 + i * 8, v, true)); d.setInt32(36, parts.length, true); d.setInt32(40, pts.length, true);
    let k = 0; parts.forEach((p, i) => { d.setInt32(44 + i * 4, k, true); k += p.length; });
    pts.forEach(([x, y], i) => { d.setFloat64(44 + parts.length * 4 + i * 16, x, true); d.setFloat64(52 + parts.length * 4 + i * 16, y, true); });
    return o;
  });
  const whole = box(rows.flatMap((r) => r.rings[0]));
  const head = (bytes: number) => { const h = new Uint8Array(100), d = new DataView(h.buffer); d.setInt32(0, 9994); d.setInt32(24, bytes / 2); d.setInt32(28, 1000, true); d.setInt32(32, 5, true); whole.forEach((v, i) => d.setFloat64(36 + i * 8, v, true)); return h; };
  const shpLen = 100 + recs.reduce((s, r) => s + 8 + r.length, 0), shp = new Uint8Array(shpLen), shx = new Uint8Array(100 + recs.length * 8), ds = new DataView(shp.buffer), dx = new DataView(shx.buffer);
  shp.set(head(shpLen)); shx.set(head(shx.length));
  let at = 100;
  recs.forEach((r, i) => { ds.setInt32(at, i + 1); ds.setInt32(at + 4, r.length / 2); shp.set(r, at + 8); dx.setInt32(100 + i * 8, at / 2); dx.setInt32(104 + i * 8, r.length / 2); at += 8 + r.length; });

  const fields = names.map((name) => { const v = rows.map((r) => r.row[name]), num = v.every((x) => x == null || typeof x === 'number'), whole = num && v.every((x) => x == null || Number.isInteger(x)); return { name, num, len: num ? (whole ? 10 : 18) : Math.min(254, Math.max(1, ...v.map((x) => enc.encode(String(x ?? '')).length))), dec: num && !whole ? 6 : 0 }; });
  const rl = 1 + fields.reduce((s, f) => s + f.len, 0), hl = 33 + fields.length * 32, dbf = new Uint8Array(hl + rows.length * rl + 1), dd = new DataView(dbf.buffer);
  dbf.fill(32, hl); dbf.set([3, 126, 1, 1]); dd.setUint32(4, rows.length, true); dd.setUint16(8, hl, true); dd.setUint16(10, rl, true); dbf[hl - 1] = 13; dbf[dbf.length - 1] = 26;
  fields.forEach((f, i) => { const p = 32 + i * 32; dbf.set(enc.encode(f.name.slice(0, 10)), p); dbf[p + 11] = (f.num ? 'N' : 'C').charCodeAt(0); dbf[p + 16] = f.len; dbf[p + 17] = f.dec; });
  rows.forEach((r, i) => { let p = hl + i * rl + 1; for (const f of fields) { const v = r.row[f.name]; if (v != null) { let t = enc.encode(f.num ? (v as number).toFixed(f.dec).padStart(f.len) : String(v)); if (t.length > f.len) t = t.slice(0, f.len); dbf.set(t, p); } p += f.len; } });
  return [[`${base}.shp`, shp], [`${base}.shx`, shx], [`${base}.dbf`, dbf], [`${base}.prj`, WGS84_PRJ], [`${base}.cpg`, 'UTF-8']];
}

// ── ISOXML ────────────────────────────────────────────────────────────────
/**
 * Rate units and their ISOBUS setpoint (official ISO 11783-11 dictionary):
 * DDI 1 volume per area in 0.01 mm³/m², DDI 6 mass per area in mg/m²,
 * DDI 11 count per area in 0.001 /m². `factor` converts the rate to that number.
 */
export const RATE_UNITS: Record<string, { ddi: string; factor: number; total: string; decimals: number }> = {
  'kg/ha': { ddi: '0006', factor: 100, total: 'kg', decimals: 1 },
  't/ha': { ddi: '0006', factor: 100_000, total: 't', decimals: 2 },
  'L/ha': { ddi: '0001', factor: 10_000, total: 'L', decimals: 1 },
  'm³/ha': { ddi: '0001', factor: 10_000_000, total: 'm³', decimals: 2 },
  'plants/ha': { ddi: '000B', factor: 0.1, total: 'plants', decimals: 0 },
};

export interface Task { plot: { code: string; name: string; area_m2: number | null; boundary: LonLat[] }; farm: string; product: string; unit: string; name: string }
/**
 * TASKDATA folder with a grid of rates (grid type 2, version 3.3, read by most
 * ISOBUS terminals). Cells outside the plot hold 0; `zones` must already reach
 * the plot edge (see extendZones).
 */
export function writeISOXML(t: Task, g: Grid, zones: (number | null)[], rates: number[]): Files {
  const u = RATE_UNITS[t.unit], ring = openRing(t.plot.boundary);
  if (!u) throw new Error('unit');
  const raw = rates.map((r) => Math.round(r * u.factor));
  if (raw.some((r) => !(r >= 0 && r <= 2_147_483_647))) throw new Error('rate out of the ISOBUS range');
  const corner = (c: number, r: number) => fromUtm({ x: g.x0 + c * g.pixel, y: g.y0 - r * g.pixel, zone: g.zone, north: g.north });
  const cs = [corner(0, 0), corner(g.cols, 0), corner(0, g.rows), corner(g.cols, g.rows)];
  const west = Math.min(...cs.map((c) => c[0])), east = Math.max(...cs.map((c) => c[0])), south = Math.min(...cs.map((c) => c[1])), north = Math.max(...cs.map((c) => c[1]));
  // The UTM grid is slightly turned against latitude/longitude: half-size cells keep the zone edges in place.
  const fine = Math.max(1, Math.min(2, Math.floor(Math.sqrt(40_000 / (g.cols * g.rows))))), cols = g.cols * fine, rows = g.rows * fine, dx = (east - west) / cols, dy = (north - south) / rows;
  const bin = new Uint8Array(cols * rows * 4), d = new DataView(bin.buffer);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { // first row = south
    const p = toUtm([west + (c + 0.5) * dx, south + (r + 0.5) * dy], g.zone, g.north), i = Math.floor((p.x - g.x0) / g.pixel), j = Math.floor((g.y0 - p.y) / g.pixel);
    const z = i >= 0 && j >= 0 && i < g.cols && j < g.rows ? zones[j * g.cols + i] : null;
    d.setInt32((r * cols + c) * 4, z == null ? 0 : raw[z], true);
  }
  const designator = (s: string) => xml([...s].slice(0, 32).join('')), n = (v: number) => v.toFixed(9);
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<ISO11783_TaskData VersionMajor="3" VersionMinor="3" ManagementSoftwareManufacturer="Arbre Bio Africa" ManagementSoftwareVersion="1.0" TaskControllerManufacturer="" TaskControllerVersion="" DataTransferOrigin="1">
  <CTR A="CTR1" B="${designator(t.farm)}"/>
  <FRM A="FRM1" B="${designator(t.farm)}" I="CTR1"/>
  <VPN A="VPN1" B="0" C="${(1 / u.factor).toFixed(9)}" D="${u.decimals}" E="${designator(t.unit)}"/>
  <PDT A="PDT1" B="${designator(t.product || 'Product')}"/>
  <PFD A="PFD1" B="${designator(t.plot.code)}" C="${designator(t.plot.name)}" D="${Math.round(t.plot.area_m2 ?? polygonArea(ring))}" E="CTR1" F="FRM1">
    <PLN A="1"><LSG A="1">${closeRing(ring).map(([x, y]) => `<PNT A="2" C="${n(y)}" D="${n(x)}"/>`).join('')}</LSG></PLN>
  </PFD>
  <TSK A="TSK1" B="${designator(t.name)}" C="CTR1" D="FRM1" E="PFD1" G="1" H="0" I="0" J="0">
    <TZN A="0" B="Default"><PDV A="${u.ddi}" B="0" C="PDT1" E="VPN1"/></TZN>
    <GRD A="${n(south)}" B="${n(west)}" C="${dy.toFixed(12)}" D="${dx.toFixed(12)}" E="${cols}" F="${rows}" G="GRD00001" H="${bin.length}" I="2" J="0"/>
  </TSK>
</ISO11783_TaskData>
`;
  return [['TASKDATA/TASKDATA.XML', body], ['TASKDATA/GRD00001.bin', bin]];
}

// ── QGIS styles ───────────────────────────────────────────────────────────
/** Saved next to a layer with the same name, QGIS applies it on opening. */
const qgis = (body: string) => `<!DOCTYPE qgis PUBLIC 'http://mrcc.com/qgis.dtd' 'SYSTEM'>\n<qgis version="3.28.0" styleCategories="Symbology">\n${body}\n</qgis>\n`;
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');
export function rasterStyle(min: number, max: number, colours: string[]): string {
  const hi = max > min ? max : min + 1e-6, at = (i: number) => min + ((hi - min) * i) / (colours.length - 1);
  return qgis(`  <pipe>
    <rasterrenderer type="singlebandpseudocolor" band="1" opacity="1" alphaBand="-1" nodataColor="" classificationMin="${min}" classificationMax="${hi}">
      <rasterTransparency/>
      <rastershader>
        <colorrampshader colorRampType="INTERPOLATED" classificationMode="1" clip="0" minimumValue="${min}" maximumValue="${hi}">
${colours.map((c, i) => `          <item alpha="255" color="${c}" value="${at(i)}" label="${at(i).toFixed(2)}"/>`).join('\n')}
        </colorrampshader>
      </rastershader>
    </rasterrenderer>
  </pipe>`);
}
const fill = (id: number, colour: string, alpha: number, line = '60,60,60,255') => `<symbol type="fill" name="${id}" alpha="1" clip_to_extent="1" force_rhr="0"><layer class="SimpleFill" enabled="1" locked="0" pass="0"><Option type="Map">${[['color', `${colour},${alpha}`], ['style', alpha ? 'solid' : 'no'], ['outline_color', line], ['outline_style', 'solid'], ['outline_width', alpha ? '0.2' : '0.6'], ['outline_width_unit', 'MM'], ['joinstyle', 'bevel']].map(([k, v]) => `<Option name="${k}" type="QString" value="${v}"/>`).join('')}</Option></layer></symbol>`;
export const outlineStyle = (): string => qgis(`  <renderer-v2 type="singleSymbol" symbollevels="0" enableorderby="0" forceraster="0"><symbols>${fill(0, '0,0,0', 0, '214,40,40,255')}</symbols></renderer-v2>`);
export const zoneStyle = (attr: string, classes: { value: number; label: string; colour: string }[]): string => qgis(`  <renderer-v2 type="categorizedSymbol" attr="${xml(attr)}" symbollevels="0" enableorderby="0" forceraster="0">
    <categories>${classes.map((c, i) => `<category value="${c.value}" type="long" symbol="${i}" label="${xml(c.label)}" render="true"/>`).join('')}</categories>
    <symbols>${classes.map((c, i) => fill(i, rgb(c.colour), 200)).join('')}</symbols>
  </renderer-v2>`);
