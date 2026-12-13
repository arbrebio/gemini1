import { $, L, api, badge, busy, confirmDelete, esc, fail, fmtDate, formDialog, lang, list, loadPhotos, options, pick, plotOptions, start, toast, uploadPhoto, val, type Opt } from './core';
import { CROPS, cropById } from '../../lib/agronomy/crops';
import type { Diagnosis } from '../../lib/agronomy/diagnosis';

interface Row { id: string; project_id: string | null; plot_id: string | null; crop: string; symptoms: string | null; photos: string[]; result: Diagnosis; status: string; final_diagnosis: string | null; review_notes: string | null; created_at: string; created_by: string }
const app = await start();
let rows: Row[] = [];
const files: File[] = [];

const CAT: Record<string, [string, string]> = { fungal: ['Champignon', 'Fungal'], bacterial: ['Bactérie', 'Bacterial'], viral: ['Virus', 'Viral'], pest: ['Ravageur', 'Pest'], nematode: ['Nématode', 'Nematode'], deficiency: ['Carence', 'Deficiency'], toxicity: ['Toxicité', 'Toxicity'], water_stress: ['Stress hydrique', 'Water stress'], climate: ['Climat', 'Climate'], other: ['Autre', 'Other'] };
const CONF = { high: [L('Confiance élevée', 'High confidence'), 'bg-green-100 text-green-900'], medium: [L('Confiance moyenne', 'Medium confidence'), 'bg-amber-100 text-amber-900'], low: [L('Confiance faible', 'Low confidence'), 'bg-gray-200 text-gray-800'] };
const URG = { none: [L('Rien d’urgent', 'Nothing urgent'), 'bg-green-100 text-green-900'], watch: [L('À surveiller', 'Watch'), 'bg-gray-200 text-gray-800'], this_week: [L('Agir cette semaine', 'Act this week'), 'bg-amber-100 text-amber-900'], today: [L('Agir aujourd’hui', 'Act today'), 'bg-red-100 text-red-900'] };
const HEALTH = { healthy: L('Plante saine', 'Healthy plant'), mild: L('Atteinte légère', 'Mild damage'), moderate: L('Atteinte moyenne', 'Moderate damage'), severe: L('Atteinte sévère', 'Severe damage'), unknown: L('État non déterminé', 'Condition undetermined') };
const pill = ([t, c]: string[]) => `<span class="text-xs font-medium px-2 py-0.5 rounded-full ${c}">${esc(t)}</span>`;
const ul = (title: string, items: string[]) => (items.length ? `<div><h4 class="text-sm font-semibold mb-1">${esc(title)}</h4><ul class="list-disc pl-5 text-sm space-y-1">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '');

function card(r: Row): string {
  const d = r.result, warn = !d.is_plant ? L('Aucune plante reconnue sur la photo.', 'No plant recognised in the photo.') : d.photo_quality === 'insufficient' ? L('Photo insuffisante pour un diagnostic fiable.', 'Photo not good enough for a reliable diagnosis.') : '';
  return `<section class="card p-5 space-y-5"><div class="flex flex-wrap items-center gap-2"><h2 class="font-bold mr-auto">${esc(pick(cropById(r.crop)))} · ${esc(app.plot(r.plot_id)?.name ?? L('sans parcelle', 'no plot'))} · ${fmtDate(r.created_at)}</h2>${badge(r.status)}</div>
    <div class="flex gap-2 overflow-x-auto">${r.photos.map((p) => `<img data-photo="${esc(p)}" alt="${L('Photo de la plante', 'Plant photo')}" class="h-36 rounded-lg bg-gray-100"/>`).join('')}</div>
    <div class="flex flex-wrap items-center gap-2"><b>${esc(HEALTH[d.health])}</b>${pill(URG[d.urgency])}</div>
    ${warn || d.photo_advice ? `<p class="text-sm bg-amber-50 text-amber-900 rounded-lg p-3">${esc(warn)} ${esc(d.photo_advice)}</p>` : ''}
    ${r.final_diagnosis || r.review_notes ? `<p class="text-sm bg-blue-50 text-blue-900 rounded-lg p-3"><b>${L('Avis de l’agronome :', 'Agronomist’s view:')}</b> ${esc([r.final_diagnosis, r.review_notes].filter(Boolean).join('. '))}</p>` : ''}
    ${ul(L('Observé sur la photo', 'Seen in the photo'), d.observations)}
    ${d.hypotheses.length ? `<div><h3 class="font-semibold mb-2">${L('Causes possibles', 'Possible causes')}</h3><ol class="space-y-3">${d.hypotheses.map((h, i) => `<li class="border border-gray-200 rounded-lg p-3"><div class="flex flex-wrap items-center gap-2"><b>${i + 1}. ${esc(h.name)}</b>${h.scientific_name ? `<i class="text-sm text-gray-600">${esc(h.scientific_name)}</i>` : ''}<span class="text-xs text-gray-600">${esc(CAT[h.category] ? L(...CAT[h.category]) : h.category)}</span>${pill(CONF[h.confidence])}</div><div class="grid sm:grid-cols-2 gap-3 mt-2">${ul(L('Pour', 'For'), h.evidence)}${ul(L('À nuancer', 'Against'), h.against)}</div>${h.confirm_by ? `<p class="text-sm mt-2"><b>${L('Pour confirmer :', 'To confirm:')}</b> ${esc(h.confirm_by)}</p>` : ''}</li>`).join('')}</ol></div>` : ''}
    <div class="grid sm:grid-cols-2 gap-5">${ul(L('À faire maintenant', 'Do now'), d.immediate_actions)}${ul(L('Mesures culturales', 'Cultural measures'), d.cultural_control)}${ul(L('Lutte biologique', 'Biological control'), d.biological_control)}${ul(L('Lutte chimique (dernier recours)', 'Chemical control (last resort)'), d.chemical_control)}${ul(L('Nutrition et irrigation', 'Nutrition and irrigation'), d.nutrition_irrigation)}${ul(L('Prévention', 'Prevention'), d.prevention)}</div>
    ${d.chemical_control.length ? `<p class="text-xs text-gray-600">${L('Vérifiez l’homologation nationale du produit, la dose de l’étiquette et le délai avant récolte avant tout traitement.', 'Check national registration, label dose and pre-harvest interval before any treatment.')}</p>` : ''}
    ${d.follow_up ? `<p class="text-sm"><b>${L('Suivi :', 'Follow-up:')}</b> ${esc(d.follow_up)}</p>` : ''}
    ${app.canEdit ? `<div class="flex flex-wrap gap-2 pt-2 border-t border-gray-100"><button class="btn" data-review="confirmed" data-id="${r.id}"><i class="fas fa-check"></i>${L('Confirmer', 'Confirm')}</button><button class="btn-2" data-review="corrected" data-id="${r.id}"><i class="fas fa-pen"></i>${L('Corriger', 'Correct')}</button><button class="btn-2" data-review="rejected" data-id="${r.id}">${L('Rejeter', 'Reject')}</button>${r.project_id ? `<button class="btn-2" data-advice="${r.id}"><i class="fas fa-lightbulb"></i>${L('Créer un conseil', 'Create advice')}</button>` : ''}<button class="btn-2 ml-auto" data-del="${r.id}" aria-label="${L('Supprimer', 'Delete')}"><i class="fas fa-trash"></i></button></div>` : ''}</section>`;
}
const show = (r: Row | undefined, scroll = false) => { $('result').innerHTML = r ? card(r) : ''; if (r) void loadPhotos($('result')).catch(() => {}); if (scroll) $('result').scrollIntoView({ behavior: 'smooth' }); };
function history() {
  $('history').innerHTML = rows.length ? `<ul class="divide-y divide-gray-100">${rows.map((r) => `<li><button class="w-full flex items-center gap-3 py-2 text-left hover:bg-gray-50 rounded" data-open="${r.id}"><img data-photo="${esc(r.photos[0])}" alt="" class="w-14 h-14 object-cover rounded-lg bg-gray-100 shrink-0"/><span class="flex-1 min-w-0"><b class="block truncate text-sm">${esc(r.final_diagnosis || r.result.hypotheses[0]?.name || HEALTH[r.result.health])}</b><span class="text-xs text-gray-600">${esc(pick(cropById(r.crop)))} · ${esc(app.plot(r.plot_id)?.name ?? '–')} · ${fmtDate(r.created_at)}</span></span>${badge(r.status)}</button></li>`).join('')}</ul>` : `<p class="text-sm text-gray-600">${L('Aucune analyse pour le moment.', 'No analysis yet.')}</p>`;
  const reviewed = rows.filter((r) => r.status !== 'pending'), ok = reviewed.filter((r) => r.status === 'confirmed').length;
  $('accuracy').textContent = reviewed.length ? L(`${ok} diagnostic(s) confirmé(s) sur ${reviewed.length} vérifié(s) par l’équipe.`, `${ok} of ${reviewed.length} diagnoses reviewed by the team were confirmed.`) : '';
  void loadPhotos($('history')).catch(() => {});
}

if (app.canCollect) {
  $('ai-off').classList.toggle('hidden', app.me.ai_ready); $<HTMLButtonElement>('d-go').disabled = !app.me.ai_ready;
  $('d-plot').innerHTML = plotOptions(app, '', L('Aucune', 'None')); $('d-crop').innerHTML = options(CROPS.map((c): Opt => [c.id, pick(c)]), '', L('Choisir…', 'Choose…'));
  $('d-plot').addEventListener('change', () => { const c = app.cycle(val('d-plot')); if (c) $<HTMLSelectElement>('d-crop').value = c.crop; });
  const thumbs = () => { $('d-thumbs').innerHTML = files.map((f, i) => `<button type="button" data-rm="${i}" class="relative" title="${L('Retirer', 'Remove')}" aria-label="${L('Retirer la photo', 'Remove photo')} ${i + 1}"><img src="${URL.createObjectURL(f)}" alt="" class="w-full aspect-square object-cover rounded-lg"/><span class="absolute top-1 right-1 bg-black/60 text-white rounded-full w-5 h-5 text-xs leading-5">×</span></button>`).join(''); };
  for (const id of ['d-cam', 'd-files']) $(id).addEventListener('change', (e) => { const i = e.target as HTMLInputElement; files.push(...(i.files ?? [])); if (files.length > 4) { files.length = 4; toast(L('4 photos au maximum.', '4 photos at most.')); } i.value = ''; thumbs(); });
  $('d-thumbs').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rm]'); if (b) { files.splice(Number(b.dataset.rm), 1); thumbs(); } });
  $('diag').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!files.length) return toast(L('Ajoutez au moins une photo.', 'Add at least one photo.'), false);
    void busy($<HTMLButtonElement>('d-go'), async () => {
      $('result').innerHTML = `<div class="card p-8 text-center text-gray-700"><i class="fas fa-spinner fa-spin text-2xl text-[#194642] mb-3"></i><p>${L('Analyse en cours, environ 30 à 60 secondes…', 'Analysing, about 30 to 60 seconds…')}</p></div>`;
      try {
        const photos = await Promise.all(files.map(uploadPhoto));
        const { row } = await api<{ row: Row }>('diagnose', { method: 'POST', body: { photos, crop: val('d-crop'), plot_id: val('d-plot') || null, symptoms: val('d-symptoms'), lang } });
        rows.unshift(row); files.length = 0; thumbs(); $<HTMLTextAreaElement>('d-symptoms').value = ''; show(row, true); history();
      } catch (x) { $('result').innerHTML = ''; throw x; }
    });
  });
}
document.addEventListener('click', async (e) => {
  const t = e.target as HTMLElement, open = t.closest<HTMLElement>('[data-open]'), rev = t.closest<HTMLButtonElement>('[data-review]'), adv = t.closest<HTMLButtonElement>('[data-advice]'), del = t.closest<HTMLElement>('[data-del]');
  if (open) show(rows.find((r) => r.id === open.dataset.open), true);
  if (rev) {
    const id = rev.dataset.id!, status = rev.dataset.review!, r = rows.find((x) => x.id === id)!;
    const save = async (v: Record<string, any>) => { const { row } = await api<{ row: Row }>('diagnoses', { method: 'PUT', body: { id, status, ...v } }); rows = rows.map((x) => (x.id === id ? row : x)); show(row); history(); };
    if (status === 'confirmed') void busy(rev, () => save({ final_diagnosis: r.result.hypotheses[0]?.name ?? HEALTH[r.result.health] }));
    else formDialog(status === 'corrected' ? L('Corriger le diagnostic', 'Correct the diagnosis') : L('Rejeter le diagnostic', 'Reject the diagnosis'), [...(status === 'corrected' ? [{ key: 'final_diagnosis', label: L('Bon diagnostic', 'Correct diagnosis'), required: true, wide: true }] : []), { key: 'review_notes', label: L('Remarques', 'Notes'), type: 'textarea' as const }], {}, save);
  }
  if (adv) {
    const r = rows.find((x) => x.id === adv.dataset.advice)!, d = r.result, sec = (h: string, x: string[]) => (x.length ? `${h}\n${x.map((y) => `- ${y}`).join('\n')}` : '');
    void busy(adv, async () => {
      await api('recommendations', { method: 'POST', body: { project_id: r.project_id, plot_id: r.plot_id, category: 'health', priority: d.urgency === 'today' ? 'high' : d.urgency === 'this_week' ? 'medium' : 'low', title: (r.final_diagnosis || d.hypotheses[0]?.name || HEALTH[d.health]).slice(0, 200), body: [sec(L('À faire maintenant', 'Do now'), d.immediate_actions), sec(L('Mesures culturales', 'Cultural measures'), d.cultural_control), sec(L('Lutte biologique', 'Biological control'), d.biological_control), sec(L('Nutrition et irrigation', 'Nutrition and irrigation'), d.nutrition_irrigation), sec(L('Prévention', 'Prevention'), d.prevention)].filter(Boolean).join('\n\n').slice(0, 6000) } });
      toast(L('Conseil créé', 'Advice created'));
    });
  }
  if (del && (await confirmDelete(L('ce diagnostic', 'this diagnosis'), 'diagnoses', del.dataset.del!))) { rows = rows.filter((r) => r.id !== del.dataset.del); show(undefined); history(); }
});
rows = await list<Row>('diagnoses').catch((e) => { fail(e); return []; });
history();
