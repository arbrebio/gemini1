/** Field geometry: areas, UTM, drip-line layout and GIS/CAD exports. GeoJSON order [lon, lat] (WGS84). */

export type LonLat = [number, number];
export type XY = [number, number];

const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), K0 = 0.9996;
const rad = (d: number) => (d * Math.PI) / 180, deg = (r: number) => (r * 180) / Math.PI;

/** Local metric frame centred on a point: accurate to better than 0.01 % for fields up to a few km. */
export interface Frame { to(p: LonLat): XY; from(p: XY): LonLat }
export function localFrame(origin: LonLat): Frame {
  const lat = rad(origin[1]), w = Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
  const mx = rad(1) * (A / w) * Math.cos(lat), my = rad(1) * ((A * (1 - E2)) / w ** 3);
  return { to: ([lon, la]) => [(lon - origin[0]) * mx, (la - origin[1]) * my], from: ([x, y]) => [origin[0] + x / mx, origin[1] + y / my] };
}

/** Drops the closing vertex when a ring repeats its first point. */
export function openRing(ring: LonLat[]): LonLat[] {
  const n = ring.length;
  return n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1] ? ring.slice(0, -1) : ring;
}
export const closeRing = (ring: LonLat[]): LonLat[] => { const r = openRing(ring); return [...r, r[0]]; };

export function centre(ring: LonLat[]): LonLat {
  const r = openRing(ring), lons = r.map((p) => p[0]), lats = r.map((p) => p[1]);
  return [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2];
}

const shoelace = (p: XY[]): number => Math.abs(p.reduce((s, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return s + x * v - u * y; }, 0)) / 2;
const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Polygon area, m². */
export function polygonArea(ring: LonLat[]): number {
  const r = openRing(ring);
  if (r.length < 3) return 0;
  const f = localFrame(centre(r));
  return shoelace(r.map(f.to));
}
/** Polyline length, m. */
export function lineLength(line: LonLat[]): number {
  if (line.length < 2) return 0;
  const f = localFrame(centre(line)), p = line.map(f.to);
  return p.slice(1).reduce((s, q, i) => s + dist(p[i], q), 0);
}
export const perimeter = (ring: LonLat[]): number => lineLength(closeRing(ring));

/** True when any two non-adjacent edges cross (the polygon is drawn wrongly). */
export function selfIntersects(ring: LonLat[]): boolean {
  const r = openRing(ring), n = r.length;
  const o = (a: LonLat, b: LonLat, c: LonLat) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = r[i], b = r[(i + 1) % n], c = r[j], d = r[(j + 1) % n];
    if (o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)) return true;
  }
  return false;
}

