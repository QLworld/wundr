import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

/**
 * 20260217000700_extensions_and_useful_indexes
 *
 * Goals:
 * - Install core extensions into a dedicated schema: ext
 * - Add safe, high-signal indexes for the current schema
 * - Enable pg_stat_statements (best-effort; won't fail in managed DBs)
 *
 * Notes:
 * - Avoids NOISY/RISKY habits:
 *   - No forced IMMUTABLE wrappers around unaccent()
 *   - No hard dependency on ALTER SYSTEM / shared_preload_libraries
 * - Does NOT create expression indexes using unaccent(lower(...)) because unaccent is STABLE.
 *   If you want normalized search, add *_search columns + triggers in a later migration.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  // Extensions in dedicated schema
  pgm.sql(`
    CREATE SCHEMA IF NOT EXISTS ext;
    SET search_path TO public, ext, app;

    CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA ext;
    CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA ext;

    -- For fuzzy search (trigram), optional but usually worth it for UX search bars.
    CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA ext;

    -- For accent-insensitive normalization (used in queries / triggers; NOT in expression indexes)
    CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA ext;

    -- Operator classes
    CREATE EXTENSION IF NOT EXISTS btree_gin WITH SCHEMA ext;
    CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA ext;

    -- Query stats (requires shared_preload_libraries + restart to actually collect)
    CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA ext;
  `);

  // Best-effort config for pg_stat_statements (won't break migrations on hosted DBs)
  pgm.sql(`
    DO $do$
    DECLARE
      cur text;
      nxt text;
    BEGIN
      -- Try to add pg_stat_statements to shared_preload_libraries (self-hosted only).
      -- This requires superuser + restart; ignore errors silently.
      BEGIN
        cur := current_setting('shared_preload_libraries', true);

        IF cur IS NULL OR length(trim(cur)) = 0 THEN
          nxt := 'pg_stat_statements';
        ELSIF position('pg_stat_statements' in cur) = 0 THEN
          nxt := cur || ',pg_stat_statements';
        ELSE
          nxt := cur;
        END IF;

        IF nxt IS DISTINCT FROM cur THEN
          EXECUTE 'ALTER SYSTEM SET shared_preload_libraries = ' || quote_literal(nxt);
        END IF;
      EXCEPTION
        WHEN insufficient_privilege THEN NULL;
        WHEN others THEN NULL;
      END;

      -- These are database-level settings and often permitted even when ALTER SYSTEM isn't.
      BEGIN
        EXECUTE format('ALTER DATABASE %I SET pg_stat_statements.track = %L', current_database(), 'all');
        EXECUTE format('ALTER DATABASE %I SET pg_stat_statements.max = %L', current_database(), '10000');
        EXECUTE format('ALTER DATABASE %I SET pg_stat_statements.save = %L', current_database(), 'on');
      EXCEPTION
        WHEN insufficient_privilege THEN NULL;
        WHEN others THEN NULL;
      END;

      -- Ensure predictable search_path for app sessions (best-effort)
      BEGIN
        EXECUTE format('ALTER DATABASE %I SET search_path = public, ext, app', current_database());
      EXCEPTION
        WHEN insufficient_privilege THEN NULL;
        WHEN others THEN NULL;
      END;
    END
    $do$;
  `);

  // Useful indexes (safe defaults; do NOT re-add illegal unaccent expression indexes)
  pgm.sql(`
    -- tenant_memberships
    CREATE INDEX IF NOT EXISTS idx_tenant_memberships_user
      ON public.tenant_memberships (user_id);

    CREATE INDEX IF NOT EXISTS idx_tenant_memberships_tenant_role
      ON public.tenant_memberships (tenant_id, role);

    -- media_assets
    CREATE INDEX IF NOT EXISTS idx_media_assets_tenant_time
      ON public.media_assets (tenant_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_media_assets_owner_time
      ON public.media_assets (tenant_id, owner_user_id, created_at DESC);

    -- events
    CREATE INDEX IF NOT EXISTS idx_events_tenant_start
      ON public.events (tenant_id, start_at DESC);

    -- optional fuzzy search (plain column trigram is legal)
    CREATE INDEX IF NOT EXISTS idx_events_title_trgm
      ON public.events USING GIN (title gin_trgm_ops);

    -- event_ticket_types
    CREATE INDEX IF NOT EXISTS idx_event_ticket_types_event
      ON public.event_ticket_types (tenant_id, event_id);

    -- event_attendees
    CREATE INDEX IF NOT EXISTS idx_event_attendees_event
      ON public.event_attendees (tenant_id, event_id);

    CREATE INDEX IF NOT EXISTS idx_event_attendees_user_time
      ON public.event_attendees (tenant_id, user_id, created_at DESC);

    -- orders
    CREATE INDEX IF NOT EXISTS idx_orders_buyer_time
      ON public.orders (tenant_id, buyer_user_id, created_at DESC);

    CREATE UNIQUE INDEX IF NOT EXISTS uidx_orders_stripe_session
      ON public.orders (stripe_checkout_session_id)
      WHERE stripe_checkout_session_id IS NOT NULL;

    -- order_items
    CREATE INDEX IF NOT EXISTS idx_order_items_order
      ON public.order_items (tenant_id, order_id);

    -- courses
    CREATE INDEX IF NOT EXISTS idx_courses_tenant_status_time
      ON public.courses (tenant_id, status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_courses_teacher_time
      ON public.courses (tenant_id, teacher_user_id, created_at DESC)
      WHERE teacher_user_id IS NOT NULL;

    -- optional fuzzy search
    CREATE INDEX IF NOT EXISTS idx_courses_title_trgm
      ON public.courses USING GIN (title gin_trgm_ops);

    -- course_lessons
    CREATE INDEX IF NOT EXISTS idx_course_lessons_course_sort
      ON public.course_lessons (tenant_id, course_id, sort_order);

    -- course_enrollments
    CREATE INDEX IF NOT EXISTS idx_course_enrollments_user_time
      ON public.course_enrollments (tenant_id, user_id, enrolled_at DESC);

    -- course_progress
    CREATE INDEX IF NOT EXISTS idx_course_progress_user_course
      ON public.course_progress (tenant_id, user_id, course_id);

    -- conversations
    CREATE INDEX IF NOT EXISTS idx_conversations_last_message
      ON public.conversations (tenant_id, last_message_at DESC);

    -- conversation_members
    CREATE INDEX IF NOT EXISTS idx_conversation_members_user
      ON public.conversation_members (tenant_id, user_id);

    -- messages
    CREATE INDEX IF NOT EXISTS idx_messages_convo_time
      ON public.messages (tenant_id, conversation_id, created_at DESC);

    -- adventure_logs
    CREATE INDEX IF NOT EXISTS idx_adventure_logs_user_time
      ON public.adventure_logs (tenant_id, user_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_adventure_logs_tags
      ON public.adventure_logs USING GIN (tags);

    -- adventure_log_media
    CREATE INDEX IF NOT EXISTS idx_adventure_log_media_log
      ON public.adventure_log_media (tenant_id, adventure_log_id);

    -- vendor_profiles
    CREATE INDEX IF NOT EXISTS idx_vendor_profiles_tenant_user
      ON public.vendor_profiles (tenant_id, user_id);

    -- optional fuzzy search
    CREATE INDEX IF NOT EXISTS idx_vendor_profiles_display_trgm
      ON public.vendor_profiles USING GIN (display_name gin_trgm_ops);

    -- user_profiles (optional fuzzy search)
    CREATE INDEX IF NOT EXISTS idx_user_profiles_display_trgm
      ON public.user_profiles USING GIN (display_name gin_trgm_ops);

    -- marketplace_items
    CREATE INDEX IF NOT EXISTS idx_marketplace_items_status_time
      ON public.marketplace_items (tenant_id, status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_marketplace_items_tags
      ON public.marketplace_items USING GIN (tags);

    -- optional fuzzy search
    CREATE INDEX IF NOT EXISTS idx_marketplace_items_title_trgm
      ON public.marketplace_items USING GIN (title gin_trgm_ops);

    -- marketplace_item_media
    CREATE INDEX IF NOT EXISTS idx_marketplace_item_media_item_sort
      ON public.marketplace_item_media (tenant_id, marketplace_item_id, sort_order);

    -- marketplace_reviews
    CREATE INDEX IF NOT EXISTS idx_marketplace_reviews_item_time
      ON public.marketplace_reviews (tenant_id, marketplace_item_id, created_at DESC);

    -- lessons (if present)
    DO $do$
    BEGIN
      IF to_regclass('public.lessons') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_lessons_tenant_time ON public.lessons (tenant_id, created_at DESC)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_lessons_tenant_type ON public.lessons (tenant_id, content_type)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_lessons_tags ON public.lessons USING GIN (tags)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_lessons_title_trgm ON public.lessons USING GIN (title gin_trgm_ops)';
      END IF;
    END
    $do$;
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    -- lessons (optional)
    DROP INDEX IF EXISTS public.idx_lessons_title_trgm;
    DROP INDEX IF EXISTS public.idx_lessons_tags;
    DROP INDEX IF EXISTS public.idx_lessons_tenant_type;
    DROP INDEX IF EXISTS public.idx_lessons_tenant_time;

    -- marketplace
    DROP INDEX IF EXISTS public.idx_marketplace_reviews_item_time;
    DROP INDEX IF EXISTS public.idx_marketplace_item_media_item_sort;
    DROP INDEX IF EXISTS public.idx_marketplace_items_title_trgm;
    DROP INDEX IF EXISTS public.idx_marketplace_items_tags;
    DROP INDEX IF EXISTS public.idx_marketplace_items_status_time;

    -- profiles
    DROP INDEX IF EXISTS public.idx_user_profiles_display_trgm;
    DROP INDEX IF EXISTS public.idx_vendor_profiles_display_trgm;
    DROP INDEX IF EXISTS public.idx_vendor_profiles_tenant_user;

    -- adventure
    DROP INDEX IF EXISTS public.idx_adventure_log_media_log;
    DROP INDEX IF EXISTS public.idx_adventure_logs_tags;
    DROP INDEX IF EXISTS public.idx_adventure_logs_user_time;

    -- messaging
    DROP INDEX IF EXISTS public.idx_messages_convo_time;
    DROP INDEX IF EXISTS public.idx_conversation_members_user;
    DROP INDEX IF EXISTS public.idx_conversations_last_message;

    -- learning/courses
    DROP INDEX IF EXISTS public.idx_course_progress_user_course;
    DROP INDEX IF EXISTS public.idx_course_enrollments_user_time;
    DROP INDEX IF EXISTS public.idx_course_lessons_course_sort;
    DROP INDEX IF EXISTS public.idx_courses_title_trgm;
    DROP INDEX IF EXISTS public.idx_courses_teacher_time;
    DROP INDEX IF EXISTS public.idx_courses_tenant_status_time;

    -- orders
    DROP INDEX IF EXISTS public.idx_order_items_order;
    DROP INDEX IF EXISTS public.uidx_orders_stripe_session;
    DROP INDEX IF EXISTS public.idx_orders_buyer_time;

    -- events
    DROP INDEX IF EXISTS public.idx_event_attendees_user_time;
    DROP INDEX IF EXISTS public.idx_event_attendees_event;
    DROP INDEX IF EXISTS public.idx_event_ticket_types_event;
    DROP INDEX IF EXISTS public.idx_events_title_trgm;
    DROP INDEX IF EXISTS public.idx_events_tenant_start;

    -- media
    DROP INDEX IF EXISTS public.idx_media_assets_owner_time;
    DROP INDEX IF EXISTS public.idx_media_assets_tenant_time;

    -- memberships
    DROP INDEX IF EXISTS public.idx_tenant_memberships_tenant_role;
    DROP INDEX IF EXISTS public.idx_tenant_memberships_user;

    -- Extensions are generally not dropped in down migrations in shared environments.
    -- If you truly want to drop them for local dev only, do it in a separate script.
  `);
}
