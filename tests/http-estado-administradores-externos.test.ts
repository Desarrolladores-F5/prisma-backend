// tests/http-estado-administradores-externos.test.ts

import jwt from 'jsonwebtoken';
import request from 'supertest';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// Simular el servicio para que las pruebas HTTP
// no realicen modificaciones en MySQL.
vi.mock(
  '../src/services/estadoAdministradorExterno.service',
  () => ({
    cambiarEstadoAdministradorExterno: vi.fn(),

    ErrorEstadoAdministradorExterno: class extends Error {
      constructor(
        public readonly estadoHttp: number,
        mensaje: string
      ) {
        super(mensaje);
        this.name = 'ErrorEstadoAdministradorExterno';
      }
    },
  })
);

// Simular únicamente el módulo de consulta que
// proporciona el error de autorización tipado.
vi.mock(
  '../src/services/consultaAdministradoresExternos.service',
  () => ({
    consultarAdministradoresExternos: vi.fn(),

    ErrorConsultaAdministradoresExternos:
      class extends Error {
        constructor(
          public readonly estadoHttp: number,
          mensaje: string
        ) {
          super(mensaje);
          this.name =
            'ErrorConsultaAdministradoresExternos';
        }
      },
  })
);

import app from '../src/app';

import {
  cambiarEstadoAdministradorExterno,
  ErrorEstadoAdministradorExterno,
} from '../src/services/estadoAdministradorExterno.service';

import {
  ErrorConsultaAdministradoresExternos,
} from '../src/services/consultaAdministradoresExternos.service';

const ruta =
  '/api/empresas-externas/administradores/3/20/estado';

const resultadoActivo = {
  usuarioId: 20,
  empresaId: 3,
  vinculacionId: 15,
  rolId: 4,
  perfil: 'administrador_externo' as const,
  usuarioActivo: true,
  vinculacionActiva: true,
};

const resultadoInactivo = {
  ...resultadoActivo,
  vinculacionActiva: false,
};

function generarToken(rolId: number): string {
  return jwt.sign(
    {
      id: 10,
      rol_id: rolId,
    },
    process.env.JWT_SECRET!,
    { expiresIn: '5m' }
  );
}

function cambiarEstado(
  rolId: number,
  body: Record<string, unknown>,
  rutaSolicitud: string = ruta
) {
  return request(app)
    .patch(rutaSolicitud)
    .set(
      'Authorization',
      `Bearer ${generarToken(rolId)}`
    )
    .send(body);
}

