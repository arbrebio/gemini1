import { $, L, api, ApiError, badge, busy, download, entries, esc, fail, fmt, fmtDate, formDialog, lang, loadPhotos, loadVideos, numVal, options, parseNumber, pick, plotOptions, saveRecord, start, toast, today, uploadPhoto, uploadVideo, val, type FormField, type Opt } from './core';
import { barChart, lineChart, tile } from './charts';
import { CROPS, cropById } from '../../lib/agronomy/crops';
import { addDays, daysBetween, type Message } from '../../lib/agronomy/dosing';
import { ageOn, compare, concentration, efficacy, germination, nurseryRef, ROOTS, sortObs, sowingPlan, treatmentAmount, TREATMENT_UNITS, uniformity, VIGOR, type Fertilizer, type Group, type Input, type Lot, type LotResult, type Observation, type ProductInfo, type Summary, type Transplant, type Treatment } from '../../lib/agronomy/nursery';
import { CATEGORY_FR, KIND_FR, parseWorkbook, SHEETS, workbook, type Parsed } from '../../lib/agronomy/nurserySheets';
import { readXLSXSheets, writeXLSX, XLSX_MIME } from '../../lib/agronomy/sheets';

// ── Types ─────────────────────────────────────────────────────────────────
interface Campaign { id: string; project_id: string; code: string; name: string | null; site: string | null; started_on: string; ended_on: string | null; status: string; notes: string | null }
type LotRow = Lot & {
  campaign_id: string; project_id: string; substrate: string | null; container: string | null; trays: number | null; seed_origin: string | null; seed_lot: string | null; seed_treatment: string | null;
  destination: string | null; destination_plot_id: string | null; initial_notes: string | null; photos: string[]; videos: string[]; created_by: string | null; created_at: string;
};
type Listed = LotRow & { summary: Summary; days_in_nursery: number | null; yield_tha: number | null };
type Prod = Pick<ProductInfo, 'id' | 'name' | 'kind' | 'unit' | 'density' | 'price'> & { active: string | null; active_status: boolean };
type Row<T> = T & { id: string; lot_id: string; client_id: string; created_by: string | null; created_at: string };
type Obs = Row<Observation & { stem_mm: number | null; temp_min: number | null; temp_max: number | null; rh_pct: number | null; moisture: string | null; symptoms: string | null; photos: string[]; videos: string[]; notes: string | null }>;
type Inp = Row<Input & { method: string | null; notes: string | null }>;
type Trt = Row<Treatment & { target: string | null; active_ingredient: string | null; method: string; operator: string | null; notes: string | null; warnings: Message[] }>;
type Tpl = Row<Transplant & { notes: string | null }>;
interface Diag { id: string; created_at: string; status: string; final_diagnosis: string | null; result: { health: string; hypotheses: { name: string; confidence: string }[]; urgency: string } ; photos: string[]; symptoms: string | null }
interface Overview { today: string; campaigns: Campaign[]; lots: Listed[]; products: Prod[]; rows?: { observations: Obs[]; inputs: Inp[]; treatments: Trt[]; transplants: Tpl[] } }
interface Detail { today: string; campaign: Campaign; lot: LotRow; observations: Obs[]; inputs: Inp[]; treatments: Trt[]; transplants: Tpl[]; diagnoses: Diag[]; summary: Summary; products: Prod[] }

const app = await start();
let ov: Overview | null = null, cur: Detail | null = null, tab = 'lots', notInstalled = false;
const query = new URLSearchParams(location.search);
const cropName = (id: string) => pick(cropById(id)) || id, msg = (m: Message) => esc(m[lang]);
const pct = (x: number | null | undefined, d = 1) => (x == null ? '–' : `${fmt(x, d)} %`);
const note = (html: string, cls = 'bg-amber-50 text-amber-900') => `<div class="text-sm rounded-lg p-3 ${cls}">${html}</div>`;
const mine = (r: { created_by: string | null }) => app.canEdit || (app.canCollect && r.created_by === app.me.id);
const uid = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

// ── Words ─────────────────────────────────────────────────────────────────
const PHASE: Record<string, [string, string]> = {
  germination: [L('Germination', 'Germination'), 'bg-sky-100 text-sky-900'], growth: [L('Croissance', 'Growing'), 'bg-green-100 text-green-900'], ready: [L('Prêt à repiquer', 'Ready to transplant'), 'bg-emerald-600 text-white'],
  overdue: [L('Trop âgé', 'Too old'), 'bg-red-100 text-red-900'], transplanted: [L('Repiqué', 'Transplanted'), 'bg-gray-200 text-gray-800'], closed: [L('Clôturé', 'Closed'), 'bg-gray-100 text-gray-700'], discarded: [L('Abandonné', 'Discarded'), 'bg-gray-100 text-gray-700'],
};
const phase = (p: string) => `<span class="inline-block text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${PHASE[p]?.[1] ?? ''}">${esc(PHASE[p]?.[0] ?? p)}</span>`;
const KIND: Record<string, { fr: string; en: string }> = { irrigation: { fr: 'Irrigation simple', en: 'Plain irrigation' }, fertigation: { fr: 'Fertigation', en: 'Fertigation' }, fertilizer: { fr: 'Application d’engrais', en: 'Fertilizer application' }, other: { fr: 'Autre', en: 'Other' } };
const IN_METHOD: Record<string, { fr: string; en: string }> = { manual: { fr: 'Arrosage manuel', en: 'Hand watering' }, sprinkler: { fr: 'Aspersion', en: 'Sprinkler' }, drip: { fr: 'Goutte-à-goutte', en: 'Drip' }, other: { fr: 'Autre', en: 'Other' } };
const REASON: Record<string, { fr: string; en: string }> = { preventive: { fr: 'Préventif', en: 'Preventive' }, curative: { fr: 'Curatif', en: 'Curative' }, other: { fr: 'Autre', en: 'Other' } };
const CATEGORY: Record<string, { fr: string; en: string }> = { fungicide: { fr: 'Fongicide', en: 'Fungicide' }, insecticide: { fr: 'Insecticide', en: 'Insecticide' }, acaricide: { fr: 'Acaricide', en: 'Acaricide' }, bactericide: { fr: 'Bactéricide', en: 'Bactericide' }, nematicide: { fr: 'Nématicide', en: 'Nematicide' }, herbicide: { fr: 'Herbicide', en: 'Herbicide' }, other: { fr: 'Autre', en: 'Other' } };
const TR_METHOD: Record<string, { fr: string; en: string }> = { spray: { fr: 'Pulvérisation', en: 'Spraying' }, drench: { fr: 'Arrosage au substrat', en: 'Substrate drench' }, other: { fr: 'Autre', en: 'Other' } };
const MOISTURE: Record<string, { fr: string; en: string }> = { dry: { fr: 'Sec', en: 'Dry' }, good: { fr: 'Correct', en: 'Good' }, wet: { fr: 'Détrempé', en: 'Waterlogged' } };
const LOT_STATUS: Record<string, { fr: string; en: string }> = { active: { fr: 'En cours', en: 'Active' }, closed: { fr: 'Clôturé', en: 'Closed' }, discarded: { fr: 'Abandonné', en: 'Discarded' } };
const HEALTH: Record<string, string> = { healthy: L('Plante saine', 'Healthy plant'), mild: L('Atteinte légère', 'Mild damage'), moderate: L('Atteinte moyenne', 'Moderate damage'), severe: L('Atteinte sévère', 'Severe damage'), unknown: L('État non déterminé', 'Condition undetermined') };
const scale = (o: Record<number, Message>): Opt[] => Object.entries(o).map(([k, v]) => [k, `${k} · ${v[lang]}`]);

/** Whole numbers are checked here so the message is in the reader's language. */
function whole(v: Record<string, any>, keys: [string, string][]) {
  for (const [k, label] of keys) if (v[k] != null && (!Number.isInteger(v[k]) || v[k] < 0)) throw new Error(`${label} : ${L('nombre entier positif attendu', 'whole positive number expected')}`);
}
/** Saves now; with no network, field rows wait on the device (same queue as field records). */
async function send(body: Record<string, any>, method: 'POST' | 'PUT' = 'POST'): Promise<{ row?: any; warnings: Message[]; cycle_created?: string | null } | null> {
  try { return await api('nursery', { method, body }); }
  catch (e) {
    if (!(e instanceof TypeError) || method !== 'POST' || !body.client_id) throw e;
    await saveRecord(body, app.me, 'nursery');
    toast(L('Pas de réseau : enregistré sur cet appareil, envoi automatique au retour du réseau.', 'No network: kept on this device, sent when the network returns.'));
    return null;
  }
}
function saved(r: { warnings: Message[] } | null, ok = L('Enregistré', 'Saved')) {
  if (!r) return;
  if (r.warnings?.length) toast(`${ok}. ${L('À vérifier', 'To check')} : ${r.warnings.map((w) => w[lang]).join(' · ')}`, false);
  else toast(ok);
}
async function del(kind: string, id: string, what: string): Promise<boolean> {
  if (!confirm(L(`Supprimer ${what} ? L’ancienne version reste dans l’historique.`, `Delete ${what}? The previous version stays in the history.`))) return false;
  try { await api('nursery', { method: 'DELETE', body: { kind, id } }); toast(L('Supprimé', 'Deleted')); return true; } catch (e) { fail(e); return false; }
}

// ── Loading ───────────────────────────────────────────────────────────────
async function loadOverview(): Promise<void> {
  try { ov = await api<Overview>('nursery'); notInstalled = false; }
  catch (e) { if (e instanceof ApiError && e.status === 503) { notInstalled = true; ov = null; } else throw e; }
  fillFilters();
}
async function openLot(id: string, show = true): Promise<void> {
  cur = await api<Detail>(`nursery?lot_id=${id}`);
  document.querySelector<HTMLElement>('[data-tab="lot"]')!.classList.remove('hidden');
  if (show) select('lot'); else render();
}
async function refresh(): Promise<void> {
  await loadOverview();
  if (cur) await openLot(cur.lot.id, false); else render();
}
function select(t: string) {
  tab = t;
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((x) => { x.setAttribute('aria-selected', String(x.dataset.tab === t)); $(`tab-${x.dataset.tab}`).classList.toggle('hidden', x.dataset.tab !== t); });
  const p = new URLSearchParams();
  if (t !== 'lots') p.set('tab', t);
  if (cur && t === 'lot') p.set('lot', cur.lot.id);
  history.replaceState(null, '', p.size ? `?${p}` : location.pathname);
  render();
}
document.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.addEventListener('click', () => select(b.dataset.tab!)));
function render() {
  const none = notInstalled || !ov;
  $('nu-empty').classList.toggle('hidden', !none); $('nu-main').classList.toggle('hidden', none);
  if (notInstalled) { $('nu-empty').innerHTML = `<p>${L('La section Pépinière n’est pas encore installée : la migration 20261220000000 doit être appliquée dans Supabase.', 'The nursery section is not installed yet: migration 20261220000000 must be applied in Supabase.')}</p>`; return; }
  if (!ov) return;
  ({ lots: lotsTab, lot: lotTab, plan: planTab, compare: compareTab, data: dataTab, guide: guideTab } as Record<string, () => void>)[tab]?.();
  const main = $('nu-main');
  void loadPhotos(main).catch(() => {}); void loadVideos(main).catch(() => {});
}

// ── Filters ───────────────────────────────────────────────────────────────
function fillFilters() {
  const c = $<HTMLSelectElement>('nu-campaign'), keep = c.value || query.get('campaign') || '';
  c.innerHTML = `<option value="">${L('Toutes les campagnes', 'All campaigns')}</option>` + (ov?.campaigns ?? []).map((x) => `<option value="${x.id}" ${x.id === keep ? 'selected' : ''}>${esc(x.code)}${x.name ? ' · ' + esc(x.name) : ''}${x.status === 'closed' ? L(' (clôturée)', ' (closed)') : ''}</option>`).join('');
  const s = $<HTMLSelectElement>('nu-status');
  if (!s.options.length) s.innerHTML = options([['active', L('En cours', 'Active')], ['ready', L('Prêts à repiquer', 'Ready')], ['alerts', L('Avec alerte', 'With alerts')], ['all', L('Tous', 'All')]], 'active');
}
for (const id of ['nu-campaign', 'nu-status']) $(id).addEventListener('change', () => { if (tab !== 'lots') select('lots'); else render(); });
$('nu-search').addEventListener('input', () => { if (tab !== 'lots') select('lots'); else render(); });
const shown = (): Listed[] => {
  const c = val('nu-campaign'), s = val('nu-status'), q = val('nu-search').toLowerCase();
  return (ov?.lots ?? []).filter((l) => (!c || l.campaign_id === c)
    && (s === 'all' || (s === 'active' && l.status === 'active') || (s === 'ready' && l.summary.phase === 'ready') || (s === 'alerts' && l.summary.alerts.some((a) => a.level !== 'info')))
    && (!q || [l.code, l.variety, cropName(l.crop), l.seed_origin, l.destination, l.substrate].some((x) => String(x ?? '').toLowerCase().includes(q))));
};

