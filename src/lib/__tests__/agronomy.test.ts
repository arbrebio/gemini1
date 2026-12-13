import { describe, expect, it } from 'vitest';
import * as C from '../agronomy/climate';
import * as I from '../agronomy/irrigation';
import * as H from '../agronomy/hydraulics';
import * as F from '../agronomy/fertigation';
import * as S from '../agronomy/stats';
import * as G from '../agronomy/geo';
import * as X from '../agronomy/indices';
import * as P from '../agronomy/production';
import { CROPS, cropById, kcOnDay, salinityYield } from '../agronomy/crops';
import { FORMS, DERIVED, parseNumber, validateRecord } from '../agronomy/forms';
import * as T from '../agronomy/sheets';

describe('climate (FAO-56 worked examples)', () => {
  it('saturation vapour pressure, example 3', () => {
    expect(C.satVapourPressure(24.5)).toBeCloseTo(3.075, 2);
    expect(C.satVapourPressure(15)).toBeCloseTo(1.705, 3);
  });
  it('extraterrestrial radiation, example 8 (3 Sept, 20°S = 32.2)', () => {
    expect(C.dayOfYear('2025-09-03')).toBe(246);
    expect(C.extraterrestrialRadiation(-20, 246)).toBeCloseTo(32.2, 1);
    expect(C.daylightHours(-20, 246)).toBeCloseTo(11.7, 1);
  });
  it('Penman-Monteith ET0, example 18 (Brussels, 6 July = 3.9 mm/day)', () => {
    const et0 = C.et0PenmanMonteith({ tmax: 21.5, tmin: 12.3, rhMax: 84, rhMin: 63, u2: 2.078, rs: 22.07, latDeg: 50.8, elevation: 100, doy: 187 });
    expect(et0).toBeCloseTo(3.88, 1);
  });
  it('Hargreaves, example 20 (Lyon, July = 5.0 mm/day)', () => {
    expect(C.et0Hargreaves(26.6, 14.8, 45.72, 196)).toBeCloseTo(5.0, 1);
  });
  it('dew point, VPD and degree days', () => {
    expect(C.dewPoint(25, 100)).toBeCloseTo(25, 6);
    expect(C.dewPoint(25, 50)).toBeCloseTo(13.9, 1);
    expect(C.vpd(25, 60)).toBeCloseTo(1.267, 2);
    expect(C.growingDegreeDays(34, 20, 10, 30)).toBe(15);
    expect(C.growingDegreeDays(8, 4, 10)).toBe(0);
  });
});

describe('irrigation', () => {
  it('Kc curve and unique crops', () => {
    const t = cropById('tomato')!;
    expect(kcOnDay(t, 10)).toBe(0.6);
    expect(kcOnDay(t, 50)).toBeCloseTo(0.875);
    expect(kcOnDay(t, 90)).toBe(1.15);
    expect(kcOnDay(t, 400)).toBe(0.8);
    expect(new Set(CROPS.map((c) => c.id)).size).toBe(CROPS.length);
  });
  it('total available water and adjusted p (FAO-56 ex. 36: p 0.40, ETc 5.3)', () => {
    expect(I.totalAvailableWater(32, 12, 0.8)).toBeCloseTo(160);
    expect(I.adjustedP(0.4, 5)).toBeCloseTo(0.4);
  });
  it('water balance conserves water', () => {
    const days = Array.from({ length: 60 }, (_, i) => ({ date: `d${i}`, et0: 5, rain: i % 9 === 0 ? 22 : 0, kc: 1 }));
    const rows = I.waterBalance(days, 100, 40, { auto: true });
    const sum = (k: 'etc' | 'rain' | 'irrigation' | 'percolation') => rows.reduce((s, r) => s + r[k], 0);
    expect(sum('rain') + sum('irrigation') - sum('percolation') - sum('etc')).toBeCloseTo(-rows[59].depletion, 6);
    expect(rows.every((r) => r.depletion < 40)).toBe(true);
  });
  it('leaching requirement and salinity response', () => {
    expect(I.leachingRequirement(1.5, 2.5)).toBeCloseTo(0.136, 3);
    expect(I.leachingRequirement(14, 2.5)).toBeNull();
    expect(salinityYield(cropById('maize')!, 3.2)).toBeCloseTo(82);
  });
  it('uniformity', () => {
    const u = I.uniformity([2, 2, 2, 2])!;
    expect([u.du, u.cu, u.cv]).toEqual([100, 100, 0]);
    expect(I.uniformity([1, 2, 2, 3])!.du).toBeCloseTo(50);
    expect(I.uniformity([1, 2])).toBeNull();
  });
  it('system design: 1 ha, 6 mm/d, 90 %', () => {
    const r = I.designSystem({ areaM2: 10_000, etcPeak: 6, efficiency: 90, emitterFlow: 2, emitterSpacing: 0.4, lateralSpacing: 1.5, sourceFlow: 12, hoursPerDay: 10, operatingHead: 10, staticLift: 20, otherLosses: 8, mainLength: 200, pumpEfficiency: 60 });
    expect(r.dailyVolume).toBeCloseTo(66.667, 2);
    expect(r.rate).toBeCloseTo(3.333, 2);
    expect(r.runtime).toBeCloseTo(2, 5);
    expect(r.totalFlow).toBeCloseTo(33.33, 1);
    expect([r.zones, r.zonesByTime, r.feasible]).toEqual([3, 5, true]);
    expect(r.zoneFlow * r.hoursUsed).toBeCloseTo(r.dailyVolume, 6);
    expect(r.mainVelocity!).toBeLessThanOrEqual(1.5);
  });
  it('flags a water source that is too small', () => {
    const r = I.designSystem({ areaM2: 50_000, etcPeak: 6, efficiency: 90, emitterFlow: 2, emitterSpacing: 0.4, lateralSpacing: 1.5, sourceFlow: 5, hoursPerDay: 8, operatingHead: 10, staticLift: 0, otherLosses: 0, mainLength: 1, pumpEfficiency: 60 });
    expect(r.feasible).toBe(false);
    expect(r.sourceShare).toBeGreaterThan(100);
  });
});

