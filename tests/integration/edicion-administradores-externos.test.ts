import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';

describe(
  'Integración MySQL - edición de administradores externos',
  () => {
    it(
      'edita una cuenta autorizada, protege empresas ajenas y bloquea vinculaciones múltiples',
      async () => {
        // 1. Bloqueo obligatorio del entorno.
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
          editarAdministradorExterno,
        } = await import(
          '../../src/services/edicionAdministradorExterno.service'
        );

        // 2. Verificar la base realmente conectada.
        const [base] = await sequelize.query<{
          nombre: string;
        }>(
          'SELECT DATABASE() AS nombre',
          { type: QueryTypes.SELECT }
        );

        if (base?.nombre !== BASE_PERMITIDA) {
          throw new Error(
            'BLOQUEADO: base de datos no autorizada.'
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

        try {
          // 3. Validar los datos base del escenario.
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
              'BLOQUEADO: datos de referencia no autorizados.'
            );
          }

          // 4. Crear administrador ficticio de mandante.
          const administrador = await Usuario.create(
            {
              rut: `M-ED-${sufijo}`,
              nombre: 'Mandante',
              apellido: 'Edicion',
              correo: `mandante-ed-${sufijo}@example.invalid`,
              rol_id: 1,
              faena_id: 3,
              contraseña_hash: 'HASH_SOLO_TEST',
              salt: 'SALT_SOLO_TEST',
              activo: true,
            },
            { transaction }
          );

          administradorId = administrador.id;

          // 5. Crear administrador externo ficticio.
          const externo = await Usuario.create(
            {
              rut: `E-ED-${sufijo}`,
              nombre: 'Original',
              apellido: 'Externo',
              correo: `original-${sufijo}@example.invalid`,
              telefono: '111111111',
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

          // 6. Crear contrato ficticio autorizado.
          const contrato = await ContratoExterno.create(
            {
              mandante_empresa_id: 1,
              contratista_empresa_id: 3,
              faena_id: 3,
              nombre: `PRISMA-EDICION-${sufijo}`,
              estado: 'pendiente',
            },
            { transaction }
          );

          contratoId = contrato.id;

          // 7. Crear empresa ajena, sin contrato.
          const empresaAjena = await Empresa.create(
            {
              nombre: `PRISMA-AJENA-ED-${sufijo}`,
              rut: `A-ED-${sufijo}`,
              activo: true,
            },
            { transaction }
          );

          empresaAjenaId = Number(
            empresaAjena.get('id')
          );

          // PRUEBA A:
          // Edición autorizada de datos administrativos.
          const resultado = await editarAdministradorExterno(
            {
              administradorId: administrador.id,
              contratistaEmpresaId: 3,
              usuarioId: externo.id,
              nombre: 'Pedro',
              apellido: 'Modificado',
              correo: `PEDRO-${sufijo}@EXAMPLE.INVALID`,
              telefono: '987654321',
            },
            { transaction }
          );

          expect(resultado.usuarioId).toBe(
            externo.id
          );

          expect(resultado.empresaId).toBe(3);
          expect(resultado.rolId).toBe(4);
          expect(resultado.perfil).toBe(
            'administrador_externo'
          );

          expect(resultado.nombre).toBe('Pedro');

          expect(resultado.apellido).toBe(
            'Modificado'
          );

          expect(resultado.correo).toBe(
            `pedro-${sufijo}@example.invalid`
          );

          expect(resultado.telefono).toBe(
            '987654321'
          );

          const usuarioEditado =
            await Usuario.findByPk(
              externo.id,
              { transaction }
            );

          expect(usuarioEditado?.nombre).toBe(
            'Pedro'
          );

          expect(usuarioEditado?.apellido).toBe(
            'Modificado'
          );

          expect(usuarioEditado?.correo).toBe(
            `pedro-${sufijo}@example.invalid`
          );

          expect(usuarioEditado?.telefono).toBe(
            '987654321'
          );

          // Los campos protegidos permanecen intactos.
          expect(usuarioEditado?.rut).toBe(
            `E-ED-${sufijo}`
          );

          expect(usuarioEditado?.rol_id).toBe(4);

          expect(
            usuarioEditado?.contraseña_hash
          ).toBe('HASH_SOLO_TEST');

          expect(usuarioEditado?.salt).toBe(
            'SALT_SOLO_TEST'
          );

          console.log(
            'Edición autorizada: CONFIRMADA'
          );

          // PRUEBA B:
          // La mandante no puede editar mediante
          // el identificador de una empresa ajena.
          await expect(
            editarAdministradorExterno(
              {
                administradorId:
                  administrador.id,
                contratistaEmpresaId:
                  empresaAjenaId,
                usuarioId: externo.id,
                nombre: 'Intruso',
                apellido: 'No Permitido',
                correo:
                  `intruso-${sufijo}@example.invalid`,
                telefono: '000000000',
              },
              { transaction }
            )
          ).rejects.toMatchObject({
            estadoHttp: 403,
          });

          const trasIntentoAjeno =
            await Usuario.findByPk(
              externo.id,
              { transaction }
            );

          expect(
            trasIntentoAjeno?.nombre
          ).toBe('Pedro');

          expect(
            trasIntentoAjeno?.correo
          ).toBe(
            `pedro-${sufijo}@example.invalid`
          );

          console.log(
            'Edición por empresa ajena: DENEGADA'
          );

          // PRUEBA C:
          // Incorporar una segunda vinculación
          // ficticia y bloquear cambios globales.
          await UsuarioEmpresaExterna.create(
            {
              usuario_id: externo.id,
              empresa_id: empresaAjenaId,
              perfil: 'administrador_externo',
              activo: true,
            },
            { transaction }
          );

          await expect(
            editarAdministradorExterno(
              {
                administradorId:
                  administrador.id,
                contratistaEmpresaId: 3,
                usuarioId: externo.id,
                nombre: 'Cambio',
                apellido: 'Indebido',
                correo:
                  `cambio-${sufijo}@example.invalid`,
                telefono: '222222222',
              },
              { transaction }
            )
          ).rejects.toMatchObject({
            estadoHttp: 409,
          });

          const trasVinculacionMultiple =
            await Usuario.findByPk(
              externo.id,
              { transaction }
            );

          expect(
            trasVinculacionMultiple?.nombre
          ).toBe('Pedro');

          expect(
            trasVinculacionMultiple?.correo
          ).toBe(
            `pedro-${sufijo}@example.invalid`
          );

          console.log(
            'Vinculación múltiple: EDICIÓN BLOQUEADA'
          );
        } finally {
          // 8. Descartar TODOS los datos ficticios,
          // tanto si la prueba pasa como si falla.
          await transaction.rollback();

          console.log(
            'ROLLBACK ejecutado.'
          );
        }

        // 9. Comprobar ausencia de residuos.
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

        console.log(
          'Sin registros ficticios residuales.'
        );

        await sequelize.close();
      },
      90000
    );
  }
);
