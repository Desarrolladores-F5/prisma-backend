import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
} from 'vitest';

import express from 'express';
import request from 'supertest';
import { Op, QueryTypes } from 'sequelize';

const mocks = vi.hoisted(() => ({
  consultarVinculaciones: vi.fn(),
  obtenerIdsAutorizados: vi.fn(),
}));

vi.mock('../src/models', () => ({
  sequelize: {
    query: mocks.consultarVinculaciones,
  },
  Notificacion: {
    findAll: vi.fn(),
    findOne: vi.fn(),
  },
  Usuario: {
    findByPk: vi.fn(),
  },
  Faena: {},
}));

vi.mock(
  '../src/services/autorizacionNotificacionesExternas.service',
  () => ({
    obtenerIdsNotificacionesExternasAutorizadas:
      mocks.obtenerIdsAutorizados,
  })
);

vi.mock('../src/middlewares/validarToken', () => ({
  validarToken: (
    req: any,
    _res: any,
    next: any
  ) => {
    req.usuario = {
      id: 12,
      rol_id: 3,
    };
    next();
  },
}));

import {
  Notificacion,
  Usuario,
} from '../src/models';

import {
  obtenerMisNotificaciones,
  marcarComoLeida,
} from '../src/controllers/notificacion.controller';

import {
  validarToken,
} from '../src/middlewares/validarToken';

