/**
 * src/controllers/firma_digital.controller.ts
 *
 * Controlador de firmas digitales de PRISMA.
 *
 * Seguridad:
 * - Autorización basada en el usuario vigente en MySQL.
 * - Aislamiento empresarial para administradores internos.
 * - Acceso exclusivo a firmas propias para supervisores y trabajadores.
 * - Exclusión de información sensible en listados.
 * - Conservación de las firmas: eliminación física deshabilitada.
 * - Validación de identidad y asignación documental en la creación.
 */

import type { Request, Response } from 'express';

import {
  FirmaDigital,
  RespuestaFormulario,
  RelDocumentoUsuario,
  Usuario,
  Faena,
} from '../models';

import {
  obtenerEmpresaUsuarioInterno,
  ErrorAutorizacionUsuarioInterno,
} from '../services/autorizacionUsuariosInternos.service';

type RequestAutenticada = Request & {
  usuario?: {
    id?: number;
    rol_id?: number;
  };
};

const identificadorValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

/**
 * Obtener firmas digitales autorizadas.
 *
 * Administrador interno:
 *   Firmas de usuarios activos pertenecientes a su empresa.
 *
 * Supervisor y trabajador:
 *   Únicamente sus propias firmas.
 *
 * Administradores externos:
 *   Sin acceso a este endpoint interno.
 *
 * No se exponen hashes, imágenes ni metadatos.
 */
export const obtenerFirmas = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const usuarioId = (req as RequestAutenticada).usuario?.id;

    if (!identificadorValido(usuarioId)) {
      res.status(401).json({
        mensaje: 'Usuario no autenticado.',
      });
      return;
    }

    const usuario = await Usuario.findByPk(usuarioId, {
      attributes: ['id', 'rol_id', 'activo', 'faena_id'],
    });

    if (
      !usuario ||
      usuario.activo !== true ||
      ![1, 2, 3].includes(usuario.rol_id)
    ) {
      res.status(403).json({
        mensaje: 'Usuario sin autorización vigente.',
      });
      return;
    }

    const atributosPublicos = [
      'id',
      'firmante_id',
      'fecha',
      'tipo_firma',
    ];

    if (usuario.rol_id === 1) {
      const empresaId = await obtenerEmpresaUsuarioInterno(usuarioId);

      const firmas = await FirmaDigital.findAll({
        attributes: atributosPublicos,
        include: [
          {
            model: Usuario,
            as: 'firmante',
            attributes: [],
            required: true,
            where: {
              activo: true,
            },
            include: [
              {
                model: Faena,
                as: 'faena',
                attributes: [],
                required: true,
                where: {
                  empresa_id: empresaId,
                },
              },
            ],
          },
        ],
        order: [['fecha', 'DESC']],
      });

      res.status(200).json(firmas);
      return;
    }

    const firmas = await FirmaDigital.findAll({
      attributes: atributosPublicos,
      where: {
        firmante_id: usuarioId,
      },
      order: [['fecha', 'DESC']],
    });

    res.status(200).json(firmas);
  } catch (error) {
    if (error instanceof ErrorAutorizacionUsuarioInterno) {
      res.status(error.estadoHttp).json({
        mensaje: error.message,
      });
      return;
    }

    console.error(
      'Error interno al consultar firmas digitales.'
    );

    res.status(500).json({
      mensaje: 'No fue posible obtener las firmas digitales.',
    });
  }
};

/**
 * Crear una firma digital.
 *
 * Se conserva la lógica existente para evitar
 * modificar el circuito de registro ya probado.
 *
 * La identidad del firmante debe coincidir con
 * el usuario autenticado.
 *
 * Para documentos se comprueba la asignación.
 */
export const crearFirma = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    if (
      !req.body ||
      typeof req.body !== 'object' ||
      Array.isArray(req.body)
    ) {
      res.status(400).json({
        mensaje:
          'No se recibió información válida para registrar la firma.',
      });
      return;
    }

    const {
      firmante_id,
      hash_firma,
      tipo_firma,
      metadata,
      firma_imagen_url,
    } = req.body;

    if (
      !firmante_id ||
      !hash_firma ||
      !tipo_firma
    ) {
      res.status(400).json({
        mensaje:
          'Faltan campos requeridos para registrar la firma digital.',
      });
      return;
    }

    const usuarioAutenticadoId =
      (req as RequestAutenticada).usuario?.id;

    if (!usuarioAutenticadoId) {
      res.status(401).json({
        mensaje: 'Usuario no autenticado.',
      });
      return;
    }

    if (
      String(firmante_id) !==
      String(usuarioAutenticadoId)
    ) {
      res.status(403).json({
        mensaje:
          'No tienes autorización para registrar firmas de otro usuario.',
      });
      return;
    }

    if (
      tipo_firma === 'firma_documento' &&
      metadata?.entidad !== 'documento'
    ) {
      res.status(400).json({
        mensaje:
          'Una firma documental debe estar asociada a un documento válido.',
      });
      return;
    }

    if (metadata?.entidad === 'documento') {
      const documentoId = Number(
        metadata?.entidad_id
      );

      if (
        !Number.isSafeInteger(documentoId) ||
        documentoId <= 0
      ) {
        res.status(400).json({
          mensaje: 'Identificador de documento inválido.',
        });
        return;
      }

      const asignacion =
        await RelDocumentoUsuario.findOne({
          where: {
            documento_id: documentoId,
            usuario_id: usuarioAutenticadoId,
          },
        });

      if (!asignacion) {
        res.status(403).json({
          mensaje:
            'No tienes autorización para firmar este documento.',
        });
        return;
      }
    }

    const nuevaFirma = await FirmaDigital.create({
      firmante_id,
      hash_firma,
      tipo_firma,
      metadata,
      firma_imagen_url,
      fecha: new Date(),
    });

    if (
      metadata?.entidad === 'respuesta_formulario' &&
      metadata?.entidad_id
    ) {
      await RespuestaFormulario.update(
        {
          estado_firma: 'firmado',
        },
        {
          where: {
            id: metadata.entidad_id,
          },
        }
      );
    }

    res.status(201).json(nuevaFirma);
  } catch {
    console.error(
      'Error interno al registrar una firma digital.'
    );

    res.status(500).json({
      mensaje: 'No fue posible registrar la firma digital.',
    });
  }
};

/**
 * Eliminar una firma digital.
 *
 * Operación deshabilitada temporalmente.
 *
 * Las firmas se conservan como evidencia
 * hasta implementar una política formal
 * de conservación, revocación y auditoría.
 *
 * No se ejecuta DELETE ni destroy en MySQL.
 */
export const eliminarFirma = async (
  _req: Request,
  res: Response
): Promise<void> => {
  res.status(403).json({
    mensaje:
      'La eliminación de firmas digitales está deshabilitada por motivos de seguridad y conservación de evidencias.',
  });
};
