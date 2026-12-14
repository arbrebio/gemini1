import { $, L, api, badge, confirmDelete, entries, esc, fail, fmt, fmtDate, formDialog, pick, start, STATUS, SYSTEMS, today, type Cycle, type FormField, type Opt, type Plot, type Project } from './core';
import { CROPS, cropById } from '../../lib/agronomy/crops';
import { SOIL_WATER } from '../../lib/agronomy/irrigation';
import { centre, parseBoundary, polygonArea, selfIntersects } from '../../lib/agronomy/geo';

const app = await start();
const COUNTRIES: Opt[] = [['CI', "Côte d'Ivoire"], ['ZA', L('Afrique du Sud', 'South Africa')], ['SN', L('Sénégal', 'Senegal')], ['BF', 'Burkina Faso'], ['ML', 'Mali'], ['GH', 'Ghana'], ['TG', 'Togo'], ['BJ', L('Bénin', 'Benin')], ['GN', L('Guinée', 'Guinea')], ['CM', L('Cameroun', 'Cameroon')], ['OTHER', L('Autre', 'Other')]];
const IRRIGATION: Opt[] = [['drip', L('Goutte-à-goutte', 'Drip')], ['sprinkler', L('Aspersion', 'Sprinkler')], ['micro', L('Micro-aspersion', 'Micro-sprinkler')], ['pivot', 'Pivot'], ['surface', L('Gravitaire', 'Surface')], ['none', L('Pluvial', 'Rainfed')]];
const reload = () => location.reload();
const adminProjects = app.canEdit ? await api<{ rows: { id: string; name: string }[] }>('admin-projects').then((r) => r.rows).catch((e) => { fail(e); return []; }) : [];

const projectFields: FormField[] = [
  { key: 'name', label: L('Nom du projet', 'Project name'), required: true, wide: true },
  { key: 'admin_project_id', label: L('Projet admin lié', 'Linked admin project'), type: 'select', options: [['', L('Aucun', 'None')], ...adminProjects.map((p): Opt => [p.id, p.name])], wide: true },
  { key: 'client_name', label: 'Client' }, { key: 'location', label: L('Localité', 'Location') },
  { key: 'country', label: L('Pays', 'Country'), type: 'select', options: COUNTRIES }, { key: 'status', label: L('Statut', 'Status'), type: 'select', options: ['planned', 'active', 'paused', 'completed'].map((s): Opt => [s, pick(STATUS[s])]) },
  { key: 'start_date', label: L('Début', 'Start'), type: 'date' }, { key: 'end_date', label: L('Fin', 'End'), type: 'date' },
  { key: 'objective', label: L('Objectifs et protocole', 'Objectives and protocol'), type: 'textarea' },
];
const plotFields = (project?: string): FormField[] => [
  { key: 'name', label: L('Nom de la parcelle', 'Plot name'), required: true }, { key: 'code', label: 'Code', required: true, help: L('Court et unique, ex. YAK-S1. Utilisé dans les fichiers et Kobo.', 'Short and unique, e.g. YAK-S1. Used in files and Kobo.') },
  { key: 'system', label: L('Système', 'System'), type: 'select', options: entries(SYSTEMS) }, { key: 'area_m2', label: L('Surface (m²)', 'Area (m²)'), type: 'number', help: L('Calculée si vous dessinez la parcelle sur la carte.', 'Calculated when you draw the plot on the map.') },
  { key: 'soil', label: L('Texture du sol', 'Soil texture'), type: 'select', options: [['', '–'], ...Object.entries(SOIL_WATER).map(([k, v]): Opt => [k, pick(v)])] }, { key: 'irrigation', label: 'Irrigation', type: 'select', options: [['', '–'], ...IRRIGATION] },
  ...(project ? [{ key: 'project_id', label: L('Projet', 'Project'), type: 'select' as const, options: app.projects.map((p): Opt => [p.id, p.name]) }] : []),
  { key: 'notes', label: L('Remarques', 'Notes'), type: 'textarea' },
];
const cycleFields: FormField[] = [
  { key: 'crop', label: L('Culture', 'Crop'), type: 'select', required: true, options: CROPS.map((c): Opt => [c.id, pick(c)]) }, { key: 'variety', label: L('Variété', 'Variety') },
  { key: 'planted_on', label: L('Semis / plantation', 'Sowing / planting'), type: 'date', required: true }, { key: 'ended_on', label: L('Fin de campagne', 'End of cycle'), type: 'date' },
  { key: 'density_m2', label: L('Densité (plants/m²)', 'Density (plants/m²)'), type: 'number' }, { key: 'target_yield', label: L('Objectif de rendement (t/ha)', 'Target yield (t/ha)'), type: 'number' },
  { key: 'notes', label: L('Remarques', 'Notes'), type: 'textarea' },
];
const b = (act: string, id: string, icon: string, label: string) => `<button class="icon-btn" data-act="${act}" data-id="${id}" title="${esc(label)}" aria-label="${esc(label)}"><i class="fas ${icon}"></i></button>`;