// ── Lots ──────────────────────────────────────────────────────────────────
function lotsTab() {
  const lots = shown(), active = lots.filter((l) => l.status === 'active'), mean = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const alerts = lots.flatMap((l) => l.summary.alerts.filter((a) => a.level !== 'info').map((a) => ({ l, a }))).sort((x, y) => (x.a.level === y.a.level ? 0 : x.a.level === 'high' ? -1 : 1));
  const plants = active.reduce((a, l) => a + (l.summary.remaining ?? 0), 0);
  $('tab-lots').innerHTML = !ov!.lots.length ? `<div class="card p-10 text-center text-gray-700"><p class="mb-2 font-semibold">${L('Aucun semis enregistré.', 'No sowing recorded yet.')}</p><p class="text-sm mb-4">${L('Toute culture commence ici : créez une campagne, puis un lot de semis pour suivre chaque plant de la graine jusqu’au champ.', 'Every crop starts here: create a campaign, then a sowing lot to follow each plant from the seed to the field.')}</p>${ov!.campaigns.length ? '' : app.canEdit ? `<button class="btn" data-do="new-campaign"><i class="fas fa-folder-plus"></i>${L('Créer la première campagne', 'Create the first campaign')}</button>` : `<p class="text-sm">${L('Demandez au data agronome de créer une campagne.', 'Ask the data engineer to create a campaign.')}</p>`}</div>` : `
    <div class="grid grid-cols-2 lg:grid-cols-5 gap-4">
      ${tile(L('Lots en cours', 'Active lots'), fmt(active.length, 0), L(`${lots.length} lot(s) affiché(s)`, `${lots.length} lot(s) shown`))}
      ${tile(L('Plants en pépinière', 'Plants in the nursery'), fmt(plants, 0), L('Lots en cours', 'Active lots'))}
      ${tile(L('Germination moyenne', 'Mean germination'), pct(mean(lots.map((l) => l.summary.germinationRate))), L('Plants germés ÷ graines semées', 'Germinated ÷ seeds sown'))}
      ${tile(L('Prêts à repiquer', 'Ready to transplant'), fmt(lots.filter((l) => l.summary.phase === 'ready').length, 0), '', 'text-emerald-700')}
      ${tile(L('Alertes', 'Alerts'), fmt(alerts.length, 0), L(`${alerts.filter((x) => x.a.level === 'high').length} importante(s)`, `${alerts.filter((x) => x.a.level === 'high').length} important`), alerts.some((x) => x.a.level === 'high') ? 'text-red-700' : '')}
    </div>
    ${alerts.length ? `<section class="card p-5"><h3 class="card-title">${L('À faire en priorité', 'To do first')}</h3><ul class="space-y-2">${alerts.slice(0, 12).map(({ l, a }) => `<li class="flex gap-2 text-sm"><i class="fas ${a.level === 'high' ? 'fa-circle-exclamation text-red-600' : 'fa-triangle-exclamation text-amber-600'} mt-0.5"></i><span><button class="font-semibold underline" data-open="${l.id}">${esc(l.code)}</button> · ${msg(a.text)}</span></li>`).join('')}</ul>${alerts.length > 12 ? `<p class="text-xs text-gray-600 mt-2">${L(`Et ${alerts.length - 12} autre(s).`, `And ${alerts.length - 12} more.`)}</p>` : ''}</section>` : ''}
    <section class="card overflow-x-auto"><table class="tbl"><thead><tr><th>${L('Lot', 'Lot')}</th><th>${L('Culture', 'Crop')}</th><th>${L('Semis', 'Sown')}</th><th class="num">${L('Graines', 'Seeds')}</th><th class="num">${L('Germination', 'Germination')}</th><th class="num">${L('En pépinière', 'In nursery')}</th><th class="num">${L('Survie', 'Survival')}</th><th class="num">${L('Haut. / feuilles', 'Height / leaves')}</th><th>${L('Phase', 'Phase')}</th><th>${L('Prêt', 'Ready')}</th></tr></thead><tbody>
    ${lots.map((l) => { const s = l.summary, n = s.alerts.filter((a) => a.level === 'high').length; return `<tr class="hover:bg-gray-50 cursor-pointer" data-open="${l.id}"><td><b>${esc(l.code)}</b>${n ? ` <span class="text-red-700 text-xs" title="${L('Alertes importantes', 'Important alerts')}"><i class="fas fa-circle-exclamation"></i> ${n}</span>` : ''}</td><td>${esc(cropName(l.crop))} <span class="text-gray-600">${esc(l.variety)}</span></td><td class="whitespace-nowrap">${fmtDate(l.sown_on)} <span class="text-gray-600">· J${s.age}</span></td><td class="num">${fmt(l.seeds_sown, 0)}</td><td class="num">${pct(s.germinationRate)}</td><td class="num">${s.remaining == null ? '–' : fmt(s.remaining, 0)}</td><td class="num">${pct(s.survivalPct)}</td><td class="num whitespace-nowrap">${s.height == null ? '–' : fmt(s.height, 1) + ' cm'} / ${s.leaves == null ? '–' : fmt(s.leaves, 1)}</td><td>${phase(s.phase)}</td><td class="min-w-[90px]"><div class="h-1.5 bg-gray-200 rounded" title="${fmt(s.readiness.score * 100, 0)} %"><div class="h-1.5 rounded ${s.readiness.ready ? 'bg-emerald-600' : 'bg-amber-500'}" style="width:${Math.round(s.readiness.score * 100)}%"></div></div></td></tr>`; }).join('') || `<tr><td colspan="10" class="text-center text-gray-600 py-6">${L('Aucun lot pour ce filtre.', 'No lot for this filter.')}</td></tr>`}
    </tbody></table></section>`;
}

// ── One lot ───────────────────────────────────────────────────────────────
const product = (id: string | null | undefined) => (id ? cur?.products.find((p) => p.id === id) ?? ov?.products.find((p) => p.id === id) : undefined);
const prodMap = (list: Prod[]) => new Map(list.map((p) => [p.id, { ...p, crops: [], label_checked: true, dose_min: null, dose_max: null, dose_unit: null, max_applications: null, min_interval_days: null } as ProductInfo]));
const media = (photos: string[], videos: string[]) => (photos.length || videos.length ? `<div class="grid grid-cols-3 sm:grid-cols-6 gap-2 mt-2">${photos.map((p) => `<a data-photo-link="${esc(p)}" class="block"><img data-photo="${esc(p)}" alt="${L('Photo', 'Photo')}" class="w-full aspect-square object-cover rounded-lg bg-gray-100"/></a>`).join('')}${videos.map((v) => `<video data-video="${esc(v)}" controls preload="metadata" playsinline class="no-print w-full aspect-square object-cover rounded-lg bg-black col-span-2"></video>`).join('')}</div>` : '');
const actions = (kind: string, r: { id: string; created_by: string | null }) => (mine(r) ? `<span class="no-print ml-auto flex gap-1 shrink-0"><button class="icon-btn" data-edit="${kind}:${r.id}" title="${L('Modifier', 'Edit')}" aria-label="${L('Modifier', 'Edit')}"><i class="fas fa-pen"></i></button><button class="icon-btn" data-del="${kind}:${r.id}" title="${L('Supprimer', 'Delete')}" aria-label="${L('Supprimer', 'Delete')}"><i class="fas fa-trash"></i></button></span>` : '');
const line = (items: (string | false | null | undefined)[]) => items.filter(Boolean).join(' · ');

