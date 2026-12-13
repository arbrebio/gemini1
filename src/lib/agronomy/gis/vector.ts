/** Readers for vector files: shapefile, GeoPackage, GeoJSON, KML, GPX, DXF, ISOXML, EPANET, tables with coordinates. */
import { normalizeHeader, parseCSV } from '../sheets';
import { parseNumber } from '../forms';
import { crsFromEpsg, crsFromUrn, crsFromWkt, type Crs, type Msg, type P } from './crs';
import { Sqlite } from './sqlite';
import { child, findAll, parseXML, textOf, type Node } from './xml';

export type Value = string | number | boolean | null;
export type Kind = 'point' | 'line' | 'polygon';
/** Parts: point = [[position]…], line = [vertices…], polygon = [[outer, …holes]…]. Coordinates are in the file's system. */
export type Geom = { kind: 'point'; parts: P[] } | { kind: 'line'; parts: P[][] } | { kind: 'polygon'; parts: P[][][] };
export interface Feature { g: Geom; p: Record<string, Value> }
export interface Layer { name: string; kind: Kind; features: Feature[]; fields: string[]; crs: Crs | null; format: string; notes: Msg[] }
export interface Parsed { layers: Layer[]; notes: Msg[] }

export const MAX_FEATURES = 200_000;
export const decodeText = (b: Uint8Array, label?: string): string => {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (label) { try { return new TextDecoder(label).decode(b); } catch { /* unknown name: detect below */ } }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
};
const same = (a: P, b: P) => a[0] === b[0] && a[1] === b[1];
const finite = (p: P) => Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** One layer per geometry type; empty or broken geometries are counted, not hidden. */
export function buildLayers(name: string, format: string, crs: Crs | null, features: { g: Geom | null; p: Record<string, Value> }[], notes: Msg[] = []): Layer[] {
  if (features.length > MAX_FEATURES) throw new ImportError(`${name} : plus de ${MAX_FEATURES} objets. Découpez la couche ou filtrez-la dans QGIS.`, `${name}: more than ${MAX_FEATURES} features. Split or filter the layer in QGIS.`);
  const by = new Map<Kind, Feature[]>(); let empty = 0;
  for (const f of features) {
    const g = f.g && clean(f.g);
    if (!g) { empty++; continue; }
    if (!by.has(g.kind)) by.set(g.kind, []); by.get(g.kind)!.push({ g, p: f.p });
  }
  const out = [...by].map(([kind, fs]): Layer => {
    const fields = new Set<string>(); for (const f of fs) for (const k in f.p) fields.add(k);
    return { name: name, kind, features: fs, fields: [...fields], crs, format, notes: [...notes] };
  });
  if (empty && out[0]) out[0].notes.push({ fr: `${empty} objet(s) sans géométrie valide, ignoré(s)`, en: `${empty} feature(s) without valid geometry, skipped` });
  return out;
}
function clean(g: Geom): Geom | null {
  if (g.kind === 'point') { const parts = g.parts.filter(finite); return parts.length ? { kind: 'point', parts } : null; }
  if (g.kind === 'line') { const parts = g.parts.map((l) => l.filter(finite)).filter((l) => l.length > 1); return parts.length ? { kind: 'line', parts } : null; }
  const parts = g.parts.map((poly) => poly.map((r) => { const x = r.filter(finite); return x.length > 1 && same(x[0], x[x.length - 1]) ? x.slice(0, -1) : x; })).filter((poly) => poly[0]?.length > 2).map((poly) => poly.filter((r, i) => !i || r.length > 2));
  return parts.length ? { kind: 'polygon', parts } : null;
}
export class ImportError extends Error { constructor(public fr: string, public en: string) { super(fr); } }

const signed = (r: P[]) => r.reduce((s, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return s + (x - r[0][0]) * (v - r[0][1]) - (u - r[0][0]) * (y - r[0][1]); }, 0) / 2;
export const inRing = ([x, y]: P, r: P[]): boolean => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [a, b] = r[i], [d, e] = r[j]; if (b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a) c = !c; } return c; };

