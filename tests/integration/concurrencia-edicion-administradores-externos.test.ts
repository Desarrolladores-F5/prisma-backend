import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';
const HOST_PERMITIDO = '127.0.0.1';

describe(
  'Integración MySQL - concurrencia de edición de administradores externos',
  () => {
    it(
      'mantiene datos consistentes ante dos ediciones simultáneas',
      async () => {
        // SEGURIDAD:
        // Esta prueba solo puede ejecutarse contra
        // la base local autorizada.

        if (
          process.env.DB_NAME !== BASE_PERMITIDA ||
          process.env.DB_HOST !== HOST_PERMITIDO
        ) {
          throw new Error(
            'BLOQUEADO: base u host de integración no autorizados.'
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
          editarAdministradorExterno,
        } = await import(
          '../../src/services/edicionAdministradorExterno.service'
        );

        // Comprobar la base real de la conexión
        // antes de realizar cualquier escritura.

        const [base] = await sequelize.query<{
          nombre: string;
        }>(
          'SELECT DATABASE() AS nombre',
          { type: QueryTypes.SELECT }
        );

        if (base?.nombre !== BASE_PERMITIDA) {
          await sequelize.close();

          throw new Error(
            'BLOQUEADO: la conexión no utiliza la base permitida.'
          );
        }

        const sufijo = randomUUID()
          .replace(/-/g, '')
          .slice(0, 12);

        let administradorId: number | undefined;
        let externoId: number | undefined;
        let contratoId: number | undefined;
        let vinculacionId: number | undefined;

        try {
          // 1. Verificar las referencias existentes.

          const mandante = await Empresa.findByPk(1);
          const contratista = await Empresa.findByPk(3);
          const faena = await Faena.findByPk(3);

          if (
            !mandante?.activo ||
            !contratista?.activo ||
            !faena ||
            faena.get('activo') !== true ||
            Number(faena.get('empresa_id')) !== 1
          ) {
            throw new Error(
              'BLOQUEADO: referencias de prueba no autorizadas.'
            );
          }

          // 2. Preparar datos ficticios confirmados.
          //
          // Las dos solicitudes necesitan ver estos
          // registros desde transacciones independientes.

          await sequelize.transaction(
            async transaction => {
              const administrador = await Usuario.create(
                {
                  rut: `M-CON-${sufijo}`,
                  nombre: 'Mandante',
                  apellido: 'Concurrencia',
                  correo:
                    `mandante-con-${sufijo}@example.invalid`,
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
                  rut: `E-CON-${sufijo}`,
                  nombre: 'Original',
                  apellido: 'Concurrencia',
                  correo:
                    `original-con-${sufijo}@example.invalid`,
                  telefono: '111111111',
                  rol_id: 4,
                  contraseña_hash: 'HASH_SOLO_TEST',
                  salt: 'SALT_SOLO_TEST',
                  activo: true,
                },
                { transaction }
              );

              externoId = externo.id;

              const vinculacion =
                await UsuarioEmpresaExterna.create(
                  {
                    usuario_id: externo.id,
                    empresa_id: 3,
                    perfil: 'administrador_externo',
                    activo: true,
                  },
                  { transaction }
                );

              vinculacionId = vinculacion.id;

              const contrato = await ContratoExterno.create(
                {
                  mandante_empresa_id: 1,
                  contratista_empresa_id: 3,
                  faena_id: 3,
                  nombre:
                    `PRISMA-CONCURRENCIA-EDICION-${sufijo}`,
                  estado: 'pendiente',
                },
                { transaction }
              );

              contratoId = contrato.id;
            }
          );

          if (
            administradorId === undefined ||
            externoId === undefined
          ) {
            throw new Error(
              'No se pudieron preparar los usuarios ficticios.'
            );
          }

          console.log(
            `Escenario ficticio: PRISMA-EDICION-${sufijo}`
          );

          // 3. Preparar dos modificaciones distintas.
          //
          // Cada operación utiliza su propia
          // transacción gestionada por el servicio.

          const edicionA = {
            administradorId,
            contratistaEmpresaId: 3,
            usuarioId: externoId,
            nombre: 'Administrador A',
            apellido: 'Primera Edicion',
            correo:
              `edicion-a-${sufijo}@example.invalid`,
            telefono: '111222333',
          };

          const edicionB = {
            administradorId,
            contratistaEmpresaId: 3,
            usuarioId: externoId,
            nombre: 'Administrador B',
            apellido: 'Segunda Edicion',
            correo:
              `edicion-b-${sufijo}@example.invalid`,
            telefono: '444555666',
          };

          // 4. Ejecutar ambas solicitudes concurrentemente.

          const resultados = await Promise.allSettled([
            editarAdministradorExterno(edicionA),
            editarAdministradorExterno(edicionB),
          ]);

          const exitosas = resultados.filter(
            resultado => resultado.status === 'fulfilled'
          );

          const rechazadas = resultados.filter(
            resultado => resultado.status === 'rejected'
          );

          console.log(
            `Ediciones exitosas: ${exitosas.length}`
          );

          console.log(
            `Ediciones rechazadas: ${rechazadas.length}`
          );

          for (const resultado of rechazadas) {
            if (resultado.status === 'rejected') {
              console.log(
                'Solicitud rechazada:',
                resultado.reason instanceof Error
                  ? resultado.reason.message
                  : String(resultado.reason)
              );
            }
          }

          // Al menos una operación debe completarse.
          // Una segunda operación podría rechazarse,
          // por ejemplo, por un conflicto de concurrencia.

          expect(exitosas.length).toBeGreaterThanOrEqual(1);

          // 5. Consultar el usuario después de ambas
          // solicitudes para comprobar su consistencia.

          const usuarioFinal = await Usuario.findByPk(
            externoId
          );

          expect(usuarioFinal).not.toBeNull();

          if (!usuarioFinal) {
            throw new Error(
              'El usuario ficticio desapareció.'
            );
          }

          // No debe producirse una mezcla de los
          // campos de ambas solicitudes.

          const estadoA =
            usuarioFinal.nombre === edicionA.nombre &&
            usuarioFinal.apellido === edicionA.apellido &&
            usuarioFinal.correo === edicionA.correo &&
            usuarioFinal.telefono === edicionA.telefono;

          const estadoB =
            usuarioFinal.nombre === edicionB.nombre &&
            usuarioFinal.apellido === edicionB.apellido &&
            usuarioFinal.correo === edicionB.correo &&
            usuarioFinal.telefono === edicionB.telefono;

          expect(estadoA || estadoB).toBe(true);

          // Los campos protegidos deben permanecer
          // exactamente como fueron creados.

          expect(usuarioFinal.rut).toBe(
            `E-CON-${sufijo}`
          );

          expect(usuarioFinal.rol_id).toBe(4);

          expect(usuarioFinal.contraseña_hash).toBe(
            'HASH_SOLO_TEST'
          );

          expect(usuarioFinal.salt).toBe(
            'SALT_SOLO_TEST'
          );

          expect(usuarioFinal.activo).toBe(true);

          // Verificar que la vinculación siga intacta.

          const vinculacionFinal =
            await UsuarioEmpresaExterna.findByPk(
              vinculacionId
            );

          expect(vinculacionFinal).not.toBeNull();

          expect(vinculacionFinal?.usuario_id).toBe(
            externoId
          );

          expect(vinculacionFinal?.empresa_id).toBe(3);

          expect(vinculacionFinal?.perfil).toBe(
            'administrador_externo'
          );

          expect(vinculacionFinal?.activo).toBe(true);

          console.log(
            estadoA
              ? 'Estado final consistente: EDICIÓN A'
              : 'Estado final consistente: EDICIÓN B'
          );

          console.log(
            'Rol, credenciales y vinculación: INTACTOS'
          );
        } finally {
          // 6. Eliminar únicamente los registros
          // ficticios identificados por esta prueba.
          //
          // Se eliminan primero las relaciones y
          // después los usuarios.

          try {
            await sequelize.transaction(
              async transaction => {
                if (contratoId !== undefined) {
                  await ContratoExterno.destroy({
                    where: { id: contratoId },
                    transaction,
                  });
                }

                if (vinculacionId !== undefined) {
                  await UsuarioEmpresaExterna.destroy({
                    where: { id: vinculacionId },
                    transaction,
                  });
                }

                const idsUsuarios = [
                  administradorId,
                  externoId,
                ].filter(
                  (id): id is number =>
                    typeof id === 'number'
                );

                for (const id of idsUsuarios) {
                  await Usuario.destroy({
                    where: { id },
                    transaction,
                  });
                }
              }
            );

            // Comprobar la eliminación.

            if (administradorId !== undefined) {
              expect(
                await Usuario.findByPk(administradorId)
              ).toBeNull();
            }

            if (externoId !== undefined) {
              expect(
                await Usuario.findByPk(externoId)
              ).toBeNull();
            }

            if (contratoId !== undefined) {
              expect(
                await ContratoExterno.findByPk(contratoId)
              ).toBeNull();
            }

            if (vinculacionId !== undefined) {
              expect(
                await UsuarioEmpresaExterna.findByPk(
                  vinculacionId
                )
              ).toBeNull();
            }

            console.log(
              'Limpieza confirmada: sin registros ficticios residuales.'
            );
          } finally {
            await sequelize.close();
          }
        }
      },
      90000
    );
  }
);