function lotTab() {
  if (!cur) { $('tab-lot').innerHTML = ''; return; }
  const { lot, summary: s, campaign } = cur, ref = nurseryRef(lot.crop), g = germination(lot.seeds_sown, lot.germinated), products = prodMap(cur.products);
  const open = lot.status === 'active', can = app.canCollect && open, editLot = mine(lot);
  const funnel: [string, number | null, string][] = [
    [L('Graines semées', 'Seeds sown'), lot.seeds_sown, '#94a3b8'], [L('Plants germés', 'Germinated'), lot.germinated, '#38bdf8'],
    [L('Plants produits (vivants + repiqués)', 'Plants produced (alive + transplanted)'), s.remaining == null && !s.transplanted ? null : (s.remaining ?? 0) + s.transplanted, '#22c55e'], [L('Repiqués au champ', 'Transplanted to the field'), s.transplanted, '#15803d'],
  ];
  const plot = lot.destination_plot_id ? app.plot(lot.destination_plot_id) : undefined;
  $('tab-lot').innerHTML = `
  <div class="flex flex-wrap items-start justify-between gap-3">
    <div><h2 class="text-xl font-bold">${esc(lot.code)} · ${esc(cropName(lot.crop))} ${esc(lot.variety)}</h2>
      <p class="text-sm text-gray-700">${line([`${L('Campagne', 'Campaign')} ${esc(campaign.code)}`, esc(app.project(lot.project_id)?.name), `${L('Semé le', 'Sown on')} ${fmtDate(lot.sown_on)}`, `<b>${L('Jour', 'Day')} ${s.age}</b>`, lot.destination && `${L('Destination', 'Destination')} : ${esc(lot.destination)}`, plot && esc(plot.name)])}</p>
      <p class="mt-1 flex flex-wrap gap-2 items-center">${phase(s.phase)} ${lot.status !== 'active' ? badge(lot.status === 'closed' ? 'completed' : 'dismissed') : ''}</p></div>
    <div class="no-print flex flex-wrap gap-2">
      ${can ? `<button class="btn" data-do="obs"><i class="fas fa-clipboard-check"></i>${L('Observation', 'Observation')}</button><button class="btn-2" data-do="input"><i class="fas fa-droplet"></i>${L('Eau / engrais', 'Water / fertilizer')}</button><button class="btn-2" data-do="treatment"><i class="fas fa-spray-can"></i>${L('Traitement', 'Treatment')}</button><button class="btn-2" data-do="transplant"><i class="fas fa-truck-ramp-box"></i>${L('Repiquage', 'Transplant')}</button>` : ''}
      ${can && app.me.ai_ready ? `<button class="btn-2" data-do="diagnose"><i class="fas fa-camera"></i>${L('Diagnostic IA', 'AI diagnosis')}</button>` : ''}
      ${editLot ? `<button class="btn-2" data-do="germ"><i class="fas fa-calculator"></i>${L('Comptage germination', 'Germination count')}</button><button class="btn-2" data-do="edit-lot"><i class="fas fa-pen"></i>${L('Lot', 'Lot')}</button><button class="btn-2" data-do="lot-media"><i class="fas fa-photo-film"></i>${L('Photo / vidéo du lot', 'Lot photo / video')}</button>` : ''}
      ${app.canEdit ? `<button class="btn-2" data-do="status">${open ? `<i class="fas fa-lock"></i>${L('Clôturer', 'Close')}` : `<i class="fas fa-lock-open"></i>${L('Rouvrir', 'Reopen')}`}</button>` : ''}
      <button class="btn-2" data-do="print"><i class="fas fa-print"></i>${L('Passeport du lot', 'Lot passport')}</button>
    </div>
  </div>
  ${s.alerts.length ? `<div class="space-y-2">${s.alerts.map((a) => note(`<i class="fas ${a.level === 'high' ? 'fa-circle-exclamation' : a.level === 'medium' ? 'fa-triangle-exclamation' : 'fa-circle-info'} mr-1"></i>${msg(a.text)}`, a.level === 'high' ? 'bg-red-50 text-red-900' : a.level === 'medium' ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900')).join('')}</div>` : ''}
  <div class="grid grid-cols-2 xl:grid-cols-4 print:grid-cols-4 gap-4 print:gap-2">
    ${tile(L('Taux de germination', 'Germination rate'), pct(g.rate, 2), lot.germinated == null ? L('Pas encore compté', 'Not counted yet') : L(`${fmt(lot.germinated, 0)} germés · ${fmt(g.notGerminated, 0)} non germés`, `${fmt(lot.germinated, 0)} germinated · ${fmt(g.notGerminated, 0)} not`), g.rate != null && ref?.minGermination != null && g.rate < ref.minGermination ? 'text-red-700' : '')}
    ${tile(L('Taux de survie', 'Survival rate'), pct(s.survivalPct), s.dead == null ? '' : L(`${fmt(s.dead, 0)} morts cumulés (${pct(s.mortalityPct)})`, `${fmt(s.dead, 0)} dead in total (${pct(s.mortalityPct)})`))}
    ${tile(L('Plants en pépinière', 'Plants in the nursery'), s.remaining == null ? '–' : fmt(s.remaining, 0), s.affectedPct == null ? '' : L(`${pct(s.affectedPct)} atteints`, `${pct(s.affectedPct)} affected`))}
    ${tile(L('Coût par plant', 'Cost per plant'), s.cost.perPlant == null ? '–' : `${fmt(s.cost.perPlant, 1)} FCFA`, s.cost.total == null ? L('Saisissez le coût des semences', 'Enter the seed cost') : L(`Total ${fmt(s.cost.total, 0)} FCFA${s.cost.missingPrices ? ', prix manquants' : ''}`, `Total ${fmt(s.cost.total, 0)} FCFA${s.cost.missingPrices ? ', prices missing' : ''}`))}
    ${tile(L('Hauteur moyenne', 'Mean height'), s.height == null ? '–' : `${fmt(s.height, 1)} cm`, s.heightPerDay == null ? '' : L(`${fmt(s.heightPerDay, 2)} cm/jour`, `${fmt(s.heightPerDay, 2)} cm/day`))}
    ${tile(L('Feuilles vraies', 'True leaves'), s.leaves == null ? '–' : fmt(s.leaves, 1), s.leavesPerDay == null ? '' : L(`1 feuille tous les ${fmt(1 / s.leavesPerDay, 1)} jours`, `1 leaf every ${fmt(1 / s.leavesPerDay, 1)} days`))}
    ${tile(L('Vigueur', 'Vigour'), s.vigor == null ? '–' : `${s.vigor}/5`, s.vigor == null ? '' : VIGOR[s.vigor][lang])}
    ${tile(L('Homogénéité', 'Evenness'), s.cv == null ? '–' : `CV ${fmt(s.cv, 0)} %`, s.cv == null ? L('Mesurez plusieurs plants', 'Measure several plants') : s.cv <= 15 ? L('Lot homogène', 'Even lot') : s.cv <= 25 ? L('Lot assez homogène', 'Fairly even lot') : L('Lot hétérogène', 'Uneven lot'))}
  </div>
  <div class="grid lg:grid-cols-2 gap-6">
    <section class="card p-5"><h3 class="card-title">${L('De la graine au champ', 'From seed to field')}</h3><div class="space-y-3">${funnel.map(([label, v, color]) => `<div><div class="flex justify-between text-sm"><span>${esc(label)}</span><b>${v == null ? '–' : fmt(v, 0)}${v != null && lot.seeds_sown ? ` <span class="font-normal text-gray-600">(${fmt((100 * v) / lot.seeds_sown, 1)} %)</span>` : ''}</b></div><div class="h-3 bg-gray-100 rounded"><div class="h-3 rounded" style="width:${v == null ? 0 : Math.min(100, (100 * v) / lot.seeds_sown)}%;background:${color}"></div></div></div>`).join('')}</div>
      ${cur.transplants.length ? `<ul class="text-sm mt-4 space-y-1">${cur.transplants.map((t) => `<li><i class="fas fa-arrow-right text-gray-500 mr-1"></i>${fmtDate(t.transplanted_on)} · ${fmt(t.plants, 0)} ${L('plants', 'plants')} → ${esc(app.plot(t.plot_id)?.name ?? '–')}${t.cycle_id ? ` · <a class="underline" href="/agronomy/planting/?cycle=${t.cycle_id}">${L('suivre la culture', 'follow the crop')}</a>` : ''}</li>`).join('')}</ul>` : ''}
    </section>
    <section class="card p-5"><h3 class="card-title">${L('Prêt à repiquer ?', 'Ready to transplant?')} ${s.readiness.ready ? `<span class="text-emerald-700">${L('Oui', 'Yes')}</span>` : `<span class="text-gray-600 font-normal">${L('Pas encore', 'Not yet')}</span>`}</h3>
      <ul class="space-y-1.5 text-sm">${s.readiness.criteria.map((c) => `<li class="flex gap-2"><i class="fas ${c.ok === true ? 'fa-circle-check text-emerald-600' : c.ok === false ? 'fa-circle-xmark text-red-600' : 'fa-circle-question text-gray-400'} mt-0.5"></i>${msg(c.label)}</li>`).join('')}</ul>
      ${s.readiness.forecast && !s.readiness.ready ? `<p class="text-sm mt-3"><b>${L('Date prévue', 'Expected date')} :</b> ${fmtDate(s.readiness.forecast)} <span class="text-gray-600">(${L('selon la vitesse réelle d’apparition des feuilles', 'from the lot’s real leaf rate')})</span></p>` : ''}
      ${ref ? `<p class="text-xs text-gray-600 mt-3">${L('Repères indicatifs', 'Indicative benchmarks')} ${esc(cropName(lot.crop))} : ${L('levée', 'emergence')} ${ref.emergence[0]}–${ref.emergence[1]} j · ${L('repiquage', 'transplanting')} ${ref.ready[0]}–${ref.ready[1]} j${ref.leaves ? ` · ${ref.leaves[0]}–${ref.leaves[1]} ${L('feuilles vraies', 'true leaves')}` : ''}${ref.height ? ` · ${ref.height[0]}–${ref.height[1]} cm` : ''}${ref.minGermination ? ` · ${L('germination minimale', 'minimum germination')} ${ref.minGermination} %` : ''}${ref.approx ? L(' (valeurs approchées, à confirmer)', ' (approximate values, to confirm)') : ''}. ${L('Fixez la cible du lot pour les remplacer.', 'Set the lot’s own target to replace them.')}</p>` : ''}
    </section>
  </div>
  <div class="grid lg:grid-cols-3 gap-6 print:hidden">
    <section class="card p-5"><h3 class="card-title">${L('Hauteur moyenne (cm)', 'Mean height (cm)')}</h3><div id="ch-height"></div></section>
    <section class="card p-5"><h3 class="card-title">${L('Feuilles vraies', 'True leaves')}</h3><div id="ch-leaves"></div></section>
    <section class="card p-5"><h3 class="card-title">${L('Plants vivants et morts', 'Living and dead plants')}</h3><div id="ch-alive"></div></section>
  </div>
  <section class="card p-5 card-flow"><h3 class="card-title">${L('Identité et traçabilité du lot', 'Lot identity and traceability')}</h3>
    <dl class="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2 text-sm">${([
      [L('Origine des semences', 'Seed origin'), lot.seed_origin], [L('N° de lot du sachet', 'Seed packet lot'), lot.seed_lot], [L('Traitement des semences', 'Seed treatment'), lot.seed_treatment],
      [L('Substrat', 'Substrate'), lot.substrate], [L('Contenant', 'Container'), [lot.container, lot.trays != null && `${fmt(lot.trays, 1)} ${L('plaque(s)', 'tray(s)')}`].filter(Boolean).join(' · ')],
      [L('Coût des semences', 'Seed cost'), lot.seed_cost == null ? null : `${fmt(lot.seed_cost, 0)} FCFA`], [L('Cible de repiquage', 'Transplanting target'), [lot.target_ready_on && fmtDate(lot.target_ready_on), lot.target_leaves != null && `${fmt(lot.target_leaves, 1)} ${L('feuilles', 'leaves')}`].filter(Boolean).join(' · ')],
      [L('Eau apportée', 'Water applied'), `${fmt(s.waterL, 1)} L`], [L('Engrais apportés', 'Fertilizer applied'), s.fertilizerG == null ? L('incomplet (densité manquante)', 'incomplete (density missing)') : `${fmt(s.fertilizerG, 1)} g`],
      [L('Traitements', 'Treatments'), String(s.treatments)], [L('Observations initiales', 'Initial notes'), lot.initial_notes],
    ] as [string, string | null | false][]).map(([k, v]) => `<div><dt class="text-gray-600 text-xs">${esc(k)}</dt><dd>${v ? esc(v) : '–'}</dd></div>`).join('')}</dl>
    ${media(lot.photos, lot.videos)}
    ${cur.treatments.length ? `<h4 class="font-semibold text-sm mt-4 mb-1">${L('Produits de protection appliqués', 'Crop protection applied')}</h4><table class="tbl"><thead><tr><th>${L('Date', 'Date')}</th><th>${L('Code', 'Code')}</th><th>${L('Produit', 'Product')}</th><th>${L('Matière active', 'Active ingredient')}</th><th>${L('Catégorie', 'Category')}</th><th>${L('Dose', 'Dose')}</th></tr></thead><tbody>${cur.treatments.map((t) => `<tr><td class="whitespace-nowrap">${fmtDate(t.treated_on)}</td><td>${esc(t.code)}</td><td>${esc(t.product_name)}</td><td>${esc(t.active_ingredient ?? '–')}</td><td>${esc(pick(CATEGORY[t.category]))}</td><td class="whitespace-nowrap">${fmt(t.dose, 3)} ${esc(t.dose_unit)}</td></tr>`).join('')}</tbody></table>` : ''}
  </section>
  <section class="card p-5 card-flow"><h3 class="card-title">${L('Journal du lot', 'Lot journal')}</h3>${journal(products)}</section>`;
  charts();
}

function charts() {
  const o = sortObs(cur!.observations), lot = cur!.lot, x = (r: Obs) => ageOn(lot.sown_on, r.observed_on), ref = nurseryRef(lot.crop);
  const opts = { xFormat: (v: number) => `J${Math.round(v)}`, height: 220 };
  const target = lot.target_leaves ?? ref?.leaves?.[0];
  lineChart($('ch-height'), [{ name: L('Hauteur', 'Height'), points: o.filter((r) => r.height_cm != null).map((r) => [x(r), r.height_cm!]) }], { ...opts, label: L('Hauteur moyenne', 'Mean height'), unit: 'cm', zero: true, ...(ref?.height ? { guide: { value: ref.height[0], label: L('repère repiquage', 'transplant mark') } } : {}) });
  lineChart($('ch-leaves'), [{ name: L('Feuilles vraies', 'True leaves'), points: o.filter((r) => r.true_leaves != null).map((r) => [x(r), r.true_leaves!]) }], { ...opts, label: L('Feuilles vraies', 'True leaves'), zero: true, ...(target ? { guide: { value: target, label: L('cible', 'target') } } : {}) });
  lineChart($('ch-alive'), [{ name: L('Vivants', 'Alive'), points: o.map((r) => [x(r), r.alive]) }, { name: L('Morts cumulés', 'Dead (total)'), points: o.map((r) => [x(r), r.dead_cumulative]) }, { name: L('Atteints', 'Affected'), points: o.filter((r) => r.affected != null).map((r) => [x(r), r.affected!]) }], { ...opts, label: L('Plants', 'Plants'), zero: true });
}

function journal(products: Map<string, ProductInfo>): string {
  const c = cur!, lot = c.lot;
  type E = { day: string; at: string; html: string };
  const ev: E[] = [];
  const card = (icon: string, title: string, body: string, r?: { id: string; created_by: string | null }, kind?: string) => `<div class="flex gap-3 py-3 border-t border-gray-100 first:border-0"><i class="fas ${icon} text-[#194642] mt-1 w-5 text-center"></i><div class="flex-1 min-w-0"><div class="flex items-start gap-2"><p class="font-semibold text-sm">${title}</p>${r && kind ? actions(kind, r) : ''}</div><div class="text-sm text-gray-800">${body}</div></div></div>`;
  const sorted = sortObs(c.observations);
  for (const o of c.observations) {
    const u = uniformity(o.heights), i = sorted.indexOf(o), prev = i > 0 ? sorted[i - 1] : null;
    ev.push({ day: o.observed_on, at: o.created_at, html: card('fa-clipboard-check', `${fmtDate(o.observed_on)} · ${L('Observation', 'Observation')} · J${ageOn(lot.sown_on, o.observed_on)}`, `<p>${line([
      `${L('Vivants', 'Alive')} <b>${fmt(o.alive, 0)}</b>`, `${L('morts cumulés', 'dead total')} ${fmt(o.dead_cumulative, 0)}${prev && o.dead_cumulative > prev.dead_cumulative ? ` <span class="text-red-700">(+${o.dead_cumulative - prev.dead_cumulative})</span>` : ''}`,
      o.affected != null && `${L('atteints', 'affected')} ${fmt(o.affected, 0)}${o.alive ? ` (${fmt((100 * o.affected) / o.alive, 1)} %)` : ''}`, o.height_cm != null && `${fmt(o.height_cm, 1)} cm`, o.true_leaves != null && `${fmt(o.true_leaves, 1)} ${L('feuilles', 'leaves')}`,
      o.vigor != null && `${L('vigueur', 'vigour')} ${o.vigor}/5`, o.root_score != null && `${L('motte', 'root ball')} ${o.root_score}/5`, o.stem_mm != null && `${L('tige', 'stem')} ${fmt(o.stem_mm, 1)} mm`, u?.cv != null && `CV ${fmt(u.cv, 0)} % (${u.n} ${L('plants mesurés', 'plants measured')})`,
      (o.temp_min != null || o.temp_max != null) && `${fmt(o.temp_min, 1)}–${fmt(o.temp_max, 1)} °C`, o.rh_pct != null && `HR ${fmt(o.rh_pct, 0)} %`, o.moisture && `${L('substrat', 'substrate')} ${pick(MOISTURE[o.moisture]).toLowerCase()}`,
    ])}</p>${o.symptoms ? `<p><b>${L('Symptômes', 'Symptoms')} :</b> ${esc(o.symptoms)}</p>` : ''}${o.notes ? `<p class="text-gray-700">${esc(o.notes)}</p>` : ''}${media(o.photos, o.videos)}`, o, 'observation') });
  }
  for (const i of c.inputs) {
    const k = concentration(i, products);
    ev.push({ day: i.applied_on, at: i.created_at, html: card('fa-droplet', `${fmtDate(i.applied_on)} · ${esc(pick(KIND[i.kind]))}`, `<p>${line([
      i.water_l != null && `${fmt(i.water_l, 2)} L ${L('d’eau', 'of water')}`, ...i.fertilizers.map((f) => `${esc(f.name)} ${fmt(f.quantity, 2)} ${f.unit}`),
      k.gL != null && `<b>${fmt(k.gL, 3)} g/L</b>${k.partial ? L(' (incomplet)', ' (incomplete)') : ''}`, i.ph != null && `pH ${fmt(i.ph, 2)}`, i.ec != null && `EC ${fmt(i.ec, 2)} mS/cm`, i.method && esc(pick(IN_METHOD[i.method])),
    ])}</p>${i.notes ? `<p class="text-gray-700">${esc(i.notes)}</p>` : ''}`, i, 'input') });
  }
  for (const t of c.treatments) {
    const a = treatmentAmount(t), e = efficacy(t, c.observations);
    const eff = e.verdict === 'unknown' ? L('Efficacité : observez les plants atteints avant et 3 à 21 jours après.', 'Efficacy: record affected plants before and 3 to 21 days after.') : `${L('Plants atteints', 'Affected plants')} ${fmt(e.before!.pct, 1)} % → ${fmt(e.after!.pct, 1)} % ${e.verdict === 'better' ? `<span class="text-emerald-700">(${L('baisse de', 'down')} ${fmt(e.reductionPct, 0)} %)</span>` : e.verdict === 'worse' ? `<span class="text-red-700">(${L('en hausse', 'rising')})</span>` : L('(stable)', '(stable)')}`;
    ev.push({ day: t.treated_on, at: t.created_at, html: card('fa-spray-can', `${fmtDate(t.treated_on)} · ${esc(t.code)} · ${esc(pick(REASON[t.reason]))}`, `<p>${line([`<b>${esc(t.product_name)}</b>`, t.active_ingredient && esc(t.active_ingredient), esc(pick(CATEGORY[t.category])), `${fmt(t.dose, 3)} ${esc(t.dose_unit)}`, t.volume_l != null && `${fmt(t.volume_l, 2)} L`, a && `${L('total', 'total')} ${fmt(a.amount, 2)} ${a.unit}`, esc(pick(TR_METHOD[t.method])), t.target && `${L('cible', 'target')} : ${esc(t.target)}`, t.operator && esc(t.operator)])}</p><p class="text-gray-700">${eff}</p>${t.warnings.length ? `<p class="text-amber-800">${t.warnings.map(msg).join(' · ')}</p>` : ''}${t.notes ? `<p class="text-gray-700">${esc(t.notes)}</p>` : ''}`, t, 'treatment') });
  }
  for (const t of c.transplants) ev.push({ day: t.transplanted_on, at: t.created_at, html: card('fa-truck-ramp-box', `${fmtDate(t.transplanted_on)} · ${L('Repiquage', 'Transplanting')}`, `<p>${fmt(t.plants, 0)} ${L('plants vers', 'plants to')} <b>${esc(app.plot(t.plot_id)?.name ?? '–')}</b> (J${ageOn(lot.sown_on, t.transplanted_on)})${t.cycle_id ? ` · <a class="underline" href="/agronomy/planting/?cycle=${t.cycle_id}">${L('plantation', 'planting')}</a>` : ''}</p>${t.notes ? `<p class="text-gray-700">${esc(t.notes)}</p>` : ''}`, t, 'transplant') });
  for (const d of c.diagnoses) ev.push({ day: d.created_at.slice(0, 10), at: d.created_at, html: card('fa-camera', `${fmtDate(d.created_at)} · ${L('Diagnostic photo IA', 'AI photo diagnosis')} ${badge(d.status)}`, `<p><b>${esc(d.final_diagnosis || d.result.hypotheses[0]?.name || HEALTH[d.result.health])}</b> · ${esc(HEALTH[d.result.health] ?? '')}</p><p class="text-gray-700">${L('Proposition à valider par l’ingénieur', 'Proposal to be reviewed by the engineer')} : <a class="underline" href="/agronomy/diagnosis/">${L('Diagnostic photo', 'Photo diagnosis')}</a></p>${media(d.photos.slice(0, 4), [])}`) });
  ev.push({ day: lot.sown_on, at: lot.created_at, html: card('fa-seedling', `${fmtDate(lot.sown_on)} · ${L('Semis', 'Sowing')}`, `<p>${line([`${fmt(lot.seeds_sown, 0)} ${L('graines', 'seeds')}`, lot.substrate && esc(lot.substrate), lot.container && esc(lot.container), lot.seed_origin && esc(lot.seed_origin)])}</p>`) });
  return ev.sort((a, b) => (a.day === b.day ? (a.at < b.at ? 1 : -1) : a.day < b.day ? 1 : -1)).map((e) => e.html).join('');
}

// ── Forms ─────────────────────────────────────────────────────────────────
const cropOpts = (): Opt[] => CROPS.map((c) => [c.id, pick(c)]);
const productOpts = (kinds: string[], selected?: string | null) => {
  const list = (ov?.products ?? []).filter((p) => p.active_status && kinds.includes(p.kind));
  return `<option value="">${L('— Hors registre (saisir le nom) —', '— Not in the register (type the name) —')}</option>` + options(list.map((p): Opt => [p.id, `${p.name} (${p.unit})`]), selected);
};

function campaignForm(c?: Campaign) {
  const projects = app.projects.filter((p) => p.status !== 'completed' || p.id === c?.project_id);
  if (!projects.length) { toast(L('Créez d’abord un projet (Projets et parcelles).', 'Create a project first (Projects and plots).'), false); return; }
  formDialog(c ? L('Modifier la campagne', 'Edit campaign') : L('Nouvelle campagne de pépinière', 'New nursery campaign'), [
    { key: 'project_id', label: L('Projet', 'Project'), type: 'select', options: projects.map((p): Opt => [p.id, p.name]), required: true },
    { key: 'code', label: L('Code', 'Code'), help: L('Vide : PEP-année-C001, C002…', 'Empty: PEP-year-C001, C002…') },
    { key: 'name', label: L('Nom', 'Name') }, { key: 'site', label: L('Site / ombrière', 'Site / shade house') },
    { key: 'started_on', label: L('Début', 'Start'), type: 'date', required: true }, { key: 'ended_on', label: L('Fin', 'End'), type: 'date' },
    ...(c ? [{ key: 'status', label: L('Statut', 'Status'), type: 'select', options: [['active', L('En cours', 'Active')], ['closed', L('Clôturée', 'Closed')]] } as FormField] : []),
    { key: 'notes', label: L('Remarques', 'Notes'), type: 'textarea' },
  ], c ?? { project_id: projects[0].id, started_on: today() }, async (v) => {
    const r = await api<{ row: Campaign }>('nursery', { method: c ? 'PUT' : 'POST', body: { kind: 'campaign', ...(c ? { id: c.id } : {}), ...v } });
    toast(L(`Campagne ${r.row.code} enregistrée`, `Campaign ${r.row.code} saved`));
    await loadOverview(); $<HTMLSelectElement>('nu-campaign').value = r.row.id; render();
  });
}

function lotForm(l?: LotRow, prefill: Record<string, any> = {}) {
  const camps = (ov?.campaigns ?? []).filter((c) => c.status === 'active' || c.id === l?.campaign_id);
  if (!camps.length) { if (app.canEdit) campaignForm(); else toast(L('Aucune campagne ouverte : demandez au data agronome d’en créer une.', 'No open campaign: ask the data engineer to create one.'), false); return; }
  const varieties = [...new Set((ov?.lots ?? []).map((x) => x.variety))].sort();
  formDialog(l ? `${L('Lot', 'Lot')} ${l.code}` : L('Nouveau semis (feuille « Sémis »)', 'New sowing (sheet « Sémis »)'), [
    { key: 'campaign_id', label: L('Campagne', 'Campaign'), type: 'select', options: camps.map((c): Opt => [c.id, `${c.code}${c.name ? ' · ' + c.name : ''}`]), required: true },
    { key: 'code', label: 'ID_lot', help: L('Vide : code automatique, ex. PEP-2026-C001-ANI001', 'Empty: automatic code, e.g. PEP-2026-C001-ANI001') },
    { key: 'crop', label: L('Culture', 'Crop'), type: 'select', options: cropOpts(), required: true },
    { key: 'variety', label: L('Variété (nom exact des semences)', 'Variety (exact seed name)'), required: true, help: varieties.length ? `${L('Déjà utilisées', 'Already used')} : ${varieties.slice(0, 8).join(', ')}` : undefined },
    { key: 'sown_on', label: L('Date de semis', 'Sowing date'), type: 'date', required: true },
    { key: 'seeds_sown', label: L('Graines semées', 'Seeds sown'), type: 'number', required: true },
    ...(l ? [{ key: 'germinated', label: L('Plants germés', 'Germinated plants'), type: 'number' }, { key: 'germination_counted_on', label: L('Date du comptage', 'Count date'), type: 'date' }] as FormField[] : []),
    { key: 'substrate', label: L('Substrat', 'Substrate'), help: L('ex. Fibre de coco, tourbe, terreau', 'e.g. coco coir, peat, potting mix') },
    { key: 'container', label: L('Contenant', 'Container'), help: L('ex. Plaque alvéolée 104 trous, sachets', 'e.g. 104-cell tray, bags') },
    { key: 'trays', label: L('Nombre de plaques', 'Number of trays'), type: 'number' },
    { key: 'seed_origin', label: L('Origine des semences (fournisseur)', 'Seed origin (supplier)') },
    { key: 'seed_lot', label: L('N° de lot du sachet', 'Seed packet lot number'), help: L('Indispensable pour une réclamation', 'Needed for any claim') },
    { key: 'seed_treatment', label: L('Traitement des semences', 'Seed treatment'), help: L('ex. enrobage thirame, aucun', 'e.g. thiram coating, none') },
    { key: 'seed_cost', label: L('Coût des semences (FCFA)', 'Seed cost (FCFA)'), type: 'number' },
    { key: 'destination', label: L('Destination prévue', 'Planned destination'), help: L('ex. Serre 1', 'e.g. Greenhouse 1') },
    { key: 'destination_plot_id', label: L('Parcelle de destination', 'Destination plot'), type: 'select', html: plotOptions(app, l?.destination_plot_id ?? prefill.destination_plot_id ?? '', L('Aucune', 'None')) },
    { key: 'target_ready_on', label: L('Date cible de repiquage', 'Target transplanting date'), type: 'date' },
    { key: 'target_leaves', label: L('Feuilles vraies visées', 'Target true leaves'), type: 'number', help: L('Vide : repère de la culture', 'Empty: crop benchmark') },
    { key: 'initial_notes', label: L('Observations initiales', 'Initial notes'), type: 'textarea' },
  ], l ?? { campaign_id: val('nu-campaign') && camps.some((c) => c.id === val('nu-campaign')) ? val('nu-campaign') : camps[0].id, sown_on: today(), crop: 'tomato', ...prefill }, async (v) => {
    whole(v, [['seeds_sown', L('Graines semées', 'Seeds sown')], ['germinated', L('Plants germés', 'Germinated plants')]]);
    const r = await api<{ row: LotRow }>('nursery', { method: l ? 'PUT' : 'POST', body: { kind: 'lot', ...(l ? { id: l.id } : {}), ...v } });
    toast(L(`Lot ${r.row.code} enregistré`, `Lot ${r.row.code} saved`));
    await loadOverview(); await openLot(r.row.id);
  });
}

function germinationForm(l: LotRow) {
  const ref = nurseryRef(l.crop), age = ageOn(l.sown_on, today());
  formDialog(L('Comptage de germination', 'Germination count'), [
    { key: 'germinated', label: L('Plants germés', 'Germinated plants'), type: 'number', required: true, help: `${L('Sur', 'Out of')} ${fmt(l.seeds_sown, 0)} ${L('graines semées', 'seeds sown')}. ${ref ? L(`Levée attendue entre ${ref.emergence[0]} et ${ref.emergence[1]} jours (aujourd’hui J${age}).`, `Emergence expected between ${ref.emergence[0]} and ${ref.emergence[1]} days (today day ${age}).`) : ''}` },
    { key: 'germination_counted_on', label: L('Date du comptage', 'Count date'), type: 'date', required: true },
  ], { germinated: l.germinated, germination_counted_on: l.germination_counted_on ?? today() }, async (v) => {
    whole(v, [['germinated', L('Plants germés', 'Germinated plants')]]);
    await api('nursery', { method: 'PUT', body: { kind: 'lot', id: l.id, ...v } });
    const g = germination(l.seeds_sown, v.germinated);
    toast(L(`Taux de germination : ${fmt(g.rate, 2)} %`, `Germination rate: ${fmt(g.rate, 2)} %`));
    await refresh();
  });
}

/** Observation form with photos and videos; works offline without media. */
function observationDialog(l: LotRow, o?: Obs) {
  const obs = sortObs(cur!.observations), prev = o ? obs.filter((x) => x.observed_on < o.observed_on).at(-1) : obs.at(-1);
  const out = prev ? cur!.transplants.filter((t) => t.transplanted_on >= prev.observed_on).reduce((a, t) => a + t.plants, 0) : 0;
  const v: Record<string, any> = o ? { ...o, heights: o.heights?.join(' ') ?? '' } : { observed_on: today(), alive: prev ? prev.alive - out : l.germinated, dead_cumulative: prev?.dead_cumulative ?? 0 };
  const files: File[] = [], videos: File[] = [];
  const d = document.createElement('dialog');
  d.className = 'rounded-xl p-0 w-[min(760px,96vw)] shadow-2xl backdrop:bg-black/40';
  const num = (k: string, label: string, help = '', req = false) => `<div><label class="label" for="ob-${k}">${esc(label)}${req ? ' *' : ''}</label><input id="ob-${k}" name="${k}" class="input" inputmode="decimal" ${req ? 'required' : ''} value="${esc(v[k] == null ? '' : lang === 'fr' ? String(v[k]).replace('.', ',') : v[k])}"/>${help ? `<p class="text-xs text-gray-500 mt-1">${esc(help)}</p>` : ''}</div>`;
  const sel = (k: string, label: string, o2: Opt[]) => `<div><label class="label" for="ob-${k}">${esc(label)}</label><select id="ob-${k}" name="${k}" class="input">${options(o2, v[k] == null ? '' : String(v[k]), '–')}</select></div>`;
  d.innerHTML = `<form class="p-5 sm:p-6"><h2 class="text-lg font-bold mb-1">${L('Observation (feuille « observation »)', 'Observation (sheet « observation »)')} · ${esc(l.code)}</h2>
    <p class="text-xs text-gray-600 mb-4">${L('Comptez seulement les plants encore en pépinière : les plants repiqués sont déjà enregistrés. Le cumul des morts ne compte jamais deux fois le même plant.', 'Count only the plants still in the nursery: transplanted plants are already recorded. The dead total never counts the same plant twice.')}${prev ? ` ${L('Précédente', 'Previous')} : ${fmtDate(prev.observed_on)}, ${prev.alive} ${L('vivants', 'alive')}, ${prev.dead_cumulative} ${L('morts cumulés', 'dead total')}${out ? `, ${out} ${L('repiqués depuis', 'transplanted since')}` : ''}.` : ''}</p>
    <div class="grid sm:grid-cols-3 gap-4">
      <div><label class="label" for="ob-observed_on">${L('Date', 'Date')} *</label><input id="ob-observed_on" name="observed_on" type="date" class="input" required value="${esc(v.observed_on)}" max="${today()}"/><p id="ob-age" class="text-xs text-gray-500 mt-1"></p></div>
      ${num('alive', L('Plants vivants', 'Living plants'), '', true)}${num('dead_cumulative', L('Plants morts cumulés', 'Dead plants (total)'), '', true)}
      ${num('affected', L('Plants atteints', 'Affected plants'), L('Symptômes ou dégâts', 'Symptoms or damage'))}
      <div class="sm:col-span-2"><label class="label" for="ob-symptoms">${L('Symptômes observés', 'Symptoms seen')}</label><input id="ob-symptoms" name="symptoms" class="input" value="${esc(v.symptoms ?? '')}" placeholder="${L('ex. flétrissement, taches, fonte des semis', 'e.g. wilting, spots, damping-off')}"/></div>
      ${num('height_cm', L('Hauteur moyenne (cm)', 'Mean height (cm)'), L('Vide : calculée depuis les plants mesurés', 'Empty: from the plants measured'))}
      <div class="sm:col-span-2"><label class="label" for="ob-heights">${L('Hauteurs mesurées, plant par plant (cm)', 'Heights measured, plant by plant (cm)')}</label><input id="ob-heights" name="heights" class="input" value="${esc(v.heights ?? '')}" placeholder="8,5 9 10 7,5 …"/><p id="ob-u" class="text-xs text-gray-500 mt-1">${L('Séparées par des espaces ou « ; ». Toujours les mêmes plants repérés, ou au hasard : gardez la même méthode. Donne l’homogénéité du lot.', 'Separated by spaces or ";". Same tagged plants, or at random: keep the same method. Gives the lot’s evenness.')}</p></div>
      ${num('true_leaves', L('Feuilles vraies (moyenne)', 'True leaves (mean)'), L('Sans les cotylédons', 'Without the cotyledons'))}
      ${sel('vigor', L('Vigueur (1 à 5)', 'Vigour (1 to 5)'), scale(VIGOR))}${sel('root_score', L('Motte / racines (1 à 5)', 'Root ball (1 to 5)'), scale(ROOTS))}
      ${num('stem_mm', L('Diamètre de tige (mm)', 'Stem diameter (mm)'))}${num('temp_min', L('Temp. min (°C)', 'Min temp (°C)'))}${num('temp_max', L('Temp. max (°C)', 'Max temp (°C)'))}${num('rh_pct', L('Humidité de l’air (%)', 'Air humidity (%)'))}
      ${sel('moisture', L('Humidité du substrat', 'Substrate moisture'), entries(MOISTURE))}
      <div class="sm:col-span-3"><label class="label" for="ob-notes">${L('Observations', 'Notes')}</label><textarea id="ob-notes" name="notes" class="input" rows="2">${esc(v.notes ?? '')}</textarea></div>
      <div class="sm:col-span-3 flex flex-wrap gap-2 items-center">
        <label class="btn-2 cursor-pointer"><i class="fas fa-camera"></i>${L('Photos', 'Photos')}<input type="file" accept="image/*" capture="environment" multiple class="sr-only" data-files="photo"/></label>
        <label class="btn-2 cursor-pointer"><i class="fas fa-video"></i>${L('Vidéo (50 Mo max)', 'Video (50 MB max)')}<input type="file" accept="video/mp4,video/quicktime,video/webm,video/*" capture="environment" class="sr-only" data-files="video"/></label>
        <span id="ob-media" class="text-xs text-gray-600"></span>
      </div>
    </div>
    <p class="err hidden text-sm text-red-700 mt-4" role="alert"></p>
    <div class="flex justify-end gap-2 mt-6"><button type="button" class="btn-2 cancel">${L('Annuler', 'Cancel')}</button><button class="btn">${L('Enregistrer', 'Save')}</button></div></form>`;
  document.body.append(d);
  const form = d.querySelector('form')!, err = d.querySelector<HTMLElement>('.err')!, btn = form.querySelector<HTMLButtonElement>('.btn')!;
  const keepPhotos = [...(o?.photos ?? [])], keepVideos = [...(o?.videos ?? [])];
  const showMedia = () => { d.querySelector('#ob-media')!.textContent = [keepPhotos.length + files.length && `${keepPhotos.length + files.length} ${L('photo(s)', 'photo(s)')}`, keepVideos.length + videos.length && `${keepVideos.length + videos.length} ${L('vidéo(s)', 'video(s)')}`].filter(Boolean).join(' · '); };
  showMedia();
  const age = () => { const day = (form.elements.namedItem('observed_on') as HTMLInputElement).value; d.querySelector('#ob-age')!.textContent = day ? L(`Jours depuis semis : ${daysBetween(l.sown_on, day)}`, `Days since sowing: ${daysBetween(l.sown_on, day)}`) : ''; };
  age(); (form.elements.namedItem('observed_on') as HTMLInputElement).addEventListener('input', age);
  const parseHeights = (s: string) => s.split(/[;\s]+/).filter(Boolean).map((x) => parseNumber(x));
  form.querySelector('#ob-heights')!.addEventListener('input', (e) => {
    const h = parseHeights((e.target as HTMLInputElement).value), u = h.every(Number.isFinite) ? uniformity(h) : null;
    d.querySelector('#ob-u')!.textContent = u ? L(`${u.n} plant(s) · moyenne ${fmt(u.mean, 2)} cm${u.cv != null ? ` · CV ${fmt(u.cv, 0)} %` : ''}`, `${u.n} plant(s) · mean ${fmt(u.mean, 2)} cm${u.cv != null ? ` · CV ${fmt(u.cv, 0)} %` : ''}`) : L('Valeur illisible', 'Unreadable value');
  });
  form.querySelectorAll<HTMLInputElement>('[data-files]').forEach((i) => i.addEventListener('change', () => {
    const list = i.dataset.files === 'photo' ? files : videos, max = i.dataset.files === 'photo' ? 6 - keepPhotos.length : 2 - keepVideos.length;
    list.push(...(i.files ?? []));
    if (list.length > max) { list.length = Math.max(0, max); toast(i.dataset.files === 'photo' ? L('6 photos au maximum.', '6 photos at most.') : L('2 vidéos au maximum.', '2 videos at most.'), false); }
    i.value = ''; showMedia();
  }));
  d.addEventListener('close', () => d.remove());
  d.querySelector('.cancel')!.addEventListener('click', () => d.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.classList.add('hidden'); btn.disabled = true;
    try {
      const get = (k: string) => (form.elements.namedItem(k) as HTMLInputElement).value.trim();
      const n = (k: string, label: string) => { const s = get(k); if (!s) return null; const x = parseNumber(s); if (!Number.isFinite(x)) throw new Error(`${label} : ${L('nombre invalide', 'not a valid number')}`); return x; };
      const heights = get('heights') ? parseHeights(get('heights')) : [];
      if (heights.some((x) => !Number.isFinite(x))) throw new Error(L('Hauteurs mesurées : valeur illisible.', 'Heights measured: unreadable value.'));
      const body: Record<string, any> = {
        kind: 'observation', lot_id: l.id, observed_on: get('observed_on'), alive: n('alive', L('Plants vivants', 'Living plants')), dead_cumulative: n('dead_cumulative', L('Plants morts cumulés', 'Dead plants')),
        affected: n('affected', L('Plants atteints', 'Affected plants')), symptoms: get('symptoms') || null, height_cm: n('height_cm', L('Hauteur', 'Height')), heights: heights.length ? heights : null,
        true_leaves: n('true_leaves', L('Feuilles vraies', 'True leaves')), vigor: get('vigor') ? Number(get('vigor')) : null, root_score: get('root_score') ? Number(get('root_score')) : null,
        stem_mm: n('stem_mm', L('Diamètre de tige', 'Stem diameter')), temp_min: n('temp_min', 'Temp. min'), temp_max: n('temp_max', 'Temp. max'), rh_pct: n('rh_pct', L('Humidité', 'Humidity')), moisture: get('moisture') || null, notes: get('notes') || null,
      };
      whole(body, [['alive', L('Plants vivants', 'Living plants')], ['dead_cumulative', L('Plants morts cumulés', 'Dead plants')], ['affected', L('Plants atteints', 'Affected plants')]]);
      if (body.alive == null || body.dead_cumulative == null) throw new Error(L('Indiquez les plants vivants et morts cumulés.', 'Enter living and dead plants.'));
      if (files.length || videos.length) {
        if (!navigator.onLine) throw new Error(L('Les photos et vidéos demandent une connexion. Enregistrez sans elles, puis ajoutez-les au retour du réseau.', 'Photos and videos need a connection. Save without them, then add them when the network returns.'));
        btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${L('Envoi des médias…', 'Sending media…')}`;
        for (const f of files.splice(0)) keepPhotos.push(await uploadPhoto(f));
        for (const f of videos.splice(0)) keepVideos.push(await uploadVideo(f));
      }
      body.photos = keepPhotos; body.videos = keepVideos;
      const r = o ? await api('nursery', { method: 'PUT', body: { ...body, id: o.id } }) : await send({ ...body, client_id: `nursery:obs:${uid()}` });
      d.close(); saved(r); await refresh();
    } catch (x) { err.textContent = x instanceof TypeError ? L('Pas de connexion.', 'No connection.') : (x as Error).message; err.classList.remove('hidden'); }
    finally { btn.disabled = false; btn.textContent = L('Enregistrer', 'Save'); }
  });
  d.showModal();
}

