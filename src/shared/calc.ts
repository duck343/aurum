export interface CalcResult {
  value: number;
  text: string;
  unit: string | null;
}

type Token = { kind: 'num'; value: number } | { kind: 'op'; value: string } | { kind: 'name'; value: string };

const FUNCTIONS: Record<string, (x: number) => number> = {
  sqrt: Math.sqrt,
  wurzel: Math.sqrt,
  abs: Math.abs,
  ln: Math.log,
  log: Math.log10,
  sin: (x) => Math.sin((x * Math.PI) / 180),
  cos: (x) => Math.cos((x * Math.PI) / 180),
  tan: (x) => Math.tan((x * Math.PI) / 180),
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const char = text[i]!;
    if (/\s/.test(char)) {
      i++;
      continue;
    }
    const number = /^(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?/i.exec(text.slice(i));
    if (number) {
      tokens.push({ kind: 'num', value: Number(number[0].replace(',', '.')) });
      i += number[0].length;
      continue;
    }
    const name = /^[a-zäöü]+/i.exec(text.slice(i));
    if (name) {
      tokens.push({ kind: 'name', value: name[0].toLowerCase() });
      i += name[0].length;
      continue;
    }
    if ('+-*/^%()×÷:'.includes(char)) {
      tokens.push({ kind: 'op', value: char === '×' ? '*' : char === '÷' || char === ':' ? '/' : char });
      i++;
      continue;
    }
    return null;
  }
  return tokens;
}

function evaluate(tokens: Token[]): number | null {
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (value: string) => peek()?.kind === 'op' && peek()!.value === value;
  const expression = (): number => {
    let left = term();
    while (isOp('+') || isOp('-')) {
      const op = (tokens[pos++] as { value: string }).value;
      const right = term();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const term = (): number => {
    let left = unary();
    for (;;) {
      if (isOp('*') || isOp('/')) {
        const op = (tokens[pos++] as { value: string }).value;
        const right = unary();
        left = op === '*' ? left * right : left / right;
      } else if (peek()?.kind === 'op' && peek()!.value === '(' || peek()?.kind === 'name') {
        left *= unary();
      } else {
        return left;
      }
    }
  };
  const unary = (): number => {
    if (isOp('-')) {
      pos++;
      return -unary();
    }
    if (isOp('+')) {
      pos++;
      return unary();
    }
    return power();
  };
  const power = (): number => {
    let base = postfix();
    if (isOp('^')) {
      pos++;
      base = base ** unary();
    }
    return base;
  };
  const postfix = (): number => {
    let value = primary();
    while (isOp('%')) {
      pos++;
      value /= 100;
    }
    return value;
  };
  const primary = (): number => {
    const token = tokens[pos++];
    if (!token) throw new Error('end');
    if (token.kind === 'num') return token.value;
    if (token.kind === 'op' && token.value === '(') {
      const value = expression();
      if (!isOp(')')) throw new Error('paren');
      pos++;
      return value;
    }
    if (token.kind === 'name') {
      if (token.value in CONSTANTS) return CONSTANTS[token.value]!;
      const fn = FUNCTIONS[token.value];
      if (fn) return fn(primary());
    }
    throw new Error('token');
  };
  try {
    const value = expression();
    return pos === tokens.length ? value : null;
  } catch {
    return null;
  }
}

interface UnitDef {
  kind: string;
  factor: number;
  offset?: number;
  label: string;
}

const UNITS: Record<string, UnitDef> = {};
function unit(kind: string, factor: number, label: string, names: string[], offset?: number): void {
  for (const name of names) UNITS[name] = { kind, factor, label, offset };
}
unit('length', 1, 'm', ['m', 'meter', 'metre', 'meters']);
unit('length', 1000, 'km', ['km', 'kilometer', 'kilometers', 'kilometre']);
unit('length', 0.01, 'cm', ['cm', 'zentimeter', 'centimeter']);
unit('length', 0.001, 'mm', ['mm', 'millimeter']);
unit('length', 1609.344, 'mi', ['mi', 'meile', 'meilen', 'mile', 'miles']);
unit('length', 0.3048, 'ft', ['ft', 'fuss', 'fuß', 'feet', 'foot']);
unit('length', 0.0254, 'in', ['in', 'zoll', 'inch', 'inches']);
unit('length', 0.9144, 'yd', ['yd', 'yard', 'yards']);
unit('mass', 1, 'kg', ['kg', 'kilogramm', 'kilogram']);
unit('mass', 0.001, 'g', ['g', 'gramm', 'gram']);
unit('mass', 0.45359237, 'lb', ['lb', 'lbs', 'pfund', 'pound', 'pounds']);
unit('mass', 0.028349523125, 'oz', ['oz', 'unze', 'ounce', 'ounces']);
unit('mass', 1000, 't', ['t', 'tonne', 'tonnen', 'ton']);
unit('volume', 1, 'l', ['l', 'liter', 'litre', 'liters']);
unit('volume', 0.001, 'ml', ['ml', 'milliliter']);
unit('volume', 3.785411784, 'gal', ['gal', 'gallone', 'gallon', 'gallons']);
unit('volume', 0.2365882365, 'cup', ['cup', 'cups', 'tasse', 'tassen']);
unit('speed', 1, 'km/h', ['kmh', 'km/h']);
unit('speed', 1.609344, 'mph', ['mph']);
unit('speed', 3.6, 'm/s', ['m/s', 'ms']);
unit('speed', 1.852, 'kn', ['kn', 'knoten', 'knots']);
unit('temp', 1, '°C', ['c', '°c', 'celsius', 'grad']);
unit('temp', 5 / 9, '°F', ['f', '°f', 'fahrenheit'], -32);
unit('temp', 1, 'K', ['k', 'kelvin'], -273.15);
unit('data', 1, 'B', ['b', 'byte', 'bytes']);
unit('data', 1e3, 'KB', ['kb']);
unit('data', 1e6, 'MB', ['mb']);
unit('data', 1e9, 'GB', ['gb']);
unit('data', 1e12, 'TB', ['tb']);
unit('data', 1024 ** 2, 'MiB', ['mib']);
unit('data', 1024 ** 3, 'GiB', ['gib']);
unit('time', 1, 's', ['s', 'sek', 'sekunden', 'sec', 'seconds']);
unit('time', 60, 'min', ['min', 'minuten', 'minutes']);
unit('time', 3600, 'h', ['h', 'std', 'stunden', 'hours']);
unit('time', 86400, 'd', ['d', 'tag', 'tage', 'days']);

function toBase(value: number, def: UnitDef): number {
  return def.offset === undefined ? value * def.factor : (value + def.offset) * def.factor;
}

function fromBase(value: number, def: UnitDef): number {
  return def.offset === undefined ? value / def.factor : value / def.factor - def.offset;
}

export function formatNumber(value: number, locale: string, digits = 8): string {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e15 || abs < 1e-6)) return value.toExponential(6).replace(/\.?0+e/, 'e');
  return new Intl.NumberFormat(locale, { maximumFractionDigits: abs >= 1000 ? 2 : digits, useGrouping: abs >= 10000 }).format(value);
}

