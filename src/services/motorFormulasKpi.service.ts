// src/services/motorFormulasKpi.service.ts

/**
 * Motor matemático seguro de PRISMA KPIs.
 *
 * Admite:
 * - Suma, resta, multiplicación y división.
 * - Paréntesis.
 * - Signos positivos y negativos.
 * - Variables personalizadas.
 *
 * La validación sintáctica no necesita valores.
 * No utiliza eval() ni ejecución dinámica.
 */

export class ErrorFormulaKpi extends Error {
  constructor(
    public readonly estadoHttp: number,
    mensaje: string
  ) {
    super(mensaje);
    this.name = 'ErrorFormulaKpi';
  }
}

type Operador = '+' | '-' | '*' | '/';

type Token =
  | { tipo: 'numero'; valor: number }
  | { tipo: 'variable'; codigo: string }
  | { tipo: 'operador'; valor: Operador }
  | { tipo: 'parentesis'; valor: '(' | ')' };

type Nodo =
  | { tipo: 'numero'; valor: number }
  | { tipo: 'variable'; codigo: string }
  | { tipo: 'unario'; operador: '+' | '-'; hijo: Nodo }
  | {
      tipo: 'binario';
      operador: Operador;
      izquierdo: Nodo;
      derecho: Nodo;
    };

const MAX_LONGITUD = 1000;
const MAX_TOKENS = 200;
const MAX_PROFUNDIDAD = 20;

const errorFormula = (mensaje: string): never => {
  throw new ErrorFormulaKpi(400, mensaje);
};

const comprobarNumero = (valor: number): number => {
  if (!Number.isFinite(valor)) {
    return errorFormula(
      'La fórmula produjo un resultado numérico inválido.'
    );
  }

  return valor;
};

const tokenizar = (formula: string): Token[] => {
  if (
    typeof formula !== 'string' ||
    !formula.trim() ||
    formula.length > MAX_LONGITUD
  ) {
    return errorFormula(
      'La fórmula está vacía o supera la longitud permitida.'
    );
  }

  const tokens: Token[] = [];
  let posicion = 0;

  while (posicion < formula.length) {
    const restante = formula.slice(posicion);

    if (/^\s/.test(restante)) {
      posicion++;
      continue;
    }

    const numero = restante.match(
      /^(?:\d+(?:\.\d+)?|\.\d+)/
    );

    if (numero) {
      tokens.push({
        tipo: 'numero',
        valor: comprobarNumero(Number(numero[0])),
      });

      posicion += numero[0].length;
    } else {
      const variable = restante.match(
        /^[A-Z][A-Z0-9_]{0,49}/
      );

      if (variable) {
        tokens.push({
          tipo: 'variable',
          codigo: variable[0],
        });

        posicion += variable[0].length;
      } else {
        const caracter = restante[0];

        if (
          caracter === '+' ||
          caracter === '-' ||
          caracter === '*' ||
          caracter === '/'
        ) {
          tokens.push({
            tipo: 'operador',
            valor: caracter,
          });
        } else if (
          caracter === '(' ||
          caracter === ')'
        ) {
          tokens.push({
            tipo: 'parentesis',
            valor: caracter,
          });
        } else {
          return errorFormula(
            `Carácter no permitido en la fórmula: ${caracter}`
          );
        }

        posicion++;
      }
    }

    if (tokens.length > MAX_TOKENS) {
      return errorFormula(
        'La fórmula supera el límite de operaciones.'
      );
    }
  }

  return tokens;
};

/**
 * Construye una representación matemática controlada.
 * No realiza cálculos durante el análisis sintáctico.
 */
