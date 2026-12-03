import express from 'express';
import jwt from 'jsonwebtoken';
import { QueryTypes } from 'sequelize';
import request from 'supertest';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type { Transaction } from 'sequelize';

/**
 * Simulaciones centralizadas.
 *
 * La nueva ruta utiliza una transacción Sequelize
 * y un servicio específico de notificación inicial.
 */
const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  transaction: vi.fn(),
  resolverMandante: vi.fn(),
  notificarAsignacion: vi.fn(),
}));

vi.mock('../src/models', () => ({
  sequelize: {
    query: mocks.query,
    transaction: mocks.transaction,
  },
}));

vi.mock(
  '../src/services/asignacionDocumental.service',
  () => ({
    obtenerEmpresaAdministrador:
      mocks.resolverMandante,

    ErrorAsignacionDocumental: class extends Error {
      constructor(
        public readonly estadoHttp: number,
        mensaje: string
      ) {
        super(mensaje);
        this.name = 'ErrorAsignacionDocumental';
      }
    },
  })
);

vi.mock(
  '../src/services/notificacionAsignacionDocumentalExterna.service',
  () => ({
    avisarAsignacionDocumentalExterna:
      mocks.notificarAsignacion,
  })
);

import requisitosRoutes from '../src/routes/requisitosDocumentalesExternos.routes';

const app = express();

app.use(express.json());

app.use(
  '/api/contratos-externos',
  requisitosRoutes
);

/**
 * Representa una transacción exclusivamente ficticia.
 * Nunca abre una conexión real a MySQL.
 */
const transaccionSimulada = {
  id: 'transaccion-http-prisma',
} as unknown as Transaction;

/**
 * Simular sequelize.transaction(callback).
 *
 * Si el callback termina correctamente,
 * se considera confirmada la transacción.
 *
 * Si el callback falla, se considera revertida.
 *
 * La reversión real será comprobada mediante
 * pruebas separadas de integración MySQL.
 */
const estadoTransaccion = {
  confirmaciones: 0,
  reversiones: 0,
};

function configurarTransaccion() {
  mocks.transaction.mockImplementation(
    async (
      callback: (
        transaction: Transaction
      ) => Promise<unknown>
    ) => {
      try {
        const resultado = await callback(
          transaccionSimulada
        );

        estadoTransaccion.confirmaciones++;

        return resultado;
      } catch (error) {
        estadoTransaccion.reversiones++;

        throw error;
      }
    }
  );
}

const generarToken = (
  usuarioId: number,
  rolId: number
): string => {
  const secreto = process.env.JWT_SECRET;

  if (!secreto || secreto.length < 32) {
    throw new Error(
      'JWT_SECRET de pruebas inválido.'
    );
  }

  return jwt.sign(
    {
      id: usuarioId,
      rol_id: rolId,
    },
    secreto
  );
};

const solicitar = (contratoId: number) => {
  return request(app)
    .post(
      `/api/contratos-externos/${contratoId}/requisitos`
    )
    .set(
      'Authorization',
      `Bearer ${generarToken(11, 1)}`
    )
    .send({
      nombre: '  Certificado de capacitación  ',
    });
};

/**
 * Verifica la consulta INSERT y su autorización.
 */
const verificarConsulta = (
  contratoId: number
) => {
  expect(
    mocks.resolverMandante
  ).toHaveBeenCalledExactlyOnceWith(11);

  expect(
    mocks.transaction
  ).toHaveBeenCalledTimes(1);

  expect(
    mocks.query
  ).toHaveBeenCalledTimes(1);

  const [sql, opciones] =
    mocks.query.mock.calls[0];

  expect(sql).toContain(
    'INSERT INTO requisitos_documentales_externos'
  );

  expect(sql).toContain(
    'FROM contratos_externos c'
  );

  expect(sql).toContain(
    'c.id = :contratoId'
  );

  expect(sql).toContain(
    'c.mandante_empresa_id = :mandanteId'
  );

  expect(sql).toContain(
    'm.activo = 1'
  );

  expect(sql).toContain(
    'e.activo = 1'
  );

  expect(opciones).toMatchObject({
    replacements: {
      contratoId,
      mandanteId: 1,
      nombre: 'Certificado de capacitación',
    },
    type: QueryTypes.INSERT,
    transaction: transaccionSimulada,
  });
};

