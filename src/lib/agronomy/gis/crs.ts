/**
 * Coordinate systems of imported files → WGS84 longitude / latitude.
 * Old national datums need a shift of 200 to 600 m: it is applied when known
 * and reported when it is not, never skipped silently.
 */
import proj4 from 'proj4';
import type { LonLat } from '../geo';

export type P = [number, number];
export interface Msg { fr: string; en: string }
export interface Crs { name: string; proj: string; epsg?: number; note?: Msg; /** South African Lo grids count westings and southings */ lo?: boolean }

const CLARKE = '+a=6378249.145 +rf=293.465', GRS = '+ellps=GRS80 +towgs84=0,0,0';
/** Datum name (letters and digits only) → ellipsoid and shift to WGS84 (EPSG registry values). */
const SHIFTS: [RegExp, string][] = [
  [/abidjan1987/, `${CLARKE} +towgs84=-124.76,53,466.79`], [/locodjo1965/, `${CLARKE} +towgs84=-125,53,467`],
  [/^d?cape$/, '+a=6378249.145 +rf=293.4663077 +towgs84=-136,-108,-292'], [/europeandatum1950|european1950|^ed50/, '+ellps=intl +towgs84=-87,-98,-121'],
  [/accra/, '+a=6378300 +rf=296 +towgs84=-170,33,326'], [/leigon/, `${CLARKE} +towgs84=-130,29,364`], [/minna/, `${CLARKE} +towgs84=-92,-93,122`],
];
/** Datums within about a metre of WGS84. */
const SAME = /wgs1984|wgs84|worldgeodeticsystem1984|etrs|europeanterrestrial|rgf93|rgf1993|reseaugeodesiquefrancais1993|hartebeesthoek|sirgas|itrf|northamerican(datum)?1983|nad83|gda94|gda2020|regcan|regventestrs|cgcs2000|china2000|igs\d|rgsh|marcogeocentrico/;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const GEO: Record<number, [string, string]> = {
  4326: ['WGS 84', '+datum=WGS84'], 4979: ['WGS 84 3D', '+datum=WGS84'], 4258: ['ETRS89', GRS], 4148: ['Hartebeesthoek94', '+ellps=WGS84 +towgs84=0,0,0'], 4674: ['SIRGAS 2000', GRS], 4171: ['RGF93', GRS], 4269: ['NAD83', GRS],
  4143: ['Abidjan 1987', SHIFTS[0][1]], 4142: ['Locodjo 1965', SHIFTS[1][1]], 4222: ['Cape', SHIFTS[2][1]], 4230: ['ED50', SHIFTS[3][1]], 4168: ['Accra', SHIFTS[4][1]], 4250: ['Leigon', SHIFTS[5][1]], 4263: ['Minna', SHIFTS[6][1]],
};
const utm = (zone: number, south: boolean, datum: string) => `+proj=utm +zone=${zone}${south ? ' +south' : ''} ${datum} +units=m +no_defs`;

