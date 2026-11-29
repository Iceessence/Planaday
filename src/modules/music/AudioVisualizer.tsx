import React, { useEffect, useRef } from 'react';
import { musicPlayer } from '../../core/musicPlayer';

interface AudioVisualizerProps {
  playing: boolean;
  styleMode: 'bars' | 'wave' | 'ambient';
  accentColor?: string;
}

/**
 * Battery-aware Canvas Audio Visualizer.
 * Uses `content-visibility: auto` + `contentvisibilityautostatechange` (with IntersectionObserver fallback)
 * plus `document.hidden` and `prefers-reduced-motion` checks so animation loops pause cleanly when off-screen.
 */
export const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
  playing,
  styleMode,
  accentColor = '#a97434',
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let visible = true;
    let rafId: number | null = null;
    let phase = 0;

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const drawFrame = () => {
      if (!visible || document.hidden || !playing || reducedMotion) {
        rafId = null;
        return;
      }
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const analyser = musicPlayer.getAnalyserNode();
      const count = 32;
      const values = new Uint8Array(count);
      if (analyser) {
        const freq = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(freq);
        for (let i = 0; i < count; i++) {
          values[i] = freq[Math.min(freq.length - 1, Math.floor((i * freq.length) / count))] || 0;
        }
      } else {
        // Gentle reactive motion when native Media3 plays outside browser Web Audio AnalyserNode
        phase += 0.08;
        for (let i = 0; i < count; i++) {
          const wave = Math.sin(phase + i * 0.42) * 0.5 + 0.5;
          const mod = Math.cos(phase * 0.65 - i * 0.25) * 0.5 + 0.5;
          values[i] = Math.round(35 + wave * mod * 155);
        }
      }

      ctx.fillStyle = accentColor;
      ctx.strokeStyle = accentColor;

      if (styleMode === 'wave') {
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const x = (i / (count - 1)) * w;
          const y = h - (values[i] / 255) * (h * 0.8) - h * 0.1;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else if (styleMode === 'ambient') {
        const avg = values.reduce((a, b) => a + b, 0) / (count * 255);
        const r = Math.max(18, Math.min(h * 0.46, 16 + avg * h * 0.4));
        ctx.globalAlpha = 0.28 + avg * 0.45;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        const gap = 3;
        const barW = Math.max(4, (w - gap * (count - 1)) / count);
        for (let i = 0; i < count; i++) {
          const barH = Math.max(4, (values[i] / 255) * (h - 10));
          const x = i * (barW + gap);
          const y = h - barH;
          ctx.fillRect(x, y, barW, barH);
        }
      }

      rafId = requestAnimationFrame(drawFrame);
    };

    const startLoop = () => {
      if (rafId === null && visible && !document.hidden && playing && !reducedMotion) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const onVisibility = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };
    document.addEventListener('visibilitychange', onVisibility);

    // Direct listener on content-visibility: auto element (per modern-web-guidance efficient-background-processing)
    const onAutoState = (ev: Event) => {
      const skipped = Boolean((ev as Event & { skipped?: boolean }).skipped);
      visible = !skipped;
      if (skipped) stopLoop();
      else startLoop();
    };
    wrap.addEventListener('contentvisibilityautostatechange', onAutoState);

    // IntersectionObserver fallback when content-visibility is unsupported
    let io: IntersectionObserver | null = null;
    const hasContentVisibility = typeof document !== 'undefined' && 'contentVisibility' in document.documentElement.style;
    if (!hasContentVisibility && typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          visible = entries.some((e) => e.isIntersecting);
          if (visible) startLoop();
          else stopLoop();
        },
        { rootMargin: '200px' }
      );
      io.observe(wrap);
    }

    startLoop();

    return () => {
      stopLoop();
      document.removeEventListener('visibilitychange', onVisibility);
      wrap.removeEventListener('contentvisibilityautostatechange', onAutoState);
      io?.disconnect();
    };
  }, [playing, styleMode, accentColor]);

  return (
    <div ref={wrapRef} className="dp-music-visualizer-wrap" aria-label="Audio visualizer">
      <canvas ref={canvasRef} width={440} height={86} style={{ width: '100%', height: 86, display: 'block' }} />
    </div>
  );
};
