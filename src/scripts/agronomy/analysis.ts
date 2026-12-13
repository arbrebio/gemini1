import { $, L, download, esc, fail, fmt, fmtDate, list, options, pick, plotOptions, start, toast, today, val, type Rec } from './core';
import { barChart, lineChart, scatterChart, SERIES } from './charts';
import { table, valueOf, variable, variableOptions } from './vars';
import { FORMS } from '../../lib/agronomy/forms';
import { cropById } from '../../lib/agronomy/crops';
import { linearRegression, oneWayAnova, outliers, summarize } from '../../lib/agronomy/stats';
import { seasonSummary, type Basis } from '../../lib/agronomy/season';
import { toCSV, writeXLSX, XLSX_MIME } from '../../lib/agronomy/sheets';

const app = await start();
$('a-project').innerHTML = options(app.projects.map((p) => [p.id, p.name]), new URLSearchParams(location.search).get('project'), L('Tous', 'All'));
const fillPlots = () => { $('a-plot').innerHTML = plotOptions(app, '', L('Toutes', 'All'), val('a-project') || undefined); };
fillPlots();
$<HTMLInputElement>('a-from').value = today(-365); $<HTMLInputElement>('a-to').value = today();
$('a-status').innerHTML = options([['valid', L('Validées seulement', 'Validated only')], ['all', L('Validées et à valider', 'Validated and to review')]], 'valid');
$('a-var').innerHTML = variableOptions('yield|yield_t_ha'); $('a-x').innerHTML = variableOptions('irrigation|depth_mm'); $('a-y').innerHTML = variableOptions('yield|yield_t_ha');
$('a-group').innerHTML = options([['plot', L('Parcelle', 'Plot')], ['treatment', L('Modalité d’essai', 'Trial treatment')], ['crop', L('Culture', 'Crop')]]);
$('a-match').innerHTML = options([['day', L('Même parcelle, même jour', 'Same plot, same day')], ['month', L('Même parcelle, même mois', 'Same plot, same month')], ['plot', L('Moyenne par parcelle', 'Mean per plot')]]);

let rows: Rec[] = [], every: Rec[] = [];
const keep = (r: Rec) => r.status === 'valid' || (val('a-status') === 'all' && r.status === 'pending');
const filtered = () => { const pr = val('a-project'), pl = val('a-plot'), to = val('a-to') || '9999'; return every.filter((r) => keep(r) && (!pr || r.project_id === pr) && (!pl || r.plot_id === pl) && r.recorded_at.slice(0, 10) <= to); };
const pv = (p: number) => (p < 0.001 ? `p < ${fmt(0.001, 3)}` : `p = ${fmt(p, 3)}`);