describe('hydraulics', () => {
  it('Hazen-Williams and Darcy-Weisbach agree on smooth pipe', () => {
    for (const [q, d] of [[5, 44], [20, 79.2], [60, 141]]) {
      const hw = H.hazenWilliams(q, d, 100), dw = H.darcyWeisbach(q, d, 100, 0.0015, 20);
      expect(Math.abs(hw - dw) / dw).toBeLessThan(0.08);
    }
  });
  it('velocity, pump power and viscosity', () => {
    expect(H.velocity(36, 112.838)).toBeCloseTo(1, 3);
    expect(H.pumpPower(36, 10, 100)).toBeCloseTo(0.9807, 3);
    expect(H.viscosity(20)).toBeCloseTo(1.004e-6, 8);
  });
  const lat = { emitterSpacing: 0.4, emitterFlow: 2, nominalHead: 10, exponent: 0.5, insideMm: 13.8, inletHead: 10, slopePct: 0 };
  it('lateral: inlet head is matched and flow is conserved', () => {
    const r = H.simulateLateral({ ...lat, length: 60 })!;
    expect(r.emitters).toBe(150);
    expect(r.profile.reduce((s, p) => s + p.q, 0)).toBeCloseTo(r.inletFlow, 6);
    const first = r.profile[0], k = 2 / Math.sqrt(10);
    expect(first.h + H.darcyWeisbach(r.inletFlow / 1000, 13.8, 0.4)).toBeCloseTo(10, 5);
    expect(first.q).toBeCloseTo(k * Math.sqrt(first.h), 9);
  });
  it('lateral agrees with Christiansen for nearly uniform flow', () => {
    const r = H.simulateLateral({ ...lat, length: 40, exponent: 0 })!;
    const full = H.darcyWeisbach(r.inletFlow / 1000, 13.8, 40);
    expect(Math.abs(10 - r.hEnd - full * H.christiansenF(100, 1.75)) / (10 - r.hEnd)).toBeLessThan(0.05);
  });
  it('maximum length respects the variation limit', () => {
    const L = H.maxLateralLength(lat, 10);
    expect(H.simulateLateral({ ...lat, length: L })!.variation).toBeLessThanOrEqual(10);
    expect(H.simulateLateral({ ...lat, length: L + 0.4 })!.variation).toBeGreaterThan(10);
  });
  it('returns null when pressure cannot lift water to the end', () => {
    expect(H.simulateLateral({ ...lat, length: 100, slopePct: 15 })).toBeNull();
  });
});

