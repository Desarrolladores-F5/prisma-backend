// tests/integration/http-configuracion-formulas-kpi-multiempresa.test.ts

import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { describe, expect, it } from 'vitest';

const BASE = 'prisma_test_empresas_externas';

describe('HTTP - configuración segura de fórmulas KPI', () => {
  it('protege el guardado y versionado multiempresa', async () => {
    if (
      process.env.DB_NAME !== BASE ||
      !['127.0.0.1', 'localhost', '::1'].includes(
        process.env.DB_HOST ?? ''
      )
    ) {
      throw new Error('BLOQUEADO: entorno no autorizado.');
    }

    const secreto = process.env.JWT_SECRET;

    if (!secreto || secreto.length < 32) {
      throw new Error('JWT_SECRET de pruebas inválido.');
    }

    const {
      sequelize,
      KpiDefinicion,
      KpiVariable,
    } = await import('../../src/models');

    const { default: app } = await import('../../src/app');

    const sufijo = randomUUID();
    const nombrePropio = `TEST-HTTP-FORMULA-${sufijo}`;
    const nombreAjeno = `TEST-HTTP-FORMULA-AJENA-${sufijo}`;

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
        throw new Error('BLOQUEADO: conexión MySQL incorrecta.');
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

      const empresasAjenas = await sequelize.query<{
        id: number;
      }>(
        `SELECT id FROM empresas
         WHERE id <> :empresaId
           AND activo = 1
         LIMIT 1`,
        {
          replacements: { empresaId },
          type: QueryTypes.SELECT,
        }
      );

      expect(empresasAjenas).toHaveLength(1);

      const empresaAjenaId = Number(empresasAjenas[0].id);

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

      const ruta = `/api/kpis/${propioId}/formula`;
      const formula1 = '(REALIZADAS / PROGRAMADAS) * 100';
      const formula2 = '(REALIZADAS + PROGRAMADAS) / 2';

      // 1. Solicitud sin JWT.
      const sinToken = await request(app)
        .put(ruta)
        .send({ formula: formula1 });

      expect(sinToken.status).toBe(401);
      console.log('OK: JWT obligatorio.');

      // 2. Usuario sin rol administrador.
      const sinPermisos = await request(app)
        .put(ruta)
        .set('Authorization', `Bearer ${tokenNoAdmin}`)
        .send({ formula: formula1 });

      expect(sinPermisos.status).toBe(403);
      console.log('OK: rol no autorizado rechazado.');

      // 3. Identificador inválido.
      const idInvalido = await request(app)
        .put('/api/kpis/abc/formula')
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ formula: formula1 });

      expect(idInvalido.status).toBe(400);
      console.log('OK: identificador inválido rechazado.');

      // 4. KPI de otra empresa.
      const ajeno = await request(app)
        .put(`/api/kpis/${ajenoId}/formula`)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ formula: '10 + 20' });

      expect(ajeno.status).toBe(404);
      console.log('OK: KPI ajeno protegido.');

      // 5. Variable inexistente.
      const variableInvalida = await request(app)
        .put(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ formula: 'REALIZADAS + VARIABLE_AJENA' });

      expect(variableInvalida.status).toBe(400);
      console.log('OK: variable inexistente rechazada.');

      // 6. Campo no permitido.
      const campoProhibido = await request(app)
        .put(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          formula: formula1,
          empresa_id: empresaAjenaId,
        });

      expect(campoProhibido.status).toBe(400);
      console.log('OK: empresa_id del cliente rechazado.');

      // 7. Primera fórmula: versión 1.
      const primera = await request(app)
        .put(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ formula: formula1 });

      expect(primera.status).toBe(200);
      expect(primera.body.kpi.formula).toBe(formula1);
      expect(Number(primera.body.kpi.version_formula)).toBe(1);
      expect(primera.body.kpi.tipo_calculo).toBe('calculado');

      console.log('OK: primera fórmula guardada vía HTTP.');

      // 8. Modificación: versión 2.
      const segunda = await request(app)
        .put(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ formula: formula2 });

      expect(segunda.status).toBe(200);
      expect(segunda.body.kpi.formula).toBe(formula2);
      expect(Number(segunda.body.kpi.version_formula)).toBe(2);

      console.log('OK: fórmula actualizada a versión 2.');

      // 9. Fórmula idéntica: versión estable.
      const repetida = await request(app)
        .put(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ formula: formula2 });

      expect(repetida.status).toBe(200);
      expect(Number(repetida.body.kpi.version_formula)).toBe(2);

      const guardado = await KpiDefinicion.findByPk(propioId);
      const noModificado = await KpiDefinicion.findByPk(ajenoId);

      expect(guardado?.formula).toBe(formula2);
      expect(Number(guardado?.version_formula)).toBe(2);
      expect(noModificado?.formula).toBeNull();

      console.log('OK: versionado e integridad MySQL verificados.');
    } finally {
      const inicioLimpieza = Date.now();
      const marcar = (paso: string): void => {
        console.log(
          `[LIMPIEZA +${Date.now() - inicioLimpieza}ms] ${paso}`
        );
      };

      try {
        marcar('Inicio de limpieza');
        await verificarBase();
        marcar('Base verificada');

        for (const temporal of [...variables].reverse()) {
          marcar(`Buscar variable ${temporal.id}`);
          const registro = await KpiVariable.findByPk(temporal.id);

          if (!registro) continue;

          if (
            Number(registro.kpi_id) !== temporal.kpi_id ||
            registro.codigo !== temporal.codigo
          ) {
            throw new Error('BLOQUEADO: variable inesperada.');
          }

          marcar(`Eliminar variable ${temporal.id}`);
          await registro.destroy();
          marcar(`Variable ${temporal.id} eliminada`);
        }

        marcar('Variables terminadas');

        for (const temporal of [...kpis].reverse()) {
          marcar(`Buscar KPI ${temporal.id}`);
          const registro = await KpiDefinicion.findByPk(temporal.id);

          if (!registro) continue;

          if (
            Number(registro.empresa_id) !== temporal.empresa_id ||
            registro.nombre !== temporal.nombre
          ) {
            throw new Error('BLOQUEADO: KPI inesperado.');
          }

          marcar(`Eliminar KPI ${temporal.id}`);
          await registro.destroy();
          marcar(`KPI ${temporal.id} eliminado`);
        }

        marcar('KPIs terminados');
        marcar('Verificar conteo de KPIs');

        expect(
          await KpiDefinicion.count({
            where: {
              nombre: [nombrePropio, nombreAjeno],
            },
          })
        ).toBe(0);

        marcar('Conteo de KPIs verificado');

        for (const temporal of variables) {
          marcar(`Verificar variable ${temporal.id}`);
          expect(
            await KpiVariable.count({
              where: { id: temporal.id },
            })
          ).toBe(0);
        }

        marcar('Todos los conteos verificados');
        console.log('OK: limpieza temporal confirmada.');
      } finally {
        marcar('Cerrando conexión Sequelize');
        await sequelize.close();
        marcar('Conexión Sequelize cerrada');
      }
    }
  }, 90000);
});
