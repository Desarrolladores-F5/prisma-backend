// tests/integration/consulta-administradores-externos.test.ts

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';

describe('Integración MySQL - listado de administradores externos', () => {
  it('lista solo administradores de una contratista autorizada', async () => {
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
      Faena,
      ContratoExterno,
      UsuarioEmpresaExterna,
    } = await import('../../src/models');

    const {
      consultarAdministradoresExternos,
    } = await import(
      '../../src/services/consultaAdministradoresExternos.service'
    );

    const [base] = await sequelize.query<{ nombre: string }>(
      'SELECT DATABASE() AS nombre',
      { type: QueryTypes.SELECT }
    );

    if (base?.nombre !== BASE_PERMITIDA) {
      throw new Error('BLOQUEADO: base de datos no autorizada.');
    }

    const sufijo = randomUUID().replace(/-/g, '').slice(0, 12);
    const transaction = await sequelize.transaction();

    let administradorId: number | undefined;
    let externoId: number | undefined;
    let empresaAjenaId: number | undefined;
    let contratoId: number | undefined;

    try {
      const mandante = await Empresa.findByPk(1, { transaction });
      const contratista = await Empresa.findByPk(3, { transaction });
      const faena = await Faena.findByPk(3, { transaction });

      if (
        !mandante?.activo ||
        !contratista?.activo ||
        !faena ||
        faena.get('activo') !== true ||
        Number(faena.get('empresa_id')) !== 1
      ) {
        throw new Error(
          'BLOQUEADO: los datos de referencia no están autorizados.'
        );
      }

      const administrador = await Usuario.create(
        {
          rut: `M-${sufijo}`,
          nombre: 'Mandante',
          apellido: 'Prueba',
          correo: `mandante-${sufijo}@example.invalid`,
          rol_id: 1,
          faena_id: 3,
          contraseña_hash: 'HASH_SOLO_TEST',
          salt: 'SALT_SOLO_TEST',
          activo: true,
        },
        { transaction }
      );

      administradorId = administrador.id;

      const externo = await Usuario.create(
        {
          rut: `E-${sufijo}`,
          nombre: 'Externo',
          apellido: 'Prueba',
          correo: `externo-${sufijo}@example.invalid`,
          rol_id: 4,
          contraseña_hash: 'HASH_SOLO_TEST',
          salt: 'SALT_SOLO_TEST',
          activo: true,
        },
        { transaction }
      );

      externoId = externo.id;

      await UsuarioEmpresaExterna.create(
        {
          usuario_id: externo.id,
          empresa_id: 3,
          perfil: 'administrador_externo',
          activo: true,
        },
        { transaction }
      );

      const contrato = await ContratoExterno.create(
        {
          mandante_empresa_id: 1,
          contratista_empresa_id: 3,
          faena_id: 3,
          nombre: `PRISMA-LISTADO-${sufijo}`,
          estado: 'pendiente',
        },
        { transaction }
      );

      contratoId = contrato.id;

      const ajena = await Empresa.create(
        {
          nombre: `PRISMA-AJENA-${sufijo}`,
          rut: `A-${sufijo}`,
          activo: true,
        },
        { transaction }
      );

      empresaAjenaId = Number(ajena.get('id'));

      const resultado = await consultarAdministradoresExternos(
        administrador.id,
        3,
        { transaction }
      );

      expect(resultado.empresaId).toBe(3);

      const encontrado = resultado.administradores.find(
        usuario => Number(usuario.id) === externo.id
      );

      expect(encontrado).toBeDefined();
      expect(encontrado?.rolId).toBe(4);
      expect(encontrado?.perfil).toBe('administrador_externo');

      expect(encontrado).not.toHaveProperty('contraseña_hash');
      expect(encontrado).not.toHaveProperty('salt');

      console.log('Administrador autorizado: VISIBLE');

      await expect(
        consultarAdministradoresExternos(
          administrador.id,
          empresaAjenaId,
          { transaction }
        )
      ).rejects.toMatchObject({
        estadoHttp: 403,
      });

      console.log('Contratista ajena: ACCESO DENEGADO');
    } finally {
      await transaction.rollback();
      console.log('ROLLBACK ejecutado.');
    }

    for (const id of [administradorId, externoId]) {
      if (id !== undefined) {
        expect(await Usuario.findByPk(id)).toBeNull();
      }
    }

    if (empresaAjenaId !== undefined) {
      expect(await Empresa.findByPk(empresaAjenaId)).toBeNull();
    }

    if (contratoId !== undefined) {
      expect(await ContratoExterno.findByPk(contratoId)).toBeNull();
    }

    console.log('Sin registros ficticios residuales.');

    await sequelize.close();
  }, 90000);
});
