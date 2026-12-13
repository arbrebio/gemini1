/** Small SVG charts with hover: one axis, fixed series colours, text in ink colours. */
import { esc, fmt, fmtDate, L } from './core';

/** Colour-blind-safe order (validated as a set). A 9th series is never drawn. */
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const INK = '#4b5563', GRID = '#e5e7eb', M = { l: 52, r: 16, t: 14, b: 30 };

/** Drawn at the real width, so text keeps its size on phones and wide screens. */
const width = (el: HTMLElement) => Math.max(300, Math.round(el.clientWidth || 720));

export function ticks(min: number, max: number, n = 5, whole = false): number[] {
  if (min === max) { min -= Math.abs(min) * 0.1 || 1; max += Math.abs(max) * 0.1 || 1; }
  const raw = Math.max((max - min) / n, whole ? 1 : 0), p = 10 ** Math.floor(Math.log10(raw)), step = (whole ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]).map((x) => x * p).find((x) => x >= raw - 1e-12)!;
  const out: number[] = [];
  for (let v = Math.floor(min / step + 1e-9) * step; v <= max + step * 0.999; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : Number(v.toPrecision(12)));
  return out;
}
const legend = (s: { name: string; color: string }[], total = s.length) => (total < 2 ? '' : `<div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-700 mb-2">${s.map((x) => `<span class="inline-flex items-center gap-1.5"><i class="inline-block w-3 h-0.5 rounded" style="background:${x.color}"></i>${esc(x.name)}</span>`).join('')}</div>`);
const empty = (el: HTMLElement, text?: string) => { el.innerHTML = `<p class="text-sm text-gray-500 py-10 text-center">${esc(text ?? L('Pas encore de données', 'No data yet'))}</p>`; };
const frame = (el: HTMLElement, label: string, head: string, W: number, H: number, body: string) => {
  el.innerHTML = `${head}<div class="relative"><svg viewBox="0 0 ${W} ${H}" class="w-full h-auto" role="img" aria-label="${esc(label)}">${body}</svg><div class="tip hidden absolute z-10 pointer-events-none bg-white border border-gray-200 shadow-md rounded-md px-2.5 py-1.5 text-xs text-gray-800 whitespace-nowrap"></div></div>`;
  return { svg: el.querySelector('svg')!, tip: el.querySelector<HTMLElement>('.tip')! };
};
const place = (tip: HTMLElement, svg: SVGSVGElement, x: number, y: number) => {
  const W = svg.viewBox.baseVal.width;
  tip.classList.remove('hidden');
  const b = svg.getBoundingClientRect(), k = b.width / W, left = x * k;
  tip.style.left = `${left > b.width / 2 ? left - tip.offsetWidth - 10 : left + 10}px`; tip.style.top = `${Math.max(0, y * k - 10)}px`;
};
const yAxis = (W: number, t: number[], y: (v: number) => number, unit: string) => t.map((v) => `<line x1="${M.l}" x2="${W - M.r}" y1="${y(v)}" y2="${y(v)}" stroke="${GRID}"/><text x="${M.l - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="${INK}">${fmt(v, 3)}</text>`).join('') + (unit ? `<text x="${M.l}" y="9" font-size="11" fill="${INK}">${esc(unit)}</text>` : '');

