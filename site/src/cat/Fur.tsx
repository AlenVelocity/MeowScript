"use client";

import { useEffect, useRef } from "react";
import { type Coat, FurPatch } from "./pelt";

interface Props {
  coat: Coat;
  className?: string;
  /** Lets the pointer comb this patch. */
  pettable?: boolean;
  /** Called with how far the pointer moved over the fur, in pixels. */
  onPet?: (distance: number, x: number, y: number) => void;
}

// Fills its nearest positioned ancestor, which also acts as the area that can be stroked.
export function Fur({ coat, className = "", pettable = false, onPet }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onPetRef = useRef(onPet);
  useEffect(() => {
    onPetRef.current = onPet;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;
    const patch = new FurPatch(canvas, host, coat);
    let ready = false;
    let near = false;
    let stale = true;
    let timer = 0;

    const layout = () => {
      if (!near || !stale || !ready) return;
      if (patch.layout()) {
        stale = false;
        host.dataset.furred = "true";
        canvas.style.opacity = "1";
      }
    };
    // Lettering is painted into the coat, so the display font has to be there first.
    document.fonts.ready.then(() => {
      ready = true;
      layout();
    });
    const resize = new ResizeObserver(() => {
      stale = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(layout, 120);
    });
    resize.observe(canvas);
    const visible = new IntersectionObserver(
      ([entry]) => {
        near = entry.isIntersecting;
        layout();
      },
      { rootMargin: "600px 0px" },
    );
    visible.observe(canvas);

    let last: { x: number; y: number } | null = null;
    const move = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest("[data-no-pet]")) {
        last = null;
        return;
      }
      const box = canvas.getBoundingClientRect();
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      if (last) {
        const dx = x - last.x;
        const dy = y - last.y;
        const distance = Math.hypot(dx, dy);
        const steps = Math.min(8, Math.ceil(distance / 30));
        for (let i = 1; i <= steps; i++) {
          patch.stroke(last.x + (dx * i) / steps, last.y + (dy * i) / steps, dx, dy);
        }
        onPetRef.current?.(distance, x, y);
      }
      last = { x, y };
    };
    const leave = () => {
      last = null;
    };
    if (pettable) {
      host.addEventListener("pointermove", move);
      host.addEventListener("pointerleave", leave);
      host.addEventListener("pointerup", leave);
      host.addEventListener("pointercancel", leave);
    }

    return () => {
      window.clearTimeout(timer);
      resize.disconnect();
      visible.disconnect();
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("pointerup", leave);
      host.removeEventListener("pointercancel", leave);
      patch.destroy();
    };
  }, [coat, pettable]);

  return <canvas ref={canvasRef} aria-hidden="true" className={`fur ${className}`} />;
}
