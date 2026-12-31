// Worked examples of parameterised questions (Giải tích, Vật lý). Used by the tests, the local
// seed data and the documentation. Copy one into the editor to start a new question.

/** Numeric answer computed by the server: f'(x0) for f(x) = a x^2 + b x. */
export const DERIVATIVE = {
  type: 'short_answer', answerKind: 'number', acceptedAnswers: ['14'], tolerance: 0,
  content: 'Cho $f(x)=[[a]]x^2 [[b:+]]x$. Tính $f\'([[x0]])$.',
  params: { vars: [{ name: 'a', min: 1, max: 9, step: 1, value: 3 }, { name: 'b', min: -5, max: 5, step: 1, value: 2 }, { name: 'x0', values: [1, 2, 3], value: 2 }],
    conditions: ['b != 0'], answer: '2*a*x0 + b' },
};

/** Multiple choice: every option is an expression; duplicates are refused and redrawn. */
export const INTEGRAL = {
  type: 'single', correctAnswer: 0,
  content: 'Tính $\\int_0^{[[m]]} [[k]]x\\,dx$.',
  options: ['[[k*m^2/2]]', '[[k*m^2]]', '[[k*m]]', '[[k*m^2/2 + 1]]'],
  params: { vars: [{ name: 'k', min: 2, max: 8, step: 2, value: 2 }, { name: 'm', min: 1, max: 6, step: 1, value: 3 }],
    conditions: ['k*m != 2', 'm != 2 or k != 2'] },
};

/** Physics with a list of allowed values, a square root and a 1 % tolerance. */
export const PHYSICS = {
  type: 'short_answer', answerKind: 'number', acceptedAnswers: ['20'], tolerance: 1, toleranceMode: 'percent',
  content: 'Vật rơi tự do từ độ cao [[h]] m, lấy $g=[[g]]\\,m/s^2$. Tính vận tốc chạm đất (m/s, làm tròn 2 chữ số).',
  params: { vars: [{ name: 'h', min: 5, max: 80, step: 5, value: 20 }, { name: 'g', values: [9.8, 10], value: 10 }],
    answer: 'sqrt(2*g*h)', answerDecimals: 2 },
};

/** Partial derivative with a derived quantity and a condition on it. */
export const PARTIAL = {
  type: 'short_answer', answerKind: 'number', acceptedAnswers: ['16'], tolerance: 0,
  content: 'Cho $z=[[p]]x^2y + [[q]]xy^2$. Tính $\\dfrac{\\partial z}{\\partial x}$ tại $([[x0]];[[y0]])$.',
  params: { vars: [{ name: 'p', min: 1, max: 5, step: 1, value: 2 }, { name: 'q', min: 1, max: 5, step: 1, value: 3 },
    { name: 'x0', min: -3, max: 3, step: 1, value: 1 }, { name: 'y0', min: 1, max: 4, step: 1, value: 2 }],
    derived: [{ name: 'g', expr: '2*p*x0*y0 + q*y0^2' }], conditions: ['g != 0', 'x0 != 0'], answer: 'g' },
};

/** Series sum with a geometric ratio: choices built from expressions. */
export const SERIES = {
  type: 'single', correctAnswer: 1,
  content: 'Tổng của chuỗi $\\sum_{n=0}^{\\infty} [[c]]\\left(\\dfrac{1}{[[r]]}\\right)^n$ bằng',
  options: ['[[c]]', '[[c*r/(r-1)]]', '[[c/(r-1)]]', 'Chuỗi phân kỳ'],
  params: { vars: [{ name: 'c', min: 1, max: 6, step: 1, value: 2 }, { name: 'r', values: [2, 3, 4, 5], value: 3 }], decimals: 3 },
};

export const VARIANT_SAMPLES = [DERIVATIVE, INTEGRAL, PHYSICS, PARTIAL, SERIES];
