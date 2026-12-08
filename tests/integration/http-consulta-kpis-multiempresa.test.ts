// tests/integration/http-consulta-kpis-multiempresa.test.ts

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

describe('HTTP - consulta multiempresa de PRISMA KPIs', () => {
  it('muestra solo indicadores de la empresa autorizada', async () => {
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

    const { sequelize, KpiDefinicion } =
      await import('../../src/models');

    const { default: app } =
      await import('../../src/app');

    const identificador = randomUUID();
    const nombrePropio = `TEST-KPI-PROPIO-${identificador}`;
    const nombreAjeno = `TEST-KPI-AJENO-${identificador}`;

    const registrosCreados: Array<{
      id: number;
      empresa_id: number;
      nombre: string;
    }> = [];

    const verificarBase = async (): Promise<void> => {
      const registros = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        { type: QueryTypes.SELECT }
      );

      if (registros[0]?.nombre !== BASE_PERMITIDA) {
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

      const empresaPropiaId =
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
            replacements: { empresaId: empresaPropiaId },
            type: QueryTypes.SELECT,
          }
        );

      expect(empresasAjenas).toHaveLength(1);

      const empresaAjenaId =
        Number(empresasAjenas[0].id);

      // Crear dos indicadores ficticios.
      const propio = await KpiDefinicion.create({
        empresa_id: empresaPropiaId,
        faena_id: null,
        nombre: nombrePropio,
      });

      registrosCreados.push({
        id: Number(propio.id),
        empresa_id: empresaPropiaId,
        nombre: nombrePropio,
      });

      const ajeno = await KpiDefinicion.create({
        empresa_id: empresaAjenaId,
        faena_id: null,
        nombre: nombreAjeno,
      });

      registrosCreados.push({
        id: Number(ajeno.id),
        empresa_id: empresaAjenaId,
        nombre: nombreAjeno,
      });

      console.log('OK: indicadores de dos empresas creados.');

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

      // 1. Acceso sin token.
      const sinToken = await request(app)
        .get('/api/kpis');

      expect(sinToken.status).toBe(401);

      console.log('OK: acceso sin token rechazado.');

      // 2. Acceso con rol incorrecto.
      const sinPermisos = await request(app)
        .get('/api/kpis')
        .set('Authorization', `Bearer ${tokenNoAdmin}`);

      expect(sinPermisos.status).toBe(403);

      console.log('OK: rol no administrador rechazado.');

      // 3. Consulta autorizada.
      const respuesta = await request(app)
        .get('/api/kpis')
        .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(respuesta.status).toBe(200);
      expect(Array.isArray(respuesta.body.kpis)).toBe(true);
      expect(respuesta.body.total).toBe(
        respuesta.body.kpis.length
      );

      const indicadores = respuesta.body.kpis as Array<{
        id: number;
        empresa_id: number;
        nombre: string;
      }>;

      // Ningún KPI de otra empresa puede aparecer.
      expect(
        indicadores.every(
          kpi => Number(kpi.empresa_id) === empresaPropiaId
        )
      ).toBe(true);

      expect(
        indicadores.some(
          kpi => Number(kpi.id) === Number(propio.id)
        )
      ).toBe(true);

      expect(
        indicadores.some(
          kpi => Number(kpi.id) === Number(ajeno.id)
        )
      ).toBe(false);

      console.log('OK: KPI propio visible.');
      console.log('OK: KPI de otra empresa oculto.');
      console.log('OK: aislamiento HTTP verificado.');
    } finally {
      try {
        await verificarBase();

        // Buscar exclusivamente los nombres únicos de esta prueba.
        const temporales = await KpiDefinicion.findAll({
          where: {
            nombre: [nombrePropio, nombreAjeno],
          },
        });

        if (temporales.length > 2) {
          throw new Error(
            'BLOQUEADO: demasiados registros temporales.'
          );
        }

        for (const registro of temporales) {
          const identidad = registrosCreados.find(
            item =>
              item.id === Number(registro.id) &&
              item.nombre === registro.nombre &&
              item.empresa_id === Number(registro.empresa_id)
          );

          if (!identidad) {
            throw new Error(
              'BLOQUEADO: identidad temporal no coincide.'
            );
          }

          await registro.destroy();
        }

        const restantes = await KpiDefinicion.count({
          where: {
            nombre: [nombrePropio, nombreAjeno],
          },
        });

        expect(restantes).toBe(0);

        console.log('OK: limpieza temporal confirmada.');
      } finally {
        await sequelize.close();
      }
    }
  }, 90000);
});
