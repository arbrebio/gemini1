/**
 * Ready-to-use files for the engineer's own tools: SQL (PostgreSQL / PostGIS,
 * SQLite), R, Python, Power BI, QGIS, KoboToolbox and a VS Code workspace.
 * All of them are built from the same tables, so figures always agree.
 */
import { DERIVED, FORMS } from './forms';
import { closeRing, toGeoJSON, type LonLat, type Shape } from './geo';
import { outlineStyle, rasterStyle, RATE_UNITS, writeGeoTIFF, writeISOXML, writeShapefile, zoneStyle, type Files, type Task } from './gis/write';
import { INDEX_KEYS, INDICES, type Grid, type IndexKey, type IndexStats } from './indices';
import { seasonSummary } from './season';
import { toCSV, writeXLSX, xlsForm, type Cell } from './sheets';
import { extendZones, zonePolygons, type Zoning } from './vra';
import queriesSql from './templates/requetes.sql?raw';
import postgisSql from './templates/postgis.sql?raw';
import analyseR from './templates/analyse.R?raw';
import analysePy from './templates/analyse.py?raw';
import indicesPy from './templates/indices.py?raw';
import measuresDax from './templates/mesures.dax?raw';

export type Lang = 'fr' | 'en';
export interface ProjectRow { id: string; name: string; client_name: string | null; country: string; location: string | null; status: string; start_date: string | null; end_date: string | null }
export interface PlotRow { id: string; project_id: string; code: string; name: string; system: string; area_m2: number | null; boundary: LonLat[] | null; lat: number | null; lon: number | null; soil: string | null; irrigation: string | null }
export interface CycleRow { id: string; plot_id: string; crop: string; variety: string | null; planted_on: string; ended_on: string | null; density_m2: number | null; target_yield: number | null }
export interface RecordRow { id: string; type: string; project_id: string; plot_id: string; cycle_id: string | null; recorded_at: string; treatment: string | null; data: Record<string, any>; derived: Record<string, any>; notes: string | null; source: string; status: string }
export type SceneStats = Partial<Record<IndexKey, IndexStats | null>> & { custom?: (IndexStats & { label: string; unit: string | null }) | null };
export type SceneGrid = Omit<Grid, 'values'> & Partial<Record<IndexKey | 'custom', (number | null)[]>>;
export interface SceneRow { id: string; plot_id: string; acquired_at: string; clear_pct: number; stats: SceneStats; grid?: SceneGrid }
export interface Dataset { projects: ProjectRow[]; plots: PlotRow[]; cycles: CycleRow[]; records: RecordRow[]; scenes: SceneRow[]; today: string }

// ── Tables ────────────────────────────────────────────────────────────────
type Kind = 'id' | 'text' | 'number' | 'date' | 'datetime';
export interface Column { name: string; kind: Kind; /** Table whose first column this one points to */ ref?: string }
export interface Table { name: string; columns: Column[]; rows: Cell[][] }
const c = (name: string, kind: Kind = 'text', ref?: string): Column => ({ name, kind, ref });
const moment = (iso: string) => iso.slice(0, 19).replace('T', ' '), day = (iso: string) => iso.slice(0, 10);

/** Calculated values are the ones each protocol derives; text results (texture, rating) stay out of the measurements. */
const TEXT_DERIVED = new Set(['texture', 'rating']);
const DERIVED_OF: Record<string, string[]> = {
  yield: ['yield_t_ha', 'marketable_pct', 'fruit_g'], irrigation: ['depth_mm', 'flow_m3h'], fertigation: ['drain_pct', 'ec_delta'], climate: ['vpd_kpa', 'gdd'], soil: ['texture'], water: ['sar'],
  uniformity: ['du_pct', 'cu_pct', 'mean_lh', 'rating'], health: ['incidence_pct'], treatment: ['product_used', 'water_l'], input: ['n_kg_ha', 'p2o5_kg_ha', 'k2o_kg_ha'],
};
const clean = (u?: string | null) => (u ? u : null);

