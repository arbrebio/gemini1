import { L, api, busy, esc, pick, toast, type App, type Plot } from './core';
import { derivedHtml, valuesHtml } from './display';
import { formByType, validateRecord } from '../../lib/agronomy/forms';
import { mapColumns, parseDate } from '../../lib/agronomy/sheets';

/** Same row, same id: makes a second import of the file harmless. */
export async function rowId(parts: unknown): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts))));
  return [...h].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface SheetOptions { el: HTMLElement; type: string; fallback?: Plot; done?: () => void }
/** Checks every row of a sheet (first row = titles), shows the result and imports the good rows on request. */
export async function previewSheet(app: App, sheet: string[][], o: SheetOptions): Promise<void> {
  if (!sheet.length) return;
  const f = formByType(o.type)!, [head, ...body] = sheet, m = mapColumns(head, f), kobo = head.some((h) => /^_uuid$|^_submission_time$/.test(h.trim()));
  const used = new Set([m.date, m.plot, m.id, m.notes, ...Object.values(m.fields)]), ignored = head.filter((h, i) => h.trim() && !used.has(i));
  if (m.date < 0 || !Object.keys(m.fields).length) {
    o.el.innerHTML = `<p class="text-sm text-red-700">${m.date < 0 ? L('Aucune colonne « Date » trouvée.', 'No "Date" column found.') : L('Aucune colonne ne correspond à ce type de relevé. Vérifiez le type choisi ou partez du modèle Excel.', 'No column matches this record type. Check the chosen type or start from the Excel template.')}</p><p class="text-sm text-gray-600 mt-2">${L('Colonnes lues :', 'Columns read:')} ${head.map(esc).join(', ')}</p>`;
    return;
  }
  const byCode = new Map(app.plots.flatMap((p) => [[p.code.toLowerCase(), p], [p.name.toLowerCase(), p]] as const)), fallback = o.fallback;
  const rows = await Promise.all(body.map(async (r, i) => {
    const named = m.plot >= 0 ? (r[m.plot] ?? '').trim() : '', plot = named ? byCode.get(named.toLowerCase()) : fallback, at = parseDate(r[m.date] ?? '');
    const data = Object.fromEntries(Object.entries(m.fields).map(([k, c]) => [k, r[c] ?? '']).filter(([, v]) => v !== '')), c = plot && at ? app.cycle(plot.id, at.slice(0, 10)) : undefined;
    const v = validateRecord(f.type, data, { area_m2: plot?.area_m2, crop: c?.crop }), errors = v.errors.map(pick);
    if (!at) errors.unshift(L(`Date illisible « ${r[m.date] ?? ''} »`, `Unreadable date "${r[m.date] ?? ''}"`));
    if (!plot) errors.unshift(named ? L(`Parcelle inconnue « ${named} »`, `Unknown plot "${named}"`) : L('Parcelle manquante', 'Missing plot'));
    const own = m.id >= 0 ? (r[m.id] ?? '').trim().replace(/[^\w.-]/g, '') : '';
    return { line: i + 2, plot, at, v, errors, data, notes: m.notes >= 0 ? (r[m.notes] ?? '').trim() : '', id: own.length >= 8 ? `${kobo ? 'kobo' : 'file'}:${f.type}:${own.slice(0, 80)}` : `file:${f.type}:${await rowId([plot?.id, at, data])}` };
  }));
  const good = rows.filter((r) => !r.errors.length), bad = rows.filter((r) => r.errors.length), flagged = good.filter((r) => r.v.flags.length);
  o.el.innerHTML = `<p class="text-sm mb-3"><b>${good.length}</b> ${L('ligne(s) prête(s)', 'row(s) ready')}${flagged.length ? ` · <span class="text-amber-800">${flagged.length} ${L('avec valeur inhabituelle', 'with an unusual value')}</span>` : ''}${bad.length ? ` · <span class="text-red-700">${bad.length} ${L('refusée(s)', 'refused')}</span>` : ''}</p>
    ${ignored.length ? `<p class="text-xs text-gray-600 mb-3">${L('Colonnes ignorées :', 'Columns ignored:')} ${ignored.slice(0, 30).map(esc).join(', ')}</p>` : ''}
    ${good.length ? `<button data-go class="btn mb-4"><i class="fas fa-file-import"></i>${L(`Importer ${good.length} ligne(s)`, `Import ${good.length} row(s)`)}</button>` : ''}
    <div class="overflow-x-auto max-h-[55vh]"><table class="tbl"><thead><tr><th>${L('Ligne', 'Row')}</th><th>${L('Parcelle', 'Plot')}</th><th>Date</th><th>${L('Mesures', 'Measurements')}</th><th>${L('Calculé / problème', 'Calculated / problem')}</th></tr></thead><tbody>${[...bad, ...good].slice(0, 200).map((r) => `<tr><td>${r.line}</td><td>${esc(r.plot?.name ?? '')}</td><td class="whitespace-nowrap">${r.at ? r.at.slice(0, 16).replace('T', ' ') : ''}</td><td>${valuesHtml(f.type, r.v.values, r.v.flags.map((x) => x.field!))}</td><td>${r.errors.length ? `<span class="text-red-700">${r.errors.map(esc).join(' · ')}</span>` : derivedHtml(r.v.derived) + r.v.flags.map((x) => `<p class="text-xs text-amber-800">${esc(pick(x))}</p>`).join('')}</td></tr>`).join('')}</tbody></table></div>`;
  o.el.querySelector('[data-go]')?.addEventListener('click', (e) => void busy(e.currentTarget as HTMLButtonElement, async () => {
    let saved = 0, duplicates = 0; const refused: string[] = [];
    for (let i = 0; i < good.length; i += 250) {
      const part = good.slice(i, i + 250);
      const res = await api<{ saved: number; duplicates: number; rejected: { index: number; fr: string; en: string }[] }>('import', { method: 'POST', body: { records: part.map((r) => ({ client_id: r.id, type: f.type, plot_id: r.plot!.id, recorded_at: r.at, data: r.data, notes: r.notes || null, source: kobo ? 'kobo' : 'import' })) } });
      saved += res.saved; duplicates += res.duplicates; refused.push(...res.rejected.map((x) => `${L('Ligne', 'Row')} ${part[x.index].line} : ${pick(x)}`));
    }
    o.done?.();
    o.el.innerHTML = `<div class="rounded-lg bg-green-50 text-green-900 p-4 text-sm"><p class="font-semibold">${L(`${saved} relevé(s) ajouté(s)`, `${saved} record(s) added`)}${duplicates ? ` · ${duplicates} ${L('déjà présent(s), ignoré(s)', 'already present, skipped')}` : ''}</p><a class="underline" href="/agronomy/collect/?type=${f.type}&status=pending">${L('Contrôler et valider ces relevés', 'Review and validate these records')}</a></div>${refused.length ? `<ul class="text-sm text-red-700 mt-3">${refused.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
    toast(L('Import terminé', 'Import finished'));
  }));
}
