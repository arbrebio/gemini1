import { $, L, api, busy, confirmDelete, download, esc, fail, fmt, list, parseNumber, plotOptions, start, toast, val } from './core';
import { lineChart } from './charts';
import { createMap, draw, Lf, ll } from './geomap';
import { OBJECTS } from './objects';
import { layoutLaterals, lineLength, polygonArea, toDXF, toGeoJSON, toKML, toSurveyCSV, type LonLat, type Shape } from '../../lib/agronomy/geo';
import { designSystem } from '../../lib/agronomy/irrigation';
import { maxLateralLength, simulateLateral } from '../../lib/agronomy/hydraulics';
import { writeXLSX, XLSX_MIME } from '../../lib/agronomy/sheets';

interface Design { id: string; plot_id: string | null; project_id: string; name: string; inputs: Record<string, any>; shapes: Shape[] }
const app = await start();
type F = [key: string, fr: string, en: string, unit: string, value: number, min: number, max: number];
const GROUPS: [string, string, F[]][] = [
  ['Rampes et goutteurs', 'Laterals and emitters', [['lateralSpacing', 'Écartement des rampes', 'Lateral spacing', 'm', 1.2, 0.1, 50], ['emitterSpacing', 'Écartement des goutteurs', 'Emitter spacing', 'm', 0.3, 0.05, 30], ['emitterFlow', 'Débit du goutteur', 'Emitter flow', 'L/h', 1.6, 0.1, 5000], ['nominalHead', 'Pression nominale', 'Nominal pressure', 'm', 10, 1, 80], ['inletHead', 'Pression en tête de rampe', 'Lateral inlet pressure', 'm', 10, 1, 80], ['exponent', 'Exposant x (0 = autorégulant, 0,5 = turbulent)', 'Exponent x (0 = compensating, 0.5 = turbulent)', '', 0.5, 0, 1], ['insideMm', 'Diamètre intérieur de rampe', 'Lateral inside diameter', 'mm', 14.2, 4, 160], ['cvm', 'CV de fabrication', 'Manufacturing CV', '', 0.05, 0, 0.3]]],
  ['Implantation', 'Layout', [['bearing', 'Orientation des rangs (0 = nord)', 'Row direction (0 = north)', '°', 0, 0, 360], ['margin', 'Retrait en bordure', 'Edge margin', 'm', 1, 0, 100], ['slopePct', 'Pente (+ si la rampe monte)', 'Slope (+ if uphill)', '%', 0, -30, 30]]],
  ['Besoin et eau disponible', 'Demand and water supply', [['etcPeak', 'Besoin de pointe (ETc)', 'Peak demand (ETc)', 'mm/j', 5, 0.1, 20], ['efficiency', 'Efficience', 'Efficiency', '%', 90, 10, 100], ['leachPct', 'Fraction de lessivage', 'Leaching fraction', '%', 0, 0, 60], ['sourceFlow', 'Débit de la source', 'Source flow', 'm³/h', 20, 0.01, 10000], ['hoursPerDay', 'Heures d’arrosage par jour', 'Irrigation hours per day', 'h', 10, 0.5, 24]]],
  ['Pompage', 'Pumping', [['staticLift', 'Dénivelé total eau → parcelle', 'Total lift, water → plot', 'm', 10, -50, 500], ['otherLosses', 'Filtration, vannes, sous-conduites', 'Filter, valves, sub-mains', 'm', 8, 0, 100], ['mainLength', 'Longueur principale si non dessinée', 'Main length if not drawn', 'm', 100, 0, 50000], ['pumpEfficiency', 'Rendement de la pompe', 'Pump efficiency', '%', 60, 10, 95]]],
];
const FIELDS = GROUPS.flatMap((g) => g[2]);
$('g-form').innerHTML = GROUPS.map(([f, e, fs]) => `<fieldset><legend class="font-semibold text-sm mb-2">${L(f, e)}</legend><div class="grid grid-cols-2 gap-3">${fs.map((x) => `<div class="flex flex-col justify-end"><label class="label" for="i-${x[0]}">${L(x[1], x[2])}${x[3] ? ` (${x[3]})` : ''}</label><input id="i-${x[0]}" class="input" inputmode="decimal" value="${String(x[4]).replace('.', L(',', '.'))}"/></div>`).join('')}${f === 'Implantation' ? `<div><label class="label" for="i-feed">${L('Alimentation', 'Feed')}</label><select id="i-feed" class="input"><option value="start">${L('Un bout', 'One end')}</option><option value="end">${L('Autre bout', 'Other end')}</option><option value="middle">${L('Au milieu', 'Middle')}</option></select></div>` : ''}</div></fieldset>`).join('');
$('g-objects').innerHTML = app.canEdit ? Object.entries(OBJECTS).map(([k, o]) => `<button class="btn-2 !px-3" data-add="${k}"><i class="fas ${o.icon}" style="color:${o.color}"></i>${L(o.fr, o.en)}</button>`).join('') : '';

