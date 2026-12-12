export type GraphKind = 'distribution' | 'histogram' | 'bar' | 'line' | 'scatter';

export type DistributionFamily =
  | 'normal'
  | 'binomial'
  | 'poisson'
  | 'exponential'
  | 'uniform'
  | 't'
  | 'chi-square';

export interface DistributionParams {
  mean?: number; // Normal
  stdDev?: number; // Normal
  n?: number; // Binomial
  p?: number; // Binomial
  lambda?: number; // Poisson, Exponential
  min?: number; // Uniform a
  max?: number; // Uniform b
  df?: number; // Student's t, Chi-Square
}

export interface CategoricalDatum {
  label: string;
  value: number;
  highlight?: boolean;
}

export interface XYDatum {
  x: number;
  y: number;
  label?: string;
}

export interface RetrievedGraphSpec {
  id: string;
  kind: GraphKind;
  title: string;
  subtitle?: string;
  xLabel?: string;
  yLabel?: string;
  citationIndex?: number;
  // For kind === 'distribution'
  family?: DistributionFamily;
  params?: DistributionParams;
  shadeFrom?: number | null;
  shadeTo?: number | null;
  // For kind === 'bar' | 'histogram'
  bars?: CategoricalDatum[];
  // For kind === 'line' | 'scatter'
  points?: XYDatum[];
  showRegression?: boolean;
}

export interface ComputedDistribution {
  discrete: boolean;
  familyLabel: string;
  points: Array<{ x: number; y: number; inShade: boolean }>;
  mean: number | null;
  stdDev: number | null;
  shadedProbability: number | null;
  shadeLabel: string | null;
  xMin: number;
  xMax: number;
  yMax: number;
}

export interface RegressionStats {
  slope: number;
  intercept: number;
  r: number;
  rSquared: number;
}

/**
 * Lanczos approximation for ln(Gamma(z)), accurate to ~1e-12 for z > 0.
 */
export function logGamma(z: number): number {
  const coeffs = [
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < coeffs.length; i++) {
    x += coeffs[i] / (shifted + i + 1);
  }
  const t = shifted + coeffs.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(x);
}

/**
 * Abramowitz & Stegun error function approximation (max error ~1.5e-7).
 */
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normalPdf(x: number, mean: number, stdDev: number): number {
  if (stdDev <= 0) return 0;
  const z = (x - mean) / stdDev;
  return Math.exp(-0.5 * z * z) / (stdDev * Math.sqrt(2 * Math.PI));
}

export function normalCdf(x: number, mean: number, stdDev: number): number {
  if (stdDev <= 0) return x >= mean ? 1 : 0;
  return 0.5 * (1 + erf((x - mean) / (stdDev * Math.SQRT2)));
}

export function binomialPmf(k: number, n: number, p: number): number {
  if (k < 0 || k > n || p < 0 || p > 1) return 0;
  if (p === 0) return k === 0 ? 1 : 0;
  if (p === 1) return k === n ? 1 : 0;
  const logComb = logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
  return Math.exp(logComb + k * Math.log(p) + (n - k) * Math.log(1 - p));
}

export function poissonPmf(k: number, lambda: number): number {
  if (k < 0 || lambda <= 0) return 0;
  return Math.exp(k * Math.log(lambda) - lambda - logGamma(k + 1));
}

export function exponentialPdf(x: number, lambda: number): number {
  if (x < 0 || lambda <= 0) return 0;
  return lambda * Math.exp(-lambda * x);
}

export function studentTPdf(x: number, df: number): number {
  if (df <= 0) return 0;
  const logCoeff = logGamma((df + 1) / 2) - logGamma(df / 2) - 0.5 * Math.log(df * Math.PI);
  return Math.exp(logCoeff - ((df + 1) / 2) * Math.log(1 + (x * x) / df));
}

export function chiSquarePdf(x: number, df: number): number {
  if (x <= 0 || df <= 0) return 0;
  const halfDf = df / 2;
  const logVal =
    -halfDf * Math.log(2) - logGamma(halfDf) + (halfDf - 1) * Math.log(x) - x / 2;
  return Math.exp(logVal);
}

