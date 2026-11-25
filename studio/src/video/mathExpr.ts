// Safe math expression parser/evaluator for graph functions (no eval / Function).
// Grammar:
//   expr    := term (('+'|'-') term)*
//   term    := unary (('*'|'/') unary | implicit-unary)*
//   unary   := ('-'|'+') unary | power
//   power   := call ('^' unary)?            (right associative, binds tighter than unary minus on the left: -x^2 = -(x^2))
//   call    := NAME '(' expr ')' | NAME call | primary
//   primary := NUMBER | 'x' | 'pi' | 'e' | '(' expr ')' | '|' expr '|'
// Implicit multiplication: 2x, 3(x+1), 2sin(x), (x+1)(x-1), x pi.

type Node =
  | { k: 'num'; v: number }
  | { k: 'x' }
  | { k: 'neg'; a: Node }
  | { k: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: Node; b: Node }
  | { k: 'fn'; f: (v: number) => number; a: Node };

const FUNCS: Record<string, (v: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  sqrt: (v) => (v < 0 ? NaN : Math.sqrt(v)),
  cbrt: Math.cbrt,
  abs: Math.abs,
  ln: (v) => (v <= 0 ? NaN : Math.log(v)),
  log: (v) => (v <= 0 ? NaN : Math.log10(v)),
  exp: Math.exp,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
  sec: (v) => 1 / Math.cos(v),
  csc: (v) => 1 / Math.sin(v),
  cot: (v) => 1 / Math.tan(v),
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: Math.PI * 2 };

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

function tokenize(src: string): Tok[] {
  const s = src
    .replace(/\*\*/g, '^')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/[−–]/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√/g, 'sqrt');
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      if (j < s.length && /[eE]/.test(s[j]) && /[0-9+-]/.test(s[j + 1] ?? '') && (/[0-9]/.test(s[j + 1]) || /[0-9]/.test(s[j + 2] ?? ''))) {
        j++;
        if (s[j] === '+' || s[j] === '-') j++;
        while (j < s.length && /[0-9]/.test(s[j])) j++;
      }
      const v = Number(s.slice(i, j));
      if (!Number.isFinite(v)) throw new Error(`bad number "${s.slice(i, j)}"`);
      out.push({ t: 'num', v });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(c)) {
      let j = i;
      while (j < s.length && /[a-zA-Z_0-9]/.test(s[j])) j++;
      const word = s.slice(i, j).toLowerCase();
      // split words like "xsin" / "2pix" into known names
      let k = 0;
      while (k < word.length) {
        const names = [...Object.keys(FUNCS), ...Object.keys(CONSTS), 'x'].sort((a, b) => b.length - a.length);
        const hit = names.find((n) => word.startsWith(n, k));
        if (hit) {
          out.push({ t: 'id', v: hit });
          k += hit.length;
        } else if (/[0-9]/.test(word[k])) {
          let m = k;
          while (m < word.length && /[0-9]/.test(word[m])) m++;
          out.push({ t: 'num', v: Number(word.slice(k, m)) });
          k = m;
        } else {
          throw new Error(`unknown name "${word.slice(k)}"`);
        }
      }
      i = j;
      continue;
    }
    if ('+-*/^()|,'.includes(c)) {
      out.push({ t: 'op', v: c === '[' ? '(' : c });
      i++;
      continue;
    }
    if (c === '[' || c === '{') {
      out.push({ t: 'op', v: '(' });
      i++;
      continue;
    }
    if (c === ']' || c === '}') {
      out.push({ t: 'op', v: ')' });
      i++;
      continue;
    }
    throw new Error(`unexpected character "${c}"`);
  }
  return out;
}