describe(
  'HTTP - Solicitudes documentales externas',
  () => {
    beforeEach(() => {
      vi.resetAllMocks();

      estadoTransaccion.confirmaciones = 0;
      estadoTransaccion.reversiones = 0;

      configurarTransaccion();

      mocks.resolverMandante.mockResolvedValue(1);

      mocks.notificarAsignacion.mockResolvedValue(2);
    });

    it(
      'crea una solicitud sin archivo y genera sus notificaciones',
      async () => {
        mocks.query.mockResolvedValueOnce([71, 1]);

        const respuesta = await solicitar(10);

        expect(respuesta.status).toBe(201);

        expect(respuesta.body).toEqual({
          id: 71,
          contratoId: 10,
          nombre: 'Certificado de capacitación',
        });

        expect(
          respuesta.headers['cache-control']
        ).toBe('no-store');

        verificarConsulta(10);

        expect(
          mocks.notificarAsignacion
        ).toHaveBeenCalledExactlyOnceWith({
          contratoId: 10,
          requisitoId: 71,
          nombreDocumento:
            'Certificado de capacitación',
          transaction: transaccionSimulada,
        });

        expect(
          estadoTransaccion.confirmaciones
        ).toBe(1);

        expect(
          estadoTransaccion.reversiones
        ).toBe(0);
      }
    );

    it(
      'no crea una solicitud cuando el contrato no pertenece a la mandante',
      async () => {
        mocks.query.mockResolvedValueOnce([0, 0]);

        const respuesta = await solicitar(20);

        expect(respuesta.status).toBe(404);

        expect(respuesta.body).toEqual({
          mensaje:
            'Contrato no disponible para esta mandante.',
        });

        verificarConsulta(20);

        // Nunca se notifica una asignación
        // que no pudo crearse.
        expect(
          mocks.notificarAsignacion
        ).not.toHaveBeenCalled();

        expect(
          estadoTransaccion.confirmaciones
        ).toBe(0);

        expect(
          estadoTransaccion.reversiones
        ).toBe(1);
      }
    );

    it(
      'revierte la transacción simulada cuando falla la notificación inicial',
      async () => {
        mocks.query.mockResolvedValueOnce([72, 1]);

        mocks.notificarAsignacion.mockRejectedValueOnce(
          new Error(
            'Fallo simulado al generar notificaciones'
          )
        );

        const registrarError = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});

        try {
          const respuesta = await solicitar(10);

          expect(respuesta.status).toBe(500);

          expect(respuesta.body).toEqual({
            mensaje:
              'No fue posible crear la solicitud documental.',
          });

          verificarConsulta(10);

          expect(
            mocks.notificarAsignacion
          ).toHaveBeenCalledExactlyOnceWith({
            contratoId: 10,
            requisitoId: 72,
            nombreDocumento:
              'Certificado de capacitación',
            transaction: transaccionSimulada,
          });

          // La transacción simulada no debe
          // alcanzar el estado confirmado.
          expect(
            estadoTransaccion.confirmaciones
          ).toBe(0);

          expect(
            estadoTransaccion.reversiones
          ).toBe(1);
        } finally {
          registrarError.mockRestore();
        }
      }
    );

    it(
      'permite crear un requisito cuando no hay administradores externos activos',
      async () => {
        mocks.query.mockResolvedValueOnce([73, 1]);

        // La empresa todavía no tiene administradores
        // externos activos a quienes avisar.
        mocks.notificarAsignacion.mockResolvedValueOnce(
          0
        );

        const respuesta = await solicitar(10);

        expect(respuesta.status).toBe(201);

        expect(respuesta.body.id).toBe(73);

        expect(
          mocks.notificarAsignacion
        ).toHaveBeenCalledTimes(1);

        expect(
          estadoTransaccion.confirmaciones
        ).toBe(1);

        expect(
          estadoTransaccion.reversiones
        ).toBe(0);
      }
    );
  }
);

const consultarSolicitudes = (
  usuarioId: number,
  rolId: number = 4
) => {
  return request(app)
    .get(
      '/api/contratos-externos/mis-requisitos'
    )
    .set(
      'Authorization',
      `Bearer ${generarToken(usuarioId, rolId)}`
    );
};

const verificarRestriccionRol4 = (
  usuarioId: number
) => {
  expect(
    mocks.query
  ).toHaveBeenCalledTimes(1);

  expect(
    mocks.query
  ).toHaveBeenCalledWith(
    expect.any(String),
    {
      replacements: {
        usuarioId,
      },
      type: QueryTypes.SELECT,
    }
  );

  const sql = String(
    mocks.query.mock.calls[0][0]
  );

  expect(sql).toContain(
    'u.activo = 1 AND u.rol_id = 4'
  );

  expect(sql).toContain(
    "v.activo = 1 AND v.perfil = 'administrador_externo'"
  );

  expect(sql).toContain(
    'c.contratista_empresa_id = e.id'
  );
};

describe(
  'HTTP - Mis solicitudes documentales externas',
  () => {
    beforeEach(() => {
      vi.resetAllMocks();

      estadoTransaccion.confirmaciones = 0;
      estadoTransaccion.reversiones = 0;

      configurarTransaccion();
    });

    it(
      'devuelve una solicitud pendiente de carga para un administrador externo rol 4',
      async () => {
        const solicitud = {
          id: 71,
          contratoId: 10,
          nombre: 'Certificado de capacitación',
          empresaId: 2,
          mandante: 'Empresa F5',
          tienePlantilla: 0,
          acreditacionId: null,
          estado: 'pendiente_carga',
          observaciones: null,
          fechaPresentacion: null,
          fechaRevision: null,
        };

        mocks.query.mockResolvedValueOnce([
          solicitud,
        ]);

        const respuesta =
          await consultarSolicitudes(34, 4);

        expect(respuesta.status).toBe(200);

        expect(
          respuesta.headers['cache-control']
        ).toBe('no-store');

        expect(respuesta.body).toEqual({
          solicitudes: [solicitud],
        });

        verificarRestriccionRol4(34);

        const sql = String(
          mocks.query.mock.calls[0][0]
        );

        expect(sql).toContain(
          'LEFT JOIN acreditaciones_documentales_externas'
        );
      }
    );

    it(
      'devuelve una lista vacía cuando no existen vinculaciones autorizadas',
      async () => {
        mocks.query.mockResolvedValueOnce([]);

        const respuesta =
          await consultarSolicitudes(35, 4);

        expect(respuesta.status).toBe(200);

        expect(respuesta.body).toEqual({
          solicitudes: [],
        });

        verificarRestriccionRol4(35);
      }
    );

    it(
      'exige rol 4 en SQL incluso ante un token antiguo con rol 3',
      async () => {
        // El servidor consulta MySQL y aplica
        // el rol global vigente en el filtro.
        mocks.query.mockResolvedValueOnce([]);

        const respuesta =
          await consultarSolicitudes(36, 3);

        expect(respuesta.status).toBe(200);

        expect(respuesta.body).toEqual({
          solicitudes: [],
        });

        verificarRestriccionRol4(36);
      }
    );
  }
);
