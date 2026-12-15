-- ================================================================
-- ARBRE BIO AFRICA — PAYROLL: secteur agricole + éléments variables
-- Migration: 20261215000000_payroll_agriculture.sql
--
-- 1. Profil salarié : grille du barème 2023 (arrêté 0050/MEPS/CAB du
--    19/05/2023), situation familiale (calcul des parts IGR), taux
--    journalier/horaire, horaire de référence (173,33 h ou 208 h en
--    exploitation agricole) et prime d'ancienneté.
-- 2. Bulletin : éléments variables du mois (jours, heures, heures sup.,
--    primes, avances) et contrôles légaux, comme dans SAGE.
-- Purely additive: existing profiles and slips keep their values.
-- ================================================================

ALTER TABLE employee_payroll_profiles
  ADD COLUMN IF NOT EXISTS bareme_id        TEXT,
  ADD COLUMN IF NOT EXISTS marital_status   TEXT
    CHECK (marital_status IS NULL OR marital_status IN ('celibataire','marie','divorce','veuf')),
  ADD COLUMN IF NOT EXISTS children_count   INT NOT NULL DEFAULT 0 CHECK (children_count >= 0),
  ADD COLUMN IF NOT EXISTS unit_rate        NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (unit_rate >= 0),
  ADD COLUMN IF NOT EXISTS monthly_hours    NUMERIC(6,2) NOT NULL DEFAULT 173.33 CHECK (monthly_hours > 0),
  ADD COLUMN IF NOT EXISTS prime_anciennete BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE payroll_slips
  ADD COLUMN IF NOT EXISTS variables JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS warnings  JSONB NOT NULL DEFAULT '[]';
