// tests/integration/estado-administradores-externos.test.ts

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';
const HOST_PERMITIDO = '127.0.0.1';

describe(
  'Integración MySQL - estado de administradores externos',
  () => {
    it(
      'desactiva, bloquea acceso contractual y reactiva sin afectar otras vinculaciones',
      async () => {
        // Prohibir la ejecución fuera de la base local
        // de integración autorizada.
        if (
          process.env.DB_NAME !== BASE_PERMITIDA ||
          process.env.DB_HOST !== HOST_PERMITIDO
        ) {
          throw new Error(
            'BLOQUEADO: entorno de integración no autorizado.'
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
          cambiarEstadoAdministradorExterno,
        } = await import(
          '../../src/services/estadoAdministradorExterno.service'
        );

        const {
          autorizarAdministradorContratoExterno,
        } = await import(
          '../../src/services/autorizacionEmpresasExternas.service'
        );

        // Comprobar el nombre real de la base conectada.
        const [base] = await sequelize.query<{
          nombre: string;
        }>(
          'SELECT DATABASE() AS nombre',
          { type: QueryTypes.SELECT }
        );

        if (base?.nombre !== BASE_PERMITIDA) {
          throw new Error(
            'BLOQUEADO: conexión MySQL no autorizada.'
          );
        }

        const sufijo = randomUUID()
          .replace(/-/g, '')
          .slice(0, 12);

        const transaction = await sequelize.transaction();

        let administradorId: number | undefined;
        let externoId: number | undefined;
        let empresaAjenaId: number | undefined;
        let contratoId: number | undefined;

        let vinculacionPrincipalId: number | undefined;
        let vinculacionAjenaId: number | undefined;

        try {
          // 1. Comprobar referencias de prueba.
          const mandante = await Empresa.findByPk(
            1,
            { transaction }
          );

          const contratista = await Empresa.findByPk(
            3,
            { transaction }
          );

          const faena = await Faena.findByPk(
            3,
            { transaction }
          );

          if (
            !mandante?.activo ||
            !contratista?.activo ||
            !faena ||
            faena.get('activo') !== true ||
            Number(faena.get('empresa_id')) !== 1
          ) {
            throw new Error(
              'BLOQUEADO: referencias locales inválidas.'
            );
          }

          // 2. Crear administrador ficticio de mandante.
          const administrador = await Usuario.create(
            {
              rut: `M-EST-${sufijo}`,
              nombre: 'Mandante',
              apellido: 'Estado',
              correo:
                `mandante-estado-${sufijo}@example.invalid`,
              rol_id: 1,
              faena_id: 3,
              contraseña_hash: 'HASH_SOLO_TEST',
              salt: 'SALT_SOLO_TEST',
              activo: true,
            },
            { transaction }
          );

          administradorId = administrador.id;

          // 3. Crear administrador externo ficticio.
          const externo = await Usuario.create(
            {
              rut: `E-EST-${sufijo}`,
              nombre: 'Externo',
              apellido: 'Estado',
              correo:
                `externo-estado-${sufijo}@example.invalid`,
              rol_id: 4,
              contraseña_hash: 'HASH_SOLO_TEST',
              salt: 'SALT_SOLO_TEST',
              activo: true,
            },
            { transaction }
          );

          externoId = externo.id;

          // 4. Crear vinculación con la contratista.
          const vinculacionPrincipal =
            await UsuarioEmpresaExterna.create(
              {
                usuario_id: externo.id,
                empresa_id: 3,
                perfil: 'administrador_externo',
                activo: true,
              },
              { transaction }
            );

          vinculacionPrincipalId =
            vinculacionPrincipal.id;

          // 5. Crear contrato ficticio autorizado.
          const contrato = await ContratoExterno.create(
            {
              mandante_empresa_id: 1,
              contratista_empresa_id: 3,
              faena_id: 3,
              nombre: `PRISMA-ESTADO-${sufijo}`,
              estado: 'pendiente',
            },
            { transaction }
          );

          contratoId = contrato.id;

          // 6. Crear empresa ajena y una segunda
          // vinculación del mismo usuario.
          //
          // La segunda vinculación permitirá comprobar
          // que desactivar una empresa no altera otra.
          const empresaAjena = await Empresa.create(
            {
              nombre: `PRISMA-AJENA-${sufijo}`,
              rut: `A-EST-${sufijo}`,
              activo: true,
            },
            { transaction }
          );

          empresaAjenaId = Number(
            empresaAjena.get('id')
          );

          const vinculacionAjena =
            await UsuarioEmpresaExterna.create(
              {
                usuario_id: externo.id,
                empresa_id: empresaAjenaId,
                perfil: 'administrador_externo',
                activo: true,
              },
              { transaction }
            );

          vinculacionAjenaId = vinculacionAjena.id;

          const solicitudBase = {
            administradorId: administrador.id,
            contratistaEmpresaId: 3,
            usuarioId: externo.id,
          };

          // PRUEBA A:
          // El administrador externo posee inicialmente
          // autorización para operar sobre el contrato.
          const permisoInicial =
            await autorizarAdministradorContratoExterno(
              externo.id,
              contrato.id,
              { transaction }
            );

          expect(permisoInicial.usuarioId).toBe(
            externo.id
          );

          expect(permisoInicial.empresaId).toBe(3);

          console.log(
            'Autorización contractual inicial: PERMITIDA'
          );

          // PRUEBA B:
          // Desactivar la vinculación principal.
          const desactivacion =
            await cambiarEstadoAdministradorExterno(
              {
                ...solicitudBase,
                activo: false,
              },
              { transaction }
            );

          expect(desactivacion.usuarioId).toBe(
            externo.id
          );

          expect(desactivacion.empresaId).toBe(3);
          expect(desactivacion.rolId).toBe(4);

          expect(desactivacion.perfil).toBe(
            'administrador_externo'
          );

          expect(
            desactivacion.vinculacionActiva
          ).toBe(false);

          expect(desactivacion.usuarioActivo).toBe(
            true
          );

          const vinculacionDesactivada =
            await UsuarioEmpresaExterna.findByPk(
              vinculacionPrincipal.id,
              { transaction }
            );

          expect(
            vinculacionDesactivada?.activo
          ).toBe(false);

          console.log(
            'Vinculación principal: DESACTIVADA'
          );

          // PRUEBA C:
          // La autorización contractual debe rechazar
          // al usuario incluso si conserva su identidad.
          await expect(
            autorizarAdministradorContratoExterno(
              externo.id,
              contrato.id,
              { transaction }
            )
          ).rejects.toMatchObject({
            estadoHttp: 403,
          });

          console.log(
            'Acceso contractual tras desactivación: DENEGADO'
          );

          // PRUEBA D:
          // La segunda vinculación debe continuar activa.
          const ajenaSinCambios =
            await UsuarioEmpresaExterna.findByPk(
              vinculacionAjena.id,
              { transaction }
            );

          expect(ajenaSinCambios?.activo).toBe(
            true
          );

          console.log(
            'Vinculación de otra empresa: INTACTA'
          );

          // PRUEBA E:
          // La mandante no puede modificar el estado
          // mediante una empresa sin contrato autorizado.
          await expect(
            cambiarEstadoAdministradorExterno(
              {
                administradorId: administrador.id,
                contratistaEmpresaId: empresaAjenaId,
                usuarioId: externo.id,
                activo: false,
              },
              { transaction }
            )
          ).rejects.toMatchObject({
            estadoHttp: 403,
          });

          const ajenaTrasIntento =
            await UsuarioEmpresaExterna.findByPk(
              vinculacionAjena.id,
              { transaction }
            );

          expect(ajenaTrasIntento?.activo).toBe(
            true
          );

          console.log(
            'Intento sobre empresa ajena: DENEGADO'
          );

          // PRUEBA F:
          // Reactivar la vinculación principal.
          const reactivacion =
            await cambiarEstadoAdministradorExterno(
              {
                ...solicitudBase,
                activo: true,
              },
              { transaction }
            );

          expect(
            reactivacion.vinculacionActiva
          ).toBe(true);

          const vinculacionReactivada =
            await UsuarioEmpresaExterna.findByPk(
              vinculacionPrincipal.id,
              { transaction }
            );

          expect(
            vinculacionReactivada?.activo
          ).toBe(true);

          // La autorización contractual debe funcionar
          // nuevamente después de reactivar.
          const permisoRestaurado =
            await autorizarAdministradorContratoExterno(
              externo.id,
              contrato.id,
              { transaction }
            );

          expect(permisoRestaurado.usuarioId).toBe(
            externo.id
          );

          console.log(
            'Reactivación y acceso contractual: CONFIRMADOS'
          );

          // PRUEBA G:
          // Rechazar la reactivación de una vinculación
          // cuando el usuario global está inactivo.
          await cambiarEstadoAdministradorExterno(
            {
              ...solicitudBase,
              activo: false,
            },
            { transaction }
          );

          await externo.update(
            { activo: false },
            { transaction }
          );

          await expect(
            cambiarEstadoAdministradorExterno(
              {
                ...solicitudBase,
                activo: true,
              },
              { transaction }
            )
          ).rejects.toMatchObject({
            estadoHttp: 409,
          });

          const vinculacionBloqueada =
            await UsuarioEmpresaExterna.findByPk(
              vinculacionPrincipal.id,
              { transaction }
            );

          expect(
            vinculacionBloqueada?.activo
          ).toBe(false);

          console.log(
            'Reactivación con usuario global inactivo: BLOQUEADA'
          );

          // PRUEBA H:
          // Los datos protegidos deben permanecer intactos.
          const usuarioFinal = await Usuario.findByPk(
            externo.id,
            { transaction }
          );

          expect(usuarioFinal?.rut).toBe(
            `E-EST-${sufijo}`
          );

          expect(usuarioFinal?.rol_id).toBe(4);

          expect(
            usuarioFinal?.contraseña_hash
          ).toBe('HASH_SOLO_TEST');

          expect(usuarioFinal?.salt).toBe(
            'SALT_SOLO_TEST'
          );

          expect(usuarioFinal?.nombre).toBe(
            'Externo'
          );

          expect(usuarioFinal?.apellido).toBe(
            'Estado'
          );

          console.log(
            'RUT, rol, credenciales y datos personales: INTACTOS'
          );
        } finally {
          // Descartar los datos ficticios incluso
          // cuando falle alguna validación.
          await transaction.rollback();

          console.log(
            'ROLLBACK ejecutado.'
          );
        }

        // Comprobar que no quedaron usuarios,
        // empresas, contratos ni vínculos ficticios.
        try {
          for (const id of [
            administradorId,
            externoId,
          ]) {
            if (id !== undefined) {
              expect(
                await Usuario.findByPk(id)
              ).toBeNull();
            }
          }

          if (empresaAjenaId !== undefined) {
            expect(
              await Empresa.findByPk(
                empresaAjenaId
              )
            ).toBeNull();
          }

          if (contratoId !== undefined) {
            expect(
              await ContratoExterno.findByPk(
                contratoId
              )
            ).toBeNull();
          }

          for (const id of [
            vinculacionPrincipalId,
            vinculacionAjenaId,
          ]) {
            if (id !== undefined) {
              expect(
                await UsuarioEmpresaExterna.findByPk(id)
              ).toBeNull();
            }
          }

          console.log(
            'Sin registros ficticios residuales.'
          );
        } finally {
          await sequelize.close();
        }
      },
      90000
    );
  }
);
