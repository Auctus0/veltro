import { useMemo } from "react";

export const MM_TO_PX = 96 / 25.4;

interface RulerProps {
  orientation: "horizontal" | "vertical";
  lengthMm: number;
  marginStartMm: number;
  marginEndMm: number;
  scale: number;
}

export function Ruler({
  orientation,
  lengthMm,
  marginStartMm,
  marginEndMm,
  scale,
}: RulerProps) {
  const lengthPx = lengthMm * MM_TO_PX * scale;
  const startMarginPx = marginStartMm * MM_TO_PX * scale;
  const endMarginPx = marginEndMm * MM_TO_PX * scale;

  const ticks = useMemo(() => {
    const items: Array<{ offsetPx: number; isCm: boolean; isHalfCm: boolean; label?: string }> = [];
    const minStep = Math.ceil(-marginStartMm / 2.5);
    const maxStep = Math.floor((lengthMm - marginStartMm) / 2.5);

    for (let step = minStep; step <= maxStep; step += 1) {
      const absMm = marginStartMm + step * 2.5;
      const isCm = step % 4 === 0;
      const isHalfCm = !isCm && step % 2 === 0;
      const cmVal = Math.round(step / 4);
      const showLabel = isCm && absMm >= 3 && absMm <= lengthMm - 5;

      items.push({
        offsetPx: absMm * MM_TO_PX * scale,
        isCm,
        isHalfCm,
        label: showLabel ? String(cmVal) : undefined,
      });
    }
    return items;
  }, [lengthMm, marginStartMm, scale]);

  if (orientation === "horizontal") {
    return (
      <div
        className="write-ruler write-ruler--horizontal"
        style={{ width: `${lengthPx}px` }}
        aria-hidden="true"
      >
        <div
          className="write-ruler-margin write-ruler-margin--left"
          style={{ width: `${startMarginPx}px` }}
        />
        <div
          className="write-ruler-margin write-ruler-margin--right"
          style={{ width: `${endMarginPx}px` }}
        />
        {ticks.map((tick, idx) => (
          <div
            key={idx}
            className={`write-ruler-tick${tick.isCm ? " is-cm" : tick.isHalfCm ? " is-half" : ""}`}
            style={{ left: `${tick.offsetPx}px` }}
          >
            {tick.label ? <span className="write-ruler-label">{tick.label}</span> : null}
          </div>
        ))}
        <div
          className="write-ruler-marker"
          style={{ left: `${startMarginPx}px` }}
          title="Sol Kenar Boşluğu"
        />
        <div
          className="write-ruler-marker"
          style={{ left: `${Math.max(0, lengthPx - endMarginPx)}px` }}
          title="Sağ Kenar Boşluğu"
        />
      </div>
    );
  }

  return (
    <div
      className="write-ruler write-ruler--vertical"
      style={{ height: `${lengthPx}px` }}
      aria-hidden="true"
    >
      <div
        className="write-ruler-margin write-ruler-margin--top"
        style={{ height: `${startMarginPx}px` }}
      />
      <div
        className="write-ruler-margin write-ruler-margin--bottom"
        style={{ height: `${endMarginPx}px` }}
      />
      {ticks.map((tick, idx) => (
        <div
          key={idx}
          className={`write-ruler-tick${tick.isCm ? " is-cm" : tick.isHalfCm ? " is-half" : ""}`}
          style={{ top: `${tick.offsetPx}px` }}
        >
          {tick.label ? <span className="write-ruler-label">{tick.label}</span> : null}
        </div>
      ))}
      <div
        className="write-ruler-marker"
        style={{ top: `${startMarginPx}px` }}
        title="Üst Kenar Boşluğu"
      />
      <div
        className="write-ruler-marker"
        style={{ top: `${Math.max(0, lengthPx - endMarginPx)}px` }}
        title="Alt Kenar Boşluğu"
      />
    </div>
  );
}
