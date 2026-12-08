// tests/seguridad-consulta-kpis-multiempresa.test.ts

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('../src/models', () => ({
  Empresa: {
    findByPk: vi.fn(),
  },
  KpiDefinicion: {
    findAll: vi.fn(),
  },
}));

vi.mock('../src/services/asignacionDocumental.service', () => ({
  obtenerEmpresaAdministrador: vi.fn(),
}));

import {
  Empresa,
  KpiDefinicion,
} from '../src/models';

import {
  obtenerEmpresaAdministrador,
} from '../src/services/asignacionDocumental.service';

import {
  listarKpiDefiniciones,
  ErrorKpiDefinicion,
} from '../src/services/kpiDefiniciones.service';

describe('Seguridad multiempresa - consulta de PRISMA KPIs', () => {
  const administradorId = 10;
  const empresaId = 20;

  beforeEach(() => {
    vi.resetAllMocks();

    vi.mocked(obtenerEmpresaAdministrador)
      .mockResolvedValue(empresaId);

    vi.mocked(Empresa.findByPk).mockResolvedValue({
      id: empresaId,
      get: vi.fn().mockReturnValue(true),
    } as any);

    vi.mocked(KpiDefinicion.findAll).mockResolvedValue([
      {
        id: 100,
        empresa_id: empresaId,
        nombre: 'Cumplimiento de mantenimiento',
      },
    ] as any);
  });

  it('consulta exclusivamente los KPIs de la empresa autorizada', async () => {
    const resultado = await listarKpiDefiniciones(
      administradorId
    );

    expect(resultado).toHaveLength(1);

    expect(obtenerEmpresaAdministrador)
      .toHaveBeenCalledWith(administradorId);

    expect(KpiDefinicion.findAll).toHaveBeenCalledWith({
      where: {
        empresa_id: empresaId,
      },
      order: [
        ['fecha_creacion', 'DESC'],
        ['id', 'DESC'],
      ],
    });
  });

  it('devuelve una lista vacía cuando no existen indicadores', async () => {
    vi.mocked(KpiDefinicion.findAll).mockResolvedValue([]);

    const resultado = await listarKpiDefiniciones(
      administradorId
    );

    expect(resultado).toEqual([]);
  });

  it('rechaza identificadores de administrador inválidos', async () => {
    await expect(
      listarKpiDefiniciones(-1)
    ).rejects.toBeInstanceOf(ErrorKpiDefinicion);

    expect(obtenerEmpresaAdministrador).not.toHaveBeenCalled();
    expect(KpiDefinicion.findAll).not.toHaveBeenCalled();
  });

  it('rechaza administradores sin autorización empresarial', async () => {
    vi.mocked(obtenerEmpresaAdministrador).mockRejectedValue(
      new Error('Administrador sin autorización')
    );

    await expect(
      listarKpiDefiniciones(administradorId)
    ).rejects.toThrow('Administrador sin autorización');

    expect(KpiDefinicion.findAll).not.toHaveBeenCalled();
  });

  it('rechaza empresas inactivas', async () => {
    vi.mocked(Empresa.findByPk).mockResolvedValue({
      id: empresaId,
      get: vi.fn().mockReturnValue(false),
    } as any);

    await expect(
      listarKpiDefiniciones(administradorId)
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });

    expect(KpiDefinicion.findAll).not.toHaveBeenCalled();
  });

  it('no consulta indicadores cuando la empresa no existe', async () => {
    vi.mocked(Empresa.findByPk).mockResolvedValue(null);

    await expect(
      listarKpiDefiniciones(administradorId)
    ).rejects.toMatchObject({
      estadoHttp: 403,
    });

    expect(KpiDefinicion.findAll).not.toHaveBeenCalled();
  });
});
