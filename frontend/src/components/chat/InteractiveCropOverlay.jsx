import { useRef } from "react";
import { applyCropBoxDrag, clampCropBox } from "../../utils/mediaEditorHelpers";

const HANDLES = [
  { id: "nw", style: { top: -6, left: -6, cursor: "nwse-resize" } },
  { id: "n", style: { top: -6, left: "50%", transform: "translateX(-50%)", cursor: "ns-resize" } },
  { id: "ne", style: { top: -6, right: -6, cursor: "nesw-resize" } },
  { id: "e", style: { top: "50%", right: -6, transform: "translateY(-50%)", cursor: "ew-resize" } },
  { id: "se", style: { bottom: -6, right: -6, cursor: "nwse-resize" } },
  { id: "s", style: { bottom: -6, left: "50%", transform: "translateX(-50%)", cursor: "ns-resize" } },
  { id: "sw", style: { bottom: -6, left: -6, cursor: "nesw-resize" } },
  { id: "w", style: { top: "50%", left: -6, transform: "translateY(-50%)", cursor: "ew-resize" } },
];

export default function InteractiveCropOverlay({ box, onChange, label = "Interactive crop area" }) {
  const containerRef = useRef(null);
  const dragRef = useRef(null);
  const safeBox = clampCropBox(box);

  const getPctPoint = (ev) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100)),
      y: Math.max(0, Math.min(100, ((ev.clientY - rect.top) / rect.height) * 100)),
    };
  };

  const beginDrag = (ev, handle) => {
    ev.stopPropagation();
    ev.preventDefault();
    const p = getPctPoint(ev);
    containerRef.current?.setPointerCapture?.(ev.pointerId);
    dragRef.current = {
      pointerId: ev.pointerId,
      handle,
      startX: p.x,
      startY: p.y,
      startBox: safeBox,
    };
  };

  const handlePointerMove = (ev) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== ev.pointerId) return;
    ev.preventDefault();
    const p = getPctPoint(ev);
    if (drag.handle === "draw") {
      const left = Math.min(drag.startX, p.x);
      const top = Math.min(drag.startY, p.y);
      const w = Math.max(5, Math.abs(p.x - drag.startX));
      const h = Math.max(5, Math.abs(p.y - drag.startY));
      onChange?.(clampCropBox({ x: left, y: top, w, h }));
      return;
    }
    const dx = p.x - drag.startX;
    const dy = p.y - drag.startY;
    onChange?.(applyCropBoxDrag(drag.startBox, drag.handle, dx, dy));
  };

  const endDrag = (ev) => {
    if (dragRef.current?.pointerId === ev.pointerId) {
      containerRef.current?.releasePointerCapture?.(ev.pointerId);
      dragRef.current = null;
    }
  };

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={label}
      onPointerDown={(ev) => beginDrag(ev, "draw")}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 4,
        cursor: "crosshair",
        touchAction: "none",
        userSelect: "none",
        overflow: "hidden",
        borderRadius: 10,
      }}
    >
      <div
        role="group"
        aria-label="Selected crop region"
        onPointerDown={(ev) => beginDrag(ev, "move")}
        style={{
          position: "absolute",
          left: `${safeBox.x}%`,
          top: `${safeBox.y}%`,
          width: `${safeBox.w}%`,
          height: `${safeBox.h}%`,
          border: "2px solid var(--accent-cyan, #22d3ee)",
          boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.52)",
          cursor: "move",
          boxSizing: "border-box",
        }}
      >
        {/* Rule-of-thirds guides */}
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            backgroundImage:
              "linear-gradient(to right, rgba(255,255,255,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.22) 1px, transparent 1px)",
            backgroundSize: "33.333% 33.333%",
          }}
        />
        <span
          style={{
            position: "absolute",
            top: 4,
            left: 4,
            padding: "2px 6px",
            borderRadius: 4,
            background: "rgba(15, 23, 42, 0.78)",
            color: "#e2e8f0",
            fontSize: 10,
            fontWeight: 600,
            pointerEvents: "none",
          }}
        >
          {Math.round(safeBox.w)}% × {Math.round(safeBox.h)}%
        </span>
        {HANDLES.map(({ id, style }) => (
          <button
            key={id}
            type="button"
            tabIndex={-1}
            aria-label={`Resize crop ${id}`}
            onPointerDown={(ev) => beginDrag(ev, id)}
            style={{
              position: "absolute",
              width: 12,
              height: 12,
              padding: 0,
              borderRadius: 999,
              border: "2px solid #0f172a",
              background: "var(--accent-cyan, #22d3ee)",
              touchAction: "none",
              ...style,
            }}
          />
        ))}
      </div>
    </div>
  );
}
