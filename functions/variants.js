// Parameterised questions: a teacher declares variables, their ranges and conditions; each
// student receives values drawn on the server and the matching answer key.
//
// Teacher text is never executed. Expressions are parsed by the small grammar below into a tree
// and evaluated over numbers only: no eval, no Function, no property access, bounded size,
// depth and exponents. Shared with the browser so the editor previews exactly what the API does.
//
// In question text and options, [[expr]] is replaced by the value; [[expr:2]] keeps 2 decimals,
// [[expr:+]] always shows the sign (for "x [[b:+]]"). Nothing else in the text is touched, so
// formulas, MathType placeholders and imported Word/PDF content stay as they are.
import { VARIANT } from './monitorConfig.js';

const FUNCTIONS = {
  sqrt: [1, Math.sqrt], abs: [1, Math.abs], sin: [1, Math.sin], cos: [1, Math.cos], tan: [1, Math.tan],
  asin: [1, Math.asin], acos: [1, Math.acos], atan: [1, Math.atan], ln: [1, Math.log], log: [1, Math.log10],
  exp: [1, Math.exp], floor: [1, Math.floor], ceil: [1, Math.ceil], sign: [1, Math.sign],
  round: [[1, 2], (x, n = 0) => { const f = 10 ** Math.max(0, Math.min(10, Math.trunc(n))); return Math.round(x * f) / f; }],
  min: [[2, 8], Math.min], max: [[2, 8], Math.max],
  gcd: [2, (a, b) => { a = Math.abs(Math.trunc(a)); b = Math.abs(Math.trunc(b)); while (b) [a, b] = [b, a % b]; return a; }],
  lcm: [2, (a, b) => { const g = FUNCTIONS.gcd[1](a, b); return g ? Math.abs(Math.trunc(a) * Math.trunc(b)) / g : 0; }],
  fact: [1, n => { if (!Number.isInteger(n) || n < 0 || n > 20) return NaN; let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }],
  comb: [2, (n, k) => (Number.isInteger(n) && Number.isInteger(k) && k >= 0 && k <= n && n <= 60
    ? Math.round(Array.from({ length: k }, (_, i) => (n - i) / (i + 1)).reduce((a, b) => a * b, 1)) : NaN)],
};
const CONSTANTS = { pi: Math.PI, e: Math.E };
export const RESERVED = new Set([...Object.keys(FUNCTIONS), ...Object.keys(CONSTANTS), 'and', 'or', 'not']);
const NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,15}$/;
export const PLACEHOLDER = /\[\[([^[\]]{1,200}?)(?::(\+)?(\d{1,2})?)?\]\]/g;

class ExpressionError extends Error {}
const bad = message => { throw new ExpressionError(message); };

function tokenize(source) {
  if (typeof source !== 'string' || !source.trim()) bad('Biểu thức trống.');
  if (source.length > VARIANT.maxExpression) bad('Biểu thức quá dài.');
  const tokens = [];
  const re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)|([a-zA-Z][a-zA-Z0-9_]*)|(<=|>=|==|!=|&&|\|\||[-+*/^%(),<>!]))/gy;
  let match, at = 0;
  while (at < source.length) {
    re.lastIndex = at;
    match = re.exec(source);
    if (!match) { if (/^\s*$/.test(source.slice(at))) break; bad('Ký tự không hợp lệ: ' + source.slice(at).trim()[0]); }
    at = re.lastIndex;
    if (match[1] !== undefined) tokens.push({ t: 'num', v: Number(match[1]) });
    else if (match[2] !== undefined) {
      const word = match[2].toLowerCase();
      if (word === 'and') tokens.push({ t: 'op', v: '&&' });
      else if (word === 'or') tokens.push({ t: 'op', v: '||' });
      else if (word === 'not') tokens.push({ t: 'op', v: '!' });
      else tokens.push({ t: 'id', v: match[2] });
    } else tokens.push({ t: 'op', v: match[3] });
    if (tokens.length > 160) bad('Biểu thức quá dài.');
  }
  return tokens;
}

const BINARY = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 8 };

