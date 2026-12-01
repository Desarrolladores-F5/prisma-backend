// tests/integration/registro-administradores-externos.test.ts

import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { QueryTypes } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';

describe('Integración MySQL - registro de administradores externos', () => {
  it('registra varios administradores y revierte un registro fallido', async () => {
    if (process.env.DB_NAME !== BASE_PERMITIDA) {
      throw new Error(
        'BLOQUEADO: DB_NAME debe ser prisma_test_empresas_externas.'
      );
    }

    if (
      !['localhost', '127.0.0.1', '::1'].includes(
        process.env.DB_HOST || 'localhost'
      )
    ) {
      throw new Error(
        'BLOQUEADO: solo se permite MySQL local.'
      );
    }

    const {
      sequelize,
      Usuario,
      UsuarioEmpresaExterna,
      ContratoExterno,
      Empresa,
      Faena,
    } = await import('../../src/models');

    const {
      registrarAdministradorExterno,
    } = await import(
      '../../src/services/registroAdministradorExterno.service'
    );

    const identificador = randomUUID()
      .replace(/-/g, '')
      .slice(0, 16);

    const prefijo = `PRISMA-REGISTRO-${identificador}`;

    const rutAdministrador = `TEST-M-${identificador}`;
    const correoAdministrador =
      `mandante-${identificador}@example.invalid`;

    const nombresExternos = [
      'primero',
      'segundo',
      'fallido',
    ];

    const datosExternos = nombresExternos.map((nombre, indice) => ({
      rut: `TEST-${indice}-${identificador}`,
      nombre: 'Administrador',
      apellido: nombre,
      correo: `${nombre}-${identificador}@example.invalid`,
      contraseña: 'ClavePruebaSegura123!',
    }));

    let administradorId: number | undefined;
    let contratoId: number | undefined;

    const verificarBase = async (): Promise<void> => {
      const filas = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        { type: QueryTypes.SELECT }
      );

      if (filas[0]?.nombre !== BASE_PERMITIDA) {
        throw new Error(
          'BLOQUEADO: conexión fuera de la base de integración.'
        );
      }
    };

    try {
      await verificarBase();

      const mandante = await Empresa.findByPk(1);
      const contratista = await Empresa.findByPk(3);
      const faena = await Faena.findByPk(3);

      if (
        !mandante ||
        !contratista ||
        !faena ||
        !mandante.activo ||
        !contratista.activo ||
        !faena.get('activo') ||
        Number(faena.get('empresa_id')) !== 1
      ) {
        throw new Error(
          'BLOQUEADO: faltan las empresas o la faena activa de prueba.'
        );
      }

      await sequelize.transaction(async transaction => {
        const administrador = await Usuario.create(
          {
            rut: rutAdministrador,
            nombre: 'Mandante',
            apellido: 'Prueba',
            correo: correoAdministrador,
            rol_id: 1,
            faena_id: 3,
            contraseña_hash: 'HASH_NO_UTILIZABLE_TEST',
            salt: 'SALT_SOLO_TEST',
            activo: true,
          },
          { transaction }
        );

        administradorId = administrador.id;

        const contrato = await ContratoExterno.create(
          {
            mandante_empresa_id: 1,
            contratista_empresa_id: 3,
            faena_id: 3,
            nombre: prefijo,
            estado: 'pendiente',
          },
          { transaction }
        );

        contratoId = contrato.id;
      });

      const idsCreados: number[] = [];

      for (const datos of datosExternos.slice(0, 2)) {
        const resultado = await registrarAdministradorExterno({
          administradorId: administradorId!,
          contratistaEmpresaId: 3,
          ...datos,
        });

        expect(resultado).toMatchObject({
          empresaId: 3,
          rolId: 4,
          perfil: 'administrador_externo',
        });

        const usuario = await Usuario.findByPk(
          resultado.usuarioId
        );

        const vinculacion =
          await UsuarioEmpresaExterna.findOne({
            where: {
              usuario_id: resultado.usuarioId,
              empresa_id: 3,
              perfil: 'administrador_externo',
              activo: true,
            },
          });

        expect(usuario?.rol_id).toBe(4);
        expect(usuario?.activo).toBe(true);
        expect(vinculacion).not.toBeNull();

        idsCreados.push(resultado.usuarioId);
      }

      expect(new Set(idsCreados).size).toBe(2);

      const datosFallidos = datosExternos[2];

      // Fallo controlado después de insertar el usuario:
      // el servicio debe revertir la transacción real.
      const crearVinculacionOriginal =
        UsuarioEmpresaExterna.create;

      const espia = vi.spyOn(
        UsuarioEmpresaExterna,
        'create'
      ).mockImplementationOnce(async () => {
        throw new Error('Fallo simulado de vinculación');
      });

      try {
        await expect(
          registrarAdministradorExterno({
            administradorId: administradorId!,
            contratistaEmpresaId: 3,
            ...datosFallidos,
          })
        ).rejects.toThrow('Fallo simulado de vinculación');
      } finally {
        espia.mockRestore();
      }

      const usuarioFallido = await Usuario.findOne({
        where: {
          rut: datosFallidos.rut,
          correo: datosFallidos.correo,
        },
      });

      expect(usuarioFallido).toBeNull();

      console.log(
        'Registro real de dos administradores: CORRECTO'
      );
      console.log(
        'Rollback real ante fallo de vinculación: CORRECTO'
      );
    } finally {
      // La limpieza no debe ejecutarse sobre otra base.
      await verificarBase();

      await sequelize.transaction(async transaction => {
        const usuarios = await Usuario.findAll({
          where: {
            rut: [
              rutAdministrador,
              ...datosExternos.map(datos => datos.rut),
            ],
          },
          transaction,
        });

        for (const usuario of usuarios) {
          const esAdministradorInterno =
            usuario.rut === rutAdministrador &&
            usuario.correo === correoAdministrador;

          const esExternoPropio = datosExternos.some(
            datos =>
              datos.rut === usuario.rut &&
              datos.correo === usuario.correo
          );

          if (!esAdministradorInterno && !esExternoPropio) {
            throw new Error(
              'BLOQUEADO: registro no identificado como propio.'
            );
          }

          await UsuarioEmpresaExterna.destroy({
            where: {
              usuario_id: usuario.id,
              empresa_id: 3,
            },
            transaction,
          });
        }

        if (contratoId !== undefined) {
          await ContratoExterno.destroy({
            where: {
              id: contratoId,
              nombre: prefijo,
              mandante_empresa_id: 1,
              contratista_empresa_id: 3,
            },
            transaction,
          });
        }

        for (const usuario of usuarios) {
          await Usuario.destroy({
            where: {
              id: usuario.id,
              rut: usuario.rut,
              correo: usuario.correo,
            },
            transaction,
          });
        }
      });

      await sequelize.close();
    }
  }, 90000);
});
