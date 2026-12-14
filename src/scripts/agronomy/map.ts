import { $, L, lang, api, busy, confirmDelete, download, esc, fail, fmt, fmtDate, list, numVal, pick, plotOptions, start, SYSTEMS, toast, today, val, type Plot } from './core';
import { lineChart } from './charts';
import { createMap, draw, Lf, ll, position } from './geomap';
import { cropById } from '../../lib/agronomy/crops';
import { cellRing, INDEX_KEYS, INDICES, prescription, type Grid, type IndexKey } from '../../lib/agronomy/indices';
import { balancedRates, meanGrid, zoning, type Zoning } from '../../lib/agronomy/vra';
import { qgisPack, rampOf, vraPack, ZONE_COLOURS, type Dataset, type SceneRow } from '../../lib/agronomy/exports';
import { RATE_UNITS } from '../../lib/agronomy/gis/write';
import { centre, lineLength, perimeter, polygonArea, selfIntersects, toGeoJSON, toKML, toUtm, type LonLat, type Shape } from '../../lib/agronomy/geo';
import { zip } from '../../lib/agronomy/sheets';

type Index = IndexKey | 'custom';
type Scene = SceneRow;
const app = await start();
const q = new URLSearchParams(location.search).get('plot');
let plot: Plot | undefined = app.plot(q) ?? app.plots.find((p) => p.boundary) ?? app.plots[0], scenes: Scene[] = [], scene: Scene | null = null, stopDraw: (() => void) | null = null;
$('m-plot').innerHTML = plotOptions(app, plot?.id, app.plots.length ? undefined : L('Aucune parcelle', 'No plot'));
const map = createMap('map', plot?.lon != null && plot.lat != null ? [plot.lon, plot.lat] : null);
const outlines = Lf.layerGroup().addTo(map), cells = Lf.layerGroup().addTo(map);

const drawOutlines = () => {
  outlines.clearLayers();
  for (const p of app.plots) if (p.boundary) Lf.polygon(ll(p.boundary), { color: p.id === plot?.id ? '#fff' : '#d1d5db', weight: p.id === plot?.id ? 3 : 1.5, fill: p.id !== plot?.id, fillOpacity: 0.1 }).bindTooltip(esc(p.name)).on('click', () => { if (!stopDraw && p.id !== plot?.id) { $<HTMLSelectElement>('m-plot').value = p.id; void select(p.id); } }).addTo(outlines);
};
const liveArea = (c: LonLat[]) => (c.length > 2 ? `${fmt(polygonArea(c), 0)} m² · ${fmt(polygonArea(c) / 10_000, 3)} ha` : '');

function info() {
  if (!plot) { $('m-info').innerHTML = `<a class="btn" href="/agronomy/projects/">${L('Créer une parcelle', 'Create a plot')}</a>`; return; }
  const c = app.cycle(plot.id), b = plot.boundary;
  $('m-info').innerHTML = `<p class="font-semibold">${esc(plot.name)} <span class="font-mono text-xs text-gray-600">${esc(plot.code)}</span></p><p class="text-gray-700">${esc(app.project(plot.project_id)?.name)} · ${esc(pick(SYSTEMS[plot.system]))}${c ? ` · ${esc(pick(cropById(c.crop)))}` : ''}</p>
    <dl class="grid grid-cols-2 gap-y-1 mt-3"><dt class="text-gray-600">${L('Surface enregistrée', 'Recorded area')}</dt><dd>${plot.area_m2 ? `${fmt(plot.area_m2, 0)} m²` : '–'}</dd>${b ? `<dt class="text-gray-600">${L('Surface du contour', 'Outline area')}</dt><dd>${fmt(polygonArea(b), 0)} m²</dd><dt class="text-gray-600">${L('Périmètre', 'Perimeter')}</dt><dd>${fmt(perimeter(b), 0)} m</dd><dt class="text-gray-600">UTM</dt><dd>${(() => { const u = toUtm(centre(b)); return `${u.zone}${u.north ? 'N' : 'S'} ${u.x.toFixed(0)} / ${u.y.toFixed(0)}`; })()}</dd>` : ''}</dl>
    ${b ? `<div class="flex flex-wrap gap-2 mt-3"><button class="btn-2" data-exp="kml">KML</button><button class="btn-2" data-exp="geojson">GeoJSON (QGIS)</button><a class="btn-2" href="/agronomy/design/?plot=${plot.id}">${L('Concevoir l’irrigation', 'Design irrigation')}</a></div>` : `<p class="mt-3 text-amber-800">${L('Contour non dessiné.', 'Outline not drawn yet.')}</p>`}`;
}
$('m-info').addEventListener('click', (e) => {
  const f = (e.target as HTMLElement).dataset.exp;
  if (!f || !plot?.boundary) return;
  const s: Shape[] = [{ layer: 'plot', name: plot.name, kind: 'polygon', coords: plot.boundary, props: { code: plot.code, area_m2: plot.area_m2 } }];
  if (f === 'kml') download(`${plot.code}.kml`, toKML(plot.name, s), 'application/vnd.google-earth.kml+xml'); else download(`${plot.code}.geojson`, JSON.stringify(toGeoJSON(s)), 'application/geo+json');
});

