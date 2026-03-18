\set ON_ERROR_STOP on

-- HARD STOP unless explicitly confirmed:
-- run with: psql "$DATABASE_URL" -v CONFIRM_DEV_RESET=YES -f scripts/dev-reset.sql
\if :{?CONFIRM_DEV_RESET}
\else
  \echo 'Refusing to run. Pass -v CONFIRM_DEV_RESET=YES'
  \quit 1
\endif

BEGIN;

-- Extra guardrail: refuse common prod-ish database names (adjust for your world)
DO $do$
DECLARE
  db text := current_database();
BEGIN
  IF db ~* '(prod|production|staging)' THEN
    RAISE EXCEPTION 'Refusing to reset database "%" (looks non-dev).', db;
  END IF;
END
$do$;

-- Reset only application schema. Keep ext schema intact.
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;

-- Recreate default privileges (minimal + sane)
GRANT USAGE ON SCHEMA public TO public;
GRANT CREATE ON SCHEMA public TO public;

-- Ensure extension schema exists (extensions live here)
CREATE SCHEMA IF NOT EXISTS ext;

-- Ensure search_path sane for new connections (best-effort)
DO $do$
BEGIN
  BEGIN
    EXECUTE format('ALTER DATABASE %I SET search_path = public, ext, app', current_database());
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN others THEN
      NULL;
  END;
END
$do$;

COMMIT;

\echo 'Dev reset completed: public schema rebuilt. Now run: pnpm migrate up'
