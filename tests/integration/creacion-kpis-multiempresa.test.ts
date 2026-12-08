// tests/integration/creacion-kpis-multiempresa.test.ts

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

interface RegistroTemporal {
  id: number;
  empresa_id: number;
}

describe('Integración MySQL - creación segura de PRISMA KPIs', () => {
  it('crea un KPI propio y rechaza relaciones entre empresas', async () => {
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

    const {
      sequelize,
      Faena,
      KpiDefinicion,
    } = await import('../../src/models');

    const {
      crearKpiDefinicion,
    } = await import('../../src/services/kpiDefiniciones.service');

    const identificador = randomUUID();
    const nombreKpi = `TEST-KPI-${identificador}`;
    const nombreFaena = `TEST-KPI-FAENA-${identificador}`;

    let kpiCreadoId: number | null = null;
    let faenaCreadaId: number | null = null;
    let empresaAjenaId: number | null = null;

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

      // Administrador activo de una empresa activa.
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

      // Segunda empresa activa distinta de la autorizada.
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

      empresaAjenaId = Number(empresasAjenas[0].id);

      // Preparar una faena temporal en la segunda empresa.
      // El administrador es solo el responsable referencial
      // de este escenario ficticio, no un usuario autorizado
      // de la empresa ajena.
      const faenaTemporal = await Faena.create({
        nombre: nombreFaena,
        empresa_id: empresaAjenaId,
        ubicacion: 'Escenario temporal de prueba KPI',
        responsable_id: administradorId,
        activo: true,
      } as any);

      faenaCreadaId = Number(faenaTemporal.get('id'));

      expect(Number.isSafeInteger(faenaCreadaId)).toBe(true);
      expect(faenaCreadaId).toBeGreaterThan(0);

      console.log('OK: faena temporal creada en segunda empresa.');

      // 1. Creación legítima del KPI.
      const creado = await crearKpiDefinicion(
        administradorId,
        {
          nombre: nombreKpi,
          unidad: 'porcentaje',
          periodicidad: 'mensual',
        }
      );

      kpiCreadoId = Number(creado.id);

      expect(Number.isSafeInteger(kpiCreadoId)).toBe(true);
      expect(kpiCreadoId).toBeGreaterThan(0);
      expect(Number(creado.empresa_id)).toBe(empresaId);
      expect(creado.faena_id).toBeNull();

      console.log('OK: KPI creado en empresa autorizada.');

      // 2. Intento de utilizar la faena de otra empresa.
      await expect(
        crearKpiDefinicion(administradorId, {
          nombre: `${nombreKpi}-AJENO`,
          faena_id: faenaCreadaId,
        })
      ).rejects.toMatchObject({
        estadoHttp: 403,
      });

      console.log('OK: faena de otra empresa rechazada.');

      // 3. Intento de imponer empresa desde el cliente.
      await expect(
        crearKpiDefinicion(administradorId, {
          nombre: `${nombreKpi}-EMPRESA`,
          empresa_id: empresaAjenaId,
        })
      ).rejects.toMatchObject({
        estadoHttp: 400,
      });

      console.log('OK: empresa_id ajeno rechazado.');

      // Verificar que únicamente se creó el KPI autorizado.
      const registros = await sequelize.query<RegistroTemporal>(
        `SELECT id, empresa_id
         FROM kpi_definiciones
         WHERE nombre IN (
           :nombre,
           :nombreAjeno,
           :nombreEmpresa
         )`,
        {
          replacements: {
            nombre: nombreKpi,
            nombreAjeno: `${nombreKpi}-AJENO`,
            nombreEmpresa: `${nombreKpi}-EMPRESA`,
          },
          type: QueryTypes.SELECT,
        }
      );

      expect(registros).toHaveLength(1);
      expect(Number(registros[0].id)).toBe(kpiCreadoId);
      expect(Number(registros[0].empresa_id)).toBe(empresaId);

      console.log('OK: solicitudes rechazadas no crearon KPIs.');
    } finally {
      try {
        await verificarBase();

        // Limpieza limitada a los nombres temporales únicos.
        const kpisTemporales = await KpiDefinicion.findAll({
          where: {
            nombre: nombreKpi,
          },
        });

        if (kpisTemporales.length > 1) {
          throw new Error('BLOQUEADO: múltiples KPIs temporales.');
        }

        if (kpisTemporales.length === 1) {
          const registro = kpisTemporales[0];

          if (
            kpiCreadoId === null ||
            Number(registro.id) !== kpiCreadoId
          ) {
            throw new Error(
              'BLOQUEADO: identidad del KPI temporal incorrecta.'
            );
          }

          await registro.destroy();
        }

        const faenasTemporales = await Faena.findAll({
          where: {
            nombre: nombreFaena,
          },
        });

        if (faenasTemporales.length > 1) {
          throw new Error('BLOQUEADO: múltiples faenas temporales.');
        }

        if (faenasTemporales.length === 1) {
          const registro = faenasTemporales[0];

          if (
            faenaCreadaId === null ||
            Number(registro.get('id')) !== faenaCreadaId ||
            Number(registro.get('empresa_id')) !== empresaAjenaId
          ) {
            throw new Error(
              'BLOQUEADO: identidad de la faena temporal incorrecta.'
            );
          }

          await registro.destroy();
        }

        const [restantes] = await sequelize.query(
          `SELECT
             (SELECT COUNT(*)
              FROM kpi_definiciones
              WHERE nombre = :nombreKpi) AS kpis,
             (SELECT COUNT(*)
              FROM faenas
              WHERE nombre = :nombreFaena) AS faenas`,
          {
            replacements: { nombreKpi, nombreFaena },
          }
        );

        expect(Number((restantes[0] as any).kpis)).toBe(0);
        expect(Number((restantes[0] as any).faenas)).toBe(0);

        console.log('OK: limpieza de datos temporales confirmada.');
      } finally {
        await sequelize.close();
      }
    }
  }, 90000);
});
