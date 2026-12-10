// tests/integration/http-consulta-valores-kpi-multiempresa.test.ts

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

interface Temporal {
  id: number;
  empresa_id: number;
  nombre: string;
}

describe('HTTP - consulta de valores KPI multiempresa', () => {
  it('protege los valores registrados mediante JWT y MySQL', async () => {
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
      KpiVariable,
      KpiValorVariable,
      KpiMeta,
    } = await import('../../src/models');

    const { default: app } = await import('../../src/app');

    const uuid = randomUUID();
    const nombrePropio = `TEST-HTTP-LECTURA-VALORES-${uuid}`;
    const nombreAjeno = `TEST-HTTP-LECTURA-AJENO-${uuid}`;

    const temporales: Temporal[] = [];
    const periodosCreados = new Map<number, {
      kpi_id: number;
      inicio: string;
      fin: string;
    }>();

    const variablesCreadas = new Map<number, {
      kpi_id: number;
      codigo: string;
    }>();

    const valoresCreados = new Map<number, {
      kpi_id: number;
      periodo_id: number;
      variable_id: number;
      valor: number;
    }>();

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

      const administradores =
        await sequelize.query<Administrador>(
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

      expect(administradores).toHaveLength(1);

      const administradorId =
        Number(administradores[0].administrador_id);

      const empresaId =
        Number(administradores[0].empresa_id);

      const empresasAjenas = await sequelize.query<{ id: number }>(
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

      const propioId = Number(propio.id);

      temporales.push({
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

      temporales.push({
        id: ajenoId,
        empresa_id: empresaAjenaId,
        nombre: nombreAjeno,
      });

      const periodo = await KpiPeriodo.create({
        kpi_id: propioId,
        periodo_inicio: '2026-11-01',
        periodo_fin: '2026-11-30',
      });

      const periodoId = Number(periodo.id);

      periodosCreados.set(periodoId, {
        kpi_id: propioId,
        inicio: '2026-11-01',
        fin: '2026-11-30',
      });

      const periodoVacio = await KpiPeriodo.create({
        kpi_id: propioId,
        periodo_inicio: '2026-12-01',
        periodo_fin: '2026-12-31',
      });

      const periodoVacioId = Number(periodoVacio.id);

      periodosCreados.set(periodoVacioId, {
        kpi_id: propioId,
        inicio: '2026-12-01',
        fin: '2026-12-31',
      });

      const periodoAjeno = await KpiPeriodo.create({
        kpi_id: ajenoId,
        periodo_inicio: '2026-11-01',
        periodo_fin: '2026-11-30',
      });

      const periodoAjenoId = Number(periodoAjeno.id);

      periodosCreados.set(periodoAjenoId, {
        kpi_id: ajenoId,
        inicio: '2026-11-01',
        fin: '2026-11-30',
      });

      for (const datos of [
        { codigo: 'REALIZADAS', nombre: 'Realizadas' },
        { codigo: 'PROGRAMADAS', nombre: 'Programadas' },
      ]) {
        const variable = await KpiVariable.create({
          kpi_id: propioId,
          codigo: datos.codigo,
          nombre: datos.nombre,
          origen: 'manual',
        });

        variablesCreadas.set(Number(variable.id), {
          kpi_id: propioId,
          codigo: datos.codigo,
        });
      }

      const idsVariables = [...variablesCreadas.keys()];

      for (const [indice, variableId] of idsVariables.entries()) {
        const numero = indice === 0 ? 45 : 50;

        const valor = await KpiValorVariable.create({
          kpi_id: propioId,
          periodo_id: periodoId,
          variable_id: variableId,
          valor: String(numero),
        });

        valoresCreados.set(Number(valor.id), {
          kpi_id: propioId,
          periodo_id: periodoId,
          variable_id: variableId,
          valor: numero,
        });
      }

      console.log('OK: KPIs, períodos y valores preparados.');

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

      const ruta = (
        kpiId: number,
        idPeriodo: number
      ) =>
        `/api/kpis/${kpiId}/periodos/${idPeriodo}/valores`;

      const consultar = (url: string) =>
        request(app)
          .get(url)
          .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(
        (await request(app).get(ruta(propioId, periodoId))).status
      ).toBe(401);

      expect(
        (await request(app)
          .get(ruta(propioId, periodoId))
          .set('Authorization', `Bearer ${tokenNoAdmin}`)).status
      ).toBe(403);

      console.log('OK: JWT y rol administrador obligatorios.');

      expect(
        (await consultar(
          `/api/kpis/abc/periodos/${periodoId}/valores`
        )).status
      ).toBe(400);

      expect(
        (await consultar(
          `/api/kpis/${propioId}/periodos/abc/valores`
        )).status
      ).toBe(400);

      expect(
        (await consultar(ruta(ajenoId, periodoAjenoId))).status
      ).toBe(404);

      expect(
        (await consultar(ruta(propioId, periodoAjenoId))).status
      ).toBe(404);

      console.log('OK: identificadores y aislamiento protegidos.');

      const respuesta = await consultar(ruta(propioId, periodoId));

      expect(respuesta.status).toBe(200);

      expect(respuesta.body).toMatchObject({
        kpi_id: propioId,
        periodo_id: periodoId,
        total: 2,
      });

      expect(respuesta.body.valores).toHaveLength(2);

      const recibidos = new Map<number, number>();

      for (const valor of respuesta.body.valores) {
        expect(valor.kpi_id).toBe(propioId);
        expect(valor.periodo_id).toBe(periodoId);
        expect(valor.fecha_registro).toBeTruthy();

        recibidos.set(
          Number(valor.variable_id),
          Number(valor.valor)
        );
      }

      expect(recibidos.get(idsVariables[0])).toBe(45);
      expect(recibidos.get(idsVariables[1])).toBe(50);

      console.log('OK: valores 45 y 50 recuperados vía HTTP.');

      const vacio = await consultar(
        ruta(propioId, periodoVacioId)
      );

      expect(vacio.status).toBe(200);
      expect(vacio.body.total).toBe(0);
      expect(vacio.body.valores).toEqual([]);

      console.log('OK: período sin valores consultado.');

      expect(
        await KpiValorVariable.count({
          where: { periodo_id: periodoId },
        })
      ).toBe(2);

      expect(
        (await KpiPeriodo.findByPk(periodoId))?.estado
      ).toBe('borrador');

      console.log('OK: GET no modificó valores ni estado.');
      console.log('OK: integración HTTP de consulta superada.');
    } finally {
      const inicioLimpieza = Date.now();

      try {
        await verificarBase();

        const verificados = [];

        for (const temporal of [...temporales].reverse()) {
          const kpi = await KpiDefinicion.findByPk(temporal.id);

          if (
            !kpi ||
            Number(kpi.empresa_id) !== temporal.empresa_id ||
            kpi.nombre !== temporal.nombre
          ) {
            throw new Error(
              'BLOQUEADO: identidad KPI inesperada.'
            );
          }

          const periodos = await KpiPeriodo.findAll({
            where: { kpi_id: temporal.id },
          });

          const variables = await KpiVariable.findAll({
            where: { kpi_id: temporal.id },
          });

          if (
            await KpiMeta.count({
              where: { kpi_id: temporal.id },
            }) !== 0
          ) {
            throw new Error('BLOQUEADO: metas inesperadas.');
          }

          if (
            periodos.length >
              [...periodosCreados.values()]
                .filter(p => p.kpi_id === temporal.id).length ||
            variables.length >
              [...variablesCreadas.values()]
                .filter(v => v.kpi_id === temporal.id).length
          ) {
            throw new Error(
              'BLOQUEADO: cantidad de relaciones inesperada.'
            );
          }

          const valores = [];

          for (const periodo of periodos) {
            const esperado = periodosCreados.get(Number(periodo.id));

            if (
              !esperado ||
              esperado.kpi_id !== temporal.id ||
              periodo.periodo_inicio !== esperado.inicio ||
              periodo.periodo_fin !== esperado.fin ||
              periodo.estado !== 'borrador'
            ) {
              throw new Error(
                'BLOQUEADO: período inesperado.'
              );
            }

            const asociados = await KpiValorVariable.findAll({
              where: { periodo_id: periodo.id },
            });

            for (const valor of asociados) {
              const dato = valoresCreados.get(Number(valor.id));

              if (
                !dato ||
                dato.kpi_id !== temporal.id ||
                dato.periodo_id !== Number(periodo.id) ||
                dato.variable_id !== Number(valor.variable_id) ||
                dato.valor !== Number(valor.valor)
              ) {
                throw new Error(
                  'BLOQUEADO: valor inesperado.'
                );
              }

              valores.push(valor);
            }
          }

          for (const variable of variables) {
            const esperado = variablesCreadas.get(
              Number(variable.id)
            );

            if (
              !esperado ||
              esperado.kpi_id !== temporal.id ||
              esperado.codigo !== variable.codigo
            ) {
              throw new Error(
                'BLOQUEADO: variable inesperada.'
              );
            }
          }

          verificados.push({ kpi, periodos, variables, valores });
        }

        for (const registro of verificados) {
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
            Date.now() - inicioLimpieza
          }ms.`
        );
      } finally {
        await sequelize.close();
      }
    }
  }, 180000);
});
