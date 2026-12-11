import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { describe, expect, it } from 'vitest';

const BASE = 'prisma_test_empresas_externas';

describe('HTTP - consulta segura de metas KPI', () => {
  it('protege las metas entre empresas y conserva los datos', async () => {
    if (
      process.env.DB_NAME !== BASE ||
      !['127.0.0.1', 'localhost', '::1'].includes(
        process.env.DB_HOST ?? ''
      )
    ) {
      throw new Error('BLOQUEADO: entorno MySQL no autorizado.');
    }

    const secreto = process.env.JWT_SECRET;

    if (!secreto || secreto.length < 32) {
      throw new Error('JWT_SECRET de pruebas inválido.');
    }

    const { sequelize, KpiDefinicion, KpiMeta } =
      await import('../../src/models');

    const { default: app } =
      await import('../../src/app');

    const sufijo = randomUUID();

    const temporales: Array<{
      id: number;
      empresa_id: number;
      nombre: string;
      meta_id: number | null;
    }> = [];

    const verificarBase = async () => {
      const filas = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        { type: QueryTypes.SELECT }
      );

      if (filas[0]?.nombre !== BASE) {
        throw new Error('BLOQUEADO: conexión MySQL incorrecta.');
      }
    };

    try {
      await verificarBase();

      const administradores = await sequelize.query<{
        administrador_id: number;
        empresa_id: number;
      }>(
        `SELECT u.id AS administrador_id,
                f.empresa_id
         FROM usuarios u
         JOIN faenas f ON f.id = u.faena_id
         JOIN empresas e ON e.id = f.empresa_id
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

      const empresasAjenas = await sequelize.query<{
        id: number;
      }>(
        `SELECT id
         FROM empresas
         WHERE id <> :empresaId
           AND activo = 1
         LIMIT 1`,
        {
          replacements: { empresaId },
          type: QueryTypes.SELECT,
        }
      );

      expect(empresasAjenas).toHaveLength(1);

      const empresaAjenaId =
        Number(empresasAjenas[0].id);

      for (const datos of [
        {
          empresa_id: empresaId,
          nombre: `TEST-CONSULTA-META-${sufijo}`,
        },
        {
          empresa_id: empresaAjenaId,
          nombre: `TEST-CONSULTA-META-AJENA-${sufijo}`,
        },
      ]) {
        const kpi = await KpiDefinicion.create({
          ...datos,
          faena_id: null,
        });

        temporales.push({
          id: Number(kpi.id),
          empresa_id: datos.empresa_id,
          nombre: datos.nombre,
          meta_id: null,
        });
      }

      const propioId = temporales[0].id;
      const ajenoId = temporales[1].id;

      for (const [indice, kpiId] of [
        propioId,
        ajenoId,
      ].entries()) {
        const meta = await KpiMeta.create({
          kpi_id: kpiId,
          valor_objetivo: indice === 0 ? '95' : '80',
          criterio: 'mayor_igual',
          fecha_inicio: '2026-11-01',
          fecha_fin: '2026-11-30',
        });

        temporales[indice].meta_id = Number(meta.id);
      }

      console.log('OK: metas temporales creadas.');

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

      const ruta = `/api/kpis/${propioId}/metas`;

      const sinToken = await request(app).get(ruta);
      expect(sinToken.status).toBe(401);

      const sinPermisos = await request(app)
        .get(ruta)
        .set('Authorization', `Bearer ${tokenNoAdmin}`);
      expect(sinPermisos.status).toBe(403);

      const invalido = await request(app)
        .get('/api/kpis/abc/metas')
        .set('Authorization', `Bearer ${tokenAdmin}`);
      expect(invalido.status).toBe(400);

      console.log('OK: autenticación y validación HTTP.');

      const ajeno = await request(app)
        .get(`/api/kpis/${ajenoId}/metas`)
        .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(ajeno.status).toBe(404);

      console.log('OK: acceso multiempresa protegido.');

      const respuesta = await request(app)
        .get(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.kpi_id).toBe(propioId);
      expect(respuesta.body.total).toBe(1);

      expect(respuesta.body.metas[0]).toMatchObject({
        id: temporales[0].meta_id,
        kpi_id: propioId,
        criterio: 'mayor_igual',
      });

      expect(
        Number(respuesta.body.metas[0].valor_objetivo)
      ).toBe(95);

      expect(
        respuesta.body.metas.some(
          (meta: { kpi_id: number }) =>
            Number(meta.kpi_id) === ajenoId
        )
      ).toBe(false);

      console.log('OK: meta 95 recuperada vía HTTP.');

      const persistida = await KpiMeta.findByPk(
        temporales[0].meta_id
      );

      expect(Number(persistida?.valor_objetivo)).toBe(95);
      expect(persistida?.criterio).toBe('mayor_igual');

      console.log('OK: consulta sin modificar MySQL.');
    } finally {
      try {
        await verificarBase();

        // Verificar todas las identidades antes de borrar.
        for (const temporal of temporales) {
          const kpi = await KpiDefinicion.findByPk(
            temporal.id
          );

          if (
            !kpi ||
            kpi.nombre !== temporal.nombre ||
            Number(kpi.empresa_id) !== temporal.empresa_id
          ) {
            throw new Error(
              'BLOQUEADO: identidad del KPI no coincide.'
            );
          }

          if (temporal.meta_id !== null) {
            const meta = await KpiMeta.findByPk(
              temporal.meta_id
            );

            if (
              !meta ||
              Number(meta.kpi_id) !== temporal.id
            ) {
              throw new Error(
                'BLOQUEADO: identidad de meta no coincide.'
              );
            }
          }
        }

        for (const temporal of temporales.reverse()) {
          if (temporal.meta_id !== null) {
            await KpiMeta.destroy({
              where: {
                id: temporal.meta_id,
                kpi_id: temporal.id,
              },
            });
          }

          await KpiDefinicion.destroy({
            where: {
              id: temporal.id,
              nombre: temporal.nombre,
              empresa_id: temporal.empresa_id,
            },
          });
        }

        console.log('OK: limpieza temporal confirmada.');
      } finally {
        await sequelize.close();
      }
    }
  }, 180000);
});
