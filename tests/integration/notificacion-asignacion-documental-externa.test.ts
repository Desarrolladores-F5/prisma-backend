import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';

const BASE_PERMITIDA = 'prisma_test_empresas_externas';
const HOST_PERMITIDO = '127.0.0.1';

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

/**
 * Genera RUT chilenos sintácticamente válidos,
 * de longitud compatible con las columnas habituales.
 *
 * Son identificadores ficticios y solo deben
 * utilizarse en la base de integración autorizada.
 */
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
  'Integración MySQL - notificación de asignación documental externa',
  () => {
    it(
      'notifica solo a administradores autorizados, evita duplicados y revierte los datos de prueba',
      async () => {
        if (
          process.env.DB_NAME !== BASE_PERMITIDA ||
          process.env.DB_HOST !== HOST_PERMITIDO
        ) {
          throw new Error(
            'BLOQUEADO: entorno MySQL de pruebas no autorizado.'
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
          avisarAsignacionDocumentalExterna,
        } = await import(
          '../../src/services/notificacionAsignacionDocumentalExterna.service'
        );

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

        // Un bloque de RUT ficticios distintos,
        // todos con longitud máxima de 10 caracteres.
        const semilla = parseInt(
          randomUUID().slice(0, 8),
          16
        );

        const baseRut =
          10000000 + (semilla % 80000000);

        const rutPrueba = (indice: number) =>
          generarRutPrueba(baseRut + indice);

        const nombreRequisito =
          `PRISMA-AVISO-INICIAL-${sufijo}`;

        let requisitoId: number | null = null;
        let claveEvento = '';

        const transaction =
          await sequelize.transaction();

        try {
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
              'BLOQUEADO: referencias de prueba inválidas.'
            );
          }

          // Crear dos empresas exclusivamente ficticias.
          const contratista = await Empresa.create(
            {
              nombre: `PRISMA-AVISO-EMPRESA-${sufijo}`,
              rut: rutPrueba(1),
              activo: true,
            },
            { transaction }
          );

          const empresaId = Number(
            contratista.get('id')
          );

          const empresaAjena = await Empresa.create(
            {
              nombre: `PRISMA-AVISO-AJENA-${sufijo}`,
              rut: rutPrueba(2),
              activo: true,
            },
            { transaction }
          );

          const empresaAjenaId = Number(
            empresaAjena.get('id')
          );

          expect(idValido(empresaId)).toBe(true);
          expect(idValido(empresaAjenaId)).toBe(true);

          // Usuarios de prueba con RUT válidos y únicos.
          async function crearUsuario(
            etiqueta: string,
            indiceRut: number,
            rolId: number,
            activo: boolean
          ) {
            return Usuario.create(
              {
                rut: rutPrueba(indiceRut),
                nombre: etiqueta,
                apellido: 'Prueba',
                correo:
                  `${etiqueta.toLowerCase()}-${sufijo}@example.invalid`,
                rol_id: rolId,
                contraseña_hash:
                  'HASH_NO_UTILIZABLE_SOLO_TEST',
                salt: 'SALT_SOLO_TEST',
                activo,
              },
              { transaction }
            );
          }

          const autorizadoA = await crearUsuario(
            'AutorizadoA',
            3,
            4,
            true
          );

          const autorizadoB = await crearUsuario(
            'AutorizadoB',
            4,
            4,
            true
          );

          const desactivado = await crearUsuario(
            'Desactivado',
            5,
            4,
            true
          );

          const cuentaInactiva = await crearUsuario(
            'CuentaInactiva',
            6,
            4,
            false
          );

          const administradorAjeno = await crearUsuario(
            'EmpresaAjena',
            7,
            4,
            true
          );

          const rolIncorrecto = await crearUsuario(
            'RolIncorrecto',
            8,
            3,
            true
          );

          async function vincular(
            usuarioId: number,
            empresa: number,
            activo: boolean
          ) {
            return UsuarioEmpresaExterna.create(
              {
                usuario_id: usuarioId,
                empresa_id: empresa,
                perfil: 'administrador_externo',
                activo,
              },
              { transaction }
            );
          }

          await vincular(
            autorizadoA.id,
            empresaId,
            true
          );

          await vincular(
            autorizadoB.id,
            empresaId,
            true
          );

          await vincular(
            desactivado.id,
            empresaId,
            false
          );

          await vincular(
            cuentaInactiva.id,
            empresaId,
            true
          );

          await vincular(
            administradorAjeno.id,
            empresaAjenaId,
            true
          );

          await vincular(
            rolIncorrecto.id,
            empresaId,
            true
          );

          const contrato = await ContratoExterno.create(
            {
              mandante_empresa_id: 1,
              contratista_empresa_id: empresaId,
              faena_id: 3,
              nombre: `Contrato aviso ${sufijo}`,
              estado: 'pendiente',
            },
            { transaction }
          );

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
                  contratoId: contrato.id,
                  nombre: nombreRequisito,
                },
                type: QueryTypes.INSERT,
                transaction,
              }
            );

          expect(filas).toBe(1);

          requisitoId = Number(idInsertado);

          if (!idValido(requisitoId)) {
            throw new Error(
              'Identificador de requisito inválido.'
            );
          }

          claveEvento =
            `asignacion_documental_externa:${requisitoId}`;

          // PRUEBA 1:
          // Ejecutar el servicio real de notificaciones.
          const creadas =
            await avisarAsignacionDocumentalExterna({
              contratoId: contrato.id,
              requisitoId,
              nombreDocumento: nombreRequisito,
              transaction,
            });

          expect(creadas).toBe(2);

          const obtenerAvisos = async () => {
            const registros =
              await Notificacion.findAll({
                where: {
                  tipo: 'asignacion_documental_externa',
                },
                transaction,
              });

            return registros.filter(registro =>
              String(registro.clave_evento)
                .startsWith(`${claveEvento}:`)
            );
          };

          const avisos = await obtenerAvisos();

          expect(avisos).toHaveLength(2);

          // PRUEBA 2:
          // Solo los dos administradores autorizados
          // deben recibir las notificaciones.
          const destinatariosReales = avisos
            .map(aviso => Number(aviso.usuario_id))
            .sort((a, b) => a - b);

          const destinatariosEsperados = [
            autorizadoA.id,
            autorizadoB.id,
          ].sort((a, b) => a - b);

          expect(destinatariosReales).toEqual(
            destinatariosEsperados
          );

          // PRUEBA 3:
          // Verificar que cada evento sea único
          // para su destinatario.
          for (const aviso of avisos) {
            expect(aviso.clave_evento).toBe(
              `${claveEvento}:${aviso.usuario_id}`
            );

            expect(aviso.leido).toBe(false);
            expect(aviso.activo).toBe(true);

            expect(aviso.mensaje).toContain(
              nombreRequisito
            );
          }

          // PRUEBA 4:
          // Repetir el evento no debe duplicarlo.
          const creadasEnReintento =
            await avisarAsignacionDocumentalExterna({
              contratoId: contrato.id,
              requisitoId,
              nombreDocumento: nombreRequisito,
              transaction,
            });

          expect(creadasEnReintento).toBe(0);

          expect(
            (await obtenerAvisos()).length
          ).toBe(2);

          console.log(
            '✅ Administradores autorizados notificados: 2'
          );

          console.log(
            '✅ Administradores inactivos y ajenos excluidos.'
          );

          console.log(
            '✅ Notificaciones duplicadas: 0.'
          );
        } finally {
          // No confirmar datos ficticios bajo
          // ninguna circunstancia.
          if (!transaction.finished) {
            await transaction.rollback();
          }
        }

        // PRUEBA 5:
        // Verificar que el rollback eliminó
        // el requisito de prueba.
        const [requisitosRestantes] =
          await sequelize.query<{ total: number }>(
            [
              'SELECT COUNT(*) AS total',
              'FROM requisitos_documentales_externos',
              'WHERE nombre = :nombre',
            ].join('\n'),
            {
              replacements: {
                nombre: nombreRequisito,
              },
              type: QueryTypes.SELECT,
            }
          );

        expect(
          Number(requisitosRestantes.total)
        ).toBe(0);

        // PRUEBA 6:
        // Verificar que tampoco quedaron
        // notificaciones ficticias.
        const [avisosRestantes] =
          await sequelize.query<{ total: number }>(
            [
              'SELECT COUNT(*) AS total',
              'FROM notificaciones',
              'WHERE clave_evento LIKE :clave',
            ].join('\n'),
            {
              replacements: {
                clave: `${claveEvento}:%`,
              },
              type: QueryTypes.SELECT,
            }
          );

        expect(
          Number(avisosRestantes.total)
        ).toBe(0);

        console.log(
          '✅ Rollback confirmado: sin datos ficticios persistentes.'
        );
      }
    );
  }
);
