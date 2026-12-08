// tests/integration/http-consulta-variables-kpi-multiempresa.test.ts

import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { describe, expect, it } from 'vitest';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';

interface AdministradorPrueba {
  administrador_id: number;
  empresa_id: number;
}

interface EmpresaPrueba {
  id: number;
}

describe('HTTP - consulta segura de variables KPI', () => {
  it('permite consultar variables propias y oculta las ajenas', async () => {
    if (process.env.DB_NAME !== BASE_PERMITIDA) {
      throw new Error('BLOQUEADO: base no autorizada.');
    }

    if (
      !['127.0.0.1', 'localhost', '::1'].includes(
        process.env.DB_HOST ?? ''
      )
    ) {
      throw new Error('BLOQUEADO: MySQL debe ser local.');
    }

    const secreto = process.env.JWT_SECRET;

    if (!secreto || secreto.length < 32) {
      throw new Error('JWT_SECRET de pruebas inválido.');
    }

    const {
      sequelize,
      KpiDefinicion,
      KpiVariable,
    } = await import('../../src/models');

    const { default: app } = await import('../../src/app');

    const identificador = randomUUID();
    const nombrePropio = `TEST-GET-VAR-PROPIO-${identificador}`;
    const nombreAjeno = `TEST-GET-VAR-AJENO-${identificador}`;

    const kpisCreados: Array<{
      id: number;
      empresa_id: number;
      nombre: string;
    }> = [];

    const variablesCreadas: Array<{
      id: number;
      kpi_id: number;
      codigo: string;
    }> = [];

    const verificarBase = async (): Promise<void> => {
      const filas = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        { type: QueryTypes.SELECT }
      );

      if (filas[0]?.nombre !== BASE_PERMITIDA) {
        throw new Error('BLOQUEADO: conexión incorrecta.');
      }
    };

    try {
      await verificarBase();

      const administradores =
        await sequelize.query<AdministradorPrueba>(
          `SELECT
             u.id AS administrador_id,
             f.empresa_id AS empresa_id
           FROM usuarios u
           INNER JOIN faenas f ON f.id = u.faena_id
           INNER JOIN empresas e ON e.id = f.empresa_id
           WHERE u.rol_id = 1
             AND u.activo = 1
             AND e.activo = 1
           ORDER BY u.id
           LIMIT 1`,
          { type: QueryTypes.SELECT }
        );

      expect(administradores).toHaveLength(1);

      const administradorId =
        Number(administradores[0].administrador_id);

      const empresaId =
        Number(administradores[0].empresa_id);

      const empresasAjenas =
        await sequelize.query<EmpresaPrueba>(
          `SELECT id
           FROM empresas
           WHERE id <> :empresaId
             AND activo = 1
           ORDER BY id
           LIMIT 1`,
          {
            replacements: { empresaId },
            type: QueryTypes.SELECT,
          }
        );

      expect(empresasAjenas).toHaveLength(1);

      const empresaAjenaId =
        Number(empresasAjenas[0].id);

      // Crear KPI propio y KPI de otra empresa.
      const propio = await KpiDefinicion.create({
        empresa_id: empresaId,
        faena_id: null,
        nombre: nombrePropio,
      });

      kpisCreados.push({
        id: Number(propio.id),
        empresa_id: empresaId,
        nombre: nombrePropio,
      });

      const ajeno = await KpiDefinicion.create({
        empresa_id: empresaAjenaId,
        faena_id: null,
        nombre: nombreAjeno,
      });

      kpisCreados.push({
        id: Number(ajeno.id),
        empresa_id: empresaAjenaId,
        nombre: nombreAjeno,
      });

      // Crear dos variables propias para comprobar ordenamiento.
      for (const codigo of ['ZETA', 'ALFA']) {
        const variable = await KpiVariable.create({
          kpi_id: Number(propio.id),
          codigo,
          nombre: `Variable ${codigo}`,
          origen: 'manual',
        });

        variablesCreadas.push({
          id: Number(variable.id),
          kpi_id: Number(propio.id),
          codigo,
        });
      }

      // Variable ajena: debe quedar completamente inaccesible.
      const variableAjena = await KpiVariable.create({
        kpi_id: Number(ajeno.id),
        codigo: 'SECRETA',
        nombre: 'Variable de otra empresa',
        origen: 'manual',
      });

      variablesCreadas.push({
        id: Number(variableAjena.id),
        kpi_id: Number(ajeno.id),
        codigo: 'SECRETA',
      });

      console.log('OK: datos temporales preparados.');

      const tokenAdmin = jwt.sign(
        { id: administradorId, rol_id: 1 },
        secreto,
        { expiresIn: '5m' }
      );

      const tokenNoAdmin = jwt.sign(
        { id: administradorId, rol_id: 2 },
        secreto,
        { expiresIn: '5m' }
      );

      const rutaPropia =
        `/api/kpis/${propio.id}/variables`;

      const rutaAjena =
        `/api/kpis/${ajeno.id}/variables`;

      // 1. Rechazar solicitudes sin JWT.
      const sinToken = await request(app).get(rutaPropia);

      expect(sinToken.status).toBe(401);

      console.log('OK: JWT obligatorio.');

      // 2. Rechazar usuarios sin rol administrador.
      const sinPermisos = await request(app)
        .get(rutaPropia)
        .set('Authorization', `Bearer ${tokenNoAdmin}`);

      expect(sinPermisos.status).toBe(403);

      console.log('OK: rol no autorizado rechazado.');

      // 3. Rechazar identificadores inválidos.
      const idInvalido = await request(app)
        .get('/api/kpis/abc/variables')
        .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(idInvalido.status).toBe(400);

      console.log('OK: identificador inválido rechazado.');

      // 4. No revelar variables de otras empresas.
      const consultaAjena = await request(app)
        .get(rutaAjena)
        .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(consultaAjena.status).toBe(404);

      console.log('OK: KPI ajeno oculto.');

      // 5. Consultar variables del KPI propio.
      const respuesta = await request(app)
        .get(rutaPropia)
        .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(respuesta.status).toBe(200);
      expect(Number(respuesta.body.kpi_id)).toBe(
        Number(propio.id)
      );
      expect(respuesta.body.total).toBe(2);
      expect(Array.isArray(respuesta.body.variables)).toBe(true);

      const variables = respuesta.body.variables as Array<{
        id: number;
        kpi_id: number;
        codigo: string;
      }>;

      expect(variables.map(variable => variable.codigo)).toEqual([
        'ALFA',
        'ZETA',
      ]);

      expect(
        variables.every(
          variable => Number(variable.kpi_id) === Number(propio.id)
        )
      ).toBe(true);

      expect(
        variables.some(
          variable => Number(variable.id) === Number(variableAjena.id)
        )
      ).toBe(false);

      console.log('OK: variables propias visibles y ordenadas.');
      console.log('OK: variable ajena no expuesta.');
      console.log('OK: aislamiento HTTP verificado.');
    } finally {
      try {
        await verificarBase();

        // Eliminar únicamente variables temporales identificadas.
        for (const temporal of [...variablesCreadas].reverse()) {
          const registro = await KpiVariable.findByPk(temporal.id);

          if (!registro) continue;

          if (
            Number(registro.kpi_id) !== temporal.kpi_id ||
            registro.codigo !== temporal.codigo
          ) {
            throw new Error(
              'BLOQUEADO: identidad de variable incorrecta.'
            );
          }

          await registro.destroy();
        }

        // Eliminar únicamente KPIs temporales identificados.
        for (const temporal of [...kpisCreados].reverse()) {
          const registro = await KpiDefinicion.findByPk(temporal.id);

          if (!registro) continue;

          if (
            Number(registro.empresa_id) !== temporal.empresa_id ||
            registro.nombre !== temporal.nombre
          ) {
            throw new Error(
              'BLOQUEADO: identidad de KPI incorrecta.'
            );
          }

          await registro.destroy();
        }

        expect(
          await KpiDefinicion.count({
            where: {
              nombre: [nombrePropio, nombreAjeno],
            },
          })
        ).toBe(0);

        for (const temporal of variablesCreadas) {
          expect(
            await KpiVariable.count({
              where: { id: temporal.id },
            })
          ).toBe(0);
        }

        console.log('OK: limpieza temporal confirmada.');
      } finally {
        await sequelize.close();
      }
    }
  }, 90000);
});