describe('fertigation', () => {
  it('reaches the tomato recipe within tolerance', () => {
    const r = F.solveNutrientSolution(F.RECIPES.tomato.t, F.FERTILIZERS.map((f) => f.id));
    expect(r.withinTolerance).toBe(true);
    expect(r.doses.every((d) => d.g > 0)).toBe(true);
    // Mass balance: recompute Ca from the doses.
    expect((r.doses.find((d) => d.id === 'cano3')!.g * 19) / 100).toBeCloseTo(r.achieved.Ca, 6);
    expect(r.ec).toBeGreaterThan(1.7); expect(r.ec).toBeLessThan(2.6);
  });
  it('says so when the salts cannot reach the target', () => {
    expect(F.solveNutrientSolution(F.RECIPES.tomato.t, ['kno3']).withinTolerance).toBe(false);
  });
  it('subtracts what the water already brings', () => {
    const ids = F.FERTILIZERS.map((f) => f.id);
    const a = F.solveNutrientSolution(F.RECIPES.tomato.t, ids), b = F.solveNutrientSolution(F.RECIPES.tomato.t, ids, { Ca: 80 });
    const ca = (r: F.NutrientPlan) => r.doses.find((d) => d.id === 'cano3')!.g;
    expect(ca(b)).toBeLessThan(ca(a)); expect(b.achieved.Ca).toBeCloseTo(185, -1);
  });
  it('SAR and stock tank', () => {
    expect(F.sar(229.9, 100.2, 60.75)).toBeCloseTo(10 / Math.sqrt(5), 3);
    expect(F.stockTankKg(900, 1000, 100)).toBeCloseTo(90);
  });
});

describe('statistics (published data sets)', () => {
  const ctrl = [4.17, 5.58, 5.18, 6.11, 4.5, 4.61, 5.17, 4.53, 5.33, 5.14], t1 = [4.81, 4.17, 4.41, 3.59, 5.87, 3.83, 6.03, 4.89, 4.32, 4.69], t2 = [6.31, 5.12, 5.54, 5.5, 5.37, 5.29, 4.92, 6.15, 5.8, 5.26];
  it('ANOVA on R PlantGrowth: F=4.846, p=0.01591', () => {
    const a = S.oneWayAnova([ctrl, t1, t2])!;
    expect(a.f).toBeCloseTo(4.846, 3); expect(a.p).toBeCloseTo(0.01591, 5); expect([a.dfBetween, a.dfWithin]).toEqual([2, 27]);
  });
  it('regression on Anscombe I: p=0.00217', () => {
    const r = S.linearRegression([10, 8, 13, 9, 11, 14, 6, 4, 12, 7, 5], [8.04, 6.95, 7.58, 8.81, 8.33, 9.96, 7.24, 4.26, 10.84, 4.82, 5.68])!;
    expect(r.slope).toBeCloseTo(0.5001, 4); expect(r.intercept).toBeCloseTo(3.0001, 4); expect(r.r2).toBeCloseTo(0.6665, 4); expect(r.p).toBeCloseTo(0.00217, 5);
  });
  it('t quantiles, quartiles, outliers', () => {
    expect(S.tQuantile(0.975, 10)).toBeCloseTo(2.2281, 3); expect(S.tQuantile(0.975, 1)).toBeCloseTo(12.706, 2);
    const s = S.summarize([1, 2, 3, 4])!;
    expect([s.q1, s.median, s.q3]).toEqual([1.75, 2.5, 3.25]); expect(s.sd).toBeCloseTo(1.29099, 5);
    expect(S.outliers([10, 11, 10, 12, 11, 50])).toEqual([5]);
    expect(S.summarize([])).toBeNull();
  });
});

