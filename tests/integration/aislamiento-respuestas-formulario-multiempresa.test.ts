import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';
import type { Transaction } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';
const ERROR_ROLLBACK = 'PRISMA_ROLLBACK_AISLAMIENTO_RESPUESTAS';

describe('Integración MySQL - aislamiento de respuestas entre empresas', () => {
  it('impide consultar respuestas pertenecientes a otra empresa', async () => {
    if (
      process.env.DB_NAME !== BASE_PERMITIDA ||
      process.env.DB_HOST !== '127.0.0.1'
    ) {
      throw new Error('BLOQUEADO: entorno MySQL no autorizado.');
    }

    const {
      sequelize,
      RespuestaFormulario,
      Formulario,
      Faena,
    } = await import('../../src/models');

    const identificador = randomUUID()
      .replace(/-/g, '')
      .slice(0, 20);

    const nombreEmpresaA = `PRISMA-A-${identificador}`;
    const nombreEmpresaB = `PRISMA-B-${identificador}`;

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

    let rollbackConfirmado = false;

    try {
      const base = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        {
          type: QueryTypes.SELECT,
        }
      );

      if (base[0]?.nombre !== BASE_PERMITIDA) {
        throw new Error('BLOQUEADO: base de datos incorrecta.');
      }

      try {
        await sequelize.transaction(async transaction => {
          // ==================================================
          // EMPRESA A
          // ==================================================

          const empresaA = await insertar(
            `INSERT INTO empresas (nombre, activo)
             VALUES (:nombre, 1)`,
            {
              nombre: nombreEmpresaA,
            },
            transaction
          );

          const administradorA = await insertar(
            `INSERT INTO usuarios
             (rut, nombre, apellido, correo, rol_id,
              contraseña_hash, salt, activo)
             VALUES
             (:rut, 'Admin', 'Empresa A', :correo, 1,
              'NO_UTILIZABLE', 'NO_UTILIZABLE', 1)`,
            {
              rut: `ADMIN-A-${identificador}`,
              correo: `admin-a-${identificador}@example.invalid`,
            },
            transaction
          );

          const faenaA = await insertar(
            `INSERT INTO faenas
             (nombre, empresa_id, ubicacion, responsable_id, activo)
             VALUES
             (:nombre, :empresaId, 'Ubicación ficticia A',
              :responsableId, 1)`,
            {
              nombre: `FAENA-A-${identificador}`,
              empresaId: empresaA,
              responsableId: administradorA,
            },
            transaction
          );

          await sequelize.query(
            `UPDATE usuarios
             SET faena_id = :faenaId
             WHERE id = :usuarioId`,
            {
              replacements: {
                faenaId: faenaA,
                usuarioId: administradorA,
              },
              transaction,
            }
          );

          const trabajadorA = await insertar(
            `INSERT INTO usuarios
             (rut, nombre, apellido, correo, rol_id,
              contraseña_hash, salt, activo, faena_id)
             VALUES
             (:rut, 'Trabajador', 'Empresa A', :correo, 3,
              'NO_UTILIZABLE', 'NO_UTILIZABLE', 1, :faenaId)`,
            {
              rut: `TRAB-A-${identificador}`,
              correo: `trab-a-${identificador}@example.invalid`,
              faenaId: faenaA,
            },
            transaction
          );

          const formularioA = await insertar(
            `INSERT INTO formularios
             (nombre, tipo, estructura_json, creador_id,
              faena_id, fecha_creacion, activo)
             VALUES
             (:nombre, 'integracion', :estructura,
              :creadorId, :faenaId, NOW(), 1)`,
            {
              nombre: `FORM-A-${identificador}`,
              estructura: JSON.stringify({ campos: [] }),
              creadorId: administradorA,
              faenaId: faenaA,
            },
            transaction
          );

          const respuestaA = await insertar(
            `INSERT INTO respuestas_formulario
             (formulario_id, usuario_id, respuestas_json,
              activo, estado_firma)
             VALUES
             (:formularioId, :usuarioId, :respuestas,
              1, 'sin_firma')`,
            {
              formularioId: formularioA,
              usuarioId: trabajadorA,
              respuestas: JSON.stringify({
                empresa: 'A',
                conforme: true,
              }),
            },
            transaction
          );

          // ==================================================
          // EMPRESA B
          // ==================================================

          const empresaB = await insertar(
            `INSERT INTO empresas (nombre, activo)
             VALUES (:nombre, 1)`,
            {
              nombre: nombreEmpresaB,
            },
            transaction
          );

          const administradorB = await insertar(
            `INSERT INTO usuarios
             (rut, nombre, apellido, correo, rol_id,
              contraseña_hash, salt, activo)
             VALUES
             (:rut, 'Admin', 'Empresa B', :correo, 1,
              'NO_UTILIZABLE', 'NO_UTILIZABLE', 1)`,
            {
              rut: `ADMIN-B-${identificador}`,
              correo: `admin-b-${identificador}@example.invalid`,
            },
            transaction
          );

          const faenaB = await insertar(
            `INSERT INTO faenas
             (nombre, empresa_id, ubicacion, responsable_id, activo)
             VALUES
             (:nombre, :empresaId, 'Ubicación ficticia B',
              :responsableId, 1)`,
            {
              nombre: `FAENA-B-${identificador}`,
              empresaId: empresaB,
              responsableId: administradorB,
            },
            transaction
          );

          await sequelize.query(
            `UPDATE usuarios
             SET faena_id = :faenaId
             WHERE id = :usuarioId`,
            {
              replacements: {
                faenaId: faenaB,
                usuarioId: administradorB,
              },
              transaction,
            }
          );

          const trabajadorB = await insertar(
            `INSERT INTO usuarios
             (rut, nombre, apellido, correo, rol_id,
              contraseña_hash, salt, activo, faena_id)
             VALUES
             (:rut, 'Trabajador', 'Empresa B', :correo, 3,
              'NO_UTILIZABLE', 'NO_UTILIZABLE', 1, :faenaId)`,
            {
              rut: `TRAB-B-${identificador}`,
              correo: `trab-b-${identificador}@example.invalid`,
              faenaId: faenaB,
            },
            transaction
          );

          const formularioB = await insertar(
            `INSERT INTO formularios
             (nombre, tipo, estructura_json, creador_id,
              faena_id, fecha_creacion, activo)
             VALUES
             (:nombre, 'integracion', :estructura,
              :creadorId, :faenaId, NOW(), 1)`,
            {
              nombre: `FORM-B-${identificador}`,
              estructura: JSON.stringify({ campos: [] }),
              creadorId: administradorB,
              faenaId: faenaB,
            },
            transaction
          );

          const respuestaB = await insertar(
            `INSERT INTO respuestas_formulario
             (formulario_id, usuario_id, respuestas_json,
              activo, estado_firma)
             VALUES
             (:formularioId, :usuarioId, :respuestas,
              1, 'sin_firma')`,
            {
              formularioId: formularioB,
              usuarioId: trabajadorB,
              respuestas: JSON.stringify({
                empresa: 'B',
                conforme: false,
              }),
            },
            transaction
          );

          // ==================================================
          // CONSULTA REAL MEDIANTE SEQUELIZE
          // ==================================================

          const incluirEmpresa = (empresaId: number) => ({
            model: Formulario,
            as: 'formulario',
            required: true,
            include: [
              {
                model: Faena,
                as: 'faena',
                required: true,
                where: {
                  empresa_id: empresaId,
                },
              },
            ],
          });

          // Se comprueba exactamente el tipo de filtro
          // empresarial utilizado por el controlador.

          const listadoA = await RespuestaFormulario.findAll({
            where: {
              id: [respuestaA, respuestaB],
              activo: true,
            },
            include: [incluirEmpresa(empresaA)],
            transaction,
          });

          expect(listadoA.map(r => r.id)).toEqual([
            respuestaA,
          ]);

          console.log(
            '✅ Empresa A consulta únicamente su respuesta.'
          );

          const listadoB = await RespuestaFormulario.findAll({
            where: {
              id: [respuestaA, respuestaB],
              activo: true,
            },
            include: [incluirEmpresa(empresaB)],
            transaction,
          });

          expect(listadoB.map(r => r.id)).toEqual([
            respuestaB,
          ]);

          console.log(
            '✅ Empresa B consulta únicamente su respuesta.'
          );

          // ==================================================
          // ACCESO DIRECTO POR ID
          // ==================================================

          const accesoAjenoA =
            await RespuestaFormulario.findByPk(respuestaB, {
              include: [incluirEmpresa(empresaA)],
              transaction,
            });

          expect(accesoAjenoA).toBeNull();

          const accesoAjenoB =
            await RespuestaFormulario.findByPk(respuestaA, {
              include: [incluirEmpresa(empresaB)],
              transaction,
            });

          expect(accesoAjenoB).toBeNull();

          console.log(
            '✅ Acceso cruzado por ID bloqueado en ambas empresas.'
          );

          const accesoPropioA =
            await RespuestaFormulario.findByPk(respuestaA, {
              include: [incluirEmpresa(empresaA)],
              transaction,
            });

          expect(accesoPropioA?.id).toBe(respuestaA);

          const accesoPropioB =
            await RespuestaFormulario.findByPk(respuestaB, {
              include: [incluirEmpresa(empresaB)],
              transaction,
            });

          expect(accesoPropioB?.id).toBe(respuestaB);

          console.log(
            '✅ Ambas empresas conservan acceso a sus respuestas.'
          );

          // Se fuerza ROLLBACK de todos los datos ficticios.
          throw new Error(ERROR_ROLLBACK);
        });
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === ERROR_ROLLBACK
        ) {
          rollbackConfirmado = true;
        } else {
          throw error;
        }
      }

      expect(rollbackConfirmado).toBe(true);

      // ====================================================
      // VERIFICAR LIMPIEZA TRAS ROLLBACK
      // ====================================================

      const empresasRestantes = await sequelize.query<{
        total: number;
      }>(
        `SELECT COUNT(*) AS total
         FROM empresas
         WHERE nombre IN (:nombreA, :nombreB)`,
        {
          replacements: {
            nombreA: nombreEmpresaA,
            nombreB: nombreEmpresaB,
          },
          type: QueryTypes.SELECT,
        }
      );

      expect(Number(empresasRestantes[0]?.total)).toBe(0);

      console.log(
        '✅ ROLLBACK confirmado: empresas ficticias eliminadas.'
      );
    } finally {
      await sequelize.close();
    }
  });
});
