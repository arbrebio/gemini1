/** Shared browser code of the agronomy portal: language, API, forms, offline queue. */
import { supabase } from '../../lib/supabase';
import { readJsonSafe } from '../uploadHelpers';
import type { LonLat } from '../../lib/agronomy/geo';
import type { PlanSettings } from '../../lib/agronomy/planting';

export type Lang = 'fr' | 'en';
export const lang = (document.documentElement.dataset.lang as Lang) || 'fr';
export const L = (fr: string, en: string): string => (lang === 'fr' ? fr : en);
export const pick = (o: { fr: string; en: string } | null | undefined): string => (o ? o[lang] : '');
export const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
export const val = (id: string): string => ($<HTMLInputElement>(id)?.value ?? '').trim();

const nf = new Map<number, Intl.NumberFormat>();
export function fmt(n: unknown, digits = 2): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '–';
  if (!nf.has(digits)) nf.set(digits, new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: digits }));
  return nf.get(digits)!.format(n);
}
/** Dates are stored in UTC, which is local time in Côte d'Ivoire; shown as stored so a day never shifts. */
export const fmtDate = (iso: string | null | undefined, time = false): string =>
  iso ? new Date(iso).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) }) : '–';
export const today = (offset = 0): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

// ── Types ─────────────────────────────────────────────────────────────────
export interface Me { id: string; name: string; email: string; role: 'data_engineer' | 'collector' | 'viewer'; kind: string; matricule: string | null; ai_ready: boolean }
export interface Project { id: string; name: string; client_name: string | null; country: string; location: string | null; status: string; start_date: string | null; end_date: string | null; objective: string | null; admin_project_id: string | null }
export interface Plot { id: string; project_id: string; code: string; name: string; system: string; area_m2: number | null; boundary: LonLat[] | null; lat: number | null; lon: number | null; soil: string | null; irrigation: string | null; notes: string | null }
export interface Cycle { id: string; plot_id: string; crop: string; variety: string | null; planted_on: string; ended_on: string | null; density_m2: number | null; target_yield: number | null; notes: string | null; plan?: PlanSettings | null }
export interface Rec { id: string; client_id: string; type: string; project_id: string; plot_id: string; cycle_id: string | null; recorded_at: string; treatment: string | null; data: Record<string, any>; derived: Record<string, any>; flags: { field: string; fr: string; en: string }[]; photos: string[]; notes: string | null; source: string; status: string; created_by: string | null }
export interface App { me: Me; projects: Project[]; plots: Plot[]; cycles: Cycle[]; canEdit: boolean; canCollect: boolean; plot(id: string | null | undefined): Plot | undefined; project(id: string | null | undefined): Project | undefined; cycle(plotId: string, day?: string): Cycle | undefined }

