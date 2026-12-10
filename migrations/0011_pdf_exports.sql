-- Registro de descargas PDF incluidas en el plan (cupos mensuales 2/8/15).
-- Aditiva y reversible: ver migrations/rollback/0011_pdf_exports.down.sql
CREATE TABLE IF NOT EXISTS "pdf_exports" (
  "id" serial PRIMARY KEY,
  "user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "comic_id" integer REFERENCES "comics"("id") ON DELETE SET NULL,
  "month" varchar NOT NULL,
  "idempotency_key" varchar(64) NOT NULL,
  "source" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pdf_exports_user_key_idx" ON "pdf_exports" ("user_id", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pdf_exports_user_month_idx" ON "pdf_exports" ("user_id", "month");
--> statement-breakpoint
ALTER TABLE "pdf_exports" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.pdf_exports FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.pdf_exports FROM authenticated;
  END IF;
END $$;