// ── Satellite ─────────────────────────────────────────────────────────────
const shade = (ramp: string[], v: number, a: number, b: number) => ramp[Math.max(0, Math.min(ramp.length - 1, Math.floor(((v - a) / (b - a || 1)) * ramp.length)))];
const sw = (c: string, t: string) => `<span class="inline-flex items-center gap-1.5 mr-4"><i class="inline-block w-4 h-3 rounded-sm border border-gray-300" style="background:${c}"></i>${t}</span>`;
let zoned: Zoning | null = null, zoneGrid: Grid | null = null, zoneView = false;
// An imported map (yield, soil, drone image…) has a single layer instead of the three Sentinel indices.
const index = (): Index => (scene?.stats.custom ? 'custom' : (val('s-index') as Index));
const title = () => (scene?.stats.custom ? scene.stats.custom.label + (scene.stats.custom.unit ? ` (${scene.stats.custom.unit})` : '') : index().toUpperCase());
const gridOf = (s: Scene | null, k: Index): Grid | null => (s?.grid?.[k] ? { ...s.grid, values: s.grid[k]! } : null);
const grid = () => gridOf(scene, index());
function paint() {
  cells.clearLayers(); $('m-legend').innerHTML = '';
  const g = grid(), st = scene?.stats[index()];
  if (!g || !st) return;
  const ramp = rampOf(index()), colours = zoned ? ZONE_COLOURS[zoned.counts.length] : [];
  if (zoneView && zoned && zoneGrid) {
    const z = zoned, zg = zoneGrid;
    z.zones.forEach((k, i) => { if (k != null) Lf.polygon(ll(cellRing(zg, i)), { stroke: false, fillColor: colours[k], fillOpacity: 0.85 }).bindTooltip(`Zone ${k + 1}${zg.values[i] != null ? ` · ${fmt(zg.values[i], 3)}` : ''}`).addTo(cells); });
    $('m-legend').innerHTML = colours.map((c, i) => sw(c, `Zone ${i + 1}${i === 0 ? L(' (valeurs faibles)', ' (low values)') : i === colours.length - 1 ? L(' (valeurs fortes)', ' (high values)') : ''}`)).join('');
    return;
  }
  const a = st.min, b = st.max;
  g.values.forEach((v, i) => { if (v != null) Lf.polygon(ll(cellRing(g, i)), { stroke: false, fillColor: shade(ramp, v, a, b), fillOpacity: 0.8 }).bindTooltip(`${esc(title())} ${fmt(v, 3)}`).addTo(cells); });
  $('m-legend').innerHTML = `<b class="mr-3">${esc(title())}</b>` + ramp.map((c, i) => sw(c, `${fmt(a + ((b - a) * i) / ramp.length, 2)} – ${fmt(a + ((b - a) * (i + 1)) / ramp.length, 2)}`)).join('');
}
function stats() {
  const st = scene?.stats[index()], g = grid();
  $('s-stats').innerHTML = !scene ? `<p class="text-gray-600">${L('Aucune image calculée pour cette parcelle.', 'No image calculated for this plot.')}</p>` : !st ? `<p>${L('Indice indisponible sur cette image.', 'Index not available for this image.')}</p>`
    : `<dl class="grid grid-cols-2 gap-y-1"><dt class="text-gray-600">${L('Moyenne', 'Mean')}</dt><dd class="font-semibold">${fmt(st.mean, 3)}</dd><dt class="text-gray-600">${L('Médiane', 'Median')}</dt><dd>${fmt(st.median, 3)}</dd><dt class="text-gray-600">P10 – P90</dt><dd>${fmt(st.p10, 3)} – ${fmt(st.p90, 3)}</dd><dt class="text-gray-600">${L('Hétérogénéité (CV)', 'Variability (CV)')}</dt><dd>${st.cv == null ? '–' : `${fmt(st.cv, 1)} %`}</dd><dt class="text-gray-600">${scene.stats.custom ? L('Couverture', 'Coverage') : L('Pixels clairs', 'Clear pixels')}</dt><dd>${fmt(scene.clear_pct, 0)} %</dd></dl>${scene.stats.custom ? '' : `<p class="text-xs text-gray-600 mt-3"><b>${index().toUpperCase()}</b> = ${INDICES[index() as IndexKey].bands}. ${INDICES[index() as IndexKey][lang]}.</p>`}<button class="btn-2 mt-3" data-tif><i class="fas fa-download"></i>GeoTIFF (QGIS)</button> ${scene.stats.custom && app.canEdit ? `<button class="btn-2 mt-3" data-del-layer><i class="fas fa-trash"></i>${L('Retirer cette carte', 'Remove this map')}</button>` : ''}`;
  $('s-index').parentElement!.classList.toggle('hidden', !!scene?.stats.custom);
  zoned = null; zoneGrid = null; zoneView = false;
  $('rx').classList.toggle('hidden', !g);
  if (g) zonePanel(); else $('rx-body').innerHTML = '';
}
// ── Zoning and variable-rate application ──────────────────────────────────
function zonePanel() {
  const s0 = scene!, several = !s0.stats.custom && scenes.filter((s) => s.stats[index()]).length > 1;
  const opt = (v: string, t: string, on = false) => `<option value="${v}" ${on ? 'selected' : ''}>${t}</option>`, field = (id: string, label: string, body: string) => `<div><label class="label" for="${id}">${label}</label>${body}</div>`;
  $('rx-body').innerHTML = `<div class="grid grid-cols-2 gap-3">
      ${field('z-src', L('Source', 'Source'), `<select id="z-src" class="input">${opt('one', L('Image affichée', 'Displayed image'), true)}${several ? opt('all', L('Moyenne de toutes les dates', 'Mean of all dates')) : ''}</select>`)}
      ${field('z-k', L('Nombre de zones', 'Number of zones'), `<select id="z-k" class="input">${[2, 3, 4, 5].map((k) => opt(String(k), String(k), k === 3)).join('')}</select>`)}
      ${field('z-m', L('Méthode', 'Method'), `<select id="z-m" class="input">${opt('kmeans', L('K-means (seuils naturels)', 'K-means (natural limits)'), true)}${opt('quantile', L('Surfaces égales', 'Equal areas'))}</select>`)}
      ${field('z-min', L('Zone minimale (ha)', 'Smallest patch (ha)'), `<input id="z-min" class="input" inputmode="decimal" value="${String(defaultPatch()).replace('.', L(',', '.'))}"/>`)}</div>
    <label class="inline-flex items-center gap-2 text-sm my-3"><input id="rx-view" type="checkbox"/> ${L('Afficher les zones sur la carte', 'Show zones on the map')}</label>
    <div id="z-out" class="text-sm overflow-x-auto"></div>
    <div id="rx-form" class="mt-5 border-t pt-4"><h3 class="font-semibold mb-2">${L('Modulation des doses (VRA)', 'Variable-rate application (VRA)')}</h3>
      <div class="grid grid-cols-2 gap-3">${field('rx-name', L('Intrant', 'Input'), '<input id="rx-name" class="input" value="N"/>')}${field('rx-unit', L('Unité', 'Unit'), `<select id="rx-unit" class="input">${Object.keys(RATE_UNITS).map((u) => opt(u, u === 'plants/ha' ? L('plants/ha', 'plants/ha') : u)).join('')}</select>`)}
        ${field('rx-mean', L('Dose moyenne', 'Mean rate'), '<input id="rx-mean" class="input" inputmode="decimal"/>')}${field('rx-var', L('Variation (± %)', 'Variation (± %)'), '<input id="rx-var" class="input" inputmode="decimal" value="20"/>')}</div>
      <div class="mt-3">${field('rx-more', L('Dose plus forte sur', 'Higher rate on'), `<select id="rx-more" class="input">${opt('low', L('les zones faibles (corriger un manque)', 'low zones (correct a shortage)'))}${opt('high', L('les zones fortes (suivre le potentiel)', 'high zones (follow the potential)'))}</select>`)}</div>
      <button class="btn-2 mt-3" id="rx-fill"><i class="fas fa-calculator"></i>${L('Proposer les doses', 'Suggest rates')}</button>
      <div id="rx-rates" class="grid grid-cols-3 gap-3 mt-3"></div><div id="rx-out" class="text-sm mt-4 overflow-x-auto"></div>
      <p class="text-xs text-gray-600 mt-3">${L('Vérifiez la cause des écarts sur place avant de moduler : un indice faible peut venir d’un manque d’eau, d’une maladie ou du sol.', 'Check the cause of differences on site before varying a rate: a low index can come from lack of water, disease or soil.')}</p>
      <button class="btn mt-3 w-full" id="rx-zip"><i class="fas fa-download"></i>${L('Télécharger la carte (Shapefile, ISOXML, QGIS)', 'Download the map (Shapefile, ISOXML, QGIS)')}</button></div>`;
  const rates = () => (zoned ? zoned.counts.map((_, i) => numVal(`rx-${i}`)) : []);
  const out = (): number[] | null => {
    const r = rates(), z = zoned, g = zoneGrid;
    if (!z || !g || !r.length || r.some((x) => x == null || x < 0)) { $('rx-out').innerHTML = `<p class="text-gray-600">${L('Entrez une dose par zone, ou une dose moyenne puis « Proposer les doses ».', 'Enter one rate per zone, or a mean rate then "Suggest rates".')}</p>`; return null; }
    const p = prescription(z.counts, g.pixel, r as number[]), u = RATE_UNITS[val('rx-unit')].total;
    $('rx-out').innerHTML = `<table class="tbl"><thead><tr><th>Zone</th><th class="num">ha</th><th class="num">${esc(val('rx-unit'))}</th><th class="num">Total (${esc(u)})</th></tr></thead><tbody>${p.zones.map((x) => `<tr><td>${x.zone + 1}</td><td class="num">${fmt(x.areaHa, 2)}</td><td class="num">${fmt(x.rate)}</td><td class="num">${fmt(x.quantity)}</td></tr>`).join('')}<tr class="font-semibold"><td>Total</td><td class="num">${fmt(p.areaHa, 2)}</td><td class="num">${fmt(p.areaHa ? p.total / p.areaHa : 0)}</td><td class="num">${fmt(p.total)}</td></tr></tbody></table>${plot?.area_m2 && Math.abs((p.areaHa * 10_000) / plot.area_m2 - 1) > 0.1 ? `<p class="text-amber-800 mt-2">${L('La surface des pixels diffère de plus de 10 % de la surface de la parcelle : ajustez la quantité à acheter.', 'The pixel area differs by more than 10% from the plot area: adjust the quantity to buy.')}</p>` : ''}`;
    return r as number[];
  };
  const build = async () => {
    let g = grid(), note = '';
    if (val('z-src') === 'all') {
      const k = index(), own = scenes.filter((s) => !s.stats.custom && s.stats[k]);
      for (const s of own) if (!s.grid) s.grid = (await api<{ rows: Scene[] }>(`satellite?id=${s.id}`)).rows[0]?.grid;
      if (scene !== s0 || index() !== k) return; // another image was chosen meanwhile
      const m = meanGrid(own.map((s) => gridOf(s, k)).filter((x): x is Grid => !!x));
      if (m) { g = m.grid; note = L(`${m.used} dates combinées. `, `${m.used} dates combined. `); }
    }
    const min = numVal('z-min');
    zoneGrid = g; zoned = g ? zoning(g, { k: Number(val('z-k')), method: val('z-m') as 'kmeans' | 'quantile', minHa: min != null && min >= 0 ? min : 0, boundary: plot?.boundary }) : null;
    const z = zoned;
    $('rx-form').classList.toggle('hidden', !z);
    $('z-out').innerHTML = !z || !g ? `<p class="text-gray-600">${L('Pas assez de pixels différents pour créer ces zones.', 'Not enough different pixels to create these zones.')}</p>`
      : `<table class="tbl"><thead><tr><th>Zone</th><th class="num">ha</th><th class="num">%</th><th class="num">${esc(title())}</th></tr></thead><tbody>${z.counts.map((n, i) => `<tr><td>${i + 1}</td><td class="num">${fmt((n * g!.pixel ** 2) / 10_000, 2)}</td><td class="num">${fmt((100 * n) / z.counts.reduce((a, b) => a + b, 0), 0)}</td><td class="num">${fmt(z.means[i], 3)}</td></tr>`).join('')}</tbody></table>
        <p class="text-xs text-gray-600 mt-2">${note}${L(`Les zones expliquent ${fmt(100 * z.r2, 0)} % des écarts de la parcelle.`, `The zones explain ${fmt(100 * z.r2, 0)}% of the plot’s variability.`)}${z.filled ? ' ' + L(`${z.filled} pixel(s) sans valeur ont pris la zone voisine.`, `${z.filled} pixel(s) without a value took the neighbouring zone.`) : ''}</p>`;
    const old = rates();
    $('rx-rates').innerHTML = z ? z.counts.map((_, i) => field(`rx-${i}`, `${L('Dose zone', 'Rate zone')} ${i + 1}`, `<input id="rx-${i}" class="input" inputmode="decimal"/>`)).join('') : '';
    if (z && old.length === z.counts.length) old.forEach((x, i) => { if (x != null) $<HTMLInputElement>(`rx-${i}`).value = String(x).replace('.', L(',', '.')); });
    out(); paint();
  };
  for (const id of ['z-src', 'z-k', 'z-m', 'z-min']) $(id).addEventListener('change', () => void build().catch(fail));
  $('rx-form').oninput = () => out();
  $('rx-view').addEventListener('change', (e) => { zoneView = (e.target as HTMLInputElement).checked; paint(); });
  $('rx-fill').addEventListener('click', () => {
    const m = numVal('rx-mean'), v = numVal('rx-var');
    if (m == null || m < 0 || v == null || v < 0 || v > 100) return toast(L('Entrez une dose moyenne et une variation de 0 à 100 %.', 'Enter a mean rate and a variation from 0 to 100%.'), false);
    const dec = val('rx-unit') === 'plants/ha' ? 0 : m < 10 ? 2 : 1;
    balancedRates(zoned!.counts, m, v, val('rx-more') as 'low' | 'high').forEach((x, i) => { $<HTMLInputElement>(`rx-${i}`).value = String(Number(x.toFixed(dec))).replace('.', L(',', '.')); });
    out();
  });
  $('rx-zip').addEventListener('click', () => {
    const r = out();
    if (!r) return toast(L('Entrez une dose par zone.', 'Enter one rate per zone.'), false);
    if (!val('rx-name')) return toast(L('Indiquez l’intrant.', 'Enter the input.'), false);
    const layer = (s0.stats.custom?.label ?? index().toUpperCase()) + (val('z-src') === 'all' ? L(' (moyenne des dates)', ' (mean of dates)') : ''), date = s0.acquired_at.slice(0, 10), p = plot!;
    try {
      const pack = vraPack({ task: { plot: { code: p.code, name: p.name, area_m2: p.area_m2, boundary: p.boundary! }, farm: app.project(p.project_id)?.client_name || app.project(p.project_id)?.name || 'Arbre Bio Africa', product: val('rx-name'), unit: val('rx-unit') }, grid: zoneGrid!, zoning: zoned!, rates: r, layer, date }, lang);
      download(`${p.code}-${date}-${val('rx-name')}-VRA.zip`, zip(pack) as BlobPart, 'application/zip');
    } catch (e) { fail(e instanceof Error && /ISOBUS/.test(e.message) ? new Error(L('Dose trop élevée pour un terminal ISOBUS : vérifiez l’unité.', 'Rate too high for an ISOBUS terminal: check the unit.')) : e); }
  });
  void build().catch(fail);
}
/** About four 10 m pixels on small plots, up to half a hectare on large ones. */
const defaultPatch = () => Math.min(0.5, Math.max(0.04, Math.round(((plot?.area_m2 ?? 0) / 10_000) * 2) / 100));
async function openScene(id: string) {
  const want = scenes.find((s) => s.id === id) ?? null;
  scene = want;
  if (want && !want.grid) { const full = (await api<{ rows: Scene[] }>(`satellite?id=${id}`)).rows[0]; if (full) want.grid = full.grid; }
  if (scene !== want) return; // another image was chosen meanwhile
  stats(); paint();
}
async function loadScenes() {
  const id = plot?.id;
  scenes = []; scene = null; cells.clearLayers();
  if (id) { const rows = await list<Scene>('satellite', { plot_id: id }); if (plot?.id !== id) return; scenes = rows; }
  $('s-scene').innerHTML = scenes.map((s) => `<option value="${s.id}">${fmtDate(s.acquired_at)} ${s.stats.custom ? `· ${esc(s.stats.custom.label)}` : `(${fmt(s.clear_pct, 0)} %)`}</option>`).join('');
  lineChart($('m-trend'), INDEX_KEYS.map((k) => ({ name: k.toUpperCase(), points: scenes.filter((s) => s.stats[k]).map((s) => [Date.parse(s.acquired_at), s.stats[k]!.mean] as [number, number]) })), { label: L('Indices moyens', 'Mean indices') });
  const want = new URLSearchParams(location.search).get('scene');
  await openScene(($<HTMLSelectElement>('s-scene').value = scenes.find((s) => s.id === want)?.id ?? scenes[0]?.id ?? ''));
}
async function select(id: string) {
  stopDraw?.(); stopDraw = null;
  plot = app.plot(id); drawOutlines(); info();
  if (plot?.boundary) map.fitBounds(Lf.latLngBounds(ll(plot.boundary)), { maxZoom: 19, padding: [30, 30] });
  await loadScenes().catch(fail);
}
$('m-plot').addEventListener('change', () => void select(val('m-plot')));
$('s-scene').addEventListener('change', () => void openScene(val('s-scene')).catch(fail));
$('s-stats').addEventListener('click', async (e) => { if (scene?.stats.custom && (e.target as HTMLElement).closest('[data-del-layer]') && (await confirmDelete(`« ${scene.stats.custom.label} »`, 'satellite', scene.id))) await loadScenes().catch(fail); });
$('s-stats').addEventListener('click', (e) => {
  if (!scene || !plot || !(e.target as HTMLElement).closest('[data-tif]')) return;
  const project = app.project(plot.project_id), d: Dataset = { projects: project ? [project] : [], plots: [plot], cycles: app.cycles, records: [], scenes: [scene], today: today() };
  download(`${plot.code}-${scene.acquired_at.slice(0, 10)}-QGIS.zip`, zip(qgisPack(d, lang)) as BlobPart, 'application/zip');
});
$('s-index').innerHTML = INDEX_KEYS.map((k) => `<option value="${k}">${k.toUpperCase()}</option>`).join('');
$('s-index').addEventListener('change', () => { stats(); paint(); });