export interface Line { name: string; points: [x: number, y: number][]; dashed?: boolean; color?: string }
export interface LineOptions { label: string; unit?: string; height?: number; xFormat?: (x: number) => string; xUnit?: string; zero?: boolean; guide?: { value: number; label: string }; dots?: boolean }
export function lineChart(el: HTMLElement, series: Line[], o: LineOptions): void {
  const s = series.slice(0, 8).map((x, i) => ({ ...x, color: x.color ?? SERIES[i], points: [...x.points].sort((a, b) => a[0] - b[0]) })).filter((x) => x.points.length);
  if (!s.length) return empty(el);
  const W = width(el), H = o.height ?? 260, xs = s.flatMap((x) => x.points.map((p) => p[0])), ys = s.flatMap((x) => x.points.map((p) => p[1])).concat(o.guide ? [o.guide.value] : [], o.zero ? [0] : []);
  const t = ticks(Math.min(...ys), Math.max(...ys)), y0 = t[0], y1 = t[t.length - 1], fx = o.xFormat ?? ((v: number) => fmtDate(new Date(v).toISOString()));
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { const pad = o.xFormat ? 1 : 86_400_000; x0 -= pad; x1 += pad; }
  const x = (v: number) => M.l + ((v - x0) / (x1 - x0)) * (W - M.l - M.r), y = (v: number) => H - M.b - ((v - y0) / (y1 - y0)) * (H - M.t - M.b);
  const nx = W < 480 ? 2 : 4, xt = Array.from({ length: nx + 1 }, (_, i) => x0 + ((x1 - x0) * i) / nx);
  const dots = o.dots ?? xs.length <= 80;
  const { svg, tip } = frame(el, o.label, legend(s, series.length), W, H,
    yAxis(W, t, y, o.unit ?? '') + xt.map((v, i) => `<text x="${x(v)}" y="${H - 10}" text-anchor="${i === 0 ? 'start' : i === nx ? 'end' : 'middle'}" font-size="11" fill="${INK}">${esc(fx(v))}</text>`).join('') +
    (o.guide ? `<line x1="${M.l}" x2="${W - M.r}" y1="${y(o.guide.value)}" y2="${y(o.guide.value)}" stroke="${INK}" stroke-dasharray="4 4"/><text x="${W - M.r}" y="${y(o.guide.value) - 5}" text-anchor="end" font-size="11" fill="${INK}">${esc(o.guide.label)}</text>` : '') +
    s.map((x2) => `<polyline fill="none" stroke="${x2.color}" stroke-width="2" stroke-linejoin="round" ${x2.dashed ? 'stroke-dasharray="6 4"' : ''} points="${x2.points.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ')}"/>${dots ? x2.points.map((p) => `<circle cx="${x(p[0]).toFixed(1)}" cy="${y(p[1]).toFixed(1)}" r="4" fill="${x2.color}" stroke="#fff" stroke-width="2"/>`).join('') : ''}`).join('') +
    `<line class="cross" y1="${M.t}" y2="${H - M.b}" stroke="${INK}" stroke-opacity="0"/>`);
  const cross = svg.querySelector('.cross')!, all = [...new Set(xs)].sort((a, b) => a - b);
  svg.addEventListener('pointermove', (e) => {
    const b = svg.getBoundingClientRect(), v = x0 + (((e.clientX - b.left) / b.width) * W - M.l) / (W - M.l - M.r) * (x1 - x0);
    const near = all.reduce((a, c) => (Math.abs(c - v) < Math.abs(a - v) ? c : a));
    cross.setAttribute('x1', String(x(near))); cross.setAttribute('x2', String(x(near))); cross.setAttribute('stroke-opacity', '.35');
    tip.innerHTML = `<b>${esc(fx(near))}${o.xUnit ? ' ' + esc(o.xUnit) : ''}</b>` + s.flatMap((z) => z.points.filter((p) => p[0] === near).map((p) => `<br><i class="inline-block w-2 h-2 rounded-full mr-1.5" style="background:${z.color}"></i>${esc(z.name)} : ${fmt(p[1], 3)} ${esc(o.unit ?? '')}`)).join('');
    place(tip, svg, x(near), M.t);
  });
  svg.addEventListener('pointerleave', () => { tip.classList.add('hidden'); cross.setAttribute('stroke-opacity', '0'); });
}

