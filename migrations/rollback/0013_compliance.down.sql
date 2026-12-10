-- Reversión manual de 0013. Borra consentimientos, suspensiones, denuncias y bloqueos registrados.
DROP TABLE IF EXISTS "user_blocks";
DROP TABLE IF EXISTS "content_reports";
DROP TABLE IF EXISTS "account_suspensions";
DROP TABLE IF EXISTS "user_consents";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1794262000000;
