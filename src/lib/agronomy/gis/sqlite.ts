/**
 * Read-only SQLite reader, enough for GeoPackage files: ordinary tables,
 * overflow pages, all column types. https://www.sqlite.org/fileformat2.html
 */
export type SqlValue = number | string | Uint8Array | null;
export class Sqlite {
  private d: DataView; private page: number; private usable: number; private dec: TextDecoder;
  private schema: { name: string; root: number; sql: string }[] = [];
  constructor(private b: Uint8Array) {
    if (b.length < 100 || String.fromCharCode(...b.subarray(0, 15)) !== 'SQLite format 3') throw new Error('not a SQLite file');
    this.d = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const p = this.d.getUint16(16); this.page = p === 1 ? 65536 : p; this.usable = this.page - b[20];
    this.dec = new TextDecoder(['utf-8', 'utf-8', 'utf-16le', 'utf-16be'][this.d.getUint32(56)] ?? 'utf-8');
    for (const { row } of this.walk(1)) if (row[0] === 'table') this.schema.push({ name: String(row[1]), root: Number(row[3]), sql: String(row[4] ?? '') });
  }
  get tables(): string[] { return this.schema.map((t) => t.name); }
  private varint(o: number): [number, number] {
    let v = 0;
    for (let i = 0; i < 8; i++) { const x = this.b[o + i]; v = v * 128 + (x & 127); if (x < 128) return [v, o + i + 1]; }
    return [v * 256 + this.b[o + 8], o + 9];
  }
  private *walk(root: number, depth = 0): Generator<{ id: number; row: SqlValue[] }> {
    const at = (root - 1) * this.page;
    if (root < 1 || at + this.page > this.b.length || depth > 40) throw new Error('damaged GeoPackage');
    const h = at + (root === 1 ? 100 : 0), type = this.b[h], n = this.d.getUint16(h + 3);
    if (type === 5) {
      for (let i = 0; i < n; i++) yield* this.walk(this.d.getUint32(at + this.d.getUint16(h + 12 + i * 2)), depth + 1);
      yield* this.walk(this.d.getUint32(h + 8), depth + 1);
    } else if (type === 13) {
      for (let i = 0; i < n; i++) {
        let o = at + this.d.getUint16(h + 8 + i * 2), size: number, id: number;
        [size, o] = this.varint(o); [id, o] = this.varint(o);
        yield { id, row: this.record(this.payload(o, size)) };
      }
    } else throw new Error('damaged GeoPackage');
  }
  private payload(o: number, size: number): Uint8Array {
    const u = this.usable, max = u - 35;
    if (size <= max) return this.b.subarray(o, o + size);
    const min = Math.floor(((u - 12) * 32) / 255) - 23, k = min + ((size - min) % (u - 4)), local = k <= max ? k : min;
    if (size > this.b.length) throw new Error('damaged GeoPackage');
    const out = new Uint8Array(size); out.set(this.b.subarray(o, o + local));
    let done = local, next = this.d.getUint32(o + local);
    while (next && done < size) { const p = (next - 1) * this.page, len = Math.min(u - 4, size - done); out.set(this.b.subarray(p + 4, p + 4 + len), done); done += len; next = this.d.getUint32(p); }
    if (done < size) throw new Error('damaged GeoPackage');
    return out;
  }
  private record(b: Uint8Array): SqlValue[] {
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength), vi = (o: number): [number, number] => { let v = 0; for (let i = 0; i < 8; i++) { const x = b[o + i]; v = v * 128 + (x & 127); if (x < 128) return [v, o + i + 1]; } return [v * 256 + b[o + 8], o + 9]; };
    let [end, o] = vi(0), p = end; const out: SqlValue[] = [];
    while (o < end) {
      let t: number; [t, o] = vi(o);
      if (t === 0) out.push(null); else if (t === 8) out.push(0); else if (t === 9) out.push(1);
      else if (t === 1) { out.push(d.getInt8(p)); p += 1; } else if (t === 2) { out.push(d.getInt16(p)); p += 2; } else if (t === 3) { out.push(d.getInt8(p) * 65536 + d.getUint16(p + 1)); p += 3; }
      else if (t === 4) { out.push(d.getInt32(p)); p += 4; } else if (t === 5) { out.push(d.getInt16(p) * 2 ** 32 + d.getUint32(p + 2)); p += 6; } else if (t === 6) { out.push(Number(d.getBigInt64(p))); p += 8; }
      else if (t === 7) { out.push(d.getFloat64(p)); p += 8; }
      else { const len = Math.floor((t - 12) / 2), v = b.subarray(p, p + len); p += len; out.push(t % 2 ? this.dec.decode(v) : v); }
    }
    return out;
  }
  /** Column names in storage order, from the CREATE TABLE text. */
  columns(table: string): { name: string; rowid: boolean }[] {
    const sql = this.schema.find((t) => t.name === table)?.sql ?? '', body = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')')), parts: string[] = [];
    let depth = 0, q = '', cur = '';
    for (const c of body) {
      if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'" || c === '`') q = c; else if (c === '[') q = ']'; else if (c === '(') depth++; else if (c === ')') depth--;
      if (c === ',' && !depth && !q) { parts.push(cur); cur = ''; } else cur += c;
    }
    parts.push(cur);
    return parts.map((x) => x.trim()).filter((x) => x && !/^(CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN)\b/i.test(x)).map((x) => {
      const m = x.match(/^(?:"((?:[^"]|"")*)"|`([^`]*)`|\[([^\]]*)\]|'([^']*)'|(\S+))([\s\S]*)$/)!;
      return { name: (m[1]?.replace(/""/g, '"') ?? m[2] ?? m[3] ?? m[4] ?? m[5]), rowid: /^\s*INTEGER\b[\s\S]*PRIMARY\s+KEY/i.test(m[6]) };
    });
  }
  *rows(table: string): Generator<Record<string, SqlValue>> {
    const t = this.schema.find((x) => x.name === table);
    if (!t) return;
    const cols = this.columns(table);
    for (const { id, row } of this.walk(t.root)) yield Object.fromEntries(cols.map((c, i) => [c.name, c.rowid && row[i] == null ? id : row[i] ?? null]));
  }
}