function inputForm(l: LotRow, i?: Inp) {
  const kinds = ['fertilizer', 'biostimulant', 'amendment'], f = (n: number) => i?.fertilizers[n];
  const slot = (n: number): FormField[] => [
    { key: `f${n}_product`, label: `${L('Engrais', 'Fertilizer')} ${n + 1} : ${L('registre', 'register')}`, type: 'select', html: productOpts(kinds, f(n)?.product_id) },
    { key: `f${n}_name`, label: `${L('Engrais', 'Fertilizer')} ${n + 1} : ${L('nom exact', 'exact name')}` },
    { key: `f${n}_qty`, label: `${L('Engrais', 'Fertilizer')} ${n + 1} : ${L('quantité', 'quantity')}`, type: 'number' },
    { key: `f${n}_unit`, label: `${L('Engrais', 'Fertilizer')} ${n + 1} : ${L('unité', 'unit')}`, type: 'select', options: [['g', L('g (solide)', 'g (solid)')], ['mL', L('mL (liquide)', 'mL (liquid)')]] },
  ];
  const values: Record<string, any> = i ? { ...i } : { applied_on: today(), kind: 'fertigation', method: 'manual' };
  [0, 1, 2].forEach((n) => { values[`f${n}_product`] = f(n)?.product_id ?? ''; values[`f${n}_name`] = f(n)?.product_id ? '' : f(n)?.name ?? ''; values[`f${n}_qty`] = f(n)?.quantity ?? null; values[`f${n}_unit`] = f(n)?.unit ?? 'g'; });
  formDialog(L('Apport d’eau ou d’engrais (feuille « Apports eau_engrais »)', 'Water or fertilizer (sheet « Apports eau_engrais »)'), [
    { key: 'applied_on', label: L('Date de l’opération', 'Date'), type: 'date', required: true },
    { key: 'kind', label: L('Type d’apport', 'Type'), type: 'select', options: entries(KIND), required: true, help: L('Irrigation simple : eau claire. Fertigation : eau + engrais dissous.', 'Plain irrigation: clear water. Fertigation: water + dissolved fertilizer.') },
    { key: 'water_l', label: L('Volume d’eau (L)', 'Water volume (L)'), type: 'number', help: L('Volume réellement utilisé pour ce lot', 'Volume really used for this lot') },
    { key: 'method', label: L('Méthode d’application', 'Method'), type: 'select', options: entries(IN_METHOD) },
    ...slot(0), ...slot(1), ...slot(2),
    { key: 'ph', label: L('pH de la solution', 'Solution pH'), type: 'number', help: L('Mesuré au pH-mètre', 'Measured with a pH meter') },
    { key: 'ec', label: 'EC (mS/cm)', type: 'number', help: L('Mesurée au conductimètre', 'Measured with an EC meter') },
    { key: 'notes', label: L('Observations', 'Notes'), type: 'textarea' },
  ], values, async (v) => {
    const fertilizers: Fertilizer[] = [];
    for (const n of [0, 1, 2]) {
      const p = product(v[`f${n}_product`]), name = v[`f${n}_name`] ?? p?.name, q = v[`f${n}_qty`];
      if (!p && !v[`f${n}_name`] && q == null) continue;
      if (!name || q == null || q <= 0) throw new Error(L(`Engrais ${n + 1} : indiquez le nom et une quantité positive.`, `Fertilizer ${n + 1}: enter the name and a positive quantity.`));
      fertilizers.push({ name, product_id: p?.id ?? null, quantity: q, unit: v[`f${n}_unit`] === 'mL' ? 'mL' : 'g' });
    }
    // The form's "kind" field is the type of input; the API's "kind" names the sheet.
    const row = { lot_id: l.id, applied_on: v.applied_on, water_l: v.water_l, fertilizers, ph: v.ph, ec: v.ec, method: v.method, notes: v.notes };
    const r = i ? await api('nursery', { method: 'PUT', body: { kind: 'input', id: i.id, input_kind: v.kind, ...row } }) : await send({ kind: 'input', input_kind: v.kind, ...row, client_id: `nursery:in:${uid()}` });
    saved(r); await refresh();
  });
}

