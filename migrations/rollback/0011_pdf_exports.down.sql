-- Reversión manual de 0011. Solo elimina el registro de descargas PDF incluidas;
-- los contadores mensuales viven en "usage" (metric = 'pdf') y pueden quedarse.
DROP TABLE IF EXISTS "pdf_exports";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1794240000000;
