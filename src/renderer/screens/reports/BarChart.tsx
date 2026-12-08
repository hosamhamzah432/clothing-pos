import { useEffect, useRef, useState } from 'react';

export interface Bar {
  key: string;
  /** Short axis label (may be empty to skip). */
  tick: string;
  value: number;
  /** Tooltip lines: the first is the heading. */
  tip: string[];
}

/** Round axis steps (1, 2, 2.5, 5 × 10ⁿ) so gridlines land on readable amounts. */
function niceStep(range: number, count: number): number {
  const raw = range / Math.max(1, count);
  const pow = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
}

export function BarChart({
  bars,
  height = 220,
  formatAxis,
  rtl,
  label,
  maxTicks = 14,
}: {
  bars: Bar[];
  height?: number;
  formatAxis(v: number, step: number): string;
  rtl: boolean;
  label: string;
  maxTicks?: number;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const axisW = 64;
  const padTop = 10;
  const padBottom = 24;
  const plotW = Math.max(0, width - axisW);
  const plotH = height - padTop - padBottom;

  const maxV = Math.max(0, ...bars.map((b) => b.value));
  const minV = Math.min(0, ...bars.map((b) => b.value));
  const step = niceStep(maxV - minV || 1, 4);
  const top = Math.ceil(maxV / step) * step || step;
  const bottom = Math.floor(minV / step) * step;
  const y = (v: number) => padTop + ((top - v) / (top - bottom)) * plotH;
  const ticks: number[] = [];
  for (let v = bottom; v <= top + step / 2; v += step) ticks.push(v);

  const n = bars.length;
  const slot = n ? plotW / n : 0;
  const gap = Math.max(2, Math.min(10, slot * 0.25));
  const bw = Math.max(1, Math.min(44, slot - gap));
  const plotX0 = rtl ? 0 : axisW;
  const xOf = (i: number) => plotX0 + (rtl ? n - 1 - i : i) * slot + (slot - bw) / 2;
  const every = Math.max(1, Math.ceil(n / maxTicks));
  const r = Math.min(4, bw / 2);

  /** A bar with rounded ends away from the baseline. */
  const barPath = (x: number, v: number) => {
    const y0 = y(0);
    const y1 = y(v);
    const h = Math.abs(y1 - y0);
    if (h < 0.5) return '';
    const rr = Math.min(r, h);
    if (v >= 0) {
      return `M${x},${y0}V${y1 + rr}Q${x},${y1} ${x + rr},${y1}H${x + bw - rr}Q${x + bw},${y1} ${x + bw},${y1 + rr}V${y0}Z`;
    }
    return `M${x},${y0}V${y1 - rr}Q${x},${y1} ${x + rr},${y1}H${x + bw - rr}Q${x + bw},${y1} ${x + bw},${y1 - rr}V${y0}Z`;
  };

  const h = hover === null ? null : bars[hover];
  const tipX = hover === null ? 0 : xOf(hover) + bw / 2;

  return (
    <div className="bar-chart" ref={wrap} style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
          {ticks.map((v) => (
            <g key={v}>
              <line className={v === 0 ? 'bc-base' : 'bc-grid'} x1={plotX0} x2={plotX0 + plotW} y1={y(v)} y2={y(v)} />
              <text className="bc-axis" x={rtl ? width - 4 : axisW - 8} y={y(v)} dy="0.32em" textAnchor="end" direction="ltr">
                {formatAxis(v, step)}
              </text>
            </g>
          ))}
          {bars.map((b, i) => (
            <g key={b.key}>
              <path className={b.value < 0 ? 'bc-bar bc-neg' : hover === i ? 'bc-bar bc-on' : 'bc-bar'} d={barPath(xOf(i), b.value)} />
              {i % every === 0 && b.tick && (
                <text className="bc-axis" x={xOf(i) + bw / 2} y={height - 6} textAnchor="middle">
                  {b.tick}
                </text>
              )}
              {/* Hit target: the whole column, bigger than the bar. */}
              <rect
                x={plotX0 + (rtl ? n - 1 - i : i) * slot}
                y={padTop}
                width={slot}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
              />
            </g>
          ))}
        </svg>
      )}
      {h && (
        <div
          className="bc-tip"
          style={{ left: Math.min(Math.max(tipX, 90), width - 90), top: Math.max(0, Math.min(y(Math.max(h.value, 0)), plotH) - 8) }}
          role="status"
        >
          <strong>{h.tip[0]}</strong>
          {h.tip.slice(1).map((line) => (
            <span key={line}>{line}</span>
          ))}
        </div>
      )}
    </div>
  );
}
