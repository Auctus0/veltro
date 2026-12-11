import { ChevronDown, ChevronUp, StickyNote } from "lucide-react";

export interface SpeakerNotesProps {
  notes: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onChange: (notes: string) => void;
}

export function SpeakerNotes({
  notes,
  collapsed,
  onToggleCollapse,
  onChange,
}: SpeakerNotesProps) {
  return (
    <section
      className={`deck-notes-panel${collapsed ? " is-collapsed" : ""}`}
      aria-label="Konuşmacı Notları"
    >
      <div className="deck-notes-header">
        <button
          type="button"
          className="deck-notes-toggle"
          onClick={onToggleCollapse}
          aria-expanded={!collapsed}
        >
          <StickyNote size={14} />
          <span>Konuşmacı Notları</span>
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
        <span className="deck-notes-meta">{notes.length} karakter</span>
      </div>

      {!collapsed ? (
        <textarea
          className="deck-notes-textarea"
          value={notes}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Bu slayt için konuşmacı notlarınızı buraya yazın..."
          aria-label="Konuşmacı notu metni"
        />
      ) : null}
    </section>
  );
}
