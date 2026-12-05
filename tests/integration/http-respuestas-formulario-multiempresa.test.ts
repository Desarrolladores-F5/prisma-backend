import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';
import type { Transaction } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';
const HOST_PERMITIDO = '127.0.0.1';

describe('Integración HTTP - respuestas multiempresa', () => {
  it('protege consultas y descargas PDF entre empresas', async () => {
    // --------------------------------------------------
    // 1. PROTECCIÓN DEL ENTORNO
    // --------------------------------------------------

    if (
      process.env.DB_NAME !== BASE_PERMITIDA ||
      process.env.DB_HOST !== HOST_PERMITIDO
    ) {
      throw new Error(
        'BLOQUEADO: entorno de integración no autorizado.'
      );
    }

    const secreto = process.env.JWT_SECRET;

    if (!secreto || secreto.length < 32) {
      throw new Error(
        'BLOQUEADO: JWT_SECRET de pruebas inválido.'
      );
    }

    const { sequelize } = await import('../../src/models');

    const verificarBase = async (): Promise<void> => {
      const filas = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        { type: QueryTypes.SELECT }
      );

      if (filas[0]?.nombre !== BASE_PERMITIDA) {
        throw new Error(
          'BLOQUEADO: conexión MySQL incorrecta.'
        );
      }
    };

    const sufijo = randomUUID()
      .replace(/-/g, '')
      .slice(0, 16);

    // Identificadores exclusivos de esta ejecución.
    const ids = {
      empresas: [] as number[],
      administradores: [] as number[],
      trabajadores: [] as number[],
      faenas: [] as number[],
      formularios: [] as number[],
      respuestas: [] as number[],
    };

    // --------------------------------------------------
    // 2. INSERCIÓN CONTROLADA
    // --------------------------------------------------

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
        throw new Error(
          'No fue posible obtener el ID insertado.'
        );
      }

      return id;
    };

    interface EmpresaPrueba {
      empresaId: number;
      administradorId: number;
      trabajadorId: number;
      formularioId: number;
      respuestaId: number;
    }

    const crearEmpresaPrueba = async (
      letra: 'A' | 'B',
      transaction: Transaction
    ): Promise<EmpresaPrueba> => {
      const empresaId = await insertar(
        `INSERT INTO empresas (nombre, activo)
         VALUES (:nombre, 1)`,
        {
          nombre: `PRISMA-HTTP-${letra}-${sufijo}`,
        },
        transaction
      );

      ids.empresas.push(empresaId);

      const administradorId = await insertar(
        `INSERT INTO usuarios
         (rut, nombre, apellido, correo, rol_id,
          contraseña_hash, salt, activo)
         VALUES
         (:rut, 'Administrador', :apellido, :correo, 1,
          'NO_UTILIZABLE', 'NO_UTILIZABLE', 1)`,
        {
          rut: `HTTP-ADM-${letra}-${sufijo}`,
          apellido: `Empresa ${letra}`,
          correo: `http-adm-${letra}-${sufijo}@example.invalid`,
        },
        transaction
      );

      ids.administradores.push(administradorId);

      const faenaId = await insertar(
        `INSERT INTO faenas
         (nombre, empresa_id, ubicacion, responsable_id, activo)
         VALUES
         (:nombre, :empresaId, 'Ubicación ficticia',
          :responsableId, 1)`,
        {
          nombre: `FAENA-HTTP-${letra}-${sufijo}`,
          empresaId,
          responsableId: administradorId,
        },
        transaction
      );

      ids.faenas.push(faenaId);

      // La autorización del administrador depende
      // de su faena real registrada en MySQL.
      await sequelize.query(
        `UPDATE usuarios
         SET faena_id = :faenaId
         WHERE id = :administradorId`,
        {
          replacements: {
            faenaId,
            administradorId,
          },
          transaction,
        }
      );

      const trabajadorId = await insertar(
        `INSERT INTO usuarios
         (rut, nombre, apellido, correo, rol_id,
          contraseña_hash, salt, activo, faena_id)
         VALUES
         (:rut, 'Trabajador', :apellido, :correo, 3,
          'NO_UTILIZABLE', 'NO_UTILIZABLE', 1, :faenaId)`,
        {
          rut: `HTTP-TRAB-${letra}-${sufijo}`,
          apellido: `Empresa ${letra}`,
          correo: `http-trab-${letra}-${sufijo}@example.invalid`,
          faenaId,
        },
        transaction
      );

      ids.trabajadores.push(trabajadorId);

      const formularioId = await insertar(
        `INSERT INTO formularios
         (nombre, tipo, estructura_json, creador_id,
          faena_id, fecha_creacion, activo)
         VALUES
         (:nombre, 'integracion', :estructura,
          :creadorId, :faenaId, NOW(), 1)`,
        {
          nombre: `Formulario HTTP ${letra}`,
          estructura: JSON.stringify({
            campos: [],
          }),
          creadorId: administradorId,
          faenaId,
        },
        transaction
      );

      ids.formularios.push(formularioId);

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
          respuestas: JSON.stringify({
            empresa: letra,
            conforme: true,
          }),
        },
        transaction
      );

      ids.respuestas.push(respuestaId);

      return {
        empresaId,
        administradorId,
        trabajadorId,
        formularioId,
        respuestaId,
      };
    };

    // --------------------------------------------------
    // 3. LIMPIEZA CONTROLADA
    // --------------------------------------------------

    const limpiar = async (): Promise<void> => {
      await verificarBase();

      await sequelize.transaction(async transaction => {
        const eliminar = async (
          tabla: string,
          identificadores: number[]
        ): Promise<void> => {
          for (const id of [...identificadores].reverse()) {
            await sequelize.query(
              `DELETE FROM ${tabla} WHERE id = :id`,
              {
                replacements: { id },
                transaction,
              }
            );
          }
        };

        // Respetar el orden de las claves foráneas.
        await eliminar(
          'respuestas_formulario',
          ids.respuestas
        );

        await eliminar(
          'formularios',
          ids.formularios
        );

        await eliminar(
          'usuarios',
          ids.trabajadores
        );

        // Los administradores son responsables de faena.
        // Primero se elimina la faena y después el usuario.
        await eliminar(
          'faenas',
          ids.faenas
        );

        await eliminar(
          'usuarios',
          ids.administradores
        );

        await eliminar(
          'empresas',
          ids.empresas
        );
      });

      for (const empresaId of ids.empresas) {
        const filas = await sequelize.query<{
          total: number;
        }>(
          `SELECT COUNT(*) AS total
           FROM empresas WHERE id = :empresaId`,
          {
            replacements: { empresaId },
            type: QueryTypes.SELECT,
          }
        );

        expect(Number(filas[0]?.total)).toBe(0);
      }

      console.log(
        '✅ Limpieza HTTP confirmada.'
      );
    };

    // --------------------------------------------------
    // 4. EJECUCIÓN HTTP REAL
    // --------------------------------------------------

    try {
      await verificarBase();

      let empresaA!: EmpresaPrueba;
      let empresaB!: EmpresaPrueba;

      // Confirmamos los datos ficticios para que Supertest
      // pueda verlos desde otras conexiones MySQL.
      await sequelize.transaction(async transaction => {
        empresaA = await crearEmpresaPrueba(
          'A',
          transaction
        );

        empresaB = await crearEmpresaPrueba(
          'B',
          transaction
        );
      });

      const { default: app } =
        await import('../../src/app');

      const generarToken = (
        usuarioId: number
      ): string =>
        jwt.sign(
          {
            id: usuarioId,
            rol_id: 1,
          },
          secreto,
          {
            expiresIn: '5m',
          }
        );

      const autorizacionA = {
        Authorization: `Bearer ${generarToken(
          empresaA.administradorId
        )}`,
      };

      const autorizacionB = {
        Authorization: `Bearer ${generarToken(
          empresaB.administradorId
        )}`,
      };

      // ----------------------------------------------
      // CONSULTAS PROPIAS
      // ----------------------------------------------

      const propiaA = await request(app)
        .get(
          `/api/respuestas-formulario/${empresaA.respuestaId}`
        )
        .set(autorizacionA);

      expect(propiaA.status).toBe(200);
      expect(propiaA.body.id).toBe(
        empresaA.respuestaId
      );

      const propiaB = await request(app)
        .get(
          `/api/respuestas-formulario/${empresaB.respuestaId}`
        )
        .set(autorizacionB);

      expect(propiaB.status).toBe(200);
      expect(propiaB.body.id).toBe(
        empresaB.respuestaId
      );

      console.log(
        '✅ Ambos administradores consultan sus respuestas.'
      );

      // ----------------------------------------------
      // CONSULTAS CRUZADAS
      // ----------------------------------------------

      const ajenaA = await request(app)
        .get(
          `/api/respuestas-formulario/${empresaB.respuestaId}`
        )
        .set(autorizacionA);

      expect(ajenaA.status).toBe(404);

      const ajenaB = await request(app)
        .get(
          `/api/respuestas-formulario/${empresaA.respuestaId}`
        )
        .set(autorizacionB);

      expect(ajenaB.status).toBe(404);

      console.log(
        '✅ Consultas HTTP cruzadas bloqueadas.'
      );

      // ----------------------------------------------
      // LISTADOS
      // ----------------------------------------------

      const listadoA = await request(app)
        .get('/api/respuestas-formulario')
        .set(autorizacionA);

      expect(listadoA.status).toBe(200);
      expect(Array.isArray(listadoA.body)).toBe(true);

      expect(
        listadoA.body.some(
          (fila: { id: number }) =>
            fila.id === empresaA.respuestaId
        )
      ).toBe(true);

      expect(
        listadoA.body.some(
          (fila: { id: number }) =>
            fila.id === empresaB.respuestaId
        )
      ).toBe(false);

      const listadoB = await request(app)
        .get('/api/respuestas-formulario')
        .set(autorizacionB);

      expect(listadoB.status).toBe(200);

      expect(
        listadoB.body.some(
          (fila: { id: number }) =>
            fila.id === empresaB.respuestaId
        )
      ).toBe(true);

      expect(
        listadoB.body.some(
          (fila: { id: number }) =>
            fila.id === empresaA.respuestaId
        )
      ).toBe(false);

      console.log(
        '✅ Listados HTTP aislados por empresa.'
      );

      // ----------------------------------------------
      // FILTRO POR FORMULARIO
      // ----------------------------------------------

      const filtroAjeno = await request(app)
        .get('/api/respuestas-formulario/por-formulario')
        .query({
          formulario_id: empresaB.formularioId,
        })
        .set(autorizacionA);

      expect(filtroAjeno.status).toBe(200);
      expect(filtroAjeno.body).toEqual([]);

      console.log(
        '✅ Filtro por formulario ajeno sin resultados.'
      );

      // ----------------------------------------------
      // PDF AJENO: DEBE SER RECHAZADO
      // ----------------------------------------------

      const pdfAjeno = await request(app)
        .get(
          `/api/respuestas-formulario/pdf/${empresaB.respuestaId}`
        )
        .set(autorizacionA);

      expect(pdfAjeno.status).toBe(404);

      console.log(
        '✅ Descarga PDF entre empresas bloqueada.'
      );

      // ----------------------------------------------
      // PDF PROPIO: DEBE GENERARSE
      // ----------------------------------------------

      const pdfPropio = await request(app)
        .get(
          `/api/respuestas-formulario/pdf/${empresaA.respuestaId}`
        )
        .set(autorizacionA)
        .buffer(true)
        .parse((respuesta, callback) => {
          const fragmentos: Buffer[] = [];

          respuesta.on('data', (fragmento: Buffer) => {
            fragmentos.push(Buffer.from(fragmento));
          });

          respuesta.on('end', () => {
            callback(null, Buffer.concat(fragmentos));
          });

          respuesta.on('error', callback);
        });

      expect(pdfPropio.status).toBe(200);

      expect(
        pdfPropio.headers['content-type']
      ).toMatch(/application\/pdf/);

      expect(
        Buffer.isBuffer(pdfPropio.body)
      ).toBe(true);

      expect(
        pdfPropio.body.subarray(0, 4).toString()
      ).toBe('%PDF');

      console.log(
        '✅ PDF autorizado generado correctamente.'
      );

      console.log(
        '✅ Circuito HTTP multiempresa completado.'
      );
    } finally {
      try {
        await limpiar();
      } finally {
        await sequelize.close();
      }
    }
  }, 90000);
});