function convert(text: string, locale: string): CalcResult | null {
  const match = /^(.+?)\s*([a-zäöü°/]+)\s+(?:in|nach|zu|to|=|→|->)\s+([a-zäöü°/]+)$/i.exec(text.trim());
  if (!match) return null;
  const from = UNITS[match[2]!.toLowerCase()];
  const to = UNITS[match[3]!.toLowerCase()];
  if (!from || !to || from.kind !== to.kind) return null;
  const tokens = tokenize(match[1]!);
  const amount = tokens && tokens.length ? evaluate(tokens) : null;
  if (amount === null || !Number.isFinite(amount)) return null;
  const value = fromBase(toBase(amount, from), to);
  return { value, text: `${formatNumber(value, locale, 4)} ${to.label}`, unit: to.label };
}

export function calculate(input: string, locale = 'de-DE'): CalcResult | null {
  const text = input.trim().replace(/^=\s*/, '');
  if (text.length < 2 || text.length > 200) return null;
  const converted = convert(text, locale);
  if (converted) return converted;
  if (!/[+\-*/^%×÷(]|\b(?:sqrt|wurzel|sin|cos|tan|ln|log|abs|pi)\b/i.test(text)) return null;
  if (/^[+-]?\d+(?:[.,]\d+)?$/.test(text)) return null;
  const tokens = tokenize(text);
  if (!tokens || tokens.length < 2 || !tokens.some((token) => token.kind === 'num' || (token.kind === 'name' && token.value in CONSTANTS))) return null;
  if (tokens.some((token) => token.kind === 'name' && !(token.value in CONSTANTS) && !(token.value in FUNCTIONS))) return null;
  const value = evaluate(tokens);
  if (value === null || !Number.isFinite(value)) return null;
  return { value, text: formatNumber(value, locale), unit: null };
}