function integrateSimpson(fn: (x: number) => number, a: number, b: number, steps = 120): number {
  if (b <= a) return 0;
  const n = steps % 2 === 0 ? steps : steps + 1;
  const h = (b - a) / n;
  let sum = fn(a) + fn(b);
  for (let i = 1; i < n; i++) {
    sum += (i % 2 === 0 ? 2 : 4) * fn(a + i * h);
  }
  return Math.max(0, Math.min(1, (sum * h) / 3));
}

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 100 || Number.isInteger(n)) return String(Number(n.toFixed(2)));
  return String(Number(n.toFixed(3)));
}

function buildShadeLabel(shadeFrom?: number | null, shadeTo?: number | null): string | null {
  const hasFrom = typeof shadeFrom === 'number' && Number.isFinite(shadeFrom);
  const hasTo = typeof shadeTo === 'number' && Number.isFinite(shadeTo);
  if (hasFrom && hasTo) return `P(${formatNum(shadeFrom!)} ≤ X ≤ ${formatNum(shadeTo!)})`;
  if (hasFrom) return `P(X ≥ ${formatNum(shadeFrom!)})`;
  if (hasTo) return `P(X ≤ ${formatNum(shadeTo!)})`;
  return null;
}

/**
 * Deterministically computes exact curve or PMF data points and shaded area probability
 * for standard probability distributions.
 */
