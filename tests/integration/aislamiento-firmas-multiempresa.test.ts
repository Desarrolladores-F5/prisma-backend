import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';
import type { Transaction } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';
const HOST_PERMITIDO = '127.0.0.1';

describe('Integración MySQL - aislamiento de firmas multiempresa', () => {
  it('impide consultar firmas de otra empresa', async () => {
    // Validar entorno ANTES de importar modelos o conectar.
    if (
      process.env.DB_NAME !== BASE_PERMITIDA ||
      process.env.DB_HOST !== HOST_PERMITIDO
    ) {
      throw new Error(
        'BLOQUEADO: esta prueba requiere la base local de integración.'
      );
    }

    const {
      sequelize,
      FirmaDigital,
      Usuario,
      Faena,
    } = await import('../../src/models');

    let transaccion: Transaction | undefined;

    try {
      transaccion = await sequelize.transaction();

      try {
        const bases = await sequelize.query<{
          nombre: string;
        }>(
          'SELECT DATABASE() AS nombre',
          {
            type: QueryTypes.SELECT,
            transaction: transaccion,
          }
        );

        if (bases[0]?.nombre !== BASE_PERMITIDA) {
          throw new Error(
            'BLOQUEADO: conexión a una base no autorizada.'
          );
        }

        // Verificar que exista el rol administrador.
        const roles = await sequelize.query<{ id: number }>(
          'SELECT id FROM roles WHERE id = 1',
          {
            type: QueryTypes.SELECT,
            transaction: transaccion,
          }
        );

        expect(roles).toHaveLength(1);

        const identificador = randomUUID().replace(/-/g, '');
        const prefijo = `PRISMA-FIRMAS-${identificador}`;

        // Recuperar el último ID insertado usando
        // la misma conexión reservada por la transacción.
        const ultimoId = async (): Promise<number> => {
          const filas = await sequelize.query<{ id: number }>(
            'SELECT LAST_INSERT_ID() AS id',
            {
              type: QueryTypes.SELECT,
              transaction: transaccion,
            }
          );

          const id = Number(filas[0]?.id);

          if (!Number.isSafeInteger(id) || id <= 0) {
            throw new Error('No se obtuvo un ID válido.');
          }

          return id;
        };

        const crearEmpresa = async (
          sufijo: string
        ): Promise<number> => {
          await sequelize.query(
            `INSERT INTO empresas (nombre, activo)
             VALUES (:nombre, 1)`,
            {
              replacements: {
                nombre: `${prefijo}-EMPRESA-${sufijo}`,
              },
              transaction: transaccion,
            }
          );

          return ultimoId();
        };

        const crearAdministrador = async (
          sufijo: string
        ): Promise<number> => {
          await sequelize.query(
            `INSERT INTO usuarios
               (
                 rut,
                 nombre,
                 apellido,
                 correo,
                 rol_id,
                 contraseña_hash,
                 salt,
                 activo,
                 faena_id
               )
             VALUES
               (
                 :rut,
                 :nombre,
                 'Prueba',
                 :correo,
                 1,
                 :hash,
                 :salt,
                 1,
                 NULL
               )`,
            {
              replacements: {
                rut: `${prefijo}-${sufijo}`,
                nombre: `Administrador ${sufijo}`,
                correo:
                  `firmas-${identificador}-${sufijo}@example.invalid`,
                hash: 'NO_UTILIZABLE_SOLO_INTEGRACION',
                salt: 'NO_UTILIZABLE_SOLO_INTEGRACION',
              },
              transaction: transaccion,
            }
          );

          return ultimoId();
        };

        const crearFaena = async (
          empresaId: number,
          responsableId: number,
          sufijo: string
        ): Promise<number> => {
          await sequelize.query(
            `INSERT INTO faenas
               (
                 nombre,
                 empresa_id,
                 ubicacion,
                 responsable_id,
                 activo
               )
             VALUES
               (
                 :nombre,
                 :empresaId,
                 'Ubicación ficticia',
                 :responsableId,
                 1
               )`,
            {
              replacements: {
                nombre: `${prefijo}-FAENA-${sufijo}`,
                empresaId,
                responsableId,
              },
              transaction: transaccion,
            }
          );

          const faenaId = await ultimoId();

          await sequelize.query(
            `UPDATE usuarios
             SET faena_id = :faenaId
             WHERE id = :usuarioId`,
            {
              replacements: {
                faenaId,
                usuarioId: responsableId,
              },
              transaction: transaccion,
            }
          );

          return faenaId;
        };

        const crearFirma = async (
          firmanteId: number,
          sufijo: string
        ): Promise<number> => {
          await sequelize.query(
            `INSERT INTO firmas_digitales
               (
                 firmante_id,
                 fecha,
                 hash_firma,
                 tipo_firma,
                 metadata
               )
             VALUES
               (
                 :firmanteId,
                 NOW(),
                 :hash,
                 'integracion_seguridad',
                 :metadata
               )`,
            {
              replacements: {
                firmanteId,
                hash: `HASH-FICTICIO-${identificador}-${sufijo}`,
                metadata: JSON.stringify({
                  entorno: 'integracion',
                  empresa: sufijo,
                }),
              },
              transaction: transaccion,
            }
          );

          return ultimoId();
        };

        // Crear dos empresas completamente ficticias.
        const empresaA = await crearEmpresa('A');
        const empresaB = await crearEmpresa('B');

        const administradorA =
          await crearAdministrador('A');

        const administradorB =
          await crearAdministrador('B');

        await crearFaena(
          empresaA,
          administradorA,
          'A'
        );

        await crearFaena(
          empresaB,
          administradorB,
          'B'
        );

        const firmaA =
          await crearFirma(administradorA, 'A');

        const firmaB =
          await crearFirma(administradorB, 'B');

        // Ejecutar la misma estructura de consulta
        // empresarial utilizada por obtenerFirmas.
        const consultarFirmas = async (
          empresaId: number
        ) => {
          return FirmaDigital.findAll({
            attributes: [
              'id',
              'firmante_id',
              'fecha',
              'tipo_firma',
            ],
            include: [
              {
                model: Usuario,
                as: 'firmante',
                attributes: [],
                required: true,
                where: {
                  activo: true,
                },
                include: [
                  {
                    model: Faena,
                    as: 'faena',
                    attributes: [],
                    required: true,
                    where: {
                      empresa_id: empresaId,
                    },
                  },
                ],
              },
            ],
            where: {
              id: [firmaA, firmaB],
            },
            transaction: transaccion,
          });
        };

        const resultadosA =
          await consultarFirmas(empresaA);

        const resultadosB =
          await consultarFirmas(empresaB);

        const idsA = resultadosA.map(firma => firma.id);
        const idsB = resultadosB.map(firma => firma.id);

        // Cada empresa debe ver solo su firma.
        expect(idsA).toEqual([firmaA]);
        expect(idsB).toEqual([firmaB]);

        // Comprobar expresamente el aislamiento cruzado.
        expect(idsA).not.toContain(firmaB);
        expect(idsB).not.toContain(firmaA);

        // Comprobar que los campos sensibles no se incluyen.
        for (const firma of [
          ...resultadosA,
          ...resultadosB,
        ]) {
          const datos = firma.toJSON();

          expect(datos).not.toHaveProperty('hash_firma');
          expect(datos).not.toHaveProperty('metadata');
          expect(datos).not.toHaveProperty(
            'firma_imagen_url'
          );
        }

        console.log(
          '✅ Empresa A: únicamente su firma.'
        );

        console.log(
          '✅ Empresa B: únicamente su firma.'
        );

        console.log(
          '✅ Aislamiento cruzado verificado con MySQL.'
        );

        console.log(
          '✅ Hashes y metadatos excluidos de las consultas.'
        );
      } finally {
        // Nunca confirmar los registros ficticios.
        await transaccion.rollback();

        console.log(
          '✅ ROLLBACK ejecutado: escenario ficticio revertido.'
        );
      }
    } finally {
      await sequelize.close();
    }
  }, 90000);
});
