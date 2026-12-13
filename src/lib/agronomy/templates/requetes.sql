-- Requêtes prêtes à l'emploi. Elles fonctionnent dans PostgreSQL et SQLite,
-- après le chargement de agronomie.sql. Les relevés rejetés ne sont jamais exportés.

-- 1. Bilan par campagne : rendement, eau, azote et efficience
SELECT pr.name AS projet, pl.code, pl.name AS parcelle, c.crop AS culture, c.variety AS variete, c.planted_on, s.yield_t_ha, s.target_t_ha, s.water_mm, s.water_productivity_kg_m3, s.n_kg_ha, s.nitrogen_productivity_kg_kg
FROM season s
JOIN cycles c ON c.cycle_id = s.cycle_id
JOIN plots pl ON pl.plot_id = c.plot_id
JOIN projects pr ON pr.project_id = pl.project_id
ORDER BY pr.name, pl.code, c.planted_on;

-- 2. Moyenne, minimum et maximum de chaque variable par parcelle
SELECT pl.code, v.label_fr AS variable, v.unit AS unite, COUNT(*) AS n, AVG(m.value) AS moyenne, MIN(m.value) AS minimum, MAX(m.value) AS maximum
FROM measurements m
JOIN variables v ON v.variable_id = m.variable_id
JOIN plots pl ON pl.plot_id = m.plot_id
GROUP BY pl.code, v.label_fr, v.unit
ORDER BY pl.code, v.label_fr;

-- 3. Comparaison des modalités d'un essai (rendement)
SELECT r.treatment AS modalite, COUNT(*) AS n, AVG(m.value) AS rendement_moyen_t_ha
FROM measurements m
JOIN records r ON r.record_id = m.record_id
WHERE m.variable_id = 'yield.yield_t_ha' AND r.treatment IS NOT NULL
GROUP BY r.treatment
ORDER BY rendement_moyen_t_ha DESC;

-- 4. Évolution mensuelle du NDVI et du NDRE moyens
SELECT pl.code, SUBSTR(CAST(s.acquired_on AS TEXT), 1, 7) AS mois, s.index_name AS indice, AVG(s.mean) AS moyenne, AVG(s.cv_pct) AS heterogeneite_pct
FROM satellite s
JOIN plots pl ON pl.plot_id = s.plot_id
WHERE s.index_name IN ('ndvi', 'ndre')
GROUP BY pl.code, SUBSTR(CAST(s.acquired_on AS TEXT), 1, 7), s.index_name
ORDER BY pl.code, mois, indice;

-- 5. Relation NDVI - rendement : dernier NDVI connu à la date de chaque récolte
SELECT pl.code, m.record_date AS recolte, m.value AS rendement_t_ha,
  (SELECT s.mean FROM satellite s WHERE s.plot_id = m.plot_id AND s.index_name = 'ndvi' AND s.acquired_on <= m.record_date ORDER BY s.acquired_on DESC LIMIT 1) AS ndvi
FROM measurements m
JOIN plots pl ON pl.plot_id = m.plot_id
WHERE m.variable_id = 'yield.yield_t_ha'
ORDER BY pl.code, m.record_date;

-- 6. Eau apportée par mois et par parcelle (m3)
SELECT pl.code, SUBSTR(CAST(m.record_date AS TEXT), 1, 7) AS mois, SUM(m.value) AS volume_m3
FROM measurements m
JOIN plots pl ON pl.plot_id = m.plot_id
WHERE m.variable_id = 'irrigation.volume_m3'
GROUP BY pl.code, SUBSTR(CAST(m.record_date AS TEXT), 1, 7)
ORDER BY pl.code, mois;
