import express from 'express';
import jwt from 'jsonwebtoken';
import { QueryTypes } from 'sequelize';
import type { Transaction } from 'sequelize';
import request from 'supertest';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  transaction: vi.fn(),
  resolverMandante: vi.fn(),
  notificar: vi.fn(),
}));

vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(),
  open: vi.fn(),
  unlink: vi.fn(),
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
    obtenerEmpresaAdministrador: mocks.resolverMandante,
    ErrorAsignacionDocumental: class extends Error {
      constructor(
        public readonly estadoHttp: number,
        mensaje: string
      ) {
        super(mensaje);
      }
    },
  })
);

vi.mock(
  '../src/services/notificacionAsignacionDocumentalExterna.service',
  () => ({
    avisarAsignacionDocumentalExterna: mocks.notificar,
  })
);

import { mkdir, open, unlink } from 'node:fs/promises';

import requisitosRoutes from '../src/routes/requisitosDocumentalesExternos.routes';

const app = express();

app.use(express.json());
app.use('/api/contratos-externos', requisitosRoutes);

const crearDirectorio = vi.mocked(mkdir);
const abrirArchivo = vi.mocked(open);
const eliminarArchivo = vi.mocked(unlink);

const transaccionSimulada = {
  id: 'transaccion-plantillas-test',
} as unknown as Transaction;

const estado = {
  confirmaciones: 0,
  reversiones: 0,
};

const token = () => {
  const secreto = process.env.JWT_SECRET;

  if (!secreto || secreto.length < 32) {
    throw new Error('JWT_SECRET de pruebas inválido.');
  }

  return jwt.sign(
    { id: 11, rol_id: 1 },
    secreto
  );
};

const ruta = (contratoId: number) =>
  `/api/contratos-externos/${contratoId}/requisitos`;

function configurarTransaccion() {
  mocks.transaction.mockImplementation(
    async (
      callback: (
        transaction: Transaction
      ) => Promise<unknown>
    ) => {
      try {
        const resultado =
          await callback(transaccionSimulada);

        estado.confirmaciones++;

        return resultado;
      } catch (error) {
        estado.reversiones++;

        throw error;
      }
    }
  );
}

function verificarInsercion(
  contratoId: number,
  nombre: string,
  conPlantilla: boolean
) {
  expect(mocks.query).toHaveBeenCalledTimes(2);

  const [sql, opciones] = mocks.query.mock.calls[1];

  expect(sql).toContain(
    'INSERT INTO requisitos_documentales_externos'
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
    type: QueryTypes.INSERT,
    replacements: {
      contratoId,
      mandanteId: 1,
      nombre,
    },
    transaction: transaccionSimulada,
  });

  if (conPlantilla) {
    expect(sql).toContain('plantilla_archivo_url');

    expect(opciones.replacements).toMatchObject({
      plantillaNombre: expect.any(String),
      plantillaUrl: expect.stringMatching(
        /^privado:plantillas-externas\/[a-f0-9-]+\.pdf$/
      ),
    });
  } else {
    expect(sql).not.toContain('plantilla_archivo_url');
  }
}