/** Known EPSG codes: all WGS84 UTM zones plus the grids used where the company works. */
export function crsFromEpsg(code: number): Crs | null {
  const make = (name: string, proj: string, lo?: boolean): Crs => ({ name: `${name} (EPSG:${code})`, proj, epsg: code, ...(lo ? { lo } : {}) });
  if (GEO[code]) return make(GEO[code][0], `+proj=longlat ${GEO[code][1]} +no_defs`);
  if (code === 3857 || code === 900913 || code === 102100) return make('Web Mercator', '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs');
  const z = code % 100;
  if (code >= 32601 && code <= 32660) return make(`WGS 84 / UTM ${z}N`, utm(z, false, '+datum=WGS84'));
  if (code >= 32701 && code <= 32760) return make(`WGS 84 / UTM ${z}S`, utm(z, true, '+datum=WGS84'));
  if (code >= 25828 && code <= 25838) return make(`ETRS89 / UTM ${z}N`, utm(z, false, GRS));
  if (code >= 23028 && code <= 23038) return make(`ED50 / UTM ${z}N`, utm(z, false, GEO[4230][1]));
  if (code >= 31965 && code <= 31976) return make(`SIRGAS 2000 / UTM ${code - 31954}N`, utm(code - 31954, false, GRS));
  if (code >= 31977 && code <= 31985) return make(`SIRGAS 2000 / UTM ${code - 31960}S`, utm(code - 31960, true, GRS));
  if (code === 2041 || code === 2043) return make(`Abidjan 1987 / UTM ${code === 2041 ? 30 : 29}N`, utm(code === 2041 ? 30 : 29, false, GEO[4143][1]));
  if (code === 2040 || code === 2042) return make(`Locodjo 1965 / UTM ${code === 2040 ? 30 : 29}N`, utm(code === 2040 ? 30 : 29, false, GEO[4142][1]));
  if (code >= 2046 && code <= 2055) { const l = 15 + (code - 2046) * 2; return make(`Hartebeesthoek94 / Lo${l}`, `+proj=tmerc +lat_0=0 +lon_0=${l} +k=1 +x_0=0 +y_0=0 ${GEO[4148][1]} +units=m +no_defs`, true); }
  if (code >= 22275 && code <= 22293 && code % 2) { const l = code - 22260; return make(`Cape / Lo${l}`, `+proj=tmerc +lat_0=0 +lon_0=${l} +k=1 +x_0=0 +y_0=0 ${GEO[4222][1]} +units=m +no_defs`, true); }
  if (code === 2154) return make('RGF93 / Lambert-93', `+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 ${GRS} +units=m +no_defs`);
  if (code === 25000) return make('Leigon / Ghana Metre Grid', `+proj=tmerc +lat_0=4.66666666666667 +lon_0=-1 +k=0.99975 +x_0=274319.51 +y_0=0 ${GEO[4250][1]} +units=m +no_defs`);
  if (code === 2136) return make('Accra / Ghana National Grid', `+proj=tmerc +lat_0=4.66666666666667 +lon_0=-1 +k=0.99975 +x_0=274319.739163358 +y_0=0 ${GEO[4168][1]} +to_meter=0.304799710181509 +no_defs`);
  if (code === 26331 || code === 26332) return make(`Minna / UTM ${z}N`, utm(z, false, GEO[4263][1]));
  return null;
}