/** Reference tables and one long table of measurements. `wide` adds one table per record type. */
export function buildTables(d: Dataset, wide = true): Table[] {
  const plotIds = new Set(d.plots.map((p) => p.id)), records = d.records.filter((r) => plotIds.has(r.plot_id)), cycles = d.cycles.filter((x) => plotIds.has(x.plot_id));
  const crop = new Map(cycles.map((x) => [x.id, x.crop])), used = new Set(FORMS.filter((f) => records.some((r) => r.type === f.type)).map((f) => f.type));
  const variables: Cell[][] = [], choices: Cell[][] = [], measurements: Cell[][] = [];
  for (const f of FORMS) {
    for (const x of f.fields) {
      if (x.type === 'number' || x.type === 'int') variables.push([`${f.type}.${x.key}`, f.type, x.key, x.fr, x.en, clean(x.unit), 0]);
      for (const o of x.options ?? []) choices.push([`${f.type}.${x.key}`, o[0], o[1], o[2]]);
    }
    for (const k of DERIVED_OF[f.type] ?? []) if (!TEXT_DERIVED.has(k)) variables.push([`${f.type}.${k}`, f.type, k, DERIVED[k].fr, DERIVED[k].en, clean(DERIVED[k].unit), 1]);
  }
  const known = new Set(variables.map((v) => v[0]));
  for (const r of records) for (const [k, v] of Object.entries({ ...r.data, ...r.derived })) if (typeof v === 'number' && Number.isFinite(v) && known.has(`${r.type}.${k}`)) measurements.push([r.id, r.plot_id, `${r.type}.${k}`, day(r.recorded_at), v]);
  const tables: Table[] = [
    { name: 'projects', columns: [c('project_id', 'id'), c('name'), c('client_name'), c('country'), c('location'), c('status'), c('start_date', 'date'), c('end_date', 'date')], rows: d.projects.map((p) => [p.id, p.name, p.client_name, p.country, p.location, p.status, p.start_date, p.end_date]) },
    { name: 'plots', columns: [c('plot_id', 'id'), c('project_id', 'id', 'projects'), c('code'), c('name'), c('system'), c('area_m2', 'number'), c('lat', 'number'), c('lon', 'number'), c('soil'), c('irrigation'), c('boundary_wkt')],
      rows: d.plots.map((p) => [p.id, p.project_id, p.code, p.name, p.system, p.area_m2, p.lat, p.lon, p.soil, p.irrigation, p.boundary ? `POLYGON((${closeRing(p.boundary).map(([x, y]) => `${x} ${y}`).join(', ')}))` : null]) },
    { name: 'cycles', columns: [c('cycle_id', 'id'), c('plot_id', 'id', 'plots'), c('crop'), c('variety'), c('planted_on', 'date'), c('ended_on', 'date'), c('density_m2', 'number'), c('target_t_ha', 'number')], rows: cycles.map((x) => [x.id, x.plot_id, x.crop, x.variety, x.planted_on, x.ended_on, x.density_m2, x.target_yield]) },
    { name: 'records', columns: [c('record_id', 'id'), c('plot_id', 'id', 'plots'), c('cycle_id', 'id', 'cycles'), c('crop'), c('type'), c('recorded_at', 'datetime'), c('treatment'), c('status'), c('source'), c('notes')],
      rows: records.map((r) => [r.id, r.plot_id, r.cycle_id && crop.has(r.cycle_id) ? r.cycle_id : null, (r.cycle_id && crop.get(r.cycle_id)) || null, r.type, moment(r.recorded_at), r.treatment, r.status, r.source, r.notes]) },
    { name: 'variables', columns: [c('variable_id', 'id'), c('record_type'), c('field'), c('label_fr'), c('label_en'), c('unit'), c('calculated', 'number')], rows: variables },
    { name: 'measurements', columns: [c('record_id', 'id', 'records'), c('plot_id', 'id', 'plots'), c('variable_id', 'id', 'variables'), c('record_date', 'date'), c('value', 'number')], rows: measurements },
    { name: 'season', columns: [c('cycle_id', 'id', 'cycles'), c('plot_id', 'id', 'plots'), c('crop'), c('planted_on', 'date'), c('yield_t_ha', 'number'), c('yield_basis'), c('target_t_ha', 'number'), c('marketable_pct', 'number'), c('harvest_kg', 'number'), c('water_m3', 'number'), c('water_mm', 'number'), c('water_productivity_kg_m3', 'number'), c('n_kg_ha', 'number'), c('p2o5_kg_ha', 'number'), c('k2o_kg_ha', 'number'), c('nitrogen_productivity_kg_kg', 'number')],
      rows: cycles.map((x) => { const s = seasonSummary(x, d.plots.find((p) => p.id === x.plot_id)!.area_m2, records, d.today); return [x.id, x.plot_id, x.crop, x.planted_on, s.yieldTha, s.basis, x.target_yield, s.marketablePct, s.harvestKg, s.waterM3, s.waterMm, s.waterProductivity, s.n, s.p2o5, s.k2o, s.nitrogenProductivity]; }) },
    { name: 'satellite', columns: [c('scene_id', 'id'), c('plot_id', 'id', 'plots'), c('acquired_on', 'date'), c('index_name'), c('clear_pct', 'number'), c('pixels', 'number'), c('mean', 'number'), c('sd', 'number'), c('cv_pct', 'number'), c('min', 'number'), c('p10', 'number'), c('median', 'number'), c('p90', 'number'), c('max', 'number')],
      rows: d.scenes.filter((s) => plotIds.has(s.plot_id)).flatMap((s) => Object.entries(s.stats).flatMap(([k, v]): Cell[][] => (v ? [[s.id, s.plot_id, day(s.acquired_at), k === 'custom' ? (v as { label: string }).label : k, s.clear_pct, v.n, v.mean, v.sd, v.cv, v.min, v.p10, v.median, v.p90, v.max]] : []))) },
    { name: 'choices', columns: [c('variable_id'), c('code'), c('label_fr'), c('label_en')], rows: choices },
  ];
  if (wide) for (const f of FORMS.filter((x) => used.has(x.type))) {
    const own = f.fields.map((x) => c(x.key, x.type === 'number' || x.type === 'int' ? 'number' : 'text')), extra = (DERIVED_OF[f.type] ?? []).filter((k) => !f.fields.some((x) => x.key === k)).map((k) => c(k, TEXT_DERIVED.has(k) ? 'text' : 'number'));
    tables.push({ name: `obs_${f.type}`, columns: [c('record_id', 'id', 'records'), c('obs_plot_id', 'id', 'plots'), c('record_date', 'date'), ...own, ...extra],
      rows: records.filter((r) => r.type === f.type).map((r) => [r.id, r.plot_id, day(r.recorded_at), ...own.map((x): Cell => { const v = r.data[x.name]; return Array.isArray(v) ? v.join('; ') : v ?? null; }), ...extra.map((x): Cell => r.derived[x.name] ?? null)]) });
  }
  return tables;
}

