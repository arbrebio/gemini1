/** Objects that can be placed on an irrigation plan. */
export const OBJECTS: Record<string, { fr: string; en: string; kind: 'line' | 'point' | 'polygon'; icon: string; color: string }> = {
  main: { fr: 'Conduite principale', en: 'Main pipe', kind: 'line', icon: 'fa-grip-lines', color: '#257de0' }, pump: { fr: 'Pompe', en: 'Pump', kind: 'point', icon: 'fa-gauge-high', color: '#f47230' },
  water: { fr: 'Source d’eau', en: 'Water source', kind: 'point', icon: 'fa-droplet', color: '#257de0' }, tank: { fr: 'Réservoir', en: 'Tank', kind: 'point', icon: 'fa-database', color: '#6a4ce2' },
  filter: { fr: 'Filtration', en: 'Filtration', kind: 'point', icon: 'fa-filter', color: '#00b894' }, fertigation: { fr: 'Station fertigation', en: 'Fertigation unit', kind: 'point', icon: 'fa-flask', color: '#008a17' },
  valve: { fr: 'Vanne', en: 'Valve', kind: 'point', icon: 'fa-circle-dot', color: '#ec4647' }, sensor: { fr: 'Capteur / météo', en: 'Sensor / weather', kind: 'point', icon: 'fa-tower-broadcast', color: '#f2a600' },
  greenhouse: { fr: 'Serre', en: 'Greenhouse', kind: 'polygon', icon: 'fa-warehouse', color: '#ee7fac' }, building: { fr: 'Bâtiment', en: 'Building', kind: 'polygon', icon: 'fa-house', color: '#9ca3af' },
};
