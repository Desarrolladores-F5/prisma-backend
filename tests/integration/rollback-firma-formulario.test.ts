import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';
import type { Transaction } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';
const ERROR_CONTROLADO = 'PRISMA_ROLLBACK_ESPERADO';

describe('Integración MySQL - rollback de firmas de formularios', () => {
  it('revierte la firma cuando falla la actualización de la respuesta', async () => {
    if (
      process.env.DB_NAME !== BASE_PERMITIDA ||
      process.env.DB_HOST !== '127.0.0.1'
    ) {
      throw new Error('BLOQUEADO: entorno no autorizado.');
    }

    const {
      sequelize,
      FirmaDigital,
      RespuestaFormulario,
    } = await import('../../src/models');

    const identificador = randomUUID().replace(/-/g, '').slice(0, 20);
    const nombreEmpresa = `PRISMA-ROLLBACK-${identificador}`;
    const hashFirma = `HASH-ROLLBACK-${identificador}`;

    try {
      const base = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        { type: QueryTypes.SELECT }
      );

      if (base[0]?.nombre !== BASE_PERMITIDA) {
        throw new Error('BLOQUEADO: base incorrecta.');
      }

      const insertar = async (
        sql: string,
        replacements: Record<string, string | number>,
        transaction: Transaction
      ): Promise<number> => {
        await sequelize.query(sql, {
          replacements,
          transaction,
        });

        const filas = await sequelize.query<{ id: number }>(
          'SELECT LAST_INSERT_ID() AS id',
          {
            type: QueryTypes.SELECT,
            transaction,
          }
        );

        const id = Number(filas[0]?.id);

        if (!Number.isSafeInteger(id) || id <= 0) {
          throw new Error('ID de integración inválido.');
        }

        return id;
      };

      let errorEsperado = false;

      try {
        await sequelize.transaction(async transaction => {
          const empresaId = await insertar(
            `INSERT INTO empresas (nombre, activo)
             VALUES (:nombre, 1)`,
            { nombre: nombreEmpresa },
            transaction
          );

          const administradorId = await insertar(
            `INSERT INTO usuarios
             (rut, nombre, apellido, correo, rol_id,
              contraseña_hash, salt, activo)
             VALUES
             (:rut, 'Admin', 'Prueba', :correo, 1,
              'NO_UTILIZABLE', 'NO_UTILIZABLE', 1)`,
            {
              rut: `ADMIN-${identificador}`,
              correo: `admin-${identificador}@example.invalid`,
            },
            transaction
          );

          const faenaId = await insertar(
            `INSERT INTO faenas
             (nombre, empresa_id, ubicacion, responsable_id, activo)
             VALUES
             (:nombre, :empresaId, 'Ubicación ficticia',
              :responsableId, 1)`,
            {
              nombre: `FAENA-${identificador}`,
              empresaId,
              responsableId: administradorId,
            },
            transaction
          );

          const trabajadorId = await insertar(
            `INSERT INTO usuarios
             (rut, nombre, apellido, correo, rol_id,
              contraseña_hash, salt, activo, faena_id)
             VALUES
             (:rut, 'Trabajador', 'Prueba', :correo, 3,
              'NO_UTILIZABLE', 'NO_UTILIZABLE', 1, :faenaId)`,
            {
              rut: `TRAB-${identificador}`,
              correo: `trab-${identificador}@example.invalid`,
              faenaId,
            },
            transaction
          );

          const formularioId = await insertar(
            `INSERT INTO formularios
             (nombre, tipo, estructura_json, creador_id,
              faena_id, fecha_creacion, activo)
             VALUES
             (:nombre, 'integracion', :estructura,
              :creadorId, :faenaId, NOW(), 1)`,
            {
              nombre: `FORM-${identificador}`,
              estructura: JSON.stringify({ campos: [] }),
              creadorId: administradorId,
              faenaId,
            },
            transaction
          );

          const respuestaId = await insertar(
            `INSERT INTO respuestas_formulario
             (formulario_id, usuario_id, respuestas_json,
              activo, estado_firma)
             VALUES
             (:formularioId, :usuarioId, :respuestas,
              1, 'sin_firma')`,
            {
              formularioId,
              usuarioId: trabajadorId,
              respuestas: JSON.stringify({ prueba: true }),
            },
            transaction
          );

          const firma = await FirmaDigital.create(
            {
              firmante_id: trabajadorId,
              hash_firma: hashFirma,
              tipo_firma: 'firma_digital',
              metadata: {
                entidad: 'respuesta_formulario',
                entidad_id: respuestaId,
              },
              fecha: new Date(),
            },
            { transaction }
          );

          expect(firma.id).toBeGreaterThan(0);

          // Simular una actualización que no afecta registros.
          const [actualizadas] = await RespuestaFormulario.update(
            { estado_firma: 'firmado' },
            {
              where: {
                id: respuestaId,
                usuario_id: trabajadorId,
                estado_firma: 'estado_inexistente',
              },
              transaction,
            }
          );

          expect(actualizadas).toBe(0);

          // La firma existe temporalmente en la transacción.
          expect(
            await FirmaDigital.count({
              where: { id: firma.id },
              transaction,
            })
          ).toBe(1);

          // Simular la excepción del controlador.
          throw new Error(ERROR_CONTROLADO);
        });
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === ERROR_CONTROLADO
        ) {
          errorEsperado = true;
        } else {
          throw error;
        }
      }

      expect(errorEsperado).toBe(true);

      // Comprobar fuera de la transacción que no quedó firma.
      const firmasPersistidas = await FirmaDigital.count({
        where: { hash_firma: hashFirma },
      });

      const empresasPersistidas = await sequelize.query<{
        total: number;
      }>(
        `SELECT COUNT(*) AS total
         FROM empresas
         WHERE nombre = :nombre`,
        {
          replacements: { nombre: nombreEmpresa },
          type: QueryTypes.SELECT,
        }
      );

      expect(firmasPersistidas).toBe(0);
      expect(Number(empresasPersistidas[0]?.total)).toBe(0);

      console.log('✅ Fallo de actualización simulado.');
      console.log('✅ Firma revertida por MySQL.');
      console.log('✅ Datos ficticios revertidos.');
    } finally {
      await sequelize.close();
    }
  }, 90000);
});
