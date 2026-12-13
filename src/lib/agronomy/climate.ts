/**
 * Agro-climate calculations. Pure functions, no I/O.
 * Equation numbers refer to FAO Irrigation and Drainage Paper 56.
 */

/** Saturation vapour pressure, kPa (eq. 11). */
export const satVapourPressure = (tC: number): number => 0.6108 * Math.exp((17.27 * tC) / (tC + 237.3));

/** Air vapour pressure deficit, kPa. */
export const vpd = (tC: number, rhPct: number): number => satVapourPressure(tC) * (1 - rhPct / 100);

/** Leaf-to-air VPD, kPa. Leaf is usually 1 to 3 °C below air in a ventilated greenhouse. */
export const leafVpd = (airC: number, rhPct: number, leafC: number): number =>
  satVapourPressure(leafC) - satVapourPressure(airC) * (rhPct / 100);

/** Dew point, °C (inverse of eq. 11). */
export function dewPoint(tC: number, rhPct: number): number {
  const ln = Math.log((satVapourPressure(tC) * rhPct) / 100 / 0.6108);
  return (237.3 * ln) / (17.27 - ln);
}

/** Humidity deficit, g of water per m³ of air. */
export const humidityDeficit = (tC: number, rhPct: number): number => (2165 * vpd(tC, rhPct)) / (tC + 273.16);

export function dayOfYear(iso: string): number {
  const d = new Date(iso.slice(0, 10) + 'T00:00:00Z');
  return Math.round((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
}

/** Extraterrestrial radiation, MJ/m²/day (eq. 21-25). */
export function extraterrestrialRadiation(latDeg: number, doy: number): number {
  const phi = (latDeg * Math.PI) / 180;
  const dr = 1 + 0.033 * Math.cos((2 * Math.PI * doy) / 365);
  const decl = 0.409 * Math.sin((2 * Math.PI * doy) / 365 - 1.39);
  const ws = Math.acos(Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(decl))));
  return ((24 * 60) / Math.PI) * 0.082 * dr *
    (ws * Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.sin(ws));
}

/** Maximum possible sunshine hours (eq. 34). */
export function daylightHours(latDeg: number, doy: number): number {
  const phi = (latDeg * Math.PI) / 180;
  const decl = 0.409 * Math.sin((2 * Math.PI * doy) / 365 - 1.39);
  return (24 / Math.PI) * Math.acos(Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(decl))));
}

/** Solar radiation from sunshine hours (Ångström, eq. 35, as=0.25 bs=0.50). */
export const radiationFromSunshine = (latDeg: number, doy: number, hours: number): number =>
  (0.25 + (0.5 * hours) / daylightHours(latDeg, doy)) * extraterrestrialRadiation(latDeg, doy);

export interface Et0Input {
  tmax: number; tmin: number;
  /** Either rhMax + rhMin (preferred) or rhMean. */
  rhMax?: number | null; rhMin?: number | null; rhMean?: number | null;
  /** Wind speed at 2 m, m/s. */
  u2: number;
  /** Solar radiation, MJ/m²/day. */
  rs: number;
  latDeg: number; elevation: number; doy: number;
}

/** Reference evapotranspiration, FAO Penman-Monteith, mm/day (eq. 6). */
export function et0PenmanMonteith(i: Et0Input): number {
  const tmean = (i.tmax + i.tmin) / 2;
  const eTmax = satVapourPressure(i.tmax), eTmin = satVapourPressure(i.tmin);
  const es = (eTmax + eTmin) / 2;
  let ea: number;
  if (i.rhMax != null && i.rhMin != null) ea = (eTmin * i.rhMax / 100 + eTmax * i.rhMin / 100) / 2; // eq. 17
  else if (i.rhMean != null) ea = (i.rhMean / 100) * es; // eq. 19
  else ea = eTmin; // eq. 48, dew point ≈ Tmin
  const delta = (4098 * satVapourPressure(tmean)) / (tmean + 237.3) ** 2;
  const pressure = 101.3 * ((293 - 0.0065 * i.elevation) / 293) ** 5.26;
  const gamma = 0.000665 * pressure;
  const ra = extraterrestrialRadiation(i.latDeg, i.doy);
  const rso = (0.75 + 2e-5 * i.elevation) * ra;
  const rns = 0.77 * i.rs;
  const ratio = rso > 0 ? Math.min(1, i.rs / rso) : 1;
  const rnl = 4.903e-9 * (((i.tmax + 273.16) ** 4 + (i.tmin + 273.16) ** 4) / 2) *
    (0.34 - 0.14 * Math.sqrt(Math.max(0, ea))) * (1.35 * ratio - 0.35);
  const rn = rns - rnl;
  const et0 = (0.408 * delta * rn + gamma * (900 / (tmean + 273)) * i.u2 * (es - ea)) /
    (delta + gamma * (1 + 0.34 * i.u2));
  return Math.max(0, et0);
}

/** Fallback when only temperatures are known (eq. 52). */
export function et0Hargreaves(tmax: number, tmin: number, latDeg: number, doy: number): number {
  const ra = extraterrestrialRadiation(latDeg, doy);
  return Math.max(0, 0.0023 * ((tmax + tmin) / 2 + 17.8) * Math.sqrt(Math.max(0, tmax - tmin)) * 0.408 * ra);
}

/** Growing degree days for one day. Temperatures are clipped to [base, cap]. */
export function growingDegreeDays(tmax: number, tmin: number, base: number, cap?: number | null): number {
  const clip = (t: number) => Math.max(base, cap != null ? Math.min(t, cap) : t);
  return (clip(tmax) + clip(tmin)) / 2 - base;
}

/** Daily light integral, mol/m²/day, from average PPFD (µmol/m²/s) over a photoperiod. */
export const dailyLightIntegral = (ppfd: number, hours: number): number => (ppfd * hours * 3600) / 1e6;

/** DLI outdoors from solar radiation (MJ/m²/day): about 2.04 mol PAR photons per MJ. */
export const dliFromRadiation = (rsMJ: number, transmissionPct = 100): number => (rsMJ * 2.04 * transmissionPct) / 100;

export type VpdBand = 'low' | 'ok' | 'high';
/** Broad greenhouse guidance: below 0.4 kPa disease risk, above 1.6 kPa water stress. */
export const vpdBand = (kPa: number): VpdBand => (kPa < 0.4 ? 'low' : kPa > 1.6 ? 'high' : 'ok');
