"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * Image intake. Drag, click, or paste — paste matters because the fastest way
 * to test whether a watermark survived a screenshot is to take one and hit
 * ctrl-V.
 */
export function Dropzone({
  file,
  onFile,
  label,
  hint,
  children,
}: {
  file: File | null;
  onFile: (file: File | null) => void;
  label: string;
  hint?: string;
  children?: React.ReactNode;
}) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Derived, not stored: the preview is a pure function of the file. The only
  // thing needing an effect is releasing the object URL afterwards.
  const preview = useMemo(
    () => (file ? URL.createObjectURL(file) : null),
    [file],
  );
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  const accept = useCallback(
    (list: FileList | null) => {
      const candidate = list?.[0];
      if (candidate && candidate.type.startsWith("image/")) onFile(candidate);
    },
    [onFile],
  );

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const item = Array.from(event.clipboardData?.items ?? []).find((i) =>
        i.type.startsWith("image/"),
      );
      const pasted = item?.getAsFile();
      if (pasted) onFile(pasted);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [onFile]);

  if (file && preview) {
    return (
      <div className="panel overflow-hidden">
        <div className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={preview}
            alt={file.name}
            className="max-h-[420px] w-full bg-ink-900 object-contain"
          />
          {children}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-ink-600 px-3 py-2">
          <p className="truncate font-mono text-[0.68rem] text-fg-dim">
            {file.name} · {(file.size / 1024).toFixed(0)} KB
          </p>
          <button
            type="button"
            className="btn btn-ghost px-2.5 py-1 text-[0.68rem]"
            onClick={() => onFile(null)}
          >
            Replace
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        accept(e.dataTransfer.files);
      }}
      className={`panel flex flex-col items-center justify-center gap-3 px-6 py-14 text-center transition-colors ${
        dragging ? "border-foil bg-ink-700" : "border-dashed"
      }`}
    >
      <svg width="36" height="36" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4 15v3a2 2 0 002 2h12a2 2 0 002-2v-3"
          stroke="var(--color-foil-dim)"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <div>
        <p className="doc-title text-[1.05rem] text-fg">{label}</p>
        {hint && <p className="mt-1 text-[0.82rem] text-fg-dim">{hint}</p>}
      </div>
      <button
        type="button"
        className="btn btn-ghost"
        onClick={() => inputRef.current?.click()}
      >
        Choose file
      </button>
      <p className="font-mono text-[0.62rem] text-fg-faint">
        or drag one here, or paste from the clipboard
      </p>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => accept(e.target.files)}
      />
    </div>
  );
}
