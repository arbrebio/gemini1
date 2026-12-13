/** GeoTIFF and ESRI ASCII grid reading: drone orthophotos, NDVI, terrain models, interpolated maps. */
import { fromArrayBuffer, fromBlob, type GeoTIFF, type GeoTIFFImage } from 'geotiff';
import { crsFromEpsg, crsFromWkt, projector, type Crs, type Msg, type P } from './crs';
import { ImportError } from './vector';

/** Pixels of a window, row by row from the top; NaN = no data. */
export interface Window { x0: number; y0: number; px: number; py: number; w: number; h: number; bands: Float32Array[] }
export interface Raster {
  name: string; format: string; width: number; height: number; bands: number; bandNames: string[]; crs: Crs | null; x0: number; y0: number; px: number; py: number; notes: Msg[];
  /** Reads a box of the raster's own coordinates with at most `max` pixels. */
  read(box: [number, number, number, number], max: number): Promise<Window | null>;
}

export async function readTiff(name: string, blob: Blob, prj?: string, world?: string): Promise<Raster> {
  let tiff: GeoTIFF, img: GeoTIFFImage;
  try { tiff = typeof FileReader === 'undefined' ? await fromArrayBuffer(await blob.arrayBuffer()) : await fromBlob(blob); img = await tiff.getImage(); } catch { throw new ImportError(`${name} : image TIFF illisible.`, `${name}: unreadable TIFF image.`); }
  const width = img.getWidth(), height = img.getHeight(), n = img.getSamplesPerPixel(), notes: Msg[] = [], dir = img.getFileDirectory() as any;
  let x0: number, y0: number, px: number, py: number;
  const wf = world?.trim().split(/\s+/).map((v) => Number(v.replace(',', '.')));
  if (dir.ModelTransformation && (dir.ModelTransformation[1] || dir.ModelTransformation[4])) throw new ImportError(`${name} : image tournée. Reprojetez-la dans QGIS (Raster > Projections > Projection).`, `${name}: rotated image. Warp it in QGIS (Raster > Projections > Warp).`);
  try { [x0, y0] = img.getOrigin(); const r = img.getResolution(); px = Math.abs(r[0]); py = Math.abs(r[1]); } catch {
    if (wf?.length !== 6 || !wf.every(Number.isFinite) || wf[1] || wf[2]) throw new ImportError(`${name} : image sans géoréférencement. Exportez-la en GeoTIFF depuis QGIS ou le logiciel de drone.`, `${name}: image without georeferencing. Export it as GeoTIFF from QGIS or the drone software.`);
    px = Math.abs(wf[0]); py = Math.abs(wf[3]); x0 = wf[4] - px / 2; y0 = wf[5] + py / 2;
  }
  const keys = img.getGeoKeys() as any, code = keys?.ProjectedCSTypeGeoKey ?? keys?.GeographicTypeGeoKey;
  // Pixel-is-point files give the centre of the first pixel.
  if (keys?.GTRasterTypeGeoKey === 2) { x0 -= px / 2; y0 += py / 2; }
  let crs = code && code !== 32767 ? crsFromEpsg(code) : null;
  if (!crs && prj) crs = crsFromWkt(prj);
  if (!crs && code) notes.push({ fr: `Projection EPSG:${code} non reconnue${keys?.GTCitationGeoKey ? ` (${keys.GTCitationGeoKey})` : ''}`, en: `Projection EPSG:${code} not recognised${keys?.GTCitationGeoKey ? ` (${keys.GTCitationGeoKey})` : ''}` });
  const nodata = img.getGDALNoData(), extra: number[] = dir.ExtraSamples ? [...dir.ExtraSamples] : [], alpha = extra.findIndex((e) => e === 1 || e === 2), alphaAt = alpha < 0 ? -1 : n - extra.length + alpha;
  // GDAL scale / offset and band names.
  const meta = String(dir.GDAL_METADATA ?? ''), item = (k: string, s: number) => meta.match(new RegExp(`<Item name="${k}" sample="${s}"[^>]*>([^<]*)<`))?.[1], scale = (s: number) => Number(item('SCALE', s) ?? 1), offset = (s: number) => Number(item('OFFSET', s) ?? 0);
  const bands = Array.from({ length: n }, (_, i) => i).filter((i) => i !== alphaAt);
  // These two need decoders that the site's security policy does not allow.
  if ([50000, 34887].includes(dir.Compression)) throw new ImportError(`${name} : compression ${dir.Compression === 50000 ? 'ZSTD' : 'LERC'} non gérée. Dans QGIS : Exporter > Enregistrer sous, compression DEFLATE.`, `${name}: ${dir.Compression === 50000 ? 'ZSTD' : 'LERC'} compression not supported. In QGIS: Export > Save as, DEFLATE compression.`);
  const views: { img: GeoTIFFImage; f: number }[] = [{ img, f: 1 }], masks = new Map<string, GeoTIFFImage>(), ycc = dir.PhotometricInterpretation === 6 && n >= 3; // JPEG images store luminance and colour differences
  for (let i = 1, c = await tiff.getImageCount(); i < c; i++) { const v = await tiff.getImage(i), t = (v.getFileDirectory() as any).NewSubfileType ?? 0; if (t & 4) masks.set(`${v.getWidth()}x${v.getHeight()}`, v); else if (t === 1 && v.getSamplesPerPixel() === n) views.push({ img: v, f: width / v.getWidth() }); }
  views.sort((a, b) => a.f - b.f);
  for (const v of [...views.map((x) => x.img), ...masks.values()]) {
    const d = v.getFileDirectory() as any, at = d.TileOffsets ?? d.StripOffsets ?? [], len = d.TileByteCounts ?? d.StripByteCounts ?? [];
    for (let i = 0; i < at.length; i++) if (Number(at[i]) + Number(len[i] ?? 0) > blob.size) throw new ImportError(`${name} : image incomplète, une partie du fichier manque. Copiez-la ou exportez-la à nouveau.`, `${name}: incomplete image, part of the file is missing. Copy or export it again.`);
  }
  return {
    name, format: 'GeoTIFF', width, height, bands: bands.length, crs, x0, y0, px, py, notes, bandNames: bands.map((b) => item('DESCRIPTION', b) ?? `${b + 1}`),
    async read([xa, ya, xb, yb], max) {
      const c0 = Math.max(0, Math.floor((xa - x0) / px + 1e-9)), c1 = Math.min(width, Math.ceil((xb - x0) / px - 1e-9)), r0 = Math.max(0, Math.floor((y0 - yb) / py + 1e-9)), r1 = Math.min(height, Math.ceil((y0 - ya) / py - 1e-9));
      if (c1 <= c0 || r1 <= r0) return null;
      const want = Math.max(1, Math.sqrt(((c1 - c0) * (r1 - r0)) / max)), v = [...views].reverse().find((x) => x.f <= want * 1.01) ?? views[0];
      const vw = v.img.getWidth(), vh = v.img.getHeight(), fx = width / vw, fy = height / vh, a0 = Math.floor(c0 / fx), a1 = Math.min(vw, Math.ceil(c1 / fx)), b0 = Math.floor(r0 / fy), b1 = Math.min(vh, Math.ceil(r1 / fy));
      const k = Math.max(1, Math.sqrt(((a1 - a0) * (b1 - b0)) / max)), w = Math.max(1, Math.round((a1 - a0) / k)), h = Math.max(1, Math.round((b1 - b0) / k));
      const how = { window: [a0, b0, a1, b1], ...(k > 1 ? { width: w, height: h } : {}) }, data = [...((await v.img.readRasters(how)) as unknown as ArrayLike<number>[])], mask = masks.get(`${vw}x${vh}`);
      if (ycc) {
        const [Y, Cb, Cr] = data, rgb = [0, 1, 2].map(() => new Uint8ClampedArray(w * h));
        for (let i = 0; i < w * h; i++) { const b = Cb[i] - 128, r = Cr[i] - 128; rgb[0][i] = Y[i] + 1.402 * r; rgb[1][i] = Y[i] - 0.344136 * b - 0.714136 * r; rgb[2][i] = Y[i] + 1.772 * b; }
        data.splice(0, 3, ...rgb);
      }
      const al = mask ? ((await mask.readRasters(how)) as unknown as ArrayLike<number>[])[0] : alphaAt >= 0 ? data[alphaAt] : null;
      return {
        x0: x0 + a0 * fx * px, y0: y0 - b0 * fy * py, px: ((a1 - a0) * fx * px) / w, py: ((b1 - b0) * fy * py) / h, w, h,
        bands: bands.map((b) => { const s = data[b], m = scale(b), q = offset(b), out = new Float32Array(w * h); for (let i = 0; i < out.length; i++) { const x = s[i]; out[i] = (al && !al[i]) || (nodata !== null && (x === nodata || Math.fround(nodata) === x)) || !Number.isFinite(x) || Math.abs(x) > 1e37 ? NaN : x * m + q; } return out; }),
      };
    },
  };
}

