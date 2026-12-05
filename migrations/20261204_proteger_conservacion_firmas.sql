-- PRISMA: protección de conservación de firmas digitales.
--
-- Objetivo:
-- Impedir que la eliminación física de un usuario
-- elimine automáticamente sus firmas digitales.
--
-- Ejecutar primero en prisma_test_empresas_externas.
-- No ejecutar en producción sin respaldo y validación previa.
--
-- Restricción original verificada:
--   firmas_digitales_ibfk_197
--   ON DELETE CASCADE
--   ON UPDATE CASCADE
--
-- Nueva restricción:
--   fk_firmas_digitales_firmante
--   ON DELETE RESTRICT
--   ON UPDATE CASCADE
--
-- IMPORTANTE:
-- ALTER TABLE produce un commit implícito.
-- No es reversible mediante ROLLBACK.
-- Verificar los nombres de restricciones en cada entorno.

ALTER TABLE firmas_digitales
    DROP FOREIGN KEY firmas_digitales_ibfk_197,
    ADD CONSTRAINT fk_firmas_digitales_firmante
        FOREIGN KEY (firmante_id)
        REFERENCES usuarios(id)
        ON DELETE RESTRICT
        ON UPDATE CASCADE;