describe(
  'HTTP real - estado de administradores externos',
  () => {
    beforeEach(() => {
      vi.resetAllMocks();

      vi.mocked(cambiarEstadoAdministradorExterno)
        .mockResolvedValue({
          ...resultadoInactivo,
        });
    });

    it(
      'rechaza solicitudes sin JWT',
      async () => {
        const respuesta = await request(app)
          .patch(ruta)
          .send({ activo: false });

        expect(respuesta.status).toBe(401);

        expect(
          cambiarEstadoAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza un JWT inválido',
      async () => {
        const respuesta = await request(app)
          .patch(ruta)
          .set(
            'Authorization',
            'Bearer token-invalido'
          )
          .send({ activo: false });

        expect(respuesta.status).toBe(401);

        expect(
          cambiarEstadoAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it.each([2, 3, 4])(
      'rechaza solicitudes del rol %i',
      async rolId => {
        const respuesta = await cambiarEstado(
          rolId,
          { activo: false }
        );

        expect(respuesta.status).toBe(403);

        expect(
          cambiarEstadoAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'permite desactivar con JWT de administrador interno',
      async () => {
        const respuesta = await cambiarEstado(
          1,
          { activo: false }
        );

        expect(respuesta.status).toBe(200);

        expect(
          respuesta.headers['cache-control']
        ).toBe('no-store');

        expect(respuesta.body).toEqual({
          mensaje:
            'Administrador externo desactivado correctamente.',
          administrador: resultadoInactivo,
        });

        expect(
          cambiarEstadoAdministradorExterno
        ).toHaveBeenCalledExactlyOnceWith({
          administradorId: 10,
          contratistaEmpresaId: 3,
          usuarioId: 20,
          activo: false,
        });
      }
    );

    it(
      'permite reactivar con JWT de administrador interno',
      async () => {
        vi.mocked(cambiarEstadoAdministradorExterno)
          .mockResolvedValueOnce({
            ...resultadoActivo,
          });

        const respuesta = await cambiarEstado(
          1,
          { activo: true }
        );

        expect(respuesta.status).toBe(200);

        expect(respuesta.body).toEqual({
          mensaje:
            'Administrador externo reactivado correctamente.',
          administrador: resultadoActivo,
        });

        expect(
          cambiarEstadoAdministradorExterno
        ).toHaveBeenCalledExactlyOnceWith({
          administradorId: 10,
          contratistaEmpresaId: 3,
          usuarioId: 20,
          activo: true,
        });
      }
    );

    it.each([
      ['activo como texto', { activo: 'false' }],
      ['activo como número', { activo: 0 }],
      ['activo nulo', { activo: null }],
      ['body vacío', {}],
      ['campo no permitido', { rol_id: 4 }],
      [
        'campo adicional',
        { activo: false, usuarioId: 99 },
      ],
      [
        'intento de cambiar cuenta global',
        { activo: false, usuarioActivo: false },
      ],
      [
        'intento de cambiar empresa',
        { activo: false, empresa_id: 99 },
      ],
    ])(
      'rechaza %s',
      async (_descripcion, body) => {
        const respuesta = await cambiarEstado(
          1,
          body
        );

        expect(respuesta.status).toBe(400);

        expect(
          cambiarEstadoAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza identificadores inválidos',
      async () => {
        const respuesta = await cambiarEstado(
          1,
          { activo: false },
          '/api/empresas-externas/administradores/abc/20/estado'
        );

        expect(respuesta.status).toBe(400);

        expect(
          cambiarEstadoAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza usuarioId fuera del rango seguro',
      async () => {
        const respuesta = await cambiarEstado(
          1,
          { activo: false },
          '/api/empresas-externas/administradores/3/9007199254740993/estado'
        );

        expect(respuesta.status).toBe(400);

        expect(
          cambiarEstadoAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza parámetros adicionales en URL',
      async () => {
        const respuesta = await cambiarEstado(
          1,
          { activo: false },
          `${ruta}?rol_id=1`
        );

        expect(respuesta.status).toBe(400);

        expect(
          cambiarEstadoAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza operaciones sobre una empresa ajena',
      async () => {
        vi.mocked(cambiarEstadoAdministradorExterno)
          .mockRejectedValueOnce(
            new ErrorConsultaAdministradoresExternos(
              403,
              'No existe un contrato habilitado con esta contratista.'
            )
          );

        const respuesta = await cambiarEstado(
          1,
          { activo: false }
        );

        expect(respuesta.status).toBe(403);

        expect(respuesta.body).toEqual({
          mensaje:
            'No existe un contrato habilitado con esta contratista.',
        });
      }
    );

    it(
      'rechaza modificar un administrador ajeno',
      async () => {
        vi.mocked(cambiarEstadoAdministradorExterno)
          .mockRejectedValueOnce(
            new ErrorEstadoAdministradorExterno(
              404,
              'Administrador externo no encontrado para esta contratista.'
            )
          );

        const respuesta = await cambiarEstado(
          1,
          { activo: false }
        );

        expect(respuesta.status).toBe(404);
      }
    );

    it(
      'bloquea la reactivación de una cuenta global inactiva',
      async () => {
        vi.mocked(cambiarEstadoAdministradorExterno)
          .mockRejectedValueOnce(
            new ErrorEstadoAdministradorExterno(
              409,
              'La cuenta global está inactiva.'
            )
          );

        const respuesta = await cambiarEstado(
          1,
          { activo: true }
        );

        expect(respuesta.status).toBe(409);
      }
    );

    it(
      'oculta detalles internos ante errores inesperados',
      async () => {
        const consola = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});

        try {
          vi.mocked(cambiarEstadoAdministradorExterno)
            .mockRejectedValueOnce(
              new Error('SECRETO_INTERNO_NO_EXPONER')
            );

          const respuesta = await cambiarEstado(
            1,
            { activo: false }
          );

          expect(respuesta.status).toBe(500);

          expect(respuesta.body).toEqual({
            mensaje:
              'No fue posible cambiar el estado del administrador externo.',
          });

          expect(
            JSON.stringify(respuesta.body)
          ).not.toContain('SECRETO_INTERNO_NO_EXPONER');
        } finally {
          consola.mockRestore();
        }
      }
    );
  }
);
