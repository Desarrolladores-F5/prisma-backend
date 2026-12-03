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
  'Integración MySQL - aislamiento de decisiones documentales externas',
  () => {
    it(
      'autoriza aprobaciones y rechazos únicamente de contratistas vinculadas',
      async () => {
        // Seguridad obligatoria antes de importar
        // modelos o ejecutar consultas de escritura.
        if (
          process.env.DB_NAME !== BASE_PERMITIDA ||
          process.env.DB_HOST !== HOST_PERMITIDO
        ) {
          throw new Error(
            'BLOQUEADO: base MySQL de integración no autorizada.'
          );
        }

        const {
          sequelize,
          Usuario,
          Empresa,
          Faena,
          ContratoExterno,
          UsuarioEmpresaExterna,
          Documento,
          AcreditacionDocumentalExterna,
          Notificacion,
        } = await import('../../src/models');

        const {
          obtenerIdsNotificacionesExternasAutorizadas,
        } = await import(
          '../../src/services/autorizacionNotificacionesExternas.service'
        );

        // Verificar la base realmente conectada.
        const [conexion] = await sequelize.query<{
          nombre: string;
        }>(
          'SELECT DATABASE() AS nombre',
          {
            type: QueryTypes.SELECT,
          }
        );

        if (conexion?.nombre !== BASE_PERMITIDA) {
          throw new Error(
            'BLOQUEADO: conexión fuera de la base de pruebas.'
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

        const clavesCreadas: string[] = [];

        const transaction =
          await sequelize.transaction();

        try {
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
              'BLOQUEADO: transacción MySQL no autorizada.'
            );
          }

          // Referencias locales verificadas.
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

          // Empresas ficticias e independientes.
          const empresaA = await Empresa.create(
            {
              nombre: `PRISMA-DECISION-A-${sufijo}`,
              rut: rutPrueba(1),
              activo: true,
            },
            { transaction }
          );

          const empresaB = await Empresa.create(
            {
              nombre: `PRISMA-DECISION-B-${sufijo}`,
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

          if (
            !idValido(empresaAId) ||
            !idValido(empresaBId)
          ) {
            throw new Error(
              'Identificadores de empresas ficticias inválidos.'
            );
          }

          // Un administrador externo compartido.
          const administrador = await Usuario.create(
            {
              rut: rutPrueba(3),
              nombre: 'Administrador',
              apellido: 'Decisiones',
              correo:
                `decisiones-${sufijo}@example.invalid`,
              rol_id: 4,
              contraseña_hash:
                'HASH_NO_UTILIZABLE_SOLO_TEST',
              salt: 'SALT_SOLO_TEST',
              activo: true,
            },
            { transaction }
          );

          const usuarioId = administrador.id;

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

          const contratoA = await ContratoExterno.create(
            {
              mandante_empresa_id: 1,
              contratista_empresa_id: empresaAId,
              faena_id: 3,
              nombre: `Contrato decisión A ${sufijo}`,
              estado: 'pendiente',
            },
            { transaction }
          );

          const contratoB = await ContratoExterno.create(
            {
              mandante_empresa_id: 1,
              contratista_empresa_id: empresaBId,
              faena_id: 3,
              nombre: `Contrato decisión B ${sufijo}`,
              estado: 'pendiente',
            },
            { transaction }
          );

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
            `Requisito decisión A ${sufijo}`
          );

          const requisitoBId = await crearRequisito(
            contratoB.id,
            `Requisito decisión B ${sufijo}`
          );

          // Documentos ficticios independientes.
          // Se utiliza la misma estructura de
          // pruebas HTTP de acreditación ya existente.
          const documentoA = await Documento.create(
            {
              nombre: `Documento decisión A ${sufijo}`,
              tipo: 'acreditacion_prueba',
              url: '/pruebas/documento-decision-a.pdf',
              version: '1.0',
              empresa_id: empresaAId,
            },
            { transaction }
          );

          const documentoB = await Documento.create(
            {
              nombre: `Documento decisión B ${sufijo}`,
              tipo: 'acreditacion_prueba',
              url: '/pruebas/documento-decision-b.pdf',
              version: '1.0',
              empresa_id: empresaBId,
            },
            { transaction }
          );

          // Una acreditación aprobada en A.
          const acreditacionA =
            await AcreditacionDocumentalExterna.create(
              {
                contrato_id: contratoA.id,
                requisito_id: requisitoAId,
                documento_id: documentoA.id,
                contrato_trabajador_id: null,
                presentado_por: usuarioId,
                estado: 'aprobado',
              },
              { transaction }
            );

          // Una acreditación rechazada en B.
          const acreditacionB =
            await AcreditacionDocumentalExterna.create(
              {
                contrato_id: contratoB.id,
                requisito_id: requisitoBId,
                documento_id: documentoB.id,
                contrato_trabajador_id: null,
                presentado_por: usuarioId,
                estado: 'rechazado',
                observaciones:
                  'Rechazo ficticio de prueba.',
              },
              { transaction }
            );

          const claveA =
            'acreditacion_externa:decision:' +
            acreditacionA.id +
            ':aprobado:' +
            usuarioId;

          const claveB =
            'acreditacion_externa:decision:' +
            acreditacionB.id +
            ':rechazado:' +
            usuarioId;

          clavesCreadas.push(claveA, claveB);

          const avisoA = await Notificacion.create(
            {
              usuario_id: usuarioId,
              tipo: 'aprobacion_documental_externa',
              origen: 'acreditaciones_externas',
              clave_evento: claveA,
              mensaje:
                `Aprobación ficticia A ${sufijo}`,
              leido: false,
              activo: true,
            },
            { transaction }
          );

          const avisoB = await Notificacion.create(
            {
              usuario_id: usuarioId,
              tipo: 'rechazo_documental_externo',
              origen: 'acreditaciones_externas',
              clave_evento: claveB,
              mensaje:
                `Rechazo ficticio B ${sufijo}`,
              leido: false,
              activo: true,
            },
            { transaction }
          );

          // PRUEBA 1:
          // Ambas empresas activas y vinculadas.
          let ids =
            await obtenerIdsNotificacionesExternasAutorizadas(
              usuarioId,
              transaction
            );

          expect(ids).toEqual(
            expect.arrayContaining([
              avisoA.id,
              avisoB.id,
            ])
          );

          expect(ids).toHaveLength(2);

          console.log(
            '✅ Aprobación A y rechazo B autorizados inicialmente.'
          );

          // PRUEBA 2:
          // Se desactiva exclusivamente A.
          await vinculacionA.update(
            { activo: false },
            { transaction }
          );

          ids =
            await obtenerIdsNotificacionesExternasAutorizadas(
              usuarioId,
              transaction
            );

          expect(ids).not.toContain(avisoA.id);
          expect(ids).toContain(avisoB.id);
          expect(ids).toHaveLength(1);

          console.log(
            '✅ Sin vinculación A: aprobación A bloqueada.'
          );

          console.log(
            '✅ Vinculación B activa: rechazo B disponible.'
          );

          // PRUEBA 3:
          // Reactivar A devuelve su autorización.
          await vinculacionA.update(
            { activo: true },
            { transaction }
          );

          ids =
            await obtenerIdsNotificacionesExternasAutorizadas(
              usuarioId,
              transaction
            );

          expect(ids).toContain(avisoA.id);
          expect(ids).toContain(avisoB.id);

          console.log(
            '✅ Vinculación A reactivada: aprobación recuperada.'
          );

          // PRUEBA 4:
          // Se desactiva exclusivamente B.
          await vinculacionB.update(
            { activo: false },
            { transaction }
          );

          ids =
            await obtenerIdsNotificacionesExternasAutorizadas(
              usuarioId,
              transaction
            );

          expect(ids).toContain(avisoA.id);
          expect(ids).not.toContain(avisoB.id);
          expect(ids).toHaveLength(1);

          console.log(
            '✅ Sin vinculación B: rechazo B bloqueado.'
          );

          // PRUEBA 5:
          // Un evento con clave alterada no debe
          // superar la validación empresarial.
          const claveAlterada =
            'acreditacion_externa:decision:' +
            acreditacionA.id +
            ':rechazado:' +
            usuarioId;

          clavesCreadas.push(claveAlterada);

          const avisoAlterado =
            await Notificacion.create(
              {
                usuario_id: usuarioId,
                tipo: 'aprobacion_documental_externa',
                origen: 'acreditaciones_externas',
                clave_evento: claveAlterada,
                mensaje:
                  `Clave alterada ${sufijo}`,
                leido: false,
                activo: true,
              },
              { transaction }
            );

          ids =
            await obtenerIdsNotificacionesExternasAutorizadas(
              usuarioId,
              transaction
            );

          expect(ids).not.toContain(
            avisoAlterado.id
          );

          console.log(
            '✅ Evento con clave inconsistente bloqueado.'
          );

        } finally {
          // Los datos ficticios nunca se confirman.
          if (!transaction.finished) {
            await transaction.rollback();
          }
        }

        // PRUEBA 6:
        // Confirmar limpieza de avisos ficticios.
        const [restantes] =
          await sequelize.query<{
            total: number;
          }>(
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
