// tests/http-ruta-edicion-administradores-externos.test.ts

import jwt from 'jsonwebtoken';
import request from 'supertest';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// El servicio se simula para evitar escrituras en MySQL.
// La aplicación Express y sus middlewares son reales.
vi.mock(
  '../src/services/edicionAdministradorExterno.service',
  () => ({
    editarAdministradorExterno: vi.fn(),

    ErrorEdicionAdministradorExterno: class extends Error {
      constructor(
        public readonly estadoHttp: number,
        mensaje: string
      ) {
        super(mensaje);
        this.name = 'ErrorEdicionAdministradorExterno';
      }
    },
  })
);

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
  editarAdministradorExterno,
  ErrorEdicionAdministradorExterno,
} from '../src/services/edicionAdministradorExterno.service';

import {
  ErrorConsultaAdministradoresExternos,
} from '../src/services/consultaAdministradoresExternos.service';

const ruta =
  '/api/empresas-externas/administradores/3/20';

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

function generarToken(rolId: number): string {
  return jwt.sign(
    {
      id: 10,
      rol_id: rolId,
    },
    process.env.JWT_SECRET!,
    {
      expiresIn: '5m',
    }
  );
}

function editar(
  rolId: number,
  body: Record<string, unknown> = datosValidos,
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
  'HTTP real - ruta PATCH de administradores externos',
  () => {
    beforeEach(() => {
      vi.resetAllMocks();

      vi.mocked(editarAdministradorExterno)
        .mockResolvedValue({
          ...resultadoServicio,
        });
    });

    it(
      'rechaza una solicitud sin JWT',
      async () => {
        const respuesta = await request(app)
          .patch(ruta)
          .send(datosValidos);

        expect(respuesta.status).toBe(401);

        expect(
          editarAdministradorExterno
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
          .send(datosValidos);

        expect(respuesta.status).toBe(401);

        expect(
          editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it.each([2, 3, 4])(
      'rechaza solicitudes del rol %i',
      async rolId => {
        const respuesta = await editar(rolId);

        expect(respuesta.status).toBe(403);

        expect(
          editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'permite una edición con JWT de administrador interno',
      async () => {
        const respuesta = await editar(1);

        expect(respuesta.status).toBe(200);

        expect(respuesta.headers['cache-control'])
          .toBe('no-store');

        expect(respuesta.body).toEqual({
          mensaje:
            'Administrador externo actualizado correctamente.',
          administrador: resultadoServicio,
        });

        expect(
          editarAdministradorExterno
        ).toHaveBeenCalledWith({
          administradorId: 10,
          contratistaEmpresaId: 3,
          usuarioId: 20,
          ...datosValidos,
        });
      }
    );

    it.each([
      ['rut', '12345678-9'],
      ['rol_id', 1],
      ['contraseña', 'CAMBIO_NO_PERMITIDO'],
      ['contraseña_hash', 'HASH_NO_PERMITIDO'],
      ['empresa_id', 99],
      ['activo', false],
    ])(
      'rechaza intentar modificar %s',
      async (campo, valor) => {
        const respuesta = await editar(1, {
          ...datosValidos,
          [campo]: valor,
        });

        expect(respuesta.status).toBe(400);

        expect(
          editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza identificadores inválidos en la ruta',
      async () => {
        const respuesta = await editar(
          1,
          datosValidos,
          '/api/empresas-externas/administradores/abc/20'
        );

        expect(respuesta.status).toBe(400);

        expect(
          editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza parámetros de consulta adicionales',
      async () => {
        const respuesta = await editar(
          1,
          datosValidos,
          `${ruta}?rol_id=4`
        );

        expect(respuesta.status).toBe(400);

        expect(
          editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza una empresa no autorizada por MySQL',
      async () => {
        vi.mocked(editarAdministradorExterno)
          .mockRejectedValueOnce(
            new ErrorConsultaAdministradoresExternos(
              403,
              'No existe un contrato habilitado con esta contratista.'
            )
          );

        const respuesta = await editar(1);

        expect(respuesta.status).toBe(403);

        expect(respuesta.body).toEqual({
          mensaje:
            'No existe un contrato habilitado con esta contratista.',
        });
      }
    );

    it(
      'rechaza un usuario que no pertenece a la contratista',
      async () => {
        vi.mocked(editarAdministradorExterno)
          .mockRejectedValueOnce(
            new ErrorEdicionAdministradorExterno(
              404,
              'Administrador externo no encontrado para esta contratista.'
            )
          );

        const respuesta = await editar(1);

        expect(respuesta.status).toBe(404);
      }
    );

    it(
      'rechaza una cuenta vinculada a múltiples empresas',
      async () => {
        vi.mocked(editarAdministradorExterno)
          .mockRejectedValueOnce(
            new ErrorEdicionAdministradorExterno(
              409,
              'El usuario tiene múltiples vinculaciones.'
            )
          );

        const respuesta = await editar(1);

        expect(respuesta.status).toBe(409);
      }
    );

    it(
      'rechaza un cuerpo de solicitud vacío',
      async () => {
        const respuesta = await editar(1, {});

        expect(respuesta.status).toBe(400);

        expect(
          editarAdministradorExterno
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'permite omitir el teléfono',
      async () => {
        const respuesta = await editar(1, {
          nombre: 'Pedro',
          apellido: 'Prueba',
          correo: 'pedro@example.invalid',
        });

        expect(respuesta.status).toBe(200);

        expect(
          editarAdministradorExterno
        ).toHaveBeenCalledWith({
          administradorId: 10,
          contratistaEmpresaId: 3,
          usuarioId: 20,
          nombre: 'Pedro',
          apellido: 'Prueba',
          correo: 'pedro@example.invalid',
        });
      }
    );
  }
);