// ── Shapefile ─────────────────────────────────────────────────────────────
/** Rings in file order: clockwise = outer, the others are holes of the smallest outer ring that contains them. */
function groupRings(rings: P[][]): P[][][] {
  const good = rings.filter((r) => r.length > 3), outer = good.filter((r) => signed(r) < 0), holes = good.filter((r) => signed(r) > 0);
  if (!outer.length) return holes.map((r) => [r]);
  const polys = outer.map((r) => ({ a: Math.abs(signed(r)), p: [r] }));
  for (const h of holes) {
    const inside = polys.filter((x) => h.filter((v) => inRing(v, x.p[0])).length * 2 >= h.length).sort((a, b) => a.a - b.a)[0];
    if (inside) inside.p.push(h); else polys.push({ a: Math.abs(signed(h)), p: [h] });
  }
  return polys.map((x) => x.p);
}
export function readShp(b: Uint8Array): { g: Geom | null; z: number | null }[] {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 100 || d.getInt32(0) !== 9994) throw new ImportError('Fichier .shp illisible.', 'Unreadable .shp file.');
  if (d.getInt32(24) * 2 > b.length) throw new ImportError('Fichier .shp incomplet ou endommagé.', 'Incomplete or damaged .shp file.');
  const out: { g: Geom | null; z: number | null }[] = [], pt = (o: number): P => [d.getFloat64(o, true), d.getFloat64(o + 8, true)];
  for (let o = 100; o + 12 <= b.length;) {
    const len = d.getInt32(o + 4) * 2, s = o + 8, t = d.getInt32(s, true), base = t % 10;
    if (len < 4 || s + len > b.length) throw new ImportError('Fichier .shp incomplet ou endommagé.', 'Incomplete or damaged .shp file.');
    o = s + len;
    if (t === 0) { out.push({ g: null, z: null }); continue; }
    if (base === 1) out.push({ g: { kind: 'point', parts: [pt(s + 4)] }, z: t === 11 ? d.getFloat64(s + 20, true) : null });
    else if (base === 8) { const n = d.getInt32(s + 36, true); out.push({ g: { kind: 'point', parts: Array.from({ length: n }, (_, i) => pt(s + 40 + i * 16)) }, z: null }); }
    else if (base === 3 || base === 5) {
      const np = d.getInt32(s + 36, true), n = d.getInt32(s + 40, true), at = s + 44 + np * 4, rings: P[][] = [];
      for (let i = 0; i < np; i++) { const a = d.getInt32(s + 44 + i * 4, true), e = i + 1 < np ? d.getInt32(s + 48 + i * 4, true) : n; rings.push(Array.from({ length: e - a }, (_, k) => pt(at + (a + k) * 16))); }
      out.push({ g: base === 3 ? { kind: 'line', parts: rings } : { kind: 'polygon', parts: groupRings(rings) }, z: null });
    } else out.push({ g: null, z: null });
  }
  return out;
}
export function readDbf(b: Uint8Array, cpg?: string): (Record<string, Value> | null)[] {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength), n = d.getUint32(4, true), head = d.getUint16(8, true), len = d.getUint16(10, true);
  if (b.length < head + n * len) throw new ImportError('Fichier .dbf incomplet ou endommagé.', 'Incomplete or damaged .dbf file.');
  const enc = cpg?.trim().replace(/^(\d{3,4})$/, (_, x) => (x === '65001' ? 'utf-8' : `windows-${x}`)).replace(/^(ANSI|CP)[ _-]?(\d+)$/i, 'windows-$2').replace(/^UTF8$/i, 'utf-8'), txt = (a: Uint8Array) => decodeText(a, enc);
  const cols: { name: string; type: string; at: number; len: number }[] = [];
  for (let o = 32, at = 1; o + 32 <= head && b[o] !== 0x0d; o += 32) {
    const raw = b.subarray(o, o + 11), z = raw.indexOf(0); let name = txt(z < 0 ? raw : raw.subarray(0, z)) || `c${cols.length + 1}`;
    while (cols.some((c) => c.name === name)) name += '_';
    cols.push({ name, type: String.fromCharCode(b[o + 11]), at, len: b[o + 16] }); at += b[o + 16];
  }
  return Array.from({ length: n }, (_, i) => {
    const r = head + i * len;
    if (r + len > b.length + 1) throw new ImportError('Fichier .dbf incomplet.', 'Incomplete .dbf file.');
    if (b[r] === 0x2a) return null;
    return Object.fromEntries(cols.map((c): [string, Value] => {
      const a = r + c.at;
      if (c.type === 'I' && c.len === 4) return [c.name, d.getInt32(a, true)];
      if ((c.type === 'O' || c.type === 'B') && c.len === 8) return [c.name, d.getFloat64(a, true)];
      const s = txt(b.subarray(a, a + c.len)).replace(/[\0 ]+$/, '').trim();
      if (!s) return [c.name, null];
      if ('NF'.includes(c.type)) { const x = Number(s.replace(',', '.')); return [c.name, Number.isFinite(x) ? x : null]; }
      if (c.type === 'D') return [c.name, /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : null];
      if (c.type === 'L') return [c.name, /[TYty]/.test(s) ? true : /[FNfn]/.test(s) ? false : null];
      return [c.name, s];
    }));
  });
}
export function readShapefile(name: string, f: { shp: Uint8Array; dbf?: Uint8Array; prj?: string; cpg?: string }): Layer[] {
  const g = readShp(f.shp), rows = f.dbf ? readDbf(f.dbf, f.cpg) : [], notes: Msg[] = [], crs = f.prj ? crsFromWkt(f.prj) : null;
  if (!f.dbf) notes.push({ fr: 'Fichier .dbf absent : pas d’attributs. Ajoutez .shp, .dbf et .prj ensemble.', en: 'No .dbf file: no attributes. Add .shp, .dbf and .prj together.' });
  else if (rows.length !== g.length) throw new ImportError(`${name} : .shp et .dbf n’ont pas le même nombre d’objets (${g.length} et ${rows.length}).`, `${name}: .shp and .dbf have different feature counts (${g.length} and ${rows.length}).`);
  if (f.prj && !crs) notes.push({ fr: `Projection non reconnue dans le .prj : ${f.prj.slice(0, 80)}`, en: `Projection not recognised in the .prj: ${f.prj.slice(0, 80)}` });
  return buildLayers(name, 'Shapefile', crs, g.flatMap((x, i) => (rows[i] === null ? [] : [{ g: x.g, p: { ...(rows[i] ?? {}), ...(x.z != null && !hasZ(rows[i]) ? { z: x.z } : {}) } }])), notes);
}
const hasZ = (r: Record<string, Value> | null | undefined) => !!r && Object.keys(r).some((k) => /^(z|alt|altitude|elev|elevation)$/i.test(k));

