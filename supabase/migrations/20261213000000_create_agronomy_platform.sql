-- ================================================================
-- ARBRE BIO AFRICA — AGRONOMY DATA PLATFORM (/agronomy/)
-- Migration: 20261213000000_create_agronomy_platform.sql
--
-- Accounts (agronomy_staff) are created by an admin in
-- Admin > Agronomy Access. Every table is closed to the browser: RLS is
-- on with no policy, and anon / authenticated have no privileges. All
-- access goes through /api/agronomy/* with the service role.
--
-- Idempotent: safe to run more than once.
-- ================================================================

-- 1. ACCOUNTS ------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agronomy_staff (
  id                    UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  employee_id           UUID REFERENCES public.career_employees(id) ON DELETE SET NULL,
  full_name             TEXT NOT NULL,
  email                 TEXT NOT NULL UNIQUE,
  -- data_engineer: everything; collector: enters field data; viewer: reads only
  role                  TEXT NOT NULL DEFAULT 'data_engineer' CHECK (role IN ('data_engineer','collector','viewer')),
  active                BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password  BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at         TIMESTAMPTZ,
  created_by            UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS agronomy_staff_employee_id_key
  ON public.agronomy_staff (employee_id) WHERE employee_id IS NOT NULL;

-- 2. PROJECTS > PLOTS > CROP CYCLES --------------------------------
CREATE TABLE IF NOT EXISTS public.agro_projects (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name              TEXT NOT NULL,
  client_name       TEXT,
  country           TEXT NOT NULL DEFAULT 'CI',
  location          TEXT,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('planned','active','paused','completed')),
  start_date        DATE,
  end_date          DATE,
  objective         TEXT,
  admin_project_id  UUID REFERENCES public.admin_projects(id) ON DELETE SET NULL,
  created_by        UUID, updated_by UUID,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS public.agro_plots (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   UUID NOT NULL REFERENCES public.agro_projects(id) ON DELETE RESTRICT,
  code         TEXT NOT NULL,              -- short code used in files and KoboToolbox
  name         TEXT NOT NULL,
  system       TEXT NOT NULL DEFAULT 'open_field' CHECK (system IN ('open_field','greenhouse','soilless')),
  area_m2      DOUBLE PRECISION CHECK (area_m2 > 0),
  boundary     JSONB,                      -- [[lon,lat],…] WGS84, open ring
  lat          DOUBLE PRECISION CHECK (lat BETWEEN -90 AND 90),
  lon          DOUBLE PRECISION CHECK (lon BETWEEN -180 AND 180),
  soil         TEXT,
  irrigation   TEXT CHECK (irrigation IN ('drip','sprinkler','micro','pivot','surface','none')),
  notes        TEXT,
  created_by   UUID, updated_by UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS agro_plots_code_key ON public.agro_plots (upper(code));
CREATE INDEX IF NOT EXISTS agro_plots_project_idx ON public.agro_plots (project_id);

CREATE TABLE IF NOT EXISTS public.agro_cycles (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plot_id          UUID NOT NULL REFERENCES public.agro_plots(id) ON DELETE RESTRICT,
  crop             TEXT NOT NULL,
  variety          TEXT,
  planted_on       DATE NOT NULL,
  ended_on         DATE,
  density_m2       DOUBLE PRECISION CHECK (density_m2 > 0),
  target_yield     DOUBLE PRECISION CHECK (target_yield > 0),   -- t/ha
  notes            TEXT,
  created_by       UUID, updated_by UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ended_on IS NULL OR ended_on >= planted_on)
);
CREATE INDEX IF NOT EXISTS agro_cycles_plot_idx ON public.agro_cycles (plot_id, planted_on DESC);

-- 3. FIELD RECORDS -------------------------------------------------
-- One row per observation. `data` is validated against the protocol of its
-- `type` (src/lib/agronomy/forms.ts); `derived` is calculated by the server.
CREATE TABLE IF NOT EXISTS public.agro_records (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    TEXT NOT NULL UNIQUE,       -- makes offline sync and re-imports idempotent
  type         TEXT NOT NULL,
  project_id   UUID NOT NULL REFERENCES public.agro_projects(id) ON DELETE RESTRICT,
  plot_id      UUID NOT NULL REFERENCES public.agro_plots(id) ON DELETE RESTRICT,
  cycle_id     UUID REFERENCES public.agro_cycles(id) ON DELETE SET NULL,
  recorded_at  TIMESTAMPTZ NOT NULL,
  treatment    TEXT,                       -- trial treatment / block, for comparisons
  data         JSONB NOT NULL DEFAULT '{}'::JSONB,
  derived      JSONB NOT NULL DEFAULT '{}'::JSONB,
  flags        JSONB NOT NULL DEFAULT '[]'::JSONB,
  photos       TEXT[] NOT NULL DEFAULT '{}',
  notes        TEXT,
  source       TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','import','kobo')),
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','valid','rejected')),
  created_by   UUID, updated_by UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agro_records_plot_idx    ON public.agro_records (plot_id, type, recorded_at DESC);
CREATE INDEX IF NOT EXISTS agro_records_project_idx ON public.agro_records (project_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS agro_records_recorded_idx ON public.agro_records (recorded_at DESC);

-- 4. SATELLITE INDICES ---------------------------------------------
CREATE TABLE IF NOT EXISTS public.agro_satellite (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plot_id      UUID NOT NULL REFERENCES public.agro_plots(id) ON DELETE CASCADE,
  scene_id     TEXT NOT NULL,
  acquired_at  TIMESTAMPTZ NOT NULL,
  clear_pct    DOUBLE PRECISION NOT NULL,
  stats        JSONB NOT NULL,             -- { ndvi, ndre, ndmi } summaries
  grid         JSONB NOT NULL,             -- { zone, north, x0, y0, pixel, cols, rows, ndvi[], ndre[], ndmi[] }
  created_by   UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plot_id, scene_id)
);

-- Maps imported from GIS files use the same table: scene_id starts with
-- 'import:', stats and grid then hold one layer named `custom`.

-- 4b. IMPORTED FILES (QGIS, DXF, drone images…) ---------------------
CREATE TABLE IF NOT EXISTS public.agro_files (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   UUID NOT NULL REFERENCES public.agro_projects(id) ON DELETE RESTRICT,
  name         TEXT NOT NULL,
  path         TEXT NOT NULL UNIQUE,       -- private bucket agronomy-files
  size_bytes   BIGINT NOT NULL CHECK (size_bytes > 0),
  summary      TEXT,                       -- what was read in it
  ready        BOOLEAN NOT NULL DEFAULT FALSE, -- set once the upload is checked
  created_by   UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agro_files_project_idx ON public.agro_files (project_id, created_at DESC);

-- 5. PHOTO DIAGNOSES -----------------------------------------------
CREATE TABLE IF NOT EXISTS public.agro_diagnoses (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    UUID REFERENCES public.agro_projects(id) ON DELETE SET NULL,
  plot_id       UUID REFERENCES public.agro_plots(id) ON DELETE SET NULL,
  crop          TEXT NOT NULL,
  symptoms      TEXT,
  photos        TEXT[] NOT NULL,
  result        JSONB NOT NULL,
  model         TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','corrected','rejected')),
  final_diagnosis TEXT,
  review_notes  TEXT,
  reviewed_by   UUID, reviewed_at TIMESTAMPTZ,
  created_by    UUID, updated_by UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agro_diagnoses_created_idx ON public.agro_diagnoses (created_at DESC);

-- 6. IRRIGATION / SITE DESIGNS -------------------------------------
CREATE TABLE IF NOT EXISTS public.agro_designs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   UUID NOT NULL REFERENCES public.agro_projects(id) ON DELETE RESTRICT,
  plot_id      UUID REFERENCES public.agro_plots(id) ON DELETE SET NULL,
  name         TEXT NOT NULL,
  inputs       JSONB NOT NULL DEFAULT '{}'::JSONB,
  shapes       JSONB NOT NULL DEFAULT '[]'::JSONB,   -- pumps, tanks, mains, greenhouses…
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
  created_by   UUID, updated_by UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. RECOMMENDATIONS -----------------------------------------------
CREATE TABLE IF NOT EXISTS public.agro_recommendations (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   UUID NOT NULL REFERENCES public.agro_projects(id) ON DELETE RESTRICT,
  plot_id      UUID REFERENCES public.agro_plots(id) ON DELETE SET NULL,
  category     TEXT NOT NULL CHECK (category IN ('irrigation','nutrition','climate','health','yield','other')),
  priority     TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
  title        TEXT NOT NULL,
  body         TEXT,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','done','dismissed')),
  due_on       DATE,
  outcome      TEXT,
  created_by   UUID, updated_by UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agro_recommendations_project_idx ON public.agro_recommendations (project_id, created_at DESC);

-- 8. HISTORY: the previous version of anything edited or deleted ---
CREATE TABLE IF NOT EXISTS public.agro_history (
  id          BIGSERIAL PRIMARY KEY,
  at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  table_name  TEXT NOT NULL,
  row_id      UUID NOT NULL,
  operation   TEXT NOT NULL,
  changed_by  UUID,
  old_row     JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS agro_history_row_idx ON public.agro_history (row_id, at DESC);

CREATE OR REPLACE FUNCTION public.agro_keep_history()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    INSERT INTO agro_history (table_name, row_id, operation, changed_by, old_row)
    VALUES (TG_TABLE_NAME, OLD.id, TG_OP, NEW.updated_by, to_jsonb(OLD));
    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;
  INSERT INTO agro_history (table_name, row_id, operation, changed_by, old_row)
  VALUES (TG_TABLE_NAME, OLD.id, TG_OP, NULL, to_jsonb(OLD));
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.agro_keep_history() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['agro_projects','agro_plots','agro_cycles','agro_records','agro_diagnoses','agro_designs','agro_recommendations'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_history ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_history BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.agro_keep_history()', t, t);
  END LOOP;
  -- 9. LOCK EVERY TABLE
  FOREACH t IN ARRAY ARRAY['agronomy_staff','agro_projects','agro_plots','agro_cycles','agro_records','agro_satellite','agro_files','agro_diagnoses','agro_designs','agro_recommendations','agro_history'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE public.agro_history_id_seq FROM anon, authenticated;
GRANT ALL ON SEQUENCE public.agro_history_id_seq TO service_role;

DROP TRIGGER IF EXISTS trg_agronomy_staff_updated_at ON public.agronomy_staff;
CREATE TRIGGER trg_agronomy_staff_updated_at BEFORE UPDATE ON public.agronomy_staff
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 10. ACTIVITY LOG accepts the new portal --------------------------
ALTER TABLE public.activity_log DROP CONSTRAINT IF EXISTS activity_log_portal_check;
ALTER TABLE public.activity_log ADD CONSTRAINT activity_log_portal_check
  CHECK (portal IN ('admin','hr','terrain','sales','agronomy','system'));

-- 11. PRIVATE PHOTO BUCKET (read through short-lived signed links) -
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('agronomy-media', 'agronomy-media', FALSE, 5242880, ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO UPDATE SET public = FALSE;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('agronomy-files', 'agronomy-files', FALSE, 52428800)
ON CONFLICT (id) DO UPDATE SET public = FALSE;

-- VERIFICATION (expect 11 rows, all true):
--   SELECT relname, relrowsecurity FROM pg_class
--    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND (relname LIKE 'agro\_%' OR relname = 'agronomy_staff');
