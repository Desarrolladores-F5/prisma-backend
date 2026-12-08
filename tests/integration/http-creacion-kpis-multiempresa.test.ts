// tests/integration/http-creacion-kpis-multiempresa.test.ts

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

describe('HTTP - creación segura de PRISMA KPIs', () => {
  it('protege el endpoint y crea indicadores solo para la empresa autorizada', async () => {
    if (process.env.DB_NAME !== BASE_PERMITIDA) {
      throw new Error('BLOQUEADO: base de datos no autorizada.');
    }

    if (
      !['localhost', '127.0.0.1', '::1'].includes(
        process.env.DB_HOST ?? ''
      )
    ) {
      throw new Error('BLOQUEADO: se requiere MySQL local.');
    }

    const secreto = process.env.JWT_SECRET;

    if (!secreto || secreto.length < 32) {
      throw new Error('JWT_SECRET de pruebas inválido.');
    }

    const { sequelize, KpiDefinicion } =
      await import('../../src/models');

    const { default: app } =
      await import('../../src/app');

    const nombre = `TEST-HTTP-KPI-${randomUUID()}`;

    let empresaAutorizadaId: number | null = null;

    const verificarBase = async (): Promise<void> => {
      const registros = await sequelize.query<{
        nombre: string;
      }>(
        'SELECT DATABASE() AS nombre',
        { type: QueryTypes.SELECT }
      );

      if (registros[0]?.nombre !== BASE_PERMITIDA) {
        throw new Error('BLOQUEADO: conexión MySQL incorrecta.');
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

      const administradorId = Number(
        administradores[0].administrador_id
      );

      empresaAutorizadaId = Number(
        administradores[0].empresa_id
      );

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

      // 1. Solicitud sin autenticación.
      const sinToken = await request(app)
        .post('/api/kpis')
        .send({ nombre });

      expect(sinToken.status).toBe(401);

      console.log('OK: solicitud sin JWT rechazada.');

      // 2. Rol no autorizado.
      const sinRol = await request(app)
        .post('/api/kpis')
        .set('Authorization', `Bearer ${tokenNoAdmin}`)
        .send({ nombre });

      expect(sinRol.status).toBe(403);

      console.log('OK: rol no administrador rechazado.');

      // 3. Creación autorizada.
      const respuesta = await request(app)
        .post('/api/kpis')
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          nombre,
          descripcion: 'Prueba HTTP de PRISMA KPIs',
          unidad: 'porcentaje',
          periodicidad: 'mensual',
        });

      expect(respuesta.status).toBe(201);
      expect(respuesta.body.kpi?.nombre).toBe(nombre);
      expect(
        Number(respuesta.body.kpi?.empresa_id)
      ).toBe(empresaAutorizadaId);

      const kpiId = Number(respuesta.body.kpi?.id);

      expect(Number.isSafeInteger(kpiId)).toBe(true);
      expect(kpiId).toBeGreaterThan(0);

      const registro = await KpiDefinicion.findByPk(kpiId);

      expect(registro).not.toBeNull();
      expect(registro?.nombre).toBe(nombre);
      expect(Number(registro?.empresa_id)).toBe(
        empresaAutorizadaId
      );

      console.log('OK: KPI creado por HTTP en empresa propia.');

      // 4. El cliente intenta imponer otra empresa.
      const empresaAjena = await request(app)
        .post('/api/kpis')
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          nombre: `${nombre}-EMPRESA-AJENA`,
          empresa_id: 999999,
        });

      expect(empresaAjena.status).toBe(400);

      console.log('OK: empresa_id del cliente rechazado.');

      // 5. Faena inexistente o no autorizada.
      const faenaInvalida = await request(app)
        .post('/api/kpis')
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          nombre: `${nombre}-FAENA-INVALIDA`,
          faena_id: 4294967295,
        });

      expect(faenaInvalida.status).toBe(403);

      console.log('OK: faena no autorizada rechazada.');

      // Verificar que solo se creó el KPI legítimo.
      const temporales = await KpiDefinicion.findAll({
        where: {
          empresa_id: empresaAutorizadaId,
        },
        attributes: ['id', 'nombre'],
      });

      const relacionados = temporales.filter(
        (kpi) => kpi.nombre.startsWith(nombre)
      );

      expect(relacionados).toHaveLength(1);
      expect(Number(relacionados[0].id)).toBe(kpiId);

      console.log('OK: solicitudes rechazadas sin registros.');
    } finally {
      try {
        await verificarBase();

        // Limpieza exclusiva de los registros de esta prueba.
        const [temporales] = await sequelize.query(
          `SELECT id, empresa_id, nombre
           FROM kpi_definiciones
           WHERE nombre IN (
             :nombre,
             :nombreEmpresa,
             :nombreFaena
           )`,
          {
            replacements: {
              nombre,
              nombreEmpresa: `${nombre}-EMPRESA-AJENA`,
              nombreFaena: `${nombre}-FAENA-INVALIDA`,
            },
          }
        );

        if (temporales.length > 1) {
          throw new Error(
            'BLOQUEADO: se encontraron múltiples KPIs temporales.'
          );
        }

        for (const temporal of temporales as Array<{
          id: number;
          empresa_id: number;
          nombre: string;
        }>) {
          if (
            temporal.nombre !== nombre ||
            Number(temporal.empresa_id) !== empresaAutorizadaId
          ) {
            throw new Error(
              'BLOQUEADO: identidad de registro temporal incorrecta.'
            );
          }

          await KpiDefinicion.destroy({
            where: {
              id: temporal.id,
              empresa_id: empresaAutorizadaId,
              nombre,
            },
          });
        }

        const [restantes] = await sequelize.query(
          `SELECT COUNT(*) AS total
           FROM kpi_definiciones
           WHERE nombre IN (
             :nombre,
             :nombreEmpresa,
             :nombreFaena
           )`,
          {
            replacements: {
              nombre,
              nombreEmpresa: `${nombre}-EMPRESA-AJENA`,
              nombreFaena: `${nombre}-FAENA-INVALIDA`,
            },
          }
        );

        expect(
          Number((restantes[0] as { total: number }).total)
        ).toBe(0);

        console.log('OK: limpieza HTTP verificada.');
      } finally {
        await sequelize.close();
      }
    }
  }, 90000);
});
