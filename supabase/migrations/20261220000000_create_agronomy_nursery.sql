-- ================================================================
-- ARBRE BIO AFRICA — AGRONOMY: NURSERY (PÉPINIÈRE)
-- Migration: 20261220000000_create_agronomy_nursery.sql
-- Needs 20261213000000 and 20261214000000 first.
--
-- Follows the nursery workbook and its variable dictionary
-- (Sémis, observation, Apports eau_engrais, Traitement), plus
-- campaigns, transplanting into the field and videos.
--
-- Same rules as the rest of the platform: RLS on, no policy, no right
-- for anon / authenticated; access only through /api/agronomy/*.
-- Adds six tables, one column and one private bucket. Deletes nothing.
-- Safe to run again.
-- ================================================================

-- 1. CAMPAIGNS (Campagne, e.g. PEP-2026-C001) ----------------------
CREATE TABLE IF NOT EXISTS public.agro_nursery_campaigns (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES public.agro_projects(id) ON DELETE RESTRICT,
  code        TEXT NOT NULL CHECK (code ~ '^[A-Za-z0-9_-]{1,40}$'),
  name        TEXT,
  site        TEXT,                        -- nursery, shade house…
  started_on  DATE NOT NULL,
  ended_on    DATE,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  notes       TEXT,
  created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ended_on IS NULL OR ended_on >= started_on)
);
CREATE UNIQUE INDEX IF NOT EXISTS agro_nursery_campaigns_code_key ON public.agro_nursery_campaigns (upper(code));

-- 2. LOTS (sheet « Sémis »): filled once when the lot is sown ------
CREATE TABLE IF NOT EXISTS public.agro_nursery_lots (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id            UUID NOT NULL REFERENCES public.agro_nursery_campaigns(id) ON DELETE RESTRICT,
  project_id             UUID NOT NULL REFERENCES public.agro_projects(id) ON DELETE RESTRICT,
  code                   TEXT NOT NULL CHECK (code ~ '^[A-Za-z0-9_-]{1,60}$'),   -- ID_lot
  crop                   TEXT NOT NULL,                                           -- Culture
  variety                TEXT NOT NULL,                                           -- Variété
  sown_on                DATE NOT NULL,                                           -- Date_semis
  seeds_sown             INTEGER NOT NULL CHECK (seeds_sown > 0),                 -- Graines_semées
  germinated             INTEGER CHECK (germinated >= 0),                         -- Plants_germés (null until counted)
  germination_counted_on DATE,
  substrate              TEXT,                                                    -- Substrat
  container              TEXT,                                                    -- tray, cell count, pots
  trays                  DOUBLE PRECISION CHECK (trays > 0),
  seed_origin            TEXT,                                                    -- Origine_semences
  seed_lot               TEXT,                                                    -- lot number printed on the seed packet
  seed_treatment         TEXT,
  seed_cost              DOUBLE PRECISION CHECK (seed_cost >= 0),                 -- FCFA, whole lot
  destination            TEXT,                                                    -- Destination
  destination_plot_id    UUID REFERENCES public.agro_plots(id) ON DELETE SET NULL,
  target_ready_on        DATE,
  target_leaves          DOUBLE PRECISION CHECK (target_leaves > 0 AND target_leaves <= 100),
  status                 TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed','discarded')),
  initial_notes          TEXT,                                                    -- Observations_initiales
  photos                 TEXT[] NOT NULL DEFAULT '{}',
  videos                 TEXT[] NOT NULL DEFAULT '{}',
  created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (germinated IS NULL OR germinated <= seeds_sown),
  CHECK (germination_counted_on IS NULL OR germination_counted_on >= sown_on),
  CHECK (target_ready_on IS NULL OR target_ready_on > sown_on)
);
CREATE UNIQUE INDEX IF NOT EXISTS agro_nursery_lots_code_key ON public.agro_nursery_lots (upper(code));
CREATE INDEX IF NOT EXISTS agro_nursery_lots_campaign_idx ON public.agro_nursery_lots (campaign_id, sown_on DESC);

-- 3. OBSERVATIONS (sheet « observation »): one dated row per visit ---
CREATE TABLE IF NOT EXISTS public.agro_nursery_observations (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id        TEXT NOT NULL UNIQUE,   -- makes offline sync and re-imports idempotent
  lot_id           UUID NOT NULL REFERENCES public.agro_nursery_lots(id) ON DELETE RESTRICT,
  observed_on      DATE NOT NULL,          -- Date_observation
  alive            INTEGER NOT NULL CHECK (alive >= 0),             -- Plants_vivants
  dead_cumulative  INTEGER NOT NULL CHECK (dead_cumulative >= 0),   -- Plants_morts_cumulés
  affected         INTEGER CHECK (affected >= 0),                   -- Plants_atteints
  symptoms         TEXT,                                            -- Symptômes_observés
  height_cm        DOUBLE PRECISION CHECK (height_cm >= 0 AND height_cm <= 500), -- Hauteur_moyenne_cm
  heights          DOUBLE PRECISION[],     -- individual plants measured (mean and uniformity)
  true_leaves      DOUBLE PRECISION CHECK (true_leaves >= 0 AND true_leaves <= 100), -- Feuilles_vraies_moy
  vigor            INTEGER CHECK (vigor BETWEEN 1 AND 5),           -- Vigueur_1 à 5
  stem_mm          DOUBLE PRECISION CHECK (stem_mm > 0 AND stem_mm <= 100),
  root_score       INTEGER CHECK (root_score BETWEEN 1 AND 5),      -- root ball holds the substrate
  temp_min         DOUBLE PRECISION CHECK (temp_min BETWEEN -10 AND 60),
  temp_max         DOUBLE PRECISION CHECK (temp_max BETWEEN -10 AND 60),
  rh_pct           DOUBLE PRECISION CHECK (rh_pct BETWEEN 0 AND 100),
  moisture         TEXT CHECK (moisture IN ('dry','good','wet')),
  photos           TEXT[] NOT NULL DEFAULT '{}',
  videos           TEXT[] NOT NULL DEFAULT '{}',
  notes            TEXT,                                            -- Observations
  created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (affected IS NULL OR affected <= alive),
  CHECK (temp_min IS NULL OR temp_max IS NULL OR temp_max >= temp_min)
);
CREATE INDEX IF NOT EXISTS agro_nursery_observations_lot_idx ON public.agro_nursery_observations (lot_id, observed_on);

-- 4. WATER AND FERTILIZER (sheet « Apports eau_engrais ») -----------
CREATE TABLE IF NOT EXISTS public.agro_nursery_inputs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    TEXT NOT NULL UNIQUE,
  lot_id       UUID NOT NULL REFERENCES public.agro_nursery_lots(id) ON DELETE RESTRICT,
  applied_on   DATE NOT NULL,                                       -- Date_operation
  kind         TEXT NOT NULL CHECK (kind IN ('irrigation','fertigation','fertilizer','other')), -- Type_apport
  water_l      DOUBLE PRECISION CHECK (water_l >= 0),               -- Volume_eau_L
  fertilizers  JSONB NOT NULL DEFAULT '[]'::JSONB,                  -- [{ name, product_id, quantity, unit g|mL }]
  ph           DOUBLE PRECISION CHECK (ph >= 0 AND ph <= 14),       -- pH_solution
  ec           DOUBLE PRECISION CHECK (ec >= 0 AND ec <= 30),       -- EC_mS_cm
  method       TEXT CHECK (method IN ('manual','sprinkler','drip','other')), -- Méthode_application
  notes        TEXT,
  created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agro_nursery_inputs_lot_idx ON public.agro_nursery_inputs (lot_id, applied_on);

-- 5. CROP PROTECTION (sheet « Traitement ») -------------------------
CREATE TABLE IF NOT EXISTS public.agro_nursery_treatments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id         TEXT NOT NULL UNIQUE,
  code              TEXT NOT NULL CHECK (code ~ '^[A-Za-z0-9_-]{1,40}$'),  -- ID_traitement, e.g. TRT-2026-001
  lot_id            UUID NOT NULL REFERENCES public.agro_nursery_lots(id) ON DELETE RESTRICT,
  treated_on        DATE NOT NULL,                                     -- Date_traitement
  reason            TEXT NOT NULL CHECK (reason IN ('preventive','curative','other')), -- Motif
  target            TEXT,                                              -- disease or pest aimed at
  product_id        UUID REFERENCES public.agro_products(id) ON DELETE RESTRICT,
  product_name      TEXT NOT NULL,                                     -- Nom_commercial_produit
  active_ingredient TEXT,                                              -- Matière_active
  category          TEXT NOT NULL CHECK (category IN ('fungicide','insecticide','acaricide','bactericide','nematicide','herbicide','other')), -- Catégorie_produit
  dose              DOUBLE PRECISION NOT NULL CHECK (dose > 0),        -- Dose_appliquée
  dose_unit         TEXT NOT NULL CHECK (dose_unit IN ('mL/L','g/L','mL/10L','g/10L','mL','g')),
  volume_l          DOUBLE PRECISION CHECK (volume_l > 0),             -- Volume (L)
  method            TEXT NOT NULL CHECK (method IN ('spray','drench','other')), -- Méthode_application
  operator          TEXT,
  warnings          JSONB NOT NULL DEFAULT '[]'::JSONB,                -- label checks at the time of saving
  notes             TEXT,
  created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS agro_nursery_treatments_code_key ON public.agro_nursery_treatments (upper(code));
CREATE INDEX IF NOT EXISTS agro_nursery_treatments_lot_idx ON public.agro_nursery_treatments (lot_id, treated_on);

-- 6. TRANSPLANTING: plants leaving the nursery for a plot -----------
-- Links each lot to the crop cycle it became, from seed to harvest.
CREATE TABLE IF NOT EXISTS public.agro_nursery_transplants (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       TEXT NOT NULL UNIQUE,
  lot_id          UUID NOT NULL REFERENCES public.agro_nursery_lots(id) ON DELETE RESTRICT,
  transplanted_on DATE NOT NULL,
  plants          INTEGER NOT NULL CHECK (plants > 0),
  plot_id         UUID NOT NULL REFERENCES public.agro_plots(id) ON DELETE RESTRICT,
  cycle_id        UUID REFERENCES public.agro_cycles(id) ON DELETE SET NULL,
  notes           TEXT,
  created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agro_nursery_transplants_lot_idx ON public.agro_nursery_transplants (lot_id);
CREATE INDEX IF NOT EXISTS agro_nursery_transplants_cycle_idx ON public.agro_nursery_transplants (cycle_id);

-- 7. PHOTO DIAGNOSES can concern a nursery lot ---------------------
ALTER TABLE public.agro_diagnoses ADD COLUMN IF NOT EXISTS lot_id UUID REFERENCES public.agro_nursery_lots(id) ON DELETE SET NULL;

-- 8. HISTORY AND ACCESS --------------------------------------------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['agro_nursery_campaigns','agro_nursery_lots','agro_nursery_observations','agro_nursery_inputs','agro_nursery_treatments','agro_nursery_transplants'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_history ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_history BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.agro_keep_history()', t, t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- 9. PRIVATE VIDEO BUCKET (read through short-lived signed links) --
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('agronomy-video', 'agronomy-video', FALSE, 52428800, ARRAY['video/mp4','video/quicktime','video/webm'])
ON CONFLICT (id) DO UPDATE SET public = FALSE;

-- Makes the new tables visible to the API at once.
NOTIFY pgrst, 'reload schema';

-- VERIFICATION (expect 6 rows, all true):
--   SELECT relname, relrowsecurity FROM pg_class WHERE relname LIKE 'agro\_nursery\_%' AND relkind = 'r';