describe('geometry', () => {
  it('UTM: CN Tower = 17T 630084 4833438', () => {
    const u = G.toUtm([-79.387139, 43.642567]);
    expect(u.zone).toBe(17); expect(Math.abs(u.x - 630084)).toBeLessThan(1.5); expect(Math.abs(u.y - 4833438)).toBeLessThan(1.5);
  });
  it('UTM round trip in both hemispheres', () => {
    for (const p of [[-5.3, 6.8], [28.2, -25.7], [-3.01, 5.3]] as G.LonLat[]) { const q = G.fromUtm(G.toUtm(p)); expect(q[0]).toBeCloseTo(p[0], 8); expect(q[1]).toBeCloseTo(p[1], 8); }
  });
  const f = G.localFrame([-5.3, 6.8]);
  const rect = ([[0, 0], [100, 0], [100, 200], [0, 200]] as G.XY[]).map(f.from);
  it('area and perimeter of a 100 × 200 m plot', () => {
    expect(G.polygonArea(rect)).toBeCloseTo(20_000, 0); expect(G.perimeter(rect)).toBeCloseTo(600, 1);
    expect(G.polygonArea(G.closeRing(rect))).toBeCloseTo(20_000, 0);
    // Same area in UTM once the map scale factor is removed.
    const u = rect.map((p) => G.toUtm(p)), a = Math.abs(u.reduce((s, p, i) => { const q = u[(i + 1) % 4]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
    expect(Math.abs(a / 20_000 - 1)).toBeLessThan(0.003);
  });
  it('detects a badly drawn plot', () => { expect(G.selfIntersects(rect)).toBe(false); expect(G.selfIntersects([rect[0], rect[2], rect[1], rect[3]])).toBe(true); });
  it('laterals fill the plot at the right spacing and length', () => {
    const l = G.layoutLaterals(rect, { spacing: 2, bearing: 0, emitterSpacing: 0.4 });
    expect(l.laterals).toHaveLength(51); expect(l.longest).toBeCloseTo(200, 1); expect(l.emitters).toBeGreaterThan(51 * 498);
    const ew = G.layoutLaterals(rect, { spacing: 2, bearing: 90, margin: 1, emitterSpacing: 0.4 });
    expect(ew.laterals).toHaveLength(100); expect(ew.longest).toBeCloseTo(98, 1); expect(ew.totalSubmain).toBeCloseTo(198, 0);
  });
  it('exports DXF, KML and GeoJSON and reads boundaries back', () => {
    const sh: G.Shape[] = [{ layer: 'Parcelle', name: 'P1 <a>', kind: 'polygon', coords: rect }, { layer: 'Latéraux', name: 'L', kind: 'line', coords: rect.slice(0, 2) }];
    const dxf = G.toDXF(sh);
    expect(dxf.match(/\r\nPOLYLINE\r\n/g)).toHaveLength(2); expect(dxf.match(/\r\nVERTEX\r\n/g)).toHaveLength(6); expect(dxf).toContain('LATERAUX'); expect(dxf.endsWith('EOF\r\n')).toBe(true);
    expect(G.polygonArea(G.parseBoundary(G.toKML('x', sh))!)).toBeCloseTo(20_000, -1);
    expect(G.parseBoundary(JSON.stringify(G.toGeoJSON(sh)))).toHaveLength(4);
    expect(G.parseBoundary('{bad')).toBeNull();
    expect(G.toSurveyCSV(sh).split('\r\n')[1]).toMatch(/^1,\d{6}\.\d{3},\d{6}\.\d{3},0,Parcelle$/);
  });
});

describe('indices and zoning', () => {
  it('NDVI and statistics', () => { expect(X.ndvi(0.5, 0.1)).toBeCloseTo(0.6667, 4); expect(X.ndvi(0, 0)).toBeNull(); expect(X.indexStats([null, 0.2, 0.4])!.mean).toBeCloseTo(0.3); });
  it('zones and prescription quantities', () => {
    const g: X.Grid = { zone: 30, north: true, x0: 0, y0: 0, pixel: 10, cols: 3, rows: 4, values: [...Array(9).keys()].map((i): number | null => i / 10).concat([null, null, null]) };
    const z = X.managementZones(g)!;
    expect(z.counts).toEqual([3, 3, 3]);
    const p = X.prescription(z.counts, 10, [120, 100, 80]);
    expect(p.areaHa).toBeCloseTo(0.09); expect(p.total).toBeCloseTo(9);
  });
});

describe('production', () => {
  it('yield and gap', () => { expect(P.tonnesPerHa(500, 1000)).toBe(5); expect(P.yieldGap(30, 40)).toEqual({ gap: 10, gapPct: 25, attainment: 75 }); });
  it('USDA textures, and every composition has a class', () => {
    expect(P.soilTexture(92, 5, 3)).toBe('sand'); expect(P.soilTexture(40, 40, 20)).toBe('loam'); expect(P.soilTexture(65, 25, 10)).toBe('sandy_loam'); expect(P.soilTexture(20, 20, 60)).toBe('clay'); expect(P.soilTexture(10, 35, 55)).toBe('clay'); expect(P.soilTexture(33, 33, 34)).toBe('clay_loam'); expect(P.soilTexture(60, 10, 30)).toBe('sandy_clay_loam'); expect(P.soilTexture(50, 5, 60)).toBeNull();
    for (let s = 0; s <= 100; s++) for (let c = 0; c <= 39 && s + c <= 100; c++) expect(P.soilTexture(s, 100 - s - c, c), `${s}/${100 - s - c}/${c}`).not.toBe('clay');
  });
});

describe('collection protocols', () => {
  it('numbers written in French and English', () => {
    expect(['1 234,5', '1234.5', '1.234,5', '1,234.5', '6,2', '-3'].map(parseNumber)).toEqual([1234.5, 1234.5, 1234.5, 1234.5, 6.2, -3]);
    expect(['12 kg', '', '1.2.3', 'abc', '0x10'].every((x) => Number.isNaN(parseNumber(x)))).toBe(true);
  });
  it('refuses impossible values, flags unusual ones', () => {
    expect(validateRecord('fertigation', { ph_in: '15' }).errors).toHaveLength(1);
    const r = validateRecord('fertigation', { ph_in: '8,1', ec_in: 2, supply_ml: 100, drain_ml: 25 });
    expect(r.errors).toEqual([]); expect(r.flags.map((f) => f.field)).toEqual(['ph_in']); expect(r.derived.drain_pct).toBe(25);
    expect(validateRecord('fertigation', { ec_in: 2, supply_ml: 10, drain_ml: 25 }).errors).toHaveLength(1);
    expect(validateRecord('climate', { t_max: 20, t_min: 25 }).errors).toHaveLength(1);
    expect(validateRecord('growth', {}).errors).toHaveLength(1); expect(validateRecord('nope', {}).errors).toHaveLength(1);
  });
  it('calculated values use the plot area unless one is given', () => {
    expect(validateRecord('yield', { harvest_kg: 500 }, { area_m2: 1000 }).derived.yield_t_ha).toBe(5);
    expect(validateRecord('yield', { harvest_kg: 500, area_m2: 500 }, { area_m2: 1000 }).derived.yield_t_ha).toBe(10);
    expect(validateRecord('yield', { harvest_kg: 500 }).derived).toEqual({});
    expect(validateRecord('irrigation', { volume_m3: 50 }, { area_m2: 10_000 }).derived.depth_mm).toBe(5);
    expect(validateRecord('uniformity', { flows: '2;2,1;1,9;2' }).derived.rating).toBe('excellent');
  });
  it('definitions are coherent', () => {
    for (const f of FORMS) {
      expect(new Set(f.fields.map((x) => x.key)).size).toBe(f.fields.length);
      for (const x of f.fields) { if (x.type === 'select') expect(x.options!.length).toBeGreaterThan(0); if (x.lo != null) expect(x.lo).toBeGreaterThanOrEqual(x.min!); if (x.hi != null) expect(x.hi).toBeLessThanOrEqual(x.max!); }
      for (const k of f.oneOf ?? []) expect(f.fields.some((x) => x.key === k)).toBe(true);
      for (const k of Object.keys(f.derive?.(Object.fromEntries(f.fields.map((x) => [x.key, x.type === 'list' ? [1, 1, 1, 1] : 1])), {}) ?? {})) expect(DERIVED[k], k).toBeDefined();
    }
  });
});

describe('spreadsheets', () => {
  it('CSV round trip, French separators, formula injection', () => {
    expect(T.parseCSV('﻿date;note\r\n2026-12-01;"a;""b"""\r\n')).toEqual([['date', 'note'], ['2026-12-01', 'a;"b"']]);
    expect(T.toCSV([['=1+1', 2.5]])).toBe("﻿'=1+1;2,5\r\n");
  });
  it('XLSX round trip', async () => {
    const rows = [['Parcelle', 'pH'], ['Serre n°1 & <b>', 6.2], ['', 'x']];
    expect(await T.readXLSX(T.writeXLSX([{ name: 'a', rows }]))).toEqual([['Parcelle', 'pH'], ['Serre n°1 & <b>', '6.2'], ['', 'x']]);
  });
  it('dates: ISO, day first, Excel serial; refuses impossible ones', () => {
    expect(T.parseDate('2026-12-13')).toBe('2026-12-13T00:00:00.000Z'); expect(T.parseDate('13/12/2026 08:30')).toBe('2026-12-13T08:30:00.000Z');
    expect(T.parseDate('46004')).toBe('2025-12-13T00:00:00.000Z'); expect(T.parseDate('2026-12-13T08:30:00.000+02:00')).toBe('2026-12-13T06:30:00.000Z');
    expect(T.parseDate('31/02/2026')).toBeNull(); expect(T.parseDate('2026')).toBeNull();
  });
  it('maps French, English and Kobo headers', () => {
    const def = FORMS.find((f) => f.type === 'fertigation')!;
    const m = T.mapColumns(['Date', 'Parcelle', "EC à l'apport (mS/cm)", 'grp/ph_in', 'Drain EC', '_uuid'], def);
    expect([m.date, m.plot, m.id]).toEqual([0, 1, 5]); expect(m.fields).toMatchObject({ ec_in: 2, ph_in: 3, ec_drain: 4 });
  });
  it('builds a KoboToolbox form for every protocol', async () => {
    for (const f of FORMS) { const s = await T.readXLSX(T.xlsForm(f, [{ code: 'P1', name: 'Parcelle 1' }])); for (const x of f.fields) expect(s.some((r) => r[1] === x.key)).toBe(true); }
  });
});
