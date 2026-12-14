/** Opens GIS, CAD and drone files in the browser and turns them into plots, maps, records, designs and reports. */
import { $, L, api, busy, confirmDelete, download, entries, esc, fail, fmt, fmtDate, list, options, pick, start, SYSTEMS, toast, today, val, type Opt, type Plot } from './core';
import { createMap, Lf, ll } from './geomap';
import { OBJECTS } from './objects';
import { previewSheet, rowId } from './sheetImport';
import { supabase } from '../../lib/supabase';
import { FORMS, formByType } from '../../lib/agronomy/forms';
import { centre, polygonArea, selfIntersects, toDXF, toKML, type LonLat, type Shape } from '../../lib/agronomy/geo';
import { cellRing, indexStats, type Grid } from '../../lib/agronomy/indices';
import { mapColumns, toCSV, writeXLSX, XLSX_MIME, zip, type Cell } from '../../lib/agronomy/sheets';
import { crsFromEpsg, crsFromText, projector, type Crs, type Msg } from '../../lib/agronomy/gis/crs';
import { openFiles, utmGuess } from '../../lib/agronomy/gis/open';
import { anchor, areaOf, gridPolygons, interpolate, layerGeoJSON, lengthOf, numbers, numericFields, plotAt, plotRing, rasterInPlot, summarise, totalsBy, toWgs84, vertices, type Formula } from '../../lib/agronomy/gis/process';
import type { Raster } from '../../lib/agronomy/gis/raster';
import { ImportError, type Feature, type Layer } from '../../lib/agronomy/gis/vector';

interface Item { n: number; name: string; layer: Layer | null; raster: Raster | null; crs: Crs | null; /** Projection proposed by us, waiting for the user's check */ guessed: boolean; wgs: Feature[]; shown: boolean; group: Lf.LayerGroup; color: string; field: string; error: string }
interface Saved { id: string; project_id: string; name: string; size_bytes: number; summary: string | null; created_at: string }
const app = await start();
const COLORS = ['#257de0', '#f47230', '#00b894', '#6a4ce2', '#ec4647', '#f2a600', '#ee7fac', '#008a17'], RAMP = ['#f7fcf0', '#c9eac3', '#8fd19e', '#4eb36f', '#238b45', '#00441b'], DRAWN = 6000;
let items: Item[] = [], cur: Item | null = null, map: Lf.Map | null = null, result: Lf.LayerGroup | null = null, sources: { name: string; blob: Blob }[] = [], saved: Saved[] = [], run = 0;
const num = (v: number | null | undefined, d = 3) => (v == null || !Number.isFinite(v) ? '–' : fmt(v, Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 100 ? 1 : d));
const size = (b: number) => (b > 1048576 ? `${fmt(b / 1048576, 1)} ${L('Mo', 'MB')}` : `${fmt(Math.max(1, b / 1024), 0)} ${L('Ko', 'KB')}`);
const note = (t: string, warn = true) => `<p class="text-sm rounded-lg p-3 ${warn ? 'bg-amber-50 text-amber-900' : 'bg-green-50 text-green-900'}">${esc(t)}</p>`;
const sel = (id: string, label: string, html: string, cls = '') => `<div class="${cls}"><label class="label" for="${id}">${esc(label)}</label><select id="${id}" class="input">${html}</select></div>`;
const inp = (id: string, label: string, value = '', attrs = '') => `<div><label class="label" for="${id}">${esc(label)}</label><input id="${id}" class="input" value="${esc(value)}" ${attrs}/></div>`;
const table = (head: string[], rows: string[][], nums = 99) => `<div class="overflow-x-auto max-h-[50vh]"><table class="tbl"><thead><tr>${head.map((h, i) => `<th class="${i >= nums ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i >= nums ? 'num' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const mapped = () => app.plots.filter((p) => p.boundary);
const say = (m: Msg) => pick(m);

