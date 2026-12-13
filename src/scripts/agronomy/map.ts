import { $, L, api, busy, confirmDelete, download, esc, fail, fmt, fmtDate, list, numVal, pick, plotOptions, start, SYSTEMS, toast, today, val, type Plot } from './core';
import { lineChart } from './charts';
import { createMap, draw, Lf, ll, position } from './geomap';
import { cropById } from '../../lib/agronomy/crops';
import { cellRing, managementZones, prescription, type Grid, type IndexStats } from '../../lib/agronomy/indices';
import { centre, lineLength, perimeter, polygonArea, selfIntersects, toGeoJSON, toKML, toUtm, type LonLat, type Shape } from '../../lib/agronomy/geo';
import { toCSV } from '../../lib/agronomy/sheets';

type Index = 'ndvi' | 'ndre' | 'ndmi' | 'custom';
interface Scene { id: string; plot_id: string; acquired_at: string; clear_pct: number; stats: Record<'ndvi' | 'ndre' | 'ndmi', IndexStats | null> & { custom?: (IndexStats & { label: string; unit: string | null }) | null }; grid?: Omit<Grid, 'values'> & Record<Index, (number | null)[]> }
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
const RAMP = ['#f7fcf0', '#c9eac3', '#8fd19e', '#4eb36f', '#238b45', '#00441b'], ZONE3 = ['#d9f0d3', '#5aae61', '#00441b'];
const shade = (v: number, a: number, b: number) => RAMP[Math.max(0, Math.min(RAMP.length - 1, Math.floor(((v - a) / (b - a || 1)) * RAMP.length)))];
const sw = (c: string, t: string) => `<span class="inline-flex items-center gap-1.5 mr-4"><i class="inline-block w-4 h-3 rounded-sm border border-gray-300" style="background:${c}"></i>${t}</span>`;
let zoned: ReturnType<typeof managementZones> = null, zoneView = false;
// An imported map (yield, soil, drone image…) has a single layer instead of the three Sentinel indices.
const index = (): Index => (scene?.stats.custom ? 'custom' : (val('s-index') as Index));
const title = () => (scene?.stats.custom ? scene.stats.custom.label + (scene.stats.custom.unit ? ` (${scene.stats.custom.unit})` : '') : index().toUpperCase());
const grid = (): Grid | null => (scene?.grid?.[index()] ? { ...scene.grid, values: scene.grid[index()] } : null);
function paint() {
  cells.clearLayers(); $('m-legend').innerHTML = '';
  const g = grid(), st = scene?.stats[index()];
  if (!g || !st) return;
  const a = st.min, b = st.max;
  g.values.forEach((v, i) => {
    if (v == null) return;
    const z = zoned?.zones[i];
    Lf.polygon(ll(cellRing(g, i)), { stroke: false, fillColor: zoneView && z != null ? ZONE3[z] : shade(v, a, b), fillOpacity: 0.8 }).bindTooltip(`${esc(title())} ${fmt(v, 3)}${z != null ? ` · Zone ${z + 1}` : ''}`).addTo(cells);
  });
  $('m-legend').innerHTML = zoneView ? ZONE3.map((c, i) => sw(c, `Zone ${i + 1} ${[L('(faible)', '(weak)'), L('(moyenne)', '(medium)'), L('(forte)', '(strong)')][i]}`)).join('') : `<b class="mr-3">${esc(title())}</b>` + RAMP.map((c, i) => sw(c, `${fmt(a + ((b - a) * i) / RAMP.length, 2)} – ${fmt(a + ((b - a) * (i + 1)) / RAMP.length, 2)}`)).join('');
}
function stats() {
  const st = scene?.stats[index()], g = grid();
  $('s-stats').innerHTML = !scene ? `<p class="text-gray-600">${L('Aucune image calculée pour cette parcelle.', 'No image calculated for this plot.')}</p>` : !st ? `<p>${L('Indice indisponible sur cette image.', 'Index not available for this image.')}</p>`
    : `<dl class="grid grid-cols-2 gap-y-1"><dt class="text-gray-600">${L('Moyenne', 'Mean')}</dt><dd class="font-semibold">${fmt(st.mean, 3)}</dd><dt class="text-gray-600">${L('Médiane', 'Median')}</dt><dd>${fmt(st.median, 3)}</dd><dt class="text-gray-600">P10 – P90</dt><dd>${fmt(st.p10, 3)} – ${fmt(st.p90, 3)}</dd><dt class="text-gray-600">${L('Hétérogénéité (CV)', 'Variability (CV)')}</dt><dd>${st.cv == null ? '–' : `${fmt(st.cv, 1)} %`}</dd><dt class="text-gray-600">${scene.stats.custom ? L('Couverture', 'Coverage') : L('Pixels clairs', 'Clear pixels')}</dt><dd>${fmt(scene.clear_pct, 0)} %</dd></dl>${scene.stats.custom && app.canEdit ? `<button class="btn-2 mt-3" data-del-layer><i class="fas fa-trash"></i>${L('Retirer cette carte', 'Remove this map')}</button>` : ''}`;
  $('s-index').parentElement!.classList.toggle('hidden', !!scene?.stats.custom);
  zoned = g ? managementZones(g, 3) : null; zoneView = false;
  $('rx').classList.toggle('hidden', !zoned);
  if (!zoned || !g) return;
  $('rx-body').innerHTML = `<p class="text-sm text-gray-700 mb-3">${L('La parcelle est partagée en trois classes d’effectif égal selon l’indice affiché. Vérifiez la cause des écarts sur place avant de moduler une dose.', 'The plot is split into three equal-sized classes of the displayed index. Check the cause of differences on site before varying a rate.')}</p>
    <label class="inline-flex items-center gap-2 text-sm mb-3"><input id="rx-view" type="checkbox"/> ${L('Afficher les zones sur la carte', 'Show zones on the map')}</label>
    <div class="grid grid-cols-2 gap-3"><div><label class="label" for="rx-name">${L('Intrant', 'Input')}</label><input id="rx-name" class="input" value="N"/></div><div><label class="label" for="rx-unit">${L('Unité', 'Unit')}</label><select id="rx-unit" class="input"><option>kg/ha</option><option>L/ha</option><option>m³/ha</option></select></div></div>
    <div class="grid grid-cols-3 gap-3 mt-3">${[0, 1, 2].map((i) => `<div><label class="label" for="rx-${i}">${L('Dose zone', 'Rate zone')} ${i + 1}</label><input id="rx-${i}" class="input" inputmode="decimal"/></div>`).join('')}</div><div id="rx-out" class="text-sm mt-4"></div><div class="flex flex-wrap gap-2 mt-3"><button class="btn-2" id="rx-geo">GeoJSON (QGIS)</button><button class="btn-2" id="rx-csv">CSV</button></div>`;
  const rates = () => [0, 1, 2].map((i) => numVal(`rx-${i}`));
  const out = () => {
    const r = rates();
    if (r.some((x) => x == null || x < 0)) { $('rx-out').innerHTML = `<p class="text-gray-600">${L('Entrez une dose par zone.', 'Enter one rate per zone.')}</p>`; return null; }
    const p = prescription(zoned!.counts, g.pixel, r as number[]), u = val('rx-unit').split('/')[0];
    $('rx-out').innerHTML = `<table class="tbl"><thead><tr><th>Zone</th><th class="num">ha</th><th class="num">${esc(val('rx-unit'))}</th><th class="num">Total (${u})</th></tr></thead><tbody>${p.zones.map((z) => `<tr><td>${z.zone + 1}</td><td class="num">${fmt(z.areaHa, 2)}</td><td class="num">${fmt(z.rate)}</td><td class="num">${fmt(z.quantity)}</td></tr>`).join('')}<tr class="font-semibold"><td>Total</td><td class="num">${fmt(p.areaHa, 2)}</td><td></td><td class="num">${fmt(p.total)}</td></tr></tbody></table>${plot?.area_m2 && p.areaHa * 10_000 < plot.area_m2 * 0.9 ? `<p class="text-amber-800 mt-2">${L('Les pixels valides couvrent moins de 90 % de la parcelle : ajustez la quantité à la surface réelle.', 'Valid pixels cover less than 90% of the plot: adjust the quantity to the real area.')}</p>` : ''}`;
    return r as number[];
  };
  $('rx-body').oninput = () => out(); out();
  $('rx-view').addEventListener('change', (e) => { zoneView = (e.target as HTMLInputElement).checked; paint(); });
  const layer = scene!.stats.custom?.label ?? index(), name = `${plot!.code}-${scene!.acquired_at.slice(0, 10)}-${layer}`;
  const rows = (r: number[]) => g.values.flatMap((v, i) => (v == null ? [] : [{ ring: cellRing(g, i), v, z: zoned!.zones[i]!, rate: r[zoned!.zones[i]!] }]));
  $('rx-geo').addEventListener('click', () => { const r = out(); if (r) download(`${name}.geojson`, JSON.stringify(toGeoJSON(rows(r).map((x) => ({ layer: 'prescription', name: `Zone ${x.z + 1}`, kind: 'polygon', coords: x.ring, props: { zone: x.z + 1, [layer]: x.v, rate: x.rate, unit: val('rx-unit'), product: val('rx-name') } })))), 'application/geo+json'); else toast(L('Entrez une dose par zone.', 'Enter one rate per zone.'), false); });
  $('rx-csv').addEventListener('click', () => { const r = out(); if (r) download(`${name}.csv`, '﻿' + toCSV([['lon', 'lat', 'zone', layer, `${val('rx-name')} (${val('rx-unit')})`], ...rows(r).map((x) => { const c = centre(x.ring); return [c[0].toFixed(7), c[1].toFixed(7), x.z + 1, x.v, x.rate]; })]), 'text/csv'); else toast(L('Entrez une dose par zone.', 'Enter one rate per zone.'), false); });
}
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
  lineChart($('m-trend'), (['ndvi', 'ndre', 'ndmi'] as const).map((k) => ({ name: k.toUpperCase(), points: scenes.filter((s) => s.stats[k]).map((s) => [Date.parse(s.acquired_at), s.stats[k]!.mean] as [number, number]) })), { label: L('Indices moyens', 'Mean indices') });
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
