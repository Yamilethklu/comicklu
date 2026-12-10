-- Cumplimiento legal y App Store (guías 1.2, 5.1.1 y 5.1.2): consentimientos, denuncias,
-- bloqueos entre usuarios y suspensiones. Solo tablas nuevas: NO modifica "users" ni otras tablas,
-- así que si el código se despliega antes de aplicar la migración el servidor sigue funcionando
-- (las funciones nuevas se desactivan y se registra un aviso).
-- Aditiva y reversible: ver migrations/rollback/0013_compliance.down.sql
CREATE TABLE IF NOT EXISTS "user_consents" (
  "user_id" varchar PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "terms_version" varchar(20) NOT NULL,
  "terms_accepted_at" timestamp NOT NULL,
  "age_confirmed_at" timestamp NOT NULL,
  "ai_consent_at" timestamp,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_suspensions" (
  "user_id" varchar PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "reason" varchar(500) NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "content_reports" (
  "id" serial PRIMARY KEY,
  "reporter_id" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "target_type" text NOT NULL,
  "target_id" varchar(64) NOT NULL,
  "target_user_id" varchar REFERENCES "users"("id") ON DELETE CASCADE,
  "reason" text NOT NULL,
  "details" varchar(1000) DEFAULT '' NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "resolution" varchar(500),
  "created_at" timestamp DEFAULT now() NOT NULL,
  "resolved_at" timestamp
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "content_reports_unique_idx" ON "content_reports" ("reporter_id", "target_type", "target_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_reports_status_idx" ON "content_reports" ("status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_reports_target_idx" ON "content_reports" ("target_type", "target_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_blocks" (
  "id" serial PRIMARY KEY,
  "blocker_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "blocked_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_blocks_unique_idx" ON "user_blocks" ("blocker_id", "blocked_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_blocks_blocked_idx" ON "user_blocks" ("blocked_id");
--> statement-breakpoint
ALTER TABLE "user_consents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "account_suspensions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "content_reports" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "user_blocks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['user_consents', 'account_suspensions', 'content_reports', 'user_blocks'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    END IF;
  END LOOP;
END $$;
