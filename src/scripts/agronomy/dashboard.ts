import { $, L, api, badge, busy, CATEGORIES, esc, fmt, fmtDate, list, pick, start, toast, today, type Rec } from './core';
import { barChart, tile } from './charts';
import { formByType } from '../../lib/agronomy/forms';
import { findInsights, type InsightScene } from '../../lib/agronomy/insights';

const app = await start();
const [records, scenes, recs] = await Promise.all([
  list<Rec>('records', { from: today(-90) }),
  list<InsightScene & { clear_pct: number }>('satellite'),
  list<{ status: string; title: string; plot_id: string | null }>('recommendations'),
]).catch((e) => { $('tiles').innerHTML = `<div class="card p-5 text-red-700 col-span-full">${esc(e.message)}</div>`; throw e; });

const activeProjects = app.projects.filter((p) => p.status === 'active'), active = new Set(activeProjects.map((p) => p.id));
const plots = app.plots.filter((p) => active.has(p.project_id)), ha = plots.reduce((s, p) => s + (p.area_m2 ?? 0), 0) / 10_000;
const pending = records.filter((r) => r.status === 'pending').length, open = recs.filter((r) => r.status === 'open' || r.status === 'in_progress');
$('tiles').innerHTML = [
  tile(L('Projets en cours', 'Active projects'), fmt(activeProjects.length, 0)),
  tile(L('Parcelles suivies', 'Plots monitored'), fmt(plots.length, 0), `${fmt(ha, 2)} ha`),
  tile(L('Relevés sur 30 jours', 'Records in 30 days'), fmt(records.filter((r) => r.recorded_at >= today(-30)).length, 0)),
  tile(L('Relevés à valider', 'Records to review'), fmt(pending, 0), L('sur 90 jours', 'over 90 days'), pending ? 'text-amber-800' : ''),
  tile(L('Conseils ouverts', 'Open advice'), fmt(open.length, 0)),
].join('');

if (!app.projects.length) {
  $('insights').innerHTML = `<p class="text-sm text-gray-700 mb-3">${L('Commencez par créer un projet et ses parcelles. La saisie, les cartes et les analyses s’appuient dessus.', 'Start by creating a project and its plots. Data entry, maps and analysis build on them.')}</p><a class="btn" href="/agronomy/projects/">${L('Créer un projet', 'Create a project')}</a>`;
} else {
  const found = findInsights({ plots, cycles: app.cycles, records, scenes });
  const tone = { high: 'bg-red-700', medium: 'bg-amber-500', low: 'bg-gray-400' }, word = { high: L('Urgent', 'Urgent'), medium: L('À surveiller', 'Watch'), low: L('Info', 'Info') };
  $('insights').innerHTML = found.length ? `<ul class="divide-y divide-gray-100">${found.slice(0, 12).map((x, i) => `<li class="py-3 flex gap-3"><span class="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${tone[x.severity]}" aria-hidden="true"></span><div class="flex-1 min-w-0"><p class="text-sm font-semibold">${esc(pick(x))}</p><p class="text-xs text-gray-600">${word[x.severity]} · ${esc(app.plot(x.plot_id)?.name)} · ${esc(pick(CATEGORIES[x.category]))}</p><p class="text-sm text-gray-700 mt-1">${esc(L(x.detailFr, x.detailEn))}</p></div>${app.canEdit ? `<button class="btn-2 self-start text-xs !px-3" data-i="${i}">${L('Créer un conseil', 'Create advice')}</button>` : ''}</li>`).join('')}</ul>`
    : `<p class="text-sm text-gray-600">${L('Aucune alerte sur les données récentes.', 'No alert on recent data.')}</p>`;
  $('insights').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-i]');
    if (!b) return;
    const x = found[Number(b.dataset.i)], plot = app.plot(x.plot_id)!;
    void busy(b, async () => {
      await api('recommendations', { method: 'POST', body: { project_id: plot.project_id, plot_id: plot.id, category: x.category, priority: x.severity, title: pick(x), body: L(x.detailFr, x.detailEn) } });
      toast(L('Conseil créé. Complétez-le dans « Conseils et rapports ».', 'Advice created. Complete it in "Advice and reports".'));
    });
  });
}

const monday = (iso: string) => { const d = new Date(iso.slice(0, 10) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const weeks = Array.from({ length: 12 }, (_, i) => monday(today(-7 * (11 - i))));
barChart($('weekly'), weeks.map((w) => ({ label: `${w.slice(8)}/${w.slice(5, 7)}`, value: records.filter((r) => monday(r.recorded_at) === w).length })), { label: L('Relevés par semaine', 'Records per week') });

const latestScene = plots.flatMap((p) => { const s = scenes.filter((x) => x.plot_id === p.id && x.stats.ndvi); return s.length ? [{ p, s: s[0] }] : []; });
$('ndvi').innerHTML = latestScene.length ? `<div class="overflow-x-auto"><table class="tbl"><thead><tr><th>${L('Parcelle', 'Plot')}</th><th>Date</th><th class="num">NDVI</th><th class="num">${L('Hétérogénéité (CV)', 'Variability (CV)')}</th></tr></thead><tbody>${latestScene.map(({ p, s }) => `<tr><td><a class="text-[#194642] font-medium hover:underline" href="/agronomy/map/?plot=${p.id}">${esc(p.name)}</a></td><td>${fmtDate(s.acquired_at)}</td><td class="num">${fmt(s.stats.ndvi!.mean)}</td><td class="num">${fmt(s.stats.ndvi!.cv, 0)} %</td></tr>`).join('')}</tbody></table></div>`
  : `<p class="text-sm text-gray-600">${L('Dessinez une parcelle sur la carte puis lancez l’analyse satellite.', 'Draw a plot on the map, then run the satellite analysis.')} <a class="text-[#194642] font-semibold hover:underline" href="/agronomy/map/">${L('Ouvrir la carte', 'Open the map')}</a></p>`;
$('latest').innerHTML = records.length ? `<ul class="divide-y divide-gray-100 text-sm">${records.slice(0, 8).map((r) => `<li class="py-2 flex items-center justify-between gap-3"><span class="min-w-0 truncate"><b>${esc(pick(formByType(r.type)) || r.type)}</b> · ${esc(app.plot(r.plot_id)?.name)}</span><span class="flex items-center gap-2 text-xs text-gray-600">${fmtDate(r.recorded_at)} ${badge(r.status)}</span></li>`).join('')}</ul>` : `<p class="text-sm text-gray-600">${L('Aucun relevé.', 'No records.')}</p>`;