// ── WKB / WKT / GeoPackage ────────────────────────────────────────────────
const merge = (gs: (Geom | null)[]): Geom[] => (['point', 'line', 'polygon'] as const).flatMap((k) => { const x = gs.filter((g) => g?.kind === k) as Geom[]; return x.length ? [{ kind: k, parts: x.flatMap((g) => g.parts as any[]) } as Geom] : []; });
interface Wkb { geoms: Geom[]; z: number | null; curved: boolean }
export function readWkb(b: Uint8Array, start = 0): Wkb {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength); let o = start, z: number | null = null, curved = false;
  const geom = (): (Geom | null)[] => {
    const le = b[o++] === 1, u = () => { const v = d.getUint32(o, le); o += 4; return v; }, raw = u();
    let t = raw & 0x0fffffff; if (raw & 0x20000000) o += 4;
    const iso = Math.floor(t / 1000); t %= 1000;
    const hz = !!(raw & 0x80000000) || iso === 1 || iso === 3, dims = 2 + (hz ? 1 : 0) + (raw & 0x40000000 || iso === 2 || iso === 3 ? 1 : 0);
    const p = (): P => { const q: P = [d.getFloat64(o, le), d.getFloat64(o + 8, le)]; if (hz && z === null) z = d.getFloat64(o + 16, le); o += dims * 8; return q; };
    const line = () => Array.from({ length: u() }, p), many = () => Array.from({ length: u() }, geom).flat();
    if (t === 1) return [{ kind: 'point', parts: [p()] }];
    if (t === 2) return [{ kind: 'line', parts: [line()] }];
    if (t === 3) { const r = Array.from({ length: u() }, line); return [r.length ? { kind: 'polygon', parts: [r] } : null]; }
    if (t === 4 || t === 5 || t === 6 || t === 7 || t === 11 || t === 12) return merge(many());
    if (t === 8) { curved = true; return [{ kind: 'line', parts: [arcs(line())] }]; }
    if (t === 9) { const parts = many().flatMap((g) => (g?.kind === 'line' ? g.parts : [])); return [{ kind: 'line', parts: [parts.flatMap((l, i) => (i ? l.slice(1) : l))] }]; }
    if (t === 10) return [{ kind: 'polygon', parts: [many().flatMap((g) => (g?.kind === 'line' ? g.parts : []))] }];
    throw new Error(`geometry type ${t}`);
  };
  const geoms = geom().filter((g): g is Geom => !!g);
  return { geoms, z: Number.isFinite(z) ? z : null, curved };
}
/** Circular strings (start, middle, end, …) as short segments. */
function arcs(p: P[]): P[] {
  const out: P[] = p.length ? [p[0]] : [];
  for (let i = 0; i + 2 < p.length; i += 2) {
    const [a, b, c] = [p[i], p[i + 1], p[i + 2]], bx = b[0] - a[0], by = b[1] - a[1], cx = c[0] - a[0], cy = c[1] - a[1], full = same(a, c), den = 2 * (bx * cy - by * cx);
    if (!full && Math.abs(den) < 1e-12) { out.push(b, c); continue; }
    const ux = full ? bx / 2 : (cy * (bx * bx + by * by) - by * (cx * cx + cy * cy)) / den, uy = full ? by / 2 : (bx * (cx * cx + cy * cy) - cx * (bx * bx + by * by)) / den;
    const r = Math.hypot(ux, uy), an = (q: P) => Math.atan2(q[1] - a[1] - uy, q[0] - a[0] - ux), t0 = an(a), T = 2 * Math.PI, mod = (x: number) => ((x % T) + T) % T, ccw = full || mod(an(b) - t0) < mod(an(c) - t0);
    const sweep = full ? T : ccw ? mod(an(c) - t0) : -mod(t0 - an(c)), n = Math.max(4, Math.ceil(Math.abs(sweep) / (Math.PI / 36)));
    for (let k = 1; k < n; k++) { const t = t0 + (sweep * k) / n; out.push([a[0] + ux + r * Math.cos(t), a[1] + uy + r * Math.sin(t)]); }
    out.push(c);
  }
  return out;
}
export function readGpkg(b: Uint8Array): Parsed {
  let db: Sqlite;
  try { db = new Sqlite(b); } catch { throw new ImportError('GeoPackage illisible.', 'Unreadable GeoPackage.'); }
  const layers: Layer[] = [], notes: Msg[] = [], has = (t: string) => db.tables.includes(t);
  if (!has('gpkg_contents') || !has('gpkg_geometry_columns')) throw new ImportError('Ce fichier SQLite n’est pas un GeoPackage avec des couches vectorielles.', 'This SQLite file is not a GeoPackage with vector layers.');
  // Byte 18-19 = 2: write-ahead log. Recent edits may still be in a separate -wal file.
  if (b[18] === 2) notes.push({ fr: 'GeoPackage resté ouvert dans QGIS : si des modifications récentes manquent, fermez QGIS puis renvoyez le fichier.', en: 'GeoPackage still open in QGIS: if recent edits are missing, close QGIS and send the file again.' });
  const srs = new Map([...db.rows('gpkg_spatial_ref_sys')].map((r) => [Number(r.srs_id), r])), geo = [...db.rows('gpkg_geometry_columns')];
  for (const c of db.rows('gpkg_contents')) {
    const table = String(c.table_name), col = geo.find((g) => g.table_name === table);
    if (!col) { if (c.data_type === 'tiles') notes.push({ fr: `« ${table} » est une image tuilée : exportez-la en GeoTIFF pour l’analyser.`, en: `"${table}" is a tiled image: export it as GeoTIFF to analyse it.` }); continue; }
    const s = srs.get(Number(col.srs_id)), crs = !s || Number(col.srs_id) <= 0 ? null : (String(s.organization).toUpperCase() === 'EPSG' && crsFromEpsg(Number(s.organization_coordsys_id))) || crsFromWkt(String(s.definition ?? ''));
    const feats: { g: Geom | null; p: Record<string, Value> }[] = [], ln: Msg[] = []; let odd = 0, curved = false;
    for (const row of db.rows(table)) {
      const blob = row[String(col.column_name)], p: Record<string, Value> = {};
      for (const [k, v] of Object.entries(row)) if (k !== col.column_name) p[k] = v instanceof Uint8Array ? null : v;
      if (!(blob instanceof Uint8Array) || blob[0] !== 0x47 || blob[1] !== 0x50) { feats.push({ g: null, p }); continue; }
      const flags = blob[3], env = [0, 32, 48, 48, 64][(flags >> 1) & 7] ?? 0;
      if (flags & 16) { feats.push({ g: null, p }); continue; }
      try { const w = readWkb(blob, 8 + env); curved ||= w.curved; if (w.z != null && !hasZ(p)) p.z = w.z; for (const g of w.geoms) feats.push({ g, p }); if (!w.geoms.length) feats.push({ g: null, p }); } catch { odd++; feats.push({ g: null, p }); }
      if (feats.length > MAX_FEATURES) break;
    }
    if (odd) ln.push({ fr: `${odd} géométrie(s) d’un type non géré`, en: `${odd} geometry(ies) of an unsupported type` });
    if (curved) ln.push({ fr: 'Courbes converties en segments de 5°', en: 'Curves converted to 5° segments' });
    if (!feats.length) notes.push({ fr: `Couche « ${table} » vide`, en: `Layer "${table}" is empty` });
    layers.push(...buildLayers(String(c.identifier || table), 'GeoPackage', crs, feats, ln));
  }
  return { layers, notes };
}
export function readWkt(s: string): Geom | null {
  const m = s.trim().replace(/^SRID=\d+;/i, '').match(/^(MULTI)?(POINT|LINESTRING|POLYGON)\s*(?:ZM|Z|M)?\s*(\(.*\))$/is);
  if (!m) return null;
  const nums = (x: string): P[] => x.replace(/[()]/g, ' ').split(',').map((q) => q.trim().split(/\s+/).map(Number).slice(0, 2) as P);
  const type = m[2].toUpperCase(), body = m[3];
  if (type === 'POINT') return { kind: 'point', parts: nums(body) };
  const rings = (x: string) => [...x.matchAll(/\(([^()]+)\)/g)].map((r) => nums(r[1]));
  if (type === 'LINESTRING') return { kind: 'line', parts: rings(body) };
  return { kind: 'polygon', parts: m[1] ? body.slice(1, -1).split(/\)\s*\)\s*,\s*\(\s*\(/).map((x) => rings(`((${x.replace(/^\s*\(\s*\(|\)\s*\)\s*$/g, '')}))`)) : [rings(body)] };
}

