// src/controllers/registroAdministradorExterno.controller.ts

import type { Request, Response } from 'express';

import type {
  RequestConUsuario,
} from '../middlewares/validarToken';

import {
  registrarAdministradorExterno,
  ErrorRegistroAdministradorExterno,
} from '../services/registroAdministradorExterno.service';

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

const camposPermitidos = new Set([
  'contratistaEmpresaId',
  'rut',
  'nombre',
  'apellido',
  'correo',
  'contraseña',
  'telefono',
]);

/**
 * POST /api/empresas-externas/administradores
 *
 * Registra un administrador de una empresa contratista.
 *
 * Seguridad:
 * - El solicitante se identifica mediante su JWT verificado.
 * - El servicio comprueba sus permisos vigentes en MySQL.
 * - El rol 4 y el perfil administrador_externo son fijos.
 * - No acepta administradorId, rol_id, perfil ni empresa
 *   mandante enviados por el cliente.
 * - No devuelve credenciales.
 */
export const registrarAdministradorExternoHttp = async (
  req: Request,
  res: Response
): Promise<void> => {
  const administrador = (req as RequestConUsuario).usuario;

  if (!idValido(administrador?.id)) {
    res.status(401).json({
      mensaje: 'Administrador no autenticado.',
    });
    return;
  }

  const body: unknown = req.body;

  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body)
  ) {
    res.status(400).json({
      mensaje: 'Debe proporcionar datos de registro válidos.',
    });
    return;
  }

  const datos = body as Record<string, unknown>;

  if (
    Object.keys(req.query).length > 0 ||
    Object.keys(datos).some(
      campo => !camposPermitidos.has(campo)
    )
  ) {
    res.status(400).json({
      mensaje: 'La solicitud contiene parámetros no permitidos.',
    });
    return;
  }

  const contratistaEmpresaId = datos.contratistaEmpresaId;

  if (
    !idValido(contratistaEmpresaId) ||
    typeof datos.rut !== 'string' ||
    typeof datos.nombre !== 'string' ||
    typeof datos.apellido !== 'string' ||
    typeof datos.correo !== 'string' ||
    typeof datos.contraseña !== 'string' ||
    (
      datos.telefono !== undefined &&
      typeof datos.telefono !== 'string'
    )
  ) {
    res.status(400).json({
      mensaje: 'Los datos de registro son inválidos.',
    });
    return;
  }

  try {
    const resultado = await registrarAdministradorExterno({
      administradorId: administrador.id,
      contratistaEmpresaId,
      rut: datos.rut,
      nombre: datos.nombre,
      apellido: datos.apellido,
      correo: datos.correo,
      contraseña: datos.contraseña,
      ...(datos.telefono !== undefined
        ? { telefono: datos.telefono }
        : {}),
    });

    res.status(201).json({
      mensaje: 'Administrador externo registrado correctamente.',
      usuarioId: resultado.usuarioId,
      empresaId: resultado.empresaId,
      rolId: resultado.rolId,
      perfil: resultado.perfil,
    });
  } catch (error: unknown) {
    if (error instanceof ErrorRegistroAdministradorExterno) {
      res.status(error.estadoHttp).json({
        mensaje: error.message,
      });
      return;
    }

    const errorConEstado = error as {
      estadoHttp?: unknown;
    };

    if (
      errorConEstado &&
      Number.isInteger(errorConEstado.estadoHttp) &&
      typeof errorConEstado.estadoHttp === 'number' &&
      errorConEstado.estadoHttp >= 400 &&
      errorConEstado.estadoHttp < 500
    ) {
      res.status(errorConEstado.estadoHttp).json({
        mensaje: 'Operación no autorizada.',
      });
      return;
    }

    console.error(
      'Error interno al registrar administrador externo:',
      error
    );

    res.status(500).json({
      mensaje: 'No fue posible registrar el administrador externo.',
    });
  }
};
