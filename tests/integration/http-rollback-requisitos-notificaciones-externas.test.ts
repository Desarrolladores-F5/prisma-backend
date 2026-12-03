import { randomUUID } from 'node:crypto';

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

import { QueryTypes } from 'sequelize';
import type { Transaction } from 'sequelize';

import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const BASE_PERMITIDA =
  'prisma_test_empresas_externas';

const HOST_PERMITIDO = '127.0.0.1';

/**
 * Contexto exclusivo de la prueba.
 *
 * Permite provocar un fallo controlado
 * después de ejecutar el servicio real
 * de notificaciones.
 */
const contexto = vi.hoisted(() => ({
  fallarDespuesDeNotificar: false,
  notificacionesAntesDelFallo: 0,
}));

vi.mock(
  '../../src/services/notificacionAsignacionDocumentalExterna.service',
  async importOriginal => {
    const original = await importOriginal<
      typeof import(
        '../../src/services/notificacionAsignacionDocumentalExterna.service'
      )
    >();

    return {
      ...original,

      avisarAsignacionDocumentalExterna:
        async (
          parametros: Parameters<
            typeof original.avisarAsignacionDocumentalExterna
          >[0]
        ) => {
          const creadas =
            await original.avisarAsignacionDocumentalExterna(
              parametros
            );

          if (contexto.fallarDespuesDeNotificar) {
            contexto.notificacionesAntesDelFallo =
              creadas;

            if (creadas < 1) {
              throw new Error(
                'La prueba no generó notificaciones antes del fallo.'
              );
            }

            throw new Error(
              'FALLO_CONTROLADO_DESPUES_DE_NOTIFICAR'
            );
          }

          return creadas;
        },
    };
  }
);

function generarRutPrueba(numero: number): string {
  if (
    !Number.isSafeInteger(numero) ||
    numero < 10000000 ||
    numero > 99999999
  ) {
    throw new Error(
      'Número ficticio de RUT inválido.'
    );
  }

  let restante = numero;
  let suma = 0;
  let multiplicador = 2;

  while (restante > 0) {
    suma +=
      (restante % 10) * multiplicador;

    restante = Math.floor(
      restante / 10
    );

    multiplicador =
      multiplicador === 7
        ? 2
        : multiplicador + 1;
  }

  const resultado =
    11 - (suma % 11);

  const verificador =
    resultado === 11
      ? '0'
      : resultado === 10
        ? 'K'
        : String(resultado);

  return `${numero}-${verificador}`;
}