if (app.canEdit) {
  $<HTMLInputElement>('s-from').value = today(-90); $<HTMLInputElement>('s-to').value = today();
  $('s-go').addEventListener('click', () => void busy($<HTMLButtonElement>('s-go'), async () => {
    if (!plot) return;
    const id = plot.id, skip: string[] = []; let added = 0, cloudy = 0, failed = 0;
    for (let i = 0; i < 20; i++) {
      $('s-status').textContent = L(`Lecture des images… ${added} ajoutée(s)`, `Reading images… ${added} added`);
      const r = await api<{ found: number; added: string[]; cloudy: string[]; failed: string[]; remaining: number }>('satellite-fetch', { method: 'POST', body: { plot_id: id, from: val('s-from'), to: val('s-to'), skip } });
      added += r.added.length; cloudy += r.cloudy.length; failed += r.failed.length; skip.push(...r.cloudy, ...r.failed);
      if (!r.remaining || !(r.added.length + r.cloudy.length + r.failed.length)) break;
    }
    $('s-status').textContent = `${added} ${L('image(s) ajoutée(s)', 'image(s) added')} · ${cloudy} ${L('trop nuageuse(s)', 'too cloudy')}${failed ? ` · ${failed} ${L('illisible(s), réessayez plus tard', 'unreadable, try again later')}` : ''}`;
    if (plot?.id === id) await loadScenes();
  }).catch(() => {}));
  $('m-draw').addEventListener('click', () => {
    if (!plot) return toast(L('Créez d’abord une parcelle dans « Projets et parcelles ».', 'First create a plot in "Projects and plots".'), false);
    stopDraw?.(); cells.clearLayers(); outlines.clearLayers();
    const target = plot;
    stopDraw = draw(map, $('m-bar'), 'polygon', {
      start: target.boundary ?? undefined, live: liveArea, cancel: () => { stopDraw = null; drawOutlines(); paint(); },
      done: async (ring) => {
        stopDraw = null;
        const area = polygonArea(ring), c = centre(ring);
        try {
          if (selfIntersects(ring)) throw new Error(L('Le contour se croise : rien n’a été enregistré.', 'The outline crosses itself: nothing was saved.'));
          const differs = target.area_m2 && Math.abs(target.area_m2 - area) / area > 0.02;
          const keep = differs && !confirm(L(`Surface dessinée : ${fmt(area, 0)} m². Surface enregistrée : ${fmt(target.area_m2, 0)} m².\nOK = utiliser la surface dessinée. Annuler = garder la surface enregistrée.`, `Drawn area: ${fmt(area, 0)} m². Recorded area: ${fmt(target.area_m2, 0)} m².\nOK = use the drawn area. Cancel = keep the recorded area.`));
          const { row } = await api<{ row: Plot }>('plots', { method: 'PUT', body: { id: target.id, boundary: ring, lon: c[0], lat: c[1], ...(keep ? {} : { area_m2: Math.round(area * 10) / 10 }) } });
          Object.assign(target, row); toast(L('Contour enregistré', 'Outline saved'));
          if (scenes.length) toast(L('Les images déjà calculées gardent l’ancien contour.', 'Images already calculated keep the old outline.'), false);
        } catch (e) { fail(e); }
        drawOutlines(); info(); paint();
      },
    });
  });
}
const measure = (kind: 'line' | 'polygon', live: (c: LonLat[]) => string) => { stopDraw?.(); stopDraw = draw(map, $('m-bar'), kind, { live, cancel: () => { stopDraw = null; }, done: (c) => { stopDraw = null; toast(live(c)); } }); };
$('m-dist').addEventListener('click', () => measure('line', (c) => (c.length > 1 ? `${fmt(lineLength(c), 1)} m` : '')));
$('m-area').addEventListener('click', () => measure('polygon', liveArea));
$('m-gps').addEventListener('click', () => void position().then(({ at, accuracy }) => { map.setView([at[1], at[0]], 18); Lf.circle([at[1], at[0]], { radius: accuracy, color: '#257de0', weight: 1 }).bindTooltip(`± ${fmt(accuracy, 0)} m`).addTo(map); }).catch(fail));
await select(plot?.id ?? '');