// ── Opening ───────────────────────────────────────────────────────────────
async function open(files: { name: string; blob: Blob }[]) {
  if (!files.length) return;
  const turn = ++run;
  $('f-status').innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${L('Lecture des fichiers…', 'Reading files…')}`; $('f-notes').innerHTML = '';
  await new Promise((r) => setTimeout(r, 20)); // let the message appear before the heavy work
  try {
    const r = await openFiles(files);
    if (turn !== run) return;
    for (const i of items) i.group.remove();
    sources = files; cur = null; result?.clearLayers();
    items = [...r.layers.map((l) => ({ layer: l, raster: null, name: l.name, crs: l.crs })), ...r.rasters.map((x) => ({ layer: null, raster: x, name: x.name, crs: x.crs }))].map((x, n): Item => ({ ...x, n, guessed: false, wgs: [], shown: true, group: Lf.layerGroup(), color: COLORS[n % COLORS.length], field: '', error: '' }));
    const p = r.project;
    $('f-notes').innerHTML = (p ? `<div class="text-sm rounded-lg bg-gray-50 p-3"><b>${L('Projet QGIS', 'QGIS project')}${p.title ? ` « ${esc(p.title)} »` : ''}</b><ul class="mt-1 space-y-0.5">${p.layers.map((l) => { const web = l.provider === 'wms' || l.provider === 'postgres'; return `<li><i class="fas ${l.found ? 'fa-check text-green-700' : web ? 'fa-globe text-gray-500' : 'fa-triangle-exclamation text-amber-700'} w-5"></i>${esc(l.name)} ${l.found ? '' : `<span class="text-gray-600">${web ? L('service en ligne, non importé', 'online service, not imported') : `${L('fichier à ajouter :', 'file to add:')} ${esc(l.source || l.provider)}`}</span>`}</li>`; }).join('')}</ul>${p.layers.some((l) => !l.found && l.provider !== 'wms' && l.provider !== 'postgres') ? `<p class="mt-2 text-gray-700">${L('Un projet QGIS ne contient que des liens. Déposez le projet et ses fichiers ensemble, ou un .zip du dossier.', 'A QGIS project only holds links. Drop the project and its files together, or a .zip of the folder.')}</p>` : ''}</div>` : '')
      + r.notes.map((n) => note(say(n))).join('')
      + r.tables.map((t) => `<p class="text-sm rounded-lg bg-gray-50 p-3">${esc(t.name)} : ${L('tableau sans coordonnées.', 'table without coordinates.')} <a class="underline text-[#194642] font-medium" href="/agronomy/import/">${L('Ouvrez-le dans Import et Kobo', 'Open it in Import and Kobo')}</a></p>`).join('');
    $('f-status').textContent = items.length ? `${items.length} ${L('couche(s) lue(s)', 'layer(s) read')}` : L('Aucune couche exploitable dans ces fichiers.', 'No usable layer in these files.');
    $('f-work').classList.toggle('hidden', !items.length);
    document.getElementById('f-save')?.classList.toggle('hidden', !items.length);
    if (!items.length) return;
    const known = mapped()[0]?.boundary, here: LonLat = known ? centre(known) : [-5.27, 6.82];
    map ??= createMap('f-map', here); result ??= Lf.layerGroup().addTo(map); map.invalidateSize();
    for (const i of items) {
      if (!i.crs) { i.crs = utmGuess(here); i.guessed = true; }
      await place(i);
    }
    fit(items); choose(items[0]);
  } catch (e) { if (turn === run) { $('f-status').textContent = ''; $('f-notes').innerHTML = note(e instanceof ImportError ? L(e.fr, e.en) : L('Ces fichiers n’ont pas pu être lus.', 'These files could not be read.')); if (!(e instanceof ImportError)) console.error(e); } }
}

/** Converts a layer to longitude / latitude with its current projection and draws it. */
async function place(i: Item) {
  i.error = ''; i.wgs = [];
  try { if (i.layer && i.crs) i.wgs = toWgs84(i.layer.features, i.crs); } catch { i.error = L('Cette projection place les objets hors de la Terre. Choisissez-en une autre.', 'This projection puts the features outside the Earth. Choose another one.'); }
  await paint(i);
}
const shade = (v: number, a: number, b: number) => RAMP[Math.max(0, Math.min(5, Math.floor(((v - a) / (b - a || 1)) * 6)))];
async function paint(i: Item) {
  if (!map) return;
  i.group.clearLayers();
  if (i.shown) i.group.addTo(map); else { i.group.remove(); return; }
  if (i.raster) { try { const o = await preview(i); if (o) o.addTo(i.group); } catch (e) { console.error(e); i.error = L('Image illisible avec cette projection.', 'Image not readable with this projection.'); } return; }
  const st = i.field ? indexStats(numbers(i.wgs, i.field)) : null, step = Math.max(1, Math.ceil(i.wgs.length / DRAWN));
  for (let k = 0; k < i.wgs.length; k += step) {
    const f = i.wgs[k], v = i.field ? f.p[i.field] : null, c = st ? (typeof v === 'number' ? shade(v, st.p10, st.p90) : '#9ca3af') : i.color;
    const tip = () => Object.entries(f.p).filter(([, x]) => x != null && x !== '').slice(0, 10).map(([a, b]) => `<b>${esc(a)}</b> ${esc(String(b).slice(0, 80))}`).join('<br>') || esc(i.name);
    const add = (x: Lf.Layer) => x.bindTooltip(tip).addTo(i.group);
    if (f.g.kind === 'point') for (const p of f.g.parts) add(Lf.circleMarker([p[1], p[0]], { radius: st ? 5 : 4, color: '#1f2937', weight: 0.6, fillColor: c, fillOpacity: 0.95 }));
    else if (f.g.kind === 'line') add(Lf.polyline(f.g.parts.map((l) => ll(l as LonLat[])), { color: c, weight: 3 }));
    else add(Lf.polygon(f.g.parts.map((p) => p.map((r) => ll(r as LonLat[]))), { color: st ? '#374151' : i.color, weight: st ? 1 : 2, fillColor: c, fillOpacity: st ? 0.8 : 0.2 }));
  }
  if (i === cur) $('f-legend').innerHTML = (st ? `<b class="mr-3">${esc(i.field)}</b>` + RAMP.map((c, k) => `<span class="inline-flex items-center gap-1.5 mr-4"><i class="inline-block w-4 h-3 rounded-sm border border-gray-300" style="background:${c}"></i>${k === 0 ? '≤ ' : k === 5 ? '≥ ' : ''}${num(st.p10 + ((st.p90 - st.p10) * (k === 0 ? 1 : k)) / 6)}</span>`).join('') : '') + (step > 1 ? `<p class="text-gray-600 mt-1">${L(`Affichage allégé : 1 objet sur ${step}. Les calculs portent sur tous.`, `Lighter display: 1 feature in ${step}. Calculations use all of them.`)}</p>` : '');
}
const corners = (r: Raster, crs: Crs): LonLat[] => { const p = projector(crs), w = r.width * r.px, h = r.height * r.py; return [0, 0.5, 1].flatMap((a) => [0, 0.5, 1].map((b) => p.to([r.x0 + a * w, r.y0 - b * h]))); };
const boundsOf = (i: Item): Lf.LatLngBounds | null => {
  if (i.error || !i.crs) return null;
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of i.raster ? corners(i.raster, i.crs) : i.wgs.flatMap((f) => vertices(f.g) as LonLat[])) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
  return Number.isFinite(a) && Math.abs(b) <= 90 && Math.abs(d) <= 90 ? Lf.latLngBounds([b, a], [d, c]) : null;
};
function fit(list: Item[]) { const b = list.map(boundsOf).filter((x): x is Lf.LatLngBounds => !!x); if (b.length && map) map.fitBounds(b.slice(1).reduce((s, x) => s.extend(x), Lf.latLngBounds(b[0].getSouthWest(), b[0].getNorthEast())), { maxZoom: 19, padding: [20, 20] }); }
/** Image redrawn pixel by pixel in the map's projection, so it lands exactly where it should. */
async function preview(i: Item): Promise<Lf.ImageOverlay | null> {
  const r = i.raster!, b = boundsOf(i); if (!b) return null;
  const w = await r.read([r.x0, r.y0 - r.height * r.py, r.x0 + r.width * r.px, r.y0], 700_000); if (!w) return null;
  const merc = (la: number) => Math.log(Math.tan(Math.PI / 4 + (la * Math.PI) / 360)), y1 = merc(b.getNorth()), y0 = merc(b.getSouth()), x0 = b.getWest(), x1 = b.getEast(), pr = projector(i.crs!);
  const W = 640, H = Math.max(1, Math.min(1600, Math.round((W * (y1 - y0)) / (((x1 - x0) * Math.PI) / 180)))), c = document.createElement('canvas'); c.width = W; c.height = H;
  const rgb = w.bands.length >= 3, st = rgb ? null : indexStats(Array.from(w.bands[0])), top = rgb ? Math.max(1, ...[0, 1, 2].map((k) => indexStats(Array.from(w.bands[k]))?.p90 ?? 0)) * 1.3 : 1, scale = rgb && top <= 255 && top > 1.3 ? 255 : top, g = c.getContext('2d')!, im = g.createImageData(W, H);
  const hex = RAMP.map((h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)));
  for (let y = 0; y < H; y++) {
    const lat = (Math.atan(Math.exp(y1 - ((y + 0.5) / H) * (y1 - y0))) * 360) / Math.PI - 90, N = 16, s = Array.from({ length: N + 1 }, (_, k) => pr.from([x0 + (k / N) * (x1 - x0), lat]));
    for (let x = 0; x < W; x++) {
      const t = ((x + 0.5) / W) * N, k = Math.min(N - 1, Math.floor(t)), q = t - k, u = Math.floor((s[k][0] + (s[k + 1][0] - s[k][0]) * q - w.x0) / w.px), v = Math.floor((w.y0 - s[k][1] - (s[k + 1][1] - s[k][1]) * q) / w.py);
      if (u < 0 || v < 0 || u >= w.w || v >= w.h) continue;
      const at = v * w.w + u, o = (y * W + x) * 4; if (!Number.isFinite(w.bands[0][at])) continue;
      const col = rgb ? [0, 1, 2].map((n) => (255 * w.bands[n][at]) / scale) : hex[Math.max(0, Math.min(5, Math.floor(((w.bands[0][at] - st!.p10) / (st!.p90 - st!.p10 || 1)) * 6)))];
      im.data[o] = col[0]; im.data[o + 1] = col[1]; im.data[o + 2] = col[2]; im.data[o + 3] = 235;
    }
  }
  g.putImageData(im, 0, 0);
  return Lf.imageOverlay(c.toDataURL('image/png'), b);
}

// ── Layer list and details ────────────────────────────────────────────────
const what = (i: Item) => i.raster ? `${i.raster.format} · ${i.raster.width} × ${i.raster.height} · ${i.raster.bands} ${L('bande(s)', 'band(s)')}` : `${i.layer!.format} · ${i.layer!.features.length} ${{ point: L('points', 'points'), line: L('lignes', 'lines'), polygon: L('polygones', 'polygons') }[i.layer!.kind]}`;
function layers() {
  $('f-layers').innerHTML = items.map((i) => `<div class="flex items-center gap-2 rounded-lg px-2 py-1.5 ${i === cur ? 'bg-[#194642]/10' : ''}"><input type="checkbox" data-show="${i.n}" ${i.shown ? 'checked' : ''} aria-label="${esc(L('Afficher', 'Show'))} ${esc(i.name)}"/><i class="fas ${i.raster ? 'fa-image' : { point: 'fa-circle', line: 'fa-minus', polygon: 'fa-draw-polygon' }[i.layer!.kind]}" style="color:${i.color}"></i><button type="button" data-pick="${i.n}" class="text-left min-w-0 flex-1"><span class="block text-sm font-medium break-words">${esc(i.name)}</span><span class="block text-xs text-gray-600">${esc(what(i))}</span></button>${i.guessed || i.error ? `<i class="fas fa-triangle-exclamation text-amber-600" title="${esc(L('Projection à vérifier', 'Projection to check'))}"></i>` : ''}</div>`).join('');
}
$('f-layers').addEventListener('click', (e) => { const n = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]')?.dataset.pick; if (n) { choose(items[Number(n)]); fit([items[Number(n)]]); } });
$('f-layers').addEventListener('change', (e) => { const i = items[Number((e.target as HTMLInputElement).dataset.show)]; i.shown = (e.target as HTMLInputElement).checked; void paint(i); });

const LIST = [4326, 32628, 32629, 32630, 32631, 32632, 32733, 32734, 32735, 32736, 2043, 2041, 2042, 2040, ...Array.from({ length: 10 }, (_, k) => 2046 + k), 25829, 25830, 25831, 2154, 3857, 2136, 25000, 26331];
function choose(i: Item) {
  const was = cur; cur = i; layers(); $('f-legend').innerHTML = ''; result?.clearLayers();
  if (was !== i) void paint(i);
  const l = i.layer, nf = l ? numericFields(l) : [], codes = i.crs?.epsg && !LIST.includes(i.crs.epsg) ? [i.crs.epsg, ...LIST] : LIST;
  const tot = l && l.kind !== 'point' && i.wgs.length ? totalsBy(i.wgs, null)[0] : null;
  $('f-detail').innerHTML = `<h2 class="card-title break-words">${esc(i.name)}</h2><p class="text-sm text-gray-700">${esc(what(i))}${tot?.length ? ` · ${fmt(tot.length, 1)} m` : ''}${tot?.area ? ` · ${fmt(tot.area / 10_000, 3)} ha` : ''}</p>
    <div class="space-y-2 mt-3">${[...(l?.notes ?? i.raster!.notes), ...(i.crs?.note ? [i.crs.note] : [])].map((n) => note(say(n))).join('')}${i.error ? note(i.error) : ''}${i.guessed ? `<div class="text-sm rounded-lg p-3 bg-amber-50 text-amber-900"><p>${L(`Le fichier n’indique pas sa projection. Proposition : ${esc(i.crs!.name)}. Regardez sur la carte si la couche est au bon endroit, sinon choisissez une autre projection.`, `The file does not state its projection. Suggestion: ${esc(i.crs!.name)}. Check on the map that the layer is in the right place, or choose another projection.`)}</p><button class="btn mt-2" id="c-ok">${L('La position est correcte', 'The position is correct')}</button></div>` : ''}</div>
    <div class="mt-4">${sel('c-crs', L('Projection', 'Projection'), (i.crs && !i.crs.epsg ? `<option value="own" selected>${esc(i.crs.name)}</option>` : '') + codes.map((c) => `<option value="${c}" ${c === i.crs?.epsg ? 'selected' : ''}>${esc(crsFromEpsg(c)!.name)}</option>`).join('') + `<option value="other">${L('Autre code EPSG…', 'Other EPSG code…')}</option>`)}</div>
    ${nf.length ? `<div class="mt-4">${sel('c-field', L('Colorer selon', 'Colour by'), options(nf.map((f): Opt => [f, f]), i.field, L('Couleur unique', 'Single colour')))}</div>` : ''}
    ${l?.fields.length ? `<details class="mt-4 text-sm"><summary class="cursor-pointer font-medium text-[#194642]">${L('Table attributaire', 'Attribute table')} (${l.features.length})</summary><div class="mt-2">${table(l.fields.slice(0, 30), l.features.slice(0, 100).map((f) => l.fields.slice(0, 30).map((k) => esc(typeof f.p[k] === 'number' ? fmt(f.p[k], 6) : String(f.p[k] ?? '').slice(0, 120)))))}${l.features.length > 100 ? `<p class="text-xs text-gray-600 mt-1">${L('100 premières lignes. Tout est dans l’export Excel.', 'First 100 rows. Everything is in the Excel export.')}</p>` : ''}</div></details>` : ''}`;
  document.getElementById('c-ok')?.addEventListener('click', () => { i.guessed = false; choose(i); });
  $('c-crs').addEventListener('change', async () => {
    const v = val('c-crs'); let next = v === 'own' ? i.crs : crsFromEpsg(Number(v));
    if (v === 'other') { const t = prompt(L('Code EPSG (exemple : 32630) ou texte du fichier .prj', 'EPSG code (example: 32630) or the text of the .prj file')); next = t ? crsFromText(t) : null; if (t && !next) toast(L('Projection inconnue de la plateforme. Réexportez la couche en WGS 84 (EPSG:4326) depuis QGIS.', 'Projection unknown to the platform. Export the layer again in WGS 84 (EPSG:4326) from QGIS.'), false); }
    if (next) { i.crs = next; i.guessed = false; await place(i); fit([i]); }
    choose(i);
  });
  document.getElementById('c-field')?.addEventListener('change', () => { i.field = val('c-field'); $('f-legend').innerHTML = ''; void paint(i); });
  actions();
}

// ── Actions ───────────────────────────────────────────────────────────────
type Act = 'plots' | 'stats' | 'map' | 'records' | 'design' | 'export';
let act: Act = 'stats';
const ACTS: Record<Act, { fr: string; en: string; icon: string; on: (i: Item) => boolean; edit?: boolean; run: (i: Item, el: HTMLElement) => void }> = {
  plots: { fr: 'Créer des parcelles', en: 'Create plots', icon: 'fa-draw-polygon', on: (i) => i.layer?.kind === 'polygon', edit: true, run: plotsAction },
  stats: { fr: 'Statistiques par parcelle', en: 'Statistics per plot', icon: 'fa-table', on: () => true, run: statsAction },
  map: { fr: 'Carte et zones', en: 'Map and zones', icon: 'fa-layer-group', on: (i) => !!i.raster || (i.layer!.kind !== 'line' && numericFields(i.layer!).length > 0), run: mapAction },
  records: { fr: 'Créer des relevés', en: 'Create records', icon: 'fa-clipboard-list', on: (i) => !!i.layer, edit: true, run: recordsAction },
  design: { fr: 'Métré et plan d’irrigation', en: 'Quantities and irrigation plan', icon: 'fa-compass-drafting', on: (i) => !!i.layer, run: designAction },
  export: { fr: 'Convertir et exporter', en: 'Convert and export', icon: 'fa-file-export', on: (i) => !!i.layer, run: exportAction },
};
function actions() {
  const i = cur!, can = (Object.keys(ACTS) as Act[]).filter((a) => ACTS[a].on(i) && (!ACTS[a].edit || app.canEdit));
  if (!can.includes(act)) act = can[0];
  $('f-action').innerHTML = `<div class="flex flex-wrap gap-2 mb-5" role="tablist">${can.map((a) => `<button role="tab" class="tab border border-gray-200" aria-selected="${a === act}" data-act="${a}"><i class="fas ${ACTS[a].icon} mr-1.5"></i>${esc(pick(ACTS[a]))}</button>`).join('')}</div><div id="a-body"></div>`;
  const el = $('a-body');
  if (i.error) el.innerHTML = note(i.error);
  else if (i.guessed) el.innerHTML = note(L('Confirmez d’abord la position de la couche (panneau de droite) : les calculs en dépendent.', 'First confirm the position of the layer (right panel): the calculations depend on it.'));
  else ACTS[act].run(i, el);
}
$('f-action').addEventListener('click', (e) => { const a = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act as Act | undefined; if (a) { act = a; result?.clearLayers(); actions(); } });
const noPlots = `<p class="text-sm text-gray-700">${L('Aucune parcelle de la plateforme n’a de contour. Créez-les depuis une couche de polygones ou dessinez-les sur la carte.', 'No plot on the platform has an outline. Create them from a polygon layer or draw them on the map.')}</p>`;
const guess = (fields: string[], re: RegExp) => fields.find((f) => re.test(f)) ?? '';
const NAME = /^(nom|name|libelle|label|parcelle|plot|bloc|block|designation|id_?parc)/i, CODE = /^(code|ref|id|num|matricule)/i;

function plotsAction(i: Item, el: HTMLElement) {
  if (!app.projects.length) { el.innerHTML = `<a class="btn" href="/agronomy/projects/">${L('Créez d’abord un projet', 'First create a project')}</a>`; return; }
  const l = i.layer!, f = l.fields.map((x): Opt => [x, x]);
  el.innerHTML = `<div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">${sel('p-proj', L('Projet', 'Project'), options(app.projects.map((p): Opt => [p.id, p.name]), app.projects[0].id))}${sel('p-name', L('Nom', 'Name'), options(f, guess(l.fields, NAME), L('Automatique', 'Automatic')))}${sel('p-code', 'Code', options(f, guess(l.fields, CODE), L('Automatique', 'Automatic')))}${sel('p-sys', L('Système', 'System'), options(entries(SYSTEMS), 'open_field'))}</div><div id="p-list"></div>`;
  interface Row { name: string; code: string; ring: LonLat[]; area: number; old?: Plot; notes: string[]; bad: string; on: boolean }
  let rows: Row[] = [];
  const build = () => {
    const used = new Map(app.plots.map((p) => [p.code.toUpperCase(), p])), taken = new Set<string>(), parts = i.wgs.flatMap((x) => (x.g.kind === 'polygon' ? x.g.parts.map((p, n, a) => ({ p: p as LonLat[][], props: x.p, n: a.length > 1 ? n + 1 : 0 })) : []));
    rows = parts.map(({ p, props, n }, k): Row => {
      const raw = String((val('p-name') && props[val('p-name')]) ?? '').trim(), name = (raw || `${L('Parcelle', 'Plot')} ${k + 1}`).slice(0, 110) + (n ? ` (${n})` : ''), given = String((val('p-code') && props[val('p-code')]) ?? '').trim();
      let code = (given || name).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || `P-${k + 1}`; if (given && n) code += `-${n}`;
      // Only a code written in the file can point to an existing plot; an automatic one never overwrites.
      const old = given ? used.get(code.toUpperCase()) : undefined; let c = code, s = 2; while (taken.has(c.toUpperCase()) || (!old && used.has(c.toUpperCase()))) c = `${code.slice(0, 20)}-${s++}`; taken.add(c.toUpperCase());
      const { ring, tolerance } = plotRing(p[0]), area = p.reduce((a, r, m) => a + (m ? -1 : 1) * polygonArea(r), 0), notes: string[] = [];
      if (old && c === code) notes.push(L(`Met à jour « ${old.name} »`, `Updates "${old.name}"`));
      if (p.length > 1) notes.push(L(`${p.length - 1} vide(s) intérieur(s) déduit(s) de la surface`, `${p.length - 1} inner gap(s) deducted from the area`));
      // Same place and same size as a plot already on the platform: probably the same file opened twice.
      const twin = old && c === code ? undefined : mapped().find((q) => { const m = centre(q.boundary!), d = centre(ring), w = polygonArea(q.boundary!); return Math.hypot((m[0] - d[0]) * 111_320 * Math.cos((d[1] * Math.PI) / 180), (m[1] - d[1]) * 110_574) < Math.sqrt(w) * 0.05 && Math.abs(w / polygonArea(ring) - 1) < 0.05; });
      if (twin) notes.push(L(`Existe déjà : « ${twin.name} » (non cochée)`, `Already exists: "${twin.name}" (not ticked)`));
      if (tolerance) notes.push(L(`Contour simplifié à ${fmt(tolerance, 2)} m près`, `Outline simplified to ${fmt(tolerance, 2)} m`));
      const bad = area < 0.5 ? L('Surface nulle', 'No area') : area > 1e9 ? L('Surface trop grande', 'Area too large') : selfIntersects(ring) ? L('Le contour se croise : corrigez-le dans QGIS (Réparer les géométries)', 'The outline crosses itself: fix it in QGIS (Fix geometries)') : '';
      return { name, code: c, ring, area, old: c === code ? old : undefined, notes, bad, on: !bad && !twin };
    });
    const few = rows.slice(0, 300);
    $('p-list').innerHTML = `${rows.length > 300 ? note(L('Plus de 300 polygones : seuls les 300 premiers sont proposés. Filtrez la couche dans QGIS.', 'More than 300 polygons: only the first 300 are offered. Filter the layer in QGIS.')) : ''}${table(['', L('Nom', 'Name'), 'Code', L('Surface (m²)', 'Area (m²)'), L('Remarque', 'Note')], few.map((r, k) => [`<input type="checkbox" data-row="${k}" ${r.on ? 'checked' : ''} ${r.bad ? 'disabled' : ''} aria-label="${esc(r.name)}"/>`, esc(r.name), `<span class="font-mono text-xs">${esc(r.code)}</span>`, fmt(r.area, 1), r.bad ? `<span class="text-red-700">${esc(r.bad)}</span>` : esc(r.notes.join(' · '))]))}<button id="p-go" class="btn mt-4"><i class="fas fa-check"></i>${L('Enregistrer les parcelles cochées', 'Save the ticked plots')}</button>`;
    rows = few;
    $('p-go').addEventListener('click', (e) => void busy(e.currentTarget as HTMLButtonElement, async () => {
      const go = rows.filter((r) => r.on && !r.bad); if (!go.length) throw new Error(L('Cochez au moins une parcelle.', 'Tick at least one plot.'));
      const upd = go.filter((r) => r.old).length; if (upd && !confirm(L(`${upd} parcelle(s) existante(s) recevront le nouveau contour et la nouvelle surface. Continuer ?`, `${upd} existing plot(s) will get the new outline and area. Continue?`))) return;
      let ok = 0; const errors: string[] = [];
      for (const r of go) {
        const c = centre(r.ring), shape = { boundary: r.ring, lon: c[0], lat: c[1], area_m2: Math.round(r.area * 10) / 10 };
        try { const { row } = r.old ? await api<{ row: Plot }>('plots', { method: 'PUT', body: { id: r.old.id, ...shape } }) : await api<{ row: Plot }>('plots', { method: 'POST', body: { project_id: val('p-proj'), code: r.code, name: r.name, system: val('p-sys'), soil: null, irrigation: null, notes: null, ...shape } }); if (r.old) Object.assign(r.old, row); else app.plots.push(row); ok++; } catch (x) { errors.push(`${r.name} : ${(x as Error).message}`); if (x instanceof TypeError) break; }
      }
      $('p-list').innerHTML = note(`${ok} ${L('parcelle(s) enregistrée(s)', 'plot(s) saved')}`, false) + errors.map((x) => `<div class="mt-2">${note(x)}</div>`).join('') + `<a class="btn-2 mt-3" href="/agronomy/projects/">${L('Voir les parcelles', 'See the plots')}</a>`;
    }));
  };
  $('p-list').addEventListener('change', (e) => { const k = (e.target as HTMLElement).dataset.row; if (k) rows[Number(k)].on = (e.target as HTMLInputElement).checked; });
  for (const id of ['p-name', 'p-code']) $(id).addEventListener('change', build);
  build();
}

