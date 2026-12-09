// tests/integration/http-resultados-kpi-multiempresa.test.ts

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

describe('HTTP - valores y resultados KPI multiempresa', () => {
  it('protege registro y cálculo con JWT y MySQL', async () => {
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
      KpiVariable,
      KpiPeriodo,
      KpiValorVariable,
      KpiMeta,
    } = await import('../../src/models');

    const { default: app } = await import('../../src/app');

    const { crearKpiVariable } =
      await import('../../src/services/kpiVariables.service');

    const { crearKpiPeriodo } =
      await import('../../src/services/kpiPeriodos.service');

    const { configurarFormulaKpi } =
      await import('../../src/services/configuracionFormulaKpi.service');

    const uuid = randomUUID();

    const nombrePropio = `TEST-HTTP-RESULTADO-PROPIO-${uuid}`;
    const nombreAjeno = `TEST-HTTP-RESULTADO-AJENO-${uuid}`;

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

      const empresasAjenas = await sequelize.query<EmpresaAjena>(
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

      const periodo = await crearKpiPeriodo(
        administradorId,
        propioId,
        {
          periodo_inicio: '2026-11-01',
          periodo_fin: '2026-11-30',
        }
      );

      const periodoCero = await crearKpiPeriodo(
        administradorId,
        propioId,
        {
          periodo_inicio: '2026-12-01',
          periodo_fin: '2026-12-31',
        }
      );

      const periodoId = Number(periodo.id);
      const periodoCeroId = Number(periodoCero.id);

      console.log('OK: escenario KPI temporal preparado.');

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

      const rutaValores =
        `/api/kpis/${propioId}/periodos/${periodoId}/valores`;

      const rutaCalculo =
        `/api/kpis/${propioId}/periodos/${periodoId}/calcular`;

      const valorRealizadas = {
        variable_id: Number(realizadas.id),
        valor: '45.000000',
      };

      // Autenticación y autorización.
      expect(
        (await request(app)
          .post(rutaValores)
          .send(valorRealizadas)).status
      ).toBe(401);

      expect(
        (await request(app)
          .post(rutaValores)
          .set('Authorization', `Bearer ${tokenNoAdmin}`)
          .send(valorRealizadas)).status
      ).toBe(403);

      expect(
        (await request(app)
          .post(rutaCalculo)
          .send({})).status
      ).toBe(401);

      expect(
        (await request(app)
          .post(rutaCalculo)
          .set('Authorization', `Bearer ${tokenNoAdmin}`)
          .send({})).status
      ).toBe(403);

      console.log('OK: JWT y rol administrador obligatorios.');

      // Identificadores inválidos.
      const cabecera = ['Authorization', `Bearer ${tokenAdmin}`] as const;

      expect(
        (await request(app)
          .post('/api/kpis/abc/periodos/1/valores')
          .set(...cabecera)
          .send(valorRealizadas)).status
      ).toBe(400);

      expect(
        (await request(app)
          .post(`/api/kpis/${propioId}/periodos/abc/calcular`)
          .set(...cabecera)
          .send({})).status
      ).toBe(400);

      console.log('OK: identificadores inválidos rechazados.');

      // Aislamiento entre empresas.
      expect(
        (await request(app)
          .post(
            `/api/kpis/${ajenoId}/periodos/${periodoId}/valores`
          )
          .set(...cabecera)
          .send(valorRealizadas)).status
      ).toBe(404);

      expect(
        (await request(app)
          .post(
            `/api/kpis/${ajenoId}/periodos/${periodoId}/calcular`
          )
          .set(...cabecera)
          .send({})).status
      ).toBe(404);

      console.log('OK: aislamiento multiempresa verificado.');

      // El cliente no puede imponer identificadores internos.
      expect(
        (await request(app)
          .post(rutaValores)
          .set(...cabecera)
          .send({
            ...valorRealizadas,
            kpi_id: ajenoId,
          })).status
      ).toBe(400);

      // El cliente tampoco puede imponer el resultado.
      expect(
        (await request(app)
          .post(rutaCalculo)
          .set(...cabecera)
          .send({ resultado: 999 })).status
      ).toBe(400);

      console.log('OK: campos internos protegidos.');

      // Registro del primer valor.
      const primera = await request(app)
        .post(rutaValores)
        .set(...cabecera)
        .send(valorRealizadas);

      expect(primera.status).toBe(201);
      expect(primera.body.valor).toMatchObject({
        kpi_id: propioId,
        periodo_id: periodoId,
        variable_id: Number(realizadas.id),
      });

      console.log('OK: primer valor registrado vía HTTP.');

      // No permitir duplicados.
      expect(
        (await request(app)
          .post(rutaValores)
          .set(...cabecera)
          .send(valorRealizadas)).status
      ).toBe(409);

      // No calcular sin todos los valores obligatorios.
      expect(
        (await request(app)
          .post(rutaCalculo)
          .set(...cabecera)
          .send({})).status
      ).toBe(409);

      console.log('OK: duplicados y valores faltantes rechazados.');

      // Completar el período.
      const segunda = await request(app)
        .post(rutaValores)
        .set(...cabecera)
        .send({
          variable_id: Number(programadas.id),
          valor: '50.000000',
        });

      expect(segunda.status).toBe(201);

      expect(
        await KpiValorVariable.count({
          where: { periodo_id: periodoId },
        })
      ).toBe(2);

      // Calcular el resultado definitivo.
      const calculo = await request(app)
        .post(rutaCalculo)
        .set(...cabecera)
        .send({});

      expect(calculo.status).toBe(200);

      expect(calculo.body.periodo).toMatchObject({
        id: periodoId,
        kpi_id: propioId,
        resultado: 90,
        estado: 'calculado',
        formula_utilizada: formula,
        version_formula: Number(configurado.version_formula),
      });

      const persistido = await KpiPeriodo.findByPk(periodoId);

      expect(persistido?.resultado).toBe(90);
      expect(persistido?.estado).toBe('calculado');
      expect(persistido?.formula_utilizada).toBe(formula);
      expect(persistido?.fecha_calculo).not.toBeNull();

      console.log('OK: resultado 90 calculado vía HTTP.');
      console.log('OK: resultado, fórmula y versión persistidos.');

      // No permitir modificación ni recálculo.
      expect(
        (await request(app)
          .post(rutaValores)
          .set(...cabecera)
          .send(valorRealizadas)).status
      ).toBe(409);

      expect(
        (await request(app)
          .post(rutaCalculo)
          .set(...cabecera)
          .send({})).status
      ).toBe(409);

      console.log('OK: período calculado protegido.');

      // Caso de división por cero.
      const rutaValoresCero =
        `/api/kpis/${propioId}/periodos/${periodoCeroId}/valores`;

      const rutaCalculoCero =
        `/api/kpis/${propioId}/periodos/${periodoCeroId}/calcular`;

      for (const dato of [
        { variable_id: Number(realizadas.id), valor: '45' },
        { variable_id: Number(programadas.id), valor: '0' },
      ]) {
        expect(
          (await request(app)
            .post(rutaValoresCero)
            .set(...cabecera)
            .send(dato)).status
        ).toBe(201);
      }

      expect(
        (await request(app)
          .post(rutaCalculoCero)
          .set(...cabecera)
          .send({})).status
      ).toBe(422);

      const sinCalcular = await KpiPeriodo.findByPk(
        periodoCeroId
      );

      expect(sinCalcular?.estado).toBe('borrador');
      expect(sinCalcular?.resultado).toBeNull();

      console.log('OK: división por cero rechazada sin guardar.');
      console.log('OK: integración HTTP de resultados superada.');
    } finally {
      const inicio = Date.now();

      try {
        await verificarBase();

        // Verificar todas las identidades antes de eliminar.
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

          const permitidas = new Set(
            temporal.nombre === nombrePropio
              ? ['REALIZADAS', 'PROGRAMADAS']
              : []
          );

          const fechasPermitidas = new Set(
            temporal.nombre === nombrePropio
              ? [
                  '2026-11-01|2026-11-30',
                  '2026-12-01|2026-12-31',
                ]
              : []
          );

          if (
            variables.length > permitidas.size ||
            periodos.length > fechasPermitidas.size
          ) {
            throw new Error(
              'BLOQUEADO: cantidad de registros inesperada.'
            );
          }

          for (const variable of variables) {
            if (
              Number(variable.kpi_id) !== temporal.id ||
              !permitidas.has(variable.codigo)
            ) {
              throw new Error(
                'BLOQUEADO: variable temporal inesperada.'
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
              !fechasPermitidas.has(clave)
            ) {
              throw new Error(
                'BLOQUEADO: período temporal inesperado.'
              );
            }

            const valoresPeriodo = await KpiValorVariable.findAll({
              where: { periodo_id: periodo.id },
            });

            if (valoresPeriodo.length > idsVariables.size) {
              throw new Error(
                'BLOQUEADO: cantidad de valores inesperada.'
              );
            }

            for (const valor of valoresPeriodo) {
              if (
                Number(valor.kpi_id) !== temporal.id ||
                Number(valor.periodo_id) !== Number(periodo.id) ||
                !idsVariables.has(Number(valor.variable_id))
              ) {
                throw new Error(
                  'BLOQUEADO: valor temporal inesperado.'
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

        // Ningún KPI temporal debe contener metas.
        for (const registro of registros) {
          const metas = await KpiMeta.count({
            where: { kpi_id: registro.kpi.id },
          });

          if (metas !== 0) {
            throw new Error('BLOQUEADO: meta inesperada.');
          }
        }

        // Eliminar solo registros cuya identidad fue verificada.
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