const analizarFormula = (formula: string): Nodo => {
  const tokens = tokenizar(formula);
  let posicion = 0;

  const actual = (): Token | undefined =>
    tokens[posicion];

  const consumir = (): Token | undefined =>
    tokens[posicion++];

  const expresion = (profundidad: number): Nodo => {
    let nodo = termino(profundidad);

    while (true) {
      const token = actual();

      if (
        token?.tipo !== 'operador' ||
        (token.valor !== '+' && token.valor !== '-')
      ) {
        break;
      }

      consumir();

      nodo = {
        tipo: 'binario',
        operador: token.valor,
        izquierdo: nodo,
        derecho: termino(profundidad),
      };
    }

    return nodo;
  };

  const termino = (profundidad: number): Nodo => {
    let nodo = factor(profundidad);

    while (true) {
      const token = actual();

      if (
        token?.tipo !== 'operador' ||
        (token.valor !== '*' && token.valor !== '/')
      ) {
        break;
      }

      consumir();

      nodo = {
        tipo: 'binario',
        operador: token.valor,
        izquierdo: nodo,
        derecho: factor(profundidad),
      };
    }

    return nodo;
  };

  const factor = (profundidad: number): Nodo => {
    if (profundidad > MAX_PROFUNDIDAD) {
      return errorFormula(
        'La fórmula supera la profundidad permitida.'
      );
    }

    const token = consumir();

    if (!token) {
      return errorFormula('La fórmula está incompleta.');
    }

    if (token.tipo === 'numero') {
      return token;
    }

    if (token.tipo === 'variable') {
      return token;
    }

    if (
      token.tipo === 'operador' &&
      (token.valor === '+' || token.valor === '-')
    ) {
      return {
        tipo: 'unario',
        operador: token.valor,
        hijo: factor(profundidad + 1),
      };
    }

    if (
      token.tipo === 'parentesis' &&
      token.valor === '('
    ) {
      const nodo = expresion(profundidad + 1);
      const cierre = consumir();

      if (
        cierre?.tipo !== 'parentesis' ||
        cierre.valor !== ')'
      ) {
        return errorFormula(
          'Los paréntesis de la fórmula no están balanceados.'
        );
      }

      return nodo;
    }

    return errorFormula(
      'La fórmula contiene una expresión inválida.'
    );
  };

  const arbol = expresion(0);

  if (posicion !== tokens.length) {
    return errorFormula(
      'La fórmula contiene elementos inesperados.'
    );
  }

  return arbol;
};

/**
 * Valida la sintaxis y devuelve las variables utilizadas.
 *
 * No ejecuta operaciones aritméticas.
 * No necesita valores ficticios ni valores reales.
 */
export const validarSintaxisFormulaKpi = (
  formula: string
): string[] => {
  const arbol = analizarFormula(formula);
  const codigos = new Set<string>();

  const recorrer = (nodo: Nodo): void => {
    if (nodo.tipo === 'variable') {
      codigos.add(nodo.codigo);
    } else if (nodo.tipo === 'unario') {
      recorrer(nodo.hijo);
    } else if (nodo.tipo === 'binario') {
      recorrer(nodo.izquierdo);
      recorrer(nodo.derecho);
    }
  };

  recorrer(arbol);

  return [...codigos];
};

/**
 * Evalúa una fórmula usando valores numéricos reales.
 */
export const evaluarFormulaKpi = (
  formula: string,
  valores: Record<string, number>
): number => {
  if (
    typeof valores !== 'object' ||
    valores === null ||
    Array.isArray(valores)
  ) {
    return errorFormula(
      'Los valores de las variables son inválidos.'
    );
  }

  const arbol = analizarFormula(formula);

  const evaluar = (nodo: Nodo): number => {
    if (nodo.tipo === 'numero') {
      return nodo.valor;
    }

    if (nodo.tipo === 'variable') {
      if (
        !Object.prototype.hasOwnProperty.call(
          valores,
          nodo.codigo
        )
      ) {
        return errorFormula(
          `Variable no definida: ${nodo.codigo}.`
        );
      }

      const valor = valores[nodo.codigo];

      if (
        typeof valor !== 'number' ||
        !Number.isFinite(valor)
      ) {
        return errorFormula(
          `Valor inválido para la variable ${nodo.codigo}.`
        );
      }

      return valor;
    }

    if (nodo.tipo === 'unario') {
      const valor = evaluar(nodo.hijo);

      return comprobarNumero(
        nodo.operador === '-' ? -valor : valor
      );
    }

    const izquierdo = evaluar(nodo.izquierdo);
    const derecho = evaluar(nodo.derecho);

    switch (nodo.operador) {
      case '+':
        return comprobarNumero(izquierdo + derecho);

      case '-':
        return comprobarNumero(izquierdo - derecho);

      case '*':
        return comprobarNumero(izquierdo * derecho);

      case '/':
        if (derecho === 0) {
          return errorFormula(
            'No se permite dividir por cero.'
          );
        }

        return comprobarNumero(izquierdo / derecho);
    }
  };

  return comprobarNumero(evaluar(arbol));
};