// ── API ───────────────────────────────────────────────────────────────────
export class ApiError extends Error { constructor(message: string, public status: number, public body: any) { super(message); } }
/** Server messages are in English; the frequent ones are translated here. */
const FR: Record<string, string> = {
  'Internal server error': 'Erreur du serveur. Réessayez.', 'Your role does not allow this action': 'Votre rôle ne permet pas cette action.',
  'This code is already used by another plot': 'Ce code est déjà utilisé par une autre parcelle.', 'The plot outline crosses itself': 'Le contour de la parcelle se croise.',
  'Other data still depends on this item. Delete or move that data first.': 'D’autres données dépendent de cet élément. Supprimez-les ou déplacez-les d’abord.',
  'A value is not allowed (check that the end date is after the start date)': 'Valeur refusée (la date de fin doit suivre la date de début).',
  'You can only edit your own records that are still pending': 'Vous ne pouvez modifier que vos propres relevés encore en attente.',
  'The agronomy database is not installed yet (migration 20261213000000).': 'La base de données agronomique n’est pas encore installée (migration 20261213000000).',
  'Draw the plot outline on the map first': 'Dessinez d’abord le contour de la parcelle sur la carte.', 'The plot is too small for 10 m satellite pixels (minimum about 900 m²)': 'Parcelle trop petite pour les pixels satellite de 10 m (minimum environ 900 m²).',
  'The satellite service did not answer. Try again later.': 'Le service satellite ne répond pas. Réessayez plus tard.', 'The weather service did not answer. Try again later.': 'Le service météo ne répond pas. Réessayez plus tard.',
  'Photo diagnosis is not configured (ANTHROPIC_API_KEY is missing on the server).': 'Le diagnostic photo n’est pas configuré (clé ANTHROPIC_API_KEY absente du serveur).',
  'The analysis could not be completed. Try again with another photo.': 'L’analyse n’a pas abouti. Réessayez avec une autre photo.', 'The analysis service did not answer. Try again.': 'Le service d’analyse ne répond pas. Réessayez.',
  'The analysis service is busy. Try again in a minute.': 'Le service d’analyse est occupé. Réessayez dans une minute.', 'Enter the correct diagnosis': 'Indiquez le bon diagnostic.',
  'A photo could not be read. Add it again.': 'Une photo est illisible. Ajoutez-la de nouveau.',
  'A valid position is required': 'La position de la parcelle est absente ou hors limites.',
  'Choose a period of at most one year': 'Choisissez une période d’un an au maximum.',
  'Choose the crop': 'Choisissez la culture.',
  'Limit of 30 diagnoses per hour reached. Try again later.': 'Limite de 30 diagnostics par heure atteinte. Réessayez plus tard.',
  'Not found': 'Élément introuvable : il a peut-être été supprimé.',
  'Photo larger than 4 MB': 'Photo de plus de 4 Mo.',
  'Photos could not be loaded': 'Les photos n’ont pas pu être chargées.',
  'Plot not found': 'Parcelle introuvable.',
  'The analysis gave an unreadable answer. Try again.': 'Réponse illisible du service d’analyse. Réessayez.',
  'The photo could not be saved': 'La photo n’a pas pu être enregistrée.',
  'This plot is too large: split it into blocks': 'Parcelle trop grande : divisez-la en blocs.',
  'Use a JPG, PNG or WebP photo': 'Utilisez une photo JPG, PNG ou WebP.',
  'This map has no value inside the plot': 'Cette carte n’a aucune valeur dans la parcelle.',
  'The file did not arrive complete. Try again.': 'Le fichier n’est pas arrivé complet. Réessayez.',
  'The planting section is not installed yet (migration 20261214000000).': 'La section Planting n’est pas encore installée (migration 20261214000000).',
  'A product with this name already exists': 'Un produit porte déjà ce nom.', 'Add a photo, a measurement or a note': 'Ajoutez une photo, une mesure ou une remarque.', 'Date is in the future': 'La date est dans le futur.',
  'This check was already reviewed by the engineer': 'Ce contrôle a déjà été validé par l’ingénieur.', 'Enter your own assessment': 'Indiquez votre avis.', 'Choose a product': 'Choisissez un produit.', 'Enter the target': 'Indiquez la cible.', 'Enter the task': 'Indiquez la tâche.',
  'This product is already planned on this day': 'Ce produit est déjà prévu ce jour-là.', 'This task is already done. Correct its field record instead.': 'Cette tâche est déjà faite. Corrigez plutôt le relevé correspondant.', 'Only tasks approved by the engineer can be completed': 'Seules les tâches approuvées par l’ingénieur peuvent être validées.',
  'Approve the treatment first': 'Approuvez d’abord le traitement.', 'This task changed in the meantime. Reload the page.': 'Cette tâche a changé entre-temps. Rechargez la page.', 'Enter the quantity applied': 'Indiquez la quantité apportée.', 'More affected plants than inspected': 'Plus de plants touchés que de plants inspectés.', 'The quantity cannot be zero': 'La quantité ne peut pas être nulle.', 'The first three stages need at least one day': 'Les trois premiers stades durent au moins un jour.',
  'Code: letters, digits, - and _ only': 'Code : lettres, chiffres, - et _ uniquement.',
  'The nursery section is not installed yet (migration 20261220000000).': 'La section Pépinière n’est pas encore installée (migration 20261220000000).',
  'This code is already used': 'Ce code est déjà utilisé.', 'Lot not found': 'Lot introuvable.', 'Campaign not found': 'Campagne introuvable.',
  'A value is not allowed (check the dates and counts)': 'Valeur refusée (vérifiez les dates et les comptages).',
  'You can only change what you entered yourself': 'Vous ne pouvez modifier que ce que vous avez saisi vous-même.',
  'A row cannot move to another lot. Delete it and enter it again.': 'Une ligne ne peut pas changer de lot : supprimez-la et saisissez-la de nouveau.',
  'Choose an existing crop or create one, not both': 'Choisissez une plantation existante ou créez-en une, pas les deux.',
  'Use an MP4, MOV or WebM video': 'Utilisez une vidéo MP4, MOV ou WebM.', 'Video larger than 50 MB': 'Vidéo de plus de 50 Mo : filmez moins longtemps ou en 720p.',
  'The video could not be saved': 'La vidéo n’a pas pu être enregistrée.', 'Videos could not be loaded': 'Les vidéos n’ont pas pu être chargées.',
};
const translate = (m: string): string => (lang === 'fr' ? FR[m] ?? FR[m.replace(/^[\w.]+: /, '')] ?? m : m);

