import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/models', () => ({
  Empresa: { findByPk: vi.fn() },
  KpiDefinicion: { findOne: vi.fn() },
  KpiPeriodo: { findAndCountAll: vi.fn() },
}));

vi.mock('../src/services/asignacionDocumental.service', () => ({
  obtenerEmpresaAdministrador: vi.fn(),
}));

import {
  Empresa,
  KpiDefinicion,
  KpiPeriodo,
} from '../src/models';

import {
  obtenerEmpresaAdministrador,
} from '../src/services/asignacionDocumental.service';

import {
  consultarHistorialKpi,
} from '../src/services/kpiHistorial.service';

describe('Seguridad - historial KPI multiempresa', () => {
  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(obtenerEmpresaAdministrador)
      .mockResolvedValue(5);

    vi.mocked(Empresa.findByPk).mockResolvedValue({
      get: vi.fn().mockReturnValue(true),
    } as any);

    vi.mocked(KpiDefinicion.findOne).mockResolvedValue({
      id: 20,
      nombre: 'Cumplimiento',
      unidad: 'porcentaje',
      periodicidad: 'mensual',
    } as any);

    vi.mocked(KpiPeriodo.findAndCountAll).mockResolvedValue({
      count: 1,
      rows: [{
        id: 30,
        kpi_id: 20,
        periodo_inicio: '2026-11-01',
        periodo_fin: '2026-11-30',
        resultado: 90,
        estado: 'calculado',
        formula_utilizada: '(REALIZADAS / PROGRAMADAS) * 100',
        version_formula: 2,
        fecha_calculo: new Date(),
        fecha_creacion: new Date(),
      }],
    } as any);
  });

  it('consulta historial propio con fórmula histórica', async () => {
    const historial = await consultarHistorialKpi(10, 20);

    expect(historial.total).toBe(1);
    expect(historial.periodos[0].resultado).toBe(90);
    expect(historial.periodos[0].version_formula).toBe(2);

    expect(KpiDefinicion.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 20,
          empresa_id: 5,
          activo: true,
        },
      })
    );
  });

  it('usa paginación limitada y orden cronológico', async () => {
    await consultarHistorialKpi(10, 20, {
      pagina: '2',
      limite: '10',
    });

    expect(KpiPeriodo.findAndCountAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { kpi_id: 20 },
        limit: 10,
        offset: 10,
        order: [
          ['periodo_inicio', 'DESC'],
          ['id', 'DESC'],
        ],
      })
    );
  });

  it('rechaza identidad inválida', async () => {
    await expect(
      consultarHistorialKpi(-1, 20)
    ).rejects.toMatchObject({ estadoHttp: 401 });
  });

  it('rechaza KPI inválido', async () => {
    await expect(
      consultarHistorialKpi(10, -1)
    ).rejects.toMatchObject({ estadoHttp: 400 });
  });

  it('rechaza parámetros de paginación inválidos', async () => {
    for (const opciones of [
      { pagina: '0' },
      { pagina: '-1' },
      { pagina: '1.5' },
      { limite: '101' },
      { limite: ['10'] },
    ]) {
      await expect(
        consultarHistorialKpi(10, 20, opciones)
      ).rejects.toMatchObject({ estadoHttp: 400 });
    }
  });

  it('rechaza empresa inactiva', async () => {
    vi.mocked(Empresa.findByPk).mockResolvedValue({
      get: vi.fn().mockReturnValue(false),
    } as any);

    await expect(
      consultarHistorialKpi(10, 20)
    ).rejects.toMatchObject({ estadoHttp: 403 });
  });

  it('oculta un KPI de otra empresa', async () => {
    vi.mocked(KpiDefinicion.findOne).mockResolvedValue(null);

    await expect(
      consultarHistorialKpi(10, 20)
    ).rejects.toMatchObject({ estadoHttp: 404 });

    expect(KpiPeriodo.findAndCountAll).not.toHaveBeenCalled();
  });

  it('propaga denegación de autorización', async () => {
    vi.mocked(obtenerEmpresaAdministrador)
      .mockRejectedValue(new Error('Acceso denegado'));

    await expect(
      consultarHistorialKpi(10, 20)
    ).rejects.toThrow('Acceso denegado');
  });
});
