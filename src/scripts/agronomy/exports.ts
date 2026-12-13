import { $, L, lang, api, busy, download, fail, fmt, list, options, start, today, val, type Rec } from './core';
import { koboPack, powerBiPack, pythonPack, qgisPack, rPack, sqlPack, workspacePack, type Dataset, type SceneRow } from '../../lib/agronomy/exports';
import type { Files } from '../../lib/agronomy/gis/write';
import { zip } from '../../lib/agronomy/sheets';

const app = await start();
$('x-project').innerHTML = options(app.projects.map((p) => [p.id, p.name]), new URLSearchParams(location.search).get('project'), L('Tous', 'All'));
$('x-status').innerHTML = options([['valid', L('Validés seulement', 'Validated only')], ['all', L('Validés et à valider', 'Validated and to review')]], 'valid');
$('x-images').innerHTML = options([['1', L('La plus récente', 'The latest')], ['6', L('Les 6 dernières', 'The last 6')], ['all', L('Toutes', 'All')]], '6');
$<HTMLInputElement>('x-from').value = today(-365); $<HTMLInputElement>('x-to').value = today();

let records: Rec[] = [], scenes: SceneRow[] = [];
/** The selected data; satellite grids are fetched only for the files that contain images. */
function dataset(): Dataset {
  const pr = val('x-project'), from = val('x-from') || '0000', to = val('x-to') || '9999', inside = (iso: string) => iso.slice(0, 10) >= from && iso.slice(0, 10) <= to;
  const plots = app.plots.filter((p) => !pr || p.project_id === pr), ids = new Set(plots.map((p) => p.id));
  return {
    today: today(), plots, projects: app.projects.filter((p) => !pr || p.id === pr), cycles: app.cycles.filter((c) => ids.has(c.plot_id)),
    records: records.filter((r) => ids.has(r.plot_id) && inside(r.recorded_at) && (r.status === 'valid' || (val('x-status') === 'all' && r.status === 'pending'))),
    scenes: scenes.filter((s) => ids.has(s.plot_id) && inside(s.acquired_at)),
  };
}
async function withImages(d: Dataset): Promise<Dataset> {
  const max = val('x-images') === 'all' ? Infinity : Number(val('x-images')), count = new Map<string, number>(), want = new Set<SceneRow>();
  for (const s of [...d.scenes].sort((a, b) => (a.acquired_at < b.acquired_at ? 1 : -1))) { const n = count.get(s.plot_id) ?? 0; if (n < max) { want.add(s); count.set(s.plot_id, n + 1); } }
  const todo = [...want].filter((s) => !s.grid);
  for (let i = 0; i < todo.length; i += 4) {
    $('x-count').textContent = L(`Lecture des images… ${i} / ${todo.length}`, `Reading images… ${i} / ${todo.length}`);
    await Promise.all(todo.slice(i, i + 4).map(async (s) => { s.grid = (await api<{ rows: SceneRow[] }>(`satellite?id=${s.id}`)).rows[0]?.grid; if (!s.grid) throw new Error(L('Une image n’a pas pu être lue. Rechargez la page.', 'An image could not be read. Reload the page.')); }));
  }
  return { ...d, scenes: d.scenes.map((s) => (want.has(s) ? s : { ...s, grid: undefined })) };
}
const PACKS: Record<string, { name: string; images?: boolean; make: (d: Dataset) => Files }> = {
  workspace: { name: 'espace-vscode', images: true, make: (d) => workspacePack(d, lang) }, sql: { name: 'sql', make: (d) => sqlPack(d, lang) }, r: { name: 'r', make: (d) => rPack(d, lang) }, python: { name: 'python', make: (d) => pythonPack(d, lang) },
  powerbi: { name: 'powerbi', make: (d) => powerBiPack(d, lang) }, qgis: { name: 'qgis', images: true, make: (d) => qgisPack(d, lang) }, kobo: { name: 'kobo', make: (d) => koboPack(d, lang) },
};
function count() {
  const d = dataset(), waiting = records.filter((r) => r.status === 'pending').length;
  $('x-count').textContent = L(`${fmt(d.plots.length, 0)} parcelle(s), ${fmt(d.records.length, 0)} relevé(s), ${fmt(d.scenes.length, 0)} image(s).`, `${fmt(d.plots.length, 0)} plot(s), ${fmt(d.records.length, 0)} record(s), ${fmt(d.scenes.length, 0)} image(s).`)
    + (waiting && val('x-status') === 'valid' ? ' ' + L(`${waiting} relevé(s) à valider non inclus.`, `${waiting} record(s) to review not included.`) : '');
}
async function load() {
  [records, scenes] = await Promise.all([list<Rec>('records', { from: val('x-from') || undefined }), list<SceneRow>('satellite')]);
  count();
}
document.querySelectorAll<HTMLButtonElement>('[data-pack]').forEach((b) => b.addEventListener('click', () => void busy(b, async () => {
  const p = PACKS[b.dataset.pack!];
  try { const d = dataset(); download(`arbrebio-agronomie-${p.name}-${today()}.zip`, zip(p.make(p.images ? await withImages(d) : d)) as BlobPart, 'application/zip'); } finally { count(); }
}).catch(() => {})));
$('x-from').addEventListener('change', () => void load().catch(fail));
for (const id of ['x-project', 'x-to', 'x-status', 'x-images']) $(id).addEventListener('change', count);
await load().catch(fail);