/** Parse to a tree: num, var, un, bin, call. Throws with a Vietnamese message on bad input. */
export function parseExpression(source) {
  const tokens = tokenize(source);
  let i = 0;
  const peek = () => tokens[i];
  const expect = v => { if (peek()?.v !== v) bad('Thiếu "' + v + '".'); i++; };
  function primary(depth) {
    if (depth > 40) bad('Biểu thức lồng quá sâu.');
    const token = tokens[i++];
    if (!token) bad('Biểu thức chưa hoàn chỉnh.');
    if (token.t === 'num') return { t: 'num', v: token.v };
    if (token.t === 'op' && ['-', '+', '!'].includes(token.v)) return { t: 'un', op: token.v, a: binary(7, depth + 1) };
    if (token.t === 'op' && token.v === '(') { const inner = binary(0, depth + 1); expect(')'); return inner; }
    if (token.t === 'id') {
      const name = token.v.toLowerCase();
      if (peek()?.v === '(') {
        if (!FUNCTIONS[name]) bad('Hàm không được hỗ trợ: ' + token.v);
        i++;
        const args = [];
        if (peek()?.v !== ')') { do args.push(binary(0, depth + 1)); while (peek()?.v === ',' && ++i); }
        expect(')');
        const [arity] = FUNCTIONS[name];
        const [lo, hi] = Array.isArray(arity) ? arity : [arity, arity];
        if (args.length < lo || args.length > hi) bad('Số đối số của ' + name + ' không đúng.');
        return { t: 'call', f: name, args };
      }
      if (Object.hasOwn(CONSTANTS, name)) return { t: 'num', v: CONSTANTS[name] };
      return { t: 'var', n: token.v };
    }
    bad('Không hiểu "' + token.v + '".');
  }
  function binary(min, depth = 0) {
    let left = primary(depth);
    for (;;) {
      const op = peek();
      const p = op?.t === 'op' ? BINARY[op.v] : undefined;
      if (!p || p < min) return left;
      i++;
      left = { t: 'bin', op: op.v, a: left, b: binary(op.v === '^' ? p : p + 1, depth + 1) };
    }
  }
  const tree = binary(0);
  if (i !== tokens.length) bad('Thừa ký tự sau biểu thức.');
  return tree;
}

/** Variable names a tree reads. */
export function namesIn(tree, out = new Set()) {
  if (tree.t === 'var') out.add(tree.n);
  for (const child of [tree.a, tree.b, ...(tree.args || [])]) if (child) namesIn(child, out);
  return out;
}

/** Evaluate a tree over numbers. Comparisons and logic give 1 or 0. Unknown names are NaN. */
export function evaluate(tree, scope) {
  switch (tree.t) {
    case 'num': return tree.v;
    case 'var': return Object.hasOwn(scope, tree.n) ? scope[tree.n] : NaN;
    case 'un': {
      const a = evaluate(tree.a, scope);
      return tree.op === '-' ? -a : tree.op === '+' ? a : a === 0 ? 1 : 0;
    }
    case 'call': {
      const args = tree.args.map(arg => evaluate(arg, scope));
      return args.every(Number.isFinite) ? FUNCTIONS[tree.f][1](...args) : NaN;
    }
    case 'bin': {
      const a = evaluate(tree.a, scope), b = evaluate(tree.b, scope);
      switch (tree.op) {
        case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b;
        case '%': return b === 0 ? NaN : a - b * Math.floor(a / b);
        case '^': return Math.abs(b) > 100 || (a === 0 && b <= 0) ? NaN : a ** b;
        case '<': return +(a < b); case '<=': return +(a <= b); case '>': return +(a > b); case '>=': return +(a >= b);
        case '==': return +(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
        case '!=': return +!(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
        case '&&': return +(a !== 0 && b !== 0); case '||': return +(a !== 0 || b !== 0);
      }
    }
  }
  return NaN;
}

/** A value as students read it: up to `decimals` places, no trailing zeros, '.' or ',' as decimal mark. */
export function formatValue(value, { decimals = 4, signed = false, comma = false } = {}) {
  const places = Math.max(0, Math.min(VARIANT.maxDecimals, decimals));
  let text = Number(value.toFixed(places)).toString();
  if (/e/i.test(text)) text = value.toPrecision(10).replace(/\.?0+(e|$)/, '$1');
  if (text === '-0') text = '0';
  if (comma) text = text.replace('.', ',');
  return signed && value >= 0 ? '+' + text : text;
}

/** Every value a declared variable can take. */
export function domainOf(variable) {
  if (Array.isArray(variable.values)) return variable.values;
  const count = Math.floor((variable.max - variable.min) / variable.step + 1e-9) + 1;
  return { length: count, at: k => Number((variable.min + k * variable.step).toFixed(10)) };
}
const domainAt = (domain, k) => (Array.isArray(domain) ? domain[k] : domain.at(k));
const inDomain = (variable, value) => {
  const domain = domainOf(variable);
  if (Array.isArray(domain)) return domain.some(v => Math.abs(v - value) < 1e-9);
  const k = (value - variable.min) / variable.step;
  return value >= variable.min - 1e-9 && value <= variable.max + 1e-9 && Math.abs(k - Math.round(k)) < 1e-6;
};

/** Deterministic generator from a seed string (cyrb128 + sfc32), identical on server and browser. */
export function seededRandom(seed) {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  let a = h1 >>> 0, b = h2 >>> 0, c = h3 >>> 0, d = h4 >>> 0;
  return () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b | 0) + d | 0;
    d = d + 1 | 0; a = b ^ b >>> 9; b = c + (c << 3) | 0; c = c << 21 | c >>> 11; c = c + t | 0;
    return (t >>> 0) / 4294967296;
  };
}