export async function api<T = any>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const form = options.body instanceof FormData;
  const headers: Record<string, string> = { Authorization: `Bearer ${session?.access_token ?? ''}` };
  if (options.body !== undefined && !form) headers['Content-Type'] = 'application/json';
  const [p, query] = path.split('?');
  const res = await fetch(`/api/agronomy/${p}/${query ? '?' + query : ''}`, { method: options.method ?? 'GET', headers, body: form ? (options.body as FormData) : options.body === undefined ? undefined : JSON.stringify(options.body) });
  const body = await readJsonSafe(res);
  if (!res.ok) {
    if (res.status === 401) { location.href = '/agronomy/login/'; }
    const issues = body.issues?.length ? body.issues.map((i: any) => i[lang]).join(' · ') : null;
    throw new ApiError(issues ?? translate(body.error ?? `Error ${res.status}`), res.status, body);
  }
  return body as T;
}
export const list = async <T>(entity: string, q: Record<string, string | undefined> = {}): Promise<T[]> => {
  const p = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1]));
  const r = await api<{ rows: T[]; truncated: boolean }>(`${entity}${p.size ? '?' + p : ''}`);
  if (r.truncated) toast(L('Plus de 20 000 lignes : seules les plus récentes sont affichées. Réduisez la période.', 'More than 20,000 rows: only the latest are shown. Shorten the period.'), false);
  return r.rows;
};

