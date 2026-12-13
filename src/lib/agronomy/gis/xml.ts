/** Small XML reader (KML, GPX, QGIS project, ISOXML). No entity expansion or external access. */
export interface Node { tag: string; attrs: Record<string, string>; children: Node[]; text: string }
const ent = (s: string) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(lt|gt|quot|apos|amp));/gi, (m, d, h, n) => { const c = d ? Number(d) : h ? parseInt(h, 16) : 0; return n ? ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[n.toLowerCase()] : c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; });
export function parseXML(s: string): Node {
  const root: Node = { tag: '', attrs: {}, children: [], text: '' }, stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>|<\/\s*([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of s.matchAll(re)) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { const t = m[2].split(':').pop()!; for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === t) { stack.length = i; break; } }
    else if (m[3]) {
      const n: Node = { tag: m[3].split(':').pop()!, attrs: Object.fromEntries([...m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [a[1], ent(a[2] ?? a[3])])), children: [], text: '' };
      top.children.push(n); if (!m[5]) stack.push(n);
      if (stack.length > 400) throw new Error('XML too deep');
    } else if (m[6]) top.text += ent(m[6]);
  }
  if (stack.length > 1 || !root.children.length) throw new Error('Incomplete XML');
  return root;
}
export const child = (n: Node | undefined, tag: string): Node | undefined => n?.children.find((c) => c.tag === tag);
export const textOf = (n: Node | undefined, tag: string): string => child(n, tag)?.text.trim() ?? '';
export function* findAll(n: Node, ...tags: string[]): Generator<Node> { for (const c of n.children) { if (tags.includes(c.tag)) yield c; yield* findAll(c, ...tags); } }