export function readAsc(name: string, text: string, prj?: string): Raster {
  const t = text.trim().split(/\s+/), h: Record<string, number> = {}; let i = 0;
  while (/^[a-z]/i.test(t[i] ?? '') && !/^nan$/i.test(t[i])) { h[t[i].toLowerCase()] = Number(t[i + 1]); i += 2; }
  const w = h.ncols, rows = h.nrows, c = h.cellsize ?? h.dx, cy = h.cellsize ?? h.dy;
  if (!(w > 0 && rows > 0 && c > 0) || t.length - i < w * rows) throw new ImportError(`${name} : grille ASCII incomplète.`, `${name}: incomplete ASCII grid.`);
  const x0 = h.xllcorner ?? h.xllcenter - c / 2, y0 = (h.yllcorner ?? h.yllcenter - cy / 2) + rows * cy, nd = h.nodata_value ?? -9999, v = Float32Array.from({ length: w * rows }, (_, k) => { const n = Number(t[i + k]); return n === nd ? NaN : n; });
  return {
    name, format: 'ASCII Grid', width: w, height: rows, bands: 1, bandNames: ['1'], crs: prj ? crsFromWkt(prj) : null, x0, y0, px: c, py: cy, notes: [],
    async read([xa, ya, xb, yb], max) {
      const c0 = Math.max(0, Math.floor((xa - x0) / c)), c1 = Math.min(w, Math.ceil((xb - x0) / c)), r0 = Math.max(0, Math.floor((y0 - yb) / cy)), r1 = Math.min(rows, Math.ceil((y0 - ya) / cy));
      if (c1 <= c0 || r1 <= r0) return null;
      const k = Math.max(1, Math.sqrt(((c1 - c0) * (r1 - r0)) / max)), ow = Math.max(1, Math.round((c1 - c0) / k)), oh = Math.max(1, Math.round((r1 - r0) / k)), out = new Float32Array(ow * oh);
      for (let r = 0; r < oh; r++) for (let q = 0; q < ow; q++) out[r * ow + q] = v[(r0 + Math.min(r1 - r0 - 1, Math.floor(((r + 0.5) * (r1 - r0)) / oh))) * w + c0 + Math.min(c1 - c0 - 1, Math.floor(((q + 0.5) * (c1 - c0)) / ow))];
      return { x0: x0 + c0 * c, y0: y0 - r0 * cy, px: ((c1 - c0) * c) / ow, py: ((r1 - r0) * cy) / oh, w: ow, h: oh, bands: [out] };
    },
  };
}

/** Box of a ring in the raster's coordinates. */
export function boxOf(r: Raster, ring: [number, number][]): [number, number, number, number] {
  const pr = projector(r.crs!), pts = ring.flatMap((a, i) => { const b = ring[(i + 1) % ring.length]; return [0, 0.25, 0.5, 0.75].map((t): P => pr.from([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])); });
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