export function computeDistributionSeries(spec: RetrievedGraphSpec): ComputedDistribution | null {
  const family = spec.family;
  const p = spec.params ?? {};
  const hasFrom = typeof spec.shadeFrom === 'number' && Number.isFinite(spec.shadeFrom);
  const hasTo = typeof spec.shadeTo === 'number' && Number.isFinite(spec.shadeTo);
  const isInShade = (x: number): boolean => {
    if (!hasFrom && !hasTo) return false;
    if (hasFrom && x < spec.shadeFrom! - 1e-9) return false;
    if (hasTo && x > spec.shadeTo! + 1e-9) return false;
    return true;
  };
  const shadeLabel = buildShadeLabel(spec.shadeFrom, spec.shadeTo);

  if (family === 'normal') {
    const mean = Number.isFinite(p.mean) ? p.mean! : 0;
    const stdDev = Number.isFinite(p.stdDev) && p.stdDev! > 0 ? p.stdDev! : 1;
    const xMin = mean - 3.8 * stdDev;
    const xMax = mean + 3.8 * stdDev;
    const count = 110;
    const points: Array<{ x: number; y: number; inShade: boolean }> = [];
    let yMax = 0;
    for (let i = 0; i <= count; i++) {
      const x = xMin + ((xMax - xMin) * i) / count;
      const y = normalPdf(x, mean, stdDev);
      if (y > yMax) yMax = y;
      points.push({ x, y, inShade: isInShade(x) });
    }
    let shadedProbability: number | null = null;
    if (hasFrom || hasTo) {
      const lower = hasFrom ? normalCdf(spec.shadeFrom!, mean, stdDev) : 0;
      const upper = hasTo ? normalCdf(spec.shadeTo!, mean, stdDev) : 1;
      shadedProbability = Math.max(0, Math.min(1, upper - lower));
    }
    return {
      discrete: false,
      familyLabel: `N(μ = ${formatNum(mean)}, σ = ${formatNum(stdDev)})`,
      points,
      mean,
      stdDev,
      shadedProbability,
      shadeLabel,
      xMin,
      xMax,
      yMax: yMax || 1,
    };
  }

  if (family === 'binomial') {
    const n = Math.max(1, Math.min(60, Math.round(Number.isFinite(p.n) ? p.n! : 10)));
    const prob = Number.isFinite(p.p) ? Math.max(0.001, Math.min(0.999, p.p!)) : 0.5;
    const points: Array<{ x: number; y: number; inShade: boolean }> = [];
    let yMax = 0;
    let shadedSum = 0;
    for (let k = 0; k <= n; k++) {
      const y = binomialPmf(k, n, prob);
      if (y > yMax) yMax = y;
      const inShade = isInShade(k);
      if (inShade) shadedSum += y;
      points.push({ x: k, y, inShade });
    }
    return {
      discrete: true,
      familyLabel: `Binomial(n = ${n}, p = ${formatNum(prob)})`,
      points,
      mean: n * prob,
      stdDev: Math.sqrt(n * prob * (1 - prob)),
      shadedProbability: hasFrom || hasTo ? Math.min(1, shadedSum) : null,
      shadeLabel,
      xMin: 0,
      xMax: n,
      yMax: yMax || 1,
    };
  }

  if (family === 'poisson') {
    const lambda = Number.isFinite(p.lambda) && p.lambda! > 0 ? Math.min(50, p.lambda!) : 4;
    const kMax = Math.min(60, Math.max(12, Math.ceil(lambda + 4 * Math.sqrt(lambda))));
    const points: Array<{ x: number; y: number; inShade: boolean }> = [];
    let yMax = 0;
    let shadedSum = 0;
    for (let k = 0; k <= kMax; k++) {
      const y = poissonPmf(k, lambda);
      if (y > yMax) yMax = y;
      const inShade = isInShade(k);
      if (inShade) shadedSum += y;
      points.push({ x: k, y, inShade });
    }
    return {
      discrete: true,
      familyLabel: `Poisson(λ = ${formatNum(lambda)})`,
      points,
      mean: lambda,
      stdDev: Math.sqrt(lambda),
      shadedProbability: hasFrom || hasTo ? Math.min(1, shadedSum) : null,
      shadeLabel,
      xMin: 0,
      xMax: kMax,
      yMax: yMax || 1,
    };
  }

  if (family === 'exponential') {
    const lambda = Number.isFinite(p.lambda) && p.lambda! > 0 ? p.lambda! : 1;
    const xMin = 0;
    const xMax = Math.max(4 / lambda, (hasTo ? spec.shadeTo! * 1.2 : 0), (hasFrom ? spec.shadeFrom! * 1.4 : 0));
    const count = 100;
    const points: Array<{ x: number; y: number; inShade: boolean }> = [];
    let yMax = 0;
    for (let i = 0; i <= count; i++) {
      const x = xMin + ((xMax - xMin) * i) / count;
      const y = exponentialPdf(x, lambda);
      if (y > yMax) yMax = y;
      points.push({ x, y, inShade: isInShade(x) });
    }
    let shadedProbability: number | null = null;
    if (hasFrom || hasTo) {
      const a = hasFrom ? Math.max(0, spec.shadeFrom!) : 0;
      const lower = 1 - Math.exp(-lambda * a);
      const upper = hasTo ? (spec.shadeTo! <= 0 ? 0 : 1 - Math.exp(-lambda * spec.shadeTo!)) : 1;
      shadedProbability = Math.max(0, Math.min(1, upper - lower));
    }
    return {
      discrete: false,
      familyLabel: `Exponential(λ = ${formatNum(lambda)})`,
      points,
      mean: 1 / lambda,
      stdDev: 1 / lambda,
      shadedProbability,
      shadeLabel,
      xMin,
      xMax,
      yMax: yMax || 1,
    };
  }

  if (family === 'uniform') {
    const a = Number.isFinite(p.min) ? p.min! : 0;
    const b = Number.isFinite(p.max) && p.max! > a ? p.max! : a + 10;
    const pad = (b - a) * 0.2;
    const xMin = a - pad;
    const xMax = b + pad;
    const density = 1 / (b - a);
    const count = 100;
    const points: Array<{ x: number; y: number; inShade: boolean }> = [];
    for (let i = 0; i <= count; i++) {
      const x = xMin + ((xMax - xMin) * i) / count;
      const inside = x >= a && x <= b;
      points.push({ x, y: inside ? density : 0, inShade: inside && isInShade(x) });
    }
    let shadedProbability: number | null = null;
    if (hasFrom || hasTo) {
      const lo = Math.max(a, hasFrom ? spec.shadeFrom! : a);
      const hi = Math.min(b, hasTo ? spec.shadeTo! : b);
      shadedProbability = hi > lo ? (hi - lo) / (b - a) : 0;
    }
    return {
      discrete: false,
      familyLabel: `Uniform(a = ${formatNum(a)}, b = ${formatNum(b)})`,
      points,
      mean: (a + b) / 2,
      stdDev: (b - a) / Math.sqrt(12),
      shadedProbability,
      shadeLabel,
      xMin,
      xMax,
      yMax: density * 1.2,
    };
  }

  if (family === 't') {
    const df = Math.max(1, Math.min(100, Math.round(Number.isFinite(p.df) ? p.df! : 10)));
    const xMin = -4.2;
    const xMax = 4.2;
    const count = 110;
    const points: Array<{ x: number; y: number; inShade: boolean }> = [];
    let yMax = 0;
    for (let i = 0; i <= count; i++) {
      const x = xMin + ((xMax - xMin) * i) / count;
      const y = studentTPdf(x, df);
      if (y > yMax) yMax = y;
      points.push({ x, y, inShade: isInShade(x) });
    }
    let shadedProbability: number | null = null;
    if (hasFrom || hasTo) {
      const lo = hasFrom ? Math.max(-12, spec.shadeFrom!) : -12;
      const hi = hasTo ? Math.min(12, spec.shadeTo!) : 12;
      shadedProbability = integrateSimpson((t) => studentTPdf(t, df), lo, hi, 160);
    }
    return {
      discrete: false,
      familyLabel: `Student's t(df = ${df})`,
      points,
      mean: df > 1 ? 0 : null,
      stdDev: df > 2 ? Math.sqrt(df / (df - 2)) : null,
      shadedProbability,
      shadeLabel,
      xMin,
      xMax,
      yMax: yMax || 1,
    };
  }

  if (family === 'chi-square') {
    const df = Math.max(1, Math.min(60, Math.round(Number.isFinite(p.df) ? p.df! : 5)));
    const xMin = 0.05;
    const xMax = Math.max(12, df + 4.5 * Math.sqrt(2 * df));
    const count = 110;
    const points: Array<{ x: number; y: number; inShade: boolean }> = [];
    let yMax = 0;
    for (let i = 0; i <= count; i++) {
      const x = xMin + ((xMax - xMin) * i) / count;
      const y = chiSquarePdf(x, df);
      if (y > yMax) yMax = y;
      points.push({ x, y, inShade: isInShade(x) });
    }
    let shadedProbability: number | null = null;
    if (hasFrom || hasTo) {
      const lo = hasFrom ? Math.max(0.001, spec.shadeFrom!) : 0.001;
      const hi = hasTo ? Math.min(xMax * 2, spec.shadeTo!) : xMax * 2;
      shadedProbability = integrateSimpson((x) => chiSquarePdf(x, df), lo, hi, 160);
    }
    return {
      discrete: false,
      familyLabel: `Chi-Square χ²(df = ${df})`,
      points,
      mean: df,
      stdDev: Math.sqrt(2 * df),
      shadedProbability,
      shadeLabel,
      xMin: 0,
      xMax,
      yMax: yMax || 1,
    };
  }

  return null;
}

