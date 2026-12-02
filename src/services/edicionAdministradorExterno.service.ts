import { type Transaction } from 'sequelize';

import {
  sequelize,
  Usuario,
  UsuarioEmpresaExterna,
} from '../models';

import {
  consultarAdministradoresExternos,
  ErrorConsultaAdministradoresExternos,
} from './consultaAdministradoresExternos.service';

import {
  ROL_USUARIO_EXTERNO,
} from '../middlewares/validarToken';

export class ErrorEdicionAdministradorExterno extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorEdicionAdministradorExterno';
  }
}

export interface SolicitudEdicionAdministradorExterno {
  administradorId: number;
  contratistaEmpresaId: number;
  usuarioId: number;
  nombre: string;
  apellido: string;
  correo: string;
  telefono?: string | null;
}

export interface ResultadoEdicionAdministradorExterno {
  usuarioId: number;
  empresaId: number;
  rolId: number;
  perfil: 'administrador_externo';
  nombre: string;
  apellido: string;
  correo: string;
  telefono: string | null;
}

export interface OpcionesEdicionAdministradorExterno {
  transaction?: Transaction;
}

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

function textoObligatorio(
  valor: unknown,
  campo: string,
  maximo: number
): string {
  if (
    typeof valor !== 'string' ||
    !valor.trim() ||
    valor.trim().length > maximo
  ) {
    throw new ErrorEdicionAdministradorExterno(
      400,
      `${campo} es obligatorio o supera la longitud permitida.`
    );
  }

  return valor.trim();
}

function normalizarTelefono(
  telefono: unknown
): string | null {
  if (telefono === undefined || telefono === null) {
    return null;
  }

  if (typeof telefono !== 'string') {
    throw new ErrorEdicionAdministradorExterno(
      400,
      'El teléfono debe ser un texto válido.'
    );
  }

  const valor = telefono.trim();

  if (valor.length > 50) {
    throw new ErrorEdicionAdministradorExterno(
      400,
      'El teléfono supera la longitud permitida.'
    );
  }

  return valor || null;
}

/**
 * Edita los datos administrativos de un usuario externo.
 *
 * Seguridad:
 * - Identifica al administrador solicitante desde el JWT.
 * - Comprueba la autorización contractual en MySQL.
 * - Exige rol global 4 y perfil administrador_externo.
 * - Comprueba la pertenencia a la contratista indicada.
 * - Impide editar cuentas vinculadas a varias empresas.
 * - No permite modificar RUT, contraseña, rol ni empresa.
 * - Bloquea las filas de usuario y vinculación durante la edición.
 * - Admite una transacción externa para pruebas con rollback.
 * - No devuelve credenciales ni datos de autenticación.
 *
 * Las operaciones que creen o eliminen vinculaciones deben
 * respetar el mismo protocolo de bloqueo del usuario para
 * garantizar la serialización con este servicio.
 */
