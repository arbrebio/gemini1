import { $, L, api, badge, busy, CATEGORIES, confirmDelete, entries, esc, fail, fmt, fmtDate, formDialog, list, options, pick, PRIORITIES, start, STATUS, SYSTEMS, today, val, type FormField, type Opt, type Rec } from './core';
import { lineChart, tile } from './charts';
import { variable, valueOf } from './vars';
import { cropById } from '../../lib/agronomy/crops';
import { seasonSummary } from '../../lib/agronomy/season';

interface Advice { id: string; project_id: string; plot_id: string | null; category: string; priority: string; title: string; body: string | null; status: string; due_on: string | null; outcome: string | null; created_at: string }
const app = await start();
let advice: Advice[] = [];
const STATES: Opt[] = ['open', 'in_progress', 'done', 'dismissed'].map((s) => [s, pick(STATUS[s])]);
$('c-status').innerHTML = options([['todo', L('À traiter', 'To do')], ['', L('Tous', 'All')], ...STATES], 'todo');
const fields: FormField[] = [
  { key: 'title', label: L('Titre', 'Title'), required: true, wide: true },
  { key: 'project_id', label: L('Projet', 'Project'), type: 'select', options: app.projects.map((p): Opt => [p.id, p.name]), required: true }, { key: 'plot_id', label: L('Parcelle', 'Plot'), type: 'select', options: [['', L('Tout le projet', 'Whole project')], ...app.plots.map((p): Opt => [p.id, `${app.project(p.project_id)?.name} · ${p.name}`])] },
  { key: 'category', label: L('Thème', 'Topic'), type: 'select', options: entries(CATEGORIES) }, { key: 'priority', label: L('Priorité', 'Priority'), type: 'select', options: entries(PRIORITIES) },
  { key: 'status', label: L('Statut', 'Status'), type: 'select', options: STATES }, { key: 'due_on', label: L('À faire avant le', 'Due by'), type: 'date' },
  { key: 'body', label: L('Conseil : données observées et action proposée', 'Advice: observed data and proposed action'), type: 'textarea' }, { key: 'outcome', label: L('Résultat constaté', 'Observed outcome'), type: 'textarea' },
];
const check = (v: Record<string, any>) => { if (v.plot_id && app.plot(v.plot_id)?.project_id !== v.project_id) throw new Error(L('Cette parcelle n’appartient pas au projet choisi.', 'This plot does not belong to the chosen project.')); };
function render() {
  const s = val('c-status'), rows = advice.filter((a) => !s || a.status === s || (s === 'todo' && ['open', 'in_progress'].includes(a.status)));
  $('c-list').innerHTML = rows.length ? `<ul class="divide-y divide-gray-100">${rows.map((a) => `<li class="py-3 flex gap-3"><div class="flex-1 min-w-0"><p class="font-semibold text-sm">${esc(a.title)} ${badge(a.status)}</p><p class="text-xs text-gray-600">${[app.project(a.project_id)?.name, app.plot(a.plot_id)?.name, pick(CATEGORIES[a.category]), `${L('priorité', 'priority')} ${pick(PRIORITIES[a.priority]).toLowerCase()}`, a.due_on && `${L('avant le', 'by')} ${fmtDate(a.due_on)}`].filter(Boolean).map(esc).join(' · ')}${a.due_on && a.due_on < today() && ['open', 'in_progress'].includes(a.status) ? ` <b class="text-red-700">${L('en retard', 'overdue')}</b>` : ''}</p>${a.body ? `<p class="text-sm mt-1 whitespace-pre-line">${esc(a.body)}</p>` : ''}${a.outcome ? `<p class="text-sm mt-1"><b>${L('Résultat :', 'Outcome:')}</b> ${esc(a.outcome)}</p>` : ''}</div>${app.canEdit ? `<div class="whitespace-nowrap"><button class="icon-btn" data-edit="${a.id}" aria-label="${L('Modifier', 'Edit')}"><i class="fas fa-pen"></i></button><button class="icon-btn" data-del="${a.id}" aria-label="${L('Supprimer', 'Delete')}"><i class="fas fa-trash"></i></button></div>` : ''}</li>`).join('')}</ul>` : `<p class="text-sm text-gray-600">${L('Aucun conseil.', 'No advice.')}</p>`;
}
$('c-status').addEventListener('change', render);
document.getElementById('c-add')?.addEventListener('click', () => formDialog(L('Nouveau conseil', 'New advice'), fields, { priority: 'medium', status: 'open' }, async (v) => { check(v); const { row } = await api<{ row: Advice }>('recommendations', { method: 'POST', body: v }); advice.unshift(row); render(); }));
$('c-list').addEventListener('click', async (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('[data-edit],[data-del]'), a = advice.find((x) => x.id === (t?.dataset.edit ?? t?.dataset.del));
  if (!t || !a) return;
  if (t.dataset.edit) formDialog(L('Modifier le conseil', 'Edit advice'), fields, a, async (v) => { check(v); const { row } = await api<{ row: Advice }>('recommendations', { method: 'PUT', body: { id: a.id, ...v } }); advice = advice.map((x) => (x.id === a.id ? row : x)); render(); });
  else if (await confirmDelete(`« ${a.title} »`, 'recommendations', a.id)) { advice = advice.filter((x) => x.id !== a.id); render(); }
});

