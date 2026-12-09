// tests/integration/metas-kpi-multiempresa.test.ts

import { randomUUID } from 'node:crypto';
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

interface KpiTemporal {
  id: number;
  empresa_id: number;
  nombre: string;
  metasPermitidas: Set<string>;
  periodosPermitidos: Set<string>;
}

describe('Integración MySQL - metas KPI multiempresa', () => {
  it('protege metas, cumplimiento y concurrencia', async () => {
    if (
      process.env.DB_NAME !== BASE ||
      !['127.0.0.1', 'localhost', '::1'].includes(
        process.env.DB_HOST ?? ''
      )
    ) {
      throw new Error('BLOQUEADO: entorno MySQL no autorizado.');
    }

    const {
      sequelize,
      KpiDefinicion,
      KpiPeriodo,
      KpiMeta,
      KpiVariable,
      KpiValorVariable,
    } = await import('../../src/models');

    const {
      crearMetaKpi,
      consultarCumplimientoKpi,
    } = await import('../../src/services/kpiMetas.service');

    const uuid = randomUUID();

    const nombrePropio = `TEST-META-PROPIO-${uuid}`;
    const nombreAjeno = `TEST-META-AJENO-${uuid}`;
    const nombreConcurrente = `TEST-META-CONCURRENTE-${uuid}`;

    const kpis: KpiTemporal[] = [];

    const claveMeta = (
      inicio: string,
      fin: string | null,
      objetivo: string,
      criterio: string
    ): string => `${inicio}|${fin ?? 'NULL'}|${Number(objetivo)}|${criterio}`;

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

      const administradores =
        await sequelize.query<Administrador>(
          `SELECT
             u.id AS administrador_id,
             f.empresa_id AS empresa_id
           FROM usuarios u
           JOIN faenas f ON f.id = u.faena_id
           JOIN empresas e ON e.id = f.empresa_id
           WHERE u.rol_id = 1
             AND u.activo = 1
             AND e.activo = 1
           ORDER BY u.id LIMIT 1`,
          { type: QueryTypes.SELECT }
        );

      expect(administradores).toHaveLength(1);

      const administradorId =
        Number(administradores[0].administrador_id);

      const empresaId =
        Number(administradores[0].empresa_id);

      const empresasAjenas =
        await sequelize.query<EmpresaAjena>(
          `SELECT id FROM empresas
           WHERE id <> :empresaId AND activo = 1
           ORDER BY id LIMIT 1`,
          {
            replacements: { empresaId },
            type: QueryTypes.SELECT,
          }
        );

      expect(empresasAjenas).toHaveLength(1);

      const empresaAjenaId = Number(empresasAjenas[0].id);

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
        metasPermitidas: new Set([
          claveMeta(
            '2026-01-01', '2026-12-31', '95', 'mayor_igual'
          ),
          claveMeta(
            '2027-01-01', null, '5', 'menor_igual'
          ),
        ]),
        periodosPermitidos: new Set([
          '2026-11-01|2026-11-30',
          '2027-02-01|2027-02-28',
        ]),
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
        metasPermitidas: new Set(),
        periodosPermitidos: new Set(),
      });

      const concurrente = await KpiDefinicion.create({
        empresa_id: empresaId,
        faena_id: null,
        nombre: nombreConcurrente,
      });

      const concurrenteId = Number(concurrente.id);

      kpis.push({
        id: concurrenteId,
        empresa_id: empresaId,
        nombre: nombreConcurrente,
        metasPermitidas: new Set([
          claveMeta(
            '2028-01-01', '2028-12-31', '80', 'mayor_igual'
          ),
          claveMeta(
            '2028-06-01', '2029-01-31', '90', 'mayor_igual'
          ),
        ]),
        periodosPermitidos: new Set(),
      });

      console.log('OK: tres KPIs temporales preparados.');

      // Aislamiento multiempresa.
      await expect(
        crearMetaKpi(administradorId, ajenoId, {
          valor_objetivo: '95',
          criterio: 'mayor_igual',
          fecha_inicio: '2026-01-01',
          fecha_fin: '2026-12-31',
        })
      ).rejects.toMatchObject({ estadoHttp: 404 });

      expect(
        await KpiMeta.count({ where: { kpi_id: ajenoId } })
      ).toBe(0);

      console.log('OK: meta en KPI ajeno bloqueada.');

      // Meta propia.
      const meta = await crearMetaKpi(
        administradorId,
        propioId,
        {
          valor_objetivo: '95.000000',
          criterio: 'mayor_igual',
          fecha_inicio: '2026-01-01',
          fecha_fin: '2026-12-31',
        }
      );

      expect(Number(meta.valor_objetivo)).toBe(95);

      console.log('OK: meta propia creada.');

      // Metas repetidas o superpuestas no son válidas.
      await expect(
        crearMetaKpi(administradorId, propioId, {
          valor_objetivo: '98',
          criterio: 'mayor_igual',
          fecha_inicio: '2026-06-01',
          fecha_fin: '2027-02-28',
        })
      ).rejects.toMatchObject({ estadoHttp: 409 });

      console.log('OK: vigencia superpuesta rechazada.');

      // Meta consecutiva con vigencia abierta.
      const metaAbierta = await crearMetaKpi(
        administradorId,
        propioId,
        {
          valor_objetivo: '5',
          criterio: 'menor_igual',
          fecha_inicio: '2027-01-01',
          fecha_fin: null,
        }
      );

      expect(metaAbierta.fecha_fin).toBeNull();

      console.log('OK: meta abierta y consecutiva permitida.');

      // Período calculado de prueba: 90 frente a meta 95.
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

      const cumplimiento = await consultarCumplimientoKpi(
        administradorId,
        propioId,
        Number(periodo.id)
      );

      expect(cumplimiento).toMatchObject({
        kpi_id: propioId,
        periodo_id: Number(periodo.id),
        meta_id: Number(meta.id),
        resultado: 90,
        valor_objetivo: 95,
        criterio: 'mayor_igual',
        cumple: false,
        brecha: -5,
        version_formula: 2,
      });

      console.log('OK: resultado 90 frente a meta 95 no cumple.');

      // Segundo período: un valor inferior a la meta sí cumple.
      const periodoBajo = await KpiPeriodo.create({
        kpi_id: propioId,
        periodo_inicio: '2027-02-01',
        periodo_fin: '2027-02-28',
        estado: 'calculado',
        resultado: 3,
        version_formula: 2,
        fecha_calculo: new Date(),
      });

      const cumplimientoBajo = await consultarCumplimientoKpi(
        administradorId,
        propioId,
        Number(periodoBajo.id)
      );

      expect(cumplimientoBajo).toMatchObject({
        valor_objetivo: 5,
        criterio: 'menor_igual',
        cumple: true,
        brecha: -2,
      });

      console.log('OK: meta de disminución evaluada correctamente.');

      await expect(
        consultarCumplimientoKpi(
          administradorId,
          ajenoId,
          Number(periodo.id)
        )
      ).rejects.toMatchObject({ estadoHttp: 404 });

      console.log('OK: consulta de cumplimiento ajeno bloqueada.');

      // Concurrencia: dos metas superpuestas del mismo KPI.
      const resultados = await Promise.allSettled([
        crearMetaKpi(administradorId, concurrenteId, {
          valor_objetivo: '80',
          criterio: 'mayor_igual',
          fecha_inicio: '2028-01-01',
          fecha_fin: '2028-12-31',
        }),
        crearMetaKpi(administradorId, concurrenteId, {
          valor_objetivo: '90',
          criterio: 'mayor_igual',
          fecha_inicio: '2028-06-01',
          fecha_fin: '2029-01-31',
        }),
      ]);

      const exitosos = resultados.filter(
        resultado => resultado.status === 'fulfilled'
      );

      const rechazados = resultados.filter(
        resultado => resultado.status === 'rejected'
      );

      expect(exitosos).toHaveLength(1);
      expect(rechazados).toHaveLength(1);

      for (const resultado of rechazados) {
        if (resultado.status === 'rejected') {
          expect(resultado.reason).toMatchObject({
            estadoHttp: 409,
          });
        }
      }

      expect(
        await KpiMeta.count({
          where: { kpi_id: concurrenteId },
        })
      ).toBe(1);

      console.log('OK: concurrencia MySQL controlada.');
      console.log('OK: integración de metas y cumplimiento superada.');
    } finally {
      const inicioLimpieza = Date.now();

      try {
        await verificarBase();

        const registros = [];

        // Comprobar todos los registros antes de borrar alguno.
        for (const temporal of [...kpis].reverse()) {
          const kpi = await KpiDefinicion.findByPk(temporal.id);

          if (
            !kpi ||
            Number(kpi.empresa_id) !== temporal.empresa_id ||
            kpi.nombre !== temporal.nombre
          ) {
            throw new Error(
              'BLOQUEADO: identidad del KPI temporal incorrecta.'
            );
          }

          const metas = await KpiMeta.findAll({
            where: { kpi_id: temporal.id },
          });

          const periodos = await KpiPeriodo.findAll({
            where: { kpi_id: temporal.id },
          });

          if (
            metas.length > temporal.metasPermitidas.size ||
            periodos.length > temporal.periodosPermitidos.size
          ) {
            throw new Error(
              'BLOQUEADO: cantidad de registros inesperada.'
            );
          }

          for (const meta of metas) {
            const clave = claveMeta(
              meta.fecha_inicio,
              meta.fecha_fin,
              meta.valor_objetivo,
              meta.criterio
            );

            if (
              Number(meta.kpi_id) !== temporal.id ||
              !temporal.metasPermitidas.has(clave)
            ) {
              throw new Error(
                'BLOQUEADO: meta temporal inesperada.'
              );
            }
          }

          for (const periodo of periodos) {
            const clave =
              `${periodo.periodo_inicio}|${periodo.periodo_fin}`;

            if (
              Number(periodo.kpi_id) !== temporal.id ||
              !temporal.periodosPermitidos.has(clave)
            ) {
              throw new Error(
                'BLOQUEADO: período temporal inesperado.'
              );
            }
          }

          const variables = await KpiVariable.count({
            where: { kpi_id: temporal.id },
          });

          if (variables !== 0) {
            throw new Error('BLOQUEADO: variable inesperada.');
          }

          for (const periodo of periodos) {
            const valores = await KpiValorVariable.count({
              where: { periodo_id: periodo.id },
            });

            if (valores !== 0) {
              throw new Error(
                'BLOQUEADO: período contiene valores.'
              );
            }
          }

          registros.push({ kpi, metas, periodos });
        }

        // Borrar únicamente los registros verificados.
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
              nombre: [
                nombrePropio,
                nombreAjeno,
                nombreConcurrente,
              ],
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
