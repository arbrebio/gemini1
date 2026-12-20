import { $, L, api, badge, busy, confirmDelete, download, entries, esc, fail, fmt, fmtDate, formDialog, lang, loadPhotos, parseNumber, pick, start, SYSTEMS, toast, today, uploadPhoto, val, type Cycle, type FormField, type Opt, type Plot } from './core';
import { lineChart, tile } from './charts';
import { CROPS, cropById } from '../../lib/agronomy/crops';
import { DOSE_UNITS, type Message, type Product } from '../../lib/agronomy/dosing';
import { SOIL_WATER } from '../../lib/agronomy/irrigation';
import { STAGES, type NutrientNeed, type PlanRow, type PlanSettings, type Setup, type WaterNeed } from '../../lib/agronomy/planting';
import { ELEMENTS, ELEMENT_LABEL, type MaybeAmounts } from '../../lib/agronomy/uptake';
import type { Assessment } from '../../lib/agronomy/assessment';
import type { Blocked } from '../../lib/agronomy/assessServer';
import type { Insight } from '../../lib/agronomy/insights';
import type { Season } from '../../lib/agronomy/season';
import type { Task } from '../../lib/agronomy/plantingServer';

interface Check { id: string; day: string; photos: string[]; measures: Record<string, number>; notes: string | null; needs: { water: WaterNeed; nutrients: NutrientNeed } | null; result: Assessment | null; blocked: Blocked[]; status: string; engineer_view: string | null; created_at: string }
interface Data {
  day: string; cycle: Cycle & { plan: PlanSettings | null }; plot: Plot; number: number; stage: string; weather_ok: boolean; water: WaterNeed; nutrients: NutrientNeed; notes: Message[]; plan: PlanRow[]; weeks: PlanRow[];
  setup: { area: number | null; plants: number | null; length: number; stages: number[] | null; efficiency: number; leaching: number; drain: number; et_factor: number; interval: number; rates: MaybeAmounts; uptake: MaybeAmounts | null; missing: Setup['missing']; source: { source: string; generic: boolean; basis: string } | null; approx: boolean };
  tasks: Task[]; checkins: Check[]; products: Product[]; stock: Record<string, number>; inputs: { product_id: string; quantity: number; cost: number | null }[]; season: Season; alerts: Insight[]; records: { id: string; type: string; data: Record<string, any>; derived: Record<string, any>; notes: string | null }[];
}
const app = await start();
let d: Data | null = null, tab = 'today';
const photos: File[] = [];
const cropName = (id: string) => pick(cropById(id)) || id, msg = (m: Message) => esc(m[lang]), STAGE_OF = (k: string) => (STAGES[k] ? pick(STAGES[k]) : `${L('Mois', 'Month')} ${k}`);
const list2 = (items: string[]) => (items.length ? `<ul class="list-disc pl-5 text-sm space-y-1">${items.map((x) => `<li>${x}</li>`).join('')}</ul>` : '');
const shortDay = (v: number) => new Date(v).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const note = (html: string, cls = 'bg-amber-50 text-amber-900') => `<div class="text-sm rounded-lg p-3 ${cls}">${html}</div>`;
const run = (b: HTMLButtonElement | null, f: () => Promise<unknown>) => busy(b, async () => { await f(); await load(); });

// ── Choice of the planting ────────────────────────────────────────────────
const cycles = () => [...app.cycles].sort((a, b) => Number(!!a.ended_on) - Number(!!b.ended_on) || (a.planted_on < b.planted_on ? 1 : -1));
const query = new URLSearchParams(location.search);
function fillCycles(selected?: string) {
  $('pl-cycle').innerHTML = cycles().map((c) => { const p = app.plot(c.plot_id); return `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(`${cropName(c.crop)}${c.variety ? ' ' + c.variety : ''} · ${p?.name ?? ''} · ${fmtDate(c.planted_on)}${c.ended_on ? L(' (terminé)', ' (ended)') : ''}`)}</option>`; }).join('');
  const none = !app.cycles.length;
  $('pl-empty').classList.toggle('hidden', !none); $('pl-main').classList.toggle('hidden', none);
  if (none) $('pl-empty').innerHTML = app.plots.length ? `<p>${L('Aucune plantation. Créez la première pour obtenir les besoins en eau et en nutriments, jour par jour.', 'No planting yet. Create the first one to get water and nutrient needs, day by day.')}</p>` : `<p class="mb-4">${L('Créez d’abord un projet et une parcelle.', 'Create a project and a plot first.')}</p><a class="btn" href="/agronomy/projects/">${L('Projets et parcelles', 'Projects and plots')}</a>`;
}
$<HTMLInputElement>('pl-day').value = query.get('day') ?? today(); fillCycles(query.get('cycle') ?? undefined);
let asked = 0;
async function load() {
  const id = val('pl-cycle'), day = val('pl-day') || today(), n = ++asked;
  if (!id) return;
  history.replaceState(null, '', `?cycle=${id}${day === today() ? '' : `&day=${day}`}`);
  $('pl-main').classList.add('opacity-50');
  try { const r = await api<Data>(`planting?cycle_id=${id}&day=${day}`); if (n === asked) { d = r; render(); } } catch (e) { fail(e); } finally { if (n === asked) $('pl-main').classList.remove('opacity-50'); }
}
const change = () => { photos.length = 0; void load(); };
$('pl-cycle').addEventListener('change', change); $('pl-day').addEventListener('change', change);
document.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.addEventListener('click', () => {
  tab = b.dataset.tab!;
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((x) => { x.setAttribute('aria-selected', String(x === b)); $(`tab-${x.dataset.tab}`).classList.toggle('hidden', x !== b); });
  if (d) render();
}));
function render() { head(); ({ today: todayTab, plan: planTab, inputs: inputsTab, report: reportTab })[tab]!(); void loadPhotos($('pl-main')).catch(() => {}); }

function head() {
  const x = d!, c = x.cycle, p = x.plot, must = x.setup.missing.filter((m) => m.required), opt = x.setup.missing.filter((m) => !m.required);
  $('pl-head').innerHTML = `<div class="flex flex-wrap items-start justify-between gap-3"><div><h2 class="text-xl font-bold">${esc(cropName(c.crop))} ${esc(c.variety ?? '')}</h2><p class="text-sm text-gray-700">${[app.project(p.project_id)?.name, p.name, pick(SYSTEMS[p.system]), x.setup.area && `${fmt(x.setup.area / 10_000, 3)} ha`, x.setup.plants && `${fmt(x.setup.plants, 0)} ${L('plants', 'plants')}`].filter(Boolean).map((v) => esc(v)).join(' · ')}</p><p class="text-sm mt-1"><b>${x.number < 1 ? L(`Plantation dans ${1 - x.number} jour(s)`, `Planting in ${1 - x.number} day(s)`) : `${L('Jour', 'Day')} ${x.number}${x.setup.stages ? ` / ${x.setup.length}` : ''}`}</b> · ${esc(STAGE_OF(x.stage))}</p></div>
    ${app.canEdit ? `<div class="no-print flex flex-wrap gap-2"><button class="btn-2" data-do="edit"><i class="fas fa-pen"></i>${L('Plantation', 'Planting')}</button><button class="btn-2" data-do="settings"><i class="fas fa-sliders"></i>${L('Réglages du calcul', 'Calculation settings')}</button></div>` : ''}</div>
    <div class="space-y-2 mt-3">${must.length ? note(`<b>${L('À compléter pour calculer les besoins :', 'Needed to calculate the needs:')}</b> ${must.map(msg).join(' · ')}`, 'bg-red-50 text-red-900') : ''}${opt.length ? `<div class="no-print">${note(`<b>${L('Pour plus de précision :', 'For better precision:')}</b> ${opt.map(msg).join(' · ')}`)}</div>` : ''}${x.weather_ok ? '' : note(L('Le service météo ne répond pas : les calculs utilisent les moyennes enregistrées.', 'The weather service did not answer: the stored averages are used.'))}${x.setup.approx ? note(L('Coefficients de culture approchés pour cette espèce : à confirmer sur place.', 'Crop coefficients are approximate for this species: confirm them locally.')) : ''}</div><div id="pl-origin" class="mt-3"></div>`;
  void origin(c.id);
}

