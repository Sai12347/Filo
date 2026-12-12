import React, { useMemo, useRef, useState } from 'react';
import { BarChart3, Download, ExternalLink, LineChart, ScatterChart, TrendingUp } from 'lucide-react';
import {
  computeDistributionSeries,
  computeLinearRegression,
  type RetrievedGraphSpec,
} from '../rag/graphing';
import type { CitationDto } from '../rag/types';

interface RetrievedGraphCardProps {
  spec: RetrievedGraphSpec;
  citation?: CitationDto;
  onInspectCitation?: () => void;
}

const SVG_W = 640;
const SVG_H = 268;
const PAD_L = 56;
const PAD_R = 24;
const PAD_T = 24;
const PAD_B = 46;
const PLOT_W = SVG_W - PAD_L - PAD_R;
const PLOT_H = SVG_H - PAD_T - PAD_B;

function fmtAxis(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs === 0) return '0';
  if (abs >= 1000) return n.toFixed(0);
  if (abs >= 10) return Number(n.toFixed(1)).toString();
  if (abs >= 1) return Number(n.toFixed(2)).toString();
  return Number(n.toFixed(3)).toString();
}

function fmtStat(n: number, digits = 3): string {
  if (!Number.isFinite(n)) return '0';
  return Number(n.toFixed(digits)).toString();
}

function buildTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return [min || 0];
  }
  const ticks: number[] = [];
  for (let i = 0; i < count; i++) {
    ticks.push(min + ((max - min) * i) / (count - 1));
  }
  return ticks;
}

function slugifyTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'folio-graph'
  );
}