// ── GeoJSON ───────────────────────────────────────────────────────────────
export function readGeoJSON(name: string, text: string): Layer[] {
  let j: any; try { j = JSON.parse(text); } catch { throw new ImportError(`${name} : GeoJSON illisible.`, `${name}: unreadable GeoJSON.`); }
  if (j?.type === 'Topology') throw new ImportError('TopoJSON non géré : exportez en GeoJSON.', 'TopoJSON is not supported: export as GeoJSON.');
  const declared = j?.crs?.properties?.name as string | undefined, crs = declared ? crsFromUrn(declared) : crsFromEpsg(4326), notes: Msg[] = declared && !crs ? [{ fr: `Projection « ${declared} » non reconnue`, en: `Projection "${declared}" not recognised` }] : [];
  let z: number | null = null;
  const p = (c: any): P => { if (z === null && c?.length > 2) z = Number(c[2]); return [Number(c?.[0]), Number(c?.[1])]; }, l = (c: any): P[] => (Array.isArray(c) ? c.map(p) : []);
  const geom = (g: any): Geom[] => {
    const c = g?.coordinates;
    switch (g?.type) {
      case 'Point': return c?.length ? [{ kind: 'point', parts: [p(c)] }] : []; case 'MultiPoint': return [{ kind: 'point', parts: l(c) }];
      case 'LineString': return [{ kind: 'line', parts: [l(c)] }]; case 'MultiLineString': return [{ kind: 'line', parts: c.map(l) }];
      case 'Polygon': return [{ kind: 'polygon', parts: [c.map(l)] }]; case 'MultiPolygon': return [{ kind: 'polygon', parts: c.map((x: any) => x.map(l)) }];
      case 'GeometryCollection': return merge((g.geometries ?? []).flatMap(geom)); default: return [];
    }
  };
  const list = j?.type === 'FeatureCollection' ? j.features : j?.type === 'Feature' ? [j] : j?.coordinates || j?.geometries ? [{ geometry: j, properties: {} }] : null;
  if (!Array.isArray(list)) throw new ImportError(`${name} : ce JSON n’est pas un GeoJSON.`, `${name}: this JSON is not GeoJSON.`);
  return buildLayers(name, 'GeoJSON', crs, list.flatMap((f: any): { g: Geom | null; p: Record<string, Value> }[] => {
    z = null; const gs = geom(f?.geometry), props = Object.fromEntries(Object.entries(f?.properties ?? {}).map(([k, v]): [string, Value] => [k, v !== null && typeof v === 'object' ? JSON.stringify(v) : (v as Value)]));
    if (z !== null && !hasZ(props) && gs[0]?.kind === 'point') props.z = z;
    return gs.length ? gs.map((g) => ({ g, p: props })) : [{ g: null, p: props }];
  }), notes);
}

