-- Reversión manual de 0012. Sin estas tablas la verificación de correo queda desactivada
-- y el servidor sigue funcionando.
DROP TABLE IF EXISTS "signup_attempts";
DROP TABLE IF EXISTS "email_verifications";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1794260000000;
