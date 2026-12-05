/**
 * PRISMA - Controlador de firmas digitales.
 *
 * Seguridad:
 * - Identidad y vigencia verificadas en MySQL.
 * - Listado restringido por empresa o por firmante.
 * - Documentos: comprobación de asignación.
 * - Formularios: comprobación de propietario y faena.
 * - Registro transaccional de firmas de formularios.
 * - Eliminación física deshabilitada.
 */

import type { Request, Response } from 'express';

import {
  sequelize,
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

const idValido = (valor: unknown): valor is number =>
  typeof valor === 'number' &&
  Number.isSafeInteger(valor) &&
  valor > 0;

const atributosListado = [
  'id',
  'firmante_id',
  'fecha',
  'tipo_firma',
];

/**
 * Listar firmas autorizadas.
 *
 * Administrador: firmas de su empresa.
 * Supervisor y trabajador: firmas propias.
 */
export const obtenerFirmas = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const usuarioId =
      (req as RequestAutenticada).usuario?.id;

    if (!idValido(usuarioId)) {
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

    if (usuario.rol_id === 1) {
      const empresaId =
        await obtenerEmpresaUsuarioInterno(usuarioId);

      const firmas = await FirmaDigital.findAll({
        attributes: atributosListado,
        include: [
          {
            model: Usuario,
            as: 'firmante',
            attributes: [],
            required: true,
            where: { activo: true },
            include: [
              {
                model: Faena,
                as: 'faena',
                attributes: [],
                required: true,
                where: { empresa_id: empresaId },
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
      attributes: atributosListado,
      where: { firmante_id: usuarioId },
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
 * Crear firma digital.
 *
 * Solo se aceptan entidades que disponen
 * de comprobaciones de autorización.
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
        mensaje: 'Datos de firma inválidos.',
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

    const usuarioId =
      (req as RequestAutenticada).usuario?.id;

    if (!idValido(usuarioId)) {
      res.status(401).json({
        mensaje: 'Usuario no autenticado.',
      });
      return;
    }

    if (
      String(firmante_id) !== String(usuarioId)
    ) {
      res.status(403).json({
        mensaje:
          'No puedes registrar firmas de otro usuario.',
      });
      return;
    }

    if (
      typeof hash_firma !== 'string' ||
      hash_firma.trim().length === 0 ||
      typeof tipo_firma !== 'string' ||
      tipo_firma.trim().length === 0 ||
      !metadata ||
      typeof metadata !== 'object' ||
      Array.isArray(metadata)
    ) {
      res.status(400).json({
        mensaje: 'Datos requeridos de firma inválidos.',
      });
      return;
    }

    const entidad = metadata.entidad;

    if (
      entidad !== 'documento' &&
      entidad !== 'respuesta_formulario'
    ) {
      res.status(400).json({
        mensaje:
          'Tipo de entidad no autorizado para firma digital.',
      });
      return;
    }

    const entidadId = Number(metadata.entidad_id);

    if (!idValido(entidadId)) {
      res.status(400).json({
        mensaje: 'Identificador de entidad inválido.',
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
        mensaje:
          'Usuario sin autorización vigente para firmar.',
      });
      return;
    }

    const datosFirma = {
      firmante_id: usuarioId,
      hash_firma,
      tipo_firma,
      metadata,
      firma_imagen_url,
      fecha: new Date(),
    };

    /**
     * Firma documental:
     * se exige una asignación al usuario.
     */
    if (entidad === 'documento') {
      const asignacion =
        await RelDocumentoUsuario.findOne({
          where: {
            documento_id: entidadId,
            usuario_id: usuarioId,
          },
        });

      if (!asignacion) {
        res.status(403).json({
          mensaje:
            'No tienes autorización para firmar este documento.',
        });
        return;
      }

      const nuevaFirma = await FirmaDigital.create({
        ...datosFirma,
        documento_id: entidadId,
      });

      res.status(201).json(nuevaFirma);
      return;
    }

    /**
     * Firma de respuesta de formulario:
     * búsqueda, autorización, creación y
     * cambio de estado en una transacción.
     */
    const resultado = await sequelize.transaction(
      async (transaction) => {
        const respuesta =
          await RespuestaFormulario.findOne({
            where: {
              id: entidadId,
            },
            include: [
              {
                association: 'formulario',
                required: true,
              },
            ],
            transaction,
            lock: transaction.LOCK.UPDATE,
          });

        if (!respuesta) {
          return {
            estado: 404,
            mensaje: 'Respuesta de formulario no encontrada.',
          };
        }

        if (
          respuesta.usuario_id == null ||
          Number(respuesta.usuario_id) !== usuarioId
        ) {
          return {
            estado: 403,
            mensaje:
              'No tienes autorización para firmar esta respuesta.',
          };
        }

        if (
          respuesta.activo !== true ||
          !respuesta.formulario ||
          respuesta.formulario.activo !== true ||
          !idValido(usuario.faena_id) ||
          Number(respuesta.formulario.faena_id) !==
            usuario.faena_id
        ) {
          return {
            estado: 403,
            mensaje:
              'La respuesta o el formulario no está autorizado.',
          };
        }

        if (respuesta.estado_firma === 'firmado') {
          return {
            estado: 409,
            mensaje: 'La respuesta ya se encuentra firmada.',
          };
        }

        const nuevaFirma = await FirmaDigital.create(
          datosFirma,
          { transaction }
        );

        const [actualizadas] =
          await RespuestaFormulario.update(
            { estado_firma: 'firmado' },
            {
              where: {
                id: entidadId,
                usuario_id: usuarioId,
                activo: true,
              },
              transaction,
            }
          );

        if (actualizadas !== 1) {
          throw new Error(
            'No fue posible actualizar el estado de la respuesta.'
          );
        }

        return {
          estado: 201,
          firma: nuevaFirma,
        };
      }
    );

    if ('mensaje' in resultado) {
      res.status(resultado.estado).json({
        mensaje: resultado.mensaje,
      });
      return;
    }

    res.status(201).json(resultado.firma);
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
 * Las firmas no pueden eliminarse físicamente
 * mediante este endpoint.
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