export function pointInPolygon([x, y]: XY, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ── UTM (Snyder 1987) ─────────────────────────────────────────────────────
export interface Utm { x: number; y: number; zone: number; north: boolean }
export const utmZone = (lon: number): number => Math.min(60, Math.floor((lon + 180) / 6) + 1);

export function toUtm([lon, lat]: LonLat, zone = utmZone(lon), north = lat >= 0): Utm {
  const p = rad(lat), ep2 = E2 / (1 - E2), n = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  const t = Math.tan(p) ** 2, c = ep2 * Math.cos(p) ** 2, a = Math.cos(p) * rad(lon - (zone * 6 - 183));
  const m = A * ((1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256) * p - ((3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * p)
    + ((15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * p) - ((35 * E2 ** 3) / 3072) * Math.sin(6 * p));
  return {
    x: K0 * n * (a + ((1 - t + c) * a ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * ep2) * a ** 5) / 120) + 500_000,
    y: K0 * (m + n * Math.tan(p) * (a * a / 2 + ((5 - t + 9 * c + 4 * c * c) * a ** 4) / 24 + ((61 - 58 * t + t * t + 600 * c - 330 * ep2) * a ** 6) / 720)) + (north ? 0 : 1e7),
    zone, north,
  };
}

export function fromUtm({ x, y, zone, north }: Utm): LonLat {
  const ep2 = E2 / (1 - E2), e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const mu = (y - (north ? 0 : 1e7)) / K0 / (A * (1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256));
  const p = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu);
  const c = ep2 * Math.cos(p) ** 2, t = Math.tan(p) ** 2, s = 1 - E2 * Math.sin(p) ** 2, n = A / Math.sqrt(s), r = (A * (1 - E2)) / s ** 1.5, d = (x - 500_000) / (n * K0);
  const lat = p - ((n * Math.tan(p)) / r) * (d * d / 2 - ((5 + 3 * t + 10 * c - 4 * c * c - 9 * ep2) * d ** 4) / 24 + ((61 + 90 * t + 298 * c + 45 * t * t - 252 * ep2 - 3 * c * c) * d ** 6) / 720);
  const lon = (d - ((1 + 2 * t + c) * d ** 3) / 6 + ((5 - 2 * c + 28 * t - 3 * c * c + 8 * ep2 + 24 * t * t) * d ** 5) / 120) / Math.cos(p);
  return [zone * 6 - 183 + deg(lon), deg(lat)];
}

// ── Layout ────────────────────────────────────────────────────────────────
export interface Layout { laterals: LonLat[][]; submains: LonLat[][]; totalLateral: number; totalSubmain: number; longest: number; emitters: number }

/**
 * Fills a plot with parallel laterals. `bearing` is the row direction in
 * degrees from north; `margin` shortens each row end and the first/last row.
 * Rows are fed from a sub-main that joins the row starts.
 */
export function layoutLaterals(ring: LonLat[], o: { spacing: number; bearing: number; margin?: number; emitterSpacing: number; feed?: 'start' | 'end' | 'middle' }): Layout {
  const r = openRing(ring), f = localFrame(centre(r)), margin = o.margin ?? 0;
  // Rotate so rows run along +x.
  const th = rad(90 - o.bearing), cos = Math.cos(th), sin = Math.sin(th);
  const rot = ([x, y]: XY): XY => [x * cos + y * sin, -x * sin + y * cos];
  const back = ([x, y]: XY): LonLat => f.from([x * cos - y * sin, x * sin + y * cos]);
  const p = r.map(f.to).map(rot);
  const ys = p.map((q) => q[1]), yMin = Math.min(...ys) + margin, yMax = Math.max(...ys) - margin;
  const segs: [XY, XY][] = [];
  if (o.spacing > 0 && (yMax - yMin) / o.spacing < 20_000) {
    const rows = Math.floor((yMax - yMin + 1e-3) / o.spacing);
    const first = yMin + (yMax - yMin - rows * o.spacing) / 2;
    for (let k = 0; k <= rows; k++) {
      const y = Math.min(yMax - 1e-6, Math.max(yMin + 1e-6, first + k * o.spacing)), xs: number[] = [];
      for (let i = 0; i < p.length; i++) {
        const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length];
        if (y1 > y !== y2 > y) xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const a = xs[i] + margin, b = xs[i + 1] - margin;
        if (b - a >= o.emitterSpacing) segs.push([[a, y], [b, y]]);
      }
    }
  }
  const feed = o.feed ?? 'start';
  const feedPts = segs.map(([a, b]): XY => (feed === 'start' ? a : feed === 'end' ? b : [(a[0] + b[0]) / 2, a[1]]));
  const lens = segs.map(([a, b]) => dist(a, b));
  const submain = feedPts.length > 1 ? [feedPts.map(back)] : [];
  return {
    laterals: segs.map(([a, b]) => [back(a), back(b)]), submains: submain,
    totalLateral: lens.reduce((s, x) => s + x, 0), totalSubmain: feedPts.slice(1).reduce((s, q, i) => s + dist(feedPts[i], q), 0),
    longest: lens.length ? Math.max(...lens) : 0, emitters: lens.reduce((s, x) => s + Math.floor(x / o.emitterSpacing + 1e-9), 0),
  };
}

// ── Exports ───────────────────────────────────────────────────────────────
export interface Shape { layer: string; name: string; kind: 'polygon' | 'line' | 'point'; coords: LonLat[]; /** Gaps inside a polygon */ holes?: LonLat[][]; props?: Record<string, unknown> }
const xml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const toGeoJSON = (shapes: Shape[]) => ({
  type: 'FeatureCollection' as const,
  features: shapes.map((s) => ({
    type: 'Feature' as const, properties: { layer: s.layer, name: s.name, ...s.props },
    geometry: s.kind === 'point' ? { type: 'Point', coordinates: s.coords[0] } : s.kind === 'line' ? { type: 'LineString', coordinates: s.coords } : { type: 'Polygon', coordinates: [closeRing(s.coords), ...(s.holes ?? []).map(closeRing)] },
  })),
});