// ── Client report ─────────────────────────────────────────────────────────
$('p-project').innerHTML = options(app.projects.map((p) => [p.id, p.name]));
$<HTMLInputElement>('p-from').value = today(-90); $<HTMLInputElement>('p-to').value = today();
$('p-go').addEventListener('click', () => void busy($<HTMLButtonElement>('p-go'), async () => {
  const project = app.project(val('p-project')), from = val('p-from'), to = val('p-to');
  if (!project) throw new Error(L('Créez d’abord un projet.', 'Create a project first.'));
  if (!from || !to || from > to) throw new Error(L('Vérifiez la période.', 'Check the period.'));
  const plots = app.plots.filter((p) => p.project_id === project.id), cycles = app.cycles.filter((c) => plots.some((p) => p.id === c.plot_id) && c.planted_on <= to && (c.ended_on ?? '9999') >= from);
  // Season totals need the records from planting, even before the report period.
  const since = [from, ...cycles.map((c) => c.planted_on)].sort()[0];
  const [all, scenes] = await Promise.all([list<Rec>('records', { project_id: project.id, from: since, to }), list<{ plot_id: string; acquired_at: string; stats: { ndvi: { mean: number } | null } }>('satellite')]);
  const valid = all.filter((r) => r.status === 'valid'), period = valid.filter((r) => r.recorded_at.slice(0, 10) >= from), pending = all.filter((r) => r.status === 'pending').length;
  const water = period.filter((r) => r.type === 'irrigation').reduce((s, r) => s + r.data.volume_m3, 0), harvest = period.filter((r) => r.type === 'yield').reduce((s, r) => s + r.data.harvest_kg, 0), ha = plots.reduce((s, p) => s + (p.area_m2 ?? 0), 0) / 10_000;
  const todo = advice.filter((a) => a.project_id === project.id && a.status !== 'dismissed' && a.created_at.slice(0, 10) <= to && (['open', 'in_progress'].includes(a.status) || a.created_at.slice(0, 10) >= from)), treat = period.filter((r) => r.type === 'treatment');
  const charts = ['yield|yield_t_ha', 'irrigation|depth_mm', 'fertigation|ec_in', 'fertigation|drain_pct', 'climate|vpd_kpa', 'climate|t_max', 'growth|height_cm', 'health|incidence_pct'].map((id) => ({ id, v: variable(id)!, series: plots.slice(0, 8).map((p) => ({ name: p.name, points: period.filter((r) => r.plot_id === p.id && valueOf(r, id) != null).map((r) => [Date.parse(r.recorded_at), valueOf(r, id)!] as [number, number]) })) })).filter((c) => c.series.some((s) => s.points.length > 1));
  const nd = plots.slice(0, 8).map((p) => ({ name: p.name, points: scenes.filter((s) => s.plot_id === p.id && s.stats.ndvi && s.acquired_at.slice(0, 10) >= from && s.acquired_at.slice(0, 10) <= to).map((s) => [Date.parse(s.acquired_at), s.stats.ndvi!.mean] as [number, number]) }));
  $('report').innerHTML = `<header class="card p-6"><div class="flex items-start justify-between gap-4"><div><p class="text-sm text-gray-600">${L('Rapport agronomique', 'Agronomic report')}</p><h2 class="text-2xl font-bold">${esc(project.name)}</h2><p class="text-sm text-gray-700 mt-1">${[project.client_name, project.location].filter(Boolean).map(esc).join(' · ')}</p><p class="text-sm text-gray-700">${fmtDate(from)} – ${fmtDate(to)}</p></div><img src="/logo.png" alt="Arbre Bio Africa" class="h-14"/></div><p id="p-text" class="mt-4 whitespace-pre-line"></p></header>
    ${pending ? `<p class="no-print text-sm bg-amber-50 text-amber-900 rounded-lg p-3">${pending} ${L('relevé(s) à valider ne sont pas dans ce rapport.', 'record(s) to review are not in this report.')}</p>` : ''}
    <div class="grid grid-cols-2 md:grid-cols-4 gap-4">${tile(L('Surface suivie', 'Area monitored'), `${fmt(ha, 2)} ha`, `${plots.length} ${L('parcelle(s)', 'plot(s)')}`)}${tile(L('Récolte', 'Harvest'), harvest ? `${fmt(harvest, 0)} kg` : '–')}${tile(L('Eau apportée', 'Water applied'), water ? `${fmt(water, 0)} m³` : '–')}${tile(L('Relevés validés', 'Validated records'), fmt(period.length, 0))}</div>
    <section class="card p-5"><h3 class="card-title">${L('Campagnes, depuis la plantation', 'Crop cycles, since planting')}</h3><div class="overflow-x-auto"><table class="tbl"><thead><tr><th>${L('Parcelle', 'Plot')}</th><th>${L('Culture', 'Crop')}</th><th class="num">${L('Surface', 'Area')} (m²)</th><th class="num">${L('Rendement', 'Yield')} (t/ha)</th><th class="num">${L('Objectif', 'Target')}</th><th class="num">${L('Eau', 'Water')} (mm)</th><th class="num">kg/m³</th></tr></thead><tbody>${cycles.map((c) => { const p = app.plot(c.plot_id)!, s = seasonSummary(c, p.area_m2, valid, to); return `<tr><td>${esc(p.name)}<br><span class="text-xs text-gray-600">${esc(pick(SYSTEMS[p.system]))}</span></td><td>${esc(pick(cropById(c.crop)))} ${esc(c.variety ?? '')}<br><span class="text-xs text-gray-600">${fmtDate(c.planted_on)}</span></td><td class="num">${fmt(p.area_m2, 0)}</td><td class="num font-semibold">${fmt(s.yieldTha, 1)}</td><td class="num">${fmt(c.target_yield, 1)}</td><td class="num">${fmt(s.waterMm, 0)}</td><td class="num">${fmt(s.waterProductivity, 1)}</td></tr>`; }).join('') || `<tr><td colspan="7">${L('Aucune campagne.', 'No crop cycle.')}</td></tr>`}</tbody></table></div></section>
    <div class="grid lg:grid-cols-2 gap-6">${charts.map((c, i) => `<section class="card p-5"><h3 class="card-title">${esc(c.v.label)}</h3><div id="rc-${i}"></div></section>`).join('')}${nd.some((s) => s.points.length) ? `<section class="card p-5"><h3 class="card-title">${L('Vigueur par satellite (NDVI)', 'Satellite vigour (NDVI)')}</h3><div id="rc-nd"></div></section>` : ''}</div>
    ${treat.length ? `<section class="card p-5"><h3 class="card-title">${L('Interventions phytosanitaires', 'Crop protection treatments')}</h3><div class="overflow-x-auto"><table class="tbl"><thead><tr><th>Date</th><th>${L('Parcelle', 'Plot')}</th><th>${L('Produit', 'Product')}</th><th>${L('Cible', 'Target')}</th><th class="num">Dose</th><th class="num">${L('Délai avant récolte', 'Pre-harvest interval')}</th></tr></thead><tbody>${treat.map((r) => `<tr><td>${fmtDate(r.recorded_at)}</td><td>${esc(app.plot(r.plot_id)?.name)}</td><td>${esc(r.data.product)}</td><td>${esc(r.data.target)}</td><td class="num">${fmt(r.data.dose)} ${esc(r.data.dose_unit)}</td><td class="num">${fmt(r.data.phi_days, 0)} ${L('j', 'd')}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
    <section class="card p-5"><h3 class="card-title">${L('Conseils', 'Advice')}</h3>${todo.length ? `<ul class="space-y-3">${todo.map((a) => `<li><p class="font-semibold text-sm">${esc(a.title)} ${badge(a.status)}</p><p class="text-xs text-gray-600">${[app.plot(a.plot_id)?.name, pick(CATEGORIES[a.category]), a.due_on && `${L('avant le', 'by')} ${fmtDate(a.due_on)}`].filter(Boolean).map(esc).join(' · ')}</p>${a.body ? `<p class="text-sm whitespace-pre-line">${esc(a.body)}</p>` : ''}${a.outcome ? `<p class="text-sm"><b>${L('Résultat :', 'Outcome:')}</b> ${esc(a.outcome)}</p>` : ''}</li>`).join('')}</ul>` : `<p class="text-sm text-gray-600">${L('Aucun conseil sur la période.', 'No advice in the period.')}</p>`}</section>`;
  charts.forEach((c, i) => lineChart($(`rc-${i}`), c.series, { label: c.v.label, unit: c.v.unit }));
  const n = document.getElementById('rc-nd'); if (n) lineChart(n, nd, { label: 'NDVI' });
  $('p-text').textContent = val('p-note'); $<HTMLButtonElement>('p-print').disabled = false;
}));
$('p-note').addEventListener('input', () => { const t = document.getElementById('p-text'); if (t) t.textContent = val('p-note'); });
$('p-print').addEventListener('click', () => window.print());
advice = await list<Advice>('recommendations').catch((e) => { fail(e); return []; });
render();
