// tests/seguridad-metas-kpi.test.ts

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/models', () => ({
  Empresa: { findByPk: vi.fn() },
  KpiDefinicion: { findOne: vi.fn() },
  KpiPeriodo: { findOne: vi.fn() },
  KpiMeta: {
    findOne: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
  },
  sequelize: { transaction: vi.fn() },
}));

vi.mock('../src/services/asignacionDocumental.service', () => ({
  obtenerEmpresaAdministrador: vi.fn(),
}));

import {
  Empresa,
  KpiDefinicion,
  KpiPeriodo,
  KpiMeta,
  sequelize,
} from '../src/models';

import {
  obtenerEmpresaAdministrador,
} from '../src/services/asignacionDocumental.service';

import {
  crearMetaKpi,
  consultarCumplimientoKpi,
} from '../src/services/kpiMetas.service';

describe('Seguridad multiempresa - metas KPI', () => {
  const tx = { LOCK: { UPDATE: 'UPDATE' } };

  const entrada = {
    valor_objetivo: '95.000000',
    criterio: 'mayor_igual',
    fecha_inicio: '2026-01-01',
    fecha_fin: '2026-12-31',
  };

  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(sequelize.transaction).mockImplementation(
      (async (callback: any) => callback(tx)) as any
    );

    vi.mocked(obtenerEmpresaAdministrador).mockResolvedValue(5);

    vi.mocked(Empresa.findByPk).mockResolvedValue({
      get: vi.fn().mockReturnValue(true),
    } as any);

    vi.mocked(KpiDefinicion.findOne).mockResolvedValue({
      id: 20,
      empresa_id: 5,
    } as any);

    vi.mocked(KpiMeta.findOne).mockResolvedValue(null);

    vi.mocked(KpiMeta.create).mockImplementation(
      (async (datos: any) => ({
        id: 100,
        ...datos,
      })) as any
    );

    vi.mocked(KpiPeriodo.findOne).mockResolvedValue({
      id: 30,
      kpi_id: 20,
      periodo_inicio: '2026-11-01',
      periodo_fin: '2026-11-30',
      estado: 'calculado',
      resultado: 90,
      version_formula: 2,
    } as any);

    vi.mocked(KpiMeta.findAll).mockResolvedValue([
      {
        id: 100,
        valor_objetivo: '95.000000',
        criterio: 'mayor_igual',
      },
    ] as any);
  });

  it('crea una meta para un KPI propio', async () => {
    const meta = await crearMetaKpi(10, 20, entrada);

    expect(meta.valor_objetivo).toBe('95.000000');

    expect(KpiDefinicion.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 20,
          empresa_id: 5,
          activo: true,
        },
        lock: 'UPDATE',
      })
    );

    expect(KpiMeta.create).toHaveBeenCalledWith(
      expect.objectContaining({
        kpi_id: 20,
        criterio: 'mayor_igual',
      }),
      { transaction: tx }
    );
  });

  it('rechaza un KPI ajeno', async () => {
    vi.mocked(KpiDefinicion.findOne).mockResolvedValue(null);

    await expect(
      crearMetaKpi(10, 20, entrada)
    ).rejects.toMatchObject({ estadoHttp: 404 });
  });

  it('rechaza empresas inactivas', async () => {
    vi.mocked(Empresa.findByPk).mockResolvedValue({
      get: vi.fn().mockReturnValue(false),
    } as any);

    await expect(
      crearMetaKpi(10, 20, entrada)
    ).rejects.toMatchObject({ estadoHttp: 403 });
  });

  it('rechaza identificadores inválidos', async () => {
    await expect(
      crearMetaKpi(-1, 20, entrada)
    ).rejects.toMatchObject({ estadoHttp: 401 });

    await expect(
      crearMetaKpi(10, -1, entrada)
    ).rejects.toMatchObject({ estadoHttp: 400 });
  });

  it('rechaza campos internos del cliente', async () => {
    await expect(
      crearMetaKpi(10, 20, {
        ...entrada,
        empresa_id: 999,
      })
    ).rejects.toMatchObject({ estadoHttp: 400 });
  });

  it('rechaza objetivos numéricos inválidos', async () => {
    for (const valor of [
      95,
      '1e3',
      '95.1234567',
      '100000000000000',
    ]) {
      await expect(
        crearMetaKpi(10, 20, {
          ...entrada,
          valor_objetivo: valor,
        })
      ).rejects.toMatchObject({ estadoHttp: 400 });
    }
  });

  it('rechaza fechas inválidas e invertidas', async () => {
    for (const fechas of [
      {
        fecha_inicio: '2026-02-30',
        fecha_fin: '2026-12-31',
      },
      {
        fecha_inicio: '2026-12-31',
        fecha_fin: '2026-01-01',
      },
    ]) {
      await expect(
        crearMetaKpi(10, 20, {
          ...entrada,
          ...fechas,
        })
      ).rejects.toMatchObject({ estadoHttp: 400 });
    }
  });

  it('rechaza criterios desconocidos', async () => {
    await expect(
      crearMetaKpi(10, 20, {
        ...entrada,
        criterio: 'siempre',
      })
    ).rejects.toMatchObject({ estadoHttp: 400 });
  });

  it('impide vigencias superpuestas', async () => {
    vi.mocked(KpiMeta.findOne).mockResolvedValue({
      id: 100,
    } as any);

    await expect(
      crearMetaKpi(10, 20, entrada)
    ).rejects.toMatchObject({ estadoHttp: 409 });

    expect(KpiMeta.create).not.toHaveBeenCalled();
  });

  it('permite metas de vigencia abierta', async () => {
    const meta = await crearMetaKpi(10, 20, {
      valor_objetivo: '5',
      criterio: 'menor_igual',
      fecha_inicio: '2027-01-01',
      fecha_fin: null,
    });

    expect(meta.fecha_fin).toBeNull();
    expect(meta.criterio).toBe('menor_igual');
  });

  it('evalúa meta mayor o igual', async () => {
    const evaluacion = await consultarCumplimientoKpi(
      10, 20, 30
    );

    expect(evaluacion.cumple).toBe(false);
    expect(evaluacion.brecha).toBe(-5);
    expect(evaluacion.version_formula).toBe(2);
  });

  it('evalúa meta menor o igual', async () => {
    vi.mocked(KpiMeta.findAll).mockResolvedValue([
      {
        id: 101,
        valor_objetivo: '95',
        criterio: 'menor_igual',
      },
    ] as any);

    const evaluacion = await consultarCumplimientoKpi(
      10, 20, 30
    );

    expect(evaluacion.cumple).toBe(true);
  });

  it('evalúa meta igual', async () => {
    vi.mocked(KpiMeta.findAll).mockResolvedValue([
      {
        id: 102,
        valor_objetivo: '90',
        criterio: 'igual',
      },
    ] as any);

    const evaluacion = await consultarCumplimientoKpi(
      10, 20, 30
    );

    expect(evaluacion.cumple).toBe(true);
  });

  it('rechaza períodos sin resultado calculado', async () => {
    vi.mocked(KpiPeriodo.findOne).mockResolvedValue({
      estado: 'borrador',
      resultado: null,
    } as any);

    await expect(
      consultarCumplimientoKpi(10, 20, 30)
    ).rejects.toMatchObject({ estadoHttp: 409 });
  });

  it('rechaza períodos sin meta única vigente', async () => {
    vi.mocked(KpiMeta.findAll).mockResolvedValue([]);

    await expect(
      consultarCumplimientoKpi(10, 20, 30)
    ).rejects.toMatchObject({ estadoHttp: 409 });
  });
});
