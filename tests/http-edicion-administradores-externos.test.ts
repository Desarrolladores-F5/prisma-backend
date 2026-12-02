// tests/http-edicion-administradores-externos.test.ts

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type {
  Request,
  Response,
} from 'express';

// Simular exclusivamente el servicio de edición.
// Ninguna prueba de este archivo escribe en MySQL.
const mocks = vi.hoisted(() => ({
  editarAdministradorExterno: vi.fn(),
}));

vi.mock(
  '../src/services/edicionAdministradorExterno.service',
  () => {
    class ErrorEdicionAdministradorExterno extends Error {
      constructor(
        public readonly estadoHttp: number,
        mensaje: string
      ) {
        super(mensaje);
        this.name = 'ErrorEdicionAdministradorExterno';
      }
    }

    return {
      editarAdministradorExterno:
        mocks.editarAdministradorExterno,
      ErrorEdicionAdministradorExterno,
    };
  }
);

vi.mock(
  '../src/services/consultaAdministradoresExternos.service',
  () => {
    class ErrorConsultaAdministradoresExternos extends Error {
      constructor(
        public readonly estadoHttp: number,
        mensaje: string
      ) {
        super(mensaje);
        this.name = 'ErrorConsultaAdministradoresExternos';
      }
    }

    return {
      ErrorConsultaAdministradoresExternos,
    };
  }
);

import {
  editarAdministradorExternoHttp,
} from '../src/controllers/edicionAdministradorExterno.controller';

import {
  ErrorEdicionAdministradorExterno,
} from '../src/services/edicionAdministradorExterno.service';

import {
  ErrorConsultaAdministradoresExternos,
} from '../src/services/consultaAdministradoresExternos.service';

const datosValidos = {
  nombre: 'Pedro',
  apellido: 'Prueba',
  correo: 'pedro@example.invalid',
  telefono: '987654321',
};

const resultadoServicio = {
  usuarioId: 20,
  empresaId: 3,
  rolId: 4,
  perfil: 'administrador_externo' as const,
  nombre: 'Pedro',
  apellido: 'Prueba',
  correo: 'pedro@example.invalid',
  telefono: '987654321',
};

interface OpcionesSolicitud {
  usuario?: {
    id: number;
    rol_id: number;
  } | null;
  params?: Record<string, string>;
  query?: Record<string, unknown>;
  body?: unknown;
}

async function ejecutarControlador(
  opciones: OpcionesSolicitud = {}
) {
  const req = {
    usuario: opciones.usuario === undefined
      ? { id: 10, rol_id: 1 }
      : opciones.usuario,

    params: opciones.params ?? {
      empresaId: '3',
      usuarioId: '20',
    },

    query: opciones.query ?? {},

    body: opciones.body === undefined
      ? { ...datosValidos }
      : opciones.body,
  } as unknown as Request;

  const status = vi.fn();
  const json = vi.fn();
  const setHeader = vi.fn();

  const res = {
    status,
    json,
    setHeader,
  } as unknown as Response;

  status.mockReturnValue(res);
  json.mockReturnValue(res);
  setHeader.mockReturnValue(res);

  await editarAdministradorExternoHttp(req, res);

  return {
    status,
    json,
    setHeader,
  };
}

