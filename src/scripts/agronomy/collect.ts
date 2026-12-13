import { $, L, api, badge, busy, confirmDelete, esc, fail, fmtDate, lang, list, loadPhotos, options, pick, plotOptions, saveRecord, start, STATUS, toast, today, uploadPhoto, val, type Opt, type Rec } from './core';
import { derivedHtml, valuesHtml } from './display';
import { FORMS, formByType, validateRecord, type Field } from '../../lib/agronomy/forms';

const app = await start();
const params = new URLSearchParams(location.search);
let type = formByType(params.get('type') ?? '')?.type ?? 'growth', editing: Rec | null = null;

// ── Entry form ────────────────────────────────────────────────────────────
if (app.canCollect) {
  $('r-plot').innerHTML = plotOptions(app, params.get('plot') ?? localStorage.getItem('agro-plot'), L('Choisir…', 'Choose…'));
  const now = () => { $<HTMLInputElement>('r-date').value = new Date().toISOString().slice(0, 16); };
  now();
  const field = (f: Field) => {
    const a = `id="v-${f.key}" data-key="${f.key}" class="input"`, label = `${esc(pick(f))}${f.unit ? ` <span class="text-gray-500">(${esc(f.unit)})</span>` : ''}${f.required ? ' *' : ''}`;
    return `<div class="${f.long ? 'col-span-2 sm:col-span-3 lg:col-span-4' : ''}"><label class="label" for="v-${f.key}">${label}</label>${f.type === 'select' ? `<select ${a}>${options(f.options!.map((o): Opt => [o[0], L(o[1], o[2])]), '', '–')}</select>` : f.type === 'list' ? `<textarea ${a} rows="2" inputmode="text"></textarea>` : `<input ${a} type="text" ${f.type === 'text' ? '' : 'inputmode="decimal" autocomplete="off"'}/>`}</div>`;
  };
  const read = () => Object.fromEntries([...$('r-fields').querySelectorAll<HTMLInputElement>('[data-key]')].map((i) => [i.dataset.key!, i.value]));
  const when = () => { const d = val('r-date'); return d ? `${d}:00.000Z` : ''; };
  const check = () => {
    const plot = app.plot(val('r-plot')), c = plot && app.cycle(plot.id, val('r-date').slice(0, 10));
    return validateRecord(type, read(), { area_m2: plot?.area_m2, crop: c?.crop, density: c?.density_m2 });
  };
  const live = () => {
    const v = check(), typed = Object.values(read()).some(Boolean);
    // Missing required fields are only reported on save; wrong values are shown at once.
    const errors = typed ? v.errors.filter((e) => !/obligatoire|au moins une/.test(e.fr)) : [];
    $('r-fields').querySelectorAll<HTMLElement>('[data-key]').forEach((i) => { i.style.borderColor = errors.some((e) => e.field === i.dataset.key) ? '#b91c1c' : v.flags.some((e) => e.field === i.dataset.key) ? '#d97706' : ''; });
    $('r-live').innerHTML = [...errors.map((e) => `<p class="text-red-700"><i class="fas fa-circle-xmark mr-1"></i>${esc(pick(e))}</p>`), ...v.flags.map((e) => `<p class="text-amber-800"><i class="fas fa-triangle-exclamation mr-1"></i>${esc(pick(e))}</p>`), Object.keys(v.derived).length ? `<p class="bg-[#194642]/5 rounded-lg px-3 py-2 mt-2"><span class="text-gray-600 mr-2">${L('Calculé :', 'Calculated:')}</span>${derivedHtml(v.derived)}</p>` : ''].join('');
  };
  const show = () => {
    $('types').innerHTML = FORMS.map((f) => `<button type="button" role="tab" class="tab border border-gray-200" aria-selected="${f.type === type}" data-type="${f.type}" ${editing ? 'disabled' : ''}><i class="fas ${f.icon} mr-1.5"></i>${esc(pick(f))}</button>`).join('');
    $('r-fields').innerHTML = formByType(type)!.fields.map(field).join('');
    $('r-live').innerHTML = '';
  };
  const reset = () => { editing = null; $('r-cancel').classList.add('hidden'); ['r-notes', 'r-photos'].forEach((i) => { $<HTMLInputElement>(i).value = ''; }); show(); };
  show();
  $('types').addEventListener('click', (e) => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-type]'); if (t && !editing) { type = t.dataset.type!; show(); } });
  $('record-form').addEventListener('input', live);
  $('r-plot').addEventListener('change', () => localStorage.setItem('agro-plot', val('r-plot')));
  $('r-cancel').addEventListener('click', () => { reset(); now(); });
  $('record-form').addEventListener('submit', (e) => {
    e.preventDefault();
    void busy($<HTMLButtonElement>('r-save'), async () => {
      live();
      const v = check();
      if (v.errors.length) throw new Error(v.errors.map(pick).join(' · '));
      if (v.flags.length && !confirm(`${v.flags.map(pick).join('\n')}\n\n${L('Enregistrer quand même ?', 'Save anyway?')}`)) return;
      const files = [...($<HTMLInputElement>('r-photos').files ?? [])].slice(0, 6 - (editing?.photos.length ?? 0)), photos = [...(editing?.photos ?? [])];
      for (const f of files) {
        try { photos.push(await uploadPhoto(f)); }
        catch (x) { if (!(x instanceof TypeError)) throw x; if (!confirm(L('Pas de réseau : les photos ne peuvent pas être envoyées. Enregistrer le relevé sans photo ?', 'No network: photos cannot be sent. Save the record without photos?'))) return; break; }
      }
      const body = { plot_id: val('r-plot'), recorded_at: when(), treatment: val('r-treatment') || null, data: read(), notes: val('r-notes') || null, photos };
      if (editing) { await api('records', { method: 'PUT', body: { id: editing.id, ...body } }); toast(L('Relevé modifié', 'Record updated')); }
      else {
        const r = await saveRecord({ ...body, type, client_id: `web:${crypto.randomUUID()}`, source: 'manual' }, app.me);
        toast(r === 'saved' ? L('Relevé enregistré', 'Record saved') : L('Pas de réseau : relevé gardé sur cet appareil et envoyé au retour de la connexion.', 'No network: record kept on this device and sent when the connection returns.'));
      }
      reset();
      load().catch(() => {});
    });
  });
  $('rows').addEventListener('click', (e) => {
    const r = all.find((x) => x.id === (e.target as HTMLElement).closest<HTMLElement>('[data-edit]')?.dataset.edit);
    if (!r) return;
    editing = r; type = r.type; show();
    $<HTMLSelectElement>('r-plot').value = r.plot_id; $<HTMLInputElement>('r-date').value = new Date(r.recorded_at).toISOString().slice(0, 16);
    $<HTMLInputElement>('r-treatment').value = r.treatment ?? ''; $<HTMLTextAreaElement>('r-notes').value = r.notes ?? '';
    for (const [k, v] of Object.entries(r.data)) { const i = document.getElementById(`v-${k}`) as HTMLInputElement | null; if (i) i.value = Array.isArray(v) ? v.map((x) => String(x).replace('.', lang === 'fr' ? ',' : '.')).join(' ; ') : typeof v === 'number' && lang === 'fr' ? String(v).replace('.', ',') : String(v); }
    $('r-cancel').classList.remove('hidden'); live(); $('entry').scrollIntoView({ behavior: 'smooth' });
  });
}