// ── KML / GPX / ISOXML ────────────────────────────────────────────────────
const kmlPts = (n: Node | undefined): P[] => textOf(n, 'coordinates').split(/\s+/).filter(Boolean).map((t) => t.split(',').map(Number).slice(0, 2) as P);
const typed = (s: string): Value => { const t = s.trim(); return !t ? null : /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t) && !/^[-+]?0\d/.test(t) && t.replace(/\D/g, '').length < 16 ? Number(t) : t; };
export function readKml(name: string, text: string): Layer[] {
  const feats: { g: Geom | null; p: Record<string, Value> }[] = [];
  const geom = (n: Node): Geom[] => n.children.flatMap((c): Geom[] => c.tag === 'Point' ? [{ kind: 'point', parts: kmlPts(c) }] : c.tag === 'LineString' || c.tag === 'LinearRing' ? [{ kind: 'line', parts: [kmlPts(c)] }]
    : c.tag === 'Polygon' ? [{ kind: 'polygon', parts: [[...c.children.filter((x) => x.tag === 'outerBoundaryIs'), ...c.children.filter((x) => x.tag === 'innerBoundaryIs')].map((x) => kmlPts(child(x, 'LinearRing')))] }]
    : c.tag === 'Track' ? [{ kind: 'line', parts: [c.children.filter((x) => x.tag === 'coord').map((x) => x.text.trim().split(/\s+/).map(Number).slice(0, 2) as P)] }] : c.tag === 'MultiGeometry' || c.tag === 'MultiTrack' ? merge(geom(c)) : []);
  const visit = (n: Node, folder: string) => {
    for (const c of n.children) {
      if (c.tag === 'Folder' || c.tag === 'Document') visit(c, c.tag === 'Folder' ? textOf(c, 'name') || folder : folder);
      else if (c.tag === 'Placemark') {
        const p: Record<string, Value> = { name: textOf(c, 'name') || null };
        if (folder) p.folder = folder;
        const d = textOf(c, 'description').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); if (d) p.description = d.slice(0, 500);
        for (const x of findAll(c, 'Data', 'SimpleData')) p[x.attrs.name ?? '?'] = typed(x.tag === 'Data' ? textOf(x, 'value') : x.text);
        const g = geom(c); for (const q of g.length ? g : [null]) feats.push({ g: q, p });
      } else if (c.tag === 'kml') visit(c, folder);
    }
  };
  visit(parseXML(text), '');
  return buildLayers(name, 'KML', crsFromEpsg(4326), feats);
}
export function readGpx(name: string, text: string): Layer[] {
  const x = parseXML(text), at = (n: Node): P => [Number(n.attrs.lon), Number(n.attrs.lat)];
  const pts = [...findAll(x, 'wpt')].map((n) => ({ g: { kind: 'point', parts: [at(n)] } as Geom, p: { name: textOf(n, 'name') || null, z: typed(textOf(n, 'ele')), time: textOf(n, 'time') || null, description: textOf(n, 'desc') || null } as Record<string, Value> }));
  const lines = [...findAll(x, 'trk', 'rte')].map((n) => ({ g: { kind: 'line', parts: n.tag === 'trk' ? n.children.filter((c) => c.tag === 'trkseg').map((s) => s.children.filter((c) => c.tag === 'trkpt').map(at)) : [n.children.filter((c) => c.tag === 'rtept').map(at)] } as Geom, p: { name: textOf(n, 'name') || null } as Record<string, Value> }));
  return buildLayers(name, 'GPX', crsFromEpsg(4326), [...pts, ...lines]);
}
/** ISO 11783-10 TASKDATA.XML: field boundaries, guidance lines and points from farm machinery terminals. */
export function readIsoXml(name: string, text: string): Layer[] {
  const feats: { g: Geom | null; p: Record<string, Value> }[] = [], at = (n: Node): P => [Number(n.attrs.D), Number(n.attrs.C)], pts = (n: Node) => n.children.filter((c) => c.tag === 'PNT').map(at);
  for (const f of findAll(parseXML(text), 'PFD')) {
    const p: Record<string, Value> = { name: f.attrs.C || f.attrs.A || null, code: f.attrs.B || null, area_m2: f.attrs.D ? Number(f.attrs.D) : null };
    for (const pl of f.children.filter((c) => c.tag === 'PLN' && (c.attrs.A ?? '1') === '1')) {
      const outer = pl.children.filter((l) => l.tag === 'LSG' && l.attrs.A === '1').map(pts), holes = pl.children.filter((l) => l.tag === 'LSG' && l.attrs.A === '2').map(pts);
      for (const o of outer) feats.push({ g: { kind: 'polygon', parts: [[o, ...holes.filter((h) => h[0] && inRing(h[0], o))]] }, p });
    }
    for (const l of findAll(f, 'LSG')) if (l.attrs.A === '5') feats.push({ g: { kind: 'line', parts: [pts(l)] }, p: { ...p, guidance: l.attrs.B || null } });
    for (const q of f.children.filter((c) => c.tag === 'PNT')) feats.push({ g: { kind: 'point', parts: [at(q)] }, p: { ...p, point: q.attrs.B || null } });
  }
  return buildLayers(name, 'ISOXML', crsFromEpsg(4326), feats);
}

