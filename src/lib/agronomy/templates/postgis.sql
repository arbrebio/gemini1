-- PostgreSQL avec l'extension PostGIS : à lancer après agronomie.sql.
-- Ajoute les géométries, que QGIS peut ouvrir directement depuis la base.
CREATE EXTENSION IF NOT EXISTS postgis;

BEGIN;
ALTER TABLE plots ADD COLUMN IF NOT EXISTS geom geometry(Polygon, 4326);
UPDATE plots SET geom = ST_GeomFromText(boundary_wkt, 4326) WHERE boundary_wkt IS NOT NULL;
CREATE INDEX IF NOT EXISTS plots_geom_idx ON plots USING gist (geom);

-- Surface réelle du contour (ellipsoïde) et écart avec la surface enregistrée
CREATE OR REPLACE VIEW v_plots_area AS
SELECT plot_id, code, name, area_m2, ST_Area(geom::geography) AS outline_m2, 100 * (area_m2 / NULLIF(ST_Area(geom::geography), 0) - 1) AS gap_pct, geom
FROM plots WHERE geom IS NOT NULL;

-- Dernière valeur de chaque indice, avec la géométrie : à ajouter dans QGIS
CREATE OR REPLACE VIEW v_plots_index AS
SELECT DISTINCT ON (p.plot_id, s.index_name) p.plot_id, p.code, p.name, s.index_name, s.acquired_on, s.mean, s.cv_pct, p.geom
FROM plots p JOIN satellite s ON s.plot_id = p.plot_id
WHERE p.geom IS NOT NULL
ORDER BY p.plot_id, s.index_name, s.acquired_on DESC;

-- Positions GPS des parcelles, avec leur campagne en cours
CREATE OR REPLACE VIEW v_plots_current AS
SELECT DISTINCT ON (p.plot_id) p.plot_id, p.code, p.name, c.crop, c.variety, c.planted_on, ST_PointOnSurface(p.geom)::geometry(Point, 4326) AS geom
FROM plots p JOIN cycles c ON c.plot_id = p.plot_id
WHERE p.geom IS NOT NULL AND c.ended_on IS NULL
ORDER BY p.plot_id, c.planted_on DESC;
COMMIT;