describe(
  'HTTP - Plantillas opcionales de la mandante',
  () => {
    beforeEach(() => {
      vi.resetAllMocks();

      estado.confirmaciones = 0;
      estado.reversiones = 0;

      configurarTransaccion();

      mocks.resolverMandante.mockResolvedValue(1);
      mocks.notificar.mockResolvedValue(2);

      crearDirectorio.mockResolvedValue(undefined);
      eliminarArchivo.mockResolvedValue(undefined);

      abrirArchivo.mockResolvedValue({
        writeFile: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
      } as unknown as Awaited<ReturnType<typeof open>>);
    });

    it(
      'crea una solicitud con un PDF adjunto',
      async () => {
        mocks.query
          .mockResolvedValueOnce([{ id: 10 }])
          .mockResolvedValueOnce([71, 1]);

        const respuesta = await request(app)
          .post(ruta(10))
          .set('Authorization', 'Bearer ' + token())
          .field('nombre', 'Declaración de seguridad')
          .attach(
            'archivo',
            Buffer.from(
              '%PDF-1.7\nDocumento de prueba'
            ),
            'declaracion.pdf'
          );

        expect(respuesta.status).toBe(201);

        expect(respuesta.body).toEqual({
          id: 71,
          contratoId: 10,
          nombre: 'Declaración de seguridad',
          tienePlantilla: true,
        });

        verificarInsercion(
          10,
          'Declaración de seguridad',
          true
        );

        expect(
          mocks.notificar
        ).toHaveBeenCalledExactlyOnceWith({
          contratoId: 10,
          requisitoId: 71,
          nombreDocumento: 'Declaración de seguridad',
          transaction: transaccionSimulada,
        });

        expect(crearDirectorio).toHaveBeenCalledOnce();
        expect(abrirArchivo).toHaveBeenCalledOnce();

        expect(estado.confirmaciones).toBe(1);
        expect(estado.reversiones).toBe(0);
      }
    );

    it(
      'permite crear una solicitud multipart sin adjuntar archivo',
      async () => {
        mocks.query
          .mockResolvedValueOnce([{ id: 10 }])
          .mockResolvedValueOnce([72, 1]);

        const respuesta = await request(app)
          .post(ruta(10))
          .set('Authorization', 'Bearer ' + token())
          .field('nombre', 'Certificado de capacitación');

        expect(respuesta.status).toBe(201);

        expect(respuesta.body).toEqual({
          id: 72,
          contratoId: 10,
          nombre: 'Certificado de capacitación',
        });

        verificarInsercion(
          10,
          'Certificado de capacitación',
          false
        );

        expect(
          mocks.notificar
        ).toHaveBeenCalledExactlyOnceWith({
          contratoId: 10,
          requisitoId: 72,
          nombreDocumento: 'Certificado de capacitación',
          transaction: transaccionSimulada,
        });

        expect(abrirArchivo).not.toHaveBeenCalled();
        expect(crearDirectorio).not.toHaveBeenCalled();

        expect(estado.confirmaciones).toBe(1);
      }
    );

    it(
      'elimina el archivo cuando el contrato deja de estar disponible antes del INSERT',
      async () => {
        mocks.query
          .mockResolvedValueOnce([{ id: 10 }])
          .mockResolvedValueOnce([0, 0]);

        const respuesta = await request(app)
          .post(ruta(10))
          .set('Authorization', 'Bearer ' + token())
          .field(
            'nombre',
            'Documento con contrato no disponible'
          )
          .attach(
            'archivo',
            Buffer.from(
              '%PDF-1.7\nDocumento de prueba'
            ),
            'documento.pdf'
          );

        expect(respuesta.status).toBe(404);

        expect(respuesta.body).toEqual({
          mensaje:
            'Contrato no disponible para esta mandante.',
        });

        expect(abrirArchivo).toHaveBeenCalledOnce();

        // Protección contra archivos huérfanos:
        // no hubo inserción y la plantilla debe limpiarse.
        expect(eliminarArchivo).toHaveBeenCalledOnce();

        expect(mocks.notificar).not.toHaveBeenCalled();

        expect(estado.confirmaciones).toBe(0);
        expect(estado.reversiones).toBe(1);
      }
    );

    it(
      'conserva el archivo si el resultado del INSERT es incierto',
      async () => {
        mocks.query
          .mockResolvedValueOnce([{ id: 10 }])
          .mockRejectedValueOnce(
            new Error('Conexión perdida durante el INSERT')
          );

        const registrarError = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});

        try {
          const respuesta = await request(app)
            .post(ruta(10))
            .set(
              'Authorization',
              'Bearer ' + token()
            )
            .field(
              'nombre',
              'Declaración de seguridad'
            )
            .attach(
              'archivo',
              Buffer.from(
                '%PDF-1.7\nDocumento de prueba'
              ),
              'declaracion.pdf'
            );

          expect(respuesta.status).toBe(500);

          expect(abrirArchivo).toHaveBeenCalledOnce();

          // Ante una escritura de resultado incierto,
          // se conserva la plantilla por precaución.
          expect(
            eliminarArchivo
          ).not.toHaveBeenCalled();

          expect(
            mocks.notificar
          ).not.toHaveBeenCalled();

          expect(estado.confirmaciones).toBe(0);
          expect(estado.reversiones).toBe(1);
        } finally {
          registrarError.mockRestore();
        }
      }
    );

    it(
      'rechaza un contrato ajeno antes de procesar el adjunto',
      async () => {
        mocks.query.mockResolvedValueOnce([]);

        const respuesta = await request(app)
          .post(ruta(20))
          .set('Authorization', 'Bearer ' + token())
          .field('nombre', 'Documento ajeno')
          .attach(
            'archivo',
            Buffer.from(
              '%PDF-1.7\nDocumento de prueba'
            ),
            'ajeno.pdf'
          );

        expect(respuesta.status).toBe(404);

        expect(respuesta.body.mensaje).toBe(
          'Contrato no disponible para esta mandante.'
        );

        expect(
          mocks.query
        ).toHaveBeenCalledTimes(1);

        expect(
          mocks.transaction
        ).not.toHaveBeenCalled();

        expect(
          mocks.notificar
        ).not.toHaveBeenCalled();

        expect(abrirArchivo).not.toHaveBeenCalled();
        expect(crearDirectorio).not.toHaveBeenCalled();
      }
    );

    it(
      'no confirma la transacción si falla la notificación de una solicitud con PDF',
      async () => {
        mocks.query
          .mockResolvedValueOnce([{ id: 10 }])
          .mockResolvedValueOnce([73, 1]);

        mocks.notificar.mockRejectedValueOnce(
          new Error(
            'Fallo simulado de notificación inicial'
          )
        );

        const registrarError = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});

        try {
          const respuesta = await request(app)
            .post(ruta(10))
            .set(
              'Authorization',
              'Bearer ' + token()
            )
            .field(
              'nombre',
              'Documento con aviso fallido'
            )
            .attach(
              'archivo',
              Buffer.from(
                '%PDF-1.7\nDocumento de prueba'
              ),
              'fallo.pdf'
            );

          expect(respuesta.status).toBe(500);

          expect(respuesta.body).toEqual({
            mensaje:
              'No fue posible crear la solicitud documental.',
          });

          expect(
            mocks.notificar
          ).toHaveBeenCalledExactlyOnceWith({
            contratoId: 10,
            requisitoId: 73,
            nombreDocumento:
              'Documento con aviso fallido',
            transaction: transaccionSimulada,
          });

          expect(estado.confirmaciones).toBe(0);
          expect(estado.reversiones).toBe(1);

          // El INSERT alcanzó a ejecutarse.
          // La ruta conserva el archivo ante resultados
          // inciertos; el tratamiento de huérfanos
          // se verificará por separado.
          expect(
            eliminarArchivo
          ).not.toHaveBeenCalled();
        } finally {
          registrarError.mockRestore();
        }
      }
    );
  }
);