function treatmentForm(l: LotRow, t?: Trt) {
  formDialog(L('Traitement (feuille « Traitement »)', 'Treatment (sheet « Traitement »)'), [
    { key: 'treated_on', label: L('Date du traitement', 'Treatment date'), type: 'date', required: true },
    { key: 'reason', label: L('Motif', 'Reason'), type: 'select', options: entries(REASON), required: true },
    { key: 'target', label: L('Maladie ou ravageur visé', 'Disease or pest aimed at') },
    { key: 'product_id', label: L('Produit du registre', 'Product from the register'), type: 'select', html: productOpts(['phyto', 'biocontrol', 'biostimulant', 'other'], t?.product_id) },
    { key: 'product_name', label: L('Nom commercial (si hors registre)', 'Trade name (if not in the register)') },
    { key: 'active_ingredient', label: L('Matière active', 'Active ingredient'), help: L('Vide : celle du registre', 'Empty: from the register') },
    { key: 'category', label: L('Catégorie de produit', 'Product category'), type: 'select', options: entries(CATEGORY), required: true },
    { key: 'dose', label: L('Dose appliquée', 'Dose applied'), type: 'number', required: true },
    { key: 'dose_unit', label: L('Unité de la dose', 'Dose unit'), type: 'select', options: TREATMENT_UNITS.map((u): Opt => [u, u]), required: true, help: L('mL pour les liquides, g pour les solides', 'mL for liquids, g for solids') },
    { key: 'volume_l', label: L('Volume de bouillie (L)', 'Spray volume (L)'), type: 'number' },
    { key: 'method', label: L('Méthode d’application', 'Method'), type: 'select', options: entries(TR_METHOD), required: true },
    { key: 'operator', label: L('Opérateur', 'Operator') },
    { key: 'code', label: 'ID_traitement', help: L('Vide : TRT-année-001, 002…', 'Empty: TRT-year-001, 002…') },
    { key: 'notes', label: L('Observations', 'Notes'), type: 'textarea', help: L('La dose doit respecter l’étiquette du produit et les consignes du responsable agronomique.', 'The dose must follow the product label and the agronomy lead’s instructions.') },
  ], t ? { ...t, product_name: t.product_id ? '' : t.product_name } : { treated_on: today(), reason: 'preventive', category: 'fungicide', dose_unit: 'mL/L', method: 'spray' }, async (v) => {
    const p = product(v.product_id), name = v.product_name ?? p?.name;
    if (!name) throw new Error(L('Choisissez un produit du registre ou saisissez son nom.', 'Choose a product from the register or type its name.'));
    const body = { ...v, kind: 'treatment', lot_id: l.id, product_id: p?.id ?? null, product_name: name, active_ingredient: v.active_ingredient ?? (p ? null : null) };
    const r = t ? await api('nursery', { method: 'PUT', body: { ...body, id: t.id } }) : await send({ ...body, client_id: `nursery:trt:${uid()}` });
    saved(r); await refresh();
  });
}