/**
 * Computes Ordinary Least Squares linear regression (slope, intercept, Pearson r, R^2).
 */
export function computeLinearRegression(points: XYDatum[]): RegressionStats | null {
  if (points.length < 2) return null;
  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  for (const pt of points) {
    sumX += pt.x;
    sumY += pt.y;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const pt of points) {
    const dx = pt.x - meanX;
    const dy = pt.y - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx === 0) return null;

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  const r = syy === 0 ? 1 : sxy / Math.sqrt(sxx * syy);
  return {
    slope,
    intercept,
    r,
    rSquared: r * r,
  };
}

const VALID_KINDS = new Set<GraphKind>(['distribution', 'histogram', 'bar', 'line', 'scatter']);
const VALID_FAMILIES = new Set<DistributionFamily>([
  'normal',
  'binomial',
  'poisson',
  'exponential',
  'uniform',
  't',
  'chi-square',
]);

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

export function validateGraphSpec(raw: unknown, idx = 0): RetrievedGraphSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const kind = typeof obj.kind === 'string' ? (obj.kind.toLowerCase() as GraphKind) : null;
  if (!kind || !VALID_KINDS.has(kind)) return null;

  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  if (!title) return null;

  const spec: RetrievedGraphSpec = {
    id: `graph-${idx + 1}`,
    kind,
    title: title.slice(0, 120),
    subtitle: typeof obj.subtitle === 'string' ? obj.subtitle.trim().slice(0, 160) : undefined,
    xLabel: typeof obj.xLabel === 'string' ? obj.xLabel.trim().slice(0, 60) : undefined,
    yLabel: typeof obj.yLabel === 'string' ? obj.yLabel.trim().slice(0, 60) : undefined,
    citationIndex: toFiniteNumber(obj.citationIndex),
  };

  if (kind === 'distribution') {
    const familyRaw =
      typeof obj.family === 'string' ? obj.family.trim().toLowerCase().replace(/_/g, '-') : '';
    const family = (familyRaw === 'gaussian' ? 'normal' : familyRaw) as DistributionFamily;
    if (!VALID_FAMILIES.has(family)) return null;
    const pRaw = (obj.params && typeof obj.params === 'object' ? obj.params : {}) as Record<
      string,
      unknown
    >;
    spec.family = family;
    spec.params = {
      mean: toFiniteNumber(pRaw.mean ?? pRaw.mu),
      stdDev: toFiniteNumber(pRaw.stdDev ?? pRaw.sigma ?? pRaw.sd),
      n: toFiniteNumber(pRaw.n ?? pRaw.trials),
      p: toFiniteNumber(pRaw.p ?? pRaw.prob ?? pRaw.probability),
      lambda: toFiniteNumber(pRaw.lambda ?? pRaw.rate),
      min: toFiniteNumber(pRaw.min ?? pRaw.a),
      max: toFiniteNumber(pRaw.max ?? pRaw.b),
      df: toFiniteNumber(pRaw.df ?? pRaw.k),
    };
    const sf = toFiniteNumber(obj.shadeFrom);
    const st = toFiniteNumber(obj.shadeTo);
    spec.shadeFrom = sf ?? null;
    spec.shadeTo = st ?? null;
    if (!computeDistributionSeries(spec)) return null;
    return spec;
  }

  if (kind === 'bar' || kind === 'histogram') {
    const rawBars = Array.isArray(obj.bars) ? obj.bars : [];
    const bars: CategoricalDatum[] = [];
    for (const item of rawBars.slice(0, 24)) {
      if (!item || typeof item !== 'object') continue;
      const b = item as Record<string, unknown>;
      const label = b.label !== undefined ? String(b.label).trim() : '';
      const value = toFiniteNumber(b.value ?? b.y ?? b.frequency ?? b.probability);
      if (label && value !== undefined) {
        bars.push({ label: label.slice(0, 36), value, highlight: Boolean(b.highlight) });
      }
    }
    if (bars.length < 2) return null;
    spec.bars = bars;
    return spec;
  }

  if (kind === 'line' || kind === 'scatter') {
    const rawPts = Array.isArray(obj.points) ? obj.points : [];
    const points: XYDatum[] = [];
    for (const item of rawPts.slice(0, 60)) {
      if (!item || typeof item !== 'object') continue;
      const pt = item as Record<string, unknown>;
      const x = toFiniteNumber(pt.x);
      const y = toFiniteNumber(pt.y);
      if (x !== undefined && y !== undefined) {
        points.push({
          x,
          y,
          label: typeof pt.label === 'string' ? pt.label.trim().slice(0, 32) : undefined,
        });
      }
    }
    if (points.length < 2) return null;
    spec.points = points;
    spec.showRegression = kind === 'scatter' ? obj.showRegression !== false : false;
    return spec;
  }

  return null;
}

