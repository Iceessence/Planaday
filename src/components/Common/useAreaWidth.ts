// Prompt 2.4.1: the width of a module area, shared by the settings host (side columns) and the composition primitives
// (side-by-side arrangements). Measured on the element with ResizeObserver, or on the window where that is missing.
import { useEffect, useState, type RefObject } from 'react';

export function useAreaWidth(ref: RefObject<HTMLElement | null> | undefined, active = true): number {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth));
  useEffect(() => {
    if (!active) return undefined;
    const element = ref?.current;
    if (element && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(entries => {
        const next = entries[0]?.contentRect.width;
        if (next) setWidth(Math.round(next));
      });
      observer.observe(element);
      return () => observer.disconnect();
    }
    if (typeof window === 'undefined') return undefined;
    const update = () => setWidth(element?.clientWidth || window.innerWidth);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [ref, active]);
  return width;
}
