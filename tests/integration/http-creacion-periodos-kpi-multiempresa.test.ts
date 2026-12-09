// tests/integration/http-creacion-periodos-kpi-multiempresa.test.ts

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

interface KpiTemporal {
  id: number;
  empresa_id: number;
  nombre: string;
}

describe('HTTP - creación segura de períodos KPI', () => {
  it('valida JWT, autorización, fechas y aislamiento multiempresa', async () => {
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

    const secreto = process.env.JWT_SECRET;

    if (!secreto || secreto.length < 32) {
      throw new Error('JWT_SECRET de pruebas inválido.');
    }

    const {
      sequelize,
      KpiDefinicion,
      KpiPeriodo,
    } = await import('../../src/models');

    const { default: app } = await import('../../src/app');

    const identificador = randomUUID();

    const nombrePropio = `TEST-HTTP-PERIODO-PROPIO-${identificador}`;
    const nombreAjeno = `TEST-HTTP-PERIODO-AJENO-${identificador}`;

    const kpisCreados: KpiTemporal[] = [];

    let propioId: number | null = null;
    let ajenoId: number | null = null;

    const intervalosPermitidos = new Set([
      '2026-12-01|2026-12-31',
      '2027-01-01|2027-01-31',
    ]);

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

      const empresaAjenaId = Number(empresasAjenas[0].id);

      const propio = await KpiDefinicion.create({
        empresa_id: empresaId,
        faena_id: null,
        nombre: nombrePropio,
      });

      propioId = Number(propio.id);

      kpisCreados.push({
        id: propioId,
        empresa_id: empresaId,
        nombre: nombrePropio,
      });

      const ajeno = await KpiDefinicion.create({
        empresa_id: empresaAjenaId,
        faena_id: null,
        nombre: nombreAjeno,
      });

      ajenoId = Number(ajeno.id);

      kpisCreados.push({
        id: ajenoId,
        empresa_id: empresaAjenaId,
        nombre: nombreAjeno,
      });

      console.log('OK: KPIs temporales preparados.');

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

      const ruta = `/api/kpis/${propioId}/periodos`;

      const datosValidos = {
        periodo_inicio: '2026-12-01',
        periodo_fin: '2026-12-31',
      };

      // Los dos identificadores deben estar disponibles.
      if (propioId === null || ajenoId === null) {
        throw new Error('BLOQUEADO: KPIs temporales incompletos.');
      }

      // 1. JWT obligatorio.
      const sinToken = await request(app)
        .post(ruta)
        .send(datosValidos);

      expect(sinToken.status).toBe(401);

      console.log('OK: JWT obligatorio.');

      // 2. Rol administrador obligatorio.
      const sinPermisos = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenNoAdmin}`)
        .send(datosValidos);

      expect(sinPermisos.status).toBe(403);

      console.log('OK: rol no autorizado rechazado.');

      // 3. Identificador inválido.
      const idInvalido = await request(app)
        .post('/api/kpis/abc/periodos')
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send(datosValidos);

      expect(idInvalido.status).toBe(400);

      console.log('OK: identificador inválido rechazado.');

      // 4. No aceptar campos administrados por el servidor.
      for (const campo of [
        'empresa_id',
        'resultado',
        'estado',
        'version_formula',
        'formula_utilizada',
      ]) {
        const respuesta = await request(app)
          .post(ruta)
          .set('Authorization', `Bearer ${tokenAdmin}`)
          .send({
            ...datosValidos,
            [campo]: 123,
          });

        expect(respuesta.status).toBe(400);
      }

      console.log('OK: campos internos protegidos.');

      // 5. Impedir acceso a un KPI de otra empresa.
      const accesoAjeno = await request(app)
        .post(`/api/kpis/${ajenoId}/periodos`)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send(datosValidos);

      expect(accesoAjeno.status).toBe(404);

      expect(
        await KpiPeriodo.count({
          where: { kpi_id: ajenoId },
        })
      ).toBe(0);

      console.log('OK: aislamiento multiempresa verificado.');

      // 6. Fechas inválidas.
      const fechaInvalida = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          periodo_inicio: '2026-02-30',
          periodo_fin: '2026-03-31',
        });

      expect(fechaInvalida.status).toBe(400);

      const fechasInvertidas = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          periodo_inicio: '2026-12-31',
          periodo_fin: '2026-12-01',
        });

      expect(fechasInvertidas.status).toBe(400);

      console.log('OK: fechas inválidas rechazadas.');

      // 7. Creación legítima.
      const creada = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send(datosValidos);

      expect(creada.status).toBe(201);

      expect(creada.body.periodo).toMatchObject({
        kpi_id: propioId,
        periodo_inicio: '2026-12-01',
        periodo_fin: '2026-12-31',
        resultado: null,
        formula_utilizada: null,
        estado: 'borrador',
      });

      const periodoId = Number(creada.body.periodo.id);

      expect(Number.isSafeInteger(periodoId)).toBe(true);
      expect(periodoId).toBeGreaterThan(0);

      const guardado = await KpiPeriodo.findByPk(periodoId);

      expect(guardado).not.toBeNull();
      expect(Number(guardado?.kpi_id)).toBe(propioId);
      expect(guardado?.estado).toBe('borrador');
      expect(guardado?.resultado).toBeNull();

      console.log('OK: período borrador creado vía HTTP.');

      // 8. Duplicado rechazado.
      const duplicado = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send(datosValidos);

      expect(duplicado.status).toBe(409);

      console.log('OK: duplicado rechazado con HTTP 409.');

      // 9. Superposición rechazada.
      const superpuesto = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          periodo_inicio: '2026-12-15',
          periodo_fin: '2027-01-15',
        });

      expect(superpuesto.status).toBe(409);

      console.log('OK: superposición rechazada con HTTP 409.');

      // 10. Período consecutivo permitido.
      const consecutivo = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          periodo_inicio: '2027-01-01',
          periodo_fin: '2027-01-31',
        });

      expect(consecutivo.status).toBe(201);
      expect(consecutivo.body.periodo.estado).toBe('borrador');

      expect(
        await KpiPeriodo.count({
          where: { kpi_id: propioId },
        })
      ).toBe(2);

      expect(
        await KpiPeriodo.count({
          where: { kpi_id: ajenoId },
        })
      ).toBe(0);

      console.log('OK: período consecutivo permitido.');
      console.log('OK: circuito HTTP de períodos validado.');
    } finally {
      const inicioLimpieza = Date.now();

      try {
        await verificarBase();

        for (const temporal of [...kpisCreados].reverse()) {
          const kpi = await KpiDefinicion.findByPk(temporal.id);

          if (!kpi) {
            throw new Error(
              'BLOQUEADO: KPI temporal no encontrado.'
            );
          }

          if (
            Number(kpi.empresa_id) !== temporal.empresa_id ||
            kpi.nombre !== temporal.nombre
          ) {
            throw new Error(
              'BLOQUEADO: identidad de KPI no coincide.'
            );
          }

          const periodos = await KpiPeriodo.findAll({
            where: { kpi_id: temporal.id },
          });

          // Verificar todos antes de eliminar alguno.
          if (
            temporal.id === ajenoId &&
            periodos.length !== 0
          ) {
            throw new Error(
              'BLOQUEADO: KPI ajeno contiene períodos inesperados.'
            );
          }

          for (const periodo of periodos) {
            const clave =
              `${periodo.periodo_inicio}|${periodo.periodo_fin}`;

            if (
              temporal.id !== propioId ||
              Number(periodo.kpi_id) !== propioId ||
              !intervalosPermitidos.has(clave)
            ) {
              throw new Error(
                'BLOQUEADO: período temporal inesperado.'
              );
            }
          }

          for (const periodo of periodos) {
            await periodo.destroy();
          }

          await kpi.destroy();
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
