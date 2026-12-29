import { useRef, useState, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  /** The key that picks it. */
  hotkey?: number | undefined;
  picked: boolean;
  /** It would be refused right now. It can still be tapped, to learn why. */
  faint?: boolean;
  onPick: () => void;
  onDrop: (district: string) => void;
}

const dragFrom = 8; // pixels; less than this is a shaky tap

/** A card, tool or call: tap it, or drag it onto a district. */
export function PickButton({ children, hotkey, picked, faint = false, onPick, onDrop }: Props) {
  const from = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const [shift, setShift] = useState<{ x: number; y: number }>();
  const stop = () => {
    from.current = null;
    setShift(undefined);
  };
  return (
    <button
      className={`pick${faint ? " faint" : ""}${shift ? " dragging" : ""}`}
      aria-pressed={picked}
      aria-keyshortcuts={hotkey ? String(hotkey) : undefined}
      style={shift && { transform: `translate(${String(shift.x)}px, ${String(shift.y)}px)` }}
      onClick={() => {
        if (!dragged.current) onPick();
        dragged.current = false;
      }}
      onPointerDown={(e) => {
        dragged.current = false;
        from.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={(e) => {
        if (!from.current) return;
        const x = e.clientX - from.current.x;
        const y = e.clientY - from.current.y;
        if (!dragged.current && Math.hypot(x, y) < dragFrom) return;
        if (!dragged.current) {
          dragged.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        setShift({ x, y });
      }}
      onPointerUp={(e) => {
        if (dragged.current) {
          const under = document.elementsFromPoint(e.clientX, e.clientY);
          const district = under.map((el) => el.closest("[data-district]")?.getAttribute("data-district")).find(Boolean);
          if (district) onDrop(district);
        }
        stop();
      }}
      onPointerCancel={stop}
    >
      {hotkey && <kbd>{hotkey}</kbd>}
      {children}
    </button>
  );
}