// Choice of a raster band or index.
const bandForm = (r: Raster) => {
  const b = (id: string, label: string, n: number) => sel(id, label, r.bandNames.map((x, k) => `<option value="${k}" ${k === Math.min(n, r.bands - 1) ? 'selected' : ''}>${k + 1}${x !== String(k + 1) ? ` · ${esc(x)}` : ''}</option>`).join(''));
  return `${sel('r-kind', L('Valeur', 'Value'), options([['band', L('Une bande', 'One band')], ...(r.bands > 1 ? [['nd', L('Indice normalisé (NDVI, NDRE, NDWI, NDMI)', 'Normalised index (NDVI, NDRE, NDWI, NDMI)')] as Opt] : []), ...(r.bands > 2 ? [['vari', L('VARI (photo couleur)', 'VARI (colour photo)')] as Opt] : [])], 'band'))}<div id="r-bands" class="contents"></div>`.concat(`<template id="r-t-band">${b('r-a', L('Bande', 'Band'), 0)}</template><template id="r-t-nd">${b('r-a', L('Proche infrarouge (PIR)', 'Near infrared (NIR)'), 3)}${b('r-b', L('Rouge, red-edge ou SWIR', 'Red, red edge or SWIR'), 0)}</template><template id="r-t-vari">${b('r-a', L('Rouge', 'Red'), 0)}${b('r-b', L('Vert', 'Green'), 1)}${b('r-c', L('Bleu', 'Blue'), 2)}</template>`);
};
const bandReady = () => { const show = () => { $('r-bands').innerHTML = $(`r-t-${val('r-kind')}`).innerHTML; }; show(); $('r-kind').addEventListener('change', show); };
const formula = (): Formula => { const k = val('r-kind'), n = (id: string) => Number(val(id)); if (k === 'nd' && n('r-a') === n('r-b')) throw new Error(L('Choisissez deux bandes différentes.', 'Choose two different bands.')); return k === 'nd' ? { kind: 'nd', a: n('r-a'), b: n('r-b') } : k === 'vari' ? { kind: 'vari', r: n('r-a'), g: n('r-b'), b: n('r-c') } : { kind: 'band', a: n('r-a') }; };
const overlaps = (i: Item) => { const b = boundsOf(i); return mapped().filter((p) => b?.intersects(Lf.latLngBounds(ll(p.boundary!)))); };