const cycleRow = (c: Cycle) => `<li class="flex flex-wrap items-center gap-x-3 gap-y-1 py-1"><b>${esc(pick(cropById(c.crop)) || c.crop)}${c.variety ? ' ' + esc(c.variety) : ''}</b><span class="text-gray-600">${fmtDate(c.planted_on)} → ${c.ended_on ? fmtDate(c.ended_on) : L('en cours', 'running')}</span>${c.target_yield ? `<span class="text-gray-600">${L('objectif', 'target')} ${fmt(c.target_yield)} t/ha</span>` : ''}${c.density_m2 ? `<span class="text-gray-600">${fmt(c.density_m2)} ${L('plants/m²', 'plants/m²')}</span>` : ''}<a class="icon-btn" href="/agronomy/planting/?cycle=${c.id}" title="${L('Suivi de production', 'Production tracking')}" aria-label="${L('Suivi de production', 'Production tracking')}"><i class="fas fa-seedling"></i></a>${app.canEdit ? b('edit-cycle', c.id, 'fa-pen', L('Modifier la campagne', 'Edit cycle')) + b('del-cycle', c.id, 'fa-trash', L('Supprimer la campagne', 'Delete cycle')) : ''}</li>`;
const plotRow = (p: Plot) => `<tr><td><b>${esc(p.name)}</b><br><span class="text-xs text-gray-600 font-mono">${esc(p.code)}</span></td><td>${esc(pick(SYSTEMS[p.system]))}</td><td class="num">${p.area_m2 ? `${fmt(p.area_m2, 0)} m²<br><span class="text-xs text-gray-600">${fmt(p.area_m2 / 10_000, 3)} ha</span>` : `<span class="text-amber-800">${L('à renseigner', 'missing')}</span>`}</td>
  <td><ul>${app.cycles.filter((c) => c.plot_id === p.id).map(cycleRow).join('') || `<li class="text-gray-500">${L('Aucune campagne', 'No crop cycle')}</li>`}</ul>${app.canEdit ? `<button class="text-xs font-semibold text-[#194642] hover:underline" data-act="add-cycle" data-id="${p.id}">+ ${L('Campagne', 'Crop cycle')}</button>` : ''}</td>
  <td class="whitespace-nowrap text-right"><a class="icon-btn" href="/agronomy/map/?plot=${p.id}" title="${L('Carte', 'Map')}" aria-label="${L('Carte', 'Map')}"><i class="fas fa-map-location-dot ${p.boundary ? 'text-green-700' : ''}"></i></a>${app.canEdit ? b('file-plot', p.id, 'fa-file-arrow-up', L('Importer le contour (KML ou GeoJSON)', 'Import outline (KML or GeoJSON)')) + b('edit-plot', p.id, 'fa-pen', L('Modifier la parcelle', 'Edit plot')) + b('del-plot', p.id, 'fa-trash', L('Supprimer la parcelle', 'Delete plot')) : ''}</td></tr>`;

