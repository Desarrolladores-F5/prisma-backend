
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterAll,
} from 'vitest';

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

vi.mock('../src/models', () => ({
  RespuestaFormulario: {
    findByPk: vi.fn(),
    findAll: vi.fn(),
  },
  Usuario: {
    findByPk: vi.fn(),
  },
  Formulario: {},
  Faena: {},
}));

vi.mock(
  '../src/services/autorizacionUsuariosInternos.service',
  () => ({
    obtenerEmpresaAdministradorUsuarios: vi.fn(),
    ErrorAutorizacionUsuarioInterno: class extends Error {
      constructor(
        public readonly estadoHttp: number,
        mensaje: string
      ) {
        super(mensaje);
        this.name = 'ErrorAutorizacionUsuarioInterno';
      }
    },
  })
);

import {
  Usuario,
  RespuestaFormulario,
} from '../src/models';

import {
  obtenerEmpresaAdministradorUsuarios,
} from '../src/services/autorizacionUsuariosInternos.service';

import {
  validarToken,
} from '../src/middlewares/validarToken';

import {
  obtenerRespuestaPorId,
  obtenerRespuestasFormulario,
} from '../src/controllers/respuesta_formulario.controller';

describe('Seguridad - respuestas de formularios', () => {
  const secreto =
    'clave-exclusiva-pruebas-prisma-segura-2026';

  const secretoAnterior = process.env.JWT_SECRET;

  const app = express();

  app.use(express.json());

  app.get(
    '/api/respuestas-formulario',
    validarToken,
    obtenerRespuestasFormulario
  );

  app.get(
    '/api/respuestas-formulario/:id',
    validarToken,
    obtenerRespuestaPorId
  );

  const crearToken = (
    id: number,
    rolId: number
  ): string =>
    jwt.sign(
      {
        id,
        rol_id: rolId,
      },
      secreto,
      {
        expiresIn: '1h',
      }
    );

  const tokenTrabajador = crearToken(12, 3);
  const tokenAdministrador = crearToken(1, 1);
  const tokenExterno = crearToken(30, 4);

  const usuarioActivo = (
    id: number,
    rolId: number
  ) => ({
    id,
    rol_id: rolId,
    activo: true,
    faena_id: 10,
  });

  const respuestaPropia = {
    id: 25,
    usuario_id: 12,
    activo: true,
    respuestas_json: {
      conforme: true,
    },
    formulario: {
      id: 8,
      faena_id: 10,
    },
  };

  beforeEach(() => {
    process.env.JWT_SECRET = secreto;

    vi.resetAllMocks();

    vi.mocked(Usuario.findByPk).mockResolvedValue(
      usuarioActivo(12, 3) as any
    );
  });

  afterAll(() => {
    if (secretoAnterior === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = secretoAnterior;
    }
  });

  it('rechaza solicitudes sin token', async () => {
    const respuesta = await request(app)
      .get('/api/respuestas-formulario/25');

    expect(respuesta.status).toBe(401);

    expect(
      Usuario.findByPk
    ).not.toHaveBeenCalled();

    expect(
      RespuestaFormulario.findByPk
    ).not.toHaveBeenCalled();
  });

  it('permite consultar una respuesta propia', async () => {
    vi.mocked(
      RespuestaFormulario.findByPk
    ).mockResolvedValueOnce(
      respuestaPropia as any
    );

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/25')
      .set(
        'Authorization',
        `Bearer ${tokenTrabajador}`
      );

    expect(respuesta.status).toBe(200);
    expect(respuesta.body.usuario_id).toBe(12);

    expect(
      Usuario.findByPk
    ).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        attributes: expect.arrayContaining([
          'id',
          'rol_id',
          'activo',
          'faena_id',
        ]),
      })
    );
  });

  it('impide consultar respuestas de otro trabajador', async () => {
    vi.mocked(
      RespuestaFormulario.findByPk
    ).mockResolvedValueOnce({
      ...respuestaPropia,
      usuario_id: 15,
    } as any);

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/25')
      .set(
        'Authorization',
        `Bearer ${tokenTrabajador}`
      );

    expect(respuesta.status).toBe(403);
  });

  it('rechaza usuarios desactivados en MySQL', async () => {
    vi.mocked(
      Usuario.findByPk
    ).mockResolvedValueOnce({
      id: 12,
      rol_id: 3,
      activo: false,
      faena_id: 10,
    } as any);

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/25')
      .set(
        'Authorization',
        `Bearer ${tokenTrabajador}`
      );

    expect(respuesta.status).toBe(403);

    expect(
      RespuestaFormulario.findByPk
    ).not.toHaveBeenCalled();
  });

  it('impide el acceso a administradores externos', async () => {
    vi.mocked(
      Usuario.findByPk
    ).mockResolvedValueOnce(
      usuarioActivo(30, 4) as any
    );

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/25')
      .set(
        'Authorization',
        `Bearer ${tokenExterno}`
      );

    expect(respuesta.status).toBe(403);

    expect(
      RespuestaFormulario.findByPk
    ).not.toHaveBeenCalled();
  });

  it('no confia en el rol administrativo declarado en el JWT', async () => {
    const tokenAlterado = crearToken(12, 1);

    vi.mocked(
      RespuestaFormulario.findByPk
    ).mockResolvedValueOnce({
      ...respuestaPropia,
      usuario_id: 15,
    } as any);

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/25')
      .set(
        'Authorization',
        `Bearer ${tokenAlterado}`
      );

    expect(respuesta.status).toBe(403);

    expect(
      obtenerEmpresaAdministradorUsuarios
    ).not.toHaveBeenCalled();
  });

  it('impide consultar respuestas inactivas', async () => {
    vi.mocked(
      RespuestaFormulario.findByPk
    ).mockResolvedValueOnce({
      ...respuestaPropia,
      activo: false,
    } as any);

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/25')
      .set(
        'Authorization',
        `Bearer ${tokenTrabajador}`
      );

    expect(respuesta.status).toBe(404);
  });

  it('permite consultar al administrador de la empresa autorizada', async () => {
    vi.mocked(
      Usuario.findByPk
    ).mockResolvedValueOnce(
      usuarioActivo(1, 1) as any
    );

    vi.mocked(
      obtenerEmpresaAdministradorUsuarios
    ).mockResolvedValueOnce(100);

    vi.mocked(
      RespuestaFormulario.findByPk
    ).mockResolvedValueOnce({
      ...respuestaPropia,
      usuario_id: 15,
    } as any);

    const respuesta = await request(app)
      .get('/api/respuestas-formulario/25')
      .set(
        'Authorization',
        `Bearer ${tokenAdministrador}`
      );

    expect(respuesta.status).toBe(200);

    expect(
      RespuestaFormulario.findByPk
    ).toHaveBeenCalledWith(
      25,
      expect.objectContaining({
        include: expect.arrayContaining([
          expect.objectContaining({
            as: 'formulario',
            required: true,
            include: expect.arrayContaining([
              expect.objectContaining({
                as: 'faena',
                required: true,
                where: {
                  empresa_id: 100,
                },
              }),
            ]),
          }),
        ]),
      })
    );
  });

  it('aplica el filtro empresarial a los listados administrativos', async () => {
    vi.mocked(
      Usuario.findByPk
    ).mockResolvedValueOnce(
      usuarioActivo(1, 1) as any
    );

    vi.mocked(
      obtenerEmpresaAdministradorUsuarios
    ).mockResolvedValueOnce(100);

    vi.mocked(
      RespuestaFormulario.findAll
    ).mockResolvedValueOnce([] as any);

    const respuesta = await request(app)
      .get('/api/respuestas-formulario')
      .set(
        'Authorization',
        `Bearer ${tokenAdministrador}`
      );

    expect(respuesta.status).toBe(200);

    expect(
      RespuestaFormulario.findAll
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          activo: true,
        },
        include: expect.arrayContaining([
          expect.objectContaining({
            as: 'formulario',
            required: true,
            include: expect.arrayContaining([
              expect.objectContaining({
                as: 'faena',
                required: true,
                where: {
                  empresa_id: 100,
                },
              }),
            ]),
          }),
        ]),
      })
    );
  });

  it('restringe el listado del trabajador a sus respuestas', async () => {
    vi.mocked(
      RespuestaFormulario.findAll
    ).mockResolvedValueOnce([] as any);

    const respuesta = await request(app)
      .get('/api/respuestas-formulario')
      .set(
        'Authorization',
        `Bearer ${tokenTrabajador}`
      );

    expect(respuesta.status).toBe(200);

    expect(
      RespuestaFormulario.findAll
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          usuario_id: 12,
          activo: true,
        },
      })
    );
  });
});