function statsAction(i: Item, el: HTMLElement) {
  const plots = overlaps(i);
  if (i.layer && !plots.length) { // still useful: statistics of the whole layer
    const nf = numericFields(i.layer);
    el.innerHTML = (mapped().length ? `<p class="text-sm text-gray-700 mb-3">${L('Aucune parcelle de la plateforme dans cette zone. Statistiques de toute la couche :', 'No platform plot in this area. Statistics of the whole layer:')}</p>` : noPlots + '<div class="h-3"></div>') + (nf.length ? table([L('Champ', 'Field'), 'n', L('Moyenne', 'Mean'), L('Médiane', 'Median'), 'Min', 'Max', 'CV (%)'], nf.map((k) => { const s = indexStats(numbers(i.layer!.features, k))!; return [esc(k), String(s.n), num(s.mean), num(s.median), num(s.min), num(s.max), s.cv == null ? '–' : fmt(s.cv, 1)]; }), 1) : `<p class="text-sm text-gray-700">${L('Cette couche n’a pas de champ numérique.', 'This layer has no numeric field.')}</p>`);
    return;
  }
  if (!plots.length) { el.innerHTML = mapped().length ? `<p class="text-sm text-gray-700">${L('Aucune parcelle de la plateforme sous cette image.', 'No platform plot under this image.')}</p>` : noPlots; return; }
  if (i.raster) {
    el.innerHTML = `<div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4 items-end">${bandForm(i.raster)}<button id="s-go" class="btn"><i class="fas fa-calculator"></i>${L('Calculer', 'Calculate')}</button></div><div id="s-out"></div>`; bandReady();
    $('s-go').addEventListener('click', (e) => void busy(e.currentTarget as HTMLButtonElement, async () => {
      const f = formula(), rows: Cell[][] = []; let part = false;
      for (const p of plots) { const s = await rasterInPlot(i.raster!, f, p.boundary!); if (!s) continue; part ||= !s.full; rows.push([p.name, s.pixels, s.stats.mean, s.stats.sd, s.stats.min, s.stats.p10, s.stats.median, s.stats.p90, s.stats.max, s.stats.cv, s.coverage]); }
      show($('s-out'), i.name, [L('Parcelle', 'Plot'), 'Pixels', L('Moyenne', 'Mean'), L('Écart-type', 'SD'), 'Min', 'P10', L('Médiane', 'Median'), 'P90', 'Max', 'CV (%)', L('Couverture (%)', 'Coverage (%)')], rows, part ? L('Image très détaillée : calcul sur un échantillon régulier d’au plus 4 millions de pixels par parcelle.', 'Very detailed image: calculated on a regular sample of at most 4 million pixels per plot.') : '');
    }));
    return;
  }
  const l = i.layer!, nf = numericFields(l), poly = l.kind === 'polygon', all = plots.map((p) => ({ p, s: summarise(i.wgs, p.boundary!, nf) })).filter((x) => x.s.n);
  if (!all.length) { el.innerHTML = `<p class="text-sm text-gray-700">${L('Aucun objet de la couche dans vos parcelles.', 'No feature of the layer falls in your plots.')}</p>`; return; }
  const rows: Cell[][] = all.flatMap(({ p, s }): Cell[][] => nf.length ? nf.filter((k) => s.values[k]).map((k): Cell[] => { const v = s.values[k]; return [p.name, k, s.n, v.mean, poly ? null : v.sum, v.sd, v.min, v.median, v.max, v.cv, s.coverage]; }) : [[p.name, '', s.n]]);
  show(el, i.name, [L('Parcelle', 'Plot'), L('Champ', 'Field'), L('Objets', 'Features'), L('Moyenne', 'Mean'), L('Somme', 'Sum'), L('Écart-type', 'SD'), 'Min', L('Médiane', 'Median'), 'Max', 'CV (%)', L('Couverture (%)', 'Coverage (%)')], rows, poly ? L('Polygones : moyennes pondérées par la surface réellement située dans la parcelle.', 'Polygons: means weighted by the area actually inside the plot.') : L('Points : objets situés dans le contour. Lignes : comptées dans la parcelle de leur milieu.', 'Points: features inside the outline. Lines: counted in the plot that holds their middle.'));
}
function show(el: HTMLElement, name: string, head: string[], rows: Cell[][], foot: string) {
  if (!rows.length) { el.innerHTML = `<p class="text-sm text-gray-700">${L('Aucune valeur dans vos parcelles.', 'No value inside your plots.')}</p>`; return; }
  el.innerHTML = `${table(head, rows.map((r) => r.map((c, k) => (typeof c === 'number' ? (head[k] === 'Pixels' || Number.isInteger(c) ? fmt(c, 0) : num(c)) : esc(c ?? '')))), 2)}${foot ? `<p class="text-xs text-gray-600 mt-2">${esc(foot)}</p>` : ''}<button class="btn-2 mt-3" data-x><i class="fas fa-file-excel"></i>Excel</button>`;
  el.querySelector('[data-x]')!.addEventListener('click', () => download(`stats-${name}.xlsx`, writeXLSX([{ name: L('Statistiques', 'Statistics'), rows: [head, ...rows] }]) as BlobPart, XLSX_MIME));
}

