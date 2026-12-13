/** Leaflet base map and drawing, shared by the map and design pages. */
import * as Lf from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { $, L, toast } from './core';
import { openRing, type LonLat } from '../../lib/agronomy/geo';

export { Lf };
export const ll = (c: LonLat[]): [number, number][] => c.map(([x, y]) => [y, x]);

export function createMap(id: string, centre: LonLat | null): Lf.Map {
  const map = Lf.map(id, { preferCanvas: true, maxZoom: 21, zoomSnap: 0.5 }).setView(centre ? [centre[1], centre[0]] : [7.54, -5.55], centre ? 17 : 7);
  const sat = Lf.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 18, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' }).addTo(map);
  const osm = Lf.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap' });
  Lf.control.layers({ [L('Satellite', 'Satellite')]: sat, [L('Plan', 'Street map')]: osm }).addTo(map);
  Lf.control.scale({ imperial: false }).addTo(map);
  return map;
}

/** Asks the device for its position. */
export const position = (): Promise<{ at: LonLat; accuracy: number }> => new Promise((ok, no) => {
  if (!navigator.geolocation) return no(new Error(L('GPS non disponible sur cet appareil.', 'GPS not available on this device.')));
  navigator.geolocation.getCurrentPosition((p) => ok({ at: [p.coords.longitude, p.coords.latitude], accuracy: p.coords.accuracy }), () => no(new Error(L('Position refusée ou introuvable.', 'Position refused or not found.'))), { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 });
});

const dot = (cls = '') => Lf.divIcon({ className: '', html: `<span class="block w-3.5 h-3.5 rounded-full bg-white border-2 border-[#194642] shadow ${cls}"></span>`, iconSize: [14, 14] });

/**
 * Draws a polygon, line or point: click to add, drag a vertex to move it,
 * right-click (or long press) a vertex to remove it. `bar` receives the
 * buttons. `done` gets the points; `live` runs on each change.
 */
export function draw(map: Lf.Map, bar: HTMLElement, kind: 'polygon' | 'line' | 'point', o: { start?: LonLat[]; live?: (c: LonLat[]) => string; done: (c: LonLat[]) => void; cancel?: () => void }): () => void {
  const group = Lf.layerGroup().addTo(map), pts: LonLat[] = o.start ? openRing(o.start).map((p) => [...p] as LonLat) : [];
  let shape: Lf.Path | null = null;
  const min = { polygon: 3, line: 2, point: 1 }[kind];
  bar.innerHTML = `<div class="flex flex-wrap items-center gap-2 p-3 rounded-lg bg-[#194642]/5 border border-[#194642]/20 text-sm"><span class="mr-auto">${kind === 'point' ? L('Touchez la carte pour placer le point.', 'Tap the map to place the point.') : L('Touchez la carte pour ajouter des sommets. Glissez pour déplacer, clic droit ou appui long pour retirer.', 'Tap the map to add corners. Drag to move, right-click or long press to remove.')} <b data-live></b></span><button type="button" class="btn-2" data-gps><i class="fas fa-location-crosshairs"></i>${L('Ma position GPS', 'My GPS position')}</button>${kind === 'point' ? '' : `<button type="button" class="btn-2" data-undo>${L('Annuler le dernier', 'Undo last')}</button><button type="button" class="btn" data-ok>${L('Terminer', 'Finish')}</button>`}<button type="button" class="btn-2" data-stop>${L('Abandonner', 'Cancel')}</button></div>`;
  const line = () => {
    shape?.remove();
    if (kind !== 'point' && pts.length > 1) shape = (kind === 'polygon' ? Lf.polygon(ll(pts), { color: '#fff', weight: 2, fillColor: '#257de0', fillOpacity: 0.2, interactive: false }) : Lf.polyline(ll(pts), { color: '#fff', weight: 3, interactive: false })).addTo(map);
    bar.querySelector('[data-live]')!.textContent = o.live?.(pts) ?? '';
  };
  const render = () => {
    group.clearLayers();
    pts.forEach((p, i) => Lf.marker([p[1], p[0]], { icon: dot(), draggable: true }).on('drag', (e) => { const q = (e.target as Lf.Marker).getLatLng(); pts[i] = [q.lng, q.lat]; line(); }).on('contextmenu', () => { pts.splice(i, 1); render(); }).addTo(group));
    line();
  };
  const add = (p: LonLat) => { pts.push(p); if (kind === 'point') { stop(); o.done(pts); } else render(); };
  const click = (e: Lf.LeafletMouseEvent) => add([e.latlng.lng, e.latlng.lat]);
  const stop = () => { map.off('click', click); map.doubleClickZoom.enable(); group.remove(); shape?.remove(); bar.innerHTML = ''; $(map.getContainer().id).style.cursor = ''; };
  map.on('click', click); map.doubleClickZoom.disable(); map.getContainer().style.cursor = 'crosshair';
  bar.querySelector('[data-gps]')!.addEventListener('click', () => void position().then(({ at, accuracy }) => {
    if (accuracy > 15) toast(L(`Précision GPS faible : ± ${Math.round(accuracy)} m. Le point est ajouté, vérifiez-le.`, `Poor GPS accuracy: ± ${Math.round(accuracy)} m. The point is added, check it.`), false);
    map.panTo([at[1], at[0]]); add(at);
  }).catch((e) => toast(e.message, false)));
  bar.querySelector('[data-undo]')?.addEventListener('click', () => { pts.pop(); render(); });
  bar.querySelector('[data-ok]')?.addEventListener('click', () => { if (pts.length < min) return toast(L(`Il faut au moins ${min} points.`, `At least ${min} points are needed.`), false); const r = pts.slice(); stop(); o.done(r); });
  bar.querySelector('[data-stop]')!.addEventListener('click', () => { stop(); o.cancel?.(); });
  render();
  return stop;
}
