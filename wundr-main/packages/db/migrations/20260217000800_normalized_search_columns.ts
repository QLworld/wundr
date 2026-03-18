import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

/**
 * 20260217000800_normalized_search_columns
 *
 * Fix for: "functions in index expression must be marked IMMUTABLE"
 * because ext.unaccent() is STABLE, so it cannot appear in an expression index.
 *
 * Approach:
 * - Add *_search columns (stored text) that hold normalized values:
 *     ext.unaccent(lower(original))
 * - Keep these updated via triggers (because generated columns also require IMMUTABLE).
 * - Add GIN trigram indexes on the *_search columns.
 *
 * Query contract (app-side):
 * - Always normalize inputs with ext.unaccent(lower($1))
 * - Compare against *_search columns (LIKE/ILIKE or %...% + pg_trgm)
 */

const SQL = `
  -- 1) Add search columns (idempotent)
  ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS title_search text;

  ALTER TABLE public.courses
    ADD COLUMN IF NOT EXISTS title_search text;

  ALTER TABLE public.marketplace_items
    ADD COLUMN IF NOT EXISTS title_search text;

  ALTER TABLE public.vendor_profiles
    ADD COLUMN IF NOT EXISTS display_name_search text;

  ALTER TABLE public.user_profiles
    ADD COLUMN IF NOT EXISTS display_name_search text;

  -- Lessons is optional
  DO $do$
  BEGIN
    IF to_regclass('public.lessons') IS NOT NULL THEN
      EXECUTE 'ALTER TABLE public.lessons ADD COLUMN IF NOT EXISTS title_search text';
    END IF;
  END
  $do$;

  -- 2) Backfill search columns
  UPDATE public.events
    SET title_search = ext.unaccent(lower(title))
    WHERE title_search IS NULL;

  UPDATE public.courses
    SET title_search = ext.unaccent(lower(title))
    WHERE title_search IS NULL;

  UPDATE public.marketplace_items
    SET title_search = ext.unaccent(lower(title))
    WHERE title_search IS NULL;

  UPDATE public.vendor_profiles
    SET display_name_search = ext.unaccent(lower(display_name))
    WHERE display_name_search IS NULL;

  UPDATE public.user_profiles
    SET display_name_search = ext.unaccent(lower(display_name))
    WHERE display_name_search IS NULL;

  DO $do$
  BEGIN
    IF to_regclass('public.lessons') IS NOT NULL THEN
      EXECUTE $q$
        UPDATE public.lessons
          SET title_search = ext.unaccent(lower(title))
          WHERE title_search IS NULL
      $q$;
    END IF;
  END
  $do$;

  -- 3) Trigger functions (STABLE is fine for triggers)
  CREATE OR REPLACE FUNCTION public.set_events_title_search()
  RETURNS trigger
  LANGUAGE plpgsql
  AS $fn$
  BEGIN
    NEW.title_search := ext.unaccent(lower(NEW.title));
    RETURN NEW;
  END
  $fn$;

  CREATE OR REPLACE FUNCTION public.set_courses_title_search()
  RETURNS trigger
  LANGUAGE plpgsql
  AS $fn$
  BEGIN
    NEW.title_search := ext.unaccent(lower(NEW.title));
    RETURN NEW;
  END
  $fn$;

  CREATE OR REPLACE FUNCTION public.set_marketplace_items_title_search()
  RETURNS trigger
  LANGUAGE plpgsql
  AS $fn$
  BEGIN
    NEW.title_search := ext.unaccent(lower(NEW.title));
    RETURN NEW;
  END
  $fn$;

  CREATE OR REPLACE FUNCTION public.set_vendor_profiles_display_name_search()
  RETURNS trigger
  LANGUAGE plpgsql
  AS $fn$
  BEGIN
    NEW.display_name_search := ext.unaccent(lower(NEW.display_name));
    RETURN NEW;
  END
  $fn$;

  CREATE OR REPLACE FUNCTION public.set_user_profiles_display_name_search()
  RETURNS trigger
  LANGUAGE plpgsql
  AS $fn$
  BEGIN
    NEW.display_name_search := ext.unaccent(lower(NEW.display_name));
    RETURN NEW;
  END
  $fn$;

  -- Optional lessons function
  DO $do$
  BEGIN
    IF to_regclass('public.lessons') IS NOT NULL THEN
      EXECUTE $q$
        CREATE OR REPLACE FUNCTION public.set_lessons_title_search()
        RETURNS trigger
        LANGUAGE plpgsql
        AS $fn$
        BEGIN
          NEW.title_search := ext.unaccent(lower(NEW.title));
          RETURN NEW;
        END
        $fn$;
      $q$;
    END IF;
  END
  $do$;

  -- 4) Attach triggers (idempotent via drop+create)
  DROP TRIGGER IF EXISTS trg_events_title_search ON public.events;
  CREATE TRIGGER trg_events_title_search
    BEFORE INSERT OR UPDATE OF title
    ON public.events
    FOR EACH ROW
    EXECUTE FUNCTION public.set_events_title_search();

  DROP TRIGGER IF EXISTS trg_courses_title_search ON public.courses;
  CREATE TRIGGER trg_courses_title_search
    BEFORE INSERT OR UPDATE OF title
    ON public.courses
    FOR EACH ROW
    EXECUTE FUNCTION public.set_courses_title_search();

  DROP TRIGGER IF EXISTS trg_marketplace_items_title_search ON public.marketplace_items;
  CREATE TRIGGER trg_marketplace_items_title_search
    BEFORE INSERT OR UPDATE OF title
    ON public.marketplace_items
    FOR EACH ROW
    EXECUTE FUNCTION public.set_marketplace_items_title_search();

  DROP TRIGGER IF EXISTS trg_vendor_profiles_display_name_search ON public.vendor_profiles;
  CREATE TRIGGER trg_vendor_profiles_display_name_search
    BEFORE INSERT OR UPDATE OF display_name
    ON public.vendor_profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.set_vendor_profiles_display_name_search();

  DROP TRIGGER IF EXISTS trg_user_profiles_display_name_search ON public.user_profiles;
  CREATE TRIGGER trg_user_profiles_display_name_search
    BEFORE INSERT OR UPDATE OF display_name
    ON public.user_profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.set_user_profiles_display_name_search();

  DO $do$
  BEGIN
    IF to_regclass('public.lessons') IS NOT NULL THEN
      EXECUTE 'DROP TRIGGER IF EXISTS trg_lessons_title_search ON public.lessons';
      EXECUTE $q$
        CREATE TRIGGER trg_lessons_title_search
          BEFORE INSERT OR UPDATE OF title
          ON public.lessons
          FOR EACH ROW
          EXECUTE FUNCTION public.set_lessons_title_search()
      $q$;
    END IF;
  END
  $do$;

  -- 5) Indexes (NOW legal, because they’re on plain columns)
  CREATE INDEX IF NOT EXISTS idx_events_title_search_trgm
    ON public.events
    USING GIN (title_search gin_trgm_ops);

  CREATE INDEX IF NOT EXISTS idx_courses_title_search_trgm
    ON public.courses
    USING GIN (title_search gin_trgm_ops);

  CREATE INDEX IF NOT EXISTS idx_marketplace_items_title_search_trgm
    ON public.marketplace_items
    USING GIN (title_search gin_trgm_ops);

  CREATE INDEX IF NOT EXISTS idx_vendor_profiles_display_name_search_trgm
    ON public.vendor_profiles
    USING GIN (display_name_search gin_trgm_ops);

  CREATE INDEX IF NOT EXISTS idx_user_profiles_display_name_search_trgm
    ON public.user_profiles
    USING GIN (display_name_search gin_trgm_ops);

  DO $do$
  BEGIN
    IF to_regclass('public.lessons') IS NOT NULL THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_lessons_title_search_trgm ON public.lessons USING GIN (title_search gin_trgm_ops)';
    END IF;
  END
  $do$;
`;

