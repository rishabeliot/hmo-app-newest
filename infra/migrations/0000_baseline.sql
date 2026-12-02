-- 0000_baseline: repaired migration history (2026-12-03).
--
-- Describes the schema that already exists on Neon production (br-misty-silence-aht8lejj)
-- before Drizzle tracked any migrations there: the original five tables plus the customer
-- team's tiered-pricing tables (ticket_stages, ticket_packages, ticket_types, price_matrix).
-- Generated offline with `drizzle-kit generate` from lib/db/schema.ts on branch admin-merge,
-- and checked against production's information_schema / pg_constraint / pg_indexes.
--
-- Guarded so it is safe on every database:
--   * empty database          -> creates the full schema
--   * existing HMO database   -> verifies all nine tables exist and changes nothing
--   * partially created DB    -> raises an error instead of guessing
--
-- Production's hand-made foreign keys use Postgres default names (*_fkey); 0001 renames
-- them to the names below so the database and the Drizzle snapshot match exactly.
--
-- Replaces the lost 0000_brave_klaw.sql and the untracked 010_events_waitlisting_config.sql
-- (kept for reference in infra/migrations/legacy/).

DO $baseline$
DECLARE
  existing int;
BEGIN
  SELECT count(*) INTO existing
  FROM pg_tables
  WHERE schemaname = 'public'
    AND tablename IN ('event_allowlist', 'events', 'price_matrix', 'ticket_packages', 'ticket_stages', 'ticket_types', 'tickets', 'users', 'waitlist');

  IF existing = 9 THEN
    RAISE NOTICE '0000_baseline: existing HMO schema detected, nothing to do';
    RETURN;
  ELSIF existing > 0 THEN
    RAISE EXCEPTION '0000_baseline: found % of 9 baseline tables; refusing to continue. Inspect the database manually.', existing;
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
    CREATE TABLE "price_matrix" (
    	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    	"event_id" uuid NOT NULL,
    	"stage_id" uuid,
    	"package_id" uuid,
    	"type_id" uuid,
    	"price" integer NOT NULL
    );
    CREATE TABLE "ticket_packages" (
    	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    	"event_id" uuid NOT NULL,
    	"name" varchar(100) NOT NULL,
    	"attendee_count" integer DEFAULT 1 NOT NULL,
    	"sort_order" integer DEFAULT 0 NOT NULL,
    	"created_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE TABLE "ticket_stages" (
    	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    	"event_id" uuid NOT NULL,
    	"name" varchar(100) NOT NULL,
    	"description" text,
    	"starts_at" timestamp with time zone NOT NULL,
    	"ends_at" timestamp with time zone NOT NULL,
    	"sort_order" integer DEFAULT 0 NOT NULL,
    	"created_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE TABLE "ticket_types" (
    	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    	"event_id" uuid NOT NULL,
    	"name" varchar(100) NOT NULL,
    	"description" text,
    	"sort_order" integer DEFAULT 0 NOT NULL,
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
    	"package_id" uuid,
    	"type_id" uuid,
    	"stage_id" uuid,
    	"unit_price" integer,
    	"package_purchase_id" uuid,
    	"is_package_purchaser" boolean DEFAULT true NOT NULL,
    	"attendee_name" varchar(100),
    	"attendee_phone" varchar(20),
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
    ALTER TABLE "price_matrix" ADD CONSTRAINT "price_matrix_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
    ALTER TABLE "price_matrix" ADD CONSTRAINT "price_matrix_stage_id_ticket_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."ticket_stages"("id") ON DELETE cascade ON UPDATE no action;
    ALTER TABLE "price_matrix" ADD CONSTRAINT "price_matrix_package_id_ticket_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."ticket_packages"("id") ON DELETE cascade ON UPDATE no action;
    ALTER TABLE "price_matrix" ADD CONSTRAINT "price_matrix_type_id_ticket_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."ticket_types"("id") ON DELETE cascade ON UPDATE no action;
    ALTER TABLE "ticket_packages" ADD CONSTRAINT "ticket_packages_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
    ALTER TABLE "ticket_stages" ADD CONSTRAINT "ticket_stages_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
    ALTER TABLE "ticket_types" ADD CONSTRAINT "ticket_types_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_package_id_ticket_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."ticket_packages"("id") ON DELETE set null ON UPDATE no action;
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_type_id_ticket_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."ticket_types"("id") ON DELETE set null ON UPDATE no action;
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_stage_id_ticket_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."ticket_stages"("id") ON DELETE set null ON UPDATE no action;
    ALTER TABLE "waitlist" ADD CONSTRAINT "waitlist_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;
    CREATE UNIQUE INDEX "price_matrix_combo_idx" ON "price_matrix" USING btree ("event_id",COALESCE("stage_id", '00000000-0000-0000-0000-000000000000'),COALESCE("package_id", '00000000-0000-0000-0000-000000000000'),COALESCE("type_id", '00000000-0000-0000-0000-000000000000'));
    CREATE INDEX "tickets_package_purchase_idx" ON "tickets" USING btree ("package_purchase_id") WHERE "tickets"."package_purchase_id" IS NOT NULL;
END
$baseline$;