function transplantForm(l: LotRow, t?: Tpl) {
  const s = cur!.summary, cycles = app.cycles.filter((c) => c.crop === l.crop && !c.ended_on || c.id === t?.cycle_id);
  const cycleHtml = `<option value="">${L('— Aucune pour l’instant —', '— None for now —')}</option>${app.canEdit && !t ? `<option value="__new">${L('+ Créer la plantation sur cette parcelle, plantée ce jour', '+ Create the planting on this plot, planted that day')}</option>` : ''}${options(cycles.map((c): Opt => [c.id, `${app.plot(c.plot_id)?.name ?? ''} · ${cropName(c.crop)} ${c.variety ?? ''} · ${fmtDate(c.planted_on)}`]), t?.cycle_id)}`;
  formDialog(L('Repiquage au champ', 'Transplanting to the field'), [
    { key: 'transplanted_on', label: L('Date de repiquage', 'Transplanting date'), type: 'date', required: true },
    { key: 'plants', label: L('Plants repiqués', 'Plants transplanted'), type: 'number', required: true, help: s.remaining == null ? '' : L(`Disponibles : ${fmt(s.remaining + (t?.plants ?? 0), 0)}`, `Available: ${fmt(s.remaining + (t?.plants ?? 0), 0)}`) },
    { key: 'plot_id', label: L('Parcelle', 'Plot'), type: 'select', html: plotOptions(app, t?.plot_id ?? l.destination_plot_id ?? '', L('Choisir…', 'Choose…')), required: true },
    { key: 'cycle_id', label: L('Plantation (suivi de la culture)', 'Planting (crop follow-up)'), type: 'select', html: cycleHtml, wide: true, help: L('Relie le lot à sa culture : traçabilité de la graine à la récolte.', 'Links the lot to its crop: traceability from seed to harvest.') },
    { key: 'notes', label: L('Observations', 'Notes'), type: 'textarea' },
  ], t ?? { transplanted_on: today(), plants: s.remaining, plot_id: l.destination_plot_id ?? '' }, async (v) => {
    whole(v, [['plants', L('Plants repiqués', 'Plants transplanted')]]);
    const create = v.cycle_id === '__new';
    const body = { ...v, kind: 'transplant', lot_id: l.id, cycle_id: create ? null : v.cycle_id, create_cycle: create };
    const r = t ? await api('nursery', { method: 'PUT', body: { ...body, id: t.id } }) : await send({ ...body, client_id: `nursery:tpl:${uid()}` });
    saved(r, r?.cycle_created ? L('Repiquage enregistré, plantation créée', 'Transplant saved, planting created') : undefined);
    if (r?.cycle_created) location.reload(); else await refresh();
  });
}

