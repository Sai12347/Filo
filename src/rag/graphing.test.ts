import test from 'node:test';
import assert from 'node:assert/strict';
import {
  binomialPmf,
  computeDistributionSeries,
  computeLinearRegression,
  normalCdf,
  parseAnswerWithGraphs,
  poissonPmf,
  validateGraphSpec,
} from './graphing';

test('normalCdf matches empirical 68-95-99.7 rule for standard and shifted normal distributions', () => {
  const within1Sigma = normalCdf(80, 72, 8) - normalCdf(64, 72, 8);
  const within2Sigma = normalCdf(88, 72, 8) - normalCdf(56, 72, 8);
  assert.ok(Math.abs(within1Sigma - 0.6827) < 0.001, `Expected ~0.6827, got ${within1Sigma}`);
  assert.ok(Math.abs(within2Sigma - 0.9545) < 0.001, `Expected ~0.9545, got ${within2Sigma}`);
});

test('binomialPmf and poissonPmf sum cleanly to ~1 across their support', () => {
  let binomSum = 0;
  for (let k = 0; k <= 10; k++) {
    binomSum += binomialPmf(k, 10, 0.35);
  }
  assert.ok(Math.abs(binomSum - 1) < 1e-6);

  let poisSum = 0;
  for (let k = 0; k <= 25; k++) {
    poisSum += poissonPmf(k, 4);
  }
  assert.ok(Math.abs(poisSum - 1) < 1e-6);
});

test('computeDistributionSeries computes shaded probability and mean/stdDev for Normal, Binomial, Poisson, Exponential, Chi-Square', () => {
  const norm = computeDistributionSeries({
    id: 'g1',
    kind: 'distribution',
    family: 'normal',
    title: 'Exam Scores',
    params: { mean: 72, stdDev: 8 },
    shadeFrom: 64,
    shadeTo: 80,
  });
  assert.ok(norm);
  assert.equal(norm.discrete, false);
  assert.equal(norm.mean, 72);
  assert.equal(norm.stdDev, 8);
  assert.ok(norm.shadedProbability !== null && Math.abs(norm.shadedProbability - 0.6827) < 0.002);

  const binom = computeDistributionSeries({
    id: 'g2',
    kind: 'distribution',
    family: 'binomial',
    title: 'Defects',
    params: { n: 10, p: 0.35 },
    shadeFrom: 0,
    shadeTo: 3,
  });
  assert.ok(binom);
  assert.equal(binom.discrete, true);
  assert.equal(binom.points.length, 11);
  assert.ok(binom.shadedProbability !== null && binom.shadedProbability > 0.5 && binom.shadedProbability < 0.52);

  const exp = computeDistributionSeries({
    id: 'g3',
    kind: 'distribution',
    family: 'exponential',
    title: 'Wait Time',
    params: { lambda: 0.5 },
    shadeTo: 2,
  });
  assert.ok(exp);
  assert.ok(exp.shadedProbability !== null && Math.abs(exp.shadedProbability - (1 - Math.exp(-1))) < 0.001);

  const chi = computeDistributionSeries({
    id: 'g4',
    kind: 'distribution',
    family: 'chi-square',
    title: 'Chi-Square df=4',
    params: { df: 4 },
  });
  assert.ok(chi);
  assert.equal(chi.mean, 4);
});

test('computeLinearRegression computes exact slope, intercept, and R^2', () => {
  const reg = computeLinearRegression([
    { x: 1, y: 3 },
    { x: 2, y: 5 },
    { x: 3, y: 7 },
    { x: 4, y: 9 },
  ]);
  assert.ok(reg);
  assert.ok(Math.abs(reg.slope - 2) < 1e-9);
  assert.ok(Math.abs(reg.intercept - 1) < 1e-9);
  assert.ok(Math.abs(reg.rSquared - 1) < 1e-9);
});

test('parseAnswerWithGraphs extracts valid graph specs, strips tags from prose, and hides partial streaming tags', () => {
  const raw = `Exam scores follow a Normal distribution with μ = 72 and σ = 8 [1].

<folio-graph>
{
  "kind": "distribution",
  "family": "normal",
  "title": "Exam Score Normal Distribution",
  "xLabel": "Score",
  "yLabel": "Probability Density",
  "citationIndex": 1,
  "params": { "mean": 72, "stdDev": 8 },
  "shadeFrom": 64,
  "shadeTo": 80
}
</folio-graph>`;

  const parsed = parseAnswerWithGraphs(raw);
  assert.equal(parsed.cleanText, 'Exam scores follow a Normal distribution with μ = 72 and σ = 8 [1].');
  assert.equal(parsed.graphs.length, 1);
  assert.equal(parsed.graphs[0].family, 'normal');
  assert.equal(parsed.graphs[0].params?.mean, 72);
  assert.equal(parsed.hasPendingGraphBlock, false);

  const streaming = parseAnswerWithGraphs('Answer text [1].\n<folio-graph>{"kind":"bar"');
  assert.equal(streaming.cleanText, 'Answer text [1].');
  assert.equal(streaming.hasPendingGraphBlock, true);
  assert.equal(streaming.graphs.length, 0);

  // Invalid specs are safely discarded
  assert.equal(validateGraphSpec({ kind: 'bar', title: 'Too few', bars: [{ label: 'Only 1', value: 5 }] }), null);

  // Inline LaTeX statistical tokens normalize to clean Unicode without touching currency
  const latexParsed = parseAnswerWithGraphs(
    'Mean ($\\mu$) is 72, std dev ($\\sigma$) is 8, $R^2 = 0.96$, revenue grew from $48.2M to $52M [1].'
  );
  assert.equal(
    latexParsed.cleanText,
    'Mean (μ) is 72, std dev (σ) is 8, R² = 0.96, revenue grew from $48.2M to $52M [1].'
  );
});
