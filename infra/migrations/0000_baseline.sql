-- 0000_baseline — repaired migration history (2026-11-29).
--
-- This baseline describes the schema that already existed on Neon (production and
-- utkarsh-dev) before Drizzle tracked any migrations there. It was generated with
-- `drizzle-kit generate` from lib/db/schema.ts at commit fe8d0de and checked against
-- the live utkarsh-dev schema (columns, defaults, constraints, enums).
--
-- It is guarded so it is safe on every database:
--   * empty database          -> creates the full original schema
--   * existing HMO database   -> verifies all five tables exist and changes nothing
--   * partially created DB    -> raises an error instead of guessing
--
-- Replaces the lost 0000_brave_klaw.sql and the untracked 010_events_waitlisting_config.sql
-- (both kept for reference in infra/migrations/legacy/).
DO $baseline$
DECLARE
  existing int;
BEGIN
  SELECT count(*) INTO existing
  FROM pg_tables
  WHERE schemaname = 'public'
    AND tablename IN ('users', 'events', 'event_allowlist', 'tickets', 'waitlist');

  IF existing = 5 THEN
    RAISE NOTICE '0000_baseline: existing HMO schema detected, nothing to do';
    RETURN;
  ELSIF existing > 0 THEN
    RAISE EXCEPTION '0000_baseline: found % of 5 baseline tables; refusing to continue. Inspect the database manually.', existing;
  END IF;

    CREATE TYPE "public"."booking_status" AS ENUM('confirmed', 'pending', 'cancelled');
    CREATE TYPE "public"."entry_status" AS ENUM('not_entered', 'admitted');
    CREATE TABLE "event_allowlist" (
    	"event_id" uuid NOT NULL,
    	"user_id" uuid NOT NULL,
    	"ticket_price" integer NOT NULL,
    	"payment_mode" varchar(20) NOT NULL,
    	"booking_status" varchar(20) DEFAULT 'invited' NOT NULL,
    	CONSTRAINT "event_allowlist_event_id_user_id_pk" PRIMARY KEY("event_id","user_id")
    );
    CREATE TABLE "events" (
    	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    	"title" varchar(200) NOT NULL,
    	"description" text,
    	"event_date" timestamp with time zone NOT NULL,
    	"venue" varchar(200),
    	"background_image_url" text,
    	"youtube_url" text,
    	"razorpay_item_id" varchar(100),
    	"location" varchar(200),
    	"time_display" varchar(50),
    	"is_ticketing_closed" boolean DEFAULT false NOT NULL,
    	"is_upcoming" boolean DEFAULT false NOT NULL,
    	"waitlisting_enabled" boolean DEFAULT true NOT NULL,
    	"default_ticket_price" integer DEFAULT 175000 NOT NULL,
    	"capacity" integer,
    	"maps_url" text,
    	"greeting_image_url" text,
    	"checkout_image_url" text,
    	"confirmation_image_url" text,
    	"ticket_visual_url" text,
    	"pricing_info" text,
    	"created_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE TABLE "tickets" (
    	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    	"event_id" uuid NOT NULL,
    	"user_id" uuid NOT NULL,
    	"booking_status" "booking_status" NOT NULL,
    	"razorpay_order_id" varchar(100),
    	"razorpay_payment_id" varchar(100),
    	"qr_code_token" text,
    	"entry_status" "entry_status" DEFAULT 'not_entered' NOT NULL,
    	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
    	CONSTRAINT "tickets_qr_code_token_unique" UNIQUE("qr_code_token")
    );
    CREATE TABLE "users" (
    	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    	"email" varchar(150) NOT NULL,
    	"name" varchar(100),
    	"ig_handle" varchar(80),
    	"phone_number" varchar(20),
    	"date_of_birth" date,
    	"is_admin" boolean DEFAULT false NOT NULL,
    	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
    	CONSTRAINT "users_email_unique" UNIQUE("email")
    );
    CREATE TABLE "waitlist" (
    	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    	"event_id" uuid,
    	"name" varchar(100) NOT NULL,
    	"phone_number" varchar(20),
    	"ig_handle" varchar(80),
    	"email" varchar(150),
    	"added_to_event" boolean DEFAULT false NOT NULL,
    	"created_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE "event_allowlist" ADD CONSTRAINT "event_allowlist_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;
    ALTER TABLE "event_allowlist" ADD CONSTRAINT "event_allowlist_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
    ALTER TABLE "waitlist" ADD CONSTRAINT "waitlist_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;
END
$baseline$;