function mapAction(i: Item, el: HTMLElement) {
  const plots = overlaps(i), nf = i.layer ? numericFields(i.layer) : [];
  if (!plots.length) { el.innerHTML = mapped().length ? `<p class="text-sm text-gray-700">${L('Aucune parcelle de la plateforme dans cette zone.', 'No platform plot in this area.')}</p>` : noPlots; return; }
  el.innerHTML = `<p class="text-sm text-gray-700 mb-3">${i.raster ? L('Moyenne des pixels par maille dans la parcelle.', 'Mean of the pixels per cell in the plot.') : i.layer!.kind === 'point' ? L('Interpolation entre les points (inverse de la distance, 12 voisins).', 'Interpolation between points (inverse distance, 12 neighbours).') : L('Valeur du polygone sous chaque maille.', 'Value of the polygon under each cell.')} ${L('La carte enregistrée s’ouvre ensuite dans Carte et satellite : zones, doses et export de préconisation.', 'The saved map then opens in Map and satellite: zones, rates and prescription export.')}</p>
    <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4 items-end">${sel('g-plot', L('Parcelle', 'Plot'), options(plots.map((p): Opt => [p.id, p.name]), plots[0].id))}${i.raster ? bandForm(i.raster) : sel('g-field', L('Champ', 'Field'), options(nf.map((f): Opt => [f, f]), i.field || nf.find((f) => /rend|yield|ndvi|rdt|^ec|^ph/i.test(f)) || nf[0]))}<button id="g-go" class="btn"><i class="fas fa-eye"></i>${L('Calculer la carte', 'Calculate the map')}</button></div><div id="g-out"></div>`;
  if (i.raster) bandReady();
  $('g-go').addEventListener('click', (e) => void busy(e.currentTarget as HTMLButtonElement, async () => {
    const p = app.plot(val('g-plot'))!; let g: Grid | null = null, cover = 0; const info: string[] = []; let warn = '', label = val('g-field');
    result!.clearLayers(); $('g-out').innerHTML = '';
    if (i.raster) {
      const f = formula(), s = await rasterInPlot(i.raster, f, p.boundary!); if (s) { g = s.grid; cover = s.coverage; info.push(`${fmt(s.pixels, 0)} pixels ${L('de', 'of')} ${num(s.step)} m`, `${L('moyenne', 'mean')} ${num(s.stats.mean)}`); }
      label = f.kind === 'nd' ? 'NDVI' : f.kind === 'vari' ? 'VARI' : i.name;
    } else if (i.layer!.kind === 'point') {
      const m = interpolate(i.wgs, label, p.boundary!); if (!m) throw new Error(L('Il faut au moins 3 points avec cette valeur dans la parcelle.', 'At least 3 points with this value are needed in the plot.'));
      g = m.grid; info.push(`${m.n} points`, `${L('vide au-delà de', 'blank beyond')} ${fmt(m.limit, 0)} m ${L('d’un point', 'from a point')}`, m.rmse == null ? '' : `${L('erreur type d’estimation', 'typical estimation error')} ± ${num(m.rmse)} (${L('écart-type des points', 'SD of the points')} ${num(m.sd)})`);
      if (m.rmse != null && m.sd > 0 && m.rmse > 0.9 * m.sd) warn = L('Les valeurs varient presque autant entre points voisins que dans toute la parcelle : ne modulez pas une dose sur cette seule carte.', 'Values vary almost as much between neighbouring points as across the whole plot: do not vary a rate on this map alone.');
    } else g = gridPolygons(i.wgs, label, p.boundary!);
    const st = g && indexStats(g.values);
    if (!g || !st) throw new Error(L('Aucune valeur dans cette parcelle.', 'No value in this plot.'));
    const inside = polygonArea(p.boundary!) / (g.pixel * g.pixel); if (!i.raster) cover = Math.min(100, (100 * st.n) / inside);
    if (cover < 60 && !warn) warn = L('Les données ne couvrent qu’une partie de la parcelle : le reste est laissé vide, sans valeur inventée.', 'The data covers only part of the plot: the rest is left blank, no value is made up.');
    g.values.forEach((v, k) => { if (v != null) Lf.polygon(ll(cellRing(g!, k)), { stroke: false, fillColor: shade(v, st.p10, st.p90), fillOpacity: 0.85 }).bindTooltip(num(v)).addTo(result!); });
    Lf.polygon(ll(p.boundary!), { color: '#fff', weight: 3, fill: false, interactive: false }).addTo(result!); map!.fitBounds(Lf.latLngBounds(ll(p.boundary!)), { padding: [20, 20], maxZoom: 19 });
    info.push(`${L('maille', 'cell')} ${fmt(g.pixel, 2)} m`, `min ${num(st.min)} · max ${num(st.max)}`, `${L('couverture', 'coverage')} ${fmt(cover, 0)} %`);
    $('g-out').innerHTML = `<p class="text-sm mb-3">${info.filter(Boolean).map(esc).join(' · ')}</p>${warn ? note(warn) : ''}${app.canEdit ? `<div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3 items-end">${inp('g-label', L('Nom de la carte', 'Map name'), label.slice(0, 80))}${inp('g-unit', L('Unité', 'Unit'))}${inp('g-date', L('Date de la mesure', 'Measurement date'), today(), `type="date" max="${today()}"`)}<button id="g-save" class="btn"><i class="fas fa-check"></i>${L('Enregistrer la carte', 'Save the map')}</button></div>` : ''}`;
    document.getElementById('g-save')?.addEventListener('click', (x) => void busy(x.currentTarget as HTMLButtonElement, async () => {
      if (!val('g-label') || !val('g-date')) throw new Error(L('Donnez un nom et une date.', 'Give a name and a date.'));
      const { id } = await api<{ id: string }>('layers', { method: 'POST', body: { plot_id: p.id, label: val('g-label'), unit: val('g-unit'), acquired_on: val('g-date'), coverage: Math.min(100, cover), grid: g } });
      $('g-out').innerHTML = note(L('Carte enregistrée.', 'Map saved.'), false) + `<a class="btn mt-3" href="/agronomy/map/?plot=${p.id}&scene=${id}">${L('Faire les zones et les doses', 'Make zones and rates')}</a>`;
    }));
  }));
}

