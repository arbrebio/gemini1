/** Opens whatever the user drops: loose files, shapefile parts, zipped folders, QGIS projects. */
import { readXLSX, unzipBytes } from '../sheets';
import { crsFromEpsg, type Crs, type Msg } from './crs';
import { readAsc, readTiff, type Raster } from './raster';
import { buildLayers, decodeText, ImportError, parseTable, readDxf, readGeoJSON, readGpkg, readGpx, readInp, readIsoXml, readKml, readQgs, readShapefile, readTable, type Layer, type QgisProject } from './vector';

export interface Opened { layers: Layer[]; rasters: Raster[]; tables: { name: string; rows: string[][] }[]; project: QgisProject | null; notes: Msg[] }
export const MAX_VECTOR_MB = 150;
const ext = (n: string) => n.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '', base = (n: string) => n.split(/[\\/]/).pop()!, stem = (n: string) => base(n).replace(/\.[^.]+$/, '');
const msg = (fr: string, en: string): Msg => ({ fr, en });

/** Files that cannot be read here, with the way out. */
const CLOSED: Record<string, Msg> = {
  dwg: msg('Format DWG fermé : dans AutoCAD ou le logiciel d’origine, enregistrez en DXF.', 'Closed DWG format: save as DXF in AutoCAD or the original software.'),
  dez: msg('Fichier de projet IRRICAD : son format est fermé. Exportez le plan en DXF depuis IRRICAD, puis envoyez le DXF.', 'IRRICAD project file: its format is closed. Export the plan as DXF from IRRICAD, then send the DXF.'),
  gdb: msg('Géodatabase ESRI : exportez la couche en GeoPackage depuis QGIS.', 'ESRI geodatabase: export the layer as GeoPackage from QGIS.'), gdbtable: msg('Géodatabase ESRI : exportez la couche en GeoPackage depuis QGIS.', 'ESRI geodatabase: export the layer as GeoPackage from QGIS.'),
  tab: msg('Table MapInfo : exportez-la en GeoPackage depuis QGIS.', 'MapInfo table: export it as GeoPackage from QGIS.'), mif: msg('Fichier MapInfo : exportez-le en GeoPackage depuis QGIS.', 'MapInfo file: export it as GeoPackage from QGIS.'),
  ecw: msg('Image ECW : convertissez-la en GeoTIFF dans QGIS.', 'ECW image: convert it to GeoTIFF in QGIS.'), jp2: msg('Image JPEG 2000 : convertissez-la en GeoTIFF dans QGIS.', 'JPEG 2000 image: convert it to GeoTIFF in QGIS.'),
  las: msg('Nuage de points : exportez un modèle de terrain en GeoTIFF.', 'Point cloud: export a terrain model as GeoTIFF.'), laz: msg('Nuage de points : exportez un modèle de terrain en GeoTIFF.', 'Point cloud: export a terrain model as GeoTIFF.'),
  xls: msg('Ancien format .xls : enregistrez le fichier en .xlsx.', 'Old .xls format: save the file as .xlsx.'), rar: msg('Archive RAR : utilisez un fichier .zip.', 'RAR archive: use a .zip file.'), '7z': msg('Archive 7z : utilisez un fichier .zip.', '7z archive: use a .zip file.'),
  pdf: msg('Un PDF ne contient pas de données mesurables : envoyez le fichier d’origine.', 'A PDF holds no measurable data: send the original file.'),
};
/** Companion files that need no message of their own. */
const SIDE = new Set(['shx', 'prj', 'cpg', 'dbf', 'sbn', 'sbx', 'qix', 'qmd', 'qml', 'sld', 'qgd', 'xml_', 'tfw', 'tifw', 'ovr', 'wld', 'fix', 'lyr', 'ds_store', 'ini', 'png', 'jpg', 'jpeg', 'txt_']);

