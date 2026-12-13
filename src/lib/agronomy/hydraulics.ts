/** Pipe and lateral hydraulics. Flows in m³/h or L/h, diameters in mm, heads in m. */

const G = 9.80665;
/** Kinematic viscosity of water, m²/s (Vogel-type fit; 1.004e-6 at 20 °C). */
export const viscosity = (tC = 25): number => (2.414e-5 * 10 ** (247.8 / (tC + 133.15))) / 998.2;

/** Friction loss, m (Hazen-Williams, SI). */
export function hazenWilliams(qM3h: number, dMm: number, lengthM: number, c = 150): number {
  const q = qM3h / 3600;
  return (10.67 * lengthM * q ** 1.852) / (c ** 1.852 * (dMm / 1000) ** 4.8704);
}

/** Water velocity, m/s. */
export const velocity = (qM3h: number, dMm: number): number => qM3h / 3600 / ((Math.PI * (dMm / 1000) ** 2) / 4);

/** Friction loss, m (Darcy-Weisbach; laminar, Blasius or Swamee-Jain by regime). */
export function darcyWeisbach(qM3h: number, dMm: number, lengthM: number, roughnessMm = 0.0015, tC = 25): number {
  if (qM3h <= 0) return 0;
  const v = velocity(qM3h, dMm), d = dMm / 1000;
  const re = (v * d) / viscosity(tC);
  const f = re < 2000 ? 64 / re
    : re < 1e5 ? 0.316 * re ** -0.25
    : 0.25 / Math.log10(roughnessMm / 1000 / (3.7 * d) + 5.74 / re ** 0.9) ** 2;
  return (f * lengthM * v * v) / (d * 2 * G);
}

/** Christiansen reduction factor for a pipe with n equally spaced outlets. */
export const christiansenF = (n: number, m = 1.852): number => 1 / (m + 1) + 1 / (2 * n) + Math.sqrt(m - 1) / (6 * n * n);

/** Shaft power, kW. */
export const pumpPower = (qM3h: number, headM: number, efficiencyPct: number): number =>
  (qM3h * headM * G) / 3600 / (efficiencyPct / 100);

/** Common PE100 PN10 (SDR17) pipes: outside diameter and inside diameter in mm. */
export const PIPES = [
  [32, 28.0], [40, 35.2], [50, 44.0], [63, 55.4], [75, 66.0], [90, 79.2], [110, 96.8],
  [125, 110.2], [140, 123.4], [160, 141.0], [200, 176.2], [250, 220.4], [315, 277.6],
].map(([od, id]) => ({ od, id, label: `PE100 PN10 DN${od}` }));

/** Smallest standard pipe that keeps velocity under the limit. Null above the largest size. */
export const pickPipe = (qM3h: number, maxVelocity = 1.5) => PIPES.find((p) => velocity(qM3h, p.id) <= maxVelocity) ?? null;

export interface LateralInput {
  length: number; emitterSpacing: number;
  /** Nominal flow (L/h) at `nominalHead` (m); q = k·hˣ. x≈0 pressure-compensating, 0.5 turbulent. */
  emitterFlow: number; nominalHead: number; exponent: number;
  insideMm: number; inletHead: number;
  /** % slope, positive when the lateral runs uphill from the inlet. */ slopePct: number;
  /** Extra equivalent length per emitter barb, m. */ barb?: number;
  /** Manufacturing coefficient of variation of the emitter. */ cvm?: number;
}
export interface LateralResult {
  emitters: number; inletFlow: number; qMin: number; qMax: number; qMean: number; hMin: number; hMax: number; hEnd: number;
  /** (qmax − qmin) / qmax, % */ variation: number;
  /** Keller-Karmeli emission uniformity, % */ eu: number;
  velocity: number; profile: { x: number; h: number; q: number }[];
}

/** Emitter-by-emitter lateral simulation; the inlet head is matched by bisection on the end head. */
export function simulateLateral(i: LateralInput): LateralResult | null {
  const n = Math.floor(i.length / i.emitterSpacing + 1e-9);
  if (n < 1 || n > 20_000) return null;
  const k = i.emitterFlow / i.nominalHead ** i.exponent;
  const rise = (i.slopePct / 100) * i.emitterSpacing;
  const run = (hEnd: number, keep: boolean) => {
    let h = hEnd, flow = 0;
    const pts: { x: number; h: number; q: number }[] = [];
    for (let e = n; e >= 1; e--) {
      const q = h > 0 ? k * h ** i.exponent : 0;
      if (keep) pts.push({ x: e * i.emitterSpacing, h, q });
      flow += q;
      h += darcyWeisbach(flow / 1000, i.insideMm, i.emitterSpacing + (i.barb ?? 0)) + rise;
      if (h > 1e4) break;
    }
    return { inlet: h, flow, pts };
  };
  let lo = 0, hi = i.inletHead + Math.max(0, -i.slopePct / 100) * i.length + 1;
  if (run(0.01, false).inlet > i.inletHead) return null; // not enough pressure to reach the end
  for (let it = 0; it < 60; it++) {
    const mid = (lo + hi) / 2;
    if (run(mid, false).inlet > i.inletHead) hi = mid; else lo = mid;
  }
  const r = run((lo + hi) / 2, true);
  const pts = r.pts.reverse();
  if (pts.some((p) => p.h <= 0)) return null;
  const qs = pts.map((p) => p.q), hs = pts.map((p) => p.h);
  const qMin = Math.min(...qs), qMax = Math.max(...qs), qMean = qs.reduce((a, b) => a + b, 0) / n;
  return {
    emitters: n, inletFlow: r.flow, qMin, qMax, qMean, hMin: Math.min(...hs), hMax: Math.max(...hs), hEnd: pts[n - 1].h,
    variation: (100 * (qMax - qMin)) / qMax, eu: (100 * (1 - 1.27 * (i.cvm ?? 0.03)) * qMin) / qMean,
    velocity: velocity(r.flow / 1000, i.insideMm), profile: pts,
  };
}

/** Longest lateral (m) whose flow variation stays within the limit. */
export function maxLateralLength(i: Omit<LateralInput, 'length'>, maxVariation = 10, cap = 600): number {
  const ok = (n: number) => {
    const r = simulateLateral({ ...i, length: n * i.emitterSpacing });
    return !!r && r.variation <= maxVariation;
  };
  let lo = 0, hi = Math.floor(cap / i.emitterSpacing);
  if (ok(hi)) return hi * i.emitterSpacing;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ok(m)) lo = m; else hi = m; }
  return lo * i.emitterSpacing;
}