// ── DXF (AutoCAD, IRRICAD, survey software) ───────────────────────────────
const UNITS: Record<number, [number, string]> = { 1: [0.0254, 'in'], 2: [0.3048, 'ft'], 4: [0.001, 'mm'], 5: [0.01, 'cm'], 6: [1, 'm'], 7: [1000, 'km'], 10: [0.9144, 'yd'], 14: [0.1, 'dm'], 21: [1200 / 3937, 'US ft'] };
type Ent = { type: string; c: [number, string][]; sub: Ent[] };
export function readDxf(name: string, b: Uint8Array): Layer[] {
  if (String.fromCharCode(...b.subarray(0, 18)) === 'AutoCAD Binary DXF') throw new ImportError('DXF binaire : enregistrez-le en DXF ASCII.', 'Binary DXF: save it as ASCII DXF.');
  const lines = decodeText(b).split(/\r\n|\n|\r/), pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) { const c = Number(lines[i].trim()); if (!lines[i].trim() || !Number.isInteger(c)) throw new ImportError(`${name} : DXF illisible à la ligne ${i + 1}.`, `${name}: unreadable DXF at line ${i + 1}.`); pairs.push([c, lines[i + 1]]); }
  // A drawing cut short would import only part of the network.
  if (!pairs.some(([c, v]) => c === 0 && v.trim() === 'EOF')) throw new ImportError(`${name} : DXF incomplet (fin du fichier absente). Exportez-le ou envoyez-le à nouveau.`, `${name}: incomplete DXF (end of file missing). Export or send it again.`);
  let unit = 0, section = ''; const blocks = new Map<string, { base: P; ents: Ent[] }>(), model: Ent[] = [], frozen = new Set<string>(); let target: Ent[] | null = null, block: { base: P; ents: Ent[] } | null = null, owner: Ent | null = null;
  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i], s = v.trim();
    if (c === 9 && s === '$INSUNITS') unit = Number(pairs[i + 1]?.[1]) || 0;
    if (c !== 0) continue;
    const ent: Ent = { type: s, c: [], sub: [] };
    let j = i + 1; for (; j < pairs.length && pairs[j][0] !== 0; j++) ent.c.push(pairs[j]);
    if (s === 'SECTION') { section = g1(ent, 2); target = section === 'ENTITIES' ? model : null; i = j - 1; if (section === 'HEADER') { for (let k = i - ent.c.length + 1; k <= i; k++) if (pairs[k][0] === 9 && pairs[k][1].trim() === '$INSUNITS') unit = Number(pairs[k + 1]?.[1]) || 0; } continue; }
    if (s === 'ENDSEC') { target = null; section = ''; }
    else if (section === 'TABLES' && s === 'LAYER' && Number(g1(ent, 70)) & 1) frozen.add(g1(ent, 2));
    else if (section === 'BLOCKS' && s === 'BLOCK') { block = { base: [num(ent, 10), num(ent, 20)], ents: [] }; blocks.set(g1(ent, 2).toUpperCase(), block); target = block.ents; }
    else if (s === 'ENDBLK') { target = null; block = null; }
    else if (target) {
      if (s === 'SEQEND') owner = null;
      else if (owner && (s === 'VERTEX' || s === 'ATTRIB')) owner.sub.push(ent);
      else { target.push(ent); owner = s === 'POLYLINE' || (s === 'INSERT' && g1(ent, 66).trim() === '1') ? ent : null; }
    }
    i = j - 1;
  }
  const [k, label] = UNITS[unit] ?? [1, ''], feats: { g: Geom | null; p: Record<string, Value> }[] = [], skipped = new Map<string, number>();
  type T = (p: P) => P;
  const draw = (ents: Ent[], tf: T, layer0: string | null, depth: number, blockName: string | null) => {
    for (const e of ents) {
      if (g1(e, 67).trim() === '1' || (feats.length > MAX_FEATURES)) continue; // paper space
      const own = g1(e, 8) || '0', layer = own === '0' && layer0 ? layer0 : own, flip = num(e, 230, 1) < 0 ? -1 : 1, at = (x: number, y: number): P => tf([flip * x, y]);
      const p: Record<string, Value> = { layer }; if (blockName) p.block = blockName; const col = g1(e, 62).trim(); if (col && col !== '256') p.color = Number(col);
      const line = (pts: P[], closed: boolean) => { const c = closed || (pts.length > 3 && same(pts[0], pts[pts.length - 1])); feats.push({ g: c && pts.length > 2 ? { kind: 'polygon', parts: [[pts]] } : { kind: 'line', parts: [pts] }, p }); };
      const bulged = (vs: { x: number; y: number; b: number }[], closed: boolean): P[] => vs.flatMap((a, i) => { const n = vs[i + 1] ?? (closed ? vs[0] : null); return n && a.b ? [at(a.x, a.y), ...bulge(a, n).map((q) => at(q[0], q[1]))] : [at(a.x, a.y)]; });
      const arc = (cx: number, cy: number, r: number, a0: number, a1: number): P[] => { let w = a1 - a0; while (w <= 0) w += 360; const n = Math.max(6, Math.ceil(w / 5)); return Array.from({ length: n + 1 }, (_, i) => { const t = ((a0 + (w * i) / n) * Math.PI) / 180; return at(cx + r * Math.cos(t), cy + r * Math.sin(t)); }); };
      switch (e.type) {
        case 'LINE': { const a: P = tf([num(e, 10), num(e, 20)]), c: P = tf([num(e, 11), num(e, 21)]); feats.push({ g: { kind: 'line', parts: [[a, c]] }, p }); break; }
        case 'LWPOLYLINE': { const vs: { x: number; y: number; b: number }[] = []; for (const [c, v] of e.c) { if (c === 10) vs.push({ x: Number(v), y: 0, b: 0 }); else if (c === 20 && vs.length) vs[vs.length - 1].y = Number(v); else if (c === 42 && vs.length) vs[vs.length - 1].b = Number(v); } const el = num(e, 38); if (el) p.z = el * k; const closed = !!(num(e, 70) & 1); line(bulged(vs, closed), closed); break; }
        case 'POLYLINE': {
          const f = num(e, 70); if (f & (16 | 64)) { skipped.set('MESH', (skipped.get('MESH') ?? 0) + 1); break; }
          const vs = e.sub.filter((v) => !(num(v, 70) & 16)).map((v) => ({ x: num(v, 10), y: num(v, 20), b: num(v, 42) })); line(bulged(vs, !!(f & 1)), !!(f & 1)); break;
        }
        case 'POINT': { const z = num(e, 30); if (z) p.z = z * k; feats.push({ g: { kind: 'point', parts: [tf([num(e, 10), num(e, 20)])] }, p }); break; }
        case 'CIRCLE': { const r = num(e, 40), q = arc(num(e, 10), num(e, 20), r, 0, 360); p.radius_m = r * k; feats.push({ g: { kind: 'polygon', parts: [[q]] }, p }); break; }
        case 'ARC': line(arc(num(e, 10), num(e, 20), num(e, 40), num(e, 50), num(e, 51)), false); break;
        case 'SPLINE': { const get = (a: number, b2: number) => { const xs = e.c.filter((x) => x[0] === a).map((x) => Number(x[1])), ys = e.c.filter((x) => x[0] === b2).map((x) => Number(x[1])); return xs.map((x, i): P => tf([x, ys[i]])); }, fit = get(11, 21), pts = fit.length > 1 ? fit : get(10, 20); skipped.set('SPLINE~', (skipped.get('SPLINE~') ?? 0) + 1); line(pts, !!(num(e, 70) & 1)); break; }
        case 'TEXT': case 'MTEXT': { p.text = e.c.filter((x) => x[0] === 3 || x[0] === 1).map((x) => x[1]).join('').replace(/\\U\+([0-9A-F]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;\\]*;|[{}]/g, '').replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').trim().slice(0, 300); feats.push({ g: { kind: 'point', parts: [e.type === 'TEXT' ? at(num(e, 10), num(e, 20)) : tf([num(e, 10), num(e, 20)])] }, p }); break; }
        case 'INSERT': {
          const bn = g1(e, 2), bl = blocks.get(bn.toUpperCase()), x = num(e, 10), y = num(e, 20), sx = num(e, 41, 1), sy = num(e, 42, 1), a = (num(e, 50) * Math.PI) / 180, z = num(e, 30);
          const attrs = Object.fromEntries(e.sub.map((v): [string, Value] => [g1(v, 2) || '?', typed(g1(v, 1))]));
          feats.push({ g: { kind: 'point', parts: [at(x, y)] }, p: { ...p, block: bn, ...(z ? { z: z * k } : {}), ...attrs } });
          // Simple symbols (pump, valve) stay a point; large blocks also hold real pipes or outlines.
          if (bl && depth < 5 && bl.ents.some((q) => ['LINE', 'LWPOLYLINE', 'POLYLINE', 'INSERT'].includes(q.type)) && bl.ents.length > 12) draw(bl.ents, (q) => { const u = (q[0] - bl.base[0]) * sx, w = (q[1] - bl.base[1]) * sy; return at(x + u * Math.cos(a) - w * Math.sin(a), y + u * Math.sin(a) + w * Math.cos(a)); }, layer, depth + 1, bn);
          break;
        }
        default: if (e.type !== 'VIEWPORT' && e.type !== 'ATTDEF' && e.type !== 'ENDTAB') skipped.set(e.type, (skipped.get(e.type) ?? 0) + 1);
      }
    }
  };
  draw(model, (p) => [p[0] * k, p[1] * k], null, 0, null);
  const zone = pairs[0]?.[0] === 999 ? pairs[0][1].match(/UTM zone (\d{1,2})([NS]) WGS84/i) : null, notes: Msg[] = [];
  if (label && k !== 1) notes.push({ fr: `Dessin en ${label}, converti en mètres`, en: `Drawing in ${label}, converted to metres` });
  if (!unit && !zone) notes.push({ fr: 'Unité du dessin non précisée : lue en mètres. Vérifiez une longueur connue.', en: 'Drawing unit not stated: read as metres. Check a known length.' });
  const sp = skipped.get('SPLINE~'); skipped.delete('SPLINE~'); if (sp) notes.push({ fr: `${sp} courbe(s) spline simplifiée(s) en segments`, en: `${sp} spline(s) simplified to segments` });
  if (skipped.size) notes.push({ fr: `Objets de dessin ignorés : ${[...skipped].map(([t, n]) => `${n} ${t}`).join(', ')}`, en: `Drawing objects skipped: ${[...skipped].map(([t, n]) => `${n} ${t}`).join(', ')}` });
  if (frozen.size) notes.push({ fr: `Calques gelés dans le dessin, importés aussi : ${[...frozen].slice(0, 6).join(', ')}`, en: `Layers frozen in the drawing, also imported: ${[...frozen].slice(0, 6).join(', ')}` });
  return buildLayers(name, 'DXF', zone ? crsFromEpsg((zone[2].toUpperCase() === 'N' ? 32600 : 32700) + Number(zone[1])) : null, feats, notes);
}
const g1 = (e: Ent, code: number): string => e.c.find((x) => x[0] === code)?.[1].trim() ?? '';
const num = (e: Ent, code: number, d = 0): number => { const v = e.c.find((x) => x[0] === code)?.[1]; const n = v === undefined ? d : Number(v); return Number.isFinite(n) ? n : NaN; };
/** Intermediate points of a polyline arc; bulge = tan(angle / 4). */
function bulge(a: { x: number; y: number; b: number }, c: { x: number; y: number }): P[] {
  const th = 4 * Math.atan(a.b), dx = c.x - a.x, dy = c.y - a.y, ch = Math.hypot(dx, dy);
  if (!ch) return [];
  const r = ch / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2), cx = (a.x + c.x) / 2 - (h * dy) / ch, cy = (a.y + c.y) / 2 + (h * dx) / ch, t0 = Math.atan2(a.y - cy, a.x - cx), n = Math.max(2, Math.ceil(Math.abs(th) / (Math.PI / 36)));
  return Array.from({ length: n - 1 }, (_, i) => { const t = t0 + (th * (i + 1)) / n; return [cx + Math.abs(r) * Math.cos(t), cy + Math.abs(r) * Math.sin(t)]; });
}

