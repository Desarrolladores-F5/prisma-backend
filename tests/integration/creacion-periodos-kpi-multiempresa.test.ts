// tests/integration/creacion-periodos-kpi-multiempresa.test.ts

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

interface KpiTemporal {
  id: number;
  empresa_id: number;
  nombre: string;
}

describe('Integración MySQL - períodos KPI multiempresa', () => {
  it('protege períodos, superposiciones y concurrencia', async () => {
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
      KpiPeriodo,
    } = await import('../../src/models');

    const {
      crearKpiDefinicion,
    } = await import('../../src/services/kpiDefiniciones.service');

    const {
      crearKpiPeriodo,
    } = await import('../../src/services/kpiPeriodos.service');

    const identificador = randomUUID();

    const nombrePropio = `TEST-PERIODO-PROPIO-${identificador}`;
    const nombreAjeno = `TEST-PERIODO-AJENO-${identificador}`;
    const nombreSegundo = `TEST-PERIODO-SEGUNDO-${identificador}`;

    const kpisCreados: KpiTemporal[] = [];

    const intervalosPermitidos = new Map<number, Set<string>>();

    const claveIntervalo = (
      inicio: string,
      fin: string
    ): string => `${inicio}|${fin}`;

    const permitirIntervalo = (
      kpiId: number,
      inicio: string,
      fin: string
    ): void => {
      const intervalos =
        intervalosPermitidos.get(kpiId) ?? new Set<string>();

      intervalos.add(claveIntervalo(inicio, fin));
      intervalosPermitidos.set(kpiId, intervalos);
    };

    const verificarBase = async (): Promise<void> => {
      const filas = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        { type: QueryTypes.SELECT }
      );

      if (filas[0]?.nombre !== BASE_PERMITIDA) {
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

      // Crear KPI propio con el servicio autorizado.
      const propio = await crearKpiDefinicion(
        administradorId,
        {
          nombre: nombrePropio,
          unidad: 'porcentaje',
          periodicidad: 'mensual',
        }
      );

      const propioId = Number(propio.id);

      kpisCreados.push({
        id: propioId,
        empresa_id: empresaId,
        nombre: nombrePropio,
      });

      // KPI ajeno: escenario controlado para probar aislamiento.
      const ajeno = await KpiDefinicion.create({
        empresa_id: empresaAjenaId,
        faena_id: null,
        nombre: nombreAjeno,
      });

      const ajenoId = Number(ajeno.id);

      kpisCreados.push({
        id: ajenoId,
        empresa_id: empresaAjenaId,
        nombre: nombreAjeno,
      });

      // Segundo KPI propio para verificar independencia.
      const segundo = await crearKpiDefinicion(
        administradorId,
        {
          nombre: nombreSegundo,
          unidad: 'numero',
          periodicidad: 'mensual',
        }
      );

      const segundoId = Number(segundo.id);

      kpisCreados.push({
        id: segundoId,
        empresa_id: empresaId,
        nombre: nombreSegundo,
      });

      console.log('OK: tres KPIs temporales preparados.');

      // Registrar intervalos autorizados para limpieza segura.
      permitirIntervalo(
        propioId, '2026-11-01', '2026-11-15'
      );
      permitirIntervalo(
        propioId, '2026-11-16', '2026-11-30'
      );
      permitirIntervalo(
        propioId, '2027-01-01', '2027-01-31'
      );
      permitirIntervalo(
        propioId, '2027-01-15', '2027-02-15'
      );
      permitirIntervalo(
        segundoId, '2026-11-01', '2026-11-15'
      );

      // 1. Creación autorizada.
      const primero = await crearKpiPeriodo(
        administradorId,
        propioId,
        {
          periodo_inicio: '2026-11-01',
          periodo_fin: '2026-11-15',
        }
      );

      expect(primero.estado).toBe('borrador');
      expect(primero.resultado).toBeNull();
      expect(Number(primero.kpi_id)).toBe(propioId);

      const guardado = await KpiPeriodo.findByPk(primero.id);

      expect(guardado).not.toBeNull();
      expect(guardado?.estado).toBe('borrador');

      console.log('OK: período propio creado en MySQL.');

      // 2. Protección de KPI de otra empresa.
      await expect(
        crearKpiPeriodo(
          administradorId,
          ajenoId,
          {
            periodo_inicio: '2026-11-01',
            periodo_fin: '2026-11-15',
          }
        )
      ).rejects.toMatchObject({
        estadoHttp: 404,
      });

      expect(
        await KpiPeriodo.count({
          where: { kpi_id: ajenoId },
        })
      ).toBe(0);

      console.log('OK: acceso multiempresa bloqueado.');

      // 3. Rechazar período idéntico.
      await expect(
        crearKpiPeriodo(
          administradorId,
          propioId,
          {
            periodo_inicio: '2026-11-01',
            periodo_fin: '2026-11-15',
          }
        )
      ).rejects.toMatchObject({
        estadoHttp: 409,
      });

      console.log('OK: período duplicado rechazado.');

      // 4. Rechazar fechas superpuestas.
      await expect(
        crearKpiPeriodo(
          administradorId,
          propioId,
          {
            periodo_inicio: '2026-11-10',
            periodo_fin: '2026-11-20',
          }
        )
      ).rejects.toMatchObject({
        estadoHttp: 409,
      });

      console.log('OK: superposición rechazada.');

      // 5. Aceptar período inmediatamente consecutivo.
      const consecutivo = await crearKpiPeriodo(
        administradorId,
        propioId,
        {
          periodo_inicio: '2026-11-16',
          periodo_fin: '2026-11-30',
        }
      );

      expect(consecutivo.estado).toBe('borrador');

      console.log('OK: período consecutivo permitido.');

      // 6. Las mismas fechas pueden existir en otro KPI.
      const independiente = await crearKpiPeriodo(
        administradorId,
        segundoId,
        {
          periodo_inicio: '2026-11-01',
          periodo_fin: '2026-11-15',
        }
      );

      expect(Number(independiente.kpi_id)).toBe(segundoId);

      console.log('OK: períodos independientes por KPI.');

      // 7. Dos solicitudes concurrentes sobre el mismo KPI.
      const resultados = await Promise.allSettled([
        crearKpiPeriodo(
          administradorId,
          propioId,
          {
            periodo_inicio: '2027-01-01',
            periodo_fin: '2027-01-31',
          }
        ),
        crearKpiPeriodo(
          administradorId,
          propioId,
          {
            periodo_inicio: '2027-01-15',
            periodo_fin: '2027-02-15',
          }
        ),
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

      const periodosConcurrentes = await KpiPeriodo.findAll({
        where: {
          kpi_id: propioId,
        },
      });

      const concurrentesGuardados =
        periodosConcurrentes.filter(periodo =>
          periodo.periodo_inicio >= '2027-01-01'
        );

      expect(concurrentesGuardados).toHaveLength(1);

      console.log('OK: concurrencia controlada en MySQL.');
      console.log('OK: solo una solicitud concurrente aceptada.');

      // Verificación final de aislamiento.
      expect(
        await KpiPeriodo.count({
          where: { kpi_id: ajenoId },
        })
      ).toBe(0);

      console.log('OK: integración de períodos superada.');
    } finally {
      const inicioLimpieza = Date.now();

      try {
        await verificarBase();

        // Solo limpiar períodos de KPIs creados por esta prueba.
        for (const temporal of [...kpisCreados].reverse()) {
          const kpi = await KpiDefinicion.findByPk(
            temporal.id
          );

          if (!kpi) {
            throw new Error(
              'BLOQUEADO: KPI temporal no encontrado durante limpieza.'
            );
          }

          if (
            Number(kpi.empresa_id) !== temporal.empresa_id ||
            kpi.nombre !== temporal.nombre
          ) {
            throw new Error(
              'BLOQUEADO: identidad del KPI no coincide.'
            );
          }

          const periodos = await KpiPeriodo.findAll({
            where: { kpi_id: temporal.id },
          });

          const permitidos =
            intervalosPermitidos.get(temporal.id) ??
            new Set<string>();

          // Primero validar todos los registros.
          for (const periodo of periodos) {
            const clave = claveIntervalo(
              periodo.periodo_inicio,
              periodo.periodo_fin
            );

            if (
              Number(periodo.kpi_id) !== temporal.id ||
              !permitidos.has(clave)
            ) {
              throw new Error(
                'BLOQUEADO: período inesperado durante limpieza.'
              );
            }
          }

          // Eliminar solo los registros ya verificados.
          for (const periodo of periodos) {
            await periodo.destroy();
          }

          await kpi.destroy();
        }

        expect(
          await KpiDefinicion.count({
            where: {
              nombre: [
                nombrePropio,
                nombreAjeno,
                nombreSegundo,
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