// ── Start ─────────────────────────────────────────────────────────────────
const isNetworkError = (e: unknown) => e instanceof TypeError;
let started: Promise<App> | null = null;
/** Checks access, then loads projects, plots and cycles (from the last copy when the network is down). */
export function start(): Promise<App> {
  return (started ??= (async () => {
    const CACHE = 'agro-cache';
    let d: { me: Me & { must_change_password?: boolean }; projects: Project[]; plots: Plot[]; cycles: Cycle[] };
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { location.href = '/agronomy/login/'; return new Promise<App>(() => {}); }
      const me = await api<Me & { must_change_password: boolean }>('me');
      if (me.must_change_password) { if (!location.pathname.includes('change-password')) { location.href = '/agronomy/change-password/'; return new Promise<App>(() => {}); } d = { me, projects: [], plots: [], cycles: [] }; }
      else {
        const [projects, plots, cycles] = await Promise.all([list<Project>('projects'), list<Plot>('plots'), list<Cycle>('cycles')]);
        d = { me, projects, plots, cycles };
        try { localStorage.setItem(CACHE, JSON.stringify(d)); } catch { /* storage full: offline copy skipped */ }
      }
    } catch (e) {
      const saved = isNetworkError(e) ? localStorage.getItem(CACHE) : null;
      if (saved) d = JSON.parse(saved);
      else if (e instanceof ApiError && e.status === 403) { localStorage.removeItem(CACHE); await supabase.auth.signOut(); location.href = '/agronomy/login/?denied=1'; return new Promise<App>(() => {}); }
      else { document.body.classList.remove('agro-pending'); $('agro-content').innerHTML = `<div class="card p-8 text-center text-red-700">${esc(e instanceof Error ? e.message : e)}</div>`; return new Promise<App>(() => {}); }
    }
    const order = (id: string) => d.plots.find((p) => p.id === id)?.name ?? '';
    d.cycles.sort((a, b) => order(a.plot_id).localeCompare(order(b.plot_id), undefined, { numeric: true }) || (a.planted_on < b.planted_on ? 1 : -1));
    d.plots.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const { me, projects, plots, cycles } = d, role = { data_engineer: L('Data agronome', 'Data engineer'), collector: L('Collecteur terrain', 'Field collector'), viewer: L('Lecture seule', 'Read only') }[me.role];
    $('agro-user-name').textContent = me.name || me.email;
    $('agro-user-meta').textContent = [me.kind === 'admin' ? L('Administrateur', 'Administrator') : role, me.matricule].filter(Boolean).join(' · ');
    $('agro-user-initial').textContent = String(me.name || me.email || '?').trim().charAt(0).toUpperCase();
    document.querySelectorAll<HTMLElement>('[data-admin-only]').forEach((x) => x.classList.toggle('hidden', me.kind !== 'admin'));
    document.querySelectorAll<HTMLElement>('[data-role]').forEach((x) => { if (!x.dataset.role!.split(' ').includes(me.role)) x.remove(); });
    document.body.classList.remove('agro-pending');
    void syncQueue();
    return {
      me, projects, plots, cycles, canEdit: me.role === 'data_engineer', canCollect: me.role !== 'viewer',
      plot: (id) => plots.find((p) => p.id === id), project: (id) => projects.find((p) => p.id === id),
      cycle: (plotId, day = today()) => cycles.filter((c) => c.plot_id === plotId && c.planted_on <= day && (!c.ended_on || c.ended_on >= day)).sort((a, b) => (a.planted_on < b.planted_on ? 1 : -1))[0],
    };
  })());
}

// ── Offline queue ─────────────────────────────────────────────────────────
const QUEUE = 'agro-queue';
/** `entity` is the API path; records when absent (older queued items). */
type Queued = { user: string; record: Record<string, any>; entity?: string };
const readQueue = (): Queued[] => { try { return JSON.parse(localStorage.getItem(QUEUE) ?? '[]'); } catch { return []; } };
function writeQueue(q: Queued[]) { localStorage.setItem(QUEUE, JSON.stringify(q)); showQueue(); }
function showQueue() {
  const n = readQueue().length, el = document.getElementById('agro-queue');
  if (!el) return;
  el.classList.toggle('hidden', !n);
  el.textContent = L(`${n} relevé(s) en attente d’envoi`, `${n} record(s) waiting to be sent`);
}
/** Saves now, or keeps the record on this device until the network returns. */
export async function saveRecord(record: Record<string, any>, me: Me, entity = 'records'): Promise<'saved' | 'queued'> {
  try { await api(entity, { method: 'POST', body: record }); return 'saved'; }
  catch (e) { if (!isNetworkError(e)) throw e; writeQueue([...readQueue(), { user: me.id, record, entity }]); return 'queued'; }
}
let syncing = false;
export async function syncQueue(): Promise<void> {
  showQueue();
  if (syncing || !navigator.onLine || !readQueue().length) return;
  syncing = true;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    for (const q of readQueue()) {
      if (q.user !== session?.user.id) continue; // entered by someone else on this device
      try { await api(q.entity ?? 'records', { method: 'POST', body: q.record }); }
      catch (e) {
        if (!(e instanceof ApiError) || e.status >= 500 || e.status === 401) break;
        toast(L('Relevé refusé par le serveur : ', 'Record refused by the server: ') + e.message, false);
        window.dispatchEvent(new CustomEvent('agro-queue-refused', { detail: { record: q.record, entity: q.entity ?? 'records', message: e.message } }));
        break; // kept on the device, never dropped silently
      }
      writeQueue(readQueue().filter((x) => x.record.client_id !== q.record.client_id));
    }
  } finally { syncing = false; showQueue(); }
}
window.addEventListener('online', () => void syncQueue());

