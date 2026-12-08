// tests/integration/configuracion-formulas-kpi-multiempresa.test.ts

import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { describe, expect, it } from 'vitest';

const BASE = 'prisma_test_empresas_externas';

describe('Integración MySQL - configuración de fórmulas KPI', () => {
  it('guarda versiones y protege el aislamiento multiempresa', async () => {
    if (
      process.env.DB_NAME !== BASE ||
      !['127.0.0.1', 'localhost', '::1'].includes(
        process.env.DB_HOST ?? ''
      )
    ) {
      throw new Error('BLOQUEADO: entorno de pruebas no autorizado.');
    }

    const {
      sequelize,
      KpiDefinicion,
      KpiVariable,
    } = await import('../../src/models');

    const {
      configurarFormulaKpi,
    } = await import(
      '../../src/services/configuracionFormulaKpi.service'
    );

    const identificador = randomUUID();
    const nombrePropio = `TEST-FORMULA-PROPIA-${identificador}`;
    const nombreAjeno = `TEST-FORMULA-AJENA-${identificador}`;

    const kpis: Array<{
      id: number;
      empresa_id: number;
      nombre: string;
    }> = [];

    const variables: Array<{
      id: number;
      kpi_id: number;
      codigo: string;
    }> = [];

    const verificarBase = async () => {
      const filas = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        { type: QueryTypes.SELECT }
      );

      if (filas[0]?.nombre !== BASE) {
        throw new Error('BLOQUEADO: base MySQL incorrecta.');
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

      const otrasEmpresas = await sequelize.query<{
        id: number;
      }>(
        `SELECT id FROM empresas
         WHERE id <> :empresaId AND activo = 1
         LIMIT 1`,
        {
          replacements: { empresaId },
          type: QueryTypes.SELECT,
        }
      );

      expect(otrasEmpresas).toHaveLength(1);
      const empresaAjenaId = Number(otrasEmpresas[0].id);

      for (const datos of [
        { empresa_id: empresaId, nombre: nombrePropio },
        { empresa_id: empresaAjenaId, nombre: nombreAjeno },
      ]) {
        const kpi = await KpiDefinicion.create({
          ...datos,
          faena_id: null,
        });

        kpis.push({
          id: Number(kpi.id),
          empresa_id: datos.empresa_id,
          nombre: datos.nombre,
        });
      }

      const propioId = kpis[0].id;
      const ajenoId = kpis[1].id;

      for (const codigo of ['REALIZADAS', 'PROGRAMADAS']) {
        const variable = await KpiVariable.create({
          kpi_id: propioId,
          codigo,
          nombre: `Variable ${codigo}`,
          origen: 'manual',
        });

        variables.push({
          id: Number(variable.id),
          kpi_id: propioId,
          codigo,
        });
      }

      console.log('OK: datos temporales preparados.');

      const primeraFormula =
        '(REALIZADAS / PROGRAMADAS) * 100';

      const creado = await configurarFormulaKpi(
        administradorId,
        propioId,
        { formula: primeraFormula }
      );

      expect(creado.formula).toBe(primeraFormula);
      expect(Number(creado.version_formula)).toBe(1);
      expect(creado.tipo_calculo).toBe('calculado');

      console.log('OK: primera fórmula configurada.');

      const segundaFormula =
        '(REALIZADAS + PROGRAMADAS) / 2';

      await configurarFormulaKpi(
        administradorId,
        propioId,
        { formula: segundaFormula }
      );

      const guardado = await KpiDefinicion.findByPk(propioId);

      expect(guardado?.formula).toBe(segundaFormula);
      expect(Number(guardado?.version_formula)).toBe(2);
      expect(guardado?.criterio_agregacion).toBe('recalcular');

      console.log('OK: modificación persistida en versión 2.');

      await configurarFormulaKpi(
        administradorId,
        propioId,
        { formula: segundaFormula }
      );

      await guardado?.reload();

      expect(Number(guardado?.version_formula)).toBe(2);

      console.log('OK: fórmula idéntica conserva versión.');

      await expect(
        configurarFormulaKpi(
          administradorId,
          ajenoId,
          { formula: '10 + 20' }
        )
      ).rejects.toMatchObject({ estadoHttp: 404 });

      console.log('OK: KPI ajeno rechazado.');

      await expect(
        configurarFormulaKpi(
          administradorId,
          propioId,
          { formula: 'REALIZADAS + VARIABLE_AJENA' }
        )
      ).rejects.toMatchObject({ estadoHttp: 400 });

      console.log('OK: variable inexistente rechazada.');

      const final = await KpiDefinicion.findByPk(propioId);

      expect(final?.formula).toBe(segundaFormula);
      expect(Number(final?.version_formula)).toBe(2);

      console.log('OK: rechazos no alteraron la fórmula.');
    } finally {
      try {
        await verificarBase();

        for (const temporal of [...variables].reverse()) {
          const registro = await KpiVariable.findByPk(temporal.id);

          if (!registro) continue;

          if (
            Number(registro.kpi_id) !== temporal.kpi_id ||
            registro.codigo !== temporal.codigo
          ) {
            throw new Error('BLOQUEADO: variable inesperada.');
          }

          await registro.destroy();
        }

        for (const temporal of [...kpis].reverse()) {
          const registro = await KpiDefinicion.findByPk(temporal.id);

          if (!registro) continue;

          if (
            Number(registro.empresa_id) !== temporal.empresa_id ||
            registro.nombre !== temporal.nombre
          ) {
            throw new Error('BLOQUEADO: KPI inesperado.');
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

        for (const temporal of variables) {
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
