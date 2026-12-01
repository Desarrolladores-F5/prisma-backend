// tests/http-consulta-administradores-externos.test.ts

import jwt from 'jsonwebtoken';
import request from 'supertest';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('../src/services/consultaAdministradoresExternos.service', () => ({
  consultarAdministradoresExternos: vi.fn(),

  ErrorConsultaAdministradoresExternos: class extends Error {
    constructor(
      public readonly estadoHttp: number,
      mensaje: string
    ) {
      super(mensaje);
      this.name = 'ErrorConsultaAdministradoresExternos';
    }
  },
}));

import app from '../src/app';

import {
  consultarAdministradoresExternos,
  ErrorConsultaAdministradoresExternos,
} from '../src/services/consultaAdministradoresExternos.service';

const ruta = '/api/empresas-externas/administradores';

const administradoresDemo = [
  {
    id: 100,
    vinculacionId: 15,
    empresaId: 3,
    rut: '12345678-9',
    nombre: 'Administrador',
    apellido: 'Externo',
    correo: 'administrador@contratista.test',
    telefono: '912345678',
    rolId: 4,
    perfil: 'administrador_externo' as const,
    usuarioActivo: true,
    vinculacionActiva: true,
    fechaCreacion: '2026-12-01T10:00:00.000Z',
  },
];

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

function consultar(
  empresaId: string,
  rolId: number = 1
) {
  return request(app)
    .get(`${ruta}/${empresaId}`)
    .set(
      'Authorization',
      `Bearer ${generarToken(rolId)}`
    );
}

describe('HTTP - Consulta de administradores externos', () => {
  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(consultarAdministradoresExternos)
      .mockResolvedValue({
        empresaId: 3,
        administradores: administradoresDemo,
      });
  });

  it('rechaza consultas sin autenticación', async () => {
    const respuesta = await request(app)
      .get(`${ruta}/3`);

    expect(respuesta.status).toBe(401);

    expect(consultarAdministradoresExternos)
      .not.toHaveBeenCalled();
  });

  it.each([2, 3, 4])(
    'rechaza consultas del rol %i',
    async rolId => {
      const respuesta = await consultar('3', rolId);

      expect(respuesta.status).toBe(403);

      expect(consultarAdministradoresExternos)
        .not.toHaveBeenCalled();
    }
  );

  it('permite consultar a un administrador interno', async () => {
    const respuesta = await consultar('3', 1);

    expect(respuesta.status).toBe(200);

    expect(respuesta.headers['cache-control'])
      .toBe('no-store');

    expect(respuesta.body).toEqual({
      empresaId: 3,
      administradores: administradoresDemo,
    });

    expect(consultarAdministradoresExternos)
      .toHaveBeenCalledExactlyOnceWith(10, 3);
  });

  it('no expone credenciales en el listado', async () => {
    const respuesta = await consultar('3', 1);

    expect(respuesta.status).toBe(200);

    for (const administrador of respuesta.body.administradores) {
      expect(administrador).not.toHaveProperty('contraseña');
      expect(administrador).not.toHaveProperty('contraseña_hash');
      expect(administrador).not.toHaveProperty('salt');
      expect(administrador.rolId).toBe(4);
      expect(administrador.perfil).toBe('administrador_externo');
    }
  });

  it.each(['0', '-3', 'abc', '999999999999999999999'])(
    'rechaza el identificador inválido %s',
    async empresaId => {
      const respuesta = await consultar(empresaId);

      expect(respuesta.status).toBe(400);

      expect(consultarAdministradoresExternos)
        .not.toHaveBeenCalled();
    }
  );

  it('rechaza parámetros adicionales', async () => {
    const respuesta = await request(app)
      .get(`${ruta}/3?mandanteEmpresaId=999`)
      .set(
        'Authorization',
        `Bearer ${generarToken(1)}`
      );

    expect(respuesta.status).toBe(400);

    expect(consultarAdministradoresExternos)
      .not.toHaveBeenCalled();
  });

  it('respeta la denegación de una contratista ajena', async () => {
    vi.mocked(consultarAdministradoresExternos)
      .mockRejectedValue(
        new ErrorConsultaAdministradoresExternos(
          403,
          'No existe un contrato habilitado con esta contratista.'
        )
      );

    const respuesta = await consultar('99');

    expect(respuesta.status).toBe(403);

    expect(respuesta.body).toEqual({
      mensaje: 'No existe un contrato habilitado con esta contratista.',
    });

    expect(consultarAdministradoresExternos)
      .toHaveBeenCalledExactlyOnceWith(10, 99);
  });

  it('devuelve una lista vacía cuando no hay administradores', async () => {
    vi.mocked(consultarAdministradoresExternos)
      .mockResolvedValue({
        empresaId: 3,
        administradores: [],
      });

    const respuesta = await consultar('3');

    expect(respuesta.status).toBe(200);

    expect(respuesta.body).toEqual({
      empresaId: 3,
      administradores: [],
    });
  });

  it('no revela detalles de errores internos', async () => {
    vi.mocked(consultarAdministradoresExternos)
      .mockRejectedValue(
        new Error('Error interno de prueba')
      );

    const respuesta = await consultar('3');

    expect(respuesta.status).toBe(500);

    expect(respuesta.body).toEqual({
      mensaje: 'No fue posible consultar los administradores externos.',
    });

    expect(respuesta.body).not.toHaveProperty('stack');
    expect(respuesta.body).not.toHaveProperty('error');
  });
});