const plain = html => String(html).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const TEXT_FIELDS = ['content', 'explanation'];

function compiled(params) {
  return {
    derived: (params.derived || []).map(d => ({ name: d.name, tree: parseExpression(d.expr) })),
    conditions: (params.conditions || []).map(parseExpression),
    answer: params.answer ? parseExpression(params.answer) : null,
    truth: Array.isArray(params.truth) ? params.truth.map(parseExpression) : null,
  };
}

/**
 * The question with these values, or null when a condition fails, a value is not finite or
 * two options read the same. `variant.values` records the draw for regrading and appeals.
 */
export function instantiate(question, values, compiledParams = compiled(question.params)) {
  const params = question.params;
  const scope = { ...values };
  for (const { name, tree } of compiledParams.derived) {
    scope[name] = evaluate(tree, scope);
    if (!Number.isFinite(scope[name])) return null;
  }
  if (!compiledParams.conditions.every(tree => { const v = evaluate(tree, scope); return Number.isFinite(v) && v !== 0; })) return null;
  let failed = false;
  const render = text => (typeof text !== 'string' ? text : text.replace(PLACEHOLDER, (_, source, sign, places) => {
    const value = evaluate(parseExpression(source), scope);
    if (!Number.isFinite(value)) { failed = true; return ''; }
    return formatValue(value, { decimals: places !== undefined ? Number(places) : params.decimals ?? 4, signed: !!sign, comma: params.comma === true });
  }));
  const out = { ...question, variant: { values: { ...values } } };
  delete out.params;
  for (const field of TEXT_FIELDS) if (typeof question[field] === 'string') out[field] = render(question[field]);
  if (Array.isArray(question.options)) {
    out.options = question.options.map(render);
    const seen = out.options.map(plain);
    if (new Set(seen).size !== seen.length) return null;
  }
  if (compiledParams.answer) {
    const value = evaluate(compiledParams.answer, scope);
    if (!Number.isFinite(value)) return null;
    out.acceptedAnswers = [formatValue(value, { decimals: params.answerDecimals ?? params.decimals ?? 6 })];
  }
  // Đúng/sai nhiều ý: each statement's truth follows the student's own values.
  if (compiledParams.truth) {
    const truth = compiledParams.truth.map(tree => evaluate(tree, scope));
    if (!truth.every(Number.isFinite)) return null;
    out.correctAnswer = truth.map(v => v !== 0);
  }
  return failed ? null : out;
}

export const defaultValues = params => Object.fromEntries(params.vars.map(v => [v.name, v.value]));