// ── Nursery origin: traceability from the seed to this planting ───────────
interface Origin { lot_id: string; code: string; variety: string; sown_on: string; seed_origin: string | null; seed_lot: string | null; seed_treatment: string | null; substrate: string | null; plants: number; transplanted_on: string; age: number; germination: number | null; survival: number | null; cost_per_plant: number | null; treatments: { code: string; treated_on: string; product_name: string; active_ingredient: string | null }[] }
const origins = new Map<string, Origin[]>();
async function origin(cycleId: string) {
  try {
    if (!origins.has(cycleId)) origins.set(cycleId, (await api<{ origins: Origin[] }>(`nursery?cycle_id=${cycleId}`)).origins);
  } catch { return; } // nursery section not installed or offline: nothing to show
  const el = document.getElementById('pl-origin'), list = origins.get(cycleId)!;
  if (!el || d?.cycle.id !== cycleId || !list.length) return;
  el.innerHTML = `<div class="text-sm rounded-lg p-3 bg-emerald-50 text-emerald-950"><b><i class="fas fa-spa mr-1"></i>${L('Origine pépinière', 'Nursery origin')} :</b> ${list.map((o) => `<a class="underline font-semibold" href="/agronomy/nursery/?lot=${o.lot_id}&tab=lot">${esc(o.code)}</a> · ${esc(o.variety)} · ${fmt(o.plants, 0)} ${L('plants repiqués à', 'plants transplanted at')} ${o.age} ${L('jours', 'days')}${o.germination != null ? ` · ${L('germination', 'germination')} ${fmt(o.germination, 1)} %` : ''}${o.survival != null ? ` · ${L('survie', 'survival')} ${fmt(o.survival, 1)} %` : ''}${o.seed_origin ? ` · ${L('semences', 'seed')} ${esc(o.seed_origin)}${o.seed_lot ? ` (${L('lot', 'lot')} ${esc(o.seed_lot)})` : ''}` : ''}${o.treatments.length ? ` · ${L('traitements en pépinière', 'nursery treatments')} : ${o.treatments.map((t) => `${esc(t.product_name)}${t.active_ingredient ? ` (${esc(t.active_ingredient)})` : ''} ${fmtDate(t.treated_on)}`).join(', ')}` : ''}`).join('<br>')}</div>`;
}

