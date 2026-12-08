// tests/integration/creacion-variables-kpi-multiempresa.test.ts

import { randomUUID } from 'node:crypto';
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

describe('Integración MySQL - variables KPI multiempresa', () => {
  it('crea variables propias y bloquea accesos ajenos y duplicados', async () => {
    if (process.env.DB_NAME !== BASE_PERMITIDA) {
      throw new Error('BLOQUEADO: base de datos no autorizada.');
    }

    if (
      !['127.0.0.1', 'localhost', '::1'].includes(
        process.env.DB_HOST ?? ''
      )
    ) {
      throw new Error('BLOQUEADO: MySQL debe ser local.');
    }

    const {
      sequelize,
      KpiDefinicion,
      KpiVariable,
    } = await import('../../src/models');

    const {
      crearKpiDefinicion,
    } = await import('../../src/services/kpiDefiniciones.service');

    const {
      crearKpiVariable,
    } = await import('../../src/services/kpiVariables.service');

    const identificador = randomUUID();

    const nombrePropio = `TEST-VARIABLE-KPI-${identificador}`;
    const nombreAjeno = `TEST-VARIABLE-AJENO-${identificador}`;
    const nombreSegundo = `TEST-VARIABLE-SEGUNDO-${identificador}`;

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

      // KPI propio creado mediante el servicio autorizado.
      const propio = await crearKpiDefinicion(
        administradorId,
        {
          nombre: nombrePropio,
          unidad: 'porcentaje',
          periodicidad: 'mensual',
        }
      );

      kpisCreados.push({
        id: Number(propio.id),
        empresa_id: empresaId,
        nombre: nombrePropio,
      });

      // KPI ajeno: dato controlado para intentar acceso indebido.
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

      // Segundo KPI propio para verificar unicidad por indicador.
      const segundo = await crearKpiDefinicion(
        administradorId,
        {
          nombre: nombreSegundo,
          unidad: 'numero',
          periodicidad: 'mensual',
        }
      );

      kpisCreados.push({
        id: Number(segundo.id),
        empresa_id: empresaId,
        nombre: nombreSegundo,
      });

      console.log('OK: tres KPIs temporales preparados.');

      // 1. Crear variable propia.
      const variable = await crearKpiVariable(
        administradorId,
        Number(propio.id),
        {
          codigo: 'REALIZADAS',
          nombre: 'Mantenciones realizadas',
          unidad: 'numero',
        }
      );

      variablesCreadas.push({
        id: Number(variable.id),
        kpi_id: Number(propio.id),
        codigo: 'REALIZADAS',
      });

      const guardada = await KpiVariable.findByPk(variable.id);

      expect(guardada).not.toBeNull();
      expect(guardada?.codigo).toBe('REALIZADAS');
      expect(guardada?.origen).toBe('manual');
      expect(Number(guardada?.kpi_id)).toBe(Number(propio.id));

      console.log('OK: variable propia creada en MySQL.');

      // 2. Intentar modificar KPI de otra empresa.
      await expect(
        crearKpiVariable(
          administradorId,
          Number(ajeno.id),
          {
            codigo: 'AJENA',
            nombre: 'Variable no autorizada',
          }
        )
      ).rejects.toMatchObject({
        estadoHttp: 404,
      });

      expect(
        await KpiVariable.count({
          where: { kpi_id: Number(ajeno.id) },
        })
      ).toBe(0);

      console.log('OK: creación en KPI ajeno bloqueada.');

      // 3. Código duplicado dentro del mismo KPI.
      await expect(
        crearKpiVariable(
          administradorId,
          Number(propio.id),
          {
            codigo: 'REALIZADAS',
            nombre: 'Variable duplicada',
          }
        )
      ).rejects.toMatchObject({
        estadoHttp: 409,
      });

      expect(
        await KpiVariable.count({
          where: {
            kpi_id: Number(propio.id),
            codigo: 'REALIZADAS',
          },
        })
      ).toBe(1);

      console.log('OK: código duplicado rechazado.');

      // 4. Mismo código permitido en otro KPI.
      const variableSegundo = await crearKpiVariable(
        administradorId,
        Number(segundo.id),
        {
          codigo: 'REALIZADAS',
          nombre: 'Realizadas en segundo KPI',
        }
      );

      variablesCreadas.push({
        id: Number(variableSegundo.id),
        kpi_id: Number(segundo.id),
        codigo: 'REALIZADAS',
      });

      expect(Number(variableSegundo.id)).not.toBe(
        Number(variable.id)
      );

      console.log('OK: mismo código permitido en otro KPI.');
      console.log('OK: aislamiento multiempresa verificado.');
    } finally {
      try {
        await verificarBase();

        // Eliminar solamente variables identificadas por esta prueba.
        for (const temporal of [...variablesCreadas].reverse()) {
          const registro = await KpiVariable.findByPk(temporal.id);

          if (!registro) {
            continue;
          }

          if (
            Number(registro.kpi_id) !== temporal.kpi_id ||
            registro.codigo !== temporal.codigo
          ) {
            throw new Error(
              'BLOQUEADO: identidad de variable no coincide.'
            );
          }

          await registro.destroy();
        }

        // Eliminar solamente KPIs creados por esta prueba.
        for (const temporal of [...kpisCreados].reverse()) {
          const registro = await KpiDefinicion.findByPk(temporal.id);

          if (!registro) {
            continue;
          }

          if (
            Number(registro.empresa_id) !== temporal.empresa_id ||
            registro.nombre !== temporal.nombre
          ) {
            throw new Error(
              'BLOQUEADO: identidad de KPI no coincide.'
            );
          }

          await registro.destroy();
        }

        const kpisRestantes = await KpiDefinicion.count({
          where: {
            nombre: [nombrePropio, nombreAjeno, nombreSegundo],
          },
        });

        expect(kpisRestantes).toBe(0);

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
