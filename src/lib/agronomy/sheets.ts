/**
 * Minimal CSV / XLSX reader and writer (no dependency), plus the KoboToolbox
 * XLSForm generator. Works in the browser and in Node 22+.
 */
import { FORMS, type FormDef } from './forms';

export type Cell = string | number | Date | null | undefined;

// ── CSV ───────────────────────────────────────────────────────────────────
export function parseCSV(text: string): string[][] {
  const t = text.replace(/^﻿/, ''), first = t.slice(0, t.search(/\r?\n|$/));
  const count = (c: string) => first.split(c).length;
  const sep = [';', '\t', ','].reduce((a, b) => (count(b) > count(a) ? b : a));
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) { if (c !== '"') cell += c; else if (t[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** UTF-8 CSV with BOM so Excel shows accents. Text starting with = + - @ is quoted to stop formula injection. */
export function toCSV(rows: Cell[][], sep = ';'): string {
  const f = (v: Cell) => {
    if (v == null) return '';
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    let s = typeof v === 'number' ? (sep === ';' ? String(v).replace('.', ',') : String(v)) : v;
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return s.includes(sep) || /["\r\n\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + rows.map((r) => r.map(f).join(sep)).join('\r\n') + '\r\n';
}

// ── XLSX write (stored zip) ───────────────────────────────────────────────
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function zip(files: [string, string | Uint8Array][]): Uint8Array {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], dir: Uint8Array[] = [];
  let offset = 0;
  const rec = (n: number, set: (d: DataView) => void, ...rest: Uint8Array[]) => { const h = new Uint8Array(n); set(new DataView(h.buffer)); return [h, ...rest]; };
  for (const [name, text] of files) {
    const nm = enc.encode(name), data = typeof text === 'string' ? enc.encode(text) : text, crc = crc32(data);
    const common = (d: DataView, o: number) => { d.setUint16(o, 20, true); d.setUint16(o + 2, 0x0800, true); d.setUint16(o + 8, 0x21, true); d.setUint32(o + 10, crc, true); d.setUint32(o + 14, data.length, true); d.setUint32(o + 18, data.length, true); d.setUint16(o + 22, nm.length, true); };
    const local = rec(30, (d) => { d.setUint32(0, 0x04034b50, true); common(d, 4); }, nm, data);
    const at = offset;
    dir.push(...rec(46, (d) => { d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); common(d, 6); d.setUint32(42, at, true); }, nm));
    parts.push(...local); offset += 30 + nm.length + data.length;
  }
  const size = dir.reduce((s, x) => s + x.length, 0);
  const end = rec(22, (d) => { d.setUint32(0, 0x06054b50, true); d.setUint16(8, files.length, true); d.setUint16(10, files.length, true); d.setUint32(12, size, true); d.setUint32(16, offset, true); });
  const all = [...parts, ...dir, ...end], out = new Uint8Array(offset + size + 22);
  let p = 0;
  for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}

const esc = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const col = (i: number): string => (i >= 26 ? col(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

export function writeXLSX(sheets: { name: string; rows: Cell[][] }[]): Uint8Array {
  const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006';
  return zip([
    ['[Content_Types].xml', `${H}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${H}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${H}<workbook xmlns="${M}" xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${H}<Relationships xmlns="${P}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    // Style 1 = date, style 2 = date and time, in the reader's own format.
    ['xl/styles.xml', `${H}<styleSheet xmlns="${M}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="22" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, `${H}<worksheet xmlns="${M}"><sheetData>${s.rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => (v == null || v === '' ? '' : typeof v === 'number' ? `<c r="${col(x)}${y + 1}"><v>${v}</v></c>` : v instanceof Date ? `<c r="${col(x)}${y + 1}" s="${v.getTime() % 86_400_000 ? 2 : 1}"><v>${v.getTime() / 86_400_000 + 25_569}</v></c>` : `<c r="${col(x)}${y + 1}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`]),
  ]);
}

// ── XLSX read (first sheet) ───────────────────────────────────────────────
const MAX_UNZIPPED = 60 * 1024 * 1024;
export async function unzipBytes(buf: Uint8Array, want: (name: string) => boolean, max = MAX_UNZIPPED): Promise<Map<string, Uint8Array>> {
  const d = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), out = new Map<string, Uint8Array>(), dec = new TextDecoder();
  let e = buf.length - 22;
  while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  let p = d.getUint32(e + 16, true), total = 0;
  for (let i = d.getUint16(e + 10, true); i > 0; i--) {
    if (d.getUint32(p, true) !== 0x02014b50) throw new Error('damaged zip file');
    const method = d.getUint16(p + 10, true), size = d.getUint32(p + 20, true), nl = d.getUint16(p + 28, true), at = d.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
    if (!want(name)) continue;
    const start = at + 30 + d.getUint16(at + 26, true) + d.getUint16(at + 28, true), raw = buf.slice(start, start + size);
    let data = raw;
    if (method === 8) {
      const rd = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), chunks: Uint8Array[] = [];
      for (;;) { const { done, value } = await rd.read(); if (done) break; total += value.length; if (total > max) { await rd.cancel(); throw new Error('file too large'); } chunks.push(value); }
      data = new Uint8Array(chunks.reduce((s, x) => s + x.length, 0));
      let o = 0; for (const x of chunks) { data.set(x, o); o += x.length; }
    }
    else if (method !== 0) throw new Error('unsupported zip compression');
    out.set(name, data);
  }
  return out;
}
const unzip = async (buf: Uint8Array, want: (name: string) => boolean): Promise<Map<string, string>> => new Map([...(await unzipBytes(buf, want))].map(([k, v]) => [k, new TextDecoder().decode(v)]));

const unesc = (s: string) => s.replace(/&(#x?[0-9a-f]+|lt|gt|quot|apos|amp);/gi, (_, e: string) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[e.toLowerCase()]);
const texts = (x: string) => unesc([...x.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));

export async function readXLSX(buf: Uint8Array): Promise<string[][]> {
  const sheets = await readXLSXSheets(buf);
  if (!sheets.length) throw new Error('no worksheet found');
  return sheets[0].rows;
}

/** Every sheet, in workbook order, with its name. */
export async function readXLSXSheets(buf: Uint8Array): Promise<{ name: string; rows: string[][] }[]> {
  const z = await unzip(buf, (n) => n === 'xl/sharedStrings.xml' || n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || /^xl\/worksheets\/[^/]+\.xml$/.test(n));
  const rels = [...(z.get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]);
  const shared = [...(z.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const list = [...(z.get('xl/workbook.xml') ?? '').matchAll(/<sheet\s[^>]*>/g)].map((m) => ({ name: unesc(m[0].match(/\bname="([^"]*)"/)?.[1] ?? ''), rid: m[0].match(/r:id="([^"]+)"/)?.[1] }));
  const out: { name: string; rows: string[][] }[] = [];
  for (const [i, sh] of (list.length ? list : [{ name: 'Sheet1', rid: undefined }]).entries()) {
    const rel = rels.find((r) => sh.rid && r.includes(`Id="${sh.rid}"`))?.match(/Target="([^"]+)"/)?.[1];
    const xml = z.get(rel ? (rel.startsWith('/') ? rel.slice(1) : 'xl/' + rel) : `xl/worksheets/sheet${i + 1}.xml`);
    if (xml) out.push({ name: sh.name, rows: sheetRows(xml, shared) });
  }
  return out;
}

function sheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    let next = 0;
    for (const c of (r[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = c[1].match(/\br="([A-Z]+)\d+"/)?.[1], type = c[1].match(/\bt="(\w+)"/)?.[1];
      const i = ref ? [...ref].reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0) - 1 : next;
      const v = c[2]?.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '';
      if (i > 500) continue;
      while (row.length < i) row.push('');
      row[i] = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? texts(c[2] ?? '') : unesc(v);
      next = i + 1;
    }
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x?.trim()));
}

/** ISO date-time from "2026-12-13", "13/12/2026 08:30" (day first) or an Excel serial number. Null when invalid. */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  const build = (y: number, m: number, d: number, h = 0, mi = 0): string | null => {
    const t = new Date(Date.UTC(y, m - 1, d, h, mi));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d && h < 24 && mi < 60 ? t.toISOString() : null;
  };
  if (/^\d{4,6}([.,]\d+)?$/.test(s)) { const n = Number(s.replace(',', '.')); return n > 20_000 && n < 80_000 ? new Date(Math.round((n - 25_569) * 86_400) * 1000).toISOString() : null; }
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/);
  if (m) {
    const iso = build(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
    if (!iso || !m[6] || m[6] === 'Z') return iso;
    const z = m[6].replace(':', ''), off = (+z.slice(1, 3) * 60 + +z.slice(3)) * (z[0] === '-' ? -1 : 1);
    return new Date(Date.parse(iso) - off * 60_000).toISOString();
  }
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?)?$/);
  return m ? build(+m[3], +m[2], +m[1], +(m[4] ?? 0), +(m[5] ?? 0)) : null;
}

/** Comparable form of a column title: "Hauteur moyenne (cm)" → "hauteurmoyenne". Kobo "group/field" keeps the last part. */
export const normalizeHeader = (h: string): string =>
  h.replace(/\([^)]*\)|\[[^\]]*\]/g, '').split(/(?<=\S)\/(?=\S)/).pop()!.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/₂/g, '2').replace(/₃/g, '3').replace(/₅/g, '5').toLowerCase().replace(/[^a-z0-9]/g, '');

const DATE_HEADS = ['date', 'recordedat', 'dateheure', 'datetime', 'timestamp', 'dateobservation', 'start'];
const PLOT_HEADS = ['plot', 'parcelle', 'plotcode', 'codeparcelle', 'plotname'];
const ID_HEADS = ['uuid', 'externalid', 'id'];
/** Matches file columns to a protocol. Values are column indexes. */
export function mapColumns(header: string[], def: FormDef): { date: number; plot: number; id: number; notes: number; fields: Record<string, number> } {
  const h = header.map((x) => normalizeHeader(x ?? ''));
  const find = (names: string[]) => { for (const n of names) { const i = h.indexOf(n); if (i >= 0) return i; } return -1; };
  const fields: Record<string, number> = {};
  for (const f of def.fields) { const i = find([f.key, f.fr, f.en].map(normalizeHeader)); if (i >= 0) fields[f.key] = i; }
  return { date: find(DATE_HEADS), plot: find(PLOT_HEADS), id: find(ID_HEADS), notes: find(['notes', 'note', 'remarques', 'commentaire']), fields };
}

/** XLSForm workbook for KoboToolbox / ODK, with the same limits as the platform. */
export function xlsForm(def: FormDef, plots: { code: string; name: string }[]): Uint8Array {
  const label = ['label::Français (fr)', 'label::English (en)'];
  const msg = (f: { min?: number; max?: number }) => [`Entre ${f.min} et ${f.max}`, `Between ${f.min} and ${f.max}`];
  const survey: Cell[][] = [['type', 'name', ...label, 'required', 'constraint', 'constraint_message::Français (fr)', 'constraint_message::English (en)', 'appearance'],
    ['start', 'start', '', ''], ['datetime', 'recorded_at', 'Date et heure', 'Date and time', 'yes', '. <= now()', 'Date dans le futur', 'Date is in the future'],
    [plots.length ? 'select_one plots' : 'text', 'plot', 'Parcelle', 'Plot', 'yes']];
  const choices: Cell[][] = [['list_name', 'name', ...label], ...plots.map((p): Cell[] => ['plots', p.code, p.name, p.name])];
  for (const f of def.fields) {
    const l = (x: string) => (f.unit ? `${x} (${f.unit})` : x), bounded = f.type === 'number' || f.type === 'int';
    survey.push([f.type === 'number' ? 'decimal' : f.type === 'int' ? 'integer' : f.type === 'select' ? `select_one ${f.key}` : 'text', f.key, l(f.fr), l(f.en), f.required ? 'yes' : '',
      bounded ? `. >= ${f.min} and . <= ${f.max}` : '', ...(bounded ? msg(f) : ['', '']), f.long ? 'multiline' : '']);
    for (const o of f.options ?? []) choices.push([f.key, o[0], o[1], o[2]]);
  }
  survey.push(['geopoint', 'gps', 'Position GPS', 'GPS position'], ['image', 'photo', 'Photo', 'Photo'], ['text', 'notes', 'Remarques', 'Notes', '', '', '', '', 'multiline']);
  return writeXLSX([{ name: 'survey', rows: survey }, { name: 'choices', rows: choices }, { name: 'settings', rows: [['form_title', 'form_id', 'default_language'], [`Arbre Bio - ${def.fr}`, `aba_${def.type}`, 'Français (fr)']] }]);
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export { FORMS };