export async function editarAdministradorExterno(
  solicitud: SolicitudEdicionAdministradorExterno,
  opciones: OpcionesEdicionAdministradorExterno = {}
): Promise<ResultadoEdicionAdministradorExterno> {
  if (
    !idValido(solicitud.administradorId) ||
    !idValido(solicitud.contratistaEmpresaId) ||
    !idValido(solicitud.usuarioId)
  ) {
    throw new ErrorEdicionAdministradorExterno(
      400,
      'Identificadores de edición inválidos.'
    );
  }

  const nombre = textoObligatorio(
    solicitud.nombre,
    'Nombre',
    150
  );

  const apellido = textoObligatorio(
    solicitud.apellido,
    'Apellido',
    150
  );

  const correo = textoObligatorio(
    solicitud.correo,
    'Correo',
    254
  ).toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
    throw new ErrorEdicionAdministradorExterno(
      400,
      'Correo electrónico inválido.'
    );
  }

  const telefono = normalizarTelefono(
    solicitud.telefono
  );

  async function ejecutarEdicion(
    transaction: Transaction
  ): Promise<ResultadoEdicionAdministradorExterno> {
    // 1. Comprobar la autorización contractual vigente.
    // Se reutiliza el servicio de consulta que ya fue
    // verificado mediante pruebas HTTP y de integración.
    const consulta =
      await consultarAdministradoresExternos(
        solicitud.administradorId,
        solicitud.contratistaEmpresaId,
        { transaction }
      );

    const administradorEncontrado =
      consulta.administradores.some(
        administrador =>
          Number(administrador.id) === solicitud.usuarioId &&
          Number(administrador.empresaId) ===
            solicitud.contratistaEmpresaId &&
          Number(administrador.rolId) ===
            ROL_USUARIO_EXTERNO &&
          administrador.perfil === 'administrador_externo'
      );

    if (!administradorEncontrado) {
      throw new ErrorEdicionAdministradorExterno(
        404,
        'Administrador externo no encontrado para esta contratista.'
      );
    }

    // 2. Bloquear el usuario para serializar las ediciones.
    const usuario = await Usuario.findByPk(
      solicitud.usuarioId,
      {
        transaction,
        lock: transaction.LOCK.UPDATE,
      }
    );

    if (
      !usuario ||
      usuario.rol_id !== ROL_USUARIO_EXTERNO
    ) {
      throw new ErrorEdicionAdministradorExterno(
        404,
        'Administrador externo no encontrado.'
      );
    }

    // 3. Bloquear y verificar las vinculaciones actuales.
    // Es importante revisar también las inactivas porque
    // los datos de Usuario son compartidos globalmente.
    const vinculaciones =
      await UsuarioEmpresaExterna.findAll({
        where: {
          usuario_id: solicitud.usuarioId,
        },
        order: [['id', 'ASC']],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

    const vinculacionAutorizada =
      vinculaciones.find(
        vinculacion =>
          vinculacion.empresa_id ===
            solicitud.contratistaEmpresaId &&
          vinculacion.perfil === 'administrador_externo'
      );

    if (!vinculacionAutorizada) {
      throw new ErrorEdicionAdministradorExterno(
        404,
        'Vinculación externa no encontrada.'
      );
    }

    // Se exige una sola vinculación para impedir que
    // una mandante edite datos personales compartidos
    // con otra empresa.
    if (vinculaciones.length !== 1) {
      throw new ErrorEdicionAdministradorExterno(
        409,
        'El usuario tiene múltiples vinculaciones. Su edición requiere un procedimiento especial.'
      );
    }

    // 4. Actualizar solo los campos permitidos.
    await usuario.update(
      {
        nombre,
        apellido,
        correo,
        telefono: telefono ?? undefined,
      },
      { transaction }
    );

    // Sequelize no debe dejar el teléfono anterior
    // cuando se solicita expresamente eliminarlo.
    // El valor NULL se establece mediante setDataValue
    // y se guarda en la misma transacción.
    if (telefono === null) {
      usuario.setDataValue(
        'telefono',
        null as unknown as string
      );

      await usuario.save({
        transaction,
        fields: ['telefono'],
      });
    }

    return {
      usuarioId: usuario.id,
      empresaId: solicitud.contratistaEmpresaId,
      rolId: ROL_USUARIO_EXTERNO,
      perfil: 'administrador_externo',
      nombre: usuario.nombre,
      apellido: usuario.apellido,
      correo: usuario.correo,
      telefono,
    };
  }

  try {
    // Si una prueba proporciona una transacción,
    // se utiliza sin confirmarla ni revertirla aquí.
    // La prueba será responsable del rollback.
    if (opciones.transaction) {
      return await ejecutarEdicion(
        opciones.transaction
      );
    }

    // En solicitudes normales, el servicio gestiona
    // automáticamente commit o rollback.
    return await sequelize.transaction(
      ejecutarEdicion
    );
  } catch (error: unknown) {
    if (
      error instanceof ErrorEdicionAdministradorExterno ||
      error instanceof ErrorConsultaAdministradoresExternos
    ) {
      throw error;
    }

    if (
      error instanceof Error &&
      error.name === 'SequelizeUniqueConstraintError'
    ) {
      throw new ErrorEdicionAdministradorExterno(
        409,
        'El correo electrónico ya está registrado.'
      );
    }

    throw error;
  }
}