const SUMS = new Set(['harvest_kg', 'marketable_kg', 'fruits', 'volume_m3', 'quantity_kg', 'area_m2']);
function recordsAction(i: Item, el: HTMLElement) {
  const l = i.layer!, plots = overlaps(i);
  if (!plots.length) { el.innerHTML = mapped().length ? `<p class="text-sm text-gray-700">${L('Aucune parcelle de la plateforme dans cette zone.', 'No platform plot in this area.')}</p>` : noPlots; return; }
  const dates = l.fields.filter((f) => /date|time|jour|day/i.test(f));
  el.innerHTML = `<div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">${sel('q-type', L('Type de relevé', 'Record type'), options(FORMS.map((f): Opt => [f.type, pick(f)]), 'growth'))}${sel('q-mode', L('Un relevé par', 'One record per'), options([['plot', L('parcelle (valeurs regroupées)', 'plot (values grouped)')], ['feature', L('objet de la couche', 'feature of the layer')]], 'plot'))}${sel('q-date', 'Date', options(dates.map((f): Opt => [f, f]), '', L('Date fixe', 'Fixed date')))}${inp('q-day', L('Date fixe', 'Fixed date'), today(), `type="date" max="${today()}"`)}</div><div id="q-map" class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4"></div><button id="q-go" class="btn mt-4"><i class="fas fa-list-check"></i>${L('Contrôler les relevés', 'Check the records')}</button><div id="q-out" class="mt-4"></div>`;
  const fields = () => {
    const f = formByType(val('q-type'))!, auto = mapColumns(l.fields, f).fields, per = val('q-mode') === 'plot', src = per ? numericFields(l) : l.fields;
    $('q-map').innerHTML = f.fields.filter((x) => !per || x.type === 'number' || x.type === 'int').map((x) => { const a = auto[x.key] !== undefined ? l.fields[auto[x.key]] : ''; return `<div><label class="label" for="q-f-${x.key}">${esc(pick(x))}${x.unit ? ` (${esc(x.unit)})` : ''}${x.required ? ' *' : ''}</label><div class="flex gap-2"><select id="q-f-${x.key}" data-key="${x.key}" class="input">${options(src.map((s): Opt => [s, s]), a, '–')}</select>${per ? `<select class="input !w-28 shrink-0" data-agg="${x.key}" aria-label="${esc(L('Regroupement', 'Grouping'))}">${options([['mean', L('moyenne', 'mean')], ...(l.kind === 'polygon' ? [] : [['sum', L('somme', 'sum')] as Opt]), ['min', 'min'], ['max', 'max']], l.kind !== 'polygon' && SUMS.has(x.key) ? 'sum' : 'mean')}</select>` : ''}</div></div>`; }).join('');
    $('q-out').innerHTML = '';
  };
  for (const id of ['q-type', 'q-mode']) $(id).addEventListener('change', fields);
  fields();
  $('q-go').addEventListener('click', (e) => void busy(e.currentTarget as HTMLButtonElement, async () => {
    const pairs = [...$('q-map').querySelectorAll<HTMLSelectElement>('[data-key]')].filter((s) => s.value).map((s) => [s.dataset.key!, s.value] as const), per = val('q-mode') === 'plot', df = val('q-date'), day = val('q-day');
    if (!pairs.length) throw new Error(L('Reliez au moins un champ du fichier à une mesure.', 'Link at least one field of the file to a measurement.'));
    if (!df && !day) throw new Error(L('Indiquez la date.', 'Enter the date.'));
    const text = (v: unknown) => (typeof v === 'number' ? String(Number(v.toPrecision(10))) : String(v ?? '')), sheet: string[][] = [['Date', 'Parcelle', 'id', ...pairs.map((p) => p[0])]]; let outside = 0;
    if (per) {
      const key = (f: Feature) => (df ? String(f.p[df] ?? '').slice(0, 10) : day), agg = Object.fromEntries([...$('q-map').querySelectorAll<HTMLSelectElement>('[data-agg]')].map((s) => [s.dataset.agg!, s.value]));
      for (const d of new Set(i.wgs.map(key))) { const some = df ? i.wgs.filter((f) => key(f) === d) : i.wgs; for (const p of plots) { const s = summarise(some, p.boundary!, pairs.map((x) => x[1])); if (!s.n) continue; const v = pairs.map(([k, f]) => text(s.values[f]?.[(agg[k] ?? 'mean') as 'mean'])); sheet.push([d, p.code, await rowId([l.name, p.id, d, val('q-type'), v]), ...v]); } }
    } else for (const f of i.wgs) { const p = plotAt(anchor(f.g), plots); if (!p) { outside++; continue; } const v = pairs.map(([, k]) => text(f.p[k])), d = df ? String(f.p[df] ?? '') : day; sheet.push([d, p.code, await rowId([anchor(f.g), d, val('q-type'), v]), ...v]); }
    if (sheet.length < 2) throw new Error(L('Aucun objet de la couche dans vos parcelles.', 'No feature of the layer falls in your plots.'));
    const box = $('q-out'); box.innerHTML = (outside ? note(L(`${outside} objet(s) hors de vos parcelles, laissé(s) de côté.`, `${outside} feature(s) outside your plots, left out.`)) : '') + '<div class="mt-3"></div>';
    await previewSheet(app, sheet, { el: box.lastElementChild as HTMLElement, type: val('q-type') });
  }));
}