/**
 * Values drawn from `seed`, retried until every condition holds; the teacher's defaults otherwise.
 * `fixed` values (an understanding check inheriting its main question's data) replace draws for
 * variables of the same name.
 */
export function generate(question, seed, fixed = {}, avoid) {
  const compiledParams = compiled(question.params);
  const random = seededRandom(seed);
  const keep = values => Object.assign(values, pickDeclared(question.params, fixed));
  let fallback;
  for (let attempt = 0; attempt < VARIANT.maxTries; attempt++) {
    const values = {};
    for (const variable of question.params.vars) {
      const domain = domainOf(variable);
      values[variable.name] = domainAt(domain, Math.floor(random() * domain.length));
    }
    const result = instantiate(question, keep(values), compiledParams);
    if (!result) continue;
    // An equivalent follow-up should use different data when the domain permits it.
    if (!avoid || question.params.vars.some(v => values[v.name] !== avoid[v.name])) return result;
    fallback ??= result;
  }
  return fallback ?? instantiate(question, keep(defaultValues(question.params)), compiledParams)
    ?? instantiate(question, defaultValues(question.params), compiledParams);
}
const pickDeclared = (params, fixed) => Object.fromEntries(params.vars
  .filter(v => Object.hasOwn(fixed, v.name) && Number.isFinite(fixed[v.name])).map(v => [v.name, fixed[v.name]]));

/** Problems with a question's parameters, '' when it is usable. Messages are for teachers. */
export function paramsProblem(question) {
  const params = question?.params;
  if (params === undefined) return '';
  try {
    if (!params || typeof params !== 'object' || Array.isArray(params)) return 'Cấu hình tham số không hợp lệ.';
    if (!['single', 'multiple', 'multi_true_false', 'short_answer', 'essay'].includes(question.type || 'single'))
      return 'Chỉ câu một đáp án, nhiều đáp án, đúng/sai nhiều ý, trả lời ngắn dạng số và tự luận hỗ trợ tham số.';
    if (question.type === 'multi_true_false' && params.truth !== undefined &&
        (!Array.isArray(params.truth) || params.truth.length !== (question.options || []).length))
      return 'Cần một điều kiện đúng/sai cho mỗi ý.';
    if (question.type !== 'multi_true_false' && params.truth !== undefined) return 'Điều kiện đúng/sai chỉ dùng cho câu đúng/sai nhiều ý.';
    if (params.inherit !== undefined && typeof params.inherit !== 'boolean') return 'Cấu hình kế thừa dữ kiện không hợp lệ.';
    if (question.type === 'short_answer' && question.answerKind !== 'number') return 'Câu trả lời ngắn có tham số phải là dạng số.';
    if (question.type === 'short_answer' && !params.answer) return 'Cần biểu thức đáp án cho câu trả lời ngắn có tham số.';
    if (question.type !== 'short_answer' && params.answer) return 'Biểu thức đáp án chỉ dùng cho câu trả lời ngắn dạng số.';
    const vars = params.vars, derived = params.derived || [], conditions = params.conditions || [];
    if (!Array.isArray(vars) || !vars.length || vars.length > VARIANT.maxVars) return 'Cần từ 1 đến ' + VARIANT.maxVars + ' biến.';
    if (!Array.isArray(derived) || derived.length > VARIANT.maxDerived) return 'Tối đa ' + VARIANT.maxDerived + ' đại lượng tính từ biến.';
    if (!Array.isArray(conditions) || conditions.length > VARIANT.maxConditions) return 'Tối đa ' + VARIANT.maxConditions + ' điều kiện.';
    for (const key of ['decimals', 'answerDecimals']) {
      if (params[key] !== undefined && !(Number.isInteger(params[key]) && params[key] >= 0 && params[key] <= VARIANT.maxDecimals)) return 'Số chữ số thập phân phải từ 0 đến ' + VARIANT.maxDecimals + '.';
    }
    const known = new Set();
    for (const v of vars) {
      if (!v || !NAME.test(v.name || '') || RESERVED.has(v.name.toLowerCase())) return 'Tên biến không hợp lệ: ' + (v?.name || '(trống)') + '.';
      if (known.has(v.name)) return 'Tên biến bị trùng: ' + v.name + '.';
      known.add(v.name);
      const finite = x => typeof x === 'number' && Number.isFinite(x);
      if (Array.isArray(v.values)) {
        if (!v.values.length || v.values.length > VARIANT.maxDomain || !v.values.every(finite)) return 'Tập giá trị của ' + v.name + ' không hợp lệ.';
      } else if (!finite(v.min) || !finite(v.max) || !finite(v.step) || v.step <= 0 || v.max < v.min || (v.max - v.min) / v.step > VARIANT.maxDomain) {
        return 'Miền giá trị của ' + v.name + ' không hợp lệ (cần từ, đến, bước > 0).';
      }
      if (!finite(v.value) || !inDomain(v, v.value)) return 'Giá trị mặc định của ' + v.name + ' phải nằm trong miền giá trị.';
    }
    const uses = (source, label) => {
      const missing = [...namesIn(parseExpression(source))].filter(n => !known.has(n));
      if (missing.length) bad(label + ' dùng tên chưa khai báo: ' + missing.join(', ') + '.');
    };
    for (const d of derived) {
      if (!d || !NAME.test(d.name || '') || RESERVED.has(d.name.toLowerCase()) || known.has(d.name)) return 'Tên đại lượng không hợp lệ hoặc bị trùng: ' + (d?.name || '(trống)') + '.';
      uses(d.expr, 'Đại lượng ' + d.name);
      known.add(d.name);
    }
    conditions.forEach((c, i) => uses(c, 'Điều kiện ' + (i + 1)));
    if (params.answer) uses(params.answer, 'Biểu thức đáp án');
    (params.truth || []).forEach((t, i) => uses(t, 'Điều kiện của ý ' + (i + 1)));
    let placeholders = 0;
    for (const text of [question.content, question.explanation, ...(question.options || [])]) {
      for (const m of String(text ?? '').matchAll(PLACEHOLDER)) { placeholders++; uses(m[1], 'Chỗ điền [[' + m[1] + ']]'); }
    }
    if (!placeholders) return 'Chưa có chỗ điền [[biến]] trong nội dung hoặc phương án.';
    if (!instantiate(question, defaultValues(params))) return 'Giá trị mặc định không thỏa điều kiện, cho kết quả không xác định hoặc tạo phương án trùng nhau.';
    return '';
  } catch (error) {
    if (error instanceof ExpressionError) return error.message;
    throw error;
  }
}

