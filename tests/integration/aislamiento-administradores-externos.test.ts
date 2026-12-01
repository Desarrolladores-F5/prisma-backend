// tests/integration/aislamiento-administradores-externos.test.ts

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';

describe('Integración MySQL - aislamiento de administradores externos', () => {
  it('impide acceder a acreditaciones de otra contratista', async () => {
    if (
      process.env.DB_NAME !== BASE_PERMITIDA ||
      process.env.DB_HOST !== '127.0.0.1'
    ) {
      throw new Error(
        'BLOQUEADO: se requiere la base local de integración.'
      );
    }

    const {
      sequelize,
      Usuario,
      Empresa,
      ContratoExterno,
      UsuarioEmpresaExterna,
    } = await import('../../src/models');

    const {
      obtenerAcreditacionesExternasContrato,
    } = await import(
      '../../src/services/consultaAcreditacionesExternas.service'
    );

    const sufijo = randomUUID().replace(/-/g, '').slice(0, 16);
    const transaction = await sequelize.transaction();

    let empresaBId: number | undefined;
    let usuarioAId: number | undefined;
    let usuarioBId: number | undefined;
    let contratoAId: number | undefined;
    let contratoBId: number | undefined;

    try {
      const bases = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        {
          type: QueryTypes.SELECT,
          transaction,
        }
      );

      if (bases[0]?.nombre !== BASE_PERMITIDA) {
        throw new Error(
          'BLOQUEADO: conexión fuera de la base de pruebas.'
        );
      }

      const contratistaA = await Empresa.findByPk(3, {
        transaction,
      });

      if (!contratistaA || contratistaA.get('activo') !== true) {
        throw new Error(
          'BLOQUEADO: la contratista A no está activa.'
        );
      }

      // Segunda contratista ficticia, dentro de la transacción.
      const empresaB = await Empresa.create(
        {
          nombre: `PRISMA-AISLAMIENTO-${sufijo}`,
          rut: `T-${sufijo.slice(0, 14)}`,
          activo: true,
        },
        { transaction }
      );

      empresaBId = Number(empresaB.get('id'));

      // Dos administradores externos, cada uno de una empresa.
      const crearAdministrador = async (
        tipo: 'A' | 'B',
        empresaId: number
      ): Promise<number> => {
        const usuario = await Usuario.create(
          {
            rut: `TEST-AIS-${tipo}-${sufijo}`,
            nombre: 'Administrador',
            apellido: `Contratista ${tipo}`,
            correo: `aislamiento-${tipo}-${sufijo}@example.invalid`,
            rol_id: 4,
            contraseña_hash: 'CREDENCIAL_NO_UTILIZABLE_TEST',
            salt: 'SALT_SOLO_TEST',
            activo: true,
          },
          { transaction }
        );

        await UsuarioEmpresaExterna.create(
          {
            usuario_id: usuario.id,
            empresa_id: empresaId,
            perfil: 'administrador_externo',
            activo: true,
          },
          { transaction }
        );

        return usuario.id;
      };

      usuarioAId = await crearAdministrador('A', 3);
      usuarioBId = await crearAdministrador('B', empresaBId);

      // Ambos contratos pertenecen a la misma mandante.
      const contratoA = await ContratoExterno.create(
        {
          mandante_empresa_id: 1,
          contratista_empresa_id: 3,
          faena_id: 3,
          nombre: `PRISMA-CONTRATO-A-${sufijo}`,
          estado: 'pendiente',
        },
        { transaction }
      );

      const contratoB = await ContratoExterno.create(
        {
          mandante_empresa_id: 1,
          contratista_empresa_id: empresaBId,
          faena_id: 3,
          nombre: `PRISMA-CONTRATO-B-${sufijo}`,
          estado: 'pendiente',
        },
        { transaction }
      );

      contratoAId = contratoA.id;
      contratoBId = contratoB.id;

      // Cada administrador puede consultar su propio contrato.
      const consultaA = await obtenerAcreditacionesExternasContrato({
        usuarioId: usuarioAId,
        contratoId: contratoAId,
        transaction,
      });

      const consultaB = await obtenerAcreditacionesExternasContrato({
        usuarioId: usuarioBId,
        contratoId: contratoBId,
        transaction,
      });

      expect(consultaA.tipoAcceso).toBe('contratista');
      expect(consultaA.contratoId).toBe(contratoAId);

      expect(consultaB.tipoAcceso).toBe('contratista');
      expect(consultaB.contratoId).toBe(contratoBId);

      console.log('Accesos legítimos A y B: CORRECTOS');

      // La contratista A no puede consultar el contrato B.
      await expect(
        obtenerAcreditacionesExternasContrato({
          usuarioId: usuarioAId,
          contratoId: contratoBId,
          transaction,
        })
      ).rejects.toMatchObject({
        estadoHttp: 403,
      });

      // La contratista B no puede consultar el contrato A.
      await expect(
        obtenerAcreditacionesExternasContrato({
          usuarioId: usuarioBId,
          contratoId: contratoAId,
          transaction,
        })
      ).rejects.toMatchObject({
        estadoHttp: 403,
      });

      console.log('Accesos cruzados A y B: DENEGADOS');
    } finally {
      await transaction.rollback();
      console.log('ROLLBACK de datos ficticios ejecutado.');
    }

    // Confirmar que la transacción no dejó registros.
    const basesFinales = await sequelize.query<{ nombre: string }>(
      'SELECT DATABASE() AS nombre',
      { type: QueryTypes.SELECT }
    );

    expect(basesFinales[0]?.nombre).toBe(BASE_PERMITIDA);

    for (const id of [usuarioAId, usuarioBId]) {
      if (id !== undefined) {
        expect(await Usuario.findByPk(id)).toBeNull();
      }
    }

    if (empresaBId !== undefined) {
      expect(await Empresa.findByPk(empresaBId)).toBeNull();
    }

    for (const id of [contratoAId, contratoBId]) {
      if (id !== undefined) {
        expect(await ContratoExterno.findByPk(id)).toBeNull();
      }
    }

    console.log('Sin registros ficticios residuales.');
    await sequelize.close();
  }, 90000);
});