export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`SET search_path TO public, ext, app;`);
  pgm.sql(SQL);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    -- Drop indexes
    DROP INDEX IF EXISTS public.idx_lessons_title_search_trgm;
    DROP INDEX IF EXISTS public.idx_user_profiles_display_name_search_trgm;
    DROP INDEX IF EXISTS public.idx_vendor_profiles_display_name_search_trgm;
    DROP INDEX IF EXISTS public.idx_marketplace_items_title_search_trgm;
    DROP INDEX IF EXISTS public.idx_courses_title_search_trgm;
    DROP INDEX IF EXISTS public.idx_events_title_search_trgm;

    -- Drop triggers
    DROP TRIGGER IF EXISTS trg_lessons_title_search ON public.lessons;
    DROP TRIGGER IF EXISTS trg_user_profiles_display_name_search ON public.user_profiles;
    DROP TRIGGER IF EXISTS trg_vendor_profiles_display_name_search ON public.vendor_profiles;
    DROP TRIGGER IF EXISTS trg_marketplace_items_title_search ON public.marketplace_items;
    DROP TRIGGER IF EXISTS trg_courses_title_search ON public.courses;
    DROP TRIGGER IF EXISTS trg_events_title_search ON public.events;

    -- Drop functions
    DROP FUNCTION IF EXISTS public.set_lessons_title_search();
    DROP FUNCTION IF EXISTS public.set_user_profiles_display_name_search();
    DROP FUNCTION IF EXISTS public.set_vendor_profiles_display_name_search();
    DROP FUNCTION IF EXISTS public.set_marketplace_items_title_search();
    DROP FUNCTION IF EXISTS public.set_courses_title_search();
    DROP FUNCTION IF EXISTS public.set_events_title_search();

    -- Drop columns
    ALTER TABLE public.user_profiles DROP COLUMN IF EXISTS display_name_search;
    ALTER TABLE public.vendor_profiles DROP COLUMN IF EXISTS display_name_search;
    ALTER TABLE public.marketplace_items DROP COLUMN IF EXISTS title_search;
    ALTER TABLE public.courses DROP COLUMN IF EXISTS title_search;
    ALTER TABLE public.events DROP COLUMN IF EXISTS title_search;

    DO $do$
    BEGIN
      IF to_regclass('public.lessons') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.lessons DROP COLUMN IF EXISTS title_search';
      END IF;
    END
    $do$;
  `);
}
