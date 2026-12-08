// tests/integration/http-creacion-variables-kpi-multiempresa.test.ts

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

describe('HTTP - creación segura de variables KPI', () => {
  it('valida permisos, aislamiento y duplicados', async () => {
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
    const nombrePropio = `TEST-HTTP-VAR-PROPIO-${identificador}`;
    const nombreAjeno = `TEST-HTTP-VAR-AJENO-${identificador}`;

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

      const empresaAjenaId = Number(empresasAjenas[0].id);

      const propio = await KpiDefinicion.create({
        empresa_id: empresaId,
        nombre: nombrePropio,
        faena_id: null,
      });

      kpisCreados.push({
        id: Number(propio.id),
        empresa_id: empresaId,
        nombre: nombrePropio,
      });

      const ajeno = await KpiDefinicion.create({
        empresa_id: empresaAjenaId,
        nombre: nombreAjeno,
        faena_id: null,
      });

      kpisCreados.push({
        id: Number(ajeno.id),
        empresa_id: empresaAjenaId,
        nombre: nombreAjeno,
      });

      console.log('OK: KPIs temporales preparados.');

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

      const ruta = `/api/kpis/${propio.id}/variables`;

      const datosValidos = {
        codigo: 'REALIZADAS',
        nombre: 'Mantenciones realizadas',
        unidad: 'numero',
      };

      // 1. Sin autenticación.
      const sinToken = await request(app)
        .post(ruta)
        .send(datosValidos);

      expect(sinToken.status).toBe(401);

      console.log('OK: JWT obligatorio.');

      // 2. Rol no administrador.
      const sinPermisos = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenNoAdmin}`)
        .send(datosValidos);

      expect(sinPermisos.status).toBe(403);

      console.log('OK: autorización de administrador.');

      // 3. Identificador inválido en URL.
      const idInvalido = await request(app)
        .post('/api/kpis/abc/variables')
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send(datosValidos);

      expect(idInvalido.status).toBe(400);

      console.log('OK: identificador inválido rechazado.');

      // 4. Impedir campos controlados por el servidor.
      const campoProhibido = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          ...datosValidos,
          origen: 'sistema',
        });

      expect(campoProhibido.status).toBe(400);

      console.log('OK: origen impuesto por cliente rechazado.');

      // 5. Bloquear creación en KPI de otra empresa.
      const accesoAjeno = await request(app)
        .post(`/api/kpis/${ajeno.id}/variables`)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send(datosValidos);

      expect(accesoAjeno.status).toBe(404);

      expect(
        await KpiVariable.count({
          where: { kpi_id: Number(ajeno.id) },
        })
      ).toBe(0);

      console.log('OK: acceso a KPI ajeno bloqueado.');

      // 6. Creación legítima.
      const creada = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send(datosValidos);

      expect(creada.status).toBe(201);
      expect(creada.body.variable).toMatchObject({
        kpi_id: Number(propio.id),
        codigo: 'REALIZADAS',
        origen: 'manual',
      });

      const variableId = Number(creada.body.variable.id);

      expect(Number.isSafeInteger(variableId)).toBe(true);
      expect(variableId).toBeGreaterThan(0);

      variablesCreadas.push({
        id: variableId,
        kpi_id: Number(propio.id),
        codigo: 'REALIZADAS',
      });

      const guardada = await KpiVariable.findByPk(variableId);

      expect(guardada).not.toBeNull();
      expect(guardada?.codigo).toBe('REALIZADAS');
      expect(Number(guardada?.kpi_id)).toBe(Number(propio.id));

      console.log('OK: variable creada mediante HTTP.');

      // 7. Duplicado en el mismo KPI.
      const duplicada = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send(datosValidos);

      expect(duplicada.status).toBe(409);

      expect(
        await KpiVariable.count({
          where: {
            kpi_id: Number(propio.id),
            codigo: 'REALIZADAS',
          },
        })
      ).toBe(1);

      console.log('OK: duplicados rechazados con HTTP 409.');
      console.log('OK: seguridad HTTP multiempresa verificada.');
    } finally {
      try {
        await verificarBase();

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