export async function openFiles(input: { name: string; blob: Blob }[]): Promise<Opened> {
  const out: Opened = { layers: [], rasters: [], tables: [], project: null, notes: [] }, files = new Map<string, Blob>();
  for (const f of input) {
    const e = ext(f.name);
    if (e === 'zip' || e === 'kmz' || e === 'qgz') {
      if (f.blob.size > 400 * 1048576) { out.notes.push(msg(`${f.name} : archive trop lourde (400 Mo max).`, `${f.name}: archive too large (400 MB max).`)); continue; }
      let z: Map<string, Uint8Array>;
      try { z = await unzipBytes(new Uint8Array(await f.blob.arrayBuffer()), (n) => !n.endsWith('/') && !n.includes('__MACOSX') && !base(n).startsWith('.'), 800 * 1048576); } catch { out.notes.push(msg(`${f.name} : archive illisible, incomplète ou trop lourde.`, `${f.name}: unreadable, incomplete or too large archive.`)); continue; }
      for (const [n, b] of z) {
        if (['zip', 'kmz', 'qgz'].includes(ext(n))) { const inner = await unzipBytes(b, (x) => !x.endsWith('/'), 200 * 1048576).catch(() => new Map<string, Uint8Array>()); for (const [m, c] of inner) files.set(`${stem(n)}/${m}`, new Blob([c as BlobPart])); }
        else files.set(e === 'kmz' && base(n).toLowerCase() === 'doc.kml' ? `${stem(f.name)}.kml` : n, new Blob([b as BlobPart]));
      }
    } else files.set(f.name, f.blob);
  }
  const key = (n: string) => n.toLowerCase(), index = new Map([...files.keys()].map((n) => [key(n), n])), mate = (n: string, e: string) => { const m = index.get(key(n.replace(/\.[^.]+$/, '.' + e))); return m ? files.get(m) : undefined; };
  const bytes = async (n: string, b: Blob) => { if (b.size > MAX_VECTOR_MB * 1048576) throw new ImportError(`${base(n)} : fichier trop lourd (${MAX_VECTOR_MB} Mo max pour une couche).`, `${base(n)}: file too large (${MAX_VECTOR_MB} MB max for a layer).`); return new Uint8Array(await b.arrayBuffer()); };
  const text = async (n: string, b: Blob) => decodeText(await bytes(n, b));
  const origin = new Map<Layer | Raster, string>();

  for (const [n, b] of files) {
    const e = ext(n), name = stem(n), add = (l: Layer[]) => { if (!l.length) out.notes.push(msg(`${base(n)} : aucun objet localisé dans ce fichier.`, `${base(n)}: no located feature in this file.`)); for (const x of l) origin.set(x, base(n).toLowerCase()); out.layers.push(...l); };
    try {
      if (CLOSED[e]) out.notes.push(msg(`${base(n)} : ${CLOSED[e].fr}`, `${base(n)}: ${CLOSED[e].en}`));
      else if (e === 'shp') { const dbf = mate(n, 'dbf'), prj = mate(n, 'prj'), cpg = mate(n, 'cpg'); add(readShapefile(name, { shp: await bytes(n, b), dbf: dbf && new Uint8Array(await dbf.arrayBuffer()), prj: await prj?.text(), cpg: await cpg?.text() })); }
      else if (e === 'dbf' && !mate(n, 'shp')) out.notes.push(msg(`${base(n)} seul : ajoutez aussi le fichier .shp.`, `${base(n)} alone: add the .shp file too.`));
      else if (e === 'gpkg') { const r = readGpkg(await bytes(n, b)); add(r.layers); out.notes.push(...r.notes); }
      else if (e === 'geojson' || e === 'json') add(readGeoJSON(name, await text(n, b)));
      else if (e === 'kml') add(readKml(name, await text(n, b)));
      else if (e === 'gpx') add(readGpx(name, await text(n, b)));
      else if (e === 'dxf') add(readDxf(name, await bytes(n, b)));
      else if (e === 'inp') add(readInp(name, await text(n, b)));
      else if (e === 'xml') { const t = await text(n, b); if (/<ISO11783_TaskData/i.test(t)) add(readIsoXml(name, t)); else if (!mate(n, 'tif') && !/\.(tif|tiff|shp|gpkg)\.(aux\.)?xml$/i.test(n)) out.notes.push(msg(`${base(n)} : ce XML n’est pas un fichier ISOXML.`, `${base(n)}: this XML is not an ISOXML file.`)); }
      else if (e === 'qgs') { out.project = readQgs(await text(n, b)); }
      else if (e === 'tif' || e === 'tiff') { const r = await readTiff(name, b, await mate(n, 'prj')?.text(), await (mate(n, 'tfw') ?? mate(n, 'tifw') ?? mate(n, 'wld'))?.text()); origin.set(r, base(n).toLowerCase()); out.rasters.push(r); }
      else if (e === 'asc' || e === 'grd') { const r = readAsc(name, await text(n, b), await mate(n, 'prj')?.text()); origin.set(r, base(n).toLowerCase()); out.rasters.push(r); }
      else if (['csv', 'txt', 'xyz', 'pts', 'xlsx', 'tsv'].includes(e)) {
        const rows = e === 'xlsx' ? await readXLSX(await bytes(n, b)) : parseTable(await text(n, b)), l = readTable(name, rows, e === 'xlsx' ? 'Excel' : 'CSV');
        if (l) add(l); else if (rows.length > 1) out.tables.push({ name: base(n), rows }); else out.notes.push(msg(`${base(n)} : fichier vide.`, `${base(n)}: empty file.`));
      } else if (!SIDE.has(e)) out.notes.push(msg(`${base(n)} : format non géré. Formats acceptés dans la liste ci-dessous.`, `${base(n)}: unsupported format. See the accepted formats below.`));
    } catch (x) {
      // One bad file never hides the good ones.
      const m = x instanceof ImportError ? x : new ImportError(`${base(n)} : fichier illisible ou endommagé.`, `${base(n)}: unreadable or damaged file.`);
      out.notes.push(msg(m.fr, m.en));
    }
  }
  // The project gives layer titles and the projection of layers that have none.
  if (out.project) for (const q of out.project.layers) {
    const hit = [...origin].find(([l, f]) => f === q.source.toLowerCase() && (!q.table || !('features' in l) || l.name.replace(/ · .*$/, '') === q.table)), l = hit?.[0];
    q.found = !!l;
    if (!l) continue;
    if (!l.crs && q.epsg) { l.crs = crsFromEpsg(q.epsg); if (l.crs) l.notes.push(msg('Projection prise dans le projet QGIS', 'Projection taken from the QGIS project')); }
    if (q.name) l.name = q.name;
  }
  return out;
}

/** Likely UTM zone for a drawing without projection, from a known position. Offered, never applied silently. */
export const utmGuess = (at: [number, number]): Crs => crsFromEpsg((at[1] >= 0 ? 32600 : 32700) + Math.min(60, Math.floor((at[0] + 180) / 6) + 1))!;
export { buildLayers };
