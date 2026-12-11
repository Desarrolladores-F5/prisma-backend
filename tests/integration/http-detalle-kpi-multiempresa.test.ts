// tests/integration/http-detalle-kpi-multiempresa.test.ts

import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { describe, expect, it } from 'vitest';

const BASE = 'prisma_test_empresas_externas';

describe('HTTP - detalle individual KPI multiempresa', () => {
  it('recupera la fórmula sin modificarla ni exponer otros KPI', async () => {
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

    const { sequelize, KpiDefinicion } =
      await import('../../src/models');

    const { default: app } =
      await import('../../src/app');

    const sufijo = randomUUID();

    const registros: Array<{
      id: number;
      nombre: string;
      empresa_id: number;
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

      const otrasEmpresas = await sequelize.query<{
        id: number;
      }>(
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

      expect(otrasEmpresas).toHaveLength(1);

      const empresaAjenaId = Number(otrasEmpresas[0].id);

      const formula =
        '(REALIZADAS / PROGRAMADAS) * 100';

      const nombrePropio =
        `TEST-DETALLE-KPI-${sufijo}`;

      const propio = await KpiDefinicion.create({
        empresa_id: empresaId,
        faena_id: null,
        nombre: nombrePropio,
        formula,
        version_formula: 2,
        tipo_calculo: 'calculado',
        criterio_agregacion: 'recalcular',
      });

      registros.push({
        id: Number(propio.id),
        nombre: nombrePropio,
        empresa_id: empresaId,
      });

      const nombreAjeno =
        `TEST-DETALLE-KPI-AJENO-${sufijo}`;

      const ajeno = await KpiDefinicion.create({
        empresa_id: empresaAjenaId,
        faena_id: null,
        nombre: nombreAjeno,
        formula: '10 + 20',
        version_formula: 1,
        tipo_calculo: 'calculado',
        criterio_agregacion: 'recalcular',
      });

      registros.push({
        id: Number(ajeno.id),
        nombre: nombreAjeno,
        empresa_id: empresaAjenaId,
      });

      console.log('OK: indicadores temporales preparados.');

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

      const ruta = `/api/kpis/${propio.id}`;

      // 1. Sin autenticación.
      const sinToken = await request(app).get(ruta);

      expect(sinToken.status).toBe(401);

      // 2. Sin rol administrador.
      const sinPermisos = await request(app)
        .get(ruta)
        .set('Authorization', `Bearer ${tokenNoAdmin}`);

      expect(sinPermisos.status).toBe(403);

      // 3. Identificador incorrecto.
      const invalido = await request(app)
        .get('/api/kpis/abc')
        .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(invalido.status).toBe(400);

      console.log('OK: autenticación y validación HTTP.');

      // 4. KPI perteneciente a otra empresa.
      const accesoAjeno = await request(app)
        .get(`/api/kpis/${ajeno.id}`)
        .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(accesoAjeno.status).toBe(404);

      console.log('OK: aislamiento multiempresa.');

      // 5. Consulta individual autorizada.
      const respuesta = await request(app)
        .get(ruta)
        .set('Authorization', `Bearer ${tokenAdmin}`);

      expect(respuesta.status).toBe(200);

      expect(respuesta.body.kpi).toMatchObject({
        id: Number(propio.id),
        empresa_id: empresaId,
        nombre: nombrePropio,
        formula,
        version_formula: 2,
        tipo_calculo: 'calculado',
      });

      console.log('OK: fórmula recuperada por HTTP.');
      console.log('OK: versión 2 recuperada correctamente.');

      // 6. Comprobar que GET no haya modificado MySQL.
      const persistido = await KpiDefinicion.findByPk(
        propio.id
      );

      expect(persistido?.formula).toBe(formula);

      expect(
        Number(persistido?.version_formula)
      ).toBe(2);

      console.log('OK: fórmula y versión permanecen intactas.');
      console.log('OK: prueba HTTP completada.');
    } finally {
      try {
        await verificarBase();

        // Primero comprobar la identidad de TODOS los registros.
        const confirmados = [];

        for (const temporal of registros) {
          const registro = await KpiDefinicion.findByPk(
            temporal.id
          );

          if (
            !registro ||
            registro.nombre !== temporal.nombre ||
            Number(registro.empresa_id) !== temporal.empresa_id
          ) {
            throw new Error(
              'BLOQUEADO: identidad temporal no coincide.'
            );
          }

          confirmados.push(registro);
        }

        // Eliminar exclusivamente los KPI creados por esta prueba.
        for (const registro of confirmados.reverse()) {
          await registro.destroy();
        }

        console.log('OK: limpieza temporal confirmada.');
      } finally {
        await sequelize.close();
      }
    }
  }, 180000);
});