export interface Bar { label: string; value: number; note?: string }
export function barChart(el: HTMLElement, bars: Bar[], o: { label: string; unit?: string; height?: number; error?: (number | null)[] }): void {
  if (!bars.length || bars.every((b) => b.value === 0)) return empty(el);
  const W = width(el), whole = bars.every((b) => Number.isInteger(b.value)) && !o.error, H = o.height ?? 240, hi = bars.map((b, i) => b.value + (o.error?.[i] ?? 0)), t = ticks(Math.min(0, ...bars.map((b) => b.value)), Math.max(0.000001, ...hi), 5, whole), y0 = t[0], y1 = t[t.length - 1];
  const y = (v: number) => H - M.b - ((v - y0) / (y1 - y0)) * (H - M.t - M.b), step = (W - M.l - M.r) / bars.length, w = Math.min(56, step * 0.7), every = Math.max(1, Math.ceil(60 / step));
  const { svg, tip } = frame(el, o.label, '', W, H, yAxis(W, t, y, o.unit ?? '') + bars.map((b, i) => {
    const cx = M.l + step * (i + 0.5), top = y(Math.max(0, b.value)), h = Math.abs(y(b.value) - y(0)), r = Math.min(4, h, w / 2), e = o.error?.[i];
    return `<path d="M${cx - w / 2},${top + h} v${-(h - r)} q0,${-r} ${r},${-r} h${w - 2 * r} q${r},0 ${r},${r} v${h - r} z" fill="${SERIES[0]}"/>` +
      (e ? `<path d="M${cx},${y(b.value + e)} V${y(b.value - e)} M${cx - 5},${y(b.value + e)} h10 M${cx - 5},${y(b.value - e)} h10" stroke="#191919" fill="none" stroke-width="1.5"/>` : '') +
      (i % every === 0 ? `<text x="${cx}" y="${H - 10}" text-anchor="middle" font-size="11" fill="${INK}">${esc(b.label.length > 14 ? b.label.slice(0, 13) + '…' : b.label)}</text>` : '') +
      `<rect data-i="${i}" x="${cx - step / 2}" y="${M.t}" width="${step}" height="${H - M.t - M.b}" fill="transparent"/>`;
  }).join(''));
  svg.addEventListener('pointermove', (e) => {
    const i = Number((e.target as SVGElement).dataset.i ?? NaN);
    if (Number.isNaN(i)) return tip.classList.add('hidden');
    tip.innerHTML = `<b>${esc(bars[i].label)}</b><br>${fmt(bars[i].value, 3)} ${esc(o.unit ?? '')}${bars[i].note ? `<br>${esc(bars[i].note!)}` : ''}`;
    place(tip, svg, M.l + step * (i + 0.5), y(bars[i].value));
  });
  svg.addEventListener('pointerleave', () => tip.classList.add('hidden'));
}

export function scatterChart(el: HTMLElement, pts: { x: number; y: number; label: string }[], o: { label: string; xLabel: string; yLabel: string; line?: { slope: number; intercept: number } | null }): void {
  if (!pts.length) return empty(el, L('Pas assez de relevés communs (même parcelle, même jour)', 'Not enough matching records (same plot, same day)'));
  const W = width(el), H = 320, xt = ticks(Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x))), yt = ticks(Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y)));
  const a = xt[0], b = xt[xt.length - 1], c = yt[0], d = yt[yt.length - 1], x = (v: number) => M.l + ((v - a) / (b - a)) * (W - M.l - M.r), y = (v: number) => H - 44 - ((v - c) / (d - c)) * (H - M.t - 44);
  const ln = o.line, x1 = Math.min(...pts.map((p) => p.x)), x2 = Math.max(...pts.map((p) => p.x));
  const { svg, tip } = frame(el, o.label, '', W, H, yAxis(W, yt, y, o.yLabel) + xt.map((v) => `<text x="${x(v)}" y="${H - 28}" text-anchor="middle" font-size="11" fill="${INK}">${fmt(v, 3)}</text>`).join('') + `<text x="${W - M.r}" y="${H - 8}" text-anchor="end" font-size="11" fill="${INK}">${esc(o.xLabel)}</text>` +
    (ln ? `<line x1="${x(x1)}" y1="${y(ln.intercept + ln.slope * x1)}" x2="${x(x2)}" y2="${y(ln.intercept + ln.slope * x2)}" stroke="${INK}" stroke-width="2" stroke-dasharray="6 4"/>` : '') +
    pts.map((p, i) => `<circle cx="${x(p.x)}" cy="${y(p.y)}" r="5" fill="${SERIES[0]}" stroke="#fff" stroke-width="2"/><circle data-i="${i}" cx="${x(p.x)}" cy="${y(p.y)}" r="12" fill="transparent"/>`).join(''));
  svg.addEventListener('pointermove', (e) => {
    const i = Number((e.target as SVGElement).dataset.i ?? NaN);
    if (Number.isNaN(i)) return tip.classList.add('hidden');
    tip.innerHTML = `<b>${esc(pts[i].label)}</b><br>${fmt(pts[i].x, 3)} ; ${fmt(pts[i].y, 3)}`; place(tip, svg, x(pts[i].x), y(pts[i].y));
  });
  svg.addEventListener('pointerleave', () => tip.classList.add('hidden'));
}

export const tile = (label: string, value: string, note = '', tone = ''): string =>
  `<div class="card p-4"><p class="text-xs text-gray-600">${esc(label)}</p><p class="text-2xl font-bold mt-1 ${tone || 'text-gray-900'}">${value}</p>${note ? `<p class="text-xs text-gray-500 mt-1">${esc(note)}</p>` : ''}</div>`;