function diagnoseDialog(l: LotRow) {
  const d = document.createElement('dialog');
  d.className = 'rounded-xl p-0 w-[min(620px,94vw)] shadow-2xl backdrop:bg-black/40';
  d.innerHTML = `<form class="p-5 sm:p-6 space-y-4"><h2 class="text-lg font-bold">${L('Diagnostic photo IA des plants', 'AI photo diagnosis of the seedlings')} · ${esc(l.code)}</h2>
    <p class="text-sm text-gray-700">${L('1 à 4 photos nettes : plant entier, feuille atteinte de près, racines si possible. L’âge, le substrat, les apports et traitements du lot sont envoyés avec les photos. Le résultat reste une proposition à valider par l’ingénieur.', '1 to 4 sharp photos: whole plant, close-up of the affected leaf, roots if possible. The lot’s age, substrate, feeding and treatments are sent with the photos. The result stays a proposal for the engineer to review.')}</p>
    <label class="btn-2 cursor-pointer"><i class="fas fa-camera"></i>${L('Choisir les photos', 'Choose photos')}<input type="file" accept="image/*" capture="environment" multiple class="sr-only"/></label> <span class="cnt text-sm text-gray-600"></span>
    <div><label class="label" for="dg-s">${L('Symptômes observés', 'Symptoms seen')}</label><textarea id="dg-s" class="input" rows="3"></textarea></div>
    <div class="out"></div><p class="err hidden text-sm text-red-700" role="alert"></p>
    <div class="flex justify-end gap-2"><button type="button" class="btn-2 cancel">${L('Fermer', 'Close')}</button><button class="btn go">${L('Analyser', 'Analyse')}</button></div></form>`;
  document.body.append(d);
  const files: File[] = [], err = d.querySelector<HTMLElement>('.err')!, go = d.querySelector<HTMLButtonElement>('.go')!;
  d.querySelector<HTMLInputElement>('input[type=file]')!.addEventListener('change', (e) => { const i = e.target as HTMLInputElement; files.push(...(i.files ?? [])); files.splice(4); i.value = ''; d.querySelector('.cnt')!.textContent = `${files.length} ${L('photo(s)', 'photo(s)')}`; });
  d.addEventListener('close', () => { d.remove(); if (go.dataset.done) void refresh(); });
  d.querySelector('.cancel')!.addEventListener('click', () => d.close());
  d.querySelector('form')!.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!files.length) { err.textContent = L('Ajoutez au moins une photo.', 'Add at least one photo.'); err.classList.remove('hidden'); return; }
    err.classList.add('hidden'); go.disabled = true; go.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${L('Analyse (1 à 2 min)…', 'Analysing (1 to 2 min)…')}`;
    try {
      const photos: string[] = [];
      for (const f of files) photos.push(await uploadPhoto(f));
      const { row } = await api<{ row: Diag }>('diagnose', { method: 'POST', body: { photos, crop: l.crop, lot_id: l.id, symptoms: (d.querySelector('#dg-s') as HTMLTextAreaElement).value, lang } });
      go.dataset.done = '1'; go.classList.add('hidden');
      d.querySelector('.out')!.innerHTML = note(`<p class="font-semibold">${esc(HEALTH[row.result.health] ?? '')}</p><ul class="list-disc pl-5 mt-1">${row.result.hypotheses.slice(0, 3).map((h) => `<li>${esc(h.name)} <span class="text-gray-600">(${esc(h.confidence)})</span></li>`).join('')}</ul><p class="mt-2"><a class="underline" href="/agronomy/diagnosis/">${L('Voir le détail et valider', 'See details and review')}</a></p>`, 'bg-emerald-50 text-emerald-900');
    } catch (x) { err.textContent = (x as Error).message; err.classList.remove('hidden'); go.disabled = false; go.textContent = L('Analyser', 'Analyse'); }
  });
  d.showModal();
}

function lotMedia(l: LotRow) {
  const i = document.createElement('input');
  i.type = 'file'; i.accept = 'image/*,video/mp4,video/quicktime,video/webm'; i.multiple = true;
  i.addEventListener('change', () => void busy(null, async () => {
    const photos = [...l.photos], videos = [...l.videos];
    toast(L('Envoi en cours…', 'Uploading…'));
    for (const f of i.files ?? []) {
      if (f.type.startsWith('video/')) { if (videos.length >= 2) throw new Error(L('2 vidéos au maximum par lot.', '2 videos at most per lot.')); videos.push(await uploadVideo(f)); }
      else { if (photos.length >= 6) throw new Error(L('6 photos au maximum par lot.', '6 photos at most per lot.')); photos.push(await uploadPhoto(f)); }
    }
    await api('nursery', { method: 'PUT', body: { kind: 'lot', id: l.id, photos, videos } });
    toast(L('Médias ajoutés', 'Media added')); await refresh();
  }));
  i.click();
}

// ── Sowing planner ────────────────────────────────────────────────────────
function planTab() {
  const varieties = [...new Set((ov?.lots ?? []).map((l) => l.variety))].sort();
  $('tab-plan').innerHTML = `<section class="card p-5 space-y-4"><div><h3 class="card-title mb-1">${L('Combien de graines semer, et quand ?', 'How many seeds to sow, and when?')}</h3><p class="text-sm text-gray-700">${L('À partir du nombre de plants voulus au champ et de la date de repiquage. Les taux viennent de vos propres lots de la même variété quand ils existent, sinon des repères de la culture.', 'From the plants wanted in the field and the transplanting date. Rates come from your own lots of the same variety when there are any, else from crop benchmarks.')}</p></div>
    <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div><label class="label" for="pp-crop">${L('Culture', 'Crop')}</label><select id="pp-crop" class="input">${options(cropOpts(), 'tomato')}</select></div>
      <div><label class="label" for="pp-variety">${L('Variété', 'Variety')}</label><input id="pp-variety" class="input" list="pp-vars"/><datalist id="pp-vars">${varieties.map((v) => `<option value="${esc(v)}">`).join('')}</datalist></div>
      <div><label class="label" for="pp-plot">${L('Parcelle (optionnel)', 'Plot (optional)')}</label><select id="pp-plot" class="input">${plotOptions(app, '', L('Aucune', 'None'))}</select></div>
      <div><label class="label" for="pp-density">${L('Densité (plants/m²)', 'Density (plants/m²)')}</label><input id="pp-density" class="input" inputmode="decimal"/></div>
      <div><label class="label" for="pp-plants">${L('Plants voulus au champ', 'Plants wanted in the field')}</label><input id="pp-plants" class="input" inputmode="decimal"/></div>
      <div><label class="label" for="pp-date">${L('Date de repiquage voulue', 'Wanted transplanting date')}</label><input id="pp-date" type="date" class="input" value="${addDays(today(), 35)}"/></div>
      <div><label class="label" for="pp-germ">${L('Germination attendue (%)', 'Expected germination (%)')}</label><input id="pp-germ" class="input" inputmode="decimal"/></div>
      <div><label class="label" for="pp-surv">${L('Survie en pépinière (%)', 'Nursery survival (%)')}</label><input id="pp-surv" class="input" inputmode="decimal"/></div>
      <div><label class="label" for="pp-safety">${L('Marge de sécurité (%)', 'Safety margin (%)')}</label><input id="pp-safety" class="input" inputmode="decimal" value="10"/></div>
      <div><label class="label" for="pp-days">${L('Durée en pépinière (jours)', 'Days in the nursery')}</label><input id="pp-days" class="input" inputmode="decimal"/></div>
      <div><label class="label" for="pp-cells">${L('Alvéoles par plaque', 'Cells per tray')}</label><input id="pp-cells" class="input" inputmode="decimal" value="104"/></div>
    </div><p id="pp-src" class="text-xs text-gray-600"></p><div id="pp-out"></div></section>`;
  const history = () => {
    const crop = val('pp-crop'), v = val('pp-variety').toLowerCase(), all = (ov?.lots ?? []).filter((l) => l.crop === crop), same = all.filter((l) => v && l.variety.toLowerCase() === v);
    const use = same.length ? same : all, m = (xs: (number | null)[]) => { const y = xs.filter((x): x is number => x != null); return y.length ? { v: y.reduce((a, b) => a + b, 0) / y.length, n: y.length } : null; };
    return { germ: m(use.map((l) => l.summary.germinationRate)), surv: m(use.map((l) => (l.summary.phase === 'transplanted' || l.status !== 'active' ? l.summary.survivalPct : null))), days: m(use.map((l) => l.days_in_nursery)), label: same.length ? L(`variété ${val('pp-variety')}`, `variety ${val('pp-variety')}`) : L('toutes variétés de la culture', 'every variety of the crop') };
  };
  const fill = () => {
    const ref = nurseryRef(val('pp-crop')), h = history(), src: string[] = [];
    const set = (id: string, x: { v: number; n: number } | null, fallback: number | null, what: string) => {
      if (x) { $<HTMLInputElement>(id).placeholder = fmt(x.v, 1); src.push(L(`${what} : moyenne de ${x.n} lot(s), ${h.label}`, `${what}: mean of ${x.n} lot(s), ${h.label}`)); }
      else { $<HTMLInputElement>(id).placeholder = fallback == null ? '' : fmt(fallback, 1); if (fallback != null) src.push(L(`${what} : repère de la culture`, `${what}: crop benchmark`)); }
    };
    set('pp-germ', h.germ, ref?.minGermination ?? 85, L('germination', 'germination'));
    set('pp-surv', h.surv, 90, L('survie', 'survival'));
    set('pp-days', h.days, ref ? Math.round((ref.ready[0] + ref.ready[1]) / 2) : null, L('durée', 'duration'));
    $('pp-src').textContent = src.join(' · ') + (src.length ? L('. Champs vides : valeur grisée utilisée.', '. Empty fields: the grey value is used.') : '');
    calc();
  };
  const v2 = (id: string) => numVal(id) ?? (($<HTMLInputElement>(id).placeholder && parseNumber($<HTMLInputElement>(id).placeholder)) || null);
  const calc = () => {
    const plot = app.plot(val('pp-plot')), dens = numVal('pp-density'), area = plot?.area_m2 ?? null;
    if (plot && area && dens && !val('pp-plants')) $<HTMLInputElement>('pp-plants').placeholder = fmt(Math.round(area * dens), 0);
    const plants = v2('pp-plants'), p = sowingPlan({ plants: plants ?? 0, germinationPct: v2('pp-germ') ?? 0, survivalPct: v2('pp-surv') ?? 0, safetyPct: numVal('pp-safety') ?? 0, transplantOn: val('pp-date') || null, nurseryDays: v2('pp-days') });
    const cells = numVal('pp-cells');
    $('pp-out').innerHTML = !p ? note(L('Indiquez le nombre de plants voulus (ou une parcelle et une densité) et des taux entre 1 et 100 %.', 'Enter the plants wanted (or a plot and a density) and rates between 1 and 100 %.')) : `<div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
      ${tile(L('Graines à semer', 'Seeds to sow'), fmt(p.seeds, 0), L(`${fmt(plants, 0)} ÷ (${fmt(p.germinationPct, 1)} % × ${fmt(p.survivalPct, 1)} %) + ${fmt(numVal('pp-safety') ?? 0, 0)} %`, `${fmt(plants, 0)} ÷ (${fmt(p.germinationPct, 1)} % × ${fmt(p.survivalPct, 1)} %) + ${fmt(numVal('pp-safety') ?? 0, 0)} %`), 'text-emerald-700')}
      ${tile(L('Date de semis', 'Sowing date'), p.sowOn ? fmtDate(p.sowOn) : '–', p.sowOn && p.sowOn < today() ? L('Déjà passée : repiquage plus tard ou plants plus jeunes', 'Already past: transplant later or younger plants') : '', p.sowOn && p.sowOn < today() ? 'text-red-700' : '')}
      ${tile(L('Plaques', 'Trays'), cells && cells > 0 ? fmt(Math.ceil(p.seeds / cells), 0) : '–', cells ? L(`${fmt(cells, 0)} alvéoles par plaque`, `${fmt(cells, 0)} cells per tray`) : '')}
      ${tile(L('Plants attendus', 'Plants expected'), fmt(p.plantsExpected, 0), L('Sans compter la marge', 'Before the margin'))}</div>
      ${app.canCollect ? `<div class="mt-4"><button class="btn" data-do="plan-lot"><i class="fas fa-seedling"></i>${L('Créer ce semis', 'Create this sowing')}</button></div>` : ''}`;
    $('pp-out').dataset.plan = p ? JSON.stringify({ seeds_sown: p.seeds, sown_on: p.sowOn && p.sowOn >= today() ? today() : p.sowOn ?? today(), target_ready_on: val('pp-date') || null, crop: val('pp-crop'), variety: val('pp-variety') || null, destination_plot_id: val('pp-plot') || null, trays: cells ? Math.ceil(p.seeds / cells) : null }) : '';
  };
  $('pp-crop').addEventListener('change', fill); $('pp-variety').addEventListener('change', fill);
  for (const id of ['pp-plot', 'pp-density', 'pp-plants', 'pp-date', 'pp-germ', 'pp-surv', 'pp-safety', 'pp-days', 'pp-cells']) $(id).addEventListener('input', calc);
  $('pp-plot').addEventListener('change', () => { const c = app.cycle(val('pp-plot')); if (c?.density_m2 && !val('pp-density')) $<HTMLInputElement>('pp-density').value = String(c.density_m2); calc(); });
  fill();
}

// ── Comparison ────────────────────────────────────────────────────────────
function compareTab() {
  const by = (sessionStorage.getItem('nu-by') as 'variety' | 'seed_origin' | 'substrate' | 'container' | 'crop') || 'variety';
  const results: LotResult[] = (ov?.lots ?? []).filter((l) => l.status !== 'discarded').map((l) => ({ lot: l, summary: l.summary, daysInNursery: l.days_in_nursery, yieldTha: l.yield_tha }));
  const groups: Group[] = compare(results, by), BY: Opt[] = [['variety', L('Variété', 'Variety')], ['seed_origin', L('Fournisseur de semences', 'Seed supplier')], ['substrate', L('Substrat', 'Substrate')], ['container', L('Contenant', 'Container')], ['crop', L('Culture', 'Crop')]];
  const label = (k: string) => (by === 'crop' ? cropName(k) : k);
  $('tab-compare').innerHTML = `<section class="card p-5"><div class="flex flex-wrap items-end gap-3 mb-4"><div><label class="label" for="cmp-by">${L('Comparer par', 'Compare by')}</label><select id="cmp-by" class="input">${options(BY, by)}</select></div><p class="text-sm text-gray-700 flex-1 min-w-[240px]">${L('Quel choix donne le plus de plants sains, le plus vite et le moins cher ? Le rendement vient des récoltes enregistrées sur les plantations issues des lots.', 'Which choice gives the most healthy plants, fastest and cheapest? Yield comes from the harvests recorded on the plantings the lots became.')}</p></div>
    ${groups.length ? `<div class="overflow-x-auto"><table class="tbl"><thead><tr><th>${esc(BY.find((b) => b[0] === by)![1])}</th><th class="num">${L('Lots', 'Lots')}</th><th class="num">${L('Germination', 'Germination')}</th><th class="num">${L('Survie', 'Survival')}</th><th class="num">${L('Jours en pépinière', 'Days in nursery')}</th><th class="num">${L('Coût / plant', 'Cost / plant')}</th><th class="num">${L('Rendement', 'Yield')}</th></tr></thead><tbody>${groups.map((g, i) => `<tr><td>${i === 0 && groups.length > 1 ? '<i class="fas fa-trophy text-amber-500 mr-1"></i>' : ''}${esc(label(g.key))}</td><td class="num">${g.lots}</td><td class="num">${pct(g.germination)}</td><td class="num">${pct(g.survival)}</td><td class="num">${fmt(g.days, 1)}</td><td class="num">${g.costPerPlant == null ? '–' : `${fmt(g.costPerPlant, 1)} FCFA`}</td><td class="num">${g.yieldTha == null ? '–' : `${fmt(g.yieldTha, 1)} t/ha`}</td></tr>`).join('')}</tbody></table></div>
    <p class="text-xs text-gray-600 mt-2">${L('Classement : germination × survie. Avec un seul lot par groupe, l’écart peut venir du hasard : comparez sur plusieurs lots.', 'Ranking: germination × survival. With one lot per group, a gap may be chance: compare over several lots.')}</p>` : `<p class="text-sm text-gray-600">${L('Pas encore de lots.', 'No lots yet.')}</p>`}</section>
    <div class="grid lg:grid-cols-2 gap-6"><section class="card p-5"><h3 class="card-title">${L('Germination moyenne', 'Mean germination')}</h3><div id="cmp-g"></div></section><section class="card p-5"><h3 class="card-title">${L('Survie moyenne', 'Mean survival')}</h3><div id="cmp-s"></div></section></div>`;
  barChart($('cmp-g'), groups.filter((g) => g.germination != null).map((g) => ({ label: label(g.key), value: g.germination! })), { label: L('Germination', 'Germination'), unit: '%' });
  barChart($('cmp-s'), groups.filter((g) => g.survival != null).map((g) => ({ label: label(g.key), value: g.survival! })), { label: L('Survie', 'Survival'), unit: '%' });
  $('cmp-by').addEventListener('change', () => { sessionStorage.setItem('nu-by', val('cmp-by')); compareTab(); });
}

// ── Excel import / export ─────────────────────────────────────────────────
let parsed: Parsed | null = null;
function dataTab() {
  $('tab-data').innerHTML = `<section class="card p-5"><h3 class="card-title">${L('Télécharger', 'Download')}</h3><p class="text-sm text-gray-700 mb-4">${L('Classeur Excel au format du modèle pépinière (mêmes feuilles et mêmes noms de colonnes que le dictionnaire des variables), avec les colonnes calculées remplies, plus les feuilles Repiquage et Synthèse.', 'Excel workbook in the nursery template layout (same sheets and column names as the variable dictionary), with computed columns filled, plus Transplanting and Summary sheets.')}</p>
      <div class="flex flex-wrap gap-2"><button class="btn" data-do="export"><i class="fas fa-file-excel"></i>${L('Toutes les données', 'All data')}</button><button class="btn-2" data-do="template"><i class="fas fa-file"></i>${L('Modèle vide', 'Empty template')}</button></div></section>
    ${app.canCollect ? `<section class="card p-5 space-y-4"><h3 class="card-title">${L('Importer un classeur rempli', 'Import a filled workbook')}</h3><p class="text-sm text-gray-700">${L('Le fichier Modele_suivi_pepiniere (ou un export de cette page). Les lots déjà présents sont gardés tels quels ; importer deux fois le même fichier n’ajoute rien. Chaque ligne passe les mêmes contrôles qu’une saisie.', 'The Modele_suivi_pepiniere file (or an export from this page). Lots already present are kept as they are; importing the same file twice adds nothing. Each row gets the same checks as a manual entry.')}</p>
      <div class="grid sm:grid-cols-3 gap-4">
        <div><label class="label" for="im-campaign">${L('Campagne pour les lots sans « Campagne »', 'Campaign for lots without « Campagne »')}</label><select id="im-campaign" class="input">${options((ov?.campaigns ?? []).filter((c) => c.status === 'active').map((c): Opt => [c.id, c.code]), val('nu-campaign'), L('Choisir…', 'Choose…'))}</select></div>
        ${app.canEdit ? `<div><label class="label" for="im-project">${L('Projet des campagnes nouvelles', 'Project of new campaigns')}</label><select id="im-project" class="input">${options(app.projects.map((p): Opt => [p.id, p.name]), app.projects[0]?.id)}</select></div>` : ''}
        <div><label class="label" for="im-unit">${L('Unité des doses du fichier', 'Dose unit of the file')}</label><select id="im-unit" class="input">${options(TREATMENT_UNITS.map((u): Opt => [u, u]), '', L('Choisir…', 'Choose…'))}</select><p class="text-xs text-gray-500 mt-1">${L('Le modèle ne précise pas l’unité de Dose_appliquée.', 'The template does not state the unit of Dose_appliquée.')}</p></div>
      </div>
      <label class="btn-2 cursor-pointer"><i class="fas fa-file-import"></i>${L('Choisir le fichier .xlsx', 'Choose the .xlsx file')}<input id="im-file" type="file" accept=".xlsx" class="sr-only"/></label>
      <div id="im-out"></div></section>` : ''}`;
  $('im-file')?.addEventListener('change', (e) => void busy(null, async () => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    parsed = parseWorkbook(await readXLSXSheets(new Uint8Array(await f.arrayBuffer())), (val('im-unit') || null) as any);
    showParsed();
  }));
  $('im-unit')?.addEventListener('change', () => { if (parsed) toast(L('Rechoisissez le fichier pour appliquer l’unité.', 'Choose the file again to apply the unit.')); });
}
function showParsed() {
  const p = parsed!;
  $('im-out').innerHTML = `<div class="grid grid-cols-2 sm:grid-cols-4 gap-3">${tile(L('Lots', 'Lots'), String(p.lots.length))}${tile(L('Observations', 'Observations'), String(p.observations.length))}${tile(L('Apports', 'Inputs'), String(p.inputs.length))}${tile(L('Traitements', 'Treatments'), String(p.treatments.length))}</div>
    ${p.problems.length ? `<div class="mt-3">${note(`<b>${L('Lignes non reprises', 'Rows not taken')} :</b><ul class="list-disc pl-5 mt-1">${p.problems.slice(0, 30).map((x) => `<li>${esc(x.sheet)}${x.row ? ` ${L('ligne', 'row')} ${x.row}` : ''} : ${esc(x[lang])}</li>`).join('')}</ul>`)}</div>` : ''}
    <button class="btn mt-4" data-do="import"><i class="fas fa-upload"></i>${L('Importer', 'Import')}</button><div id="im-log" class="text-sm mt-3"></div>`;
}
async function runImport(btn: HTMLButtonElement) {
  const p = parsed!, log = $('im-log'), problems: string[] = [];
  let done = 0, skipped = 0;
  const total = p.lots.length + p.observations.length + p.inputs.length + p.treatments.length;
  const step = () => { log.textContent = L(`${done + skipped} / ${total} ligne(s) traitée(s)…`, `${done + skipped} / ${total} row(s) processed…`); };
  await busy(btn, async () => {
    await loadOverview();
    const codes = new Map((ov?.lots ?? []).map((l) => [l.code.toUpperCase(), l])), camps = new Map((ov?.campaigns ?? []).map((c) => [c.code.toUpperCase(), c]));
    for (const l of p.lots) {
      try {
        if (codes.has(l.code.toUpperCase())) { skipped++; step(); continue; }
        let camp = l.campaign ? camps.get(l.campaign.toUpperCase()) : (ov?.campaigns ?? []).find((c) => c.id === val('im-campaign'));
        if (!camp && l.campaign) {
          if (!app.canEdit) throw new Error(L(`Campagne ${l.campaign} absente : demandez au data agronome de la créer.`, `Campaign ${l.campaign} missing: ask the data engineer to create it.`));
          camp = (await api<{ row: Campaign }>('nursery', { method: 'POST', body: { kind: 'campaign', project_id: val('im-project'), code: l.campaign, started_on: l.sown_on } })).row;
          camps.set(camp.code.toUpperCase(), camp);
        }
        if (!camp) throw new Error(L('Choisissez la campagne des lots sans « Campagne ».', 'Choose the campaign of lots without « Campagne ».'));
        const { campaign: _c, ...rest } = l;
        const r = await api<{ row: Listed }>('nursery', { method: 'POST', body: { kind: 'lot', campaign_id: camp.id, ...rest } });
        codes.set(r.row.code.toUpperCase(), r.row); done++;
      } catch (e) { problems.push(`${l.code} : ${(e as Error).message}`); }
      step();
    }
    const lotId = (code: string) => codes.get(code.toUpperCase())?.id;
    // Rows already in the platform (entered in the app or imported before) are not added twice,
    // so importing an export again changes nothing.
    const have = (await api<Overview>('nursery?full=1')).rows!, num = (x: unknown) => (x == null || x === '' ? '' : String(Number(x)));
    const sig = {
      observation: (lot: string, o: any) => [lot, o.observed_on, num(o.alive), num(o.dead_cumulative)].join('|'),
      input: (lot: string, i: any) => [lot, i.applied_on, i.kind ?? i.input_kind, num(i.water_l), (i.fertilizers ?? []).map((f: any) => `${String(f.name).trim().toLowerCase()}:${num(f.quantity)}${f.unit}`).sort().join(',')].join('|'),
      treatment: (lot: string, t: any) => [lot, t.treated_on, String(t.product_name).trim().toLowerCase(), num(t.dose)].join('|'),
    } as const;
    const existing = new Set([
      ...have.observations.map((o) => `observation#${sig.observation(o.lot_id, o)}`),
      ...have.inputs.map((i) => `input#${sig.input(i.lot_id, i)}`),
      ...have.treatments.map((t) => `treatment#${sig.treatment(t.lot_id, t)}`),
    ]);
    const treatmentCodes = new Set(have.treatments.map((t) => String(t.code).toUpperCase()));
    const rows: [string, string, Record<string, any>][] = [
      ...p.observations.map((o): [string, string, Record<string, any>] => ['observation', o.lot, { ...o, client_id: `xls:obs:${o.key}` }]),
      ...p.inputs.map(({ kind: input_kind, ...i }): [string, string, Record<string, any>] => ['input', i.lot, { ...i, input_kind, client_id: `xls:in:${i.key}` }]),
      ...p.treatments.map((t): [string, string, Record<string, any>] => ['treatment', t.lot, { ...t, client_id: `xls:trt:${t.key}` }]),
    ];
    for (const [kind, code, row] of rows) {
      const id = lotId(code);
      try {
        if (!id) throw new Error(L('lot inconnu', 'unknown lot'));
        const k = kind as keyof typeof sig;
        if (existing.has(`${k}#${sig[k](id, row)}`) || (k === 'treatment' && row.code && treatmentCodes.has(String(row.code).toUpperCase()))) { skipped++; step(); continue; }
        const { key: _k, lot: _l, ...body } = row;
        const r = await api<{ duplicate?: boolean }>('nursery', { method: 'POST', body: { ...body, kind, lot_id: id } });
        if (r.duplicate) skipped++; else done++;
      } catch (e) { problems.push(`${kind} ${code} ${row.observed_on ?? row.applied_on ?? row.treated_on ?? ''} : ${(e as Error).message}`); }
      step();
    }
  });
  log.innerHTML = `<p class="font-semibold">${L(`${done} ligne(s) importée(s), ${skipped} déjà présente(s).`, `${done} row(s) imported, ${skipped} already present.`)}</p>${problems.length ? `<ul class="list-disc pl-5 text-red-800 mt-1">${problems.slice(0, 50).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
  await loadOverview();
}
async function exportAll(btn: HTMLButtonElement) {
  await busy(btn, async () => {
    const d = await api<Overview>('nursery?full=1'), lots = new Map(d.lots.map((l) => [l.id, l])), camp = new Map(d.campaigns.map((c) => [c.id, c.code])), code = (id: string) => lots.get(id)?.code ?? '';
    const rows = d.rows!, products = prodMap(d.products);
    const book = workbook({
      products,
      lots: d.lots.map((l) => ({ ...l, campaign: camp.get(l.campaign_id) ?? '' })),
      observations: sortObs(rows.observations).map((o) => ({ ...o, heights: o.heights ?? null, lot: code(o.lot_id), sown_on: lots.get(o.lot_id)?.sown_on ?? o.observed_on })),
      inputs: rows.inputs.map((i) => ({ ...i, lot: code(i.lot_id) })),
      treatments: rows.treatments.map((t) => ({ ...t, lot: code(t.lot_id) })),
      transplants: rows.transplants.map((t) => ({ ...t, lot: code(t.lot_id), plot: app.plot(t.plot_id)?.name ?? '', cycle: t.cycle_id ? (() => { const c = app.cycles.find((x) => x.id === t.cycle_id); return c ? `${cropName(c.crop)} ${c.variety ?? ''} ${c.planted_on}` : t.cycle_id; })() : null })),
    });
    download(`suivi-pepiniere-${today()}.xlsx`, writeXLSX(book) as BlobPart, XLSX_MIME);
  });
}
function exportTemplate() {
  const book = (['sowing', 'observation', 'input', 'treatment'] as const).map((k) => ({ name: SHEETS[k].name, rows: [[...SHEETS[k].head, ...SHEETS[k].extra]] }));
  download('Modele_suivi_pepiniere_Arbre_Bio_Africa.xlsx', writeXLSX(book) as BlobPart, XLSX_MIME);
}

