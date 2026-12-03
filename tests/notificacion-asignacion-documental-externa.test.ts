import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { QueryTypes } from 'sequelize';
import type { Transaction } from 'sequelize';

const mocks = vi.hoisted(() => ({
  consultar: vi.fn(),
  notificar: vi.fn(),
}));

vi.mock('../src/models', () => ({
  sequelize: {
    query: mocks.consultar,
  },
}));

vi.mock(
  '../src/services/notificacionesAutomaticas.service',
  () => ({
    crearNotificacionesAutomaticas:
      mocks.notificar,
  })
);

import {
  avisarAsignacionDocumentalExterna,
} from '../src/services/notificacionAsignacionDocumentalExterna.service';

describe(
  'Seguridad - notificación de asignación documental externa',
  () => {
    const transaction = {
      id: 'transaccion-prueba',
    } as unknown as Transaction;

    beforeEach(() => {
      vi.resetAllMocks();

      mocks.consultar.mockResolvedValue([
        { usuarioId: 41 },
        { usuarioId: 42 },
      ]);

      mocks.notificar.mockResolvedValue(2);
    });

    it(
      'notifica a los administradores externos seleccionados',
      async () => {
        const resultado =
          await avisarAsignacionDocumentalExterna({
            contratoId: 10,
            requisitoId: 25,
            nombreDocumento:
              'Certificado de cumplimiento',
            transaction,
          });

        expect(resultado).toBe(2);

        expect(mocks.consultar).toHaveBeenCalledTimes(1);

        expect(mocks.notificar).toHaveBeenCalledWith({
          mensaje: expect.stringContaining(
            'Certificado de cumplimiento'
          ),
          tipo: 'asignacion_documental_externa',
          origen: 'documentos_externos',
          claveEvento:
            'asignacion_documental_externa:25',
          destinatariosIds: [41, 42],
          agregarUsuarioIdClave: true,
          transaction,
        });
      }
    );

    it(
      'exige rol 4, perfil externo y vinculación activa en SQL',
      async () => {
        await avisarAsignacionDocumentalExterna({
          contratoId: 10,
          requisitoId: 25,
          nombreDocumento: 'Documento de prueba',
          transaction,
        });

        const [sql, opciones] =
          mocks.consultar.mock.calls[0];

        expect(sql).toContain(
          'FROM contratos_externos c'
        );

        expect(sql).toContain(
          'c.contratista_empresa_id'
        );

        expect(sql).toContain(
          "v.perfil = 'administrador_externo'"
        );

        expect(sql).toContain(
          'v.activo = 1'
        );

        expect(sql).toContain(
          'u.rol_id = 4'
        );

        expect(sql).toContain(
          'u.activo = 1'
        );

        expect(sql).toContain(
          'WHERE c.id = :contratoId'
        );

        expect(opciones).toMatchObject({
          replacements: {
            contratoId: 10,
          },
          type: QueryTypes.SELECT,
          transaction,
        });
      }
    );

    it(
      'no genera notificaciones sin administradores activos',
      async () => {
        mocks.consultar.mockResolvedValue([]);

        const resultado =
          await avisarAsignacionDocumentalExterna({
            contratoId: 10,
            requisitoId: 25,
            nombreDocumento: 'Documento de prueba',
            transaction,
          });

        expect(resultado).toBe(0);
        expect(mocks.notificar).not.toHaveBeenCalled();
      }
    );

    it(
      'utiliza una clave distinta para cada requisito',
      async () => {
        await avisarAsignacionDocumentalExterna({
          contratoId: 10,
          requisitoId: 25,
          nombreDocumento: 'Documento A',
          transaction,
        });

        await avisarAsignacionDocumentalExterna({
          contratoId: 10,
          requisitoId: 26,
          nombreDocumento: 'Documento B',
          transaction,
        });

        expect(
          mocks.notificar.mock.calls[0][0].claveEvento
        ).toBe(
          'asignacion_documental_externa:25'
        );

        expect(
          mocks.notificar.mock.calls[1][0].claveEvento
        ).toBe(
          'asignacion_documental_externa:26'
        );
      }
    );

    it(
      'rechaza identificadores inválidos',
      async () => {
        await expect(
          avisarAsignacionDocumentalExterna({
            contratoId: -1,
            requisitoId: 25,
            nombreDocumento: 'Documento',
            transaction,
          })
        ).rejects.toThrow(
          'Datos de notificación documental externa inválidos.'
        );

        expect(mocks.consultar).not.toHaveBeenCalled();
        expect(mocks.notificar).not.toHaveBeenCalled();
      }
    );

    it(
      'rechaza una transacción ausente',
      async () => {
        await expect(
          avisarAsignacionDocumentalExterna({
            contratoId: 10,
            requisitoId: 25,
            nombreDocumento: 'Documento',
            transaction:
              undefined as unknown as Transaction,
          })
        ).rejects.toThrow();

        expect(mocks.consultar).not.toHaveBeenCalled();
        expect(mocks.notificar).not.toHaveBeenCalled();
      }
    );

    it(
      'propaga los errores del servicio central',
      async () => {
        mocks.notificar.mockRejectedValue(
          new Error('Fallo de notificación simulado')
        );

        await expect(
          avisarAsignacionDocumentalExterna({
            contratoId: 10,
            requisitoId: 25,
            nombreDocumento: 'Documento',
            transaction,
          })
        ).rejects.toThrow(
          'Fallo de notificación simulado'
        );
      }
    );

    it(
      'rechaza destinatarios con identificadores inválidos',
      async () => {
        mocks.consultar.mockResolvedValue([
          { usuarioId: 41 },
          { usuarioId: 0 },
        ]);

        await expect(
          avisarAsignacionDocumentalExterna({
            contratoId: 10,
            requisitoId: 25,
            nombreDocumento: 'Documento',
            transaction,
          })
        ).rejects.toThrow(
          'Se encontraron destinatarios externos inválidos.'
        );

        expect(mocks.notificar).not.toHaveBeenCalled();
      }
    );
  }
);
