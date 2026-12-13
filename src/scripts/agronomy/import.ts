import { $, L, download, fail, options, pick, plotOptions, start, val, type Opt } from './core';
import { previewSheet } from './sheetImport';
import { FORMS, formByType } from '../../lib/agronomy/forms';
import { parseCSV, readXLSX, writeXLSX, xlsForm, XLSX_MIME } from '../../lib/agronomy/sheets';

const app = await start();
const typeSelect = document.getElementById('i-type');
if (typeSelect) {
  typeSelect.innerHTML = options(FORMS.map((f): Opt => [f.type, pick(f)]), 'growth');
  $('i-plot').innerHTML = plotOptions(app, '', L('Aucune', 'None'));
}
const def = () => formByType(val('i-type') || 'growth')!;

$('tpl-xlsx').addEventListener('click', () => {
  const f = def();
  download(`modele-${f.type}.xlsx`, writeXLSX([
    { name: L('Données', 'Data'), rows: [['Date', L('Parcelle', 'Plot'), ...f.fields.map((x) => pick(x) + (x.unit ? ` (${x.unit})` : '')), L('Remarques', 'Notes')]] },
    { name: L('Aide', 'Help'), rows: [[L('Colonne', 'Column'), L('Obligatoire', 'Required'), 'Min', 'Max', L('Choix possibles', 'Allowed values')], ['Date', L('oui', 'yes'), '', '', 'AAAA-MM-JJ / JJ/MM/AAAA'], [L('Parcelle', 'Plot'), L('oui', 'yes'), '', '', app.plots.map((p) => p.code).join(', ')], ...f.fields.map((x) => [pick(x), x.required ? L('oui', 'yes') : '', x.min, x.max, x.options?.map((o) => L(o[1], o[2])).join(', ')])] },
  ]) as BlobPart, XLSX_MIME);
});
$('tpl-kobo').addEventListener('click', () => { const f = def(); download(`kobo-${f.type}.xlsx`, xlsForm(f, app.plots.map((p) => ({ code: p.code, name: `${p.code} - ${p.name}` }))) as BlobPart, XLSX_MIME); });

let sheet: string[][] = [];
const preview = () => previewSheet(app, sheet, { el: $('preview'), type: def().type, fallback: app.plot(val('i-plot')), done: () => { sheet = []; $<HTMLInputElement>('i-file').value = ''; } });
document.getElementById('i-file')?.addEventListener('change', async () => {
  const file = $<HTMLInputElement>('i-file').files?.[0];
  if (!file) return;
  try {
    if (file.size > 15 * 1024 * 1024) throw new Error(L('Fichier trop lourd (15 Mo max).', 'File too large (15 MB max).'));
    const b = new Uint8Array(await file.arrayBuffer());
    if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error(L('Ancien format .xls : enregistrez le fichier en .xlsx.', 'Old .xls format: save the file as .xlsx.'));
    // Excel on Windows often writes CSV in Windows-1252 instead of UTF-8.
    const text = () => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); } };
    sheet = b[0] === 0x50 && b[1] === 0x4b ? await readXLSX(b) : parseCSV(text());
    if (sheet.length < 2) throw new Error(L('Le fichier ne contient aucune ligne de données.', 'The file has no data row.'));
    await preview();
  } catch (e) { sheet = []; $('preview').innerHTML = ''; fail(e); }
});
for (const id of ['i-type', 'i-plot']) document.getElementById(id)?.addEventListener('change', () => void preview());
