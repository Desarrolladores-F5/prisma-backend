import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('../src/models', () => ({
  KpiMeta: {
    findAll: vi.fn(),
  },
}));

vi.mock(
  '../src/services/kpiDefiniciones.service',
  () => ({
    consultarDetalleKpi: vi.fn(),
    ErrorKpiDefinicion: class ErrorKpiDefinicion extends Error {
      constructor(
        public readonly estadoHttp: number,
        mensaje: string
      ) {
        super(mensaje);
      }
    },
  })
);

import { KpiMeta } from '../src/models';

import {
  consultarDetalleKpi,
} from '../src/services/kpiDefiniciones.service';

import {
  listarMetasKpi,
} from '../src/services/kpiMetas.service';

describe('Seguridad - consulta de metas KPI', () => {
  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(consultarDetalleKpi)
      .mockResolvedValue({ id: 20 } as any);

    vi.mocked(KpiMeta.findAll)
      .mockResolvedValue([
        {
          id: 1,
          kpi_id: 20,
          valor_objetivo: '95',
          criterio: 'mayor_igual',
          fecha_inicio: '2026-11-01',
          fecha_fin: '2026-11-30',
        },
      ] as any);
  });

  it('consulta únicamente las metas del KPI autorizado', async () => {
    const metas = await listarMetasKpi(10, 20);

    expect(metas).toHaveLength(1);

    expect(consultarDetalleKpi)
      .toHaveBeenCalledWith(10, 20);

    expect(KpiMeta.findAll)
      .toHaveBeenCalledWith({
        where: {
          kpi_id: 20,
        },
        order: [
          ['fecha_inicio', 'DESC'],
          ['id', 'DESC'],
        ],
      });
  });

  it('rechaza administrador inválido', async () => {
    await expect(
      listarMetasKpi(0, 20)
    ).rejects.toMatchObject({
      estadoHttp: 401,
    });

    expect(KpiMeta.findAll).not.toHaveBeenCalled();
  });

  it('rechaza identificador KPI inválido', async () => {
    await expect(
      listarMetasKpi(10, -1)
    ).rejects.toMatchObject({
      estadoHttp: 400,
    });

    expect(KpiMeta.findAll).not.toHaveBeenCalled();
  });

  it('rechaza acceso a indicadores no autorizados', async () => {
    vi.mocked(consultarDetalleKpi)
      .mockRejectedValue(
        Object.assign(
          new Error('KPI no encontrado.'),
          { estadoHttp: 404 }
        )
      );

    await expect(
      listarMetasKpi(10, 30)
    ).rejects.toMatchObject({
      estadoHttp: 404,
    });

    expect(KpiMeta.findAll).not.toHaveBeenCalled();
  });

  it('no modifica las metas consultadas', async () => {
    const metas = await listarMetasKpi(10, 20);

    expect(metas[0].valor_objetivo).toBe('95');

    expect(KpiMeta.findAll)
      .toHaveBeenCalledTimes(1);
  });
});
