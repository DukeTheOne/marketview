import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  formatMacroPeriod,
  formatMacroValue,
} from '../../core/analytics/macroMetrics';
import type {
  MacroIndicatorDefinition,
  MacroObservation,
} from '../../core/schemas/macro';

export interface MacroHistoryChartProps {
  definition: MacroIndicatorDefinition;
  points: readonly MacroObservation[];
  height?: number;
}

function formatAxisDate(dateStr: string): string {
  const year = dateStr.slice(0, 4);
  const monthNum = Number(dateStr.slice(5, 7));
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const mLabel = months[monthNum - 1] ?? dateStr.slice(5, 7);
  return `${mLabel} ${year}`;
}

export function MacroHistoryChart({
  definition,
  points,
  height = 280,
}: MacroHistoryChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const gradientId = useId().replace(/:/g, '');
  const [svgSize, setSvgSize] = useState({ width: 760, height });
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  useEffect(() => {
    setHoverIndex(null);
  }, [definition.id, points.length]);

  useEffect(() => {
    setSvgSize((prev) => ({ ...prev, height }));
  }, [height]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width >= 200 && rect.height >= 120) {
        setSvgSize({
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    };

    updateSize();
    const observer = new ResizeObserver(() => updateSize());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const chartMetrics = useMemo(() => {
    if (points.length === 0) return null;

    const values = points.map((p) => p.value);
    if (definition.referenceLine) {
      values.push(definition.referenceLine.value);
    }
    if (definition.chartStyle === 'bar') {
      values.push(0);
    }

    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const span = maxVal - minVal;
    const pad = span > 0 ? span * 0.12 : Math.max(0.5, Math.abs(maxVal) * 0.1);
    const domainMin = minVal - pad;
    const domainMax = maxVal + pad;
    const domainSpan = domainMax - domainMin || 1;

    return {
      domainMin,
      domainMax,
      domainSpan,
    };
  }, [points, definition.referenceLine, definition.chartStyle]);

  if (!chartMetrics || points.length === 0) {
    return (
      <div
        data-testid="macro-history-chart"
        style={{ height: `${height}px` }}
        className="flex w-full items-center justify-center rounded-xl border border-slate-800/80 bg-slate-950/70 font-mono text-xs text-slate-500"
      >
        No observations available for selected horizon
      </div>
    );
  }

  const { domainMin, domainMax, domainSpan } = chartMetrics;
  const chartWidth = svgSize.width;
  const chartHeight = svgSize.height;
  const padLeft = 14;
  const padRight = 64;
  const padTop = height < 220 ? 16 : 22;
  const padBottom = height < 220 ? 22 : 28;
  const usableWidth = Math.max(1, chartWidth - padLeft - padRight);
  const usableHeight = Math.max(1, chartHeight - padTop - padBottom);
  const count = points.length;

  const getX = (idx: number) => {
    if (count <= 1) return padLeft + usableWidth / 2;
    return padLeft + (idx / (count - 1)) * usableWidth;
  };

  const getY = (val: number) =>
    padTop + usableHeight - ((val - domainMin) / domainSpan) * usableHeight;

  const latestPoint = points[count - 1]!;
  const isSignColored = definition.deltaSemantic === 'sign_colored';
  const primaryStroke = isSignColored
    ? latestPoint.value >= 0
      ? '#10b981'
      : '#f43f5e'
    : '#38bdf8';

  const zeroY = getY(0);
  const clampedZeroY = Math.max(padTop, Math.min(padTop + usableHeight, zeroY));

  const lineCoords = points
    .map((p, i) => `${getX(i).toFixed(1)},${getY(p.value).toFixed(1)}`)
    .join(' ');
  const areaBaseY = padTop + usableHeight;
  const areaCoords = `${getX(0).toFixed(1)},${areaBaseY.toFixed(1)} ${lineCoords} ${getX(
    count - 1
  ).toFixed(1)},${areaBaseY.toFixed(1)}`;

  const refLine = definition.referenceLine;
  const refY = refLine ? getY(refLine.value) : null;

  const activeHoverPoint =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < count
      ? points[hoverIndex]!
      : null;
  const activeHoverX = hoverIndex !== null ? getX(hoverIndex) : null;
  const activeHoverY = activeHoverPoint ? getY(activeHoverPoint.value) : null;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current || count <= 1) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relativeX = (e.clientX - rect.left) / rect.width;
    const virtualX = relativeX * chartWidth;
    const boundedX = Math.max(padLeft, Math.min(chartWidth - padRight, virtualX));
    const norm = (boundedX - padLeft) / usableWidth;
    const idx = Math.min(count - 1, Math.max(0, Math.round(norm * (count - 1))));
    setHoverIndex(idx);
  };

  const barStep = usableWidth / Math.max(1, count);
  const barWidth = Math.max(2, Math.min(18, barStep * 0.68));

  const firstPoint = points[0]!;
  const midPoint = points[Math.floor((count - 1) / 2)]!;

  return (
    <div
      ref={containerRef}
      data-testid="macro-history-chart"
      style={{ height: `${height}px` }}
      className="relative w-full select-none rounded-xl border border-slate-800/80 bg-slate-950/70 p-2"
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
        className="h-full w-full cursor-crosshair overflow-visible"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIndex(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primaryStroke} stopOpacity="0.25" />
            <stop offset="95%" stopColor={primaryStroke} stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines & Y-axis labels */}
        <line
          x1={padLeft}
          y1={padTop}
          x2={chartWidth - padRight}
          y2={padTop}
          stroke="#1e293b"
          strokeDasharray="2,4"
        />
        <text
          x={chartWidth - padRight + 8}
          y={padTop + 4}
          fill="#64748b"
          fontSize="10"
          fontFamily="monospace"
        >
          {formatMacroValue(domainMax, definition.unit, definition.decimals)}
        </text>

        <line
          x1={padLeft}
          y1={padTop + usableHeight / 2}
          x2={chartWidth - padRight}
          y2={padTop + usableHeight / 2}
          stroke="#1e293b"
          strokeDasharray="2,4"
        />
        <text
          x={chartWidth - padRight + 8}
          y={padTop + usableHeight / 2 + 3}
          fill="#64748b"
          fontSize="10"
          fontFamily="monospace"
        >
          {formatMacroValue(
            (domainMin + domainMax) / 2,
            definition.unit,
            definition.decimals
          )}
        </text>

        <line
          x1={padLeft}
          y1={padTop + usableHeight}
          x2={chartWidth - padRight}
          y2={padTop + usableHeight}
          stroke="#1e293b"
        />
        <text
          x={chartWidth - padRight + 8}
          y={padTop + usableHeight + 3}
          fill="#64748b"
          fontSize="10"
          fontFamily="monospace"
        >
          {formatMacroValue(domainMin, definition.unit, definition.decimals)}
        </text>

        {/* Optional Dashed Reference Line */}
        {refLine && refY !== null && refY >= padTop && refY <= padTop + usableHeight && (
          <g data-testid="macro-reference-line">
            <line
              x1={padLeft}
              y1={refY}
              x2={chartWidth - padRight}
              y2={refY}
              stroke="#94a3b8"
              strokeWidth="1.2"
              strokeDasharray="4,4"
            />
            <text
              x={chartWidth - padRight - 6}
              y={Math.max(padTop + 10, refY - 5)}
              fill="#94a3b8"
              textAnchor="end"
              fontSize="10"
              fontFamily="monospace"
            >
              {refLine.label}
            </text>
          </g>
        )}

        {/* Series Visualization: Bar vs Line */}
        {definition.chartStyle === 'bar' ? (
          <g>
            {points.map((pt, idx) => {
              const cx = getX(idx);
              const valY = getY(pt.value);
              const topY = Math.min(valY, clampedZeroY);
              const barHeight = Math.max(1.5, Math.abs(valY - clampedZeroY));
              const fill = isSignColored
                ? pt.value >= 0
                  ? '#10b981'
                  : '#f43f5e'
                : '#38bdf8';
              const isHovered = hoverIndex === idx;
              return (
                <rect
                  key={pt.date}
                  x={cx - barWidth / 2}
                  y={topY}
                  width={barWidth}
                  height={barHeight}
                  rx="1"
                  fill={fill}
                  fillOpacity={isHovered ? 1 : 0.78}
                />
              );
            })}
          </g>
        ) : (
          <g>
            <polygon points={areaCoords} fill={`url(#${gradientId})`} />
            <polyline
              points={lineCoords}
              fill="none"
              stroke={primaryStroke}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        )}

        {/* X-axis date labels */}
        <text
          x={padLeft}
          y={chartHeight - 5}
          fill="#64748b"
          fontSize="10"
          fontFamily="monospace"
        >
          {formatAxisDate(firstPoint.date)}
        </text>
        {count > 2 && (
          <text
            x={padLeft + usableWidth / 2}
            y={chartHeight - 5}
            fill="#64748b"
            textAnchor="middle"
            fontSize="10"
            fontFamily="monospace"
          >
            {formatAxisDate(midPoint.date)}
          </text>
        )}
        <text
          x={chartWidth - padRight}
          y={chartHeight - 5}
          fill="#64748b"
          textAnchor="end"
          fontSize="10"
          fontFamily="monospace"
        >
          {formatAxisDate(latestPoint.date)}
        </text>

        {/* Hover crosshair */}
        {activeHoverX !== null && activeHoverY !== null && activeHoverPoint && (
          <g>
            <line
              x1={activeHoverX}
              y1={padTop}
              x2={activeHoverX}
              y2={padTop + usableHeight}
              stroke="#94a3b8"
              strokeWidth="1"
              strokeDasharray="2,2"
            />
            <circle
              cx={activeHoverX}
              cy={activeHoverY}
              r="4.5"
              fill={
                isSignColored
                  ? activeHoverPoint.value >= 0
                    ? '#10b981'
                    : '#f43f5e'
                  : primaryStroke
              }
              stroke="#020617"
              strokeWidth="2"
            />
          </g>
        )}
      </svg>

      {/* Hover readout pill */}
      {activeHoverPoint && activeHoverX !== null && (
        <div
          className="pointer-events-none absolute top-2 z-20 flex items-center gap-2 rounded-md border border-slate-700/80 bg-slate-900/95 px-2.5 py-1 font-mono text-xs shadow-lg backdrop-blur-sm"
          style={{
            left: `${Math.min((activeHoverX / chartWidth) * 100, 72)}%`,
          }}
        >
          <span className="text-slate-400">
            {formatMacroPeriod(activeHoverPoint.date, definition.frequency)}
          </span>
          <span className="font-bold text-slate-100">
            {formatMacroValue(
              activeHoverPoint.value,
              definition.unit,
              definition.decimals
            )}
          </span>
        </div>
      )}
    </div>
  );
}