// ── SQL ───────────────────────────────────────────────────────────────────
const SQL_TYPE: Record<Kind, string> = { id: 'VARCHAR(64)', text: 'TEXT', number: 'DOUBLE PRECISION', date: 'DATE', datetime: 'TIMESTAMP' };
const ONE_PER_ROW = new Set(['projects', 'plots', 'cycles', 'records', 'variables']);
/** Standard SQL accepted by PostgreSQL and SQLite. Nothing is ever dropped or replaced. */
export function toSQL(tables: Table[]): string {
  const lit = (v: Cell) => (v == null || (typeof v === 'number' && !Number.isFinite(v)) ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/\0/g, '').replace(/'/g, "''")}'`);
  const out = ['-- Arbre Bio Africa - données agronomiques (PostgreSQL 12+ ou SQLite 3)', '-- À charger dans une base NEUVE et vide : psql -d agronomie -v ON_ERROR_STOP=1 -f agronomie.sql', '-- Dates et heures en UTC. Description des variables : table variables ; codes des listes : table choices.', '', 'BEGIN;', ''];
  for (const t of tables) {
    const keyed = ONE_PER_ROW.has(t.name) || t.name === 'season' || t.name.startsWith('obs_');
    out.push(`CREATE TABLE ${t.name} (`, t.columns.map((x, i) => `  "${x.name}" ${SQL_TYPE[x.kind]}${i === 0 && keyed ? ' PRIMARY KEY' : ''}${x.ref ? ` REFERENCES ${x.ref}` : ''}`).join(',\n') + (t.name === 'measurements' ? ',\n  PRIMARY KEY (record_id, variable_id)' : t.name === 'satellite' ? ',\n  PRIMARY KEY (scene_id, index_name)' : ''), ');');
    for (let i = 0; i < t.rows.length; i += 500) out.push(`INSERT INTO ${t.name} VALUES`, t.rows.slice(i, i + 500).map((r) => `(${r.map(lit).join(', ')})`).join(',\n') + ';');
    out.push('');
  }
  out.push('CREATE INDEX measurements_lookup ON measurements (variable_id, plot_id, record_date);', 'CREATE INDEX satellite_lookup ON satellite (plot_id, index_name, acquired_on);', '', 'COMMIT;', '');
  return out.join('\n');
}

// ── Packs ─────────────────────────────────────────────────────────────────
const csvs = (tables: Table[]): Files => tables.map((t) => [`donnees/${t.name}.csv`, toCSV([t.columns.map((x) => x.name), ...t.rows], ',')]);
const guide = (lang: Lang, fr: string, en: string): [string, string] => [lang === 'fr' ? 'LISEZ-MOI.txt' : 'README.txt', '﻿' + (lang === 'fr' ? fr : en).trim().replace(/\n/g, '\r\n') + '\r\n'];
const REQUIREMENTS = 'numpy>=1.24\npandas>=2.0\ngeopandas>=1.0\nrasterio>=1.3\nshapely>=2.0\npyogrio>=0.7\n';
const RPROJ = 'Version: 1.0\n\nRestoreWorkspace: No\nSaveWorkspace: No\nAlwaysSaveHistory: No\n\nEncoding: UTF-8\n';

const sqlFiles = (d: Dataset): Files => [['sql/agronomie.sql', toSQL(buildTables(d))], ['sql/postgis.sql', postgisSql], ['sql/requetes.sql', queriesSql]];
const SQL_GUIDE = {
  fr: `SQL - PostgreSQL, PostGIS et SQLite
1. Créer une base vide :            createdb agronomie
2. Charger les données :            psql -d agronomie -v ON_ERROR_STOP=1 -f sql/agronomie.sql
3. Avec PostGIS (facultatif) :      psql -d agronomie -v ON_ERROR_STOP=1 -f sql/postgis.sql
   QGIS ouvre ensuite les couches plots, v_plots_area, v_plots_index et v_plots_current (Couche > Ajouter > PostgreSQL).
4. Requêtes d'analyse :             sql/requetes.sql
Sans serveur : sqlite3 agronomie.db < sql/agronomie.sql
Pour une mise à jour, recréez une base vide : le fichier n'efface et ne remplace jamais rien.`,
  en: `SQL - PostgreSQL, PostGIS and SQLite
1. Create an empty database:        createdb agronomie
2. Load the data:                   psql -d agronomie -v ON_ERROR_STOP=1 -f sql/agronomie.sql
3. With PostGIS (optional):         psql -d agronomie -v ON_ERROR_STOP=1 -f sql/postgis.sql
   QGIS then opens the layers plots, v_plots_area, v_plots_index and v_plots_current (Layer > Add > PostgreSQL).
4. Analysis queries:                sql/requetes.sql
Without a server: sqlite3 agronomie.db < sql/agronomie.sql
To update, create a new empty database: the file never deletes or replaces anything.`,
};
export const sqlPack = (d: Dataset, lang: Lang): Files => [...sqlFiles(d), guide(lang, SQL_GUIDE.fr, SQL_GUIDE.en)];

const R_GUIDE = {
  fr: `R et RStudio
Double-cliquez sur agronomie.Rproj, ouvrez r/analyse.R, puis cliquez sur « Source ».
R seul suffit, aucun paquet à installer. Résultats dans le dossier « resultats » :
statistiques, ANOVA + test de Tukey, corrélations et graphiques (PDF).
La variable étudiée et les groupes se choisissent en haut du script (identifiants : donnees/variables.csv).`,
  en: `R and RStudio
Double-click agronomie.Rproj, open r/analyse.R, then click "Source".
Plain R is enough, no package to install. Results go to the "resultats" folder:
statistics, ANOVA + Tukey test, correlations and charts (PDF).
Choose the variable and the groups at the top of the script (identifiers: donnees/variables.csv).`,
};
export const rPack = (d: Dataset, lang: Lang): Files => [['agronomie.Rproj', RPROJ], ['r/analyse.R', analyseR], ...csvs(buildTables(d)), guide(lang, R_GUIDE.fr, R_GUIDE.en)];

const PY_GUIDE = {
  fr: `Python
python -m pip install -r requirements.txt
python python/analyse.py            statistiques, tableau large, relation avec le NDVI
python python/indices.py --help     NDVI, NDRE, SAVI, NDWI, NDMI, zonage et préconisation
                                    depuis vos propres images Sentinel-2 ou de drone`,
  en: `Python
python -m pip install -r requirements.txt
python python/analyse.py            statistics, wide table, relation with NDVI
python python/indices.py --help     NDVI, NDRE, SAVI, NDWI, NDMI, zoning and prescription
                                    from your own Sentinel-2 or drone images`,
};
const pyFiles: Files = [['python/analyse.py', analysePy], ['python/indices.py', indicesPy], ['requirements.txt', REQUIREMENTS]];
export const pythonPack = (d: Dataset, lang: Lang): Files => [...pyFiles, ...csvs(buildTables(d)), ['qgis/parcelles.geojson', plotsGeoJSON(d)], guide(lang, PY_GUIDE.fr, PY_GUIDE.en)];

/** Star model in one workbook with real Excel dates, DAX measures and a theme. */
const biFiles = (d: Dataset, lang: Lang): Files => {
  const keep = new Set(['projects', 'plots', 'cycles', 'records', 'variables', 'measurements', 'season', 'satellite']), tables = buildTables(d, false).filter((t) => keep.has(t.name));
  const sheets = tables.map((t) => ({ name: t.name, rows: [t.columns.map((x): Cell => x.name), ...t.rows.map((r) => r.map((v, i): Cell => (v != null && (t.columns[i].kind === 'date' || t.columns[i].kind === 'datetime') ? new Date(String(v).replace(' ', 'T') + (t.columns[i].kind === 'date' ? 'T00:00:00Z' : 'Z')) : v)))] }));
  const days = tables.flatMap((t) => t.columns.flatMap((x, i) => (['record_date', 'acquired_on'].includes(x.name) ? t.rows.map((r) => String(r[i])) : []))).reduce((a, x) => [x < a[0] ? x : a[0], x > a[1] ? x : a[1]], ['9', '0']);
  // Whole years, as Power BI time functions expect.
  const from = days[0] === '9' ? d.today : days[0], to = days[1] === '0' ? d.today : days[1], cal: Cell[][] = [['date', 'year', 'month', 'month_name', 'year_month', 'week']], end = Date.UTC(+to.slice(0, 4), 11, 31);
  const name = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', timeZone: 'UTC' });
  for (let t = Date.UTC(+from.slice(0, 4), 0, 1); t <= end; t += 86_400_000) { const x = new Date(t), th = new Date(t + (4 - (x.getUTCDay() || 7)) * 86_400_000); cal.push([x, x.getUTCFullYear(), x.getUTCMonth() + 1, name.format(x), x.toISOString().slice(0, 7), Math.ceil(((th.getTime() - Date.UTC(th.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7)]); }
  return [['powerbi/agronomie-powerbi.xlsx', writeXLSX([...sheets, { name: 'calendar', rows: cal }])], ['powerbi/mesures.dax', measuresDax],
    ['powerbi/theme-arbre-bio.json', JSON.stringify({ name: 'Arbre Bio', dataColors: ['#0b6b3a', '#2a78d6', '#eb6834', '#eda100', '#4a3aa7', '#e87ba4', '#1baf7a', '#e34948'], background: '#FFFFFF', foreground: '#1f2937', tableAccent: '#0b6b3a' }, null, 2)]];
};
const BI_GUIDE = {
  fr: `Power BI Desktop
1. Obtenir les données > Classeur Excel > powerbi/agronomie-powerbi.xlsx, cochez les 9 feuilles, puis Charger.
2. Vue Modèle : vérifiez ces relations (un à plusieurs). Power BI en crée une partie tout seul.
     projects[project_id]      -> plots[project_id]
     plots[plot_id]            -> measurements[plot_id], season[plot_id], satellite[plot_id]
     variables[variable_id]    -> measurements[variable_id]
     calendar[date]            -> measurements[record_date], satellite[acquired_on]
   Supprimez les autres relations vers plots si elles rendent le modèle ambigu.
   Sélectionnez calendar, puis « Marquer comme table de dates » (colonne date).
3. Vue Requête DAX : collez powerbi/mesures.dax, puis « Mettre à jour le modèle ».
4. Affichage > Thèmes > Rechercher des thèmes : powerbi/theme-arbre-bio.json.
Mise à jour : remplacez le classeur par un nouvel export du même nom, puis Actualiser.
Un fichier .pbix ne peut être créé que par Power BI Desktop : enregistrez le vôtre après ces étapes.`,
  en: `Power BI Desktop
1. Get data > Excel workbook > powerbi/agronomie-powerbi.xlsx, tick the 9 sheets, then Load.
2. Model view: check these relationships (one to many). Power BI creates some of them itself.
     projects[project_id]      -> plots[project_id]
     plots[plot_id]            -> measurements[plot_id], season[plot_id], satellite[plot_id]
     variables[variable_id]    -> measurements[variable_id]
     calendar[date]            -> measurements[record_date], satellite[acquired_on]
   Delete other relationships to plots if they make the model ambiguous.
   Select calendar, then "Mark as date table" (date column).
3. DAX query view: paste powerbi/mesures.dax, then "Update model".
4. View > Themes > Browse for themes: powerbi/theme-arbre-bio.json.
To update: replace the workbook with a new export of the same name, then Refresh.
Only Power BI Desktop can create a .pbix file: save yours after these steps.`,
};
export const powerBiPack = (d: Dataset, lang: Lang): Files => [...biFiles(d, lang), guide(lang, BI_GUIDE.fr, BI_GUIDE.en)];

// ── QGIS ──────────────────────────────────────────────────────────────────
export const GREENS = ['#f7fcf0', '#c9eac3', '#8fd19e', '#4eb36f', '#238b45', '#00441b'], BLUES = ['#f7fbff', '#c6dbef', '#9ecae1', '#6baed6', '#2171b5', '#08306b'];
export const rampOf = (k: string): string[] => (k === 'ndwi' || k === 'ndmi' ? BLUES : GREENS);
const safe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').slice(0, 60) || 'x';
function plotsGeoJSON(d: Dataset): string {
  return JSON.stringify(toGeoJSON(d.plots.filter((p) => p.boundary).map((p): Shape => {
    const last = d.scenes.filter((s) => s.plot_id === p.id && s.stats.ndvi).sort((a, b) => (a.acquired_at < b.acquired_at ? 1 : -1))[0], cy = d.cycles.filter((x) => x.plot_id === p.id && x.planted_on <= d.today && (!x.ended_on || x.ended_on >= d.today)).sort((a, b) => (a.planted_on < b.planted_on ? 1 : -1))[0];
    return { layer: 'plots', name: p.name, kind: 'polygon', coords: p.boundary!, props: { code: p.code, project: d.projects.find((x) => x.id === p.project_id)?.name ?? null, system: p.system, area_m2: p.area_m2, soil: p.soil, irrigation: p.irrigation, crop: cy?.crop ?? null, planted_on: cy?.planted_on ?? null, image_date: last ? day(last.acquired_at) : null, ...Object.fromEntries(INDEX_KEYS.map((k) => [k, last?.stats[k]?.mean ?? null])) } };
  })));
}
const qgisFiles = (d: Dataset): Files => {
  const out: Files = [['qgis/parcelles.geojson', plotsGeoJSON(d)], ['qgis/parcelles.qml', outlineStyle()]], seen = new Set<string>();
  for (const p of d.plots) {
    const scenes = d.scenes.filter((s) => s.plot_id === p.id && s.grid);
    for (const k of [...INDEX_KEYS, 'custom'] as const) {
      const own = scenes.filter((s) => s.stats[k] && s.grid![k]);
      // One scale for all dates of a plot, so that images can be compared.
      const min = Math.min(...own.map((s) => s.stats[k]!.min)), max = Math.max(...own.map((s) => s.stats[k]!.max));
      for (const s of own) {
        const g = s.grid!, label = k === 'custom' ? s.stats.custom!.label : k.toUpperCase();
        let base = `qgis/${safe(p.code)}/${safe(label)}_${safe(p.code)}_${day(s.acquired_at)}`;
        for (let i = 2; seen.has(base); i++) base = base.replace(/(~\d+)?$/, `~${i}`);
        seen.add(base);
        out.push([`${base}.tif`, writeGeoTIFF(g, [{ name: label, values: g[k]! }])], [`${base}.qml`, k === 'custom' ? rasterStyle(s.stats.custom!.min, s.stats.custom!.max, GREENS) : rasterStyle(min, max, rampOf(k))]);
      }
    }
  }
  return out;
};
const formulas = (lang: Lang) => INDEX_KEYS.map((k) => `  ${k.toUpperCase().padEnd(5)} ${INDICES[k].bands.padEnd(44)} ${INDICES[k][lang]}`).join('\n');
const QGIS_GUIDE = {
  fr: `QGIS
Glissez les fichiers .tif et parcelles.geojson dans QGIS. Les couleurs (.qml, même nom) s'appliquent toutes seules.
Images : GeoTIFF 32 bits, UTM WGS 84. Les pixels hors parcelle ou sous les nuages sont vides.
Toutes les dates d'une parcelle ont la même échelle de couleurs.

Formules (réflectances Sentinel-2 L2A de 0 à 1), utilisables dans Raster > Calculatrice raster :
${formulas('fr')}
Depuis janvier 2022, retirez 1000 aux valeurs brutes avant de diviser par 10000.
NDRE et NDMI viennent de bandes à 20 m. Pixels de 10 m : inutilisable sous serre plastique.`,
  en: `QGIS
Drag the .tif files and parcelles.geojson into QGIS. Colours (.qml, same name) are applied automatically.
Images: 32-bit GeoTIFF, UTM WGS 84. Pixels outside the plot or under clouds are empty.
All dates of a plot share the same colour scale.

Formulas (Sentinel-2 L2A reflectance, 0 to 1), for Raster > Raster Calculator:
${formulas('en')}
Since January 2022, subtract 1000 from the raw values before dividing by 10000.
NDRE and NDMI come from 20 m bands. 10 m pixels: not usable under plastic greenhouses.`,
};
export const qgisPack = (d: Dataset, lang: Lang): Files => [...qgisFiles(d), guide(lang, QGIS_GUIDE.fr, QGIS_GUIDE.en)];

// ── KoboToolbox ───────────────────────────────────────────────────────────
const koboFiles = (plots: PlotRow[]): Files => FORMS.map((f) => [`kobo/kobo-${f.type}.xlsx`, xlsForm(f, plots.map((p) => ({ code: p.code, name: `${p.code} - ${p.name}` })))]);
const KOBO_GUIDE = {
  fr: `KoboToolbox
Un formulaire par type de relevé, avec vos parcelles et les mêmes limites que la plateforme.
1. Dans KoboToolbox : Nouveau > Importer un XLSForm, choisissez un fichier, puis Déployer.
2. Sur le téléphone : KoboCollect, hors ligne si besoin.
3. Exportez en XLS avec « Valeurs et en-têtes XML », puis importez dans la page « Import et Kobo ».
Réimporter le même fichier n'ajoute aucun doublon. Après l'ajout d'une parcelle, téléchargez à nouveau les formulaires.

${FORMS.map((f) => `kobo-${f.type}.xlsx : ${f.fr}`).join('\n')}`,
  en: `KoboToolbox
One form per record type, with your plots and the same limits as the platform.
1. In KoboToolbox: New > Upload an XLSForm, choose a file, then Deploy.
2. On the phone: KoboCollect, offline if needed.
3. Export as XLS with "XML values and headers", then import in the "Import and Kobo" page.
Importing the same file again adds no duplicate. After adding a plot, download the forms again.

${FORMS.map((f) => `kobo-${f.type}.xlsx: ${f.en}`).join('\n')}`,
};
export const koboPack = (d: Dataset, lang: Lang): Files => [...koboFiles(d.plots), guide(lang, KOBO_GUIDE.fr, KOBO_GUIDE.en)];

// ── VS Code workspace: everything ─────────────────────────────────────────
const task = (label: string, command: string) => ({ label, type: 'shell', command, problemMatcher: [], presentation: { reveal: 'always', panel: 'dedicated' } });
export function workspacePack(d: Dataset, lang: Lang): Files {
  const t = (fr: string, en: string) => (lang === 'fr' ? fr : en), line = '\n\n' + '-'.repeat(70) + '\n\n';
  const json = (x: unknown) => JSON.stringify(x, null, 2) + '\n';
  return [
    ['.vscode/extensions.json', json({ recommendations: ['ms-python.python', 'ms-toolsai.jupyter', 'REditorSupport.r', 'ms-ossdata.vscode-pgsql', 'mechatroner.rainbow-csv'] })],
    ['.vscode/settings.json', json({ 'files.encoding': 'utf8', 'python.terminal.activateEnvironment': true, 'files.associations': { '*.dax': 'plaintext', '*.qml': 'xml' } })],
    ['.vscode/tasks.json', json({ version: '2.0.0', tasks: [
      task(t('PostgreSQL : créer la base agronomie', 'PostgreSQL: create the agronomie database'), 'createdb -h localhost -U postgres agronomie'),
      task(t('PostgreSQL : charger les données', 'PostgreSQL: load the data'), 'psql -h localhost -U postgres -d agronomie -v ON_ERROR_STOP=1 -f sql/agronomie.sql'),
      task(t('PostGIS : ajouter les géométries', 'PostGIS: add the geometries'), 'psql -h localhost -U postgres -d agronomie -v ON_ERROR_STOP=1 -f sql/postgis.sql'),
      task(t('Python : installer les paquets', 'Python: install the packages'), 'python -m pip install -r requirements.txt'),
      task(t('Python : analyser', 'Python: analyse'), 'python python/analyse.py'),
      task(t('R : analyser', 'R: analyse'), 'Rscript r/analyse.R'),
    ] })],
    ['.gitignore', 'resultats/\n.venv/\n__pycache__/\n.Rproj.user/\n.Rhistory\n*.db\n.env\n'],
    ['agronomie.Rproj', RPROJ], ['r/analyse.R', analyseR], ...pyFiles, ...sqlFiles(d), ...csvs(buildTables(d)), ...qgisFiles(d), ...biFiles(d, lang), ...koboFiles(d.plots),
    guide(lang, `Espace de travail agronomique - Arbre Bio Africa

VS Code : Fichier > Ouvrir le dossier, choisissez ce dossier et acceptez les extensions proposées.
Terminal > Exécuter la tâche : chargement PostgreSQL / PostGIS, analyses Python et R.${line}${SQL_GUIDE.fr}${line}${R_GUIDE.fr}${line}${PY_GUIDE.fr}${line}${BI_GUIDE.fr}${line}${QGIS_GUIDE.fr}${line}${KOBO_GUIDE.fr}`,
    `Agronomy workspace - Arbre Bio Africa

VS Code: File > Open Folder, choose this folder and accept the suggested extensions.
Terminal > Run Task: PostgreSQL / PostGIS loading, Python and R analyses.${line}${SQL_GUIDE.en}${line}${R_GUIDE.en}${line}${PY_GUIDE.en}${line}${BI_GUIDE.en}${line}${QGIS_GUIDE.en}${line}${KOBO_GUIDE.en}`),
  ];
}

// ── Variable-rate prescription ────────────────────────────────────────────
export const ZONE_COLOURS: Record<number, string[]> = { 2: ['#d9f0d3', '#1b7837'], 3: ['#d9f0d3', '#5aae61', '#00441b'], 4: ['#e5f5e0', '#a1d99b', '#41ab5d', '#00441b'], 5: ['#f0f9e8', '#bae4b3', '#74c476', '#31a354', '#00441b'] };
export interface Vra { task: Omit<Task, 'name'>; grid: Grid; zoning: Zoning; rates: number[]; layer: string; date: string }
/** Shapefile, ISOXML, GeoTIFF, GeoJSON and QGIS style of one prescription. */
export function vraPack(v: Vra, lang: Lang): Files {
  const { grid: g, zoning: z, rates } = v, u = RATE_UNITS[v.task.unit], base = `dose_${safe(v.task.plot.code)}_${v.date}`, cell = g.pixel ** 2 / 10_000;
  const name = `${v.task.plot.code} ${v.task.product} ${v.date}`, polys = zonePolygons(g, z.zones);
  const row = (p: { zone: number; cells: number }) => ({ zone: p.zone + 1, rate: rates[p.zone], unit: v.task.unit, product: v.task.product, area_ha: p.cells * cell, quantity: p.cells * cell * rates[p.zone] });
  // The machine map reaches one cell beyond the last pixel, so that the edge of the plot also gets its dose.
  const wide = extendZones(g, z.zones, 1);
  const shapes = polys.map((p): Shape => ({ layer: 'prescription', name: `Zone ${p.zone + 1}`, kind: 'polygon', coords: p.rings[0], holes: p.rings.slice(1), props: row(p) }));
  const total = z.counts.reduce((s, n, i) => s + n * cell * rates[i], 0), num = (x: number, n = 2) => x.toFixed(n).replace('.', lang === 'fr' ? ',' : '.');
  const table = z.counts.map((n, i) => `  Zone ${i + 1} : ${num(n * cell)} ha x ${num(rates[i])} ${v.task.unit} = ${num(n * cell * rates[i])} ${u.total}   (${v.layer} ${num(z.means[i], 3)})`).join('\n');
  return [
    ...writeShapefile(`Rx/${base}`, polys.map((p) => ({ rings: p.rings, row: row(p) }))),
    ...writeISOXML({ ...v.task, name }, g, wide, rates),
    [`qgis/${base}.geojson`, JSON.stringify(toGeoJSON(shapes))],
    [`qgis/${base}.qml`, zoneStyle('zone', rates.map((r, i) => ({ value: i + 1, label: `Zone ${i + 1} : ${num(r, 1)} ${v.task.unit}`, colour: ZONE_COLOURS[rates.length][i] })))],
    [`qgis/${base}.tif`, writeGeoTIFF(g, [{ name: `${v.task.product} ${v.task.unit}`, values: z.zones.map((x) => (x == null ? null : rates[x])) }])],
    guide(lang, `Carte de préconisation : ${name}
Source : ${v.layer}, ${v.date}. Zone 1 = valeurs les plus faibles.
${table}
  Total : ${num(total)} ${u.total}

Fichiers
  Rx/        Shapefile WGS 84 (John Deere, Trimble, Ag Leader...). Colonne de dose : rate, en ${v.task.unit}.
             Copiez le dossier Rx à la racine de la clé USB.
  TASKDATA/  ISOXML version 3.3 pour terminal ISOBUS. Copiez le dossier à la racine de la clé USB.
  qgis/      GeoJSON et GeoTIFF colorés pour contrôle dans QGIS.

Avant d'appliquer : contrôlez la carte sur la console, vérifiez la dose et l'unité affichées,
puis faites un étalonnage de l'appareil. Hors de la carte et en cas de perte du GPS, la dose demandée est 0.`,
    `Prescription map: ${name}
Source: ${v.layer}, ${v.date}. Zone 1 = lowest values.
${table}
  Total: ${num(total)} ${u.total}

Files
  Rx/        WGS 84 Shapefile (John Deere, Trimble, Ag Leader...). Rate column: rate, in ${v.task.unit}.
             Copy the Rx folder to the root of the USB stick.
  TASKDATA/  ISOXML version 3.3 for ISOBUS terminals. Copy the folder to the root of the USB stick.
  qgis/      Coloured GeoJSON and GeoTIFF to check in QGIS.

Before applying: check the map on the terminal, check the displayed rate and unit,
then calibrate the machine. Outside the map and when GPS is lost, the requested rate is 0.`),
  ];
}
