-- ================================================================
-- ARBRE BIO AFRICA — AGRONOMY: PLANTING AND PRODUCTION TRACKING
-- Migration: 20261214000000_create_agronomy_planting.sql
-- Needs 20261213000000_create_agronomy_platform.sql first.
--
-- Same rules as the rest of the platform: RLS on, no policy, no right
-- for anon / authenticated; access only through /api/agronomy/*.
-- Adds one column and four tables. Deletes nothing. Safe to run again.
-- ================================================================

-- 1. PLANTING PLAN of a crop cycle (src/lib/agronomy/planting.ts) --
ALTER TABLE public.agro_cycles ADD COLUMN IF NOT EXISTS plan JSONB;

-- 2. PRODUCT REGISTER: fertilizers and crop protection, as labelled -
CREATE TABLE IF NOT EXISTS public.agro_products (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name              TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('fertilizer','phyto','biocontrol','biostimulant','amendment','other')),
  unit              TEXT NOT NULL CHECK (unit IN ('kg','L')),
  density           DOUBLE PRECISION CHECK (density > 0),   -- kg/L, for liquid fertilizers
  n                 DOUBLE PRECISION, p2o5 DOUBLE PRECISION, k2o DOUBLE PRECISION, cao DOUBLE PRECISION, mgo DOUBLE PRECISION, -- % by weight
  active            TEXT,
  moa_group         TEXT,                                   -- FRAC / IRAC / HRAC code
  registration      TEXT,                                   -- national registration number
  crops             TEXT[] NOT NULL DEFAULT '{}',           -- crops named on the label
  targets           TEXT,
  dose_min          DOUBLE PRECISION CHECK (dose_min > 0),
  dose_max          DOUBLE PRECISION CHECK (dose_max > 0),
  dose_unit         TEXT,
  spray_l_ha        DOUBLE PRECISION,
  phi_days          INTEGER,                                -- pre-harvest interval
  reentry_h         DOUBLE PRECISION,
  max_applications  INTEGER,
  min_interval_days INTEGER,
  price             DOUBLE PRECISION,                       -- per kg or L
  label_checked     BOOLEAN NOT NULL DEFAULT FALSE,         -- an engineer compared the sheet with the label
  active_status     BOOLEAN NOT NULL DEFAULT TRUE,
  notes             TEXT,
  created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (dose_min IS NULL OR dose_max IS NULL OR dose_max >= dose_min)
);
CREATE UNIQUE INDEX IF NOT EXISTS agro_products_name_key ON public.agro_products (lower(name));

-- 3. STOCK MOVEMENTS (what is used comes from agro_tasks) -----------
CREATE TABLE IF NOT EXISTS public.agro_stock (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  UUID NOT NULL REFERENCES public.agro_products(id) ON DELETE RESTRICT,
  project_id  UUID NOT NULL REFERENCES public.agro_projects(id) ON DELETE RESTRICT,
  moved_on    DATE NOT NULL,
  quantity    DOUBLE PRECISION NOT NULL CHECK (quantity <> 0),   -- in the product's unit; negative = out
  reason      TEXT NOT NULL CHECK (reason IN ('purchase','transfer','loss','correction')),
  unit_price  DOUBLE PRECISION,
  lot         TEXT, expires_on DATE, supplier TEXT, notes TEXT,
  created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agro_stock_project_idx ON public.agro_stock (project_id, product_id);

-- 4. DAILY PLANT CHECKS: photos, measures and the AI assessment ----
CREATE TABLE IF NOT EXISTS public.agro_checkins (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     TEXT NOT NULL UNIQUE,
  project_id    UUID NOT NULL REFERENCES public.agro_projects(id) ON DELETE RESTRICT,
  plot_id       UUID NOT NULL REFERENCES public.agro_plots(id) ON DELETE RESTRICT,
  cycle_id      UUID NOT NULL REFERENCES public.agro_cycles(id) ON DELETE RESTRICT,
  day           DATE NOT NULL,
  photos        TEXT[] NOT NULL DEFAULT '{}',
  measures      JSONB NOT NULL DEFAULT '{}'::JSONB,
  notes         TEXT,
  needs         JSONB,                     -- water and nutrient needs used for the assessment
  result        JSONB,                     -- validated AI answer
  blocked       JSONB NOT NULL DEFAULT '[]'::JSONB, -- proposals refused by the checks, and why
  model         TEXT,
  status        TEXT NOT NULL DEFAULT 'saved' CHECK (status IN ('saved','assessed','confirmed','corrected')),
  engineer_view TEXT, reviewed_by UUID, reviewed_at TIMESTAMPTZ,
  created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agro_checkins_cycle_idx ON public.agro_checkins (cycle_id, day DESC);

-- 5. TASKS: what to do, the exact quantity, and what was done -------
CREATE TABLE IF NOT EXISTS public.agro_tasks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    UUID NOT NULL REFERENCES public.agro_projects(id) ON DELETE RESTRICT,
  plot_id       UUID NOT NULL REFERENCES public.agro_plots(id) ON DELETE RESTRICT,
  cycle_id      UUID NOT NULL REFERENCES public.agro_cycles(id) ON DELETE RESTRICT,
  checkin_id    UUID REFERENCES public.agro_checkins(id) ON DELETE SET NULL,
  key           TEXT NOT NULL,             -- one task per subject and day
  due_on        DATE NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('irrigation','fertilization','treatment','action')),
  source        TEXT NOT NULL CHECK (source IN ('plan','ai','manual')),
  status        TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','done','skipped')),
  title         TEXT NOT NULL,
  reason        TEXT,
  product_id    UUID REFERENCES public.agro_products(id) ON DELETE RESTRICT,
  target        TEXT,
  dose          DOUBLE PRECISION, dose_unit TEXT, spray_l_ha DOUBLE PRECISION,
  quantity      DOUBLE PRECISION, unit TEXT, -- for the whole plot
  details       JSONB NOT NULL DEFAULT '{}'::JSONB,
  warnings      JSONB NOT NULL DEFAULT '[]'::JSONB,
  done_on       DATE, done_quantity DOUBLE PRECISION, done_notes TEXT, done_by UUID,
  approved_by   UUID, approved_at TIMESTAMPTZ,
  created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (cycle_id, key)
);
CREATE INDEX IF NOT EXISTS agro_tasks_cycle_idx ON public.agro_tasks (cycle_id, due_on DESC);
CREATE INDEX IF NOT EXISTS agro_tasks_product_idx ON public.agro_tasks (project_id, product_id) WHERE status = 'done';

-- 6. HISTORY AND ACCESS --------------------------------------------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['agro_products','agro_stock','agro_checkins','agro_tasks'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_history ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_history BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.agro_keep_history()', t, t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- Makes the new column and tables visible to the API at once.
NOTIFY pgrst, 'reload schema';

-- VERIFICATION (expect 4 rows, all true):
--   SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('agro_products','agro_stock','agro_checkins','agro_tasks');