export const RetrievedGraphCard: React.FC<RetrievedGraphCardProps> = ({
  spec,
  citation,
  onInspectCitation,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const dist = useMemo(
    () => (spec.kind === 'distribution' ? computeDistributionSeries(spec) : null),
    [spec]
  );

  const regression = useMemo(
    () =>
      spec.kind === 'scatter' && spec.showRegression !== false && spec.points
        ? computeLinearRegression(spec.points)
        : null,
    [spec]
  );

  const handleDownloadSvg = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svg);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slugifyTitle(spec.title)}.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const HeaderIcon =
    spec.kind === 'distribution'
      ? TrendingUp
      : spec.kind === 'scatter'
        ? ScatterChart
        : spec.kind === 'line'
          ? LineChart
          : BarChart3;

  const renderPlot = () => {
    // 1) Continuous Probability Distribution
    if (spec.kind === 'distribution' && dist && !dist.discrete) {
      const { xMin, xMax, yMax, points } = dist;
      const yTop = yMax * 1.16 || 1;
      const mapX = (x: number) => PAD_L + ((x - xMin) / (xMax - xMin || 1)) * PLOT_W;
      const mapY = (y: number) => PAD_T + PLOT_H - (y / yTop) * PLOT_H;

      const linePath = points
        .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${mapX(pt.x).toFixed(2)} ${mapY(pt.y).toFixed(2)}`)
        .join(' ');
      const baselineY = mapY(0).toFixed(2);
      const areaPath =
        points.length > 1
          ? `${linePath} L ${mapX(points[points.length - 1].x).toFixed(2)} ${baselineY} L ${mapX(points[0].x).toFixed(2)} ${baselineY} Z`
          : '';

      const shadedPoints = points.filter((p) => p.inShade);
      const shadedAreaPath =
        shadedPoints.length > 1
          ? shadedPoints
              .map(
                (pt, i) => `${i === 0 ? 'M' : 'L'} ${mapX(pt.x).toFixed(2)} ${mapY(pt.y).toFixed(2)}`
              )
              .join(' ') +
            ` L ${mapX(shadedPoints[shadedPoints.length - 1].x).toFixed(2)} ${baselineY} L ${mapX(shadedPoints[0].x).toFixed(2)} ${baselineY} Z`
          : '';

      const xTicks = buildTicks(xMin, xMax, 6);
      const yTicks = buildTicks(0, yTop, 5);
      const hovered = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
      const meanInBounds = dist.mean !== null && dist.mean >= xMin && dist.mean <= xMax;

      const handleMouseMove = (e: React.MouseEvent<SVGRectElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / (rect.width || 1)));
        const idx = Math.round(relX * (points.length - 1));
        setHoverIdx(idx);
      };

      return (
        <>
          {/* Horizontal grid lines */}
          {yTicks.map((t, i) => {
            const py = mapY(t);
            return (
              <g key={`yt-${i}`}>
                <line
                  x1={PAD_L}
                  x2={PAD_L + PLOT_W}
                  y1={py}
                  y2={py}
                  stroke={i === 0 ? '#CBD5E1' : '#E2E8F0'}
                  strokeDasharray={i === 0 ? undefined : '3 3'}
                  strokeWidth={1}
                />
                <text
                  x={PAD_L - 8}
                  y={py + 3.5}
                  textAnchor="end"
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {fmtAxis(t)}
                </text>
              </g>
            );
          })}

          {/* X ticks */}
          {xTicks.map((t, i) => {
            const px = mapX(t);
            return (
              <g key={`xt-${i}`}>
                <line
                  x1={px}
                  x2={px}
                  y1={PAD_T + PLOT_H}
                  y2={PAD_T + PLOT_H + 5}
                  stroke="#CBD5E1"
                  strokeWidth={1}
                />
                <text
                  x={px}
                  y={PAD_T + PLOT_H + 18}
                  textAnchor="middle"
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {fmtAxis(t)}
                </text>
              </g>
            );
          })}

          {/* Y axis */}
          <line
            x1={PAD_L}
            x2={PAD_L}
            y1={PAD_T}
            y2={PAD_T + PLOT_H}
            stroke="#CBD5E1"
            strokeWidth={1}
          />

          {/* Base curve fill */}
          {areaPath && <path d={areaPath} fill="#DBEAFE" fillOpacity={0.35} />}

          {/* Shaded probability region */}
          {shadedAreaPath && (
            <path d={shadedAreaPath} fill="#0D9488" fillOpacity={0.28} stroke="none" />
          )}

          {/* Shaded vertical boundaries */}
          {shadedPoints.length > 1 && (
            <>
              <line
                x1={mapX(shadedPoints[0].x)}
                x2={mapX(shadedPoints[0].x)}
                y1={mapY(shadedPoints[0].y)}
                y2={PAD_T + PLOT_H}
                stroke="#0D9488"
                strokeWidth={1.5}
                strokeDasharray="3 2"
              />
              <line
                x1={mapX(shadedPoints[shadedPoints.length - 1].x)}
                x2={mapX(shadedPoints[shadedPoints.length - 1].x)}
                y1={mapY(shadedPoints[shadedPoints.length - 1].y)}
                y2={PAD_T + PLOT_H}
                stroke="#0D9488"
                strokeWidth={1.5}
                strokeDasharray="3 2"
              />
            </>
          )}

          {/* Mean vertical marker */}
          {meanInBounds && (
            <g>
              <line
                x1={mapX(dist.mean!)}
                x2={mapX(dist.mean!)}
                y1={PAD_T}
                y2={PAD_T + PLOT_H}
                stroke="#1E3A8A"
                strokeWidth={1.25}
                strokeDasharray="4 3"
                strokeOpacity={0.65}
              />
              <text
                x={Math.min(PAD_L + PLOT_W - 28, Math.max(PAD_L + 28, mapX(dist.mean!)))}
                y={PAD_T - 7}
                textAnchor="middle"
                fill="#1D4ED8"
                fontSize="10"
                fontWeight="600"
                fontFamily="IBM Plex Mono, monospace"
              >
                μ = {fmtAxis(dist.mean!)}
              </text>
            </g>
          )}

          {/* Distribution PDF stroke */}
          <path d={linePath} fill="none" stroke="#1D4ED8" strokeWidth={2.25} strokeLinejoin="round" />

          {/* Hover crosshair & tooltip */}
          {hovered && (
            <g>
              <line
                x1={mapX(hovered.x)}
                x2={mapX(hovered.x)}
                y1={PAD_T}
                y2={PAD_T + PLOT_H}
                stroke="#94A3B8"
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <circle
                cx={mapX(hovered.x)}
                cy={mapY(hovered.y)}
                r={4.5}
                fill={hovered.inShade ? '#0D9488' : '#1D4ED8'}
                stroke="#FFFFFF"
                strokeWidth={2}
              />
              {(() => {
                const bx = Math.min(PAD_L + PLOT_W - 146, Math.max(PAD_L + 6, mapX(hovered.x) + 10));
                const by = Math.max(PAD_T + 4, mapY(hovered.y) - 34);
                return (
                  <g>
                    <rect
                      x={bx}
                      y={by}
                      width={140}
                      height={36}
                      rx={6}
                      fill="#0F172A"
                      fillOpacity={0.94}
                    />
                    <text
                      x={bx + 8}
                      y={by + 14}
                      fill="#E2E8F0"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      x = {fmtStat(hovered.x, 2)}
                    </text>
                    <text
                      x={bx + 8}
                      y={by + 28}
                      fill="#93C5FD"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      f(x) = {fmtStat(hovered.y, 4)}
                    </text>
                  </g>
                );
              })()}
            </g>
          )}

          {/* Interactive overlay */}
          <rect
            x={PAD_L}
            y={PAD_T}
            width={PLOT_W}
            height={PLOT_H}
            fill="transparent"
            className="cursor-crosshair"
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setHoverIdx(null)}
          />
        </>
      );
    }

    // 2) Discrete Probability Distribution (Binomial / Poisson)
    if (spec.kind === 'distribution' && dist && dist.discrete) {
      const { points, yMax } = dist;
      const yTop = yMax * 1.18 || 1;
      const mapY = (y: number) => PAD_T + PLOT_H - (y / yTop) * PLOT_H;
      const step = PLOT_W / Math.max(1, points.length);
      const barW = Math.max(4, Math.min(28, step * 0.68));
      const yTicks = buildTicks(0, yTop, 5);
      const labelEvery = points.length > 22 ? 4 : points.length > 14 ? 2 : 1;
      const hovered = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;

      return (
        <>
          {yTicks.map((t, i) => {
            const py = mapY(t);
            return (
              <g key={`yt-${i}`}>
                <line
                  x1={PAD_L}
                  x2={PAD_L + PLOT_W}
                  y1={py}
                  y2={py}
                  stroke={i === 0 ? '#CBD5E1' : '#E2E8F0'}
                  strokeDasharray={i === 0 ? undefined : '3 3'}
                  strokeWidth={1}
                />
                <text
                  x={PAD_L - 8}
                  y={py + 3.5}
                  textAnchor="end"
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {fmtAxis(t)}
                </text>
              </g>
            );
          })}

          <line
            x1={PAD_L}
            x2={PAD_L}
            y1={PAD_T}
            y2={PAD_T + PLOT_H}
            stroke="#CBD5E1"
            strokeWidth={1}
          />

          {points.map((pt, idx) => {
            const cx = PAD_L + step * (idx + 0.5);
            const py = mapY(pt.y);
            const h = Math.max(1, PAD_T + PLOT_H - py);
            const isHovered = hoverIdx === idx;
            return (
              <g
                key={`pmf-${pt.x}`}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={cx - barW / 2}
                  y={py}
                  width={barW}
                  height={h}
                  rx={2.5}
                  fill={pt.inShade ? '#0D9488' : '#1D4ED8'}
                  fillOpacity={isHovered ? 1 : pt.inShade ? 0.9 : 0.82}
                />
                {idx % labelEvery === 0 && (
                  <text
                    x={cx}
                    y={PAD_T + PLOT_H + 17}
                    textAnchor="middle"
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {pt.x}
                  </text>
                )}
              </g>
            );
          })}

          {/* Mean indicator */}
          {dist.mean !== null && points.length > 0 && (
            <g>
              {(() => {
                const mx = PAD_L + step * (dist.mean! + 0.5);
                if (mx < PAD_L || mx > PAD_L + PLOT_W) return null;
                return (
                  <>
                    <line
                      x1={mx}
                      x2={mx}
                      y1={PAD_T}
                      y2={PAD_T + PLOT_H}
                      stroke="#1E3A8A"
                      strokeWidth={1.25}
                      strokeDasharray="4 3"
                      strokeOpacity={0.65}
                    />
                    <text
                      x={Math.min(PAD_L + PLOT_W - 28, Math.max(PAD_L + 28, mx))}
                      y={PAD_T - 7}
                      textAnchor="middle"
                      fill="#1D4ED8"
                      fontSize="10"
                      fontWeight="600"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      μ = {fmtAxis(dist.mean!)}
                    </text>
                  </>
                );
              })()}
            </g>
          )}

          {hovered && hoverIdx !== null && (
            <g pointerEvents="none">
              {(() => {
                const cx = PAD_L + step * (hoverIdx + 0.5);
                const bx = Math.min(PAD_L + PLOT_W - 146, Math.max(PAD_L + 6, cx - 70));
                const by = Math.max(PAD_T + 4, mapY(hovered.y) - 42);
                return (
                  <g>
                    <rect
                      x={bx}
                      y={by}
                      width={140}
                      height={36}
                      rx={6}
                      fill="#0F172A"
                      fillOpacity={0.94}
                    />
                    <text
                      x={bx + 8}
                      y={by + 14}
                      fill="#E2E8F0"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      k = {hovered.x}
                    </text>
                    <text
                      x={bx + 8}
                      y={by + 28}
                      fill="#93C5FD"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      P(X={hovered.x}) = {(hovered.y * 100).toFixed(2)}%
                    </text>
                  </g>
                );
              })()}
            </g>
          )}
        </>
      );
    }

    // 3) Histogram or Bar Chart
    if ((spec.kind === 'histogram' || spec.kind === 'bar') && spec.bars && spec.bars.length > 0) {
      const bars = spec.bars;
      const maxVal = Math.max(...bars.map((b) => Math.max(0, b.value)), 1);
      const yTop = maxVal * 1.18;
      const mapY = (y: number) => PAD_T + PLOT_H - (Math.max(0, y) / yTop) * PLOT_H;
      const step = PLOT_W / bars.length;
      const barW =
        spec.kind === 'histogram'
          ? Math.max(8, step - 3)
          : Math.max(10, Math.min(46, step * 0.64));
      const yTicks = buildTicks(0, yTop, 5);
      const hovered = hoverIdx !== null && bars[hoverIdx] ? bars[hoverIdx] : null;

      return (
        <>
          {yTicks.map((t, i) => {
            const py = mapY(t);
            return (
              <g key={`yt-${i}`}>
                <line
                  x1={PAD_L}
                  x2={PAD_L + PLOT_W}
                  y1={py}
                  y2={py}
                  stroke={i === 0 ? '#CBD5E1' : '#E2E8F0'}
                  strokeDasharray={i === 0 ? undefined : '3 3'}
                  strokeWidth={1}
                />
                <text
                  x={PAD_L - 8}
                  y={py + 3.5}
                  textAnchor="end"
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {fmtAxis(t)}
                </text>
              </g>
            );
          })}

          <line
            x1={PAD_L}
            x2={PAD_L}
            y1={PAD_T}
            y2={PAD_T + PLOT_H}
            stroke="#CBD5E1"
            strokeWidth={1}
          />

          {bars.map((bar, idx) => {
            const cx = PAD_L + step * (idx + 0.5);
            const py = mapY(bar.value);
            const h = Math.max(1, PAD_T + PLOT_H - py);
            const isHovered = hoverIdx === idx;
            const shortLabel = bar.label.length > 12 ? `${bar.label.slice(0, 11)}…` : bar.label;
            return (
              <g
                key={`bar-${idx}-${bar.label}`}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={cx - barW / 2}
                  y={py}
                  width={barW}
                  height={h}
                  rx={spec.kind === 'histogram' ? 1.5 : 3}
                  fill={bar.highlight ? '#0D9488' : '#1D4ED8'}
                  fillOpacity={isHovered ? 1 : 0.85}
                />
                {bars.length <= 10 && (
                  <text
                    x={cx}
                    y={Math.max(PAD_T + 10, py - 5)}
                    textAnchor="middle"
                    fill="#334155"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {fmtAxis(bar.value)}
                  </text>
                )}
                <text
                  x={cx}
                  y={PAD_T + PLOT_H + 17}
                  textAnchor="middle"
                  fill="#64748B"
                  fontSize="9.5"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {shortLabel}
                </text>
              </g>
            );
          })}

          {hovered && hoverIdx !== null && (
            <g pointerEvents="none">
              {(() => {
                const cx = PAD_L + step * (hoverIdx + 0.5);
                const bx = Math.min(PAD_L + PLOT_W - 150, Math.max(PAD_L + 6, cx - 72));
                const by = Math.max(PAD_T + 4, mapY(hovered.value) - 42);
                return (
                  <g>
                    <rect
                      x={bx}
                      y={by}
                      width={144}
                      height={36}
                      rx={6}
                      fill="#0F172A"
                      fillOpacity={0.94}
                    />
                    <text
                      x={bx + 8}
                      y={by + 14}
                      fill="#E2E8F0"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {hovered.label.slice(0, 18)}
                    </text>
                    <text
                      x={bx + 8}
                      y={by + 28}
                      fill="#93C5FD"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      Value: {fmtStat(hovered.value, 3)}
                    </text>
                  </g>
                );
              })()}
            </g>
          )}
        </>
      );
    }

    // 4) Line or Scatter Plot (with optional OLS regression line)
    if ((spec.kind === 'line' || spec.kind === 'scatter') && spec.points && spec.points.length > 0) {
      const pts =
        spec.kind === 'line' ? [...spec.points].sort((a, b) => a.x - b.x) : spec.points;
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const rawXMin = Math.min(...xs);
      const rawXMax = Math.max(...xs);
      const rawYMin = Math.min(...ys);
      const rawYMax = Math.max(...ys);
      const xPad = (rawXMax - rawXMin || 1) * 0.1;
      const yPad = (rawYMax - rawYMin || 1) * 0.14;
      const xMin = rawXMin - xPad;
      const xMax = rawXMax + xPad;
      const yMin = rawYMin >= 0 && rawYMin - yPad < 0 ? 0 : rawYMin - yPad;
      const yMax = rawYMax + yPad;

      const mapX = (x: number) => PAD_L + ((x - xMin) / (xMax - xMin || 1)) * PLOT_W;
      const mapY = (y: number) => PAD_T + PLOT_H - ((y - yMin) / (yMax - yMin || 1)) * PLOT_H;
      const xTicks = buildTicks(xMin, xMax, 6);
      const yTicks = buildTicks(yMin, yMax, 5);
      const hovered = hoverIdx !== null && pts[hoverIdx] ? pts[hoverIdx] : null;

      const linePath =
        spec.kind === 'line'
          ? pts
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.x).toFixed(2)} ${mapY(p.y).toFixed(2)}`)
              .join(' ')
          : '';

      return (
        <>
          {yTicks.map((t, i) => {
            const py = mapY(t);
            return (
              <g key={`yt-${i}`}>
                <line
                  x1={PAD_L}
                  x2={PAD_L + PLOT_W}
                  y1={py}
                  y2={py}
                  stroke={i === 0 ? '#CBD5E1' : '#E2E8F0'}
                  strokeDasharray={i === 0 ? undefined : '3 3'}
                  strokeWidth={1}
                />
                <text
                  x={PAD_L - 8}
                  y={py + 3.5}
                  textAnchor="end"
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {fmtAxis(t)}
                </text>
              </g>
            );
          })}

          {xTicks.map((t, i) => {
            const px = mapX(t);
            return (
              <g key={`xt-${i}`}>
                <line
                  x1={px}
                  x2={px}
                  y1={PAD_T + PLOT_H}
                  y2={PAD_T + PLOT_H + 5}
                  stroke="#CBD5E1"
                  strokeWidth={1}
                />
                <text
                  x={px}
                  y={PAD_T + PLOT_H + 18}
                  textAnchor="middle"
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {fmtAxis(t)}
                </text>
              </g>
            );
          })}

          <line
            x1={PAD_L}
            x2={PAD_L}
            y1={PAD_T}
            y2={PAD_T + PLOT_H}
            stroke="#CBD5E1"
            strokeWidth={1}
          />

          {/* Line path */}
          {spec.kind === 'line' && linePath && (
            <path d={linePath} fill="none" stroke="#1D4ED8" strokeWidth={2.25} strokeLinejoin="round" />
          )}

          {/* OLS Regression line */}
          {spec.kind === 'scatter' && regression && (
            <line
              x1={mapX(rawXMin)}
              y1={mapY(regression.slope * rawXMin + regression.intercept)}
              x2={mapX(rawXMax)}
              y2={mapY(regression.slope * rawXMax + regression.intercept)}
              stroke="#0D9488"
              strokeWidth={2}
              strokeDasharray="6 3"
            />
          )}

          {/* Data points */}
          {pts.map((pt, idx) => {
            const cx = mapX(pt.x);
            const cy = mapY(pt.y);
            const isHovered = hoverIdx === idx;
            return (
              <circle
                key={`pt-${idx}`}
                cx={cx}
                cy={cy}
                r={isHovered ? 6 : spec.kind === 'scatter' ? 4.8 : 3.8}
                fill={isHovered ? '#0D9488' : '#1D4ED8'}
                stroke="#FFFFFF"
                strokeWidth={1.75}
                className="cursor-pointer transition-all"
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
              />
            );
          })}

          {hovered && (
            <g pointerEvents="none">
              {(() => {
                const cx = mapX(hovered.x);
                const cy = mapY(hovered.y);
                const bx = Math.min(PAD_L + PLOT_W - 156, Math.max(PAD_L + 6, cx + 10));
                const by = Math.max(PAD_T + 4, cy - 38);
                return (
                  <g>
                    <rect
                      x={bx}
                      y={by}
                      width={150}
                      height={hovered.label ? 48 : 36}
                      rx={6}
                      fill="#0F172A"
                      fillOpacity={0.94}
                    />
                    {hovered.label && (
                      <text
                        x={bx + 8}
                        y={by + 14}
                        fill="#FFFFFF"
                        fontSize="10"
                        fontWeight="600"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        {hovered.label.slice(0, 18)}
                      </text>
                    )}
                    <text
                      x={bx + 8}
                      y={by + (hovered.label ? 28 : 14)}
                      fill="#E2E8F0"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      x = {fmtStat(hovered.x, 3)}
                    </text>
                    <text
                      x={bx + 8}
                      y={by + (hovered.label ? 42 : 28)}
                      fill="#93C5FD"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      y = {fmtStat(hovered.y, 3)}
                    </text>
                  </g>
                );
              })()}
            </g>
          )}
        </>
      );
    }

    return null;
  };

  const xAxisTitle = spec.xLabel || (spec.kind === 'distribution' ? 'x' : '');
  const yAxisTitle =
    spec.yLabel ||
    (spec.kind === 'distribution' ? (dist?.discrete ? 'P(X = k)' : 'Density f(x)') : '');

  return (
    <div
      data-testid="retrieved-graph-card"
      className="bg-[#F8FAFC] border border-[#DCE3EE] rounded-xl overflow-hidden"
    >
      {/* Card Header */}
      <div className="px-4 py-3 bg-white border-b border-[#DCE3EE] flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <HeaderIcon className="w-4 h-4 text-[#1D4ED8] shrink-0" />
            <h4 className="font-display text-sm font-semibold text-[#0F172A] truncate">
              {spec.title}
            </h4>
          </div>
          {(spec.subtitle || dist?.familyLabel) && (
            <p className="mt-0.5 font-mono text-[11px] text-[#64748B] truncate">
              {spec.subtitle || dist?.familyLabel}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {citation && onInspectCitation && (
            <button
              type="button"
              onClick={onInspectCitation}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-md transition-colors"
              title={`Inspect source [${citation.index}] ${citation.filename}`}
            >
              <span>[{citation.index}]</span>
              <span className="max-w-[120px] truncate">{citation.filename}</span>
              <ExternalLink className="w-3 h-3 shrink-0" />
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadSvg}
            aria-label={`Download ${spec.title} as SVG`}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#CBD5E1] rounded-md transition-colors"
          >
            <Download className="w-3 h-3" />
            <span>SVG</span>
          </button>
        </div>
      </div>

      {/* SVG Plot Area */}
      <div className="bg-white px-2 pt-2 pb-1">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          role="img"
          aria-label={spec.title}
          className="w-full h-auto block select-none"
        >
          <rect x={0} y={0} width={SVG_W} height={SVG_H} fill="#FFFFFF" />
          {renderPlot()}
          {xAxisTitle && (
            <text
              x={PAD_L + PLOT_W / 2}
              y={SVG_H - 8}
              textAnchor="middle"
              fill="#475569"
              fontSize="11"
              fontWeight="500"
              fontFamily="DM Sans, sans-serif"
            >
              {xAxisTitle}
            </text>
          )}
          {yAxisTitle && (
            <text
              x={16}
              y={PAD_T + PLOT_H / 2}
              textAnchor="middle"
              fill="#475569"
              fontSize="11"
              fontWeight="500"
              fontFamily="DM Sans, sans-serif"
              transform={`rotate(-90 16 ${PAD_T + PLOT_H / 2})`}
            >
              {yAxisTitle}
            </text>
          )}
        </svg>
      </div>

      {/* Computed Statistics Strip */}
      <div className="px-4 py-2.5 bg-[#F8FAFC] border-t border-[#DCE3EE] flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] font-mono tabular-nums text-[#475569]">
        {spec.kind === 'distribution' && dist && (
          <>
            <span className="font-semibold text-[#0F172A]">{dist.familyLabel}</span>
            {dist.mean !== null && <span>μ = {fmtStat(dist.mean, 3)}</span>}
            {dist.stdDev !== null && <span>σ = {fmtStat(dist.stdDev, 3)}</span>}
            {dist.shadedProbability !== null && dist.shadeLabel && (
              <span className="font-semibold text-[#0F766E]">
                {dist.shadeLabel} = {(dist.shadedProbability * 100).toFixed(2)}% (
                {dist.shadedProbability.toFixed(4)})
              </span>
            )}
          </>
        )}

        {spec.kind === 'scatter' && spec.points && (
          <>
            <span className="font-semibold text-[#0F172A]">n = {spec.points.length} pairs</span>
            {regression && (
              <>
                <span className="font-semibold text-[#0F766E]">
                  ŷ = {fmtStat(regression.slope, 3)}x{' '}
                  {regression.intercept >= 0 ? '+' : '−'}{' '}
                  {fmtStat(Math.abs(regression.intercept), 3)}
                </span>
                <span>r = {fmtStat(regression.r, 4)}</span>
                <span>R² = {fmtStat(regression.rSquared, 4)}</span>
              </>
            )}
          </>
        )}

        {(spec.kind === 'histogram' || spec.kind === 'bar') && spec.bars && (
          <>
            <span className="font-semibold text-[#0F172A]">
              {spec.bars.length} {spec.kind === 'histogram' ? 'bins' : 'categories'}
            </span>
            <span>
              Total = {fmtStat(spec.bars.reduce((acc, b) => acc + b.value, 0), 3)}
            </span>
            <span>Peak = {fmtStat(Math.max(...spec.bars.map((b) => b.value)), 3)}</span>
          </>
        )}

        {spec.kind === 'line' && spec.points && (
          <>
            <span className="font-semibold text-[#0F172A]">{spec.points.length} points</span>
            <span>Min y = {fmtStat(Math.min(...spec.points.map((p) => p.y)), 3)}</span>
            <span>Max y = {fmtStat(Math.max(...spec.points.map((p) => p.y)), 3)}</span>
          </>
        )}
      </div>
    </div>
  );
};