function season() {
  const pr = val('a-project'), pl = val('a-plot'), base: Record<Basis, string> = { plot: '', sample: L('sur placette', 'on sample area'), parts: L('parties additionnées', 'parts added up') };
  const cs = app.cycles.filter((c) => { const p = app.plot(c.plot_id); return p && (!pr || p.project_id === pr) && (!pl || p.id === pl) && (c.ended_on ?? '9999') >= val('a-from') && c.planted_on <= (val('a-to') || '9999'); });
  const partial = cs.some((c) => c.planted_on < val('a-from'));
  $('a-season').innerHTML = cs.length ? `<table class="tbl"><thead><tr><th>${L('Campagne', 'Cycle')}</th><th class="num">${L('Rendement', 'Yield')} (t/ha)</th><th class="num">${L('Objectif', 'Target')}</th><th class="num">${L('Écart', 'Gap')}</th><th class="num">${L('Commercialisable', 'Marketable')}</th><th class="num">${L('Eau', 'Water')} (mm)</th><th class="num">kg/m³</th><th class="num">N (kg/ha)</th><th class="num">kg / kg N</th></tr></thead><tbody>${cs.map((c) => { const p = app.plot(c.plot_id)!, s = seasonSummary(c, p.area_m2, rows); return `<tr><td><b>${esc(p.name)}</b> · ${esc(pick(cropById(c.crop)))}<br><span class="text-xs text-gray-600">${fmtDate(c.planted_on)} → ${c.ended_on ? fmtDate(c.ended_on) : L('en cours', 'running')}</span></td><td class="num font-semibold">${fmt(s.yieldTha, 1)}${s.basis && base[s.basis] ? `<br><span class="text-xs font-normal text-gray-600">${base[s.basis]}</span>` : ''}${s.harvests && s.yieldTha == null ? `<br><span class="text-xs font-normal text-amber-800">${L('surface manquante', 'area missing')}</span>` : ''}</td><td class="num">${fmt(c.target_yield, 1)}</td><td class="num">${s.gap ? `${fmt(s.gap.gap, 1)} t/ha<br><span class="text-xs text-gray-600">${fmt(s.gap.attainment, 0)} % ${L('atteint', 'reached')}</span>` : '–'}</td><td class="num">${s.marketablePct == null ? '–' : `${fmt(s.marketablePct, 0)} %`}</td><td class="num">${fmt(s.waterMm, 0)}</td><td class="num">${fmt(s.waterProductivity, 1)}</td><td class="num">${fmt(s.n, 0)}</td><td class="num">${fmt(s.nitrogenProductivity, 0)}</td></tr>`; }).join('')}</tbody></table>${partial ? `<p class="text-xs text-amber-800 mt-2">${L('Une campagne commence avant la date « Du » : avancez cette date pour un total complet.', 'A cycle starts before the "From" date: move that date back for a full total.')}</p>` : ''}<p class="text-xs text-gray-600 mt-2">${L('kg/m³ : produit récolté par m³ d’irrigation, pluie non comptée.', 'kg/m³: produce per m³ of irrigation, rain not counted.')}</p>` : `<p class="text-sm text-gray-600">${L('Aucune campagne sur la période.', 'No crop cycle in the period.')}</p>`;
}
const groupOf = (r: Rec): string | null => { const g = val('a-group'); return g === 'plot' ? app.plot(r.plot_id)?.name ?? null : g === 'treatment' ? r.treatment : pick(cropById(app.cycle(r.plot_id, r.recorded_at.slice(0, 10))?.crop)) || null; };
function compare() {
  const id = val('a-var'), v = variable(id)!, groups = new Map<string, { t: number; v: number; r: Rec }[]>();
  let ungrouped = 0;
  for (const r of rows) { const x = valueOf(r, id); if (x == null) continue; const g = groupOf(r); if (!g) { ungrouped++; continue; } (groups.get(g) ?? groups.set(g, []).get(g)!).push({ t: Date.parse(r.recorded_at.slice(0, 10)), v: x, r }); }
  const gs = [...groups].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })), sums = gs.map(([, x]) => summarize(x.map((y) => y.v))!);
  // A plot keeps its colour whatever the variable or filter.
  const shared = val('a-group') === 'plot' && app.plots.length <= SERIES.length, colour = (name: string) => (shared ? SERIES[app.plots.findIndex((p) => p.name === name)] : undefined);
  // Same day and group: the line shows the daily mean.
  lineChart($('a-line'), gs.slice(0, 8).map(([name, x]) => { const d = new Map<number, number[]>(); x.forEach((y) => (d.get(y.t) ?? d.set(y.t, []).get(y.t)!).push(y.v)); return { name, color: colour(name), points: [...d].map(([t, a]) => [t, a.reduce((s, z) => s + z, 0) / a.length] as [number, number]) }; }), { label: v.label, unit: v.unit });
  if (gs.length > 8) $('a-line').insertAdjacentHTML('beforeend', `<p class="text-xs text-gray-600">${L('Seuls les 8 premiers groupes sont tracés ; le tableau les contient tous.', 'Only the first 8 groups are drawn; the table has them all.')}</p>`);
  barChart($('a-bars'), gs.map(([name], i) => ({ label: name, value: sums[i].mean, note: `n = ${sums[i].n}` })), { label: v.label, unit: v.unit, error: sums.map((s) => (s.n > 1 ? s.mean - (s.ci95?.[0] ?? s.mean) : null)) });
  if (gs.length) $('a-bars').insertAdjacentHTML('beforeend', `<p class="text-xs text-gray-600">${L('Moyenne et intervalle de confiance à 95 %.', 'Mean and 95% confidence interval.')}</p>`);
  const usable = gs.filter(([, x]) => x.length >= 2), a = usable.length >= 2 ? oneWayAnova(usable.map(([, x]) => x.map((y) => y.v))) : null;
  const odd = gs.flatMap(([name, x]) => outliers(x.map((y) => y.v)).map((i) => ({ name, ...x[i] })));
  const pairs = a && a.p < 0.05 ? usable.flatMap(([n1, x1], i) => usable.slice(i + 1).flatMap(([n2, x2]) => { const m1 = x1.reduce((s, y) => s + y.v, 0) / x1.length, m2 = x2.reduce((s, y) => s + y.v, 0) / x2.length; return Math.abs(m1 - m2) > a.lsd(x1.length, x2.length) ? [`${n1} ${m1 > m2 ? '>' : '<'} ${n2}`] : []; })) : [];
  $('a-stats').innerHTML = !gs.length ? '' : `<table class="tbl"><thead><tr><th>${L('Groupe', 'Group')}</th><th class="num">n</th><th class="num">${L('Moyenne', 'Mean')}</th><th class="num">${L('Écart type', 'SD')}</th><th class="num">CV %</th><th class="num">Min</th><th class="num">${L('Médiane', 'Median')}</th><th class="num">Max</th></tr></thead><tbody>${gs.map(([name], i) => { const s = sums[i]; return `<tr><td>${esc(name)}</td><td class="num">${s.n}</td><td class="num font-semibold">${fmt(s.mean)}</td><td class="num">${s.n > 1 ? fmt(s.sd) : '–'}</td><td class="num">${s.n > 1 ? fmt(s.cv, 0) : '–'}</td><td class="num">${fmt(s.min)}</td><td class="num">${fmt(s.median)}</td><td class="num">${fmt(s.max)}</td></tr>`; }).join('')}</tbody></table>
    <div class="mt-4 space-y-2">${a ? `<p><b>ANOVA</b> : F(${a.dfBetween}, ${a.dfWithin}) = ${fmt(a.f)} ; ${pv(a.p)}. ${a.p < 0.05 ? L('Les moyennes diffèrent au seuil de 5 %.', 'Means differ at the 5% level.') : L('Aucune différence démontrée au seuil de 5 %.', 'No difference shown at the 5% level.')}</p>${pairs.length ? `<p>${L('Écarts significatifs (PPDS 5 %) :', 'Significant differences (LSD 5%):')} ${pairs.slice(0, 15).map(esc).join(' ; ')}</p>` : ''}<p class="text-xs text-gray-600">${L('Valable si les mesures sont indépendantes : des relevés répétés sur les mêmes plants surestiment la précision.', 'Valid if measurements are independent: repeated readings on the same plants overstate precision.')}</p>` : `<p class="text-gray-600">${L('ANOVA : il faut au moins 2 groupes de 2 mesures avec une variation.', 'ANOVA: needs at least 2 groups of 2 varying measurements.')}</p>`}
    ${ungrouped ? `<p class="text-amber-800">${ungrouped} ${L('relevé(s) sans groupe, non comptés.', 'record(s) without a group, not counted.')}</p>` : ''}${odd.length ? `<p class="text-amber-800"><i class="fas fa-triangle-exclamation"></i> ${L('Valeurs à contrôler (1,5 × écart interquartile) :', 'Values to check (1.5 × interquartile range):')} ${odd.slice(0, 12).map((o) => `${esc(o.name)} ${fmtDate(o.r.recorded_at)} = ${fmt(o.v)}`).join(' ; ')}</p>` : ''}</div>`;
}
function relation() {
  const xi = val('a-x'), yi = val('a-y'), by = val('a-match'), m = new Map<string, { x: number[]; y: number[]; label: string }>();
  for (const r of rows) {
    const x = valueOf(r, xi), y = valueOf(r, yi);
    if (x == null && y == null) continue;
    const d = by === 'day' ? r.recorded_at.slice(0, 10) : by === 'month' ? r.recorded_at.slice(0, 7) : '', k = `${r.plot_id}|${d}`, e = m.get(k) ?? { x: [], y: [], label: [app.plot(r.plot_id)?.name, d].filter(Boolean).join(' · ') };
    if (x != null) e.x.push(x); if (y != null) e.y.push(y); m.set(k, e);
  }
  const avg = (a: number[]) => a.reduce((s, z) => s + z, 0) / a.length, pts = [...m.values()].filter((e) => e.x.length && e.y.length).map((e) => ({ x: avg(e.x), y: avg(e.y), label: e.label }));
  const g = linearRegression(pts.map((p) => p.x), pts.map((p) => p.y)), vx = variable(xi)!, vy = variable(yi)!;
  scatterChart($('a-scatter'), pts, { label: `${vy.label} / ${vx.label}`, xLabel: `${vx.label} ${vx.unit}`, yLabel: `${vy.label} ${vy.unit}`, line: g });
  $('a-reg').textContent = g ? `y = ${fmt(g.slope, 4)} x ${g.intercept < 0 ? '−' : '+'} ${fmt(Math.abs(g.intercept), 3)} ; R² = ${fmt(g.r2, 2)} ; n = ${g.n}${g.p == null ? '' : ` ; ${pv(g.p)}`}. ${L('Une corrélation ne prouve pas une cause.', 'Correlation does not prove a cause.')}` : '';
}
const render = () => { rows = filtered(); season(); compare(); relation(); };
async function load() { every = await list<Rec>('records', { from: val('a-from') }); render(); if (!rows.length && every.some((r) => r.status === 'pending') && val('a-status') === 'valid') toast(L('Des relevés attendent une validation. Choisissez « Validées et à valider » pour les voir.', 'Some records await validation. Choose "Validated and to review" to see them.')); }
$('a-project').addEventListener('change', () => { fillPlots(); render(); });
for (const id of ['a-plot', 'a-to', 'a-status']) $(id).addEventListener('change', render);
$('a-from').addEventListener('change', () => void load().catch(fail));
for (const id of ['a-var', 'a-group']) $(id).addEventListener('change', compare);
for (const id of ['a-x', 'a-y', 'a-match']) $(id).addEventListener('change', relation);
$('a-xlsx').addEventListener('click', () => { const s = FORMS.filter((f) => rows.some((r) => r.type === f.type)).map((f) => ({ name: pick(f).replace(/[/\\?*[\]:]/g, '-').slice(0, 31), rows: table(app, f.type, rows) })); if (s.length) download(`agronomie-${today()}.xlsx`, writeXLSX(s) as BlobPart, XLSX_MIME); else toast(L('Aucune donnée à exporter.', 'No data to export.'), false); });
$('a-csv').addEventListener('click', () => { const t = val('a-var').split('|')[0]; if (rows.some((r) => r.type === t)) download(`agronomie-${t}-${today()}.csv`, '﻿' + toCSV(table(app, t, rows)), 'text/csv'); else toast(L('Aucune donnée de ce type à exporter.', 'No data of this type to export.'), false); });
await load().catch(fail);