// ── UI ────────────────────────────────────────────────────────────────────
export function toast(message: string, ok = true): void {
  const t = document.createElement('div');
  t.className = `fixed bottom-5 left-1/2 -translate-x-1/2 z-[2000] max-w-[92vw] px-4 py-2.5 rounded-lg shadow-lg text-sm text-white ${ok ? 'bg-[#194642]' : 'bg-red-700'}`;
  t.setAttribute('role', ok ? 'status' : 'alert');
  t.textContent = message;
  document.body.append(t);
  setTimeout(() => t.remove(), ok ? 3500 : 8000);
}
export const fail = (e: unknown): void => toast(e instanceof TypeError ? L('Pas de connexion. Réessayez.', 'No connection. Try again.') : e instanceof Error ? e.message : String(e), false);
/** Disables a button while an action runs and shows any error. */
export async function busy(btn: HTMLButtonElement | null, fn: () => Promise<unknown>): Promise<void> {
  const html = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${esc(btn.innerText)}`; }
  try { await fn(); } catch (e) { fail(e); } finally { if (btn) { btn.disabled = false; btn.innerHTML = html!; } }
}

export type Opt = [value: string, label: string];
export const options = (o: Opt[], selected?: string | null, empty?: string): string => (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') + o.map(([v, l]) => `<option value="${esc(v)}" ${v === (selected ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
export const plotOptions = (app: App, selected?: string | null, empty?: string, project?: string): string =>
  (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') + app.projects.filter((p) => !project || p.id === project).map((p) => { const ps = app.plots.filter((x) => x.project_id === p.id); return ps.length ? `<optgroup label="${esc(p.name)}">${options(ps.map((x) => [x.id, `${x.code} · ${x.name}`]), selected)}</optgroup>` : ''; }).join('');

export interface FormField { key: string; label: string; type?: 'text' | 'number' | 'date' | 'select' | 'textarea'; options?: Opt[]; html?: string; required?: boolean; help?: string; wide?: boolean }
/** Opens a form in a dialog. Numbers accept a comma; empty fields are sent as null. */
export function formDialog(title: string, fields: FormField[], values: Record<string, any>, save: (v: Record<string, any>) => Promise<void>, saveLabel = L('Enregistrer', 'Save')): void {
  const d = document.createElement('dialog');
  d.className = 'rounded-xl p-0 w-[min(640px,94vw)] shadow-2xl backdrop:bg-black/40';
  d.innerHTML = `<form class="p-5 sm:p-6"><h2 class="text-lg font-bold mb-4">${esc(title)}</h2><div class="grid sm:grid-cols-2 gap-4">${fields.map((f) => {
    const v = values[f.key] ?? '', a = `id="fd-${f.key}" name="${f.key}" class="input" ${f.required ? 'required' : ''}`;
    return `<div class="${f.wide || f.type === 'textarea' ? 'sm:col-span-2' : ''}"><label class="label" for="fd-${f.key}">${esc(f.label)}${f.required ? ' *' : ''}</label>${f.type === 'select' ? `<select ${a}>${f.html ?? options(f.options!, String(v))}</select>` : f.type === 'textarea' ? `<textarea ${a} rows="4">${esc(v)}</textarea>` : `<input ${a} type="${f.type === 'date' ? 'date' : 'text'}" ${f.type === 'number' ? 'inputmode="decimal"' : ''} value="${esc(f.type === 'number' && lang === 'fr' ? String(v).replace('.', ',') : v)}"/>`}${f.help ? `<p class="text-xs text-gray-500 mt-1">${esc(f.help)}</p>` : ''}</div>`;
  }).join('')}</div><p class="err hidden text-sm text-red-700 mt-4" role="alert"></p><div class="flex justify-end gap-2 mt-6"><button type="button" class="btn-2 cancel">${L('Annuler', 'Cancel')}</button><button class="btn">${esc(saveLabel)}</button></div></form>`;
  document.body.append(d);
  const form = d.querySelector('form')!, err = d.querySelector<HTMLElement>('.err')!, btn = form.querySelector<HTMLButtonElement>('.btn')!;
  d.addEventListener('close', () => d.remove());
  d.querySelector('.cancel')!.addEventListener('click', () => d.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const out: Record<string, any> = {};
    err.classList.add('hidden'); btn.disabled = true;
    try {
      for (const f of fields) {
        const raw = (form.elements.namedItem(f.key) as HTMLInputElement).value.trim();
        if (f.type !== 'number') { out[f.key] = raw || null; continue; }
        const n = raw ? parseNumber(raw) : null;
        if (n !== null && !Number.isFinite(n)) throw new Error(`${f.label} : ${L('nombre invalide', 'not a valid number')}`);
        out[f.key] = n;
      }
      await save(out);
      d.close();
    } catch (x) { err.textContent = x instanceof TypeError ? L('Pas de connexion.', 'No connection.') : (x as Error).message; err.classList.remove('hidden'); } finally { btn.disabled = false; }
  });
  d.showModal();
}

/** Deletion always asks first, naming what will be removed. */
export async function confirmDelete(what: string, entity: string, id: string): Promise<boolean> {
  if (!confirm(L(`Supprimer ${what} ?`, `Delete ${what}?`))) return false;
  try { await api(entity, { method: 'DELETE', body: { id } }); toast(L('Supprimé', 'Deleted')); return true; } catch (e) { fail(e); return false; }
}

export function download(name: string, content: BlobPart, type: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ── Photos ────────────────────────────────────────────────────────────────
/** Shrinks to 1600 px JPEG: sharp enough for diagnosis, light enough for 3G. Also removes EXIF data. */
export async function shrink(file: File, max = 1600): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error(L('Photo illisible. Utilisez JPG, PNG ou WebP.', 'Unreadable photo. Use JPG, PNG or WebP.')); });
  const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('toBlob'))), 'image/jpeg', 0.88));
}
export async function uploadPhoto(file: File): Promise<string> {
  const f = new FormData();
  f.append('file', new File([await shrink(file)], 'photo.jpg', { type: 'image/jpeg' }));
  return (await api<{ path: string }>('media', { method: 'POST', body: f })).path;
}
/** Sends a video straight to storage (50 MB at most), then has the server check it. */
export async function uploadVideo(file: File): Promise<string> {
  if (file.size > 50 * 1024 * 1024) throw new Error(L('Vidéo de plus de 50 Mo : filmez moins longtemps ou en 720p.', 'Video larger than 50 MB: film a shorter clip or in 720p.'));
  const type = file.type || (/\.mov$/i.test(file.name) ? 'video/quicktime' : /\.webm$/i.test(file.name) ? 'video/webm' : 'video/mp4');
  const { path, token } = await api<{ path: string; token: string }>('video', { method: 'POST', body: { size: file.size, type } });
  const { error } = await supabase.storage.from('agronomy-video').uploadToSignedUrl(path, token, file, { contentType: type });
  if (error) throw new Error(L('La vidéo n’a pas pu être envoyée. Réessayez.', 'The video could not be sent. Try again.'));
  return (await api<{ path: string }>('video', { method: 'PUT', body: { path } })).path;
}
/** Fills every <video data-video="path"> inside an element. */
export async function loadVideos(root: HTMLElement): Promise<void> {
  const els = [...root.querySelectorAll<HTMLVideoElement>('video[data-video]:not([src])')], paths = [...new Set(els.map((v) => v.dataset.video!))];
  for (let i = 0; i < paths.length; i += 40) {
    const { urls } = await api<{ urls: Record<string, string> }>('video?' + paths.slice(i, i + 40).map((p) => 'p=' + encodeURIComponent(p)).join('&'));
    els.forEach((v) => { const u = urls[v.dataset.video!]; if (u) v.src = u; });
  }
}
/** Fills every <img data-photo="path"> inside an element. */
export async function loadPhotos(root: HTMLElement): Promise<void> {
  const imgs = [...root.querySelectorAll<HTMLImageElement>('img[data-photo]:not([src])')], paths = [...new Set(imgs.map((i) => i.dataset.photo!))];
  for (let i = 0; i < paths.length; i += 40) {
    const { urls } = await api<{ urls: Record<string, string> }>('media?' + paths.slice(i, i + 40).map((p) => 'p=' + encodeURIComponent(p)).join('&'));
    imgs.forEach((x) => { const u = urls[x.dataset.photo!]; if (u) x.src = u; });
  }
}

