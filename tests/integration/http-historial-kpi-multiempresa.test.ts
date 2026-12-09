// tests/integration/http-historial-kpi-multiempresa.test.ts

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

describe('HTTP - historial KPI multiempresa', () => {
  it('protege historial, versiones y paginación', async () => {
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
      KpiMeta,
      KpiValorVariable,
    } = await import('../../src/models');

    const { default: app } = await import('../../src/app');

    const uuid = randomUUID();
    const nombrePropio = `TEST-HTTP-HIST-PROPIO-${uuid}`;
    const nombreAjeno = `TEST-HTTP-HIST-AJENO-${uuid}`;

    const kpis: Array<{
      id: number;
      empresa_id: number;
      nombre: string;
    }> = [];

    const periodosEsperados = new Map<number, {
      kpi_id: number;
      inicio: string;
      fin: string;
      resultado: number;
      formula: string;
      version: number;
    }>();

    const verificarBase = async (): Promise<void> => {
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

      const admins = await sequelize.query<Administrador>(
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

      expect(admins).toHaveLength(1);

      const administradorId = Number(admins[0].administrador_id);
      const empresaId = Number(admins[0].empresa_id);

      const ajenas = await sequelize.query<{ id: number }>(
        `SELECT id FROM empresas
         WHERE id <> :empresaId AND activo = 1
         ORDER BY id LIMIT 1`,
        {
          replacements: { empresaId },
          type: QueryTypes.SELECT,
        }
      );

      expect(ajenas).toHaveLength(1);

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
        empresa_id: Number(ajenas[0].id),
        faena_id: null,
        nombre: nombreAjeno,
      });

      kpis.push({
        id: Number(ajeno.id),
        empresa_id: Number(ajenas[0].id),
        nombre: nombreAjeno,
      });

      for (const datos of [
        {
          inicio: '2026-10-01',
          fin: '2026-10-31',
          resultado: 80,
          formula: 'REALIZADAS / PROGRAMADAS * 100',
          version: 1,
        },
        {
          inicio: '2026-11-01',
          fin: '2026-11-30',
          resultado: 90,
          formula: '(REALIZADAS / PROGRAMADAS) * 100',
          version: 2,
        },
      ]) {
        const periodo = await KpiPeriodo.create({
          kpi_id: propioId,
          periodo_inicio: datos.inicio,
          periodo_fin: datos.fin,
          resultado: datos.resultado,
          formula_utilizada: datos.formula,
          version_formula: datos.version,
          estado: 'calculado',
          fecha_calculo: new Date(),
        });

        periodosEsperados.set(Number(periodo.id), {
          kpi_id: propioId,
          ...datos,
        });
      }

      console.log('OK: historial temporal preparado.');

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

      const ruta = `/api/kpis/${propioId}/historial`;

      expect((await request(app).get(ruta)).status).toBe(401);

      expect(
        (await request(app)
          .get(ruta)
          .set('Authorization', `Bearer ${tokenNoAdmin}`)).status
      ).toBe(403);

      console.log('OK: JWT y rol administrador obligatorios.');

      const consultar = (url: string) =>
        request(app)
          .get(url)
          .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(
        (await consultar('/api/kpis/abc/historial')).status
      ).toBe(400);

      for (const consulta of [
        '?pagina=0',
        '?pagina=-1',
        '?limite=101',
        '?pagina=1.5',
      ]) {
        expect(
          (await consultar(ruta + consulta)).status
        ).toBe(400);
      }

      console.log('OK: identificadores y paginación protegidos.');

      expect(
        (await consultar(
          `/api/kpis/${ajeno.id}/historial`
        )).status
      ).toBe(404);

      console.log('OK: historial ajeno protegido.');

      const primera = await consultar(
        `${ruta}?pagina=1&limite=1`
      );

      expect(primera.status).toBe(200);
      expect(primera.body.total).toBe(2);
      expect(primera.body.total_paginas).toBe(2);
      expect(primera.body.periodos).toHaveLength(1);

      expect(primera.body.periodos[0]).toMatchObject({
        periodo_inicio: '2026-11-01',
        resultado: 90,
        version_formula: 2,
        formula_utilizada:
          '(REALIZADAS / PROGRAMADAS) * 100',
      });

      const segunda = await consultar(
        `${ruta}?pagina=2&limite=1`
      );

      expect(segunda.status).toBe(200);
      expect(segunda.body.periodos).toHaveLength(1);

      expect(segunda.body.periodos[0]).toMatchObject({
        periodo_inicio: '2026-10-01',
        resultado: 80,
        version_formula: 1,
        formula_utilizada:
          'REALIZADAS / PROGRAMADAS * 100',
      });

      expect(
        primera.body.periodos[0].id
      ).not.toBe(segunda.body.periodos[0].id);

      console.log('OK: paginación y orden cronológico.');
      console.log('OK: fórmulas históricas conservadas.');
      console.log('OK: integración HTTP de historial superada.');
    } finally {
      const inicio = Date.now();

      try {
        await verificarBase();

        const registros = [];

        // Comprobar identidades antes de eliminar.
        for (const temporal of [...kpis].reverse()) {
          const kpi = await KpiDefinicion.findByPk(temporal.id);

          if (
            !kpi ||
            Number(kpi.empresa_id) !== temporal.empresa_id ||
            kpi.nombre !== temporal.nombre
          ) {
            throw new Error(
              'BLOQUEADO: identidad de KPI inesperada.'
            );
          }

          const periodos = await KpiPeriodo.findAll({
            where: { kpi_id: temporal.id },
          });

          const metas = await KpiMeta.count({
            where: { kpi_id: temporal.id },
          });

          const variables = await KpiVariable.count({
            where: { kpi_id: temporal.id },
          });

          if (metas !== 0 || variables !== 0) {
            throw new Error(
              'BLOQUEADO: KPI temporal contiene relaciones inesperadas.'
            );
          }

          const esperados = periodos.filter(
            p => periodosEsperados.has(Number(p.id))
          );

          const cantidadEsperada =
            temporal.nombre === nombrePropio ? 2 : 0;

          if (
            periodos.length !== cantidadEsperada ||
            esperados.length !== cantidadEsperada
          ) {
            throw new Error(
              'BLOQUEADO: cantidad de períodos inesperada.'
            );
          }

          for (const periodo of periodos) {
            const esperado = periodosEsperados.get(Number(periodo.id));

            if (
              !esperado ||
              Number(periodo.kpi_id) !== esperado.kpi_id ||
              periodo.periodo_inicio !== esperado.inicio ||
              periodo.periodo_fin !== esperado.fin ||
              Number(periodo.resultado) !== esperado.resultado ||
              periodo.formula_utilizada !== esperado.formula ||
              Number(periodo.version_formula) !== esperado.version ||
              periodo.estado !== 'calculado'
            ) {
              throw new Error(
                'BLOQUEADO: período inesperado.'
              );
            }

            if (
              await KpiValorVariable.count({
                where: { periodo_id: periodo.id },
              }) !== 0
            ) {
              throw new Error(
                'BLOQUEADO: existen valores asociados.'
              );
            }
          }

          registros.push({ kpi, periodos });
        }

        // Eliminar únicamente registros verificados.
        for (const registro of registros) {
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
            Date.now() - inicio
          }ms.`
        );
      } finally {
        await sequelize.close();
      }
    }
  }, 180000);
});