// ── Records ───────────────────────────────────────────────────────────────
let all: Rec[] = [], shown = 50;
$('f-plot').innerHTML = plotOptions(app, params.get('plot'), L('Toutes', 'All'));
$('f-type').innerHTML = options(FORMS.map((f): Opt => [f.type, pick(f)]), params.get('type'), L('Tous', 'All'));
$('f-status').innerHTML = options(['pending', 'valid', 'rejected'].map((s): Opt => [s, pick(STATUS[s])]), params.get('status'), L('Tous', 'All'));
$<HTMLInputElement>('f-from').value = today(-90);

const mine = (r: Rec) => app.canEdit || (app.canCollect && r.created_by === app.me.id && r.status === 'pending');
const ic = (attr: string, icon: string, label: string) => `<button class="icon-btn" ${attr} title="${esc(label)}" aria-label="${esc(label)}"><i class="fas ${icon}"></i></button>`;
function render() {
  $('count').textContent = `(${all.length})`;
  $('rows').innerHTML = all.slice(0, shown).map((r) => `<tr><td class="whitespace-nowrap">${fmtDate(r.recorded_at, true)}</td><td>${esc(app.plot(r.plot_id)?.name)}${r.treatment ? `<br><span class="text-xs text-gray-600">${esc(r.treatment)}</span>` : ''}</td><td class="whitespace-nowrap">${esc(pick(formByType(r.type)) || r.type)}</td>
    <td class="min-w-[220px]">${valuesHtml(r.type, r.data, r.flags.map((f) => f.field))}${r.flags.length ? `<p class="text-xs text-amber-800 mt-1"><i class="fas fa-triangle-exclamation"></i> ${r.flags.map((f) => esc(pick(f))).join(' · ')}</p>` : ''}${r.notes ? `<p class="text-xs text-gray-600 mt-1">${esc(r.notes)}</p>` : ''}${r.photos.length ? `<div class="flex gap-1 mt-1">${r.photos.map((p) => `<img data-photo="${esc(p)}" alt="" class="w-12 h-12 object-cover rounded bg-gray-100"/>`).join('')}</div>` : ''}</td>
    <td class="min-w-[140px]">${derivedHtml(r.derived)}</td><td>${badge(r.status)}</td><td class="whitespace-nowrap text-right">${app.canEdit && r.status !== 'valid' ? ic(`data-set="valid" data-id="${r.id}"`, 'fa-check', L('Valider', 'Validate')) : ''}${app.canEdit && r.status !== 'rejected' ? ic(`data-set="rejected" data-id="${r.id}"`, 'fa-ban', L('Rejeter (exclu des analyses)', 'Reject (left out of analysis)')) : ''}${mine(r) ? ic(`data-edit="${r.id}"`, 'fa-pen', L('Modifier', 'Edit')) + ic(`data-del="${r.id}"`, 'fa-trash', L('Supprimer', 'Delete')) : ''}</td></tr>`).join('') || `<tr><td colspan="7" class="text-center text-gray-600 !py-8">${L('Aucun relevé pour ces filtres.', 'No record for these filters.')}</td></tr>`;
  $('more').classList.toggle('hidden', all.length <= shown);
  void loadPhotos($('rows')).catch(() => {});
}
async function load() { all = await list<Rec>('records', { plot_id: val('f-plot'), type: val('f-type'), status: val('f-status'), from: val('f-from') }); render(); }
for (const id of ['f-plot', 'f-type', 'f-status', 'f-from']) $(id).addEventListener('change', () => { shown = 50; load().catch(fail); });
$('more').addEventListener('click', () => { shown += 100; render(); });
$('rows').addEventListener('click', async (e) => {
  const t = e.target as HTMLElement, set = t.closest<HTMLButtonElement>('[data-set]'), del = t.closest<HTMLElement>('[data-del]'), img = t.closest<HTMLImageElement>('img[src]');
  if (img) window.open(img.src, '_blank', 'noopener');
  if (set) { set.disabled = true; try { const { row } = await api<{ row: Rec }>('records', { method: 'PUT', body: { id: set.dataset.id, status: set.dataset.set } }); all = all.map((r) => (r.id === row.id ? row : r)); render(); } catch (x) { set.disabled = false; fail(x); } }
  if (del && (await confirmDelete(L('ce relevé', 'this record'), 'records', del.dataset.del!))) { all = all.filter((r) => r.id !== del.dataset.del); render(); }
});
document.getElementById('validate-all')?.addEventListener('click', (e) => {
  const todo = all.filter((r) => r.status === 'pending' && !r.flags.length);
  if (!todo.length) return toast(L('Aucun relevé sans alerte à valider.', 'No unflagged record to validate.'));
  if (!confirm(L(`Valider ${todo.length} relevé(s) sans alerte ?`, `Validate ${todo.length} unflagged record(s)?`))) return;
  void busy((e.target as HTMLElement).closest('button'), async () => {
    for (let i = 0; i < todo.length; i += 6) await Promise.all(todo.slice(i, i + 6).map((r) => api('records', { method: 'PUT', body: { id: r.id, status: 'valid' } })));
    await load(); toast(L('Relevés validés', 'Records validated'));
  });
});
await load().catch(fail);