// ── Today ─────────────────────────────────────────────────────────────────
const SRC: Record<string, string> = { site: L('relevé du site', 'site reading'), satellite: 'NASA POWER', normal: L('moyenne mensuelle', 'monthly mean') };
const digits = (x: number | null | undefined) => (x == null ? 2 : Math.abs(x) < 0.1 ? 4 : Math.abs(x) < 10 ? 3 : 1);
const perPlant = (a: MaybeAmounts) => ELEMENTS.filter((e) => a[e] != null).map((e) => `${ELEMENT_LABEL[e]} ${fmt(a[e], digits(a[e]))}`).join(' · ') || '–';
function needTiles(x: Data): string {
  const w = x.water, n = x.nutrients;
  return `<div class="grid grid-cols-2 xl:grid-cols-4 print:grid-cols-4 gap-4 print:gap-2">
    ${tile(L('Eau à apporter', 'Water to apply'), w.status === 'rainfed' ? L('Pluvial', 'Rainfed') : w.m3 == null ? '–' : `${fmt(w.m3, 2)} m³`, w.status === 'wait' ? L('Pas d’arrosage nécessaire ce jour', 'No irrigation needed today') : w.grossMm == null ? '' : `${fmt(w.grossMm, 2)} mm${w.minutes != null ? ` · ${fmt(w.minutes, 0)} min` : ''}`)}
    ${tile(L('Eau par plant', 'Water per plant'), w.lPerPlant == null ? '–' : `${fmt(w.lPerPlant, 2)} L`, w.etc == null ? '' : `ETc ${fmt(w.etc, 2)} mm = ET0 ${fmt(w.et0, 2)} × Kc ${fmt(w.kc, 2)}${x.setup.et_factor !== 1 ? ` × ${fmt(x.setup.et_factor, 2)}` : ''} (${SRC[w.et0Source ?? ''] ?? ''})`)}
    ${tile(L('Azote par plant et par jour', 'Nitrogen per plant per day'), n.gPerPlant.n == null ? '–' : `${fmt(n.gPerPlant.n, 3)} g`, perPlant(n.gPerPlant))}
    ${tile(L('Réserve du sol', 'Soil water'), w.deficit == null || !w.taw ? '–' : `${fmt(100 - (100 * w.deficit) / w.taw, 0)} %`, w.deficit == null ? '' : L(`Déficit ${fmt(w.deficit, 1)} mm, seuil ${fmt(w.raw, 1)} mm`, `Deficit ${fmt(w.deficit, 1)} mm, threshold ${fmt(w.raw, 1)} mm`))}</div>`;
}
const KIND: Record<string, [string, string]> = { irrigation: ['fa-droplet', L('Irrigation', 'Irrigation')], fertilization: ['fa-flask', L('Fertilisation', 'Fertilizer')], treatment: ['fa-spray-can', L('Traitement', 'Treatment')], action: ['fa-hand', L('Action', 'Action')] };
const WHEN: Record<string, string> = { today: L('aujourd’hui', 'today'), tomorrow: L('demain', 'tomorrow'), this_week: L('cette semaine', 'this week') };
function taskDetail(t: Task): string {
  const x = t.details, u = t.unit ?? '';
  if (t.kind === 'irrigation') return [`${fmt(x.mm, 2)} mm`, x.l_per_plant != null && `${fmt(x.l_per_plant, 2)} L/plant`, x.minutes != null && `${x.minutes} min`, x.adjust_pct && `${L('correction', 'correction')} ${x.adjust_pct > 0 ? '+' : ''}${x.adjust_pct} %`].filter(Boolean).join(' · ');
  if (t.kind === 'fertilization') return [x.g_per_plant != null && `${fmt(x.g_per_plant, digits(x.g_per_plant))} g/plant`, L(`pour ${x.days} jour(s)`, `for ${x.days} day(s)`)].filter(Boolean).join(' · ');
  if (t.kind === 'treatment') return [t.target, `${fmt(t.dose, 3)} ${t.dose_unit} (${L('étiquette', 'label')})`, x.water_l != null && `${fmt(x.water_l, 1)} L ${L('d’eau', 'of water')}`, x.per_tank != null && `${x.per_tank < 1 ? `${fmt(x.per_tank * 1000, 1)} ${u === 'L' ? 'mL' : 'g'}` : `${fmt(x.per_tank, 3)} ${u}`} ${L('par cuve', 'per tank')} × ${x.tanks}`, x.phi_days != null && L(`récolte après ${x.phi_days} j`, `harvest after ${x.phi_days} d`)].filter(Boolean).map((v) => esc(v)).join(' · ');
  return x.when ? WHEN[x.when] ?? '' : '';
}
const taskTitle = (t: Task) => (lang === 'en' && t.details.title_en) || t.title;
function taskRow(t: Task, actions = true): string {
  const canDo = (app.canEdit && (t.kind !== 'treatment' || t.status === 'approved')) || (app.canCollect && t.status === 'approved'), openTask = ['proposed', 'approved'].includes(t.status), b = (act: string, label: string, cls = 'btn-2') => `<button class="${cls} !py-1 !px-2.5 text-xs" data-task="${act}" data-id="${t.id}">${label}</button>`;
  return `<li class="py-3 flex flex-wrap sm:flex-nowrap gap-3"><i class="fas ${KIND[t.kind][0]} mt-1 w-5 text-center text-[#194642]" title="${KIND[t.kind][1]}"></i><div class="flex-1 min-w-[200px]"><p class="text-sm font-semibold">${esc(taskTitle(t))} ${badge(t.status)}${t.due_on !== d!.day ? ` <span class="text-xs font-normal text-gray-600">${fmtDate(t.due_on)}</span>` : ''}</p><p class="text-sm text-gray-700">${taskDetail(t)}</p>${t.reason ? `<p class="text-xs text-gray-600 mt-0.5">${esc(t.reason)}</p>` : ''}${t.status === 'done' ? `<p class="text-xs text-green-800 mt-0.5">${L('Fait le', 'Done on')} ${fmtDate(t.done_on)}${t.done_quantity != null ? ` : ${fmt(t.done_quantity, 3)} ${esc(t.unit)}` : ''} ${esc(t.done_notes ?? '')}</p>` : ''}${openTask ? t.warnings.map((w) => `<p class="text-xs text-amber-900 mt-0.5"><i class="fas fa-triangle-exclamation"></i> ${msg(w)}</p>`).join('') : ''}</div>
    ${actions && openTask ? `<div class="no-print flex gap-1.5 items-start flex-wrap">${app.canEdit && t.status === 'proposed' ? b('approved', L('Approuver', 'Approve'), t.kind === 'treatment' ? 'btn' : 'btn-2') : ''}${canDo ? b('done', L('Fait', 'Done'), 'btn') : ''}${app.canEdit ? b('skipped', L('Non fait', 'Skip')) : ''}</div>` : ''}</li>`;
}
const STATE: Record<string, [string, string]> = { healthy: [L('Plante saine', 'Healthy plant'), 'bg-green-100 text-green-900'], mild: [L('Atteinte légère', 'Mild damage'), 'bg-amber-100 text-amber-900'], moderate: [L('Atteinte moyenne', 'Moderate damage'), 'bg-orange-100 text-orange-900'], severe: [L('Atteinte sévère', 'Severe damage'), 'bg-red-100 text-red-900'], unknown: [L('État non déterminé', 'Condition undetermined'), 'bg-gray-200 text-gray-800'] };
const GROWTH: Record<string, string> = { ahead: L('en avance', 'ahead'), on_track: L('croissance normale', 'on track'), behind: L('en retard', 'behind'), unknown: '' };
const CONF: Record<string, string> = { high: L('confiance élevée', 'high confidence'), medium: L('confiance moyenne', 'medium confidence'), low: L('confiance faible', 'low confidence') };
const MEASURE: Record<string, [string, string]> = { height_cm: [L('Hauteur', 'Height'), 'cm'], stem_mm: [L('Tige', 'Stem'), 'mm'], leaves: [L('Feuilles', 'Leaves'), ''], fruits: [L('Fruits', 'Fruits'), ''], inspected: [L('Plants inspectés', 'Plants inspected'), ''], affected: [L('Plants touchés', 'Plants affected'), ''] };
const measures = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${MEASURE[k]?.[0] ?? k} ${fmt(v)} ${MEASURE[k]?.[1] ?? ''}`.trim()).join(' · ');
function checkCard(c: Check, actions = true): string {
  const a = c.result, st = a ? STATE[a.state] : null;
  return `<section class="card card-flow p-5 space-y-4"><div class="flex flex-wrap items-center gap-2"><h3 class="font-bold mr-auto">${L('Contrôle du', 'Check of')} ${fmtDate(c.day)}</h3>${st ? `<span class="text-xs font-medium px-2 py-0.5 rounded-full ${st[1]}">${st[0]}</span>` : ''}${badge(c.status)}</div>
    ${c.photos.length ? `<div class="flex gap-2 overflow-x-auto print:flex-wrap">${c.photos.map((p) => `<img data-photo="${esc(p)}" alt="${L('Photo de la plante', 'Plant photo')}" class="h-40 print:max-w-full rounded-lg bg-gray-100"/>`).join('')}</div>` : ''}
    ${Object.keys(c.measures).length ? `<p class="text-sm">${esc(measures(c.measures))}</p>` : ''}${c.notes ? `<p class="text-sm text-gray-700 whitespace-pre-line">${esc(c.notes)}</p>` : ''}
    ${c.engineer_view ? note(`<b>${L('Avis de l’ingénieur :', 'Engineer’s view:')}</b> ${esc(c.engineer_view)}`, 'bg-blue-50 text-blue-900') : ''}
    ${a ? `<p class="text-sm">${esc(a.summary)} ${a.stage_seen || GROWTH[a.growth] ? `<span class="text-gray-600">(${[a.stage_seen, GROWTH[a.growth]].filter(Boolean).map(esc).join(', ')})</span>` : ''}</p>
      ${a.answer ? note(`<b>${L('Réponse :', 'Answer:')}</b> ${esc(a.answer)}`, 'bg-gray-50 text-gray-900') : ''}
      ${a.photo_quality === 'insufficient' || !a.is_plant && a.photo_quality !== 'none' ? note(L('Photos insuffisantes : aucune correction n’est appliquée.', 'Photos not good enough: no correction is applied.')) : ''}
      ${a.observations.length ? `<div><h4 class="text-sm font-semibold mb-1">${L('Observé', 'Observed')}</h4>${list2(a.observations.map(esc))}</div>` : ''}
      ${a.causes.length ? `<div><h4 class="text-sm font-semibold mb-1">${L('Causes possibles', 'Possible causes')}</h4>${list2(a.causes.map((x) => `<b>${esc(x.name)}</b> (${CONF[x.confidence]}). ${esc(x.evidence)}${x.confirm_by ? ` <span class="text-gray-600">${L('Pour confirmer :', 'To confirm:')} ${esc(x.confirm_by)}</span>` : ''}`))}</div>` : ''}
      ${c.blocked.length ? note(`<b>${L('Traitements refusés par le contrôle de l’étiquette', 'Treatments refused by the label check')}</b>${list2(c.blocked.map((b) => `${esc(b.product)} (${esc(b.target)}) : ${b.reasons.map(msg).join(' ')}`))}`, 'bg-red-50 text-red-900') : ''}
      ${actions && (a.photo_advice || a.missing_data.length) ? `<div><h4 class="text-sm font-semibold mb-1">${L('Pour demain', 'For tomorrow')}</h4>${list2([a.photo_advice, ...a.missing_data].filter(Boolean).map(esc))}</div>` : ''}` : ''}
    ${actions && !['confirmed', 'corrected'].includes(c.status) ? `<div class="no-print flex flex-wrap gap-2 pt-3 border-t border-gray-100">${app.canCollect ? `<button class="${a ? 'btn-2' : 'btn'}" data-check="assess" data-id="${c.id}" ${app.me.ai_ready ? '' : 'disabled'}><i class="fas fa-wand-magic-sparkles"></i>${a ? L('Refaire l’analyse', 'Analyse again') : L('Analyser', 'Analyse')}</button>` : ''}${a && app.canEdit ? `<button class="btn" data-check="confirmed" data-id="${c.id}"><i class="fas fa-check"></i>${L('Confirmer', 'Confirm')}</button>` : ''}${app.canEdit ? `<button class="btn-2" data-check="corrected" data-id="${c.id}"><i class="fas fa-pen"></i>${L('Corriger', 'Correct')}</button>` : ''}</div>` : ''}</section>`;
}
function todayTab() {
  const x = d!, day = x.tasks.filter((t) => t.due_on === x.day), late = x.tasks.filter((t) => t.due_on < x.day && t.status === 'approved'), checks = x.checkins.filter((c) => c.day === x.day), future = x.day > today();
  $('tab-today').innerHTML = `${needTiles(x)}
    ${x.water.notes.length || x.notes.length ? note(list2([...x.water.notes, ...x.notes].map(msg)), 'bg-gray-50 text-gray-800 border border-gray-200') : ''}
    ${x.alerts.length ? `<section class="card p-5"><h3 class="card-title">${L('Alertes', 'Alerts')}</h3><ul class="space-y-2">${x.alerts.map((a) => `<li class="text-sm"><b class="${a.severity === 'high' ? 'text-red-700' : ''}">${esc(a[lang])}</b><br><span class="text-gray-600">${esc(lang === 'fr' ? a.detailFr : a.detailEn)}</span></li>`).join('')}</ul></section>` : ''}
    <div class="grid xl:grid-cols-2 gap-6 items-start"><div class="space-y-6">
      <section class="card p-5"><div class="flex flex-wrap items-center gap-2 mb-2"><h3 class="font-bold mr-auto">${L('À faire', 'To do')}</h3>${app.canEdit ? `<button class="btn-2" data-do="program"><i class="fas fa-calculator"></i>${L('Calculer le programme', 'Calculate the program')}</button><button class="btn-2" data-do="treatment"><i class="fas fa-spray-can"></i>${L('Traitement', 'Treatment')}</button><button class="btn-2" data-do="note"><i class="fas fa-plus"></i>${L('Tâche', 'Task')}</button>` : ''}</div>
        ${late.length ? `<p class="text-xs font-semibold text-red-700 mt-3">${L('En retard', 'Overdue')}</p><ul class="divide-y divide-gray-100">${late.map((t) => taskRow(t)).join('')}</ul>` : ''}
        ${day.length ? `<ul class="divide-y divide-gray-100">${day.map((t) => taskRow(t)).join('')}</ul>` : `<p class="text-sm text-gray-600">${L('Aucune tâche pour ce jour. « Calculer le programme » prépare l’arrosage et la fertilisation.', 'No task for this day. "Calculate the program" prepares irrigation and fertilizer.')}</p>`}</section></div>
      <div class="space-y-6">${app.canCollect && !future ? `<section class="card p-5"><h3 class="card-title">${L('Contrôle du jour', 'Daily check')}</h3><form id="ck" class="space-y-4">
        <div class="flex gap-2"><label class="btn cursor-pointer flex-1"><i class="fas fa-camera"></i>${L('Photo', 'Photo')}<input id="ck-cam" type="file" accept="image/*" capture="environment" class="sr-only"/></label><label class="btn-2 cursor-pointer flex-1"><i class="fas fa-images"></i>${L('Galerie', 'Gallery')}<input id="ck-files" type="file" accept="image/*" multiple class="sr-only"/></label></div><div id="ck-thumbs" class="grid grid-cols-4 gap-2"></div>
        <p class="text-xs text-gray-600">${L('1 à 4 photos : la plante entière, une feuille dessus et dessous, puis l’organe touché. Gardez le même angle chaque jour.', '1 to 4 photos: the whole plant, a leaf from above and below, then the affected organ. Keep the same angle every day.')}</p>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">${Object.entries(MEASURE).map(([k, [l, u]]) => `<div><label class="label" for="ck-${k}">${l}${u ? ` (${u})` : ''}</label><input id="ck-${k}" class="input" inputmode="decimal"/></div>`).join('')}</div>
        <div><label class="label" for="ck-notes">${L('Remarque ou question', 'Note or question')}</label><textarea id="ck-notes" class="input" rows="2" maxlength="2000"></textarea></div>
        <button id="ck-go" class="btn w-full"><i class="fas fa-wand-magic-sparkles"></i>${app.me.ai_ready ? L('Enregistrer et analyser', 'Save and analyse') : L('Enregistrer', 'Save')}</button>
        <p class="text-xs text-gray-600">${L('Les photos et les données de la parcelle sont envoyées à un service d’IA (Anthropic). Les quantités sont calculées par le logiciel ; un ingénieur les approuve avant application.', 'Photos and plot data are sent to an AI service (Anthropic). Quantities are calculated by the software; an engineer approves them before use.')}</p></form></section>` : ''}
      ${checks.map((c) => checkCard(c)).join('')}</div></div>`;
  thumbs();
}
const thumbs = () => { const t = document.getElementById('ck-thumbs'); if (t) t.innerHTML = photos.map((f, i) => `<button type="button" data-rm="${i}" class="relative" aria-label="${L('Retirer la photo', 'Remove photo')} ${i + 1}"><img src="${URL.createObjectURL(f)}" alt="" class="w-full aspect-square object-cover rounded-lg"/><span class="absolute top-1 right-1 bg-black/60 text-white rounded-full w-5 h-5 text-xs leading-5">×</span></button>`).join(''); };
async function analyse(id: string) { await api('assess', { method: 'POST', body: { checkin_id: id, lang } }); toast(L('Analyse terminée : vérifiez et approuvez les tâches.', 'Analysis done: check and approve the tasks.')); }

// ── Plan ──────────────────────────────────────────────────────────────────
const CSV = (rows: (string | number | null)[][]) => '﻿' + rows.map((r) => r.map((v) => (typeof v === 'number' ? (lang === 'fr' ? String(v).replace('.', ',') : String(v)) : /[;"\n]/.test(v ?? '') ? `"${v!.replace(/"/g, '""')}"` : v ?? '')).join(';')).join('\r\n');
function planTab() {
  const x = d!, s = x.setup, el = ELEMENTS.filter((e) => s.rates[e] != null), sum = (f: (r: PlanRow) => number | null) => (x.plan.some((r) => f(r) != null) ? x.plan.reduce((a, r) => a + (f(r) ?? 0), 0) : null);
  const cols = `<th>${L('Période', 'Period')}</th><th class="num">${L('Jours', 'Days')}</th><th class="num">Kc</th><th class="num">ET0 mm/${L('j', 'd')}</th><th class="num">ETc mm</th><th class="num">${L('Pluie', 'Rain')} mm</th><th class="num">${L('Eau', 'Water')} m³</th><th class="num">L/plant/${L('j', 'd')}</th>${el.map((e) => `<th class="num">${ELEMENT_LABEL[e]} kg</th>`).join('')}${el.map((e) => `<th class="num">${ELEMENT_LABEL[e]} g/plant/${L('j', 'd')}</th>`).join('')}`;
  $('tab-plan').innerHTML = `<div class="grid grid-cols-2 xl:grid-cols-4 print:grid-cols-4 gap-4 print:gap-2">${tile(L('Eau, saison entière', 'Water, whole season'), sum((r) => r.m3) == null ? '–' : `${fmt(sum((r) => r.m3), 0)} m³`, L('à partir des moyennes mensuelles', 'from monthly means'))}${el.slice(0, 3).map((e) => tile(`${ELEMENT_LABEL[e]} ${L('à apporter', 'to supply')}`, `${fmt(sum((r) => r.kg[e]), 1)} kg`, `${fmt(s.rates[e], 0)} kg/ha`)).join('')}</div>
    <section class="card p-5"><div class="flex flex-wrap items-center gap-2 mb-3"><h3 class="font-bold mr-auto">${s.stages ? L('Besoins par stade', 'Needs by growth stage') : L('Besoins de l’année', 'Needs of the year')}</h3><button class="no-print btn-2" data-do="csv"><i class="fas fa-download"></i>${L('Plan hebdomadaire (CSV)', 'Weekly plan (CSV)')}</button></div><div class="overflow-x-auto"><table class="tbl"><thead><tr><th>${s.stages ? L('Stade', 'Stage') : L('Mois', 'Month')}</th>${cols}</tr></thead><tbody>${x.plan.map((r) => `<tr class="${x.day >= r.from && x.day <= r.to ? 'bg-green-50 font-semibold' : ''}"><td>${esc(STAGE_OF(r.key))}</td><td class="whitespace-nowrap">${fmtDate(r.from)} – ${fmtDate(r.to)}</td><td class="num">${r.days}</td><td class="num">${fmt(r.kc, 2)}</td><td class="num">${fmt(r.et0, 2)}</td><td class="num">${fmt(r.etcMm, 0)}</td><td class="num">${fmt(r.rainMm, 0)}</td><td class="num">${fmt(r.m3, 1)}</td><td class="num">${fmt(r.lPerPlantDay, 2)}</td>${el.map((e) => `<td class="num">${fmt(r.kg[e], 2)}</td>`).join('')}${el.map((e) => `<td class="num">${fmt(r.gPerPlantDay[e], 3)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>
    <div class="grid lg:grid-cols-2 gap-6"><section class="card p-5"><h3 class="card-title">${L('Eau par semaine', 'Water per week')}</h3><div id="pc-w"></div></section><section class="card p-5"><h3 class="card-title">${L('Nutriments par plant et par jour', 'Nutrients per plant per day')}</h3><div id="pc-n"></div></section></div>
    <section class="card p-5"><h3 class="card-title">${L('Comment c’est calculé', 'How it is calculated')}</h3>${list2([
      L(`Eau : ET0 de Penman-Monteith (FAO-56) × Kc de la culture${s.et_factor !== 1 ? ` × ${fmt(s.et_factor, 2)} sous abri` : ''}, efficacité ${fmt(s.efficiency, 0)} %${s.leaching ? `, lessivage ${fmt(100 * s.leaching, 1)} %` : ''}${s.drain ? `, drainage ${fmt(s.drain, 0)} %` : ''}. Climat moyen ${x.cycle.plan?.normals?.years ?? '–'} (NASA POWER) ; chaque jour, le relevé du site le remplace.`, `Water: Penman-Monteith ET0 (FAO-56) × crop Kc${s.et_factor !== 1 ? ` × ${fmt(s.et_factor, 2)} under cover` : ''}, efficiency ${fmt(s.efficiency, 0)}%${s.leaching ? `, leaching ${fmt(100 * s.leaching, 1)}%` : ''}${s.drain ? `, drain ${fmt(s.drain, 0)}%` : ''}. Mean climate ${x.cycle.plan?.normals?.years ?? '–'} (NASA POWER); each day, the site reading replaces it.`),
      s.source ? `${L('Nutriments, source :', 'Nutrients, source:')} ${esc(s.source.source)}.${s.source.generic ? ` <b>${L('Valeur générale pour les légumes, non mesurée sur cette espèce : confirmez-la ou saisissez la vôtre.', 'General value for vegetables, not measured on this species: confirm it or enter your own.')}</b>` : ''}${s.source.basis === 'harvest' ? ` <b>${L('Seuls les éléments exportés par la récolte sont comptés : ajoutez les besoins de croissance des arbres dans les réglages.', 'Only nutrients removed by the harvest are counted: add the growth needs of the trees in the settings.')}</b>` : ''}` : L('Nutriments : saisissez les besoins dans les réglages, aucune référence fiable pour cette culture.', 'Nutrients: enter the needs in the settings, no reliable reference for this crop.'),
      L('Les apports du sol, de l’eau et du fumier se déduisent dans les réglages, d’après vos analyses.', 'Supplies from soil, water and manure are deducted in the settings, from your analyses.')])}</section>`;
  const pt = (f: (r: PlanRow) => number | null): [number, number][] => x.weeks.filter((r) => f(r) != null).map((r) => [Date.parse(r.from), f(r)!]);
  lineChart($('pc-w'), [{ name: L('Eau', 'Water'), points: pt((r) => (r.m3 == null ? null : (r.m3 * 7) / r.days)) }], { label: L('Eau par semaine', 'Water per week'), unit: 'm³', zero: true, xFormat: shortDay });
  lineChart($('pc-n'), el.map((e) => ({ name: ELEMENT_LABEL[e], points: pt((r) => r.gPerPlantDay[e]) })), { label: L('Nutriments par plant et par jour', 'Nutrients per plant per day'), unit: 'g', zero: true, xFormat: shortDay });
}
function planCsv() {
  const x = d!, rd = (v: number | null) => (v == null ? null : Number(v.toFixed(4)));
  download(`plan-${x.plot.code}-${x.cycle.crop}.csv`, CSV([[L('semaine', 'week'), L('du', 'from'), L('au', 'to'), 'Kc', 'ETc mm', L('pluie mm', 'rain mm'), L('eau m3', 'water m3'), L('L/plant/jour', 'L/plant/day'), ...ELEMENTS.map((e) => `${e.toUpperCase()} kg`), ...ELEMENTS.map((e) => `${e.toUpperCase()} g/plant/${L('jour', 'day')}`)],
    ...x.weeks.map((r) => [r.key, r.from, r.to, rd(r.kc), rd(r.etcMm), rd(r.rainMm), rd(r.m3), rd(r.lPerPlantDay), ...ELEMENTS.map((e) => rd(r.kg[e])), ...ELEMENTS.map((e) => rd(r.gPerPlantDay[e]))])]), 'text/csv;charset=utf-8');
}

// ── Inputs: products and stock ────────────────────────────────────────────
const PKIND: Record<string, { fr: string; en: string }> = { fertilizer: { fr: 'Engrais', en: 'Fertilizer' }, amendment: { fr: 'Amendement', en: 'Amendment' }, phyto: { fr: 'Phytosanitaire', en: 'Crop protection' }, biocontrol: { fr: 'Biocontrôle', en: 'Biocontrol' }, biostimulant: { fr: 'Biostimulant', en: 'Biostimulant' }, other: { fr: 'Autre', en: 'Other' } };
const REASON: Record<string, { fr: string; en: string }> = { purchase: { fr: 'Achat / entrée', en: 'Purchase / in' }, transfer: { fr: 'Transfert', en: 'Transfer' }, loss: { fr: 'Perte', en: 'Loss' }, correction: { fr: 'Correction d’inventaire', en: 'Stock correction' } };
const num = (key: string, label: string, help?: string): FormField => ({ key, label, type: 'number', help });
const yes: Opt[] = [['no', L('Non', 'No')], ['yes', L('Oui', 'Yes')]];
const productFields = (): FormField[] => [
  { key: 'name', label: L('Nom commercial', 'Trade name'), required: true }, { key: 'kind', label: L('Type', 'Type'), type: 'select', options: entries(PKIND) }, { key: 'unit', label: L('Unité', 'Unit'), type: 'select', options: [['kg', 'kg'], ['L', 'L']] }, num('density', L('Densité (kg/L, si liquide)', 'Density (kg/L, if liquid)')),
  ...ELEMENTS.map((e) => num(e, `${ELEMENT_LABEL[e]} (%)`)), num('price', L('Prix par kg ou L (FCFA)', 'Price per kg or L (FCFA)')),
  { key: 'active', label: L('Matière active', 'Active ingredient') }, { key: 'moa_group', label: L('Mode d’action (FRAC / IRAC)', 'Mode of action (FRAC / IRAC)') }, { key: 'registration', label: L('N° d’homologation', 'Registration no.') }, { key: 'targets', label: L('Cibles de l’étiquette', 'Label targets') },
  num('dose_min', L('Dose minimale', 'Minimum dose')), num('dose_max', L('Dose maximale', 'Maximum dose')), { key: 'dose_unit', label: L('Unité de dose', 'Dose unit'), type: 'select', options: [['', '–'], ...DOSE_UNITS.map((u): Opt => [u, u])] }, num('spray_l_ha', L('Bouillie (L/ha)', 'Spray volume (L/ha)')),
  num('phi_days', L('Délai avant récolte (jours)', 'Pre-harvest interval (days)')), num('reentry_h', L('Délai de rentrée (heures)', 'Re-entry interval (hours)')), num('max_applications', L('Applications maximum', 'Maximum applications')), num('min_interval_days', L('Intervalle minimal (jours)', 'Minimum interval (days)')),
  { key: 'label_checked', label: L('Étiquette vérifiée', 'Label checked'), type: 'select', options: yes, help: L('Obligatoire avant tout traitement.', 'Required before any treatment.') }, { key: 'active_status', label: L('Utilisable', 'In use'), type: 'select', options: yes }, { key: 'notes', label: L('Remarques', 'Notes'), type: 'textarea' },
];
function productDialog(p?: Product) {
  const v: Record<string, any> = p ? { ...p, label_checked: p.label_checked ? 'yes' : 'no', active_status: p.active_status ? 'yes' : 'no' } : { kind: 'fertilizer', unit: 'kg', label_checked: 'no', active_status: 'yes' };
  formDialog(p ? L('Modifier le produit', 'Edit product') : L('Nouveau produit', 'New product'), productFields(), v, async (o) => {
    if (o.dose_min != null && o.dose_max != null && o.dose_min > o.dose_max) throw new Error(L('La dose minimale dépasse la dose maximale.', 'The minimum dose exceeds the maximum dose.'));
    const crops = [...document.querySelectorAll<HTMLInputElement>('dialog [name=label-crop]:checked')].map((i) => i.value);
    if (o.label_checked === 'yes' && ['phyto', 'biocontrol', 'biostimulant'].includes(o.kind) && (!crops.length || o.dose_max == null && o.dose_min == null || !o.dose_unit || o.phi_days == null)) throw new Error(L('Pour une étiquette vérifiée, indiquez cultures, dose, unité et délai avant récolte.', 'For a checked label, enter crops, dose, unit and pre-harvest interval.'));
    const body = { ...o, crops, dose_unit: o.dose_unit || null, label_checked: o.label_checked === 'yes', active_status: o.active_status === 'yes' };
    await api('products', p ? { method: 'PUT', body: { id: p.id, ...body } } : { method: 'POST', body }); await load();
  });
  // Crops named on the label: one tick box each.
  document.querySelector('dialog:last-of-type #fd-targets')?.parentElement?.insertAdjacentHTML('afterend', `<fieldset class="sm:col-span-2"><legend class="label">${L('Cultures de l’étiquette', 'Crops on the label')}</legend><div class="flex flex-wrap gap-x-4 gap-y-1 text-sm">${CROPS.map((c) => `<label class="inline-flex items-center gap-1.5"><input type="checkbox" name="label-crop" value="${c.id}" ${p?.crops.includes(c.id) ? 'checked' : ''}/>${esc(pick(c))}</label>`).join('')}</div></fieldset>`);
}
function inputsTab() {
  const x = d!, cost = x.inputs.every((i) => i.cost != null) && x.inputs.length ? x.inputs.reduce((a, i) => a + i.cost!, 0) : null, name = (id: string) => x.products.find((p) => p.id === id);
  $('tab-inputs').innerHTML = `<section class="card p-5"><div class="flex flex-wrap gap-2 items-center mb-3"><h3 class="font-bold mr-auto">${L('Produits et stock du projet', 'Products and project stock')}</h3>${app.canEdit ? `<button class="btn" data-do="product"><i class="fas fa-plus"></i>${L('Produit', 'Product')}</button>` : ''}</div>
    ${x.products.length ? `<div class="overflow-x-auto"><table class="tbl"><thead><tr><th>${L('Produit', 'Product')}</th><th>${L('Composition / matière active', 'Composition / active')}</th><th>${L('Dose étiquette', 'Label dose')}</th><th class="num">${L('Délai récolte', 'PHI')}</th><th class="num">Stock</th><th></th></tr></thead><tbody>${x.products.map((p) => { const st = x.stock[p.id]; return `<tr class="${p.active_status ? '' : 'opacity-60'}"><td><b>${esc(p.name)}</b><br><span class="text-xs text-gray-600">${esc(pick(PKIND[p.kind]))}</span></td><td class="text-sm">${ELEMENTS.filter((e) => p[e]).map((e) => `${ELEMENT_LABEL[e]} ${fmt(p[e])} %`).join(' · ')} ${esc(p.active ?? '')}</td><td class="text-sm">${p.dose_unit ? `${[p.dose_min, p.dose_max].filter((v) => v != null).map((v) => fmt(v, 3)).join(' – ')} ${esc(p.dose_unit)}<br><span class="text-xs ${p.label_checked ? 'text-green-800' : 'text-amber-900'}">${p.label_checked ? L('vérifiée', 'checked') : L('à vérifier', 'to check')}</span>` : '–'}</td><td class="num">${p.phi_days == null ? '–' : `${p.phi_days} ${L('j', 'd')}`}</td><td class="num ${st != null && st <= 0 ? 'text-red-700 font-semibold' : ''}">${st == null ? '–' : `${fmt(st, 3)} ${p.unit}`}</td><td class="whitespace-nowrap text-right">${app.canEdit ? `<button class="icon-btn" data-do="stock" data-id="${p.id}" title="${L('Mouvement de stock', 'Stock movement')}" aria-label="${L('Mouvement de stock', 'Stock movement')}"><i class="fas fa-boxes-stacked"></i></button><button class="icon-btn" data-do="product" data-id="${p.id}" title="${L('Modifier', 'Edit')}" aria-label="${L('Modifier', 'Edit')}"><i class="fas fa-pen"></i></button><button class="icon-btn" data-do="del-product" data-id="${p.id}" title="${L('Supprimer', 'Delete')}" aria-label="${L('Supprimer', 'Delete')}"><i class="fas fa-trash"></i></button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : `<p class="text-sm text-gray-700">${L('Aucun produit. Ajoutez vos engrais et vos produits phytosanitaires avec les valeurs de leur étiquette : le logiciel calcule ensuite les quantités exactes.', 'No product. Add your fertilizers and crop protection products with their label values: the software then calculates exact quantities.')}</p>`}</section>
    <section class="card p-5"><h3 class="card-title">${L('Consommation de la plantation', 'Used on this planting')}</h3>${x.inputs.length ? `<table class="tbl"><thead><tr><th>${L('Produit', 'Product')}</th><th class="num">${L('Quantité', 'Quantity')}</th><th class="num">${L('Coût', 'Cost')} (FCFA)</th></tr></thead><tbody>${x.inputs.map((i) => `<tr><td>${esc(name(i.product_id)?.name)}</td><td class="num">${fmt(i.quantity, 3)} ${esc(name(i.product_id)?.unit)}</td><td class="num">${fmt(i.cost, 0)}</td></tr>`).join('')}${cost != null ? `<tr class="font-semibold"><td>Total</td><td></td><td class="num">${fmt(cost, 0)}</td></tr>` : ''}</tbody></table>` : `<p class="text-sm text-gray-600">${L('Rien encore. Les tâches marquées « Fait » s’ajoutent ici et sortent du stock.', 'Nothing yet. Tasks marked "Done" are added here and leave the stock.')}</p>`}</section>
    <section class="card p-5"><h3 class="card-title">${L('Éléments apportés depuis la plantation', 'Nutrients supplied since planting')}</h3><div class="overflow-x-auto"><table class="tbl"><thead><tr><th></th>${ELEMENTS.map((e) => `<th class="num">${ELEMENT_LABEL[e]} (kg)</th>`).join('')}</tr></thead><tbody><tr><td>${L('Prévu à ce jour', 'Planned to date')}</td>${ELEMENTS.map((e) => `<td class="num">${fmt(x.nutrients.planned[e], 2)}</td>`).join('')}</tr><tr><td>${L('Apporté', 'Supplied')}</td>${ELEMENTS.map((e) => `<td class="num">${fmt(x.nutrients.applied[e], 2)}</td>`).join('')}</tr></tbody></table></div></section>`;
}

// ── Daily report ──────────────────────────────────────────────────────────
function reportTab() {
  const x = d!, checks = x.checkins.filter((c) => c.day === x.day), last = checks[0] ?? null, done = x.tasks.filter((t) => t.done_on === x.day), open = x.tasks.filter((t) => ['proposed', 'approved'].includes(t.status) && (t.due_on === x.day || (t.due_on < x.day && t.status === 'approved'))), s = x.season;
  const evolution = [...x.checkins].reverse().filter((c) => c.photos.length), growth = x.checkins.filter((c) => c.measures.height_cm != null);
  $('tab-report').innerHTML = `<div class="no-print flex justify-end"><button class="btn" data-do="print"><i class="fas fa-print"></i>${L('Imprimer / PDF', 'Print / PDF')}</button></div>
    <section class="card p-5 flex items-start justify-between gap-4"><div><p class="text-sm text-gray-600">${L('Rapport journalier', 'Daily report')}</p><h2 class="text-2xl font-bold">${fmtDate(x.day)}</h2><p class="text-sm mt-2">${last?.engineer_view ? esc(last.engineer_view) : last?.result ? esc(last.result.summary) : L('Aucun contrôle analysé ce jour.', 'No analysed check on this day.')}</p>${last?.result && !['confirmed', 'corrected'].includes(last.status) ? `<p class="text-xs text-amber-900 mt-1">${L('Analyse de l’IA non encore validée par l’ingénieur.', 'AI analysis not yet reviewed by the engineer.')}</p>` : ''}</div><img src="/logo.png" alt="Arbre Bio Africa" class="h-14"/></section>
    ${needTiles(x)}
    <div class="grid grid-cols-2 xl:grid-cols-4 print:grid-cols-4 gap-4 print:gap-2">${tile(L('Récolte cumulée', 'Harvest to date'), s.harvestKg ? `${fmt(s.harvestKg, 0)} kg` : '–', s.yieldTha != null ? `${fmt(s.yieldTha, 2)} t/ha` : '')}${tile(L('Objectif', 'Target'), x.cycle.target_yield ? `${fmt(x.cycle.target_yield)} t/ha` : '–', s.gap ? `${fmt(s.gap.attainment, 1)} % ${L('atteint', 'reached')}` : '')}${tile(L('Eau apportée', 'Water applied'), s.waterM3 ? `${fmt(s.waterM3, 1)} m³` : '–', s.waterMm != null ? `${fmt(s.waterMm, 0)} mm` : '')}${tile(L('N apporté', 'N supplied'), `${fmt(x.nutrients.applied.n, 2)} kg`, x.nutrients.planned.n != null ? `${L('prévu', 'planned')} ${fmt(x.nutrients.planned.n, 2)} kg` : '')}</div>
    ${checks.map((c) => checkCard(c, false)).join('')}
    <div class="grid lg:grid-cols-2 gap-6 items-start"><section class="card p-5"><h3 class="card-title">${L('Réalisé', 'Done')}</h3>${done.length ? `<ul class="divide-y divide-gray-100">${done.map((t) => taskRow(t, false)).join('')}</ul>` : `<p class="text-sm text-gray-600">${L('Aucune tâche terminée ce jour.', 'No task completed on this day.')}</p>`}</section>
    <section class="card p-5"><h3 class="card-title">${L('Reste à faire', 'Still to do')}</h3>${open.length ? `<ul class="divide-y divide-gray-100">${open.map((t) => taskRow(t, false)).join('')}</ul>` : `<p class="text-sm text-gray-600">${L('Rien en attente.', 'Nothing pending.')}</p>`}</section></div>
    ${x.alerts.length ? `<section class="card p-5"><h3 class="card-title">${L('Alertes', 'Alerts')}</h3>${list2(x.alerts.map((a) => `<b>${esc(a[lang])}</b> ${esc(lang === 'fr' ? a.detailFr : a.detailEn)}`))}</section>` : ''}
    ${new Set(growth.map((c) => c.day)).size > 1 ? `<section class="card p-5"><h3 class="card-title">${L('Hauteur des plants', 'Plant height')}</h3><div id="rc-h"></div></section>` : ''}
    ${evolution.length ? `<section class="card p-5"><h3 class="card-title">${L('Évolution en photos', 'Progress in photos')}</h3><div class="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-8 gap-3">${evolution.slice(-16).map((c) => `<figure><img data-photo="${esc(c.photos[0])}" alt="" class="w-full aspect-square object-cover rounded-lg bg-gray-100"/><figcaption class="text-xs text-gray-600 mt-1">${fmtDate(c.day)}</figcaption></figure>`).join('')}</div></section>` : ''}`;
  const h = document.getElementById('rc-h'); if (h) lineChart(h, [{ name: L('Hauteur', 'Height'), points: growth.map((c) => [Date.parse(c.day), c.measures.height_cm]) }], { label: L('Hauteur des plants', 'Plant height'), unit: 'cm', zero: true, xFormat: shortDay });
}

// ── Planting form and settings ────────────────────────────────────────────
const IRR: Opt[] = [['', '–'], ['drip', L('Goutte-à-goutte', 'Drip')], ['micro', L('Micro-aspersion', 'Micro-sprinkler')], ['sprinkler', L('Aspersion', 'Sprinkler')], ['pivot', 'Pivot'], ['surface', L('Gravitaire', 'Surface')], ['none', L('Pluvial', 'Rainfed')]];
function plantingDialog(c?: Data['cycle'], p?: Plot) {
  const fields: FormField[] = [
    ...(c ? [] : [{ key: 'plot_id', label: L('Parcelle', 'Plot'), type: 'select' as const, required: true, wide: true, options: app.plots.map((x): Opt => [x.id, `${app.project(x.project_id)?.name ?? ''} · ${x.name}`]) }]),
    { key: 'crop', label: L('Culture', 'Crop'), type: 'select', required: true, options: CROPS.map((x): Opt => [x.id, pick(x)]) }, { key: 'variety', label: L('Variété', 'Variety') },
    { key: 'planted_on', label: L('Date de plantation (prévue ou réelle)', 'Planting date (planned or actual)'), type: 'date', required: true }, { key: 'harvest_from', label: L('Première récolte prévue', 'Planned first harvest'), type: 'date' },
    num('area_m2', L('Superficie (m²)', 'Area (m²)')), num('plant_count', L('Nombre de plants', 'Number of plants'), L('Vide : calculé avec les écartements.', 'Blank: calculated from spacing.')), num('row_spacing_m', L('Écart entre lignes (m)', 'Row spacing (m)')), num('plant_spacing_m', L('Écart entre plants (m)', 'Plant spacing (m)')),
    num('lat', 'Latitude'), num('lon', 'Longitude'), { key: 'system', label: L('Système', 'System'), type: 'select', options: entries(SYSTEMS) }, { key: 'soil', label: L('Texture du sol', 'Soil texture'), type: 'select', options: [['', '–'], ...entries(SOIL_WATER)] },
    { key: 'irrigation', label: L('Irrigation', 'Irrigation'), type: 'select', options: IRR }, num('target_yield', L('Objectif de rendement (t/ha)', 'Target yield (t/ha)')), num('emitter_lh', L('Débit d’un goutteur (L/h)', 'Emitter flow (L/h)')), num('emitters_per_plant', L('Goutteurs par plant', 'Emitters per plant')), num('water_ec', L('EC de l’eau (dS/m)', 'Water EC (dS/m)')),
    ...(c ? [{ key: 'ended_on', label: L('Fin de culture', 'End of crop'), type: 'date' as const }] : []), { key: 'notes', label: L('Remarques', 'Notes'), type: 'textarea' },
  ];
  const first = p ?? app.plots[0], plotValues = (x: Plot) => ({ area_m2: x.area_m2, lat: x.lat, lon: x.lon, system: x.system, soil: x.soil ?? '', irrigation: x.irrigation ?? '' });
  formDialog(c ? L('Modifier la plantation', 'Edit planting') : L('Nouvelle plantation', 'New planting'), fields, { planted_on: today(), crop: 'tomato', ...plotValues(first), ...(c ?? {}), ...(c?.plan ?? {}), plot_id: first.id }, async (v) => {
    const plot = p ?? app.plot(v.plot_id)!, plan: PlanSettings = { ...(c?.plan ?? {}) };
    if (v.ended_on && v.ended_on < v.planted_on) throw new Error(L('La fin doit suivre la plantation.', 'The end must follow planting.'));
    if (v.harvest_from && v.harvest_from < v.planted_on) throw new Error(L('La récolte doit suivre la plantation.', 'Harvest must follow planting.'));
    if ((v.lat == null) !== (v.lon == null)) throw new Error(L('Indiquez latitude et longitude.', 'Enter both latitude and longitude.'));
    for (const k of ['harvest_from', 'row_spacing_m', 'plant_spacing_m', 'emitter_lh', 'emitters_per_plant', 'water_ec'] as const) (plan as any)[k] = v[k];
    plan.plant_count = v.plant_count ?? (v.area_m2 && v.row_spacing_m && v.plant_spacing_m ? Math.round(v.area_m2 / (v.row_spacing_m * v.plant_spacing_m)) : null);
    const site = { area_m2: v.area_m2, lat: v.lat, lon: v.lon, system: v.system, soil: v.soil || null, irrigation: v.irrigation || null };
    if (Object.entries(site).some(([k, x]) => (plot as any)[k] !== x)) { const { row } = await api<{ row: Plot }>('plots', { method: 'PUT', body: { id: plot.id, ...site } }); Object.assign(app.plot(plot.id)!, row); }
    const body = { plot_id: plot.id, crop: v.crop, variety: v.variety, planted_on: v.planted_on, ended_on: v.ended_on ?? null, density_m2: plan.plant_count && v.area_m2 ? Number((plan.plant_count / v.area_m2).toFixed(5)) : null, target_yield: v.target_yield, notes: v.notes, plan };
    const { row } = await api<{ row: Cycle }>('cycles', c ? { method: 'PUT', body: { id: c.id, ...body } } : { method: 'POST', body });
    app.cycles.splice(0, app.cycles.length, ...app.cycles.filter((y) => y.id !== row.id), row);
    fillCycles(row.id); if (!c) document.querySelector<HTMLElement>('[data-tab=plan]')!.click(); await load();
  });
  // Choosing another plot loads what is already known about it.
  document.querySelector<HTMLSelectElement>('dialog:last-of-type #fd-plot_id')?.addEventListener('change', (e) => { const x = app.plot((e.target as HTMLSelectElement).value)!; for (const [k, v] of Object.entries(plotValues(x))) $<HTMLInputElement>(`fd-${k}`).value = v == null ? '' : typeof v === 'number' && lang === 'fr' ? String(v).replace('.', ',') : String(v); });
}
function settingsDialog() {
  const x = d!, c = x.cycle, s = c.plan ?? {}, crop = cropById(c.crop), keys = (g: string) => ELEMENTS.map((e) => [`${g}_${e}`, e] as const), stages = s.stages ?? crop?.stages;
  const fields: FormField[] = [
    ...(crop?.stages ? [0, 1, 2, 3].map((i) => num(`st${i}`, `${[STAGES.initial, STAGES.development, STAGES.mid, STAGES.late].map(pick)[i]} (${L('jours', 'days')})`)) : []),
    num('efficiency_pct', L('Efficacité de l’irrigation (%)', 'Irrigation efficiency (%)'), `${L('Par défaut', 'Default')} : ${fmt(x.setup.efficiency, 0)}`), num('fert_interval_days', L('Jours entre deux fertilisations', 'Days between fertilizer supplies'), `${L('Par défaut', 'Default')} : 7`),
    ...(x.plot.system !== 'open_field' ? [num('greenhouse_factor', L('Coefficient d’ET0 sous abri', 'ET0 factor under cover'), L('Par défaut 0,75. À ajuster selon la serre.', 'Default 0.75. Adjust to the greenhouse.'))] : []), ...(x.plot.system === 'soilless' ? [num('drain_pct', L('Drainage visé (%)', 'Target drain (%)'), `${L('Par défaut', 'Default')} : 25`)] : []),
    num('sprayer_l', L('Cuve du pulvérisateur (L)', 'Sprayer tank (L)')),
    ...keys('need').map(([k, e]) => num(k, `${L('Besoin total', 'Total need')} ${ELEMENT_LABEL[e]} (kg/ha)`, x.setup.uptake?.[e] != null ? `${L('Calculé', 'Calculated')} : ${fmt(x.setup.uptake[e], 1)}` : L('À saisir : aucune référence.', 'Enter it: no reference.'))),
    ...keys('credit').map(([k, e]) => num(k, `${L('Déjà fourni par le sol, l’eau, le fumier', 'Supplied by soil, water, manure')} ${ELEMENT_LABEL[e]} (kg/ha)`)),
    ...keys('use').map(([k, e]) => num(k, `${L('Part utilisée par la plante', 'Share used by the crop')} ${ELEMENT_LABEL[e]} (%)`)),
  ];
  const five = (o: Partial<MaybeAmounts> | null | undefined, g: string) => Object.fromEntries(ELEMENTS.map((e) => [`${g}_${e}`, o?.[e]]));
  formDialog(L('Réglages du calcul', 'Calculation settings'), fields, { ...s, ...five(s.need_kg_ha, 'need'), ...five(s.credit_kg_ha, 'credit'), ...five(s.use_pct, 'use'), ...Object.fromEntries((stages ?? []).map((v, i) => [`st${i}`, v])) }, async (v) => {
    const pickFive = (g: string) => { const o = Object.fromEntries(ELEMENTS.map((e) => [e, v[`${g}_${e}`]]).filter(([, y]) => y != null)); return Object.keys(o).length ? o : null; }, st = [0, 1, 2, 3].map((i) => v[`st${i}`]);
    if (crop?.stages && st.some((y) => y == null)) throw new Error(L('Indiquez les quatre stades.', 'Enter all four stages.'));
    const same = !crop?.stages || st.every((y, i) => y === crop.stages![i]);
    const plan = { ...s, stages: same ? null : st, need_kg_ha: pickFive('need'), credit_kg_ha: pickFive('credit'), use_pct: pickFive('use'), ...Object.fromEntries(['efficiency_pct', 'fert_interval_days', 'greenhouse_factor', 'drain_pct', 'sprayer_l'].filter((k) => k in v).map((k) => [k, v[k]])) };
    await api('cycles', { method: 'PUT', body: { id: c.id, plan } }); await load();
  });
}
document.getElementById('pl-new')?.addEventListener('click', () => (app.plots.length ? plantingDialog() : location.assign('/agronomy/projects/')));

// ── Actions ───────────────────────────────────────────────────────────────
const act = (body: Record<string, unknown>) => api<{ notes?: Message[] }>('task-action', { method: 'POST', body: { cycle_id: d!.cycle.id, day: d!.day, ...body } });
$('pl-main').addEventListener('click', async (e) => {
  const t = e.target as HTMLElement, b = t.closest<HTMLButtonElement>('[data-do]'), k = t.closest<HTMLButtonElement>('[data-task]'), c = t.closest<HTMLButtonElement>('[data-check]'), rm = t.closest<HTMLElement>('[data-rm]');
  if (rm) { photos.splice(Number(rm.dataset.rm), 1); thumbs(); }
  if (k) {
    const task = d!.tasks.find((x) => x.id === k.dataset.id)!, status = k.dataset.task!;
    if (status !== 'done') return void run(k, () => api('task-action', { method: 'PUT', body: { id: task.id, status } }));
    formDialog(taskTitle(task), [{ key: 'done_on', label: L('Fait le', 'Done on'), type: 'date', required: true }, ...(task.kind === 'action' ? [] : [{ ...num('done_quantity', `${L('Quantité réellement apportée', 'Quantity actually applied')} (${task.unit})`), required: true }]), { key: 'done_notes', label: L('Remarques', 'Notes'), type: 'textarea' }], { done_on: d!.day > today() ? today() : d!.day, done_quantity: task.quantity }, async (v) => { await api('task-action', { method: 'PUT', body: { id: task.id, status, ...v } }); await load(); });
  }
  if (c) {
    const id = c.dataset.id!, what = c.dataset.check!;
    if (what === 'assess') return void run(c, () => analyse(id));
    if (what === 'confirmed') return void run(c, () => api('daily', { method: 'PUT', body: { id, status: what } }));
    formDialog(L('Votre avis', 'Your assessment'), [{ key: 'engineer_view', label: L('État réel des plants et décision', 'Actual plant state and decision'), type: 'textarea', required: true }], {}, async (v) => { await api('daily', { method: 'PUT', body: { id, status: what, ...v } }); await load(); });
  }
  if (!b) return;
  const id = b.dataset.id, product = d!.products.find((p) => p.id === id);
  switch (b.dataset.do) {
    case 'edit': return plantingDialog(d!.cycle, d!.plot);
    case 'settings': return settingsDialog();
    case 'csv': return planCsv();
    case 'print': return window.print();
    case 'program': return void run(b, () => act({ action: 'program' }));
    case 'note': return formDialog(L('Nouvelle tâche', 'New task'), [{ key: 'title', label: L('Tâche', 'Task'), required: true, wide: true }, { key: 'reason', label: L('Détails', 'Details'), type: 'textarea' }], {}, async (v) => { await act({ action: 'note', ...v }); await load(); });
    case 'treatment': {
      const ps = d!.products.filter((p) => p.active_status && !['fertilizer', 'amendment'].includes(p.kind));
      if (!ps.length) return toast(L('Enregistrez d’abord le produit dans l’onglet Intrants.', 'Register the product in the Inputs tab first.'), false);
      return formDialog(L('Prévoir un traitement', 'Plan a treatment'), [{ key: 'product_id', label: L('Produit', 'Product'), type: 'select', required: true, wide: true, options: ps.map((p): Opt => [p.id, `${p.name} (${[p.dose_min, p.dose_max].filter((v) => v != null).join(' – ')} ${p.dose_unit ?? ''})`]) }, { key: 'target', label: L('Cible', 'Target'), required: true }, num('dose', L('Dose (unité de l’étiquette)', 'Dose (label unit)'), L('Vide : milieu de la plage.', 'Blank: middle of the range.')), num('spray_l_ha', L('Bouillie (L/ha)', 'Spray volume (L/ha)')), num('area_m2', L('Surface traitée (m², vide = parcelle)', 'Treated area (m², blank = whole plot)')), { key: 'reason', label: L('Motif', 'Reason'), type: 'textarea' }], {}, async (v) => { await act({ action: 'treatment', ...v }); await load(); }, L('Vérifier et ajouter', 'Check and add'));
    }
    case 'product': return productDialog(product);
    case 'del-product': if (await confirmDelete(`« ${product!.name} »`, 'products', product!.id)) void load(); return;
    case 'stock': return formDialog(`${L('Stock', 'Stock')} : ${product!.name}`, [{ key: 'reason', label: L('Mouvement', 'Movement'), type: 'select', options: entries(REASON) }, { ...num('quantity', `${L('Quantité', 'Quantity')} (${product!.unit})`, L('Négative pour une sortie.', 'Negative to take out.')), required: true }, { key: 'moved_on', label: 'Date', type: 'date', required: true }, num('unit_price', L('Prix unitaire (FCFA)', 'Unit price (FCFA)')), { key: 'lot', label: L('Lot', 'Batch') }, { key: 'expires_on', label: L('Péremption', 'Expiry'), type: 'date' }, { key: 'supplier', label: L('Fournisseur', 'Supplier') }, { key: 'notes', label: L('Remarques', 'Notes'), type: 'textarea' }], { reason: 'purchase', moved_on: today(), unit_price: product!.price }, async (v) => {
      if (v.reason === 'loss' && v.quantity > 0) v.quantity = -v.quantity;
      await api('stock', { method: 'POST', body: { ...v, product_id: product!.id, project_id: d!.plot.project_id } }); await load();
    });
  }
});
$('pl-main').addEventListener('change', (e) => {
  const i = e.target as HTMLInputElement;
  if (!['ck-cam', 'ck-files'].includes(i.id)) return;
  photos.push(...(i.files ?? []));
  if (photos.length > 4) { photos.length = 4; toast(L('4 photos au maximum.', '4 photos at most.')); }
  i.value = ''; thumbs();
});
$('pl-main').addEventListener('submit', (e) => {
  if ((e.target as HTMLElement).id !== 'ck') return;
  e.preventDefault();
  void busy($<HTMLButtonElement>('ck-go'), async () => {
    const m: Record<string, number | null> = {};
    for (const [k, [l]] of Object.entries(MEASURE)) { const raw = val(`ck-${k}`), n = raw ? parseNumber(raw) : null; if (n != null && !Number.isFinite(n)) throw new Error(`${l} : ${L('nombre invalide', 'not a valid number')}`); m[k] = n; }
    const paths = await Promise.all(photos.map(uploadPhoto));
    const { row } = await api<{ row: Check }>('daily', { method: 'POST', body: { client_id: crypto.randomUUID(), cycle_id: d!.cycle.id, day: d!.day, photos: paths, notes: val('ck-notes') || null, measures: m } });
    photos.length = 0;
    // The check is safe from here on: a failed analysis can be started again from its card.
    try { if (app.me.ai_ready) await analyse(row.id); else toast(L('Contrôle enregistré', 'Check saved')); } finally { await load(); }
  });
});
await load();