import { parseNumber } from '../../lib/agronomy/forms';
export { parseNumber };
/** Number typed in an input, or null when empty or invalid. */
export const numVal = (id: string): number | null => { const s = val(id); if (!s) return null; const n = parseNumber(s); return Number.isFinite(n) ? n : null; };

export const STATUS: Record<string, { fr: string; en: string; cls: string }> = {
  pending: { fr: 'À valider', en: 'To review', cls: 'bg-amber-100 text-amber-900' }, valid: { fr: 'Validé', en: 'Valid', cls: 'bg-green-100 text-green-900' }, rejected: { fr: 'Rejeté', en: 'Rejected', cls: 'bg-red-100 text-red-900' },
  confirmed: { fr: 'Confirmé', en: 'Confirmed', cls: 'bg-green-100 text-green-900' }, corrected: { fr: 'Corrigé', en: 'Corrected', cls: 'bg-blue-100 text-blue-900' },
  planned: { fr: 'Prévu', en: 'Planned', cls: 'bg-gray-100 text-gray-800' }, active: { fr: 'En cours', en: 'Active', cls: 'bg-green-100 text-green-900' }, paused: { fr: 'En pause', en: 'Paused', cls: 'bg-amber-100 text-amber-900' }, completed: { fr: 'Terminé', en: 'Completed', cls: 'bg-gray-100 text-gray-800' },
  open: { fr: 'Ouvert', en: 'Open', cls: 'bg-amber-100 text-amber-900' }, in_progress: { fr: 'En cours', en: 'In progress', cls: 'bg-blue-100 text-blue-900' }, proposed: { fr: 'Proposé', en: 'Proposed', cls: 'bg-amber-100 text-amber-900' }, approved: { fr: 'Approuvé', en: 'Approved', cls: 'bg-blue-100 text-blue-900' }, skipped: { fr: 'Non fait', en: 'Skipped', cls: 'bg-gray-100 text-gray-800' }, saved: { fr: 'À analyser', en: 'Not analysed', cls: 'bg-gray-100 text-gray-800' }, assessed: { fr: 'À valider', en: 'To review', cls: 'bg-amber-100 text-amber-900' }, done: { fr: 'Fait', en: 'Done', cls: 'bg-green-100 text-green-900' }, dismissed: { fr: 'Écarté', en: 'Dismissed', cls: 'bg-gray-100 text-gray-800' },
};
export const badge = (s: string): string => `<span class="inline-block text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${STATUS[s]?.cls ?? 'bg-gray-100 text-gray-800'}">${esc(STATUS[s] ? pick(STATUS[s]) : s)}</span>`;
export const SYSTEMS: Record<string, { fr: string; en: string }> = { open_field: { fr: 'Plein champ', en: 'Open field' }, greenhouse: { fr: 'Serre (sol)', en: 'Greenhouse (soil)' }, soilless: { fr: 'Hors-sol', en: 'Soilless' } };
export const CATEGORIES: Record<string, { fr: string; en: string }> = { irrigation: { fr: 'Irrigation', en: 'Irrigation' }, nutrition: { fr: 'Nutrition', en: 'Nutrition' }, climate: { fr: 'Climat', en: 'Climate' }, health: { fr: 'Santé des plantes', en: 'Plant health' }, yield: { fr: 'Rendement', en: 'Yield' }, other: { fr: 'Autre', en: 'Other' } };
export const PRIORITIES: Record<string, { fr: string; en: string }> = { high: { fr: 'Haute', en: 'High' }, medium: { fr: 'Moyenne', en: 'Medium' }, low: { fr: 'Basse', en: 'Low' } };
export const entries = (o: Record<string, { fr: string; en: string }>): Opt[] => Object.entries(o).map(([k, v]) => [k, pick(v)]);