function parse(tokens: Tok[]): Node {
  let pos = 0;
  let absDepth = 0;
  const peek = () => tokens[pos];
  const isOp = (v: string) => {
    const t = tokens[pos];
    return !!t && t.t === 'op' && t.v === v;
  };
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`expected "${v}"`);
    pos++;
  };

  const startsPrimary = (): boolean => {
    const t = peek();
    if (!t) return false;
    if (t.t === 'num' || t.t === 'id') return true;
    if (t.t === 'op' && t.v === '(') return true;
    if (t.t === 'op' && t.v === '|' && absDepth === 0) return true;
    return false;
  };

  const expr = (): Node => {
    let a = term();
    while (isOp('+') || isOp('-')) {
      const op = (tokens[pos++] as { v: string }).v as '+' | '-';
      a = { k: 'bin', op, a, b: term() };
    }
    return a;
  };
  const term = (): Node => {
    let a = unary();
    for (;;) {
      if (isOp('*') || isOp('/')) {
        const op = (tokens[pos++] as { v: string }).v as '*' | '/';
        a = { k: 'bin', op, a, b: unary() };
      } else if (startsPrimary()) {
        a = { k: 'bin', op: '*', a, b: power() };
      } else break;
    }
    return a;
  };
  const unary = (): Node => {
    if (isOp('-')) {
      pos++;
      return { k: 'neg', a: unary() };
    }
    if (isOp('+')) {
      pos++;
      return unary();
    }
    return power();
  };
  const power = (): Node => {
    const base = call();
    if (isOp('^')) {
      pos++;
      return { k: 'bin', op: '^', a: base, b: unary() };
    }
    return base;
  };
  const call = (): Node => {
    const t = peek();
    if (t && t.t === 'id' && FUNCS[t.v]) {
      pos++;
      const f = FUNCS[t.v];
      // sin^2(x) style power on function
      let exponent: Node | null = null;
      if (isOp('^')) {
        pos++;
        exponent = primary();
      }
      let arg: Node;
      if (isOp('(')) {
        pos++;
        arg = expr();
        expect(')');
      } else {
        // sin x, sin 2x  -> argument is the following implicit product (no + / -)
        arg = power();
        for (;;) {
          const nx = peek();
          if (!startsPrimary() || (nx && nx.t === 'id' && FUNCS[nx.v])) break;
          arg = { k: 'bin', op: '*', a: arg, b: power() };
        }
      }
      const node: Node = { k: 'fn', f, a: arg };
      return exponent ? { k: 'bin', op: '^', a: node, b: exponent } : node;
    }
    return primary();
  };
  const primary = (): Node => {
    const t = peek();
    if (!t) throw new Error('unexpected end of expression');
    if (t.t === 'num') {
      pos++;
      return { k: 'num', v: t.v };
    }
    if (t.t === 'id') {
      pos++;
      if (t.v === 'x') return { k: 'x' };
      if (t.v in CONSTS) return { k: 'num', v: CONSTS[t.v] };
      if (FUNCS[t.v]) {
        pos--;
        return call();
      }
      throw new Error(`unknown name "${t.v}"`);
    }
    if (t.v === '(') {
      pos++;
      const e = expr();
      expect(')');
      return e;
    }
    if (t.v === '|') {
      pos++;
      absDepth++;
      const e = expr();
      absDepth--;
      expect('|');
      return { k: 'fn', f: Math.abs, a: e };
    }
    throw new Error(`unexpected "${t.v}"`);
  };

  const root = expr();
  if (pos < tokens.length) throw new Error(`unexpected "${(tokens[pos] as { v: unknown }).v}"`);
  return root;
}

function evaluate(n: Node, x: number): number {
  switch (n.k) {
    case 'num':
      return n.v;
    case 'x':
      return x;
    case 'neg':
      return -evaluate(n.a, x);
    case 'fn':
      return n.f(evaluate(n.a, x));
    case 'bin': {
      const a = evaluate(n.a, x);
      const b = evaluate(n.b, x);
      switch (n.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return b === 0 ? NaN : a / b;
        case '^': {
          if (a < 0 && !Number.isInteger(b)) {
            // odd roots of negatives, e.g. x^(1/3)
            const inv = 1 / b;
            if (Number.isInteger(Math.round(inv)) && Math.abs(inv - Math.round(inv)) < 1e-9 && Math.round(inv) % 2 !== 0) {
              return -Math.pow(-a, b);
            }
            return NaN;
          }
          return Math.pow(a, b);
        }
      }
    }
  }
  return NaN;
}

export interface CompiledExpr {
  (x: number): number;
  error: string | null;
  source: string;
}

const compiled = new Map<string, CompiledExpr>();

/** Compiles an expression in `x` once (cached). Invalid expressions return NaN and carry `error`. */
export function compileExpr(source: string): CompiledExpr {
  const hit = compiled.get(source);
  if (hit) return hit;
  let fn: CompiledExpr;
  try {
    let src = source.trim();
    // accept "y = ..." / "f(x) = ..."
    const eq = src.indexOf('=');
    if (eq >= 0) src = src.slice(eq + 1);
    const tree = parse(tokenize(src));
    fn = Object.assign(
      (x: number) => {
        const v = evaluate(tree, x);
        return Number.isFinite(v) ? v : NaN;
      },
      { error: null, source },
    );
  } catch (err) {
    fn = Object.assign((_x: number) => NaN, { error: err instanceof Error ? err.message : String(err), source });
  }
  compiled.set(source, fn);
  return fn;
}

/** One-off evaluation helper. */
export function evalExpr(source: string, x: number): number {
  return compileExpr(source)(x);
}