// ── EPANET network ────────────────────────────────────────────────────────
export function readInp(name: string, text: string): Layer[] {
  const s: Record<string, string[][]> = {}; let cur = '';
  for (const raw of text.split(/\r?\n/)) { const l = raw.split(';')[0].trim(); if (!l) continue; if (l[0] === '[') { cur = l.slice(1, -1).toUpperCase(); s[cur] = []; } else if (cur) s[cur].push(l.split(/\s+/)); }
  const xy = new Map((s.COORDINATES ?? []).map((r) => [r[0], [Number(r[1]), Number(r[2])] as P])), feats: { g: Geom | null; p: Record<string, Value> }[] = [];
  const node = (sec: string, layer: string, extra: string[]) => { for (const r of s[sec] ?? []) feats.push({ g: xy.has(r[0]) ? { kind: 'point', parts: [xy.get(r[0])!] } : null, p: { layer, id: r[0], ...Object.fromEntries(extra.map((k, i): [string, Value] => [k, r[i + 1] === undefined ? null : typed(r[i + 1])])) } }); };
  node('JUNCTIONS', 'JUNCTION', ['z', 'demand']); node('RESERVOIRS', 'RESERVOIR', ['head']); node('TANKS', 'TANK', ['z', 'init_level', 'min_level', 'max_level', 'diameter']);
  const link = (sec: string, layer: string, extra: string[]) => { for (const r of s[sec] ?? []) { const a = xy.get(r[1]), b = xy.get(r[2]), mid = (s.VERTICES ?? []).filter((v) => v[0] === r[0]).map((v) => [Number(v[1]), Number(v[2])] as P); feats.push({ g: a && b ? { kind: 'line', parts: [[a, ...mid, b]] } : null, p: { layer, id: r[0], ...Object.fromEntries(extra.map((k, i): [string, Value] => [k, r[i + 3] === undefined ? null : typed(r[i + 3])])) } }); } };
  link('PIPES', 'PIPE', ['length', 'diameter', 'roughness', 'minor_loss', 'status']); link('PUMPS', 'PUMP', ['parameters']); link('VALVES', 'VALVE', ['diameter', 'type', 'setting']);
  if (!feats.length) throw new ImportError(`${name} : réseau EPANET vide ou illisible.`, `${name}: empty or unreadable EPANET network.`);
  return buildLayers(name, 'EPANET', null, feats);
}

