"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedFace extends Box {
  confidence: number;
  neighbors: number;
}

/**
 * Pick the person being protected.
 *
 * Detection proposes; the creator decides. Drawing a box by hand is a
 * first-class path, not an error recovery: the detector is a 2001 algorithm
 * and it will miss people, and "the software could not find you" is not an
 * acceptable reason to be unable to claim your own face.
 */
export function FaceSelector({
  src,
  naturalWidth,
  naturalHeight,
  faces,
  selected,
  onSelect,
  detecting,
}: {
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  faces: DetectedFace[];
  selected: Box | null;
  onSelect: (box: Box | null) => void;
  detecting: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [drawing, setDrawing] = useState<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<Box | null>(null);

  const measure = useCallback(() => {
    const el = wrapRef.current;
    if (!el || !naturalWidth) return;
    setScale(el.clientWidth / naturalWidth);
  }, [naturalWidth]);

  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  const toImageSpace = (event: React.MouseEvent) => {
    const rect = wrapRef.current!.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / scale,
      y: (event.clientY - rect.top) / scale,
    };
  };

  const onMouseDown = (event: React.MouseEvent) => {
    if (event.button !== 0) return;
    const point = toImageSpace(event);
    setDrawing(point);
    setDraft(null);
  };

  const onMouseMove = (event: React.MouseEvent) => {
    if (!drawing) return;
    const point = toImageSpace(event);
    setDraft({
      x: Math.round(Math.min(drawing.x, point.x)),
      y: Math.round(Math.min(drawing.y, point.y)),
      width: Math.round(Math.abs(point.x - drawing.x)),
      height: Math.round(Math.abs(point.y - drawing.y)),
    });
  };

  const onMouseUp = () => {
    if (draft && draft.width > 16 && draft.height > 16) onSelect(draft);
    setDrawing(null);
    setDraft(null);
  };

  const isSelected = (face: Box) =>
    selected != null &&
    Math.abs(selected.x - face.x) < 2 &&
    Math.abs(selected.y - face.y) < 2 &&
    Math.abs(selected.width - face.width) < 2;

  const box = draft ?? selected;

  return (
    <div className="panel overflow-hidden">
      <div
        ref={wrapRef}
        className="relative cursor-crosshair select-none"
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={() => {
          setDrawing(null);
          setDraft(null);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt="Image being protected"
          className="block w-full"
          onLoad={measure}
          draggable={false}
        />

        {detecting && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <div
              className="scan-bar h-16 w-full"
              style={{
                background:
                  "linear-gradient(to bottom, transparent, rgba(200,168,106,0.3), transparent)",
              }}
            />
          </div>
        )}

        {faces.map((face, i) => {
          const active = isSelected(face);
          return (
            <button
              key={`${face.x}-${face.y}-${i}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect(active ? null : face);
              }}
              onMouseDown={(e) => e.stopPropagation()}
              aria-pressed={active}
              aria-label={`Select detected face ${i + 1}`}
              className="absolute transition-colors"
              style={{
                left: face.x * scale,
                top: face.y * scale,
                width: face.width * scale,
                height: face.height * scale,
                border: `2px solid ${active ? "var(--color-stamp-allow)" : "var(--color-foil)"}`,
                background: active ? "rgba(47,125,91,0.18)" : "rgba(200,168,106,0.06)",
              }}
            >
              <span
                className="absolute -top-5 left-0 rounded-[2px] px-1 font-mono text-[0.58rem] font-bold"
                style={{
                  background: active ? "var(--color-stamp-allow)" : "var(--color-foil)",
                  color: "var(--color-ink-900)",
                }}
              >
                {active ? "PROTECTED" : `FACE ${i + 1} · ${face.confidence}`}
              </span>
            </button>
          );
        })}

        {box && !faces.some((f) => isSelected(f)) && (
          <div
            className="pointer-events-none absolute border-2 border-stamp-allow"
            style={{
              left: box.x * scale,
              top: box.y * scale,
              width: box.width * scale,
              height: box.height * scale,
              background: "rgba(47,125,91,0.18)",
            }}
          >
            <span className="absolute -top-5 left-0 rounded-[2px] bg-stamp-allow px-1 font-mono text-[0.58rem] font-bold text-ink-900">
              PROTECTED
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-600 px-3 py-2">
        <p className="font-mono text-[0.65rem] text-fg-faint">
          {detecting
            ? "Scanning for faces…"
            : faces.length > 0
              ? `${faces.length} face${faces.length === 1 ? "" : "s"} found · click yours, or drag a box`
              : "No faces detected — drag a box around the person you are protecting"}
          {naturalHeight > 0 && ` · ${naturalWidth}×${naturalHeight}`}
        </p>
        {selected && (
          <button
            type="button"
            className="btn btn-ghost px-2 py-1 text-[0.65rem]"
            onClick={() => onSelect(null)}
          >
            Clear selection
          </button>
        )}
      </div>
    </div>
  );
}