/** Reads an OGC or ESRI .prj text. Null when the projection type is not handled. */
export function crsFromWkt(wkt: string): Crs | null {
  const w = wkt.trim(), str = (k: string) => w.match(new RegExp(`\\b${k}\\s*\\[\\s*"([^"]*)"`, 'i'))?.[1];
  // The outermost EPSG code is written last.
  const code = w.match(/(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]\s*\]\s*$/i)?.[1], known = code ? crsFromEpsg(Number(code)) : null;
  if (known) return known;
  if (!/^(PROJCS|GEOGCS)\s*\[/i.test(w)) return null;
  const name = str('PROJCS') ?? str('GEOGCS') ?? '?', datum = norm(str('DATUM') ?? ''), sph = w.match(/SPHEROID\s*\[\s*"[^"]*"\s*,\s*([\d.eE+]+)\s*,\s*([\d.eE+]+)/i);
  const own = w.match(/TOWGS84\s*\[([^\]]+)\]/i)?.[1].split(',').map(Number).filter(Number.isFinite), ell = sph ? `+a=${sph[1]} ${Number(sph[2]) ? `+rf=${sph[2]}` : `+b=${sph[1]}`}` : '+ellps=WGS84';
  const shift = SHIFTS.find(([re]) => re.test(datum.replace(/^d(?=[a-z])/, '')) || re.test(datum));
  let d: string, note: Msg | undefined;
  if (own && own.some((x) => x)) d = `${ell} +towgs84=${own.join(',')}`;
  else if (shift) d = shift[1];
  else {
    d = `${ell} +towgs84=0,0,0`;
    if (!SAME.test(datum)) note = { fr: `Datum « ${str('DATUM')} » non répertorié : la position peut être décalée de plusieurs centaines de mètres. Contrôlez sur la carte ou réexportez en WGS 84.`, en: `Datum "${str('DATUM')}" is not listed: positions may be off by several hundred metres. Check on the map or export again in WGS 84.` };
  }
  const pm = Number(w.match(/PRIMEM\s*\[\s*"[^"]*"\s*,\s*([-\d.eE+]+)/i)?.[1] ?? 0), out = (proj: string): Crs => ({ name, proj: `${proj} ${d}${pm ? ` +pm=${pm}` : ''} +no_defs`, ...(note ? { note } : {}) });
  if (/^GEOGCS/i.test(w)) return out('+proj=longlat');
  const par = new Map([...w.matchAll(/PARAMETER\s*\[\s*"([^"]+)"\s*,\s*([-\d.eE+]+)/gi)].map((m) => [m[1].toLowerCase(), Number(m[2])]));
  const unit = Number([...w.matchAll(/\bUNIT\s*\[\s*"[^"]*"\s*,\s*([\d.eE+-]+)/gi)].pop()?.[1] ?? 1), v = (...k: string[]) => { for (const x of k) if (par.has(x)) return par.get(x)!; return 0; };
  // proj expects false easting / northing in metres; WKT gives them in the file's unit.
  const tail = `+x_0=${v('false_easting') * unit} +y_0=${v('false_northing') * unit}${Math.abs(unit - 1) > 1e-12 ? ` +to_meter=${unit}` : ' +units=m'}`, lon = v('central_meridian', 'longitude_of_center', 'longitude_of_origin'), lat = v('latitude_of_origin', 'latitude_of_center'), k = par.get('scale_factor') ?? 1;
  const type = norm(str('PROJECTION') ?? '');
  const proj = /^(transversemercator(southorientated)?|gausskruger)$/.test(type) ? `+proj=tmerc +lat_0=${lat} +lon_0=${lon} +k=${k}`
    : /^lambertconformalconic2sp$/.test(type) || (type === 'lambertconformalconic' && par.has('standard_parallel_2')) ? `+proj=lcc +lat_0=${lat} +lon_0=${lon} +lat_1=${v('standard_parallel_1')} +lat_2=${v('standard_parallel_2')}`
    : /^lambertconformalconic(1sp)?$/.test(type) ? `+proj=lcc +lat_0=${lat} +lon_0=${lon} +lat_1=${par.get('standard_parallel_1') ?? lat} +k_0=${k}`
    : /^albers/.test(type) ? `+proj=aea +lat_0=${lat} +lon_0=${lon} +lat_1=${v('standard_parallel_1')} +lat_2=${v('standard_parallel_2')}`
    : /auxiliarysphere|popularvisualisation/.test(type) || (/^mercator/.test(type) && /pseudo-?_?mercator/i.test(name)) ? null : undefined;
  if (proj === null) return crsFromEpsg(3857);
  if (proj === undefined) return null;
  const lo = type === 'transversemercatorsouthorientated' || (/\bLo_?\s?\d\d\b|_Lo\d\d/i.test(name) && /hartebeesthoek|cape/.test(datum));
  return { ...out(`${proj} ${tail}`), ...(lo ? { lo } : {}) };
}

/** Typed by the user: "EPSG:32630", "32630", a proj string or a .prj text. */
export function crsFromText(text: string): Crs | null {
  const t = text.trim(), code = t.match(/^(?:EPSG\s*:{1,2}\s*)?(\d{4,6})$/i)?.[1];
  if (code) return crsFromEpsg(Number(code));
  if (/^(PROJCS|GEOGCS|PROJCRS|GEOGCRS)/i.test(t)) return crsFromWkt(t);
  if (!t.startsWith('+proj=')) return null;
  try { proj4(t).forward([0, 0]); return { name: t.slice(0, 60), proj: t }; } catch { return null; }
}

/** "urn:ogc:def:crs:EPSG::32630", "EPSG:32630" or CRS84. */
export function crsFromUrn(urn: string): Crs | null {
  if (/CRS84/i.test(urn)) return crsFromEpsg(4326);
  const c = urn.match(/EPSG:(?::|[\d.]*:)?(\d+)$/i)?.[1];
  return c ? crsFromEpsg(Number(c)) : null;
}

export interface Projector { to(p: P): LonLat; from(p: LonLat): P }
export function projector(crs: Crs): Projector {
  if (/\+proj=longlat/.test(crs.proj) && /datum=WGS84|towgs84=0,0,0(?:\s|$)/.test(crs.proj) && !crs.proj.includes('+pm=')) return { to: (p) => [p[0], p[1]], from: (p) => [p[0], p[1]] };
  const c = proj4(crs.proj, '+proj=longlat +datum=WGS84 +no_defs');
  return {
    // Southings are written positive in surveyors' files and negative in ESRI files. Both land in the same place.
    to: ([x, y]) => c.forward(crs.lo && y > 0 ? [-x, -y] : [x, y]) as LonLat,
    from: (p) => c.inverse([p[0], p[1]]) as P,
  };
}
export const validLonLat = ([x, y]: P): boolean => Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90;
