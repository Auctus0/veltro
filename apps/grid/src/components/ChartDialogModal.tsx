import { useEffect, useState } from "react";
import { Modal } from "@veltro/ui";
import type { ChartSpec, ChartType } from "../types/grid.ts";

export interface ChartDialogModalProps {
  open: boolean;
  initialChart: ChartSpec | null;
  defaultType: ChartType;
  defaultRange: string;
  onClose: () => void;
  onSave: (spec: ChartSpec, isEdit: boolean) => void;
}

export function ChartDialogModal({
  open,
  initialChart,
  defaultType,
  defaultRange,
  onClose,
  onSave,
}: ChartDialogModalProps) {
  const [title, setTitle] = useState("Satış Grafiği");
  const [chartType, setChartType] = useState<ChartType>(defaultType);
  const [dataRange, setDataRange] = useState(defaultRange);

  useEffect(() => {
    if (!open) return;
    if (initialChart) {
      setTitle(initialChart.title);
      setChartType(initialChart.chart_type);
      setDataRange(initialChart.data_range);
    } else {
      setTitle("Grafik");
      setChartType(defaultType);
      setDataRange(defaultRange || "A1:B5");
    }
  }, [open, initialChart, defaultType, defaultRange]);

  const handleSubmit = () => {
    const spec: ChartSpec = initialChart
      ? {
          ...initialChart,
          title: title.trim() || "Grafik",
          chart_type: chartType,
          data_range: dataRange.trim() || "A1:B5",
        }
      : {
          id: `chart-${Date.now()}`,
          chart_type: chartType,
          title: title.trim() || "Grafik",
          data_range: dataRange.trim() || "A1:B5",
          x: 240,
          y: 48,
          width: 400,
          height: 260,
        };
    onSave(spec, Boolean(initialChart));
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initialChart ? "Grafiği Düzenle" : "Grafik Ekle"}
      size="sm"
      footer={
        <>
          <button type="button" className="veltro-btn" onClick={onClose}>
            İptal
          </button>
          <button type="button" className="veltro-btn veltro-btn--primary" onClick={handleSubmit}>
            {initialChart ? "Güncelle" : "Ekle"}
          </button>
        </>
      }
    >
      <div className="veltro-form-grid">
        <label className="veltro-form-field">
          <span>Grafik Türü</span>
          <select
            className="veltro-select"
            value={chartType}
            onChange={(e) => setChartType(e.target.value as ChartType)}
          >
            <option value="Bar">Çubuk Grafik</option>
            <option value="Line">Çizgi Grafik</option>
            <option value="Pie">Pasta Grafik</option>
          </select>
        </label>

        <label className="veltro-form-field">
          <span>Grafik Başlığı</span>
          <input
            type="text"
            className="veltro-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Grafik başlığı"
          />
        </label>

        <label className="veltro-form-field">
          <span>Veri Aralığı (Ör. A1:B6)</span>
          <input
            type="text"
            className="veltro-input"
            value={dataRange}
            onChange={(e) => setDataRange(e.target.value.toUpperCase())}
            placeholder="A1:B6"
          />
        </label>
      </div>
    </Modal>
  );
}
