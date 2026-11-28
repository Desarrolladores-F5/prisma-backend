import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';
import type { Transaction } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';
const PREFIJO = 'PRISMA-FINALIZACION-';

describe('Integración MySQL - finalización concurrente externa', () => {
  it('solo permite una decisión final y su notificación', async () => {
    // Bloquear antes de abrir conexiones o efectuar escrituras.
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
        'BLOQUEADO: esta integración solo admite MySQL local.'
      );
    }

    const {
      sequelize,
      Usuario,
      UsuarioEmpresaExterna,
      ContratoExterno,
      Documento,
      AcreditacionDocumentalExterna,
    } = await import('../../src/models');

    const {
      registrarAcreditacionDocumentalExterna,
    } = await import(
      '../../src/services/registroAcreditacionDocumentalExterna.service'
    );

    const {
      revisarAcreditacionDocumentalExterna,
    } = await import(
      '../../src/services/revisionAcreditacionDocumentalExterna.service'
    );

    const identificador = randomUUID()
      .replace(/-/g, '')
      .slice(0, 16);

    const rut = 'TEST-' + identificador;
    const nombreContrato = PREFIJO + identificador;
    const nombreDocumento =
      'Documento finalizacion ' + identificador;

    const correo =
      'finalizacion-' + identificador + '@example.invalid';

    const verificarBase = async (
      transaction: Transaction
    ): Promise<void> => {
      const filas = await sequelize.query<{ nombre: string }>(
        'SELECT DATABASE() AS nombre',
        {
          type: QueryTypes.SELECT,
          transaction,
        }
      );

      if (filas[0]?.nombre !== BASE_PERMITIDA) {
        throw new Error(
          'BLOQUEADO: conexión fuera de la base de integración.'
        );
      }
    };

    // Recuperar IDs mediante identificadores únicos, incluso
    // si la transacción se confirmó antes de devolver resultados.
    const limpiarDatosDeEstaEjecucion =
      async (): Promise<void> => {
        await sequelize.transaction(async transaction => {
          await verificarBase(transaction);

          const contratos = await sequelize.query<{
            id: number;
          }>(
            `SELECT id
             FROM contratos_externos
             WHERE nombre = :nombre`,
            {
              replacements: {
                nombre: nombreContrato,
              },
              type: QueryTypes.SELECT,
              transaction,
            }
          );

          const usuarios = await sequelize.query<{
            id: number;
          }>(
            `SELECT id
             FROM usuarios
             WHERE rut = :rut
               AND correo = :correo`,
            {
              replacements: {
                rut,
                correo,
              },
              type: QueryTypes.SELECT,
              transaction,
            }
          );

          const documentos = await sequelize.query<{
            id: number;
          }>(
            `SELECT id
             FROM documentos
             WHERE nombre = :nombre
               AND empresa_id = 3`,
            {
              replacements: {
                nombre: nombreDocumento,
              },
              type: QueryTypes.SELECT,
              transaction,
            }
          );

          if (
            contratos.length > 1 ||
            usuarios.length > 1 ||
            documentos.length > 1
          ) {
            throw new Error(
              'BLOQUEADO: múltiples registros con el identificador único.'
            );
          }

          const contratoId = contratos[0]?.id;
          const usuarioId = usuarios[0]?.id;
          const documentoId = documentos[0]?.id;

          // Eliminar solamente las notificaciones
          // correspondientes al escenario ficticio.
          if (
            contratoId !== undefined &&
            usuarioId !== undefined
          ) {
            await sequelize.query(
              `DELETE n FROM notificaciones n
               JOIN acreditaciones_documentales_externas a
                 ON n.clave_evento LIKE CONCAT(
                   'acreditacion_externa:decision:', a.id, ':%'
                 )
               WHERE a.contrato_id = :contratoId
                 AND n.usuario_id = :usuarioId
                 AND n.origen = 'acreditaciones_externas'`,
              {
                replacements: {
                  contratoId,
                  usuarioId,
                },
                transaction,
              }
            );
          }

          // Eliminar exclusivamente las acreditaciones y
          // requisitos pertenecientes al contrato ficticio.
          if (contratoId !== undefined) {
            await sequelize.query(
              `DELETE FROM acreditaciones_documentales_externas
               WHERE contrato_id = :id`,
              {
                replacements: {
                  id: contratoId,
                },
                transaction,
              }
            );

            await sequelize.query(
              `DELETE FROM requisitos_documentales_externos
               WHERE contrato_id = :id`,
              {
                replacements: {
                  id: contratoId,
                },
                transaction,
              }
            );

            await sequelize.query(
              `DELETE FROM contratos_externos
               WHERE id = :id
                 AND nombre = :nombre`,
              {
                replacements: {
                  id: contratoId,
                  nombre: nombreContrato,
                },
                transaction,
              }
            );
          }

          // Eliminar exclusivamente el documento ficticio.
          if (documentoId !== undefined) {
            await sequelize.query(
              `DELETE FROM documentos
               WHERE id = :id
                 AND nombre = :nombre
                 AND empresa_id = 3`,
              {
                replacements: {
                  id: documentoId,
                  nombre: nombreDocumento,
                },
                transaction,
              }
            );
          }

          // Eliminar la vinculación y el usuario ficticio.
          if (usuarioId !== undefined) {
            await sequelize.query(
              `DELETE FROM usuarios_empresas_externas
               WHERE usuario_id = :id
                 AND empresa_id = 3`,
              {
                replacements: {
                  id: usuarioId,
                },
                transaction,
              }
            );

            await sequelize.query(
              `DELETE FROM usuarios
               WHERE id = :id
                 AND rut = :rut
                 AND correo = :correo`,
              {
                replacements: {
                  id: usuarioId,
                  rut,
                  correo,
                },
                transaction,
              }
            );
          }

          // Comprobar que no quedan registros principales.
          const filas = await sequelize.query<{
            contratos: number;
            usuarios: number;
            documentos: number;
          }>(
            `SELECT
              (
                SELECT COUNT(*)
                FROM contratos_externos
                WHERE nombre = :contrato
              ) AS contratos,
              (
                SELECT COUNT(*)
                FROM usuarios
                WHERE rut = :rut
                  AND correo = :correo
              ) AS usuarios,
              (
                SELECT COUNT(*)
                FROM documentos
                WHERE nombre = :documento
                  AND empresa_id = 3
              ) AS documentos`,
            {
              replacements: {
                contrato: nombreContrato,
                rut,
                correo,
                documento: nombreDocumento,
              },
              type: QueryTypes.SELECT,
              transaction,
            }
          );

          expect(Number(filas[0].contratos)).toBe(0);
          expect(Number(filas[0].usuarios)).toBe(0);
          expect(Number(filas[0].documentos)).toBe(0);
        });

        console.log(
          'Limpieza verificada para:',
          identificador
        );
      };

    try {
      // Esta transacción se confirma intencionalmente.
      // Las dos conexiones concurrentes deben poder leer
      // la misma acreditación desde MySQL.
      const acreditacionId =
        await sequelize.transaction(async transaction => {
          await verificarBase(transaction);

          const presentador = await Usuario.create(
            {
              rut,
              nombre: 'Usuario',
              apellido: 'Concurrencia',
              correo,
              rol_id: 3,
              contraseña_hash:
                'CREDENCIAL_NO_UTILIZABLE_SOLO_TEST',
              salt: 'SALT_SOLO_TEST',
              activo: true,
            },
            { transaction }
          );

          await UsuarioEmpresaExterna.create(
            {
              usuario_id: presentador.id,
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
              nombre: nombreContrato,
              estado: 'pendiente',
            },
            { transaction }
          );

          const [requisitoId] = await sequelize.query(
            `INSERT INTO requisitos_documentales_externos
              (
                contrato_id,
                nombre,
                destinatario,
                obligatorio,
                periodicidad,
                activo
              )
             VALUES (
                :contratoId,
                :nombre,
                'empresa',
                1,
                'unica',
                1
              )`,
            {
              replacements: {
                contratoId: contrato.id,
                nombre:
                  'Requisito concurrencia ' + identificador,
              },
              type: QueryTypes.INSERT,
              transaction,
            }
          );

          const documento = await Documento.create(
            {
              nombre: nombreDocumento,
              tipo: 'acreditacion_prueba',
              url: '/pruebas/concurrencia-ficticia.pdf',
              version: '1.0',
              empresa_id: 3,
            },
            { transaction }
          );

          const acreditacion =
            await registrarAcreditacionDocumentalExterna({
              administradorId: presentador.id,
              contratoId: contrato.id,
              requisitoId,
              documentoId: documento.id,
              transaction,
            });

          expect(acreditacion.estado).toBe('pendiente');

          return acreditacion.id;
        });

      console.log(
        'Escenario ficticio confirmado:',
        nombreContrato
      );

      // Primero se inicia la revisión usando el administrador
      // autorizado, confirmado en la base de integración.
      const administradorId = 2;

      await sequelize.transaction(async transaction => {
        await verificarBase(transaction);

        const inicio =
          await revisarAcreditacionDocumentalExterna({
            administradorId,
            acreditacionId,
            accion: 'iniciar_revision',
            transaction,
          });

        expect(inicio.estado).toBe('en_revision');
      });

      // Dos transacciones independientes compiten por cerrar
      // una única acreditación. Solo una puede confirmar.
      const intentarFinalizar = (
        accion: 'aprobar' | 'rechazar'
      ) =>
        sequelize.transaction(async transaction => {
          await verificarBase(transaction);

          return revisarAcreditacionDocumentalExterna({
            administradorId,
            acreditacionId,
            accion,
            ...(accion === 'rechazar'
              ? {
                  observaciones:
                    'Documento ficticio no conforme.',
                }
              : {}),
            transaction,
          });
        });

      const resultados = await Promise.allSettled([
        intentarFinalizar('aprobar'),
        intentarFinalizar('rechazar'),
      ]);

      const exitosos = resultados.filter(
        resultado => resultado.status === 'fulfilled'
      );

      const fallidos = resultados.filter(
        resultado => resultado.status === 'rejected'
      );

      expect(exitosos).toHaveLength(1);
      expect(fallidos).toHaveLength(1);

      const estadoEsperado =
        resultados[0].status === 'fulfilled'
          ? 'aprobado'
          : 'rechazado';

      const acreditacion =
        await AcreditacionDocumentalExterna.findByPk(
          acreditacionId
        );

      expect(acreditacion?.estado).toBe(estadoEsperado);
      expect(acreditacion?.revisado_por).toBe(administradorId);
      expect(acreditacion?.fecha_revision).toBeTruthy();

      if (estadoEsperado === 'rechazado') {
        expect(acreditacion?.observaciones).toBe(
          'Documento ficticio no conforme.'
        );
      }

      // La notificación debe corresponder únicamente a la
      // decisión confirmada y al presentador ficticio.
      const notificaciones = await sequelize.query<{
        tipo: string;
        clave_evento: string;
        usuario_id: number;
      }>(
        `SELECT n.tipo, n.clave_evento, n.usuario_id
         FROM notificaciones n
         JOIN usuarios u ON u.id = n.usuario_id
         WHERE u.rut = :rut
           AND u.correo = :correo
           AND n.origen = 'acreditaciones_externas'
           AND n.clave_evento LIKE :prefijo`,
        {
          replacements: {
            rut,
            correo,
            prefijo:
              `acreditacion_externa:decision:${acreditacionId}:%`,
          },
          type: QueryTypes.SELECT,
        }
      );

      expect(notificaciones).toHaveLength(1);

      expect(notificaciones[0].clave_evento).toBe(
        `acreditacion_externa:decision:${acreditacionId}:${estadoEsperado}:${notificaciones[0].usuario_id}`
      );

      expect(notificaciones[0].tipo).toBe(
        estadoEsperado === 'aprobado'
          ? 'aprobacion_documental_externa'
          : 'rechazo_documental_externo'
      );

      console.log(
        'Decisión confirmada:',
        estadoEsperado
      );

      console.log(
        'Decisión competidora rechazada.'
      );

      console.log(
        'Única notificación consistente verificada.'
      );
    } finally {
      // La limpieza se intenta incluso si falla la prueba.
      try {
        await limpiarDatosDeEstaEjecucion();
      } finally {
        await sequelize.close();
      }
    }
  }, 90000);
});
