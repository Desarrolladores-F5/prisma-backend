// tests/integration/http-metas-kpi-multiempresa.test.ts

import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { describe, expect, it } from 'vitest';

const BASE = 'prisma_test_empresas_externas';

interface Administrador {
  administrador_id: number;
  empresa_id: number;
}

interface EmpresaAjena {
  id: number;
}

describe('HTTP - metas y cumplimiento KPI multiempresa', () => {
  it('protege creación y consulta con JWT y MySQL', async () => {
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

    const {
      sequelize,
      KpiDefinicion,
      KpiPeriodo,
      KpiMeta,
      KpiVariable,
      KpiValorVariable,
    } = await import('../../src/models');

    const { default: app } = await import('../../src/app');

    const uuid = randomUUID();
    const nombrePropio = `TEST-HTTP-META-PROPIO-${uuid}`;
    const nombreAjeno = `TEST-HTTP-META-AJENO-${uuid}`;

    const kpis: Array<{
      id: number;
      empresa_id: number;
      nombre: string;
    }> = [];

    const verificarBase = async (): Promise<void> => {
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

      const administradores = await sequelize.query<Administrador>(
        `SELECT u.id AS administrador_id,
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

      const ajenas = await sequelize.query<EmpresaAjena>(
        `SELECT id FROM empresas
         WHERE id <> :empresaId AND activo = 1
         ORDER BY id LIMIT 1`,
        {
          replacements: { empresaId },
          type: QueryTypes.SELECT,
        }
      );

      expect(ajenas).toHaveLength(1);

      const empresaAjenaId = Number(ajenas[0].id);

      const propio = await KpiDefinicion.create({
        empresa_id: empresaId,
        faena_id: null,
        nombre: nombrePropio,
      });

      const propioId = Number(propio.id);

      kpis.push({
        id: propioId,
        empresa_id: empresaId,
        nombre: nombrePropio,
      });

      const ajeno = await KpiDefinicion.create({
        empresa_id: empresaAjenaId,
        faena_id: null,
        nombre: nombreAjeno,
      });

      const ajenoId = Number(ajeno.id);

      kpis.push({
        id: ajenoId,
        empresa_id: empresaAjenaId,
        nombre: nombreAjeno,
      });

      const periodo = await KpiPeriodo.create({
        kpi_id: propioId,
        periodo_inicio: '2026-11-01',
        periodo_fin: '2026-11-30',
        estado: 'calculado',
        resultado: 90,
        version_formula: 2,
        formula_utilizada: '(REALIZADAS / PROGRAMADAS) * 100',
        fecha_calculo: new Date(),
      });

      const periodoId = Number(periodo.id);

      console.log('OK: KPIs y período temporal preparados.');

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

      const rutaMetas = `/api/kpis/${propioId}/metas`;
      const rutaCumplimiento =
        `/api/kpis/${propioId}/periodos/${periodoId}/cumplimiento`;

      const datosMeta = {
        valor_objetivo: '95.000000',
        criterio: 'mayor_igual',
        fecha_inicio: '2026-01-01',
        fecha_fin: '2026-12-31',
      };

      const autorizado = (solicitud: any) =>
        solicitud.set('Authorization', `Bearer ${tokenAdmin}`);

      // 1. JWT obligatorio para ambos endpoints.
      expect(
        (await request(app).post(rutaMetas).send(datosMeta)).status
      ).toBe(401);

      expect(
        (await request(app).get(rutaCumplimiento)).status
      ).toBe(401);

      console.log('OK: JWT obligatorio.');

      // 2. Administrador obligatorio.
      expect(
        (await request(app)
          .post(rutaMetas)
          .set('Authorization', `Bearer ${tokenNoAdmin}`)
          .send(datosMeta)).status
      ).toBe(403);

      expect(
        (await request(app)
          .get(rutaCumplimiento)
          .set('Authorization', `Bearer ${tokenNoAdmin}`)).status
      ).toBe(403);

      console.log('OK: rol no autorizado rechazado.');

      // 3. Identificadores inválidos.
      expect(
        (await autorizado(
          request(app).post('/api/kpis/abc/metas')
        ).send(datosMeta)).status
      ).toBe(400);

      expect(
        (await autorizado(
          request(app).get(
            `/api/kpis/${propioId}/periodos/abc/cumplimiento`
          )
        )).status
      ).toBe(400);

      console.log('OK: identificadores inválidos rechazados.');

      // 4. Protección multiempresa.
      expect(
        (await autorizado(
          request(app).post(`/api/kpis/${ajenoId}/metas`)
        ).send(datosMeta)).status
      ).toBe(404);

      expect(
        (await autorizado(
          request(app).get(
            `/api/kpis/${ajenoId}/periodos/${periodoId}/cumplimiento`
          )
        )).status
      ).toBe(404);

      expect(
        await KpiMeta.count({ where: { kpi_id: ajenoId } })
      ).toBe(0);

      console.log('OK: aislamiento multiempresa verificado.');

      // 5. Campos internos y objetivos inválidos.
      expect(
        (await autorizado(
          request(app).post(rutaMetas)
        ).send({
          ...datosMeta,
          empresa_id: empresaAjenaId,
        })).status
      ).toBe(400);

      expect(
        (await autorizado(
          request(app).post(rutaMetas)
        ).send({
          ...datosMeta,
          valor_objetivo: '95.1234567',
        })).status
      ).toBe(400);

      console.log('OK: campos y valores inválidos rechazados.');

      // 6. Todavía no existe una meta vigente.
      expect(
        (await autorizado(
          request(app).get(rutaCumplimiento)
        )).status
      ).toBe(409);

      console.log('OK: ausencia de meta detectada.');

      // 7. Crear meta autorizada.
      const creada = await autorizado(
        request(app).post(rutaMetas)
      ).send(datosMeta);

      expect(creada.status).toBe(201);

      expect(creada.body.meta).toMatchObject({
        kpi_id: propioId,
        criterio: 'mayor_igual',
        fecha_inicio: '2026-01-01',
        fecha_fin: '2026-12-31',
      });

      const metaId = Number(creada.body.meta.id);

      expect(Number.isSafeInteger(metaId)).toBe(true);
      expect(metaId).toBeGreaterThan(0);
      expect(Number(creada.body.meta.valor_objetivo)).toBe(95);

      console.log('OK: meta creada mediante HTTP.');

      // 8. Vigencias duplicadas o superpuestas.
      expect(
        (await autorizado(
          request(app).post(rutaMetas)
        ).send(datosMeta)).status
      ).toBe(409);

      expect(
        (await autorizado(
          request(app).post(rutaMetas)
        ).send({
          ...datosMeta,
          fecha_inicio: '2026-06-01',
          fecha_fin: '2027-02-28',
        })).status
      ).toBe(409);

      expect(
        await KpiMeta.count({ where: { kpi_id: propioId } })
      ).toBe(1);

      console.log('OK: vigencias superpuestas rechazadas.');

      // 9. Consultar cumplimiento real.
      const respuesta = await autorizado(
        request(app).get(rutaCumplimiento)
      );

      expect(respuesta.status).toBe(200);

      expect(respuesta.body.cumplimiento).toMatchObject({
        kpi_id: propioId,
        periodo_id: periodoId,
        meta_id: metaId,
        resultado: 90,
        valor_objetivo: 95,
        criterio: 'mayor_igual',
        cumple: false,
        brecha: -5,
        version_formula: 2,
      });

      const persistido = await KpiPeriodo.findByPk(periodoId);

      expect(persistido?.resultado).toBe(90);
      expect(persistido?.estado).toBe('calculado');

      console.log('OK: resultado 90 versus meta 95 evaluado.');
      console.log('OK: cumplimiento HTTP validado.');
    } finally {
      const inicioLimpieza = Date.now();

      try {
        await verificarBase();

        const registros = [];

        // Verificar todas las identidades antes de eliminar.
        for (const temporal of [...kpis].reverse()) {
          const kpi = await KpiDefinicion.findByPk(temporal.id);

          if (
            !kpi ||
            Number(kpi.empresa_id) !== temporal.empresa_id ||
            kpi.nombre !== temporal.nombre
          ) {
            throw new Error(
              'BLOQUEADO: identidad de KPI temporal incorrecta.'
            );
          }

          const metas = await KpiMeta.findAll({
            where: { kpi_id: temporal.id },
          });

          const periodos = await KpiPeriodo.findAll({
            where: { kpi_id: temporal.id },
          });

          const esPropio = temporal.nombre === nombrePropio;

          if (
            metas.length > (esPropio ? 1 : 0) ||
            periodos.length > (esPropio ? 1 : 0)
          ) {
            throw new Error(
              'BLOQUEADO: cantidad de registros inesperada.'
            );
          }

          for (const meta of metas) {
            if (
              !esPropio ||
              Number(meta.kpi_id) !== temporal.id ||
              Number(meta.valor_objetivo) !== 95 ||
              meta.criterio !== 'mayor_igual' ||
              meta.fecha_inicio !== '2026-01-01' ||
              meta.fecha_fin !== '2026-12-31'
            ) {
              throw new Error('BLOQUEADO: meta inesperada.');
            }
          }

          for (const p of periodos) {
            if (
              !esPropio ||
              Number(p.kpi_id) !== temporal.id ||
              p.periodo_inicio !== '2026-11-01' ||
              p.periodo_fin !== '2026-11-30' ||
              p.estado !== 'calculado' ||
              Number(p.resultado) !== 90
            ) {
              throw new Error('BLOQUEADO: período inesperado.');
            }

            if (
              await KpiValorVariable.count({
                where: { periodo_id: p.id },
              })
            ) {
              throw new Error(
                'BLOQUEADO: período contiene valores.'
              );
            }
          }

          if (
            await KpiVariable.count({
              where: { kpi_id: temporal.id },
            })
          ) {
            throw new Error('BLOQUEADO: KPI contiene variables.');
          }

          registros.push({ kpi, metas, periodos });
        }

        for (const registro of registros) {
          for (const meta of registro.metas) {
            await meta.destroy();
          }

          for (const periodo of registro.periodos) {
            await periodo.destroy();
          }

          await registro.kpi.destroy();
        }

        expect(
          await KpiDefinicion.count({
            where: {
              nombre: [nombrePropio, nombreAjeno],
            },
          })
        ).toBe(0);

        console.log(
          `OK: limpieza temporal confirmada en ${
            Date.now() - inicioLimpieza
          }ms.`
        );
      } finally {
        await sequelize.close();
      }
    }
  }, 180000);
});