$('projects').innerHTML = app.projects.map((p) => { const ps = app.plots.filter((x) => x.project_id === p.id); return `<section class="card overflow-hidden"><div class="p-5 flex flex-wrap items-start justify-between gap-3"><div class="min-w-0"><h2 class="font-bold text-lg">${esc(p.name)} ${badge(p.status)}</h2><p class="text-sm text-gray-600">${[p.client_name, p.location, COUNTRIES.find((c) => c[0] === p.country)?.[1] ?? p.country, p.start_date && fmtDate(p.start_date)].filter(Boolean).map(esc).join(' · ')}</p>${p.objective ? `<p class="text-sm mt-2 whitespace-pre-line max-w-3xl">${esc(p.objective)}</p>` : ''}</div><div class="flex items-center gap-1">${app.canEdit ? `<button class="btn-2" data-act="add-plot" data-id="${p.id}"><i class="fas fa-plus"></i>${L('Parcelle', 'Plot')}</button>${b('edit-project', p.id, 'fa-pen', L('Modifier le projet', 'Edit project'))}${b('del-project', p.id, 'fa-trash', L('Supprimer le projet', 'Delete project'))}` : ''}</div></div>${ps.length ? `<div class="overflow-x-auto border-t border-gray-100"><table class="tbl"><thead><tr><th>${L('Parcelle', 'Plot')}</th><th>${L('Système', 'System')}</th><th class="num">${L('Surface', 'Area')}</th><th>${L('Campagnes', 'Crop cycles')}</th><th></th></tr></thead><tbody>${ps.map(plotRow).join('')}</tbody></table></div>` : ''}</section>`; }).join('')
  || `<div class="card p-10 text-center text-gray-600">${L('Aucun projet pour le moment.', 'No project yet.')}</div>`;

document.getElementById('add-project')?.addEventListener('click', () => formDialog(L('Nouveau projet', 'New project'), projectFields, { country: 'CI', status: 'active' }, async (v) => { await api('projects', { method: 'POST', body: v }); reload(); }));

$('projects').addEventListener('click', async (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!t) return;
  const id = t.dataset.id!, put = (entity: string) => async (v: Record<string, any>) => { await api(entity, { method: 'PUT', body: { id, ...v } }); reload(); };
  const plot = app.plot(id), project = app.project(id), cycle = app.cycles.find((c) => c.id === id);
  switch (t.dataset.act) {
    case 'edit-project': return formDialog(L('Modifier le projet', 'Edit project'), projectFields, project as Project, put('projects'));
    case 'add-plot': return formDialog(L('Nouvelle parcelle', 'New plot'), plotFields(), { system: 'open_field' }, async (v) => { await api('plots', { method: 'POST', body: { ...v, project_id: id } }); reload(); });
    case 'edit-plot': return formDialog(L('Modifier la parcelle', 'Edit plot'), plotFields(id), plot as Plot, put('plots'));
    case 'add-cycle': return formDialog(L('Nouvelle campagne', 'New crop cycle'), cycleFields, { planted_on: today() }, async (v) => { await api('cycles', { method: 'POST', body: { ...v, plot_id: id } }); reload(); });
    case 'edit-cycle': return formDialog(L('Modifier la campagne', 'Edit crop cycle'), cycleFields, cycle as Cycle, put('cycles'));
    case 'del-project': if (await confirmDelete(`« ${project!.name} »`, 'projects', id)) reload(); return;
    case 'del-plot': if (await confirmDelete(`« ${plot!.name} »`, 'plots', id)) reload(); return;
    case 'del-cycle': if (await confirmDelete(L('cette campagne', 'this crop cycle'), 'cycles', id)) reload(); return;
    case 'file-plot': {
      const f = document.createElement('input');
      f.type = 'file'; f.accept = '.kml,.geojson,.json';
      f.onchange = async () => {
        const ring = parseBoundary(await f.files![0].text());
        const { toast } = await import('./core');
        if (!ring) return toast(L('Aucun polygone WGS84 trouvé dans ce fichier.', 'No WGS84 polygon found in this file.'), false);
        if (selfIntersects(ring)) return toast(L('Ce contour se croise : corrigez-le dans QGIS.', 'This outline crosses itself: fix it in QGIS.'), false);
        const area = polygonArea(ring), c = centre(ring);
        if (!confirm(L(`Surface du contour : ${fmt(area, 0)} m². Remplacer le contour et la surface de « ${plot!.name} » ?`, `Outline area: ${fmt(area, 0)} m². Replace the outline and area of "${plot!.name}"?`))) return;
        try { await put('plots')({ boundary: ring, area_m2: Math.round(area * 10) / 10, lon: c[0], lat: c[1] }); } catch (x) { fail(x); }
      };
      f.click();
    }
  }
});