describe(
  'Seguridad de notificaciones personales',
  () => {
    const app = express();

    app.use(express.json());

    app.get(
      '/mis-notificaciones',
      validarToken,
      obtenerMisNotificaciones
    );

    app.put(
      '/:id/leido',
      validarToken,
      marcarComoLeida
    );

    const establecerUsuario = (
      rolId: number,
      activo: boolean = true
    ) => {
      vi.mocked(Usuario.findByPk)
        .mockResolvedValue({
          id: 12,
          rol_id: rolId,
          activo,
        } as any);
    };

    const establecerVinculacionActiva = () => {
      mocks.consultarVinculaciones
        .mockResolvedValue([
          { empresaId: 25 },
        ]);
    };

    const establecerAvisosAutorizados = (
      ids: number[]
    ) => {
      mocks.obtenerIdsAutorizados
        .mockResolvedValue(ids);
    };

    const verificarConsultaVinculacion = () => {
      expect(
        mocks.consultarVinculaciones
      ).toHaveBeenCalledTimes(1);

      expect(
        mocks.consultarVinculaciones
      ).toHaveBeenCalledWith(
        expect.any(String),
        {
          replacements: {
            usuarioId: 12,
          },
          type: QueryTypes.SELECT,
        }
      );

      const sql = String(
        mocks.consultarVinculaciones
          .mock.calls[0][0]
      );

      expect(sql).toContain(
        'FROM usuarios_empresas_externas v'
      );

      expect(sql).toContain(
        'e.id = v.empresa_id'
      );

      expect(sql).toContain(
        'e.activo = 1'
      );

      expect(sql).toContain(
        'v.usuario_id = :usuarioId'
      );

      expect(sql).toContain(
        "v.perfil = 'administrador_externo'"
      );

      expect(sql).toContain(
        'v.activo = 1'
      );
    };

    const verificarFiltroMultiempresa = (
      idsEsperados: number[]
    ) => {
      expect(
        mocks.obtenerIdsAutorizados
      ).toHaveBeenCalledExactlyOnceWith(12);

      expect(
        Notificacion.findAll
      ).toHaveBeenCalledTimes(1);

      const opciones = vi.mocked(
        Notificacion.findAll
      ).mock.calls[0][0];

      expect(opciones).toBeDefined();

      const filtro = (opciones as any).where;

      expect(filtro.usuario_id).toBe(12);
      expect(filtro.activo).toBe(true);

      expect(filtro.id[Op.in]).toEqual(
        idsEsperados
      );
    };

    beforeEach(() => {
      vi.resetAllMocks();

      // Usuario interno activo por defecto.
      establecerUsuario(3);

      // Por defecto, ninguna notificación externa
      // está autorizada hasta indicarlo en la prueba.
      establecerAvisosAutorizados([]);
    });

    // ================================================
    // PRUEBAS ORIGINALES DE NOTIFICACIONES PERSONALES
    // ================================================

    it(
      'consulta exclusivamente las notificaciones del usuario autenticado',
      async () => {
        vi.mocked(Notificacion.findAll)
          .mockResolvedValueOnce([] as any);

        const respuesta = await request(app)
          .get('/mis-notificaciones');

        expect(respuesta.status).toBe(200);

        expect(
          respuesta.headers['cache-control']
        ).toBe('no-store');

        expect(
          Usuario.findByPk
        ).toHaveBeenCalledWith(
          12,
          expect.objectContaining({
            attributes: [
              'id',
              'rol_id',
              'activo',
            ],
          })
        );

        expect(
          Notificacion.findAll
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              usuario_id: 12,
              activo: true,
            },
          })
        );

        expect(
          mocks.consultarVinculaciones
        ).not.toHaveBeenCalled();

        expect(
          mocks.obtenerIdsAutorizados
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'impide consultar notificaciones a usuarios inactivos',
      async () => {
        establecerUsuario(3, false);

        const respuesta = await request(app)
          .get('/mis-notificaciones');

        expect(respuesta.status).toBe(403);

        expect(
          Notificacion.findAll
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'impide consultar notificaciones a usuarios inexistentes',
      async () => {
        vi.mocked(Usuario.findByPk)
          .mockResolvedValueOnce(null);

        const respuesta = await request(app)
          .get('/mis-notificaciones');

        expect(respuesta.status).toBe(403);

        expect(
          Notificacion.findAll
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'busca notificaciones por ID y propietario',
      async () => {
        vi.mocked(Notificacion.findOne)
          .mockResolvedValueOnce(null);

        const respuesta = await request(app)
          .put('/45/leido');

        expect(respuesta.status).toBe(404);

        expect(
          Notificacion.findOne
        ).toHaveBeenCalledWith({
          where: {
            id: 45,
            usuario_id: 12,
            activo: true,
          },
        });
      }
    );

    it(
      'rechaza identificadores inválidos',
      async () => {
        const respuesta = await request(app)
          .put('/abc/leido');

        expect(respuesta.status).toBe(400);

        expect(
          Notificacion.findOne
        ).not.toHaveBeenCalled();

        expect(
          mocks.obtenerIdsAutorizados
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'marca como leída una notificación propia',
      async () => {
        const guardar = vi.fn()
          .mockResolvedValue(undefined);

        vi.mocked(Notificacion.findOne)
          .mockResolvedValueOnce({
            id: 45,
            usuario_id: 12,
            leido: false,
            save: guardar,
          } as any);

        const respuesta = await request(app)
          .put('/45/leido');

        expect(respuesta.status).toBe(200);

        expect(
          guardar
        ).toHaveBeenCalledOnce();

        expect(
          respuesta.body.notificacion.leido
        ).toBe(true);
      }
    );

    it(
      'impide marcar notificaciones cuando el usuario está inactivo',
      async () => {
        establecerUsuario(3, false);

        const respuesta = await request(app)
          .put('/45/leido');

        expect(respuesta.status).toBe(403);

        expect(
          Notificacion.findOne
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'impide marcar como leídas notificaciones ajenas',
      async () => {
        vi.mocked(Notificacion.findOne)
          .mockResolvedValueOnce(null);

        const respuesta = await request(app)
          .put('/99/leido');

        expect(respuesta.status).toBe(404);

        expect(
          Notificacion.findOne
        ).toHaveBeenCalledWith({
          where: {
            id: 99,
            usuario_id: 12,
            activo: true,
          },
        });
      }
    );

    // ================================================
    // SEGURIDAD DE ADMINISTRADORES EXTERNOS
    // ================================================

    it(
      'permite consultar notificaciones a un administrador externo con vinculación activa',
      async () => {
        establecerUsuario(4);
        establecerVinculacionActiva();
        establecerAvisosAutorizados([101]);

        const notificaciones = [
          {
            id: 101,
            usuario_id: 12,
            tipo: 'asignacion_documental_externa',
            mensaje: 'Nueva solicitud documental',
            activo: true,
            leido: false,
          },
        ];

        vi.mocked(Notificacion.findAll)
          .mockResolvedValueOnce(
            notificaciones as any
          );

        const respuesta = await request(app)
          .get('/mis-notificaciones');

        expect(respuesta.status).toBe(200);

        expect(respuesta.body).toEqual(
          notificaciones
        );

        verificarConsultaVinculacion();
        verificarFiltroMultiempresa([101]);
      }
    );

    it(
      'bloquea la consulta cuando el administrador externo no tiene vinculaciones activas',
      async () => {
        establecerUsuario(4);

        mocks.consultarVinculaciones
          .mockResolvedValueOnce([]);

        const respuesta = await request(app)
          .get('/mis-notificaciones');

        expect(respuesta.status).toBe(403);

        expect(respuesta.body).toEqual({
          mensaje:
            'Administrador externo sin vinculación empresarial activa.',
        });

        verificarConsultaVinculacion();

        expect(
          mocks.obtenerIdsAutorizados
        ).not.toHaveBeenCalled();

        expect(
          Notificacion.findAll
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'bloquea la lectura cuando la vinculación devuelve una empresa inválida',
      async () => {
        establecerUsuario(4);

        mocks.consultarVinculaciones
          .mockResolvedValueOnce([
            { empresaId: null },
          ]);

        const respuesta = await request(app)
          .get('/mis-notificaciones');

        expect(respuesta.status).toBe(403);

        expect(
          mocks.obtenerIdsAutorizados
        ).not.toHaveBeenCalled();

        expect(
          Notificacion.findAll
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'impide marcar como leída una notificación si el administrador externo fue desvinculado',
      async () => {
        establecerUsuario(4);

        mocks.consultarVinculaciones
          .mockResolvedValueOnce([]);

        const respuesta = await request(app)
          .put('/45/leido');

        expect(respuesta.status).toBe(403);

        verificarConsultaVinculacion();

        expect(
          mocks.obtenerIdsAutorizados
        ).not.toHaveBeenCalled();

        expect(
          Notificacion.findOne
        ).not.toHaveBeenCalled();
      }
    );

    it(
      'permite marcar como leída una notificación propia cuando la vinculación externa continúa activa',
      async () => {
        establecerUsuario(4);
        establecerVinculacionActiva();
        establecerAvisosAutorizados([45]);

        const guardar = vi.fn()
          .mockResolvedValue(undefined);

        vi.mocked(Notificacion.findOne)
          .mockResolvedValueOnce({
            id: 45,
            usuario_id: 12,
            leido: false,
            activo: true,
            save: guardar,
          } as any);

        const respuesta = await request(app)
          .put('/45/leido');

        expect(respuesta.status).toBe(200);

        verificarConsultaVinculacion();

        expect(
          mocks.obtenerIdsAutorizados
        ).toHaveBeenCalledExactlyOnceWith(12);

        expect(
          Notificacion.findOne
        ).toHaveBeenCalledWith({
          where: {
            id: 45,
            usuario_id: 12,
            activo: true,
          },
        });

        expect(
          guardar
        ).toHaveBeenCalledOnce();

        expect(
          respuesta.body.notificacion.leido
        ).toBe(true);
      }
    );

    it(
      'rechaza a un administrador externo con la cuenta global inactiva aunque existan vinculaciones',
      async () => {
        establecerUsuario(4, false);

        const respuesta = await request(app)
          .get('/mis-notificaciones');

        expect(respuesta.status).toBe(403);

        expect(
          mocks.consultarVinculaciones
        ).not.toHaveBeenCalled();

        expect(
          mocks.obtenerIdsAutorizados
        ).not.toHaveBeenCalled();

        expect(
          Notificacion.findAll
        ).not.toHaveBeenCalled();
      }
    );

    // ================================================
    // NUEVAS PRUEBAS DE AISLAMIENTO MULTIEMPRESA
    // ================================================

    it(
      'filtra las notificaciones de empresas sin vinculación vigente',
      async () => {
        establecerUsuario(4);
        establecerVinculacionActiva();

        // La autorización empresarial permite
        // únicamente los avisos 101 y 102.
        // El aviso 999 pertenece a otra empresa.
        establecerAvisosAutorizados([101, 102]);

        vi.mocked(Notificacion.findAll)
          .mockResolvedValueOnce([
            {
              id: 101,
              usuario_id: 12,
            },
            {
              id: 102,
              usuario_id: 12,
            },
          ] as any);

        const respuesta = await request(app)
          .get('/mis-notificaciones');

        expect(respuesta.status).toBe(200);

        verificarConsultaVinculacion();

        verificarFiltroMultiempresa([
          101,
          102,
        ]);

        expect(
          respuesta.body.map(
            (aviso: { id: number }) => aviso.id
          )
        ).toEqual([101, 102]);

        // Esta prueba comprueba que el controlador
        // aplica los IDs devueltos por la autorización.
        // La selección SQL real se prueba por separado.
      }
    );

    it(
      'impide marcar como leída una notificación documental de empresa ajena',
      async () => {
        establecerUsuario(4);
        establecerVinculacionActiva();

        // El usuario conserva el acceso al aviso 101
        // pero no al aviso 999 de otra empresa.
        establecerAvisosAutorizados([101]);

        const respuesta = await request(app)
          .put('/999/leido');

        expect(respuesta.status).toBe(404);

        expect(respuesta.body).toEqual({
          mensaje: 'Notificación no encontrada.',
        });

        expect(
          mocks.obtenerIdsAutorizados
        ).toHaveBeenCalledExactlyOnceWith(12);

        // El controlador rechaza antes de consultar
        // la notificación y antes de modificar su estado.
        expect(
          Notificacion.findOne
        ).not.toHaveBeenCalled();
      }
    );
  }
);
