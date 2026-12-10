-- Verificación de correo y freno a la creación masiva de cuentas (plan Gratis).
-- Aditiva y reversible: ver migrations/rollback/0012_email_verification_signups.down.sql
-- No modifica la tabla "users": si esta migración aún no se aplicó, el servidor sigue funcionando
-- (la verificación queda desactivada y se registra un aviso).
CREATE TABLE IF NOT EXISTS "email_verifications" (
  "user_id" varchar PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "verified_at" timestamp,
  "token_hash" text UNIQUE,
  "token_expires_at" timestamp,
  "sent_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Las cuentas que ya existen quedan verificadas: nadie pierde acceso por este cambio.
INSERT INTO "email_verifications" ("user_id", "verified_at")
SELECT "id", now() FROM "users"
ON CONFLICT ("user_id") DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "signup_attempts" (
  "id" serial PRIMARY KEY,
  "ip_hash" varchar(64) NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "signup_attempts_ip_time_idx" ON "signup_attempts" ("ip_hash", "created_at");
--> statement-breakpoint
ALTER TABLE "email_verifications" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "signup_attempts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.email_verifications FROM anon;
    REVOKE ALL ON TABLE public.signup_attempts FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.email_verifications FROM authenticated;
    REVOKE ALL ON TABLE public.signup_attempts FROM authenticated;
  END IF;
END $$;