/**
 * Converts simple inline LaTeX statistical notation (e.g. `$\mu$`, `$\sigma$`, `$R^2$`)
 * into clean typographic Unicode symbols for plain-text rendering.
 */
export function formatStatisticalProse(text: string): string {
  const replaceMathTokens = (expr: string): string =>
    expr
      .replace(/\\mu\b/g, 'μ')
      .replace(/\\sigma\b/g, 'σ')
      .replace(/\\lambda\b/g, 'λ')
      .replace(/\\chi\^2\b/g, 'χ²')
      .replace(/\\chi\b/g, 'χ')
      .replace(/\\hat\{y\}/g, 'ŷ')
      .replace(/\\bar\{x\}/g, 'x̄')
      .replace(/\\le(?:q)?\b/g, '≤')
      .replace(/\\ge(?:q)?\b/g, '≥')
      .replace(/\\pm\b/g, '±')
      .replace(/\\approx\b/g, '≈')
      .replace(/\\times\b/g, '×')
      .replace(/R\^2\b/g, 'R²')
      .replace(/\^2\b/g, '²');

  return text.replace(/\$([^$\n]{1,80})\$/g, (full, inner: string) => {
    // Only unwrap math expressions (skip currency like "$48.2M to $52M")
    if (/^\d/.test(inner.trim()) && !/[\\=^<>≤≥±]/.test(inner)) {
      return full;
    }
    return replaceMathTokens(inner);
  });
}