describe(
  'HTTP - edición de administradores externos',
  () => {
    beforeEach(() => {
      vi.clearAllMocks();

      mocks.editarAdministradorExterno.mockResolvedValue({
        ...resultadoServicio,
      });
    });

    it(
      'permite una edición válida y responde HTTP 200',
      async () => {
        const respuesta = await ejecutarControlador();

        expect(respuesta.status).toHaveBeenCalledWith(200);

        expect(respuesta.json).toHaveBeenCalledWith({
          mensaje:
            'Administrador externo actualizado correctamente.',
          administrador: resultadoServicio,
        });

        expect(respuesta.setHeader).toHaveBeenCalledWith(
          'Cache-Control',
          'no-store'
        );

        expect(
          mocks.editarAdministradorExterno
        ).toHaveBeenCalledWith({
          administradorId: 10,
          contratistaEmpresaId: 3,
          usuarioId: 20,
          ...datosValidos,
        });
      }
    );

    it(
      'rechaza una solicitud sin administrador autenticado',
      async () => {
        const respuesta = await ejecutarControlador({
          usuario: null,
        });

        expect(respuesta.status).toHaveBeenCalledWith(401);

        expect(
          mocks.editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza identificadores de empresa inválidos',
      async () => {
        const respuesta = await ejecutarControlador({
          params: {
            empresaId: 'abc',
            usuarioId: '20',
          },
        });

        expect(respuesta.status).toHaveBeenCalledWith(400);

        expect(
          mocks.editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza identificadores de usuario inválidos',
      async () => {
        const respuesta = await ejecutarControlador({
          params: {
            empresaId: '3',
            usuarioId: '-20',
          },
        });

        expect(respuesta.status).toHaveBeenCalledWith(400);

        expect(
          mocks.editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza identificadores fuera del rango seguro',
      async () => {
        const respuesta = await ejecutarControlador({
          params: {
            empresaId: '9007199254740993',
            usuarioId: '20',
          },
        });

        expect(respuesta.status).toHaveBeenCalledWith(400);

        expect(
          mocks.editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza un body que no sea un objeto válido',
      async () => {
        const respuesta = await ejecutarControlador({
          body: null,
        });

        expect(respuesta.status).toHaveBeenCalledWith(400);

        expect(
          mocks.editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza un body que sea un arreglo',
      async () => {
        const respuesta = await ejecutarControlador({
          body: [datosValidos],
        });

        expect(respuesta.status).toHaveBeenCalledWith(400);

        expect(
          mocks.editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it.each([
      'rut',
      'rol_id',
      'contraseña',
      'contraseña_hash',
      'salt',
      'activo',
      'empresa_id',
      'administradorId',
    ])(
      'rechaza el campo prohibido %s',
      async campo => {
        const respuesta = await ejecutarControlador({
          body: {
            ...datosValidos,
            [campo]: 'VALOR_NO_PERMITIDO',
          },
        });

        expect(respuesta.status).toHaveBeenCalledWith(400);

        expect(
          mocks.editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza parámetros de consulta adicionales',
      async () => {
        const respuesta = await ejecutarControlador({
          query: {
            rol_id: '1',
          },
        });

        expect(respuesta.status).toHaveBeenCalledWith(400);

        expect(
          mocks.editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza la ausencia de nombre',
      async () => {
        const respuesta = await ejecutarControlador({
          body: {
            apellido: 'Prueba',
            correo: 'pedro@example.invalid',
          },
        });

        expect(respuesta.status).toHaveBeenCalledWith(400);

        expect(
          mocks.editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza un teléfono de tipo inválido',
      async () => {
        const respuesta = await ejecutarControlador({
          body: {
            ...datosValidos,
            telefono: 987654321,
          },
        });

        expect(respuesta.status).toHaveBeenCalledWith(400);

        expect(
          mocks.editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'permite eliminar el teléfono enviando null',
      async () => {
        const respuesta = await ejecutarControlador({
          body: {
            ...datosValidos,
            telefono: null,
          },
        });

        expect(respuesta.status).toHaveBeenCalledWith(200);

        expect(
          mocks.editarAdministradorExterno
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            telefono: null,
          })
        );
      }
    );

    it(
      'permite omitir el teléfono',
      async () => {
        const respuesta = await ejecutarControlador({
          body: {
            nombre: 'Pedro',
            apellido: 'Prueba',
            correo: 'pedro@example.invalid',
          },
        });

        expect(respuesta.status).toHaveBeenCalledWith(200);

        const solicitud =
          mocks.editarAdministradorExterno.mock.calls[0][0];

        expect(solicitud).not.toHaveProperty('telefono');
      }
    );

    it(
      'propaga el rechazo de una empresa no autorizada',
      async () => {
        mocks.editarAdministradorExterno.mockRejectedValueOnce(
          new ErrorConsultaAdministradoresExternos(
            403,
            'No existe un contrato habilitado con esta contratista.'
          )
        );

        const respuesta = await ejecutarControlador();

        expect(respuesta.status).toHaveBeenCalledWith(403);

        expect(respuesta.json).toHaveBeenCalledWith({
          mensaje:
            'No existe un contrato habilitado con esta contratista.',
        });
      }
    );

    it(
      'propaga el rechazo de un usuario ajeno',
      async () => {
        mocks.editarAdministradorExterno.mockRejectedValueOnce(
          new ErrorEdicionAdministradorExterno(
            404,
            'Administrador externo no encontrado.'
          )
        );

        const respuesta = await ejecutarControlador();

        expect(respuesta.status).toHaveBeenCalledWith(404);
      }
    );

    it(
      'rechaza una cuenta vinculada a múltiples empresas',
      async () => {
        mocks.editarAdministradorExterno.mockRejectedValueOnce(
          new ErrorEdicionAdministradorExterno(
            409,
            'El usuario tiene múltiples vinculaciones.'
          )
        );

        const respuesta = await ejecutarControlador();

        expect(respuesta.status).toHaveBeenCalledWith(409);
      }
    );

    it(
      'protege los detalles de errores de autorización desconocidos',
      async () => {
        mocks.editarAdministradorExterno.mockRejectedValueOnce({
          estadoHttp: 403,
          informacionInterna: 'NO_EXPONER',
        });

        const respuesta = await ejecutarControlador();

        expect(respuesta.status).toHaveBeenCalledWith(403);

        expect(respuesta.json).toHaveBeenCalledWith({
          mensaje: 'Operación no autorizada.',
        });
      }
    );

    it(
      'responde HTTP 500 sin exponer errores internos',
      async () => {
        const consola = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});

        try {
          mocks.editarAdministradorExterno.mockRejectedValueOnce(
            new Error('ERROR_INTERNO_SECRETO')
          );

          const respuesta = await ejecutarControlador();

          expect(respuesta.status).toHaveBeenCalledWith(500);

          expect(respuesta.json).toHaveBeenCalledWith({
            mensaje:
              'No fue posible editar el administrador externo.',
          });

          expect(
            JSON.stringify(
              respuesta.json.mock.calls
            )
          ).not.toContain('ERROR_INTERNO_SECRETO');
        } finally {
          consola.mockRestore();
        }
      }
    );
  }
);
