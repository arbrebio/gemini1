/** Statistics used by the analysis page. Pure functions, unit-tested against published values. */

export interface Summary { n: number; mean: number; sd: number; se: number; cv: number | null; min: number; q1: number; median: number; q3: number; max: number; ci95: [number, number] | null }

/** Quantile with linear interpolation (R type 7, same as Excel QUARTILE.INC). */
export function quantile(sorted: number[], p: number): number {
  const h = (sorted.length - 1) * p, lo = Math.floor(h), hi = Math.ceil(h);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (h - lo);
}

export const mean = (v: number[]): number => v.reduce((s, x) => s + x, 0) / v.length;

export function variance(v: number[]): number {
  const m = mean(v);
  return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1);
}

export function summarize(values: number[]): Summary | null {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = mean(v), sd = v.length > 1 ? Math.sqrt(variance(v)) : 0, se = sd / Math.sqrt(v.length);
  const t = v.length > 1 ? tQuantile(0.975, v.length - 1) : 0;
  return {
    n: v.length, mean: m, sd, se, cv: m !== 0 && v.length > 1 ? (100 * sd) / Math.abs(m) : null, min: v[0], q1: quantile(v, 0.25),
    median: quantile(v, 0.5), q3: quantile(v, 0.75), max: v[v.length - 1], ci95: v.length > 1 ? [m - t * se, m + t * se] : null,
  };
}

/** Index of values outside Tukey's fences (1.5 × IQR). Needs at least 5 values. */
export function outliers(values: number[], k = 1.5): number[] {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (s.length < 5) return [];
  const q1 = quantile(s, 0.25), q3 = quantile(s, 0.75), iqr = q3 - q1;
  return values.flatMap((v, i) => (v < q1 - k * iqr || v > q3 + k * iqr ? [i] : []));
}

// ── Distributions ─────────────────────────────────────────────────────────
function logGamma(x: number): number {
  const g = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = 0.99999999999980993;
  g.forEach((c, i) => { a += c / (x + i + 1); });
  const t = x + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularised incomplete beta function (continued fraction, Lentz). */
export function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(1 - x, b, a);
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)) / a;
  let f = 1, c = 1, d = 0;
  for (let i = 0; i <= 500; i++) {
    const m = i >> 1;
    const num = i === 0 ? 1 : i % 2 === 0 ? (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)) : -((a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 + num * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d);
    c = 1 + num / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    f *= c * d;
    if (Math.abs(1 - c * d) < 1e-12) break;
  }
  return front * (f - 1);
}

/** P(F > f). */
export const fTail = (f: number, d1: number, d2: number): number => (f <= 0 ? 1 : incompleteBeta(d2 / (d2 + d1 * f), d2 / 2, d1 / 2));
/** Two-sided p-value of Student's t. */
export const tTwoSided = (t: number, df: number): number => incompleteBeta(df / (df + t * t), df / 2, 0.5);
/** Student t quantile for p > 0.5, by bisection. */
export function tQuantile(p: number, df: number): number {
  let lo = 0, hi = 1000;
  const alpha = 2 * (1 - p);
  for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (tTwoSided(m, df) > alpha) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// ── Tests ─────────────────────────────────────────────────────────────────
export interface Regression { n: number; slope: number; intercept: number; r: number; r2: number; p: number | null }
export function linearRegression(x: number[], y: number[]): Regression | null {
  const n = x.length;
  if (n < 3 || n !== y.length) return null;
  const mx = mean(x), my = mean(y);
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; sxy += (x[i] - mx) * (y[i] - my); }
  if (sxx === 0 || syy === 0) return null;
  const slope = sxy / sxx, r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  const p = Math.abs(r) === 1 ? 0 : tTwoSided(r * Math.sqrt((n - 2) / (1 - r * r)), n - 2);
  return { n, slope, intercept: my - slope * mx, r, r2: r * r, p };
}

export interface Anova { f: number; p: number; dfBetween: number; dfWithin: number; msWithin: number; lsd: (a: number, b: number) => number }
/** One-way ANOVA with Fisher's least significant difference (5 %). Groups need 2+ values. */
export function oneWayAnova(groups: number[][]): Anova | null {
  const g = groups.filter((x) => x.length >= 2);
  if (g.length < 2) return null;
  const all = g.flat(), grand = mean(all), n = all.length, k = g.length;
  const ssb = g.reduce((s, x) => s + x.length * (mean(x) - grand) ** 2, 0);
  const ssw = g.reduce((s, x) => { const m = mean(x); return s + x.reduce((t, v) => t + (v - m) ** 2, 0); }, 0);
  const dfW = n - k;
  if (dfW < 1 || ssw === 0) return null;
  const msw = ssw / dfW, f = ssb / (k - 1) / msw, t = tQuantile(0.975, dfW);
  return { f, p: fTail(f, k - 1, dfW), dfBetween: k - 1, dfWithin: dfW, msWithin: msw, lsd: (a, b) => t * Math.sqrt(msw * (1 / a + 1 / b)) };
}