export function toKML(name: string, shapes: Shape[]): string {
  const pts = (c: LonLat[]) => c.map(([x, y]) => `${x.toFixed(8)},${y.toFixed(8)},0`).join(' ');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(name)}</name>` + shapes.map((s) =>
    `<Placemark><name>${xml(s.name)}</name><description>${xml(s.layer)}</description>` + (s.kind === 'point' ? `<Point><coordinates>${pts(s.coords)}</coordinates></Point>`
      : s.kind === 'line' ? `<LineString><coordinates>${pts(s.coords)}</coordinates></LineString>`
      : `<Polygon><outerBoundaryIs><LinearRing><coordinates>${pts(closeRing(s.coords))}</coordinates></LinearRing></outerBoundaryIs>${(s.holes ?? []).map((h) => `<innerBoundaryIs><LinearRing><coordinates>${pts(closeRing(h))}</coordinates></LinearRing></innerBoundaryIs>`).join('')}</Polygon>`) + '</Placemark>').join('') + '</Document></kml>';
}

/** AutoCAD R12 ASCII DXF in UTM metres: opens in AutoCAD, QGIS, and as a background or pipe import in IRRICAD. */
export function toDXF(shapes: Shape[]): string {
  const all = shapes.flatMap((s) => s.coords);
  const zone = all.length ? utmZone(centre(all)[0]) : 30, north = all.length ? centre(all)[1] >= 0 : true;
  const layers = [...new Set(shapes.map((s) => s.layer))];
  const clean = (s: string) => s.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/[^A-Za-z0-9_-]/g, '_').toUpperCase().slice(0, 31) || 'LAYER';
  const out: (string | number)[] = [999, `UTM zone ${zone}${north ? 'N' : 'S'} WGS84 metres`, 0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC',
    0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, layers.length];
  layers.forEach((l, i) => out.push(0, 'LAYER', 2, clean(l), 70, 0, 62, (i % 6) + 1, 6, 'CONTINUOUS'));
  out.push(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  for (const s of shapes) {
    const l = clean(s.layer), p = (s.kind === 'polygon' ? openRing(s.coords) : s.coords).map((c) => toUtm(c, zone, north));
    if (s.kind === 'point') { out.push(0, 'POINT', 8, l, 10, p[0].x.toFixed(3), 20, p[0].y.toFixed(3), 30, 0); continue; }
    out.push(0, 'POLYLINE', 8, l, 66, 1, 10, 0, 20, 0, 30, 0, 70, s.kind === 'polygon' ? 1 : 0);
    for (const q of p) out.push(0, 'VERTEX', 8, l, 10, q.x.toFixed(3), 20, q.y.toFixed(3), 30, 0);
    out.push(0, 'SEQEND', 8, l);
  }
  out.push(0, 'ENDSEC', 0, 'EOF');
  return out.join('\r\n') + '\r\n';
}

/** Survey points (Point,East,North,Elevation,Code) in UTM, the layout IRRICAD and survey tools read. */
export function toSurveyCSV(shapes: Shape[], elevation = 0): string {
  const all = shapes.flatMap((s) => s.coords);
  if (!all.length) return '';
  const zone = utmZone(centre(all)[0]), north = centre(all)[1] >= 0;
  let n = 0;
  return 'Point,East,North,Elevation,Code\r\n' + shapes.flatMap((s) => s.coords.map((c) => {
    const u = toUtm(c, zone, north);
    return `${++n},${u.x.toFixed(3)},${u.y.toFixed(3)},${elevation},${s.layer.replace(/[,\r\n"]/g, ' ')}`;
  })).join('\r\n') + '\r\n';
}

/** Reads the first polygon from GeoJSON text or KML text. */
export function parseBoundary(text: string): LonLat[] | null {
  const valid = (r: LonLat[]) => (r.length >= 3 && r.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90) ? openRing(r) : null);
  if (text.trimStart().startsWith('{')) {
    try {
      const find = (g: any): LonLat[] | null => {
        if (!g) return null;
        if (g.type === 'FeatureCollection') { for (const f of g.features ?? []) { const r = find(f); if (r) return r; } return null; }
        if (g.type === 'Feature') return find(g.geometry);
        const ring = g.type === 'Polygon' ? g.coordinates?.[0] : g.type === 'MultiPolygon' ? g.coordinates?.[0]?.[0] : null;
        return ring ? valid(ring.map((p: number[]) => [Number(p[0]), Number(p[1])] as LonLat)) : null;
      };
      return find(JSON.parse(text));
    } catch { return null; }
  }
  const m = text.match(/<(?:\w+:)?Polygon[\s\S]*?<(?:\w+:)?coordinates>([\s\S]*?)<\//);
  return m ? valid(m[1].trim().split(/\s+/).map((t) => t.split(',').map(Number).slice(0, 2) as LonLat)) : null;
}
