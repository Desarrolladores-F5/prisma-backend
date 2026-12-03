import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';
const HOST_PERMITIDO = '127.0.0.1';

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

function generarRutPrueba(numero: number): string {
  if (
    !Number.isSafeInteger(numero) ||
    numero < 10000000 ||
    numero > 99999999
  ) {
    throw new Error('Número de RUT de prueba inválido.');
  }

  let restante = numero;
  let suma = 0;
  let multiplicador = 2;

  while (restante > 0) {
    suma += (restante % 10) * multiplicador;
    restante = Math.floor(restante / 10);

    multiplicador =
      multiplicador === 7 ? 2 : multiplicador + 1;
  }

  const resultado = 11 - (suma % 11);

  const verificador =
    resultado === 11
      ? '0'
      : resultado === 10
        ? 'K'
        : String(resultado);

  return `${numero}-${verificador}`;
}

describe(
  'Integración MySQL - aislamiento de notificaciones externas',
  () => {
    it(
      'retira avisos de una contratista desvinculada sin afectar otra empresa autorizada',
      async () => {
        // Protección antes de importar modelos.
        if (
          process.env.DB_NAME !== BASE_PERMITIDA ||
          process.env.DB_HOST !== HOST_PERMITIDO
        ) {
          throw new Error(
            'BLOQUEADO: entorno MySQL no autorizado.'
          );
        }

        const {
          sequelize,
          Usuario,
          Empresa,
          Faena,
          ContratoExterno,
          UsuarioEmpresaExterna,
          Notificacion,
        } = await import('../../src/models');

        const {
          obtenerIdsNotificacionesExternasAutorizadas,
        } = await import(
          '../../src/services/autorizacionNotificacionesExternas.service'
        );

        // Verificar la base real de la conexión.
        const [base] = await sequelize.query<{
          nombre: string;
        }>(
          'SELECT DATABASE() AS nombre',
          {
            type: QueryTypes.SELECT,
          }
        );

        if (base?.nombre !== BASE_PERMITIDA) {
          throw new Error(
            'BLOQUEADO: conexión MySQL no autorizada.'
          );
        }

        const sufijo = randomUUID()
          .replace(/-/g, '')
          .slice(0, 16);

        const semilla = parseInt(
          randomUUID().slice(0, 8),
          16
        );

        const baseRut =
          10000000 + (semilla % 80000000);

        const rutPrueba = (indice: number) =>
          generarRutPrueba(baseRut + indice);

        const transaction =
          await sequelize.transaction();

        let clavesCreadas: string[] = [];
        let usuarioId: number | null = null;

        try {
          // Comprobar que la transacción también
          // utiliza exclusivamente la base permitida.
          const [baseTransaccional] =
            await sequelize.query<{
              nombre: string;
            }>(
              'SELECT DATABASE() AS nombre',
              {
                type: QueryTypes.SELECT,
                transaction,
              }
            );

          if (
            baseTransaccional?.nombre !==
            BASE_PERMITIDA
          ) {
            throw new Error(
              'BLOQUEADO: transacción fuera de la base autorizada.'
            );
          }

          // Referencias locales de la prueba.
          const mandante = await Empresa.findByPk(
            1,
            { transaction }
          );

          const faena = await Faena.findByPk(
            3,
            { transaction }
          );

          if (
            !mandante?.activo ||
            !faena ||
            faena.get('activo') !== true ||
            Number(faena.get('empresa_id')) !== 1
          ) {
            throw new Error(
              'BLOQUEADO: referencias locales inválidas.'
            );
          }

          // Crear dos contratistas ficticias.
          const empresaA = await Empresa.create(
            {
              nombre: `PRISMA-AISLAMIENTO-A-${sufijo}`,
              rut: rutPrueba(1),
              activo: true,
            },
            { transaction }
          );

          const empresaB = await Empresa.create(
            {
              nombre: `PRISMA-AISLAMIENTO-B-${sufijo}`,
              rut: rutPrueba(2),
              activo: true,
            },
            { transaction }
          );

          const empresaAId = Number(
            empresaA.get('id')
          );

          const empresaBId = Number(
            empresaB.get('id')
          );

          expect(idValido(empresaAId)).toBe(true);
          expect(idValido(empresaBId)).toBe(true);

          // Un único administrador externo
          // vinculado inicialmente a ambas.
          const administrador = await Usuario.create(
            {
              rut: rutPrueba(3),
              nombre: 'Administrador',
              apellido: 'Multiempresa',
              correo:
                `aislamiento-${sufijo}@example.invalid`,
              rol_id: 4,
              contraseña_hash:
                'HASH_NO_UTILIZABLE_SOLO_TEST',
              salt: 'SALT_SOLO_TEST',
              activo: true,
            },
            { transaction }
          );

          usuarioId = administrador.id;

          const vinculacionA =
            await UsuarioEmpresaExterna.create(
              {
                usuario_id: usuarioId,
                empresa_id: empresaAId,
                perfil: 'administrador_externo',
                activo: true,
              },
              { transaction }
            );

          const vinculacionB =
            await UsuarioEmpresaExterna.create(
              {
                usuario_id: usuarioId,
                empresa_id: empresaBId,
                perfil: 'administrador_externo',
                activo: true,
              },
              { transaction }
            );

          // Contratos ficticios independientes.
          const contratoA = await ContratoExterno.create(
            {
              mandante_empresa_id: 1,
              contratista_empresa_id: empresaAId,
              faena_id: 3,
              nombre: `Contrato aislamiento A ${sufijo}`,
              estado: 'pendiente',
            },
            { transaction }
          );

          const contratoB = await ContratoExterno.create(
            {
              mandante_empresa_id: 1,
              contratista_empresa_id: empresaBId,
              faena_id: 3,
              nombre: `Contrato aislamiento B ${sufijo}`,
              estado: 'pendiente',
            },
            { transaction }
          );

          // Crear requisitos documentales asociados
          // individualmente a cada contrato.
          async function crearRequisito(
            contratoId: number,
            nombre: string
          ): Promise<number> {
            const [idInsertado, filas] =
              await sequelize.query(
                [
                  'INSERT INTO requisitos_documentales_externos',
                  ' (contrato_id, nombre, destinatario,',
                  ' obligatorio, periodicidad, activo)',
                  'VALUES',
                  " (:contratoId, :nombre, 'empresa',",
                  " 1, 'unica', 1)",
                ].join('\n'),
                {
                  replacements: {
                    contratoId,
                    nombre,
                  },
                  type: QueryTypes.INSERT,
                  transaction,
                }
              );

            const id = Number(idInsertado);

            if (filas !== 1 || !idValido(id)) {
              throw new Error(
                'No fue posible crear el requisito ficticio.'
              );
            }

            return id;
          }

          const requisitoAId = await crearRequisito(
            contratoA.id,
            `Documento A ${sufijo}`
          );

          const requisitoBId = await crearRequisito(
            contratoB.id,
            `Documento B ${sufijo}`
          );

          // Crear avisos documentales de ambas
          // contratistas para el MISMO usuario.
          const claveA =
            `asignacion_documental_externa:${requisitoAId}:${usuarioId}`;

          const claveB =
            `asignacion_documental_externa:${requisitoBId}:${usuarioId}`;

          const clavePersonal =
            `prisma:aislamiento:personal:${sufijo}:${usuarioId}`;

          clavesCreadas = [
            claveA,
            claveB,
            clavePersonal,
          ];

          const avisoA = await Notificacion.create(
            {
              usuario_id: usuarioId,
              tipo: 'asignacion_documental_externa',
              origen: 'documentos_externos',
              clave_evento: claveA,
              mensaje: `Solicitud empresa A ${sufijo}`,
              leido: false,
              activo: true,
            },
            { transaction }
          );

          const avisoB = await Notificacion.create(
            {
              usuario_id: usuarioId,
              tipo: 'asignacion_documental_externa',
              origen: 'documentos_externos',
              clave_evento: claveB,
              mensaje: `Solicitud empresa B ${sufijo}`,
              leido: false,
              activo: true,
            },
            { transaction }
          );

          // Aviso personal no documental:
          // debe conservarse mientras el usuario
          // continúe autorizado por el controlador.
          const avisoPersonal =
            await Notificacion.create(
              {
                usuario_id: usuarioId,
                tipo: 'recordatorio_personal_prueba',
                origen: 'prueba_integracion',
                clave_evento: clavePersonal,
                mensaje: `Aviso personal ${sufijo}`,
                leido: false,
                activo: true,
              },
              { transaction }
            );

          // PRUEBA 1:
          // Con ambas vinculaciones activas,
          // debe ver ambos avisos documentales.
          const idsIniciales =
            await obtenerIdsNotificacionesExternasAutorizadas(
              usuarioId,
              transaction
            );

          expect(
            idsIniciales
          ).toEqual(
            expect.arrayContaining([
              avisoA.id,
              avisoB.id,
              avisoPersonal.id,
            ])
          );

          expect(idsIniciales).toHaveLength(3);

          console.log(
            '✅ Ambas contratistas activas: avisos A y B autorizados.'
          );

          // Desactivar solamente la vinculación A.
          await vinculacionA.update(
            {
              activo: false,
            },
            { transaction }
          );

          // PRUEBA 2:
          // El aviso A debe desaparecer,
          // pero el aviso B continúa disponible.
          const idsTrasDesactivarA =
            await obtenerIdsNotificacionesExternasAutorizadas(
              usuarioId,
              transaction
            );

          expect(
            idsTrasDesactivarA
          ).not.toContain(avisoA.id);

          expect(
            idsTrasDesactivarA
          ).toContain(avisoB.id);

          expect(
            idsTrasDesactivarA
          ).toContain(avisoPersonal.id);

          expect(
            idsTrasDesactivarA
          ).toHaveLength(2);

          console.log(
            '✅ Empresa A desactivada: aviso A excluido.'
          );

          console.log(
            '✅ Empresa B activa: aviso B autorizado.'
          );

          // PRUEBA 3:
          // Reactivar A debe recuperar sus avisos.
          await vinculacionA.update(
            {
              activo: true,
            },
            { transaction }
          );

          const idsTrasReactivarA =
            await obtenerIdsNotificacionesExternasAutorizadas(
              usuarioId,
              transaction
            );

          expect(
            idsTrasReactivarA
          ).toContain(avisoA.id);

          expect(
            idsTrasReactivarA
          ).toContain(avisoB.id);

          expect(
            idsTrasReactivarA
          ).toContain(avisoPersonal.id);

          console.log(
            '✅ Empresa A reactivada: aviso recuperado.'
          );

          // PRUEBA 4:
          // Desactivar B conserva A.
          await vinculacionB.update(
            {
              activo: false,
            },
            { transaction }
          );

          const idsTrasDesactivarB =
            await obtenerIdsNotificacionesExternasAutorizadas(
              usuarioId,
              transaction
            );

          expect(
            idsTrasDesactivarB
          ).toContain(avisoA.id);

          expect(
            idsTrasDesactivarB
          ).not.toContain(avisoB.id);

          expect(
            idsTrasDesactivarB
          ).toContain(avisoPersonal.id);

          expect(
            idsTrasDesactivarB
          ).toHaveLength(2);

          console.log(
            '✅ Empresa B desactivada: aviso B excluido.'
          );
        } finally {
          // Nunca confirmar registros ficticios.
          if (!transaction.finished) {
            await transaction.rollback();
          }
        }

        // PRUEBA 5:
        // Confirmar que el rollback no dejó
        // ninguna notificación ficticia.
        const [restantes] =
          await sequelize.query<{ total: number }>(
            [
              'SELECT COUNT(*) AS total',
              'FROM notificaciones',
              'WHERE clave_evento IN (:claves)',
            ].join('\n'),
            {
              replacements: {
                claves: clavesCreadas,
              },
              type: QueryTypes.SELECT,
            }
          );

        expect(Number(restantes.total)).toBe(0);

        console.log(
          '✅ Rollback confirmado: sin avisos ficticios persistentes.'
        );
      }
    );
  }
);
