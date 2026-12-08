// tests/motor-formulas-kpi.test.ts

import { describe, expect, it } from 'vitest';

import {
  evaluarFormulaKpi,
  ErrorFormulaKpi,
} from '../src/services/motorFormulasKpi.service';

describe('Motor de fórmulas PRISMA KPIs', () => {

  it('realiza sumas', () => {
    expect(evaluarFormulaKpi('10 + 5', {})).toBe(15);
  });

  it('realiza restas', () => {
    expect(evaluarFormulaKpi('10 - 3', {})).toBe(7);
  });

  it('realiza multiplicaciones', () => {
    expect(evaluarFormulaKpi('5 * 4', {})).toBe(20);
  });

  it('realiza divisiones', () => {
    expect(evaluarFormulaKpi('20 / 4', {})).toBe(5);
  });

  it('respeta la prioridad de operaciones', () => {
    expect(evaluarFormulaKpi('2 + 3 * 4', {})).toBe(14);
  });

  it('respeta los paréntesis', () => {
    expect(evaluarFormulaKpi('(2 + 3) * 4', {})).toBe(20);
  });

  it('permite números decimales', () => {
    expect(evaluarFormulaKpi('2.5 * 4', {})).toBe(10);
  });

  it('permite valores negativos', () => {
    expect(evaluarFormulaKpi('-5 + 10', {})).toBe(5);
  });

  it('calcula porcentajes utilizando variables', () => {
    const resultado = evaluarFormulaKpi(
      '(REALIZADAS / PROGRAMADAS) * 100',
      {
        REALIZADAS: 85,
        PROGRAMADAS: 100,
      }
    );

    expect(resultado).toBe(85);
  });

  it('rechaza divisiones por cero', () => {
    expect(() =>
      evaluarFormulaKpi('10 / 0', {})
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza variables inexistentes', () => {
    expect(() =>
      evaluarFormulaKpi('REALIZADAS + PROGRAMADAS', {
        REALIZADAS: 10,
      })
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza valores no numéricos', () => {
    expect(() =>
      evaluarFormulaKpi('REALIZADAS + 1', {
        REALIZADAS: 'incorrecto' as unknown as number,
      })
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza expresiones JavaScript', () => {
    expect(() =>
      evaluarFormulaKpi('process.exit(1)', {})
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza llamadas a funciones', () => {
    expect(() =>
      evaluarFormulaKpi('SUMA(10,20)', {})
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza fórmulas incompletas', () => {
    expect(() =>
      evaluarFormulaKpi('10 +', {})
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza paréntesis desbalanceados', () => {
    expect(() =>
      evaluarFormulaKpi('(10 + 5', {})
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza fórmulas demasiado largas', () => {
    const formula = '1+'.repeat(600) + '1';

    expect(() =>
      evaluarFormulaKpi(formula, {})
    ).toThrow(ErrorFormulaKpi);
  });

  it('rechaza resultados numéricos no finitos', () => {
    expect(() =>
      evaluarFormulaKpi(
        'GRANDE * GRANDE',
        { GRANDE: 1e308 }
      )
    ).toThrow(ErrorFormulaKpi);
  });

});