let shapes: Shape[] = [], designs: Design[] = [], current: Design | null = null, stopDraw: (() => void) | null = null;
const first = app.plot(new URLSearchParams(location.search).get('plot')) ?? app.plots.find((p) => p.boundary);
$('g-plot').innerHTML = plotOptions(app, first?.id, app.plots.length ? undefined : L('Aucune parcelle', 'No plot'));
const plot = () => app.plot(val('g-plot'));
const map = createMap('gmap', first?.lon != null && first.lat != null ? [first.lon, first.lat] : null), layer = Lf.layerGroup().addTo(map);

function inputs(): Record<string, number> | string {
  const out: Record<string, number> = {}, bad: string[] = [];
  for (const [k, f, e, , , min, max] of FIELDS) { const n = parseNumber(val(`i-${k}`)), ok = Number.isFinite(n) && n >= min && n <= max; $(`i-${k}`).style.borderColor = ok ? '' : '#b91c1c'; if (ok) out[k] = n; else bad.push(`${L(f, e)} (${fmt(min)} – ${fmt(max)})`); }
  return bad.length ? `${L('À corriger :', 'To correct:')} ${bad.join(' · ')}` : out;
}
interface Result { i: Record<string, number>; lay: ReturnType<typeof layoutLaterals>; sys: ReturnType<typeof designSystem>; lat: ReturnType<typeof simulateLateral>; run: number; max: number; main: number; warnings: string[] }
function calculate(): Result | string {
  const p = plot(), i = inputs();
  if (!p?.boundary) return L('Dessinez d’abord le contour de la parcelle sur la carte.', 'Draw the plot outline on the map first.');
  if (typeof i === 'string') return i;
  const feed = val('i-feed') as 'start' | 'end' | 'middle';
  if (polygonArea(p.boundary) / i.lateralSpacing / i.emitterSpacing > 3e6) return L('Plus de 3 millions de goutteurs : divisez la parcelle en blocs.', 'More than 3 million emitters: split the plot into blocks.');
  const lay = layoutLaterals(p.boundary, { spacing: i.lateralSpacing, bearing: i.bearing, margin: i.margin, emitterSpacing: i.emitterSpacing, feed });
  if (!lay.emitters) return L('Aucune rampe ne tient dans la parcelle avec ces réglages.', 'No lateral fits in the plot with these settings.');
  const run = feed === 'middle' ? lay.longest / 2 : lay.longest, slopePct = feed === 'middle' ? Math.abs(i.slopePct) : i.slopePct;
  const hyd = { emitterSpacing: i.emitterSpacing, emitterFlow: i.emitterFlow, nominalHead: i.nominalHead, exponent: i.exponent, insideMm: i.insideMm, inletHead: i.inletHead, slopePct, cvm: i.cvm };
  const lat = simulateLateral({ ...hyd, length: run }), max = maxLateralLength(hyd, 10);
  const main = shapes.filter((s) => s.layer === 'main').reduce((s, x) => s + lineLength(x.coords), 0) || i.mainLength;
  // Area served by the laid-out emitters, at the mean flow simulated on the longest lateral.
  const sys = designSystem({ areaM2: lay.emitters * i.emitterSpacing * i.lateralSpacing, etcPeak: i.etcPeak, efficiency: i.efficiency, leaching: i.leachPct / 100, emitterFlow: lat?.qMean ?? i.emitterFlow, emitterSpacing: i.emitterSpacing, lateralSpacing: i.lateralSpacing, sourceFlow: i.sourceFlow, hoursPerDay: i.hoursPerDay, operatingHead: i.inletHead, staticLift: i.staticLift, otherLosses: i.otherLosses, mainLength: main, pumpEfficiency: i.pumpEfficiency });
  const w: string[] = [];
  if (!lat) w.push(L('La pression d’entrée ne suffit pas pour alimenter toute la rampe la plus longue.', 'Inlet pressure is not enough to feed the whole longest lateral.'));
  else if (lat.variation > 10) w.push(L(`Écart de débit de ${fmt(lat.variation, 1)} % sur la rampe la plus longue (limite usuelle 10 %). Longueur maximale conseillée : ${fmt(max, 0)} m.`, `Flow variation of ${fmt(lat.variation, 1)}% on the longest lateral (usual limit 10%). Advised maximum length: ${fmt(max, 0)} m.`));
  if (!sys.feasible) w.push(L(`Le besoin de pointe ne tient pas : ${sys.zones} secteur(s) de ${fmt(sys.runtime, 2)} h = ${fmt(sys.hoursUsed, 1)} h par jour pour ${fmt(i.hoursPerDay, 1)} h disponibles. Augmentez le débit, les heures ou réduisez la surface.`, `Peak demand does not fit: ${sys.zones} zone(s) of ${fmt(sys.runtime, 2)} h = ${fmt(sys.hoursUsed, 1)} h a day for ${fmt(i.hoursPerDay, 1)} h available. Raise flow or hours, or reduce the area.`));
  if (!sys.mainLabel) w.push(L('Débit trop fort pour les conduites du catalogue (Ø 250 max) : créez plus de secteurs.', 'Flow too high for the listed pipes (Ø 250 max): create more zones.'));
  if (Math.abs(i.inletHead - i.nominalHead) > i.nominalHead * 0.3 && i.exponent > 0) w.push(L('La pression en tête s’écarte de plus de 30 % de la pression nominale : le débit réel différera du débit nominal.', 'Inlet pressure differs by more than 30% from nominal: actual flow will differ from nominal flow.'));
  return { i, lay, sys, lat, run, max, main, warnings: w };
}
const rows = (r: Result): [string, string, number | string | null, string][] => [
  [L('Implantation', 'Layout'), L('Surface de la parcelle', 'Plot area'), polygonArea(plot()!.boundary!), 'm²'], ['', L('Nombre de rampes', 'Number of laterals'), r.lay.laterals.length, ''], ['', L('Longueur totale de rampes', 'Total lateral length'), r.lay.totalLateral, 'm'], ['', L('Rampe la plus longue (depuis l’alimentation)', 'Longest lateral run (from the feed)'), r.run, 'm'], ['', L('Nombre de goutteurs', 'Number of emitters'), r.lay.emitters, ''], ['', L('Porte-rampes', 'Sub-main length'), r.lay.totalSubmain, 'm'],
  [L('Hydraulique de la rampe', 'Lateral hydraulics'), L('Débit d’entrée', 'Inlet flow'), r.lat?.inletFlow ?? null, 'L/h'], ['', L('Écart de débit', 'Flow variation'), r.lat?.variation ?? null, '%'], ['', L('Uniformité d’émission EU', 'Emission uniformity EU'), r.lat?.eu ?? null, '%'], ['', L('Pression en bout', 'End pressure'), r.lat?.hEnd ?? null, 'm'], ['', L('Longueur maximale (10 % d’écart)', 'Maximum length (10% variation)'), r.max, 'm'],
  [L('Fonctionnement', 'Operation'), L('Lame brute en pointe', 'Peak gross depth'), r.sys.grossDepth, L('mm/j', 'mm/d')], ['', L('Pluviométrie du réseau', 'Application rate'), r.sys.rate, 'mm/h'], ['', L('Durée par secteur', 'Run time per zone'), r.sys.runtime, 'h'], ['', L('Nombre de secteurs', 'Number of zones'), r.sys.zones, ''], ['', L('Débit par secteur', 'Flow per zone'), r.sys.zoneFlow, 'm³/h'], ['', L('Heures par jour', 'Hours per day'), r.sys.hoursUsed, 'h'], ['', L('Volume journalier', 'Daily volume'), r.sys.dailyVolume, 'm³'],
  [L('Pompage', 'Pumping'), L('Conduite principale', 'Main pipe'), r.sys.mainLabel, ''], ['', L('Longueur principale', 'Main length'), r.main, 'm'], ['', L('Vitesse', 'Velocity'), r.sys.mainVelocity, 'm/s'], ['', L('Perte de charge principale', 'Main friction loss'), r.sys.mainLoss, 'm'], ['', L('Hauteur manométrique totale', 'Total dynamic head'), r.sys.tdh, 'm'], ['', L('Puissance à l’arbre', 'Shaft power'), r.sys.pumpKw, 'kW'], ['', L('Énergie par jour', 'Energy per day'), r.sys.energyPerDay, 'kWh'],
];
let result: Result | null = null;
function render() {
  const r = calculate();
  layer.clearLayers(); result = typeof r === 'string' ? null : r;
  const b = plot()?.boundary;
  if (b) Lf.polygon(ll(b), { color: '#fff', weight: 3, fill: false, interactive: false }).addTo(layer);
  if (result) {
    result.lay.laterals.forEach((l) => Lf.polyline(ll(l), { color: '#7dd3fc', weight: 1, interactive: false }).addTo(layer));
    result.lay.submains.forEach((l) => Lf.polyline(ll(l), { color: '#f2a600', weight: 4, interactive: false }).addTo(layer));
  }
  shapes.forEach((s, n) => {
    const o = OBJECTS[s.layer] ?? OBJECTS.building, x = s.kind === 'point' ? Lf.marker([s.coords[0][1], s.coords[0][0]], { icon: Lf.divIcon({ className: '', html: `<span class="flex items-center justify-center w-7 h-7 rounded-full bg-white shadow border-2" style="border-color:${o.color};color:${o.color}"><i class="fas ${o.icon} text-xs"></i></span>`, iconSize: [28, 28] }) }) : s.kind === 'line' ? Lf.polyline(ll(s.coords), { color: o.color, weight: 5 }) : Lf.polygon(ll(s.coords), { color: o.color, weight: 2 });
    x.bindTooltip(esc(s.name)).on('click', () => { if (stopDraw || !app.canEdit) return; if (confirm(L(`Retirer « ${s.name} » du plan ?`, `Remove "${s.name}" from the plan?`))) { shapes.splice(n, 1); render(); } }).addTo(layer);
  });
  if (!result) { $('g-results').innerHTML = `<p class="text-sm text-amber-800">${esc(r)}</p>`; $('g-profile').innerHTML = ''; return; }
  $('g-results').innerHTML = result.warnings.map((w) => `<p class="text-sm bg-amber-50 text-amber-900 rounded-lg p-3 mb-3"><i class="fas fa-triangle-exclamation mr-1"></i>${esc(w)}</p>`).join('') + `<table class="tbl"><tbody>${rows(result).map(([g, l, v, u]) => `${g ? `<tr><th colspan="2">${esc(g)}</th></tr>` : ''}<tr><td>${esc(l)}</td><td class="num font-semibold">${v == null ? '–' : typeof v === 'number' ? fmt(v, v < 100 ? 2 : 0) : esc(v)} ${esc(u)}</td></tr>`).join('')}</tbody></table><p class="text-xs text-gray-600 mt-3">${L('Prédimensionnement. Faites valider le plan final et les pertes réelles (filtre, vannes, raccords, porte-rampes) avec les fiches du fabricant.', 'Preliminary sizing. Have the final plan and actual losses (filter, valves, fittings, sub-mains) checked against manufacturer data.')}</p>`;
  lineChart($('g-profile'), result.lat ? [{ name: L('Pression', 'Pressure'), points: result.lat.profile.filter((_, i, a) => i % Math.ceil(a.length / 200) === 0 || i === a.length - 1).map((p) => [p.x, p.h] as [number, number]) }] : [], { label: L('Pression le long de la rampe', 'Pressure along the lateral'), unit: 'm', xFormat: (x) => `${fmt(x, 0)} m`, dots: false });
}
let timer = 0;
$('g-form').addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(render, 250); });
$('g-form').addEventListener('submit', (e) => e.preventDefault());
$('g-objects').addEventListener('click', (e) => {
  const k = (e.target as HTMLElement).closest<HTMLElement>('[data-add]')?.dataset.add;
  if (!k) return;
  const o = OBJECTS[k]; stopDraw?.();
  stopDraw = draw(map, $('g-bar'), o.kind, { live: (c: LonLat[]) => (o.kind === 'line' && c.length > 1 ? `${fmt(lineLength(c), 1)} m` : o.kind === 'polygon' && c.length > 2 ? `${fmt(polygonArea(c), 0)} m²` : ''), cancel: () => { stopDraw = null; }, done: (c) => { stopDraw = null; shapes.push({ layer: k, name: `${L(o.fr, o.en)} ${shapes.filter((s) => s.layer === k).length + 1}`, kind: o.kind, coords: c }); render(); } });
});
const fillDesigns = () => { $('g-design').innerHTML = `<option value="">${L('Nouvelle étude', 'New design')}</option>` + designs.filter((d) => d.plot_id === val('g-plot')).map((d) => `<option value="${d.id}" ${d.id === current?.id ? 'selected' : ''}>${esc(d.name)}</option>`).join(''); };
function open(d: Design | null) {
  stopDraw?.(); stopDraw = null;
  current = d; shapes = d ? structuredClone(d.shapes) : [];
  for (const [k, , , , v] of FIELDS) $<HTMLInputElement>(`i-${k}`).value = String(d?.inputs[k] ?? v).replace('.', L(',', '.'));
  $<HTMLSelectElement>('i-feed').value = d?.inputs.feed ?? 'start'; $<HTMLInputElement>('g-name').value = d?.name ?? ''; render();
}
const focus = () => { const b = plot()?.boundary; if (b) map.fitBounds(Lf.latLngBounds(ll(b)), { maxZoom: 19, padding: [20, 20] }); };
$('g-plot').addEventListener('change', () => { open(null); fillDesigns(); focus(); });
$('g-design').addEventListener('change', () => open(designs.find((d) => d.id === val('g-design')) ?? null));
document.getElementById('g-save')?.addEventListener('click', (e) => void busy(e.currentTarget as HTMLButtonElement, async () => {
  const p = plot(), i = inputs();
  if (!p) return; if (typeof i === 'string') throw new Error(i); if (!val('g-name')) throw new Error(L('Donnez un nom à l’étude.', 'Give the design a name.'));
  const body = { project_id: p.project_id, plot_id: p.id, name: val('g-name'), inputs: { ...i, feed: val('i-feed') }, shapes };
  const { row } = current ? await api<{ row: Design }>('designs', { method: 'PUT', body: { id: current.id, ...body } }) : await api<{ row: Design }>('designs', { method: 'POST', body });
  designs = [row, ...designs.filter((d) => d.id !== row.id)]; current = row; fillDesigns(); toast(L('Étude enregistrée', 'Design saved'));
}));
document.getElementById('g-del')?.addEventListener('click', async () => { if (current && (await confirmDelete(`« ${current.name} »`, 'designs', current.id))) { designs = designs.filter((d) => d.id !== current!.id); open(null); fillDesigns(); } });
document.addEventListener('click', (e) => {
  const x = (e.target as HTMLElement).closest<HTMLElement>('[data-x]')?.dataset.x;
  if (!x) return;
  const p = plot(), r = result;
  if (!p?.boundary || !r) return toast(L('Corrigez d’abord l’étude : rien à exporter.', 'Fix the design first: nothing to export.'), false);
  const all: Shape[] = [{ layer: 'plot', name: p.name, kind: 'polygon', coords: p.boundary }, ...r.lay.submains.map((c, n): Shape => ({ layer: 'submain', name: `Submain ${n + 1}`, kind: 'line', coords: c })), ...r.lay.laterals.map((c, n): Shape => ({ layer: 'lateral', name: `Lateral ${n + 1}`, kind: 'line', coords: c })), ...shapes];
  const name = `${p.code}-${val('g-name') || 'irrigation'}`;
  if (x === 'dxf') download(`${name}.dxf`, toDXF(all), 'application/dxf');
  if (x === 'kml') download(`${name}.kml`, toKML(p.name, all), 'application/vnd.google-earth.kml+xml');
  if (x === 'geojson') download(`${name}.geojson`, JSON.stringify(toGeoJSON(all)), 'application/geo+json');
  if (x === 'survey') download(`${name}-points.csv`, toSurveyCSV(all.filter((s) => s.layer !== 'lateral')), 'text/csv');
  if (x === 'bom') {
    const n = r.lay.laterals.length * (val('i-feed') === 'middle' ? 2 : 1), count = (k: string) => shapes.filter((s) => s.layer === k).length, c5 = (v: number) => Math.ceil(v * 1.05);
    const items: [string, number, string][] = [[L('Rampe / gaine goutte-à-goutte', 'Drip lateral'), r.lay.totalLateral, 'm'], [L('Goutteurs', 'Emitters'), r.lay.emitters, 'u'], [L('Porte-rampes (diamètre à calculer)', 'Sub-main (diameter to be sized)'), r.lay.totalSubmain, 'm'], [`${L('Conduite principale', 'Main pipe')} ${r.sys.mainLabel ?? ''}`, r.main, 'm'], [L('Départs de rampe', 'Lateral connectors'), n, 'u'], [L('Bouchons de fin de rampe', 'Lateral end plugs'), n, 'u'], [L('Vannes de secteur', 'Zone valves'), Math.max(r.sys.zones, count('valve')), 'u'], ...Object.entries(OBJECTS).filter(([k]) => !['valve', 'main'].includes(k) && count(k)).map(([k, o]): [string, number, string] => [L(o.fr, o.en), count(k), 'u'])];
    const num = (v: number) => Math.round(v * 100) / 100;
    download(`${name}.xlsx`, writeXLSX([{ name: L('Métré', 'Quantities'), rows: [[L('Article', 'Item'), L('Quantité', 'Quantity'), L('Avec 5 % de marge', 'With 5% margin'), L('Unité', 'Unit')], ...items.map(([a, v, u]) => [a, num(v), u === 'm' || v > 50 ? c5(v) : v, u])] }, { name: L('Calculs', 'Results'), rows: rows(r).map(([g, l, v, u]) => [g, l, typeof v === 'number' ? num(v) : v, u]) }, { name: L('Hypothèses', 'Inputs'), rows: FIELDS.map(([k, f, en, u]) => [L(f, en), r.i[k], u]) }]) as BlobPart, XLSX_MIME);
  }
});
designs = await list<Design>('designs').catch((e) => { fail(e); return []; });
fillDesigns(); focus(); render();