// ── Dictionary ────────────────────────────────────────────────────────────
function guideTab() {
  type V = [name: string, fr: string, en: string, format: string];
  const sheet = (title: string, intro: string, vars: V[], extra = '') => `<section class="card p-5 card-flow"><h3 class="card-title">${esc(title)}</h3><p class="text-sm text-gray-700 mb-3">${esc(intro)}</p><div class="overflow-x-auto"><table class="tbl"><thead><tr><th>${L('Variable', 'Variable')}</th><th>${L('Signification et saisie', 'Meaning and entry')}</th><th>${L('Format / unité', 'Format / unit')}</th></tr></thead><tbody>${vars.map(([n, fr, en, f]) => `<tr><td class="font-mono text-xs whitespace-nowrap">${esc(n)}</td><td>${esc(L(fr, en))}</td><td class="whitespace-nowrap">${esc(f)}</td></tr>`).join('')}</tbody></table></div>${extra}</section>`;
  const list = (o: Record<string, { fr: string; en: string }>) => Object.values(o).map((x) => esc(pick(x))).join(' · ');
  $('tab-guide').innerHTML = [
    sheet('1. Sémis', L('Rempli une seule fois à la création du lot, puis corrigé seulement si une information initiale est fausse.', 'Filled once when the lot is created, then corrected only if an initial fact is wrong.'), [
      ['ID_lot', 'Identifiant unique du lot. Vide : créé automatiquement (campagne + 3 lettres de la variété + numéro).', 'Unique lot code. Empty: created automatically (campaign + 3 letters of the variety + number).', L('Texte', 'Text')],
      ['Culture', 'Espèce cultivée.', 'Crop species.', L('Liste', 'List')], ['Variété', 'Nom exact de la variété ou de l’hybride, recopié du sachet.', 'Exact variety or hybrid name, copied from the packet.', L('Texte', 'Text')],
      ['Date_semis', 'Jour réel du semis.', 'Real sowing day.', 'Date'], ['Graines_semées', 'Graines mises en terre ou en plaque, comptées.', 'Seeds put in soil or trays, counted.', L('Entier', 'Whole number')],
      ['Plants_germés', 'Plantules germées selon le comptage retenu.', 'Germinated seedlings, by the agreed count.', L('Entier', 'Whole number')],
      ['Non_germés', 'Calculé : graines semées − plants germés, à la date du comptage.', 'Calculated: seeds sown − germinated, on the count date.', L('Entier', 'Whole number')],
      ['Taux_de_germination', 'Calculé : plants germés ÷ graines semées × 100. C’est le taux de germination, pas le taux de survie.', 'Calculated: germinated ÷ seeds sown × 100. Germination rate, not survival.', '%'],
      ['Substrat', 'Matériau réellement utilisé.', 'Substrate really used.', L('Texte', 'Text')], ['Destination', 'Serre ou parcelle prévue.', 'Planned greenhouse or plot.', L('Texte / parcelle', 'Text / plot')],
      ['Origine_semences', 'Fournisseur ou origine connue, avec le n° de lot du sachet.', 'Supplier or known origin, with the packet lot number.', L('Texte', 'Text')], ['Observations_initiales', 'Faits constatés au semis.', 'Facts seen at sowing.', L('Texte libre', 'Free text')],
    ]),
    sheet('2. observation', L('Suivi des lots en pépinière : chaque observation datée est une nouvelle ligne.', 'Follow-up of lots in the nursery: each dated observation is a new row.'), [
      ['Date_observation', 'Date réelle de l’observation.', 'Real observation date.', 'Date'], ['Jours_depuis_semis', 'Calculé : date d’observation − date de semis (le jour du semis est le jour 0).', 'Calculated: observation date − sowing date (sowing day is day 0).', L('Jours', 'Days')],
      ['Plants_vivants', 'Plants vivants encore en pépinière ce jour-là (sans les plants déjà repiqués).', 'Living plants still in the nursery that day (without plants already transplanted).', L('Entier', 'Whole number')],
      ['Plants_morts_cumulés', 'Total des plants morts depuis le début, sans compter deux fois les mêmes plants. Ne baisse jamais.', 'Total dead plants since the start, never counting the same plant twice. Never goes down.', L('Entier', 'Whole number')],
      ['Plants_atteints', 'Plants avec symptômes ou dégâts.', 'Plants with symptoms or damage.', L('Entier', 'Whole number')], ['Symptômes_observés', 'Signes visibles (flétrissement, taches…).', 'Visible signs (wilting, spots…).', L('Texte libre', 'Free text')],
      ['Hauteur_moyenne_cm', 'Moyenne de plusieurs plants, toujours mesurés de la même façon.', 'Mean of several plants, always measured the same way.', 'cm'],
      ['Hauteurs_mesurées_cm', 'Hauteur de chaque plant mesuré : donne la moyenne et l’homogénéité (CV).', 'Height of each plant measured: gives the mean and the evenness (CV).', 'cm'],
      ['Feuilles_vraies_moy', 'Feuilles développées par plant, sans les cotylédons.', 'Developed leaves per plant, without cotyledons.', L('Décimal', 'Decimal')],
      ['Vigueur_1 à 5', Object.entries(VIGOR).map(([k, v]) => `${k} = ${v.fr}`).join(', ') + '.', Object.entries(VIGOR).map(([k, v]) => `${k} = ${v.en}`).join(', ') + '.', '1–5'],
      ['Motte_1 à 5', Object.entries(ROOTS).map(([k, v]) => `${k} = ${v.fr}`).join(', ') + '.', Object.entries(ROOTS).map(([k, v]) => `${k} = ${v.en}`).join(', ') + '.', '1–5'],
      ['Observations', 'Particularités du lot. Photos et vidéos jointes à l’observation.', 'Lot particulars. Photos and videos attached to the observation.', L('Texte libre', 'Free text')],
    ]),
    sheet('3. Apports eau_engrais', L('Chaque irrigation ou fertilisation est une nouvelle ligne.', 'Each irrigation or fertilization is a new row.'), [
      ['Date_operation', 'Date réelle de l’apport.', 'Real date.', 'Date'], ['Type_apport', list(KIND), list(KIND), L('Liste', 'List')], ['Volume_eau_L', 'Eau réellement utilisée pour le lot.', 'Water really used for the lot.', 'L'],
      ['Engrais_n_nom / quantité', 'Nom exact et masse (g) ou volume (mL) réellement utilisés ; jusqu’à 3 engrais, reliés au registre des intrants pour le stock et le coût.', 'Exact name and mass (g) or volume (mL) really used; up to 3 fertilizers, linked to the input register for stock and cost.', 'g / mL'],
      ['Concentration_totale_g_L', 'Calculé : masse totale des engrais ÷ volume d’eau (les mL sont convertis par la densité du produit).', 'Calculated: total fertilizer mass ÷ water volume (mL converted with the product density).', 'g/L'],
      ['pH_solution', 'Mesuré au pH-mètre.', 'Measured with a pH meter.', L('Décimal', 'Decimal')], ['EC_mS_cm', 'Mesurée au conductimètre.', 'Measured with an EC meter.', 'mS/cm'], ['Méthode_application', list(IN_METHOD), list(IN_METHOD), L('Liste', 'List')],
    ]),
    sheet('4. Traitement', L('Historique des traitements phytosanitaires : suivi sanitaire, produits utilisés et évolution des symptômes après intervention (calculée automatiquement).', 'Crop protection history: health follow-up, products used and change of symptoms after spraying (calculated automatically).'), [
      ['ID_traitement', 'Code unique. Vide : TRT-année-001, 002…', 'Unique code. Empty: TRT-year-001, 002…', L('Texte', 'Text')], ['Date_traitement', 'Date réelle de l’application.', 'Real application date.', 'Date'],
      ['Motif', list(REASON), list(REASON), L('Liste', 'List')], ['Nom_commercial_produit', 'Nom exact de l’emballage, ou produit du registre.', 'Exact name on the pack, or product from the register.', L('Texte', 'Text')],
      ['Matière_active', 'Substance active indiquée sur l’étiquette.', 'Active substance on the label.', L('Texte', 'Text')], ['Catégorie_produit', list(CATEGORY), list(CATEGORY), L('Liste', 'List')],
      ['Dose_appliquée', 'Dose réellement appliquée : mL pour les liquides, g pour les solides, par litre, par 10 L ou au total.', 'Dose really applied: mL for liquids, g for solids, per litre, per 10 L or in total.', 'mL/L, g/L…'],
      ['Volume (L)', 'Volume de bouillie utilisé.', 'Spray volume used.', 'L'], ['Méthode_application', list(TR_METHOD), list(TR_METHOD), L('Liste', 'List')],
    ], `<p class="text-xs text-gray-600 mt-3">${L('Les exemples illustrent la saisie d’une dose, pas une recommandation. La dose doit respecter l’étiquette du produit et les consignes du responsable agronomique. La plateforme compare chaque dose à l’étiquette du registre et signale les dépassements, les intervalles trop courts et le nombre maximal d’applications.', 'Examples show how to enter a dose, not a recommendation. The dose must follow the product label and the agronomy lead’s instructions. The platform compares each dose with the register label and flags overdoses, short intervals and the maximum number of applications.')}</p>`),
    sheet(L('5. Repiquage (ajout de la plateforme)', '5. Transplanting (platform addition)'), L('Plants qui quittent la pépinière pour une parcelle. Relie le lot à sa plantation : traçabilité de la graine à la récolte, et rendement par variété ou fournisseur dans Comparaison.', 'Plants leaving the nursery for a plot. Links the lot to its planting: traceability from seed to harvest, and yield by variety or supplier in Comparison.'), [
      ['Date_repiquage', 'Jour du repiquage. Observez le lot avant de repiquer le même jour.', 'Transplanting day. Observe the lot before transplanting on the same day.', 'Date'],
      ['Plants_repiqués', 'Jamais plus que les plants vivants disponibles.', 'Never more than the living plants available.', L('Entier', 'Whole number')], ['Parcelle / Plantation', 'Où vont les plants, et la culture qui les suit.', 'Where the plants go, and the crop that follows them.', L('Liste', 'List')],
    ]),
  ].join('');
}

// ── Actions ───────────────────────────────────────────────────────────────
document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement, open = t.closest<HTMLElement>('[data-open]'), act = t.closest<HTMLButtonElement>('[data-do]'), ed = t.closest<HTMLElement>('[data-edit]'), dl = t.closest<HTMLElement>('[data-del]');
  if (open) { void openLot(open.dataset.open!).catch(fail); return; }
  if (ed && cur) {
    const [kind, id] = ed.dataset.edit!.split(':'), l = cur.lot;
    if (kind === 'observation') observationDialog(l, cur.observations.find((x) => x.id === id));
    if (kind === 'input') inputForm(l, cur.inputs.find((x) => x.id === id));
    if (kind === 'treatment') treatmentForm(l, cur.treatments.find((x) => x.id === id));
    if (kind === 'transplant') transplantForm(l, cur.transplants.find((x) => x.id === id));
    return;
  }
  if (dl && cur) { const [kind, id] = dl.dataset.del!.split(':'); void del(kind, id, L('cette ligne', 'this row')).then(async (ok) => { if (ok) await refresh(); }); return; }
  if (!act) return;
  const l = cur?.lot;
  switch (act.dataset.do) {
    case 'new-campaign': return campaignForm();
    case 'obs': return observationDialog(l!);
    case 'input': return inputForm(l!);
    case 'treatment': return treatmentForm(l!);
    case 'transplant': return transplantForm(l!);
    case 'diagnose': return diagnoseDialog(l!);
    case 'germ': return germinationForm(l!);
    case 'edit-lot': return lotForm(l!);
    case 'lot-media': return lotMedia(l!);
    case 'print': return window.print();
    case 'status': {
      const close = l!.status === 'active';
      if (close && !confirm(L('Clôturer ce lot ? Plus aucune donnée ne pourra y être ajoutée tant qu’il n’est pas rouvert.', 'Close this lot? No data can be added until it is reopened.'))) return;
      void busy(act, async () => { await api('nursery', { method: 'PUT', body: { kind: 'lot', id: l!.id, status: close ? 'closed' : 'active' } }); await refresh(); });
      return;
    }
    case 'plan-lot': { const p = $('pp-out').dataset.plan; if (p) lotForm(undefined, JSON.parse(p)); return; }
    case 'export': return void exportAll(act);
    case 'template': return exportTemplate();
    case 'import': return void runImport(act);
  }
});
$('nu-new-campaign')?.addEventListener('click', () => campaignForm());
$('nu-new-lot')?.addEventListener('click', () => lotForm());
window.addEventListener('agro-queue-refused', () => void refresh().catch(() => {}));

// ── Start ─────────────────────────────────────────────────────────────────
await loadOverview();
const want = query.get('lot');
if (want && (ov as Overview | null)?.lots.some((l) => l.id === want)) await openLot(want).catch(fail);
else select(['plan', 'compare', 'data', 'guide'].includes(query.get('tab') ?? '') ? query.get('tab')! : 'lots');
void KIND_FR; void CATEGORY_FR;
