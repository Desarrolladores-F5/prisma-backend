// tests/integration/resultados-kpi-multiempresa.test.ts

import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { describe, expect, it } from 'vitest';

const BASE = 'prisma_test_empresas_externas';

interface Administrador {
  administrador_id: number;
  empresa_id: number;
}

interface Empresa {
  id: number;
}

describe('Integración MySQL - resultados KPI multiempresa', () => {
  it('registra valores y calcula resultados seguros', async () => {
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
      KpiVariable,
      KpiPeriodo,
      KpiValorVariable,
    } = await import('../../src/models');

    const {
      crearKpiDefinicion,
    } = await import('../../src/services/kpiDefiniciones.service');

    const {
      crearKpiVariable,
    } = await import('../../src/services/kpiVariables.service');

    const {
      crearKpiPeriodo,
    } = await import('../../src/services/kpiPeriodos.service');

    const {
      configurarFormulaKpi,
    } = await import('../../src/services/configuracionFormulaKpi.service');

    const {
      registrarValorVariableKpi,
      calcularResultadoPeriodoKpi,
    } = await import('../../src/services/kpiResultados.service');

    const uuid = randomUUID();
    const nombrePropio = `TEST-RESULTADO-PROPIO-${uuid}`;
    const nombreAjeno = `TEST-RESULTADO-AJENO-${uuid}`;

    const kpis: Array<{
      id: number;
      empresa_id: number;
      nombre: string;
    }> = [];

    const variablesPermitidas = new Map<number, Set<string>>();
    const periodosPermitidos = new Map<number, Set<string>>();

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

      const admins = await sequelize.query<Administrador>(
        `SELECT u.id AS administrador_id,
                f.empresa_id AS empresa_id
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

      expect(admins).toHaveLength(1);

      const administradorId = Number(admins[0].administrador_id);
      const empresaId = Number(admins[0].empresa_id);

      const ajenas = await sequelize.query<Empresa>(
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

      const propio = await crearKpiDefinicion(
        administradorId,
        {
          nombre: nombrePropio,
          unidad: 'porcentaje',
          periodicidad: 'mensual',
        }
      );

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

      variablesPermitidas.set(
        propioId,
        new Set(['REALIZADAS', 'PROGRAMADAS'])
      );

      periodosPermitidos.set(
        propioId,
        new Set([
          '2026-11-01|2026-11-30',
          '2026-12-01|2026-12-31',
        ])
      );

      console.log('OK: KPIs temporales preparados.');

      const realizadas = await crearKpiVariable(
        administradorId,
        propioId,
        {
          codigo: 'REALIZADAS',
          nombre: 'Actividades realizadas',
        }
      );

      const programadas = await crearKpiVariable(
        administradorId,
        propioId,
        {
          codigo: 'PROGRAMADAS',
          nombre: 'Actividades programadas',
        }
      );

      const formula = '(REALIZADAS / PROGRAMADAS) * 100';

      const configurado = await configurarFormulaKpi(
        administradorId,
        propioId,
        { formula }
      );

      expect(configurado.formula).toBe(formula);

      console.log('OK: variables y fórmula configuradas.');

      const periodo = await crearKpiPeriodo(
        administradorId,
        propioId,
        {
          periodo_inicio: '2026-11-01',
          periodo_fin: '2026-11-30',
        }
      );

      const periodoId = Number(periodo.id);

      const segundoPeriodo = await crearKpiPeriodo(
        administradorId,
        propioId,
        {
          periodo_inicio: '2026-12-01',
          periodo_fin: '2026-12-31',
        }
      );

      const segundoPeriodoId = Number(segundoPeriodo.id);

      console.log('OK: períodos borrador preparados.');

      // 1. Rechazar el registro en un KPI ajeno.
      await expect(
        registrarValorVariableKpi(
          administradorId,
          ajenoId,
          periodoId,
          {
            variable_id: Number(realizadas.id),
            valor: '45',
          }
        )
      ).rejects.toMatchObject({ estadoHttp: 404 });

      console.log('OK: aislamiento multiempresa protegido.');

      // 2. Registrar el primer valor.
      await registrarValorVariableKpi(
        administradorId,
        propioId,
        periodoId,
        {
          variable_id: Number(realizadas.id),
          valor: '45.000000',
        }
      );

      // 3. Impedir calcular si falta una variable obligatoria.
      await expect(
        calcularResultadoPeriodoKpi(
          administradorId,
          propioId,
          periodoId
        )
      ).rejects.toMatchObject({ estadoHttp: 409 });

      console.log('OK: cálculo incompleto rechazado.');

      // 4. Rechazar valores duplicados.
      await expect(
        registrarValorVariableKpi(
          administradorId,
          propioId,
          periodoId,
          {
            variable_id: Number(realizadas.id),
            valor: '46',
          }
        )
      ).rejects.toMatchObject({ estadoHttp: 409 });

      console.log('OK: valor duplicado rechazado.');

      // 5. Completar los valores del primer período.
      await registrarValorVariableKpi(
        administradorId,
        propioId,
        periodoId,
        {
          variable_id: Number(programadas.id),
          valor: '50.000000',
        }
      );

      expect(
        await KpiValorVariable.count({
          where: { periodo_id: periodoId },
        })
      ).toBe(2);

      // 6. Calcular y persistir el 90 %.
      const calculado = await calcularResultadoPeriodoKpi(
        administradorId,
        propioId,
        periodoId
      );

      expect(calculado.resultado).toBe(90);
      expect(calculado.estado).toBe('calculado');
      expect(calculado.formula_utilizada).toBe(formula);
      expect(Number(calculado.version_formula)).toBe(
        Number(configurado.version_formula)
      );

      const persistido = await KpiPeriodo.findByPk(periodoId);

      expect(persistido?.resultado).toBe(90);
      expect(persistido?.estado).toBe('calculado');
      expect(persistido?.formula_utilizada).toBe(formula);
      expect(persistido?.fecha_calculo).not.toBeNull();

      console.log('OK: resultado 90 persistido en MySQL.');
      console.log('OK: fórmula y versión conservadas.');

      // 7. Bloquear cambios posteriores al cálculo.
      await expect(
        registrarValorVariableKpi(
          administradorId,
          propioId,
          periodoId,
          {
            variable_id: Number(realizadas.id),
            valor: '47',
          }
        )
      ).rejects.toMatchObject({ estadoHttp: 409 });

      await expect(
        calcularResultadoPeriodoKpi(
          administradorId,
          propioId,
          periodoId
        )
      ).rejects.toMatchObject({ estadoHttp: 409 });

      console.log('OK: período calculado protegido.');

      // 8. División por cero en otro período.
      await registrarValorVariableKpi(
        administradorId,
        propioId,
        segundoPeriodoId,
        {
          variable_id: Number(realizadas.id),
          valor: '45',
        }
      );

      await registrarValorVariableKpi(
        administradorId,
        propioId,
        segundoPeriodoId,
        {
          variable_id: Number(programadas.id),
          valor: '0',
        }
      );

      await expect(
        calcularResultadoPeriodoKpi(
          administradorId,
          propioId,
          segundoPeriodoId
        )
      ).rejects.toMatchObject({ estadoHttp: 422 });

      const sinCalcular = await KpiPeriodo.findByPk(
        segundoPeriodoId
      );

      expect(sinCalcular?.estado).toBe('borrador');
      expect(sinCalcular?.resultado).toBeNull();

      console.log('OK: división por cero sin guardar resultado.');
      console.log('OK: integración MySQL de resultados superada.');
    } finally {
      const inicio = Date.now();

      try {
        await verificarBase();

        // Verificar las identidades y relaciones ANTES de borrar.
        const registros = [];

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

          const variables = await KpiVariable.findAll({
            where: { kpi_id: temporal.id },
          });

          const periodos = await KpiPeriodo.findAll({
            where: { kpi_id: temporal.id },
          });

          const codigos =
            variablesPermitidas.get(temporal.id) ??
            new Set<string>();

          const intervalos =
            periodosPermitidos.get(temporal.id) ??
            new Set<string>();

          if (
            variables.length > codigos.size ||
            periodos.length > intervalos.size
          ) {
            throw new Error(
              'BLOQUEADO: registros temporales inesperados.'
            );
          }

          for (const variable of variables) {
            if (
              Number(variable.kpi_id) !== temporal.id ||
              !codigos.has(variable.codigo)
            ) {
              throw new Error(
                'BLOQUEADO: variable inesperada.'
              );
            }
          }

          const idsVariables = new Set(
            variables.map(variable => Number(variable.id))
          );

          const valores = [];

          for (const periodo of periodos) {
            const clave =
              `${periodo.periodo_inicio}|${periodo.periodo_fin}`;

            if (
              Number(periodo.kpi_id) !== temporal.id ||
              !intervalos.has(clave)
            ) {
              throw new Error(
                'BLOQUEADO: período inesperado.'
              );
            }

            const valoresPeriodo = await KpiValorVariable.findAll({
              where: { periodo_id: periodo.id },
            });

            for (const valor of valoresPeriodo) {
              if (
                Number(valor.kpi_id) !== temporal.id ||
                Number(valor.periodo_id) !== Number(periodo.id) ||
                !idsVariables.has(Number(valor.variable_id))
              ) {
                throw new Error(
                  'BLOQUEADO: valor inesperado.'
                );
              }

              valores.push(valor);
            }
          }

          registros.push({
            kpi,
            variables,
            periodos,
            valores,
          });
        }

        // Las metas no forman parte de este escenario.
        const { KpiMeta } = await import('../../src/models');

        for (const registro of registros) {
          if (
            await KpiMeta.count({
              where: { kpi_id: registro.kpi.id },
            })
          ) {
            throw new Error('BLOQUEADO: meta inesperada.');
          }
        }

        // Eliminar exclusivamente los registros verificados.
        for (const registro of registros) {
          for (const valor of registro.valores) {
            await valor.destroy();
          }

          for (const periodo of registro.periodos) {
            await periodo.destroy();
          }

          for (const variable of registro.variables) {
            await variable.destroy();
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
            Date.now() - inicio
          }ms.`
        );
      } finally {
        await sequelize.close();
      }
    }
  }, 180000);
});