const GUESS: [RegExp, string][] = [[/main|princip|primaire|adduct|refoul|pipe|conduite|tuyau/i, 'main'], [/pump|pomp/i, 'pump'], [/valve|vanne/i, 'valve'], [/filt/i, 'filter'], [/fert|inject/i, 'fertigation'], [/tank|reserv|réserv|bassin|citerne|chateau/i, 'tank'], [/well|forage|puits|source|water|eau/i, 'water'], [/green|serre/i, 'greenhouse'], [/build|bati|bâti|maison|magasin/i, 'building'], [/sens|capteur|meteo|météo|sond/i, 'sensor']];
function designAction(i: Item, el: HTMLElement) {
  const l = i.layer!, by = guess(l.fields, /^(layer|calque|type|categorie|category|block|diam)/i);
  el.innerHTML = `<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-4">${sel('d-by', L('Regrouper selon', 'Group by'), options(l.fields.map((f): Opt => [f, f]), by, L('Toute la couche', 'Whole layer')))}</div><div id="d-out"></div>`;
  const draw = () => {
    const by = val('d-by') || null, tot = totalsBy(i.wgs, by), few = tot.slice(0, 200), objs = Object.entries(OBJECTS).filter(([, o]) => o.kind === l.kind), targets = app.plots.filter((p) => p.boundary);
    $('d-out').innerHTML = `${table([by ?? L('Couche', 'Layer'), L('Objets', 'Features'), ...(l.kind === 'line' ? [L('Longueur (m)', 'Length (m)')] : l.kind === 'polygon' ? [L('Surface (m²)', 'Area (m²)')] : []), ...(app.canEdit ? [L('Reprendre comme', 'Use as')] : [])], few.map((t, k) => [esc(by ? t.value : i.name), String(t.n), ...(l.kind === 'line' ? [fmt(t.length, 2)] : l.kind === 'polygon' ? [fmt(t.area, 1)] : []), ...(app.canEdit ? [`<select class="input !w-auto" data-obj="${k}" aria-label="${esc(t.value)}">${options(objs.map(([o, d]): Opt => [o, pick(d)]), objs.some(([o]) => o === GUESS.find(([re]) => re.test(t.value))?.[1]) ? GUESS.find(([re]) => re.test(t.value))![1] : '', L('Ne pas reprendre', 'Do not use'))}</select>`] : [])]))}
      ${l.kind === 'line' ? `<p class="text-xs text-gray-600 mt-1">${L('Longueurs réelles au sol. Un plan dessiné en UTM peut afficher quelques dixièmes de pour cent d’écart.', 'True ground lengths. A plan drawn in UTM may show a difference of a few tenths of a percent.')}</p>` : ''}${tot.length > 200 ? `<p class="text-xs text-gray-600 mt-1">${L('200 premiers groupes.', 'First 200 groups.')}</p>` : ''}<button id="d-x" class="btn-2 mt-3"><i class="fas fa-file-excel"></i>${L('Métré Excel', 'Excel quantities')}</button>
      ${app.canEdit && targets.length ? `<div class="grid sm:grid-cols-3 gap-3 mt-5 items-end">${sel('d-plot', L('Parcelle du plan', 'Plot of the plan'), options(targets.map((p): Opt => [p.id, p.name]), (overlaps(i)[0] ?? targets[0]).id))}${inp('d-name', L('Nom de l’étude', 'Design name'), i.name.slice(0, 100))}<button id="d-go" class="btn"><i class="fas fa-compass-drafting"></i>${L('Créer l’étude', 'Create the design')}</button></div>` : ''}`;
    $('d-x').addEventListener('click', () => download(`metre-${i.name}.xlsx`, writeXLSX([{ name: L('Métré', 'Quantities'), rows: [[by ?? L('Couche', 'Layer'), L('Objets', 'Features'), L('Longueur (m)', 'Length (m)'), L('Surface (m²)', 'Area (m²)')], ...tot.map((t): Cell[] => [by ? t.value : i.name, t.n, Math.round(t.length * 100) / 100, Math.round(t.area * 10) / 10])] }]) as BlobPart, XLSX_MIME));
    document.getElementById('d-go')?.addEventListener('click', (e) => void busy(e.currentTarget as HTMLButtonElement, async () => {
      const use = new Map([...$('d-out').querySelectorAll<HTMLSelectElement>('[data-obj]')].filter((s) => s.value).map((s) => [few[Number(s.dataset.obj)].value, s.value]));
      if (!use.size) throw new Error(L('Indiquez au moins un groupe à reprendre.', 'Choose at least one group to use.'));
      const shapes: Shape[] = [], n: Record<string, number> = {};
      for (const f of i.wgs) { const k = use.get(by ? String(f.p[by] ?? '–') : ''); if (!k) continue; for (const c of f.g.kind === 'point' ? f.g.parts.map((p) => [p]) : f.g.kind === 'line' ? f.g.parts : f.g.parts.map((p) => p[0])) { n[k] = (n[k] ?? 0) + 1; shapes.push({ layer: k, name: `${pick(OBJECTS[k])} ${n[k]}`, kind: l.kind, coords: c as LonLat[] }); } }
      if (shapes.length > 500) throw new Error(L(`${shapes.length} objets : une étude en accepte 500. Gardez les conduites principales et les équipements.`, `${shapes.length} objects: a design holds 500. Keep the main pipes and the equipment.`));
      if (shapes.some((s) => s.coords.length > 2000)) throw new Error(L('Une ligne a plus de 2 000 sommets : simplifiez-la dans QGIS.', 'A line has more than 2,000 vertices: simplify it in QGIS.'));
      const p = app.plot(val('d-plot'))!; if (!val('d-name')) throw new Error(L('Donnez un nom à l’étude.', 'Give the design a name.'));
      await api('designs', { method: 'POST', body: { project_id: p.project_id, plot_id: p.id, name: val('d-name'), inputs: {}, shapes } });
      $('d-out').innerHTML = note(L(`Étude créée avec ${shapes.length} objet(s).`, `Design created with ${shapes.length} object(s).`), false) + `<a class="btn mt-3" href="/agronomy/design/?plot=${p.id}">${L('Ouvrir la conception', 'Open the design')}</a>`;
    }));
  };
  $('d-by').addEventListener('change', draw); draw();
}