/**
 * Extracts validated `<folio-graph>...</folio-graph>` blocks from an assistant answer
 * and returns the clean prose + structured graph specifications.
 */
export function parseAnswerWithGraphs(rawAnswer: string): {
  cleanText: string;
  graphs: RetrievedGraphSpec[];
  hasPendingGraphBlock: boolean;
} {
  const graphs: RetrievedGraphSpec[] = [];
  const blockRegex = /<folio-graph>\s*([\s\S]*?)\s*<\/folio-graph>/gi;

  let cleanText = rawAnswer.replace(blockRegex, (_full, inner: string) => {
    const trimmed = inner
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    try {
      const parsed = JSON.parse(trimmed);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        const valid = validateGraphSpec(item, graphs.length);
        if (valid && graphs.length < 3) {
          graphs.push(valid);
        }
      }
    } catch {
      // Ignore malformed JSON blocks without breaking the prose answer
    }
    return '';
  });

  // Hide any incomplete `<folio-graph>...` tag while streaming
  let hasPendingGraphBlock = false;
  const openIdx = cleanText.search(/<folio-graph\b/i);
  if (openIdx >= 0) {
    cleanText = cleanText.slice(0, openIdx);
    hasPendingGraphBlock = true;
  }

  cleanText = formatStatisticalProse(cleanText.replace(/\n{3,}/g, '\n\n').trim());
  return { cleanText, graphs, hasPendingGraphBlock };
}

/**
 * Prompt instructions appended when the user requests a probability/statistics graph,
 * distribution curve, histogram, plot, or chart from the uploaded files.
 */
export const GRAPH_PROMPT_INSTRUCTIONS = `
GRAPH VISUALIZATION INSTRUCTIONS (ONLY when the numbered context contains matching numbers, tables, or probability distribution parameters):
- In your prose explanation, write clean Unicode symbols (μ, σ, λ, χ², R², ŷ, ≤, ≥, ±) instead of LaTeX $...$ markup.
- In addition to your cited text explanation, emit 1 (or at most 2) <folio-graph>...</folio-graph> JSON blocks at the very end of your answer so the UI renders accurate interactive graphs.
- NEVER invent numbers, parameters, or data points that are not explicitly in the numbered context.
- Supported JSON schemas inside <folio-graph>...</folio-graph>:
  1) Probability distribution curve / PMF:
     {"kind":"distribution","family":"normal"|"binomial"|"poisson"|"exponential"|"uniform"|"t"|"chi-square","title":"...","subtitle":"...","xLabel":"...","yLabel":"Density or P(X=k)","citationIndex":1,"params":{"mean":72,"stdDev":8,"n":10,"p":0.35,"lambda":4,"min":0,"max":10,"df":10},"shadeFrom":64,"shadeTo":80}
     (Include ONLY the params relevant to the family; omit shadeFrom/shadeTo if no probability interval is asked.)
  2) Histogram or categorical bar chart (frequency tables, discrete PMF tables, category breakdowns):
     {"kind":"histogram"|"bar","title":"...","xLabel":"...","yLabel":"...","citationIndex":1,"bars":[{"label":"0-10","value":4},{"label":"10-20","value":12}]}
  3) Line chart (time series, CDF, trend):
     {"kind":"line","title":"...","xLabel":"...","yLabel":"...","citationIndex":1,"points":[{"x":1,"y":12},{"x":2,"y":18}]}
  4) Scatter plot with OLS linear regression line:
     {"kind":"scatter","title":"...","xLabel":"...","yLabel":"...","citationIndex":1,"showRegression":true,"points":[{"x":2,"y":58},{"x":4,"y":71}]}
- Output valid strict JSON inside <folio-graph>...</folio-graph> with no comments or trailing commas. If the context does not contain the answer, refuse verbatim without any <folio-graph> block.`;
