import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { GripHorizontal, Pencil, Trash2 } from "lucide-react";
import { isCamTheme, isDarkTheme, type ThemeMode } from "@veltro/ui";
import type { ChartDataPayload, ChartSpec, ChartType } from "../types/grid.ts";

const CORPORATE_CHART_COLORS = [
  "#107C41",
  "#185ABD",
  "#C43E1C",
  "#4F6BED",
  "#8764B8",
  "#038387",
];

export interface ChartOverlayCardProps {
  chart: ChartSpec;
  data: ChartDataPayload | null;
  theme: ThemeMode;
  darkCanvas?: boolean;
  onUpdate: (next: ChartSpec) => void;
  onDelete: (id: string) => void;
  onEditClick: (chart: ChartSpec) => void;
}

export function ChartOverlayCard({
  chart,
  data,
  theme,
  darkCanvas = true,
  onUpdate,
  onDelete,
  onEditClick,
}: ChartOverlayCardProps) {
  const [box, setBox] = useState({
    x: chart.x,
    y: chart.y,
    width: chart.width,
    height: chart.height,
  });

  useEffect(() => {
    setBox({
      x: chart.x,
      y: chart.y,
      width: chart.width,
      height: chart.height,
    });
  }, [chart.x, chart.y, chart.width, chart.height]);

  const startDragMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...box };
    let latest = orig;

    const onMove = (ev: MouseEvent) => {
      latest = {
        ...orig,
        x: Math.max(0, Math.round(orig.x + (ev.clientX - startX))),
        y: Math.max(0, Math.round(orig.y + (ev.clientY - startY))),
      };
      setBox(latest);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (latest.x !== chart.x || latest.y !== chart.y) {
        onUpdate({ ...chart, ...latest });
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startResize = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...box };
    let latest = orig;

    const onMove = (ev: MouseEvent) => {
      latest = {
        ...orig,
        width: Math.max(240, Math.round(orig.width + (ev.clientX - startX))),
        height: Math.max(180, Math.round(orig.height + (ev.clientY - startY))),
      };
      setBox(latest);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (latest.width !== chart.width || latest.height !== chart.height) {
        onUpdate({ ...chart, ...latest });
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div
      className="veltro-chart-card"
      style={{
        left: box.x,
        top: box.y,
        width: box.width,
        height: box.height,
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="veltro-chart-header" onMouseDown={startDragMove}>
        <div className="veltro-chart-title-wrap">
          <GripHorizontal size={13} />
          <span className="veltro-chart-title" title={chart.title}>
            {chart.title || "Grafik"}
          </span>
          <span className="veltro-chart-range">{chart.data_range}</span>
        </div>
        <div className="veltro-chart-actions">
          <button
            type="button"
            className="veltro-chart-icon-btn"
            onClick={() => onEditClick(chart)}
            title="Grafiği Düzenle"
            aria-label="Grafiği Düzenle"
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            className="veltro-chart-icon-btn"
            onClick={() => onDelete(chart.id)}
            title="Grafiği Sil"
            aria-label="Grafiği Sil"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      <div className="veltro-chart-body">
        <ChartSvgRenderer
          type={chart.chart_type}
          data={data}
          width={Math.max(200, box.width - 16)}
          height={Math.max(120, box.height - 42)}
          theme={theme}
          darkCanvas={darkCanvas}
        />
      </div>

      <div
        className="veltro-chart-resize-handle"
        onMouseDown={startResize}
        title="Boyutlandır"
        aria-label="Grafiği boyutlandır"
      />
    </div>
  );
}

function ChartSvgRenderer({
  type,
  data,
  width,
  height,
  theme,
  darkCanvas = true,
}: {
  type: ChartType;
  data: ChartDataPayload | null;
  width: number;
  height: number;
  theme: ThemeMode;
  darkCanvas?: boolean;
}) {
  const isDark = isDarkTheme(theme) && darkCanvas;
  const isCam = isCamTheme(theme);
  const textFill = isCam
    ? isDark
      ? "#CFD4DE"
      : "#3B404B"
    : isDark
      ? "#D1D1D1"
      : "#444444";
  const axisStroke = isCam
    ? isDark
      ? "#2C303B"
      : "#D6DBE4"
    : isDark
      ? "#444444"
      : "#D2D0CE";
  const gridStroke = isCam
    ? isDark
      ? "#23262F"
      : "#E4E7ED"
    : isDark
      ? "#2F2F2F"
      : "#EDEBE9";

  if (!data || data.categories.length === 0 || data.series.length === 0) {
    return (
      <div className="veltro-chart-empty">
        Seçilen aralıkta görüntülenecek veri bulunamadı.
      </div>
    );
  }

  const legendH = data.series.length > 1 || type === "Pie" ? 22 : 0;

  if (type === "Pie") {
    const firstSeries = data.series[0];
    const total = firstSeries.values.reduce((acc, v) => acc + Math.max(0, v), 0);
    if (total <= 0) {
      return <div className="veltro-chart-empty">Pasta grafik için pozitif sayısal değer girin.</div>;
    }
    const cx = width * 0.36;
    const cy = height * 0.5;
    const radius = Math.max(28, Math.min(cx - 14, cy - 12));
    let startAngle = -Math.PI / 2;

    const slices = firstSeries.values.map((val, idx) => {
      const safeVal = Math.max(0, val);
      const frac = safeVal / total;
      const angle = frac * Math.PI * 2;
      const endAngle = startAngle + angle;
      const x1 = cx + radius * Math.cos(startAngle);
      const y1 = cy + radius * Math.sin(startAngle);
      const x2 = cx + radius * Math.cos(endAngle);
      const y2 = cy + radius * Math.sin(endAngle);
      const largeArc = angle > Math.PI ? 1 : 0;
      const d =
        frac >= 0.9999
          ? `M ${cx} ${cy - radius} A ${radius} ${radius} 0 1 1 ${cx - 0.01} ${cy - radius} Z`
          : `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
      startAngle = endAngle;
      return {
        d,
        color: CORPORATE_CHART_COLORS[idx % CORPORATE_CHART_COLORS.length],
        label: data.categories[idx] ?? String(idx + 1),
        pct: Math.round(frac * 100),
      };
    });

    return (
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {slices.map((s, idx) => (
          <path
            key={idx}
            d={s.d}
            fill={s.color}
            stroke={isCam ? (isDark ? "#181A20" : "#FFFFFF") : isDark ? "#252525" : "#FFFFFF"}
            strokeWidth={1.5}
          />
        ))}
        {slices.slice(0, 8).map((s, idx) => {
          const ly = 16 + idx * 18;
          const lx = width * 0.68;
          if (ly > height - 8) return null;
          return (
            <g key={idx}>
              <rect x={lx} y={ly - 8} width={10} height={10} fill={s.color} rx={2} />
              <text x={lx + 15} y={ly} fontSize={11} fill={textFill}>
                {`${s.label.slice(0, 14)} (%${s.pct})`}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  const padL = 42;
  const padR = 14;
  const padT = 12;
  const padB = 26 + legendH;
  const plotW = Math.max(60, width - padL - padR);
  const plotH = Math.max(50, height - padT - padB);

  const allVals = data.series.flatMap((s) => s.values);
  const rawMax = Math.max(0, ...allVals);
  const rawMin = Math.min(0, ...allVals);
  const span = Math.max(1, rawMax - rawMin);
  const yOf = (v: number) => padT + plotH - ((v - rawMin) / span) * plotH;
  const zeroY = yOf(0);

  const catCount = data.categories.length;
  const groupW = plotW / Math.max(1, catCount);
  const ticks = 4;

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      {/* Horizontal Gridlines & Y Labels */}
      {Array.from({ length: ticks + 1 }).map((_, i) => {
        const val = rawMin + (span * i) / ticks;
        const y = yOf(val);
        return (
          <g key={i}>
            <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke={gridStroke} strokeWidth={1} />
            <text x={padL - 5} y={y + 3} textAnchor="end" fontSize={10} fill={textFill}>
              {Math.abs(val) >= 1000 ? `${(val / 1000).toFixed(1)}B` : Math.round(val * 10) / 10}
            </text>
          </g>
        );
      })}

      <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke={axisStroke} strokeWidth={1} />
      <line x1={padL} y1={zeroY} x2={padL + plotW} y2={zeroY} stroke={axisStroke} strokeWidth={1} />

      {/* Bars or Lines */}
      {type === "Bar" &&
        data.categories.map((_, cIdx) => {
          const sCount = data.series.length;
          const barW = Math.max(4, Math.min(28, (groupW * 0.72) / Math.max(1, sCount)));
          const groupStart = padL + cIdx * groupW + (groupW - barW * sCount) / 2;
          return data.series.map((s, sIdx) => {
            const val = s.values[cIdx] ?? 0;
            const yTop = Math.min(zeroY, yOf(val));
            const h = Math.max(1, Math.abs(yOf(val) - zeroY));
            const color = CORPORATE_CHART_COLORS[sIdx % CORPORATE_CHART_COLORS.length];
            return (
              <rect
                key={`${cIdx}-${sIdx}`}
                x={groupStart + sIdx * barW}
                y={yTop}
                width={Math.max(2, barW - 1)}
                height={h}
                fill={color}
                rx={1}
              />
            );
          });
        })}

      {type === "Line" &&
        data.series.map((s, sIdx) => {
          const color = CORPORATE_CHART_COLORS[sIdx % CORPORATE_CHART_COLORS.length];
          const pts = data.categories.map((_, cIdx) => {
            const x = padL + cIdx * groupW + groupW / 2;
            const y = yOf(s.values[cIdx] ?? 0);
            return { x, y };
          });
          const d = pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
          return (
            <g key={sIdx}>
              <path d={d} fill="none" stroke={color} strokeWidth={2} />
              {pts.map((p, idx) => (
                <circle key={idx} cx={p.x} cy={p.y} r={3} fill={color} />
              ))}
            </g>
          );
        })}

      {/* X Category Labels */}
      {data.categories.map((cat, idx) => {
        const step = Math.max(1, Math.ceil(catCount / 8));
        if (idx % step !== 0) return null;
        const x = padL + idx * groupW + groupW / 2;
        return (
          <text
            key={idx}
            x={x}
            y={padT + plotH + 14}
            textAnchor="middle"
            fontSize={10}
            fill={textFill}
          >
            {cat.slice(0, 10)}
          </text>
        );
      })}

      {/* Legend */}
      {legendH > 0 &&
        data.series.map((s, idx) => {
          const lx = padL + idx * 96;
          if (lx > width - 40) return null;
          const color = CORPORATE_CHART_COLORS[idx % CORPORATE_CHART_COLORS.length];
          return (
            <g key={idx}>
              <rect x={lx} y={height - 14} width={9} height={9} fill={color} rx={1} />
              <text x={lx + 13} y={height - 6} fontSize={10} fill={textFill}>
                {s.name.slice(0, 12)}
              </text>
            </g>
          );
        })}
    </svg>
  );
}