/**
 * Publication check: the parameters are valid and random draws succeed often enough that no
 * student falls back to the defaults. Returns '' or a message.
 */
export function variantsProblem(question, seedBase = 'publish') {
  const problem = paramsProblem(question);
  if (problem || question.params === undefined) return problem;
  const compiledParams = compiled(question.params);
  let found = 0, tries = 0;
  const random = seededRandom(seedBase);
  while (tries < VARIANT.publishSamples * 20 && found < VARIANT.publishSamples) {
    tries++;
    const values = Object.fromEntries(question.params.vars.map(v => { const d = domainOf(v); return [v.name, domainAt(d, Math.floor(random() * d.length))]; }));
    if (instantiate(question, values, compiledParams)) found++;
  }
  // Each draw is retried up to maxTries times per student; require a comfortable success rate.
  return found / tries < 5 / VARIANT.maxTries
    ? 'Điều kiện quá chặt: hầu như không sinh được dữ kiện hợp lệ. Hãy nới miền giá trị hoặc điều kiện.' : '';
}

/**
 * A student's copy: values drawn from `seed` when variants are on, the teacher's defaults
 * otherwise. `fixed`: values of the main question an inheriting check must match.
 */
export function variantFor(question, { personal, seed, fixed = {}, avoid }) {
  if (question.params === undefined) return question;
  if (personal) return generate(question, seed, fixed, avoid);
  const defaults = { ...defaultValues(question.params), ...pickDeclared(question.params, fixed) };
  return instantiate(question, defaults) ?? instantiate(question, defaultValues(question.params));
}