describe(
  'Integración HTTP y MySQL - rollback de requisitos y notificaciones externas',
  () => {
    it(
      'confirma la creación correcta y revierte requisito y avisos ante un fallo',
      async () => {
        // Solo se permite la base local aislada.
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
        } = await import('../../src/models');

        const {
          obtenerEmpresaAdministrador,
        } = await import(
          '../../src/services/asignacionDocumental.service'
        );

        // Verificar la base conectada realmente.
        const [conexion] = await sequelize.query<{
          nombre: string;
        }>(
          'SELECT DATABASE() AS nombre',
          {
            type: QueryTypes.SELECT,
          }
        );

        if (
          conexion?.nombre !==
          BASE_PERMITIDA
        ) {
          throw new Error(
            'BLOQUEADO: base MySQL incorrecta.'
          );
        }

        const secreto =
          process.env.JWT_SECRET;

        if (
          !secreto ||
          secreto.length < 32
        ) {
          throw new Error(
            'JWT_SECRET de pruebas inválido.'
          );
        }

        // Administrador mandante de la base
        // de integración local.
        const administradorId = 2;

        const administrador =
          await Usuario.findByPk(
            administradorId
          );

        if (
          !administrador ||
          administrador.activo !== true ||
          administrador.rol_id !== 1
        ) {
          throw new Error(
            'BLOQUEADO: administrador de pruebas inválido.'
          );
        }

        const mandanteId =
          await obtenerEmpresaAdministrador(
            administradorId
          );

        if (mandanteId !== 1) {
          throw new Error(
            'BLOQUEADO: mandante de prueba inesperada.'
          );
        }

        const token = jwt.sign(
          {
            id: administradorId,
            rol_id: 1,
          },
          secreto,
          {
            expiresIn: '5m',
          }
        );

        const sufijo = randomUUID()
          .replace(/-/g, '')
          .slice(0, 16);

        const semilla = parseInt(
          randomUUID().slice(0, 8),
          16
        );

        const baseRut =
          10000000 +
          (semilla % 80000000);

        const nombreCorrecto =
          `PRISMA-HTTP-OK-${sufijo}`;

        const nombreFallido =
          `PRISMA-HTTP-ROLLBACK-${sufijo}`;

        // Esta transacción protege los
        // datos ficticios de toda la prueba.
        //
        // Nunca será confirmada.
        const principal =
          await sequelize.transaction();

        // Guardamos el método original
        // antes de instalar el espía.
        const transaccionOriginal =
          sequelize.transaction.bind(
            sequelize
          );

        let restaurarTransaccion:
          (() => void) | undefined;

        let contratoId = 0;

        try {
          const [baseTransaccional] =
            await sequelize.query<{
              nombre: string;
            }>(
              'SELECT DATABASE() AS nombre',
              {
                type: QueryTypes.SELECT,
                transaction: principal,
              }
            );

          if (
            baseTransaccional?.nombre !==
            BASE_PERMITIDA
          ) {
            throw new Error(
              'BLOQUEADO: transacción fuera de la base permitida.'
            );
          }

          const mandante =
            await Empresa.findByPk(
              1,
              {
                transaction: principal,
              }
            );

          const faena =
            await Faena.findByPk(
              3,
              {
                transaction: principal,
              }
            );

          if (
            !mandante?.activo ||
            !faena ||
            faena.get('activo') !== true ||
            Number(
              faena.get('empresa_id')
            ) !== 1
          ) {
            throw new Error(
              'BLOQUEADO: referencias de integración inválidas.'
            );
          }

          // Crear empresa ficticia.
          const empresa =
            await Empresa.create(
              {
                nombre:
                  `PRISMA-HTTP-CONTRATISTA-${sufijo}`,
                rut: generarRutPrueba(
                  baseRut + 1
                ),
                activo: true,
              },
              {
                transaction: principal,
              }
            );

          const empresaId =
            Number(
              empresa.get('id')
            );

          // Crear administrador externo
          // exclusivamente para esta prueba.
          const externo =
            await Usuario.create(
              {
                rut: generarRutPrueba(
                  baseRut + 2
                ),
                nombre: 'Externo',
                apellido: 'PruebaHTTP',
                correo:
                  `http-rollback-${sufijo}@example.invalid`,
                rol_id: 4,
                contraseña_hash:
                  'HASH_NO_UTILIZABLE_SOLO_TEST',
                salt: 'SALT_SOLO_TEST',
                activo: true,
              },
              {
                transaction: principal,
              }
            );

          await UsuarioEmpresaExterna.create(
            {
              usuario_id: externo.id,
              empresa_id: empresaId,
              perfil:
                'administrador_externo',
              activo: true,
            },
            {
              transaction: principal,
            }
          );

          // Crear contrato ficticio.
          const contrato =
            await ContratoExterno.create(
              {
                mandante_empresa_id: 1,
                contratista_empresa_id:
                  empresaId,
                faena_id: 3,
                nombre:
                  `Contrato HTTP rollback ${sufijo}`,
                estado: 'pendiente',
              },
              {
                transaction: principal,
              }
            );

          contratoId = contrato.id;

          // =====================================
          // INTERCEPTOR DE TRANSACCIONES CORREGIDO
          // =====================================
          //
          // La ruta utiliza:
          //
          //   sequelize.transaction(callback)
          //
          // Sequelize.findOrCreate utiliza:
          //
          //   sequelize.transaction(options)
          //
          // Ambas llamadas deben funcionar.
          //
          // Para la ruta creamos un SAVEPOINT
          // dentro de la transacción principal.
          //
          // Para findOrCreate conservamos la
          // transacción recibida en las opciones.

          const espia = vi.spyOn(
            sequelize,
            'transaction'
          );

          espia.mockImplementation(
            (async (
              primerArgumento: any,
              segundoArgumento?: any
            ) => {
              // Caso 1:
              // Transacción administrada con
              // callback directo.
              if (
                typeof primerArgumento ===
                'function'
              ) {
                return transaccionOriginal(
                  {
                    transaction: principal,
                  },
                  primerArgumento
                );
              }

              // Caso 2:
              // Transacción administrada con
              // opciones y callback.
              if (
                primerArgumento &&
                typeof primerArgumento ===
                  'object' &&
                typeof segundoArgumento ===
                  'function'
              ) {
                if (
                  primerArgumento.transaction &&
                  primerArgumento.transaction !==
                    principal
                ) {
                  throw new Error(
                    'Transacción HTTP administrada inesperada.'
                  );
                }

                return transaccionOriginal(
                  {
                    ...primerArgumento,
                    transaction: principal,
                  },
                  segundoArgumento
                );
              }

              // Caso 3:
              // Transacción no administrada
              // utilizada por findOrCreate.
              //
              // No reemplazar su transacción.
              // Sequelize debe poder crear su
              // SAVEPOINT interno normalmente.
              if (
                primerArgumento &&
                typeof primerArgumento ===
                  'object' &&
                primerArgumento.transaction
              ) {
                const transaccionRecibida =
                  primerArgumento.transaction as
                    Transaction;

                let ancestro: Transaction | undefined =
                  transaccionRecibida;

                while (
                  ancestro &&
                  ancestro !== principal
                ) {
                  ancestro = (
                    ancestro as Transaction & {
                      parent?: Transaction;
                    }
                  ).parent;
                }

                if (ancestro !== principal) {
                  throw new Error(
                    'findOrCreate recibió una transacción ajena a la prueba.'
                  );
                }

                // Todos los SAVEPOINT de esta prueba
                // se registran bajo la misma transacción
                // principal para evitar nombres repetidos.
                return transaccionOriginal({
                  ...primerArgumento,
                  transaction: principal,
                });
              }

              // Bloqueamos cualquier intento
              // de abrir una transacción nueva
              // independiente de la principal.
              throw new Error(
                'BLOQUEADO: transacción independiente no permitida durante la prueba.'
              );
            }) as typeof sequelize.transaction
          );

          restaurarTransaccion = () => {
            espia.mockRestore();
          };

          // Importar el router después de
          // validar la base de datos.
          const {
            default: requisitosRoutes,
          } = await import(
            '../../src/routes/requisitosDocumentalesExternos.routes'
          );

          const app = express();

          app.use(express.json());

          app.use(
            '/api/contratos-externos',
            requisitosRoutes
          );

          const ruta =
            `/api/contratos-externos/${contratoId}/requisitos`;

          const solicitar = (
            nombre: string
          ) =>
            request(app)
              .post(ruta)
              .set(
                'Authorization',
                `Bearer ${token}`
              )
              .send({ nombre });

          // Consultas de verificación
          // dentro de la transacción principal.
          const contarRequisitos = async (
            nombre: string
          ): Promise<number> => {
            const [registro] =
              await sequelize.query<{
                total: number;
              }>(
                [
                  'SELECT COUNT(*) AS total',
                  'FROM requisitos_documentales_externos',
                  'WHERE contrato_id = :contratoId',
                  '  AND nombre = :nombre',
                ].join('\n'),
                {
                  replacements: {
                    contratoId,
                    nombre,
                  },
                  type: QueryTypes.SELECT,
                  transaction: principal,
                }
              );

            return Number(
              registro.total
            );
          };

          const contarAvisos = async (
            nombre: string
          ): Promise<number> => {
            const [registro] =
              await sequelize.query<{
                total: number;
              }>(
                [
                  'SELECT COUNT(*) AS total',
                  'FROM notificaciones',
                  "WHERE tipo = 'asignacion_documental_externa'",
                  '  AND mensaje LIKE :patron',
                ].join('\n'),
                {
                  replacements: {
                    patron: `%${nombre}%`,
                  },
                  type: QueryTypes.SELECT,
                  transaction: principal,
                }
              );

            return Number(
              registro.total
            );
          };

          // =====================================
          // ESCENARIO 1: SOLICITUD EXITOSA
          // =====================================

          contexto.fallarDespuesDeNotificar =
            false;

          const respuestaCorrecta =
            await solicitar(
              nombreCorrecto
            );

          expect(
            respuestaCorrecta.status
          ).toBe(201);

          expect(
            respuestaCorrecta.body
          ).toMatchObject({
            contratoId,
            nombre: nombreCorrecto,
          });

          expect(
            await contarRequisitos(
              nombreCorrecto
            )
          ).toBe(1);

          expect(
            await contarAvisos(
              nombreCorrecto
            )
          ).toBe(1);

          console.log(
            '✅ HTTP exitoso: requisito y aviso generados correctamente.'
          );

          // =====================================
          // ESCENARIO 2: ERROR CONTROLADO
          // =====================================

          contexto.fallarDespuesDeNotificar =
            true;

          contexto.notificacionesAntesDelFallo =
            0;

          const registrarError = vi.spyOn(
            console,
            'error'
          ).mockImplementation(
            () => {}
          );

          let respuestaFallida: any;

          const loggingAnterior =
            sequelize.options.logging;

          sequelize.options.logging = (sql: string) => {
            const instruccion = sql
              .replace(/^Executing \([^)]*\):\s*/i, '')
              .trim();

            if (
              /^(SAVEPOINT|ROLLBACK|COMMIT|START TRANSACTION|BEGIN|RELEASE SAVEPOINT)\b/i.test(
                instruccion
              )
            ) {
              console.log(
                '[DIAGNOSTICO-TRANSACCION]',
                instruccion
              );
            }
          };

          try {
            respuestaFallida =
              await solicitar(
                nombreFallido
              );
          } finally {
            sequelize.options.logging =
              loggingAnterior;

            registrarError.mockRestore();

            contexto.fallarDespuesDeNotificar =
              false;
          }

          expect(
            respuestaFallida.status
          ).toBe(500);

          expect(
            respuestaFallida.body
          ).toEqual({
            mensaje:
              'No fue posible crear la solicitud documental.',
          });

          // El servicio REAL alcanzó a crear
          // una notificación antes del error.
          expect(
            contexto.notificacionesAntesDelFallo
          ).toBe(1);

          // El requisito fallido se revierte.
          expect(
            await contarRequisitos(
              nombreFallido
            )
          ).toBe(0);

          // La notificación fallida también.
          expect(
            await contarAvisos(
              nombreFallido
            )
          ).toBe(0);

          // La operación exitosa sigue intacta.
          expect(
            await contarRequisitos(
              nombreCorrecto
            )
          ).toBe(1);

          expect(
            await contarAvisos(
              nombreCorrecto
            )
          ).toBe(1);

          console.log(
            '✅ Fallo HTTP: requisito revertido.'
          );

          console.log(
            '✅ Fallo HTTP: notificación revertida.'
          );

          console.log(
            '✅ Operación HTTP exitosa permanece consistente.'
          );
        } finally {
          contexto.fallarDespuesDeNotificar =
            false;

          // Restaurar siempre el método
          // original de Sequelize.
          restaurarTransaccion?.();

          // Nunca confirmar los registros
          // ficticios de integración.
          if (!principal.finished) {
            await principal.rollback();
          }
        }

        // Comprobar que ninguna solicitud
        // ficticia persistió tras el rollback.
        const [restantes] =
          await sequelize.query<{
            total: number;
          }>(
            [
              'SELECT COUNT(*) AS total',
              'FROM requisitos_documentales_externos',
              'WHERE nombre IN (:nombres)',
            ].join('\n'),
            {
              replacements: {
                nombres: [
                  nombreCorrecto,
                  nombreFallido,
                ],
              },
              type: QueryTypes.SELECT,
            }
          );

        expect(
          Number(restantes.total)
        ).toBe(0);

        console.log(
          '✅ Rollback principal confirmado: sin requisitos ficticios persistentes.'
        );
      }
    );
  }
);