// ── Tables with coordinates ───────────────────────────────────────────────
const LON = /^(.*(longitude)|lon|lng|long|x_?wgs84|xwgs84)$/, LAT = /^(.*(latitude)|lat|ywgs84)$/, EAST = /^(x|est|east|easting|xutm|utmx|utme|xcoord|coordx|eastm)$/, NORTH = /^(y|nord|north|northing|yutm|utmy|utmn|ycoord|coordy|northm)$/, WKT = /^(wkt|geom|geometry|thegeom|wktgeom)$/;
export function parseTable(text: string): string[][] {
  const first = text.replace(/^﻿/, '').split(/\r?\n/).find((l) => l.trim()) ?? '';
  return parseCSV(/[;,\t]/.test(first) ? text : text.split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, '\t')).join('\n'));
}
const cell = (s: string): Value => { const t = s.trim(); if (!t) return null; const n = parseNumber(t); return Number.isFinite(n) && /\d/.test(t) && !/^[-+]?0\d/.test(t) && !/^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(t) ? n : t; };
/** Null when the table has no coordinate column (it is then an ordinary data file). */
export function readTable(name: string, rows: string[][], format = 'CSV'): Layer[] | null {
  if (!rows.length) return null;
  // Survey file without a title row: Point, East, North, Elevation, Code.
  const isNum = (s: string | undefined) => !!s?.trim() && Number.isFinite(parseNumber(s));
  const bare = rows[0].length >= 3 && rows[0].length <= 6 && [1, 2].every((i) => isNum(rows[0][i])) && (rows[0].length === 3 ? isNum(rows[0][0]) : true);
  const headless = bare ? (rows[0].length === 3 ? ['x', 'y', 'z'] : ['point', 'x', 'y', 'z', 'code', 'extra']) : null, head = headless ?? rows[0], body = headless ? rows : rows.slice(1);
  const h = head.map((x) => normalizeHeader(x ?? '')), find = (re: RegExp) => h.findIndex((x) => re.test(x));
  const w = find(WKT), lon = find(LON), lat = find(LAT), east = find(EAST), north = find(NORTH), [x, y] = lon >= 0 && lat >= 0 ? [lon, lat] : [east, north];
  if (w < 0 && (x < 0 || y < 0)) return null;
  const names = head.map((t, i) => (t ?? '').trim() || `c${i + 1}`);
  const feats = body.map((r) => ({ g: w >= 0 ? readWkt(r[w] ?? '') : ({ kind: 'point', parts: [[isNum(r[x]) ? parseNumber(r[x]) : NaN, isNum(r[y]) ? parseNumber(r[y]) : NaN]] } as Geom), p: Object.fromEntries(names.map((n, i): [string, Value] => [n, cell(r[i] ?? '')]).filter((_, i) => i !== w)) }));
  const pts = feats.flatMap((f) => (f.g?.kind === 'point' ? f.g.parts.filter(finite) : [])).slice(0, 2000), degrees = lon >= 0 && lat >= 0 ? pts.every((p) => Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90) : false;
  return buildLayers(name, format, degrees ? crsFromEpsg(4326) : null, feats, headless ? [{ fr: `Fichier sans titres, lu comme : ${head.slice(0, rows[0].length).join(', ')}`, en: `File without titles, read as: ${head.slice(0, rows[0].length).join(', ')}` }] : []);
}

// ── QGIS project ──────────────────────────────────────────────────────────
export interface QgisLayer { name: string; source: string; table: string | null; provider: string; type: string; epsg: number | null; found?: boolean }
export interface QgisProject { title: string; epsg: number | null; layers: QgisLayer[] }
export function readQgs(text: string): QgisProject {
  const q = child(parseXML(text), 'qgis');
  if (!q) throw new ImportError('Projet QGIS illisible.', 'Unreadable QGIS project.');
  const auth = (n: Node | undefined) => { const a = n && [...findAll(n, 'authid')][0]?.text.match(/EPSG:(\d+)/i)?.[1]; return a ? Number(a) : null; };
  return {
    title: textOf(q, 'title') || q.attrs.projectname || '', epsg: auth(child(q, 'projectCrs')),
    layers: [...findAll(child(q, 'projectlayers') ?? q, 'maplayer')].map((l) => { const ds = textOf(l, 'datasource'), path = ds.split('|')[0].split('?')[0].replace(/^file:\/+/, ''); return { name: textOf(l, 'layername'), source: decodeURIComponent(path.replace(/%(?![0-9a-f]{2})/gi, '%25')).split(/[\\/]/).pop() ?? '', table: ds.match(/layername=([^|]+)/)?.[1] ?? null, provider: textOf(l, 'provider'), type: l.attrs.type ?? '', epsg: auth(child(l, 'srs')) }; }),
  };
}