function exportAction(i: Item, el: HTMLElement) {
  el.innerHTML = `<p class="text-sm text-gray-700 mb-3">${L('La couche est convertie en WGS 84 (DXF : UTM, en mètres).', 'The layer is converted to WGS 84 (DXF: UTM, in metres).')}</p><div class="flex flex-wrap gap-2">${[['geojson', 'GeoJSON (QGIS)'], ['kml', 'KML (Google Earth)'], ['dxf', 'DXF (IRRICAD, AutoCAD)'], ['xlsx', 'Excel'], ['csv', 'CSV']].map(([k, t]) => `<button class="btn-2" data-ex="${k}">${t}</button>`).join('')}</div>`;
  el.onclick = (e) => {
    const k = (e.target as HTMLElement).dataset.ex, l = i.layer!; if (!k) return;
    const nm = guess(l.fields, NAME);
    // KML keeps the gaps of a polygon inside it; a DXF has no such notion, so they become outlines of their own.
    const shapes = (gaps = false): Shape[] => i.wgs.flatMap((f, n) => { const b = { layer: String(f.p.layer ?? i.name), name: String((nm && f.p[nm]) || n + 1), kind: l.kind }; return f.g.kind === 'point' ? f.g.parts.map((p): Shape => ({ ...b, coords: [p as LonLat] })) : f.g.kind === 'line' ? f.g.parts.map((c): Shape => ({ ...b, coords: c as LonLat[] })) : gaps ? f.g.parts.map((p): Shape => ({ ...b, coords: p[0] as LonLat[], holes: p.slice(1) as LonLat[][] })) : f.g.parts.flat().map((c): Shape => ({ ...b, coords: c as LonLat[] })); });
    const rows = (): Cell[][] => [['lon', 'lat', ...(l.kind === 'line' ? [L('longueur_m', 'length_m')] : l.kind === 'polygon' ? ['area_m2'] : []), ...l.fields], ...i.wgs.map((f): Cell[] => { const a = anchor(f.g), m = l.kind === 'line' ? lengthOf(f.g) : areaOf(f.g); return [Number(a[0].toFixed(8)), Number(a[1].toFixed(8)), ...(l.kind === 'point' ? [] : [Math.round((m ?? 0) * 100) / 100]), ...l.fields.map((x) => { const v = f.p[x]; return typeof v === 'boolean' ? String(v) : v; })]; })];
    if (k === 'geojson') download(`${i.name}.geojson`, JSON.stringify(layerGeoJSON(i.wgs)), 'application/geo+json');
    if (k === 'kml') download(`${i.name}.kml`, toKML(i.name, shapes(true)), 'application/vnd.google-earth.kml+xml');
    if (k === 'dxf') download(`${i.name}.dxf`, toDXF(shapes()), 'application/dxf');
    if (k === 'xlsx') download(`${i.name}.xlsx`, writeXLSX([{ name: i.name, rows: rows() }]) as BlobPart, XLSX_MIME);
    if (k === 'csv') download(`${i.name}.csv`, toCSV(rows()), 'text/csv');
  };
}

// ── Saved files ───────────────────────────────────────────────────────────
const BUCKET = 'agronomy-files', MAX = 50 * 1048576;
function showSaved() {
  $('f-saved').innerHTML = saved.length ? `<ul class="divide-y divide-gray-100 max-h-72 overflow-y-auto">${saved.map((f) => `<li class="py-2 flex items-start gap-2 text-sm"><div class="min-w-0 flex-1"><p class="font-medium break-words">${esc(f.name)}</p><p class="text-xs text-gray-600">${esc(app.project(f.project_id)?.name ?? '')} · ${size(f.size_bytes)} · ${fmtDate(f.created_at)}</p></div><button class="icon-btn" data-open="${f.id}" title="${L('Ouvrir', 'Open')}" aria-label="${L('Ouvrir', 'Open')} ${esc(f.name)}"><i class="fas fa-folder-open"></i></button>${app.canEdit ? `<button class="icon-btn" data-del="${f.id}" aria-label="${L('Supprimer', 'Delete')} ${esc(f.name)}"><i class="fas fa-trash"></i></button>` : ''}</li>`).join('')}</ul>` : `<p class="text-sm text-gray-600">${L('Aucun fichier conservé.', 'No saved file.')}</p>`;
}
$('f-saved').addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button'), f = saved.find((x) => x.id === (b?.dataset.open ?? b?.dataset.del)); if (!b || !f) return;
  if (b.dataset.del) { if (await confirmDelete(L(`définitivement « ${f.name} »`, `"${f.name}" for good`), 'files', f.id)) { saved = saved.filter((x) => x !== f); showSaved(); } return; }
  await busy(b, async () => { const { url } = await api<{ url: string }>(`files?id=${f.id}`), r = await fetch(url); if (!r.ok) throw new Error(L('Fichier indisponible. Réessayez.', 'File not available. Try again.')); await open([{ name: f.name, blob: await r.blob() }]); });
});
if (app.canEdit && document.getElementById('f-project')) {
  $('f-project').innerHTML = options(app.projects.map((p): Opt => [p.id, p.name]), app.projects[0]?.id, app.projects.length ? undefined : L('Créez d’abord un projet', 'First create a project'));
  $('f-keep').addEventListener('click', (e) => void busy(e.currentTarget as HTMLButtonElement, async () => {
    if (!val('f-project')) throw new Error(L('Créez d’abord un projet.', 'First create a project.'));
    const one = sources.length === 1, total = sources.reduce((s, f) => s + f.blob.size, 0), tooBig = L('Plus de 50 Mo : l’analyse reste possible, mais le fichier ne peut pas être conservé ici.', 'Over 50 MB: analysis still works, but the file cannot be kept here.');
    if (total > MAX) throw new Error(tooBig);
    const blob = one ? sources[0].blob : new Blob([zip(await Promise.all(sources.map(async (f): Promise<[string, Uint8Array]> => [f.name, new Uint8Array(await f.blob.arrayBuffer())]))) as BlobPart]), name = one ? sources[0].name : `${sources.find((f) => /\.(qgz|qgs|shp|dxf|gpkg)$/i.test(f.name))?.name.replace(/\.[^.]+$/, '') ?? 'fichiers'}.zip`;
    if (blob.size > MAX) throw new Error(tooBig);
    const { id, path, token } = await api<{ id: string; path: string; token: string }>('files', { method: 'POST', body: { project_id: val('f-project'), name: name.slice(-200), size_bytes: blob.size, summary: items.map((i) => i.name).join(', ').slice(0, 400) } });
    try {
      const { error } = await supabase.storage.from(BUCKET).uploadToSignedUrl(path, token, blob); if (error) throw error;
      const { row } = await api<{ row: Saved }>('files', { method: 'PUT', body: { id } }); saved = [row, ...saved];
    } catch (x) { await api('files', { method: 'DELETE', body: { id } }).catch(() => {}); throw x; }
    showSaved(); toast(L('Fichier conservé', 'File saved'));
  }));
}
const fromInput = (f: FileList | null | undefined) => void open([...(f ?? [])].map((x) => ({ name: x.name, blob: x })));
$('f-input').addEventListener('change', () => { fromInput($<HTMLInputElement>('f-input').files); $<HTMLInputElement>('f-input').value = ''; });
for (const t of ['dragover', 'dragleave', 'drop'] as const) $('f-drop').addEventListener(t, (e) => { e.preventDefault(); $('f-drop').classList.toggle('!border-[#194642]', t === 'dragover'); if (t === 'drop') fromInput(e.dataTransfer?.files); });
showSaved();
list<Saved>('files').then((r) => { saved = r; showSaved(); }).catch(fail);
