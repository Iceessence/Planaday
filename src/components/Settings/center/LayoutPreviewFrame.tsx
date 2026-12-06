// Prompt 2.4 (UX-24-L5, UX-24-L6): a live preview of a layout at a real device size.
//
// The frame runs the real application against sample data in storage of its own (see previewSandbox.ts): it never
// sees the user's records, settings or accounts, never syncs, and nothing done inside it reaches the app. It is drawn
// at the device's true width (so the layout responds as it would on that device) and scaled down to fit. When the
// frame goes away its storage is removed.

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LayoutModuleId } from '../../../core/layout/layoutModules';
import { layoutModule } from '../../../core/layout/layoutModules';
import {
  layoutPreviewUrl, newLayoutPreviewId, removeLayoutPreviewStorage, type LayoutPreviewConfig, type PreviewTheme,
} from '../../../core/layout/previewSandbox';
import { presentationModeDefinition, type PresentationModeId } from '../../../core/presentationMode';

export type PreviewDeviceId = 'small_phone' | 'large_phone' | 'tablet' | 'desktop' | 'wide';

export const PREVIEW_DEVICES: readonly { id: PreviewDeviceId; label: string; width: number; height: number }[] = [
  { id: 'small_phone', label: 'Small phone', width: 360, height: 740 },
  { id: 'large_phone', label: 'Large phone', width: 430, height: 932 },
  { id: 'tablet', label: 'Tablet', width: 820, height: 1180 },
  { id: 'desktop', label: 'Desktop', width: 1440, height: 900 },
  { id: 'wide', label: 'Wide screen', width: 1920, height: 1080 },
];

export function previewDevice(id: PreviewDeviceId) {
  return PREVIEW_DEVICES.find(device => device.id === id) ?? PREVIEW_DEVICES[0];
}

export interface PreviewSpec {
  /** The application-wide layout inside the frame. */
  shell: PresentationModeId;
  /** The module to open, if any (otherwise the layout's home). */
  module?: LayoutModuleId;
  /** Module layouts and customizations to show. */
  moduleOverrides?: Record<string, string>;
  customizations?: Record<string, unknown>;
  /** What this preview shows, for its badge and accessible name. */
  label: string;
}

const MAX_VISIBLE_HEIGHT = 560;

export const LayoutPreviewFrame: React.FC<{ spec: PreviewSpec; device: PreviewDeviceId; theme: PreviewTheme }> = ({ spec, device, theme }) => {
  const size = previewDevice(device);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const delivered = presentationModeDefinition(spec.shell).status === 'delivered';

  // A new frame (and new private storage) whenever what it shows changes.
  const key = JSON.stringify([spec, theme]);
  const id = useMemo(() => newLayoutPreviewId(), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const src = useMemo(() => {
    const view = spec.module ? layoutModule(spec.module).views[0] : undefined;
    const config: LayoutPreviewConfig = {
      id, shell: spec.shell, theme, label: spec.label,
      ...(view ? { view } : {}),
      ...(spec.moduleOverrides ? { moduleOverrides: spec.moduleOverrides } : {}),
      ...(spec.customizations ? { customizations: spec.customizations } : {}),
    };
    return layoutPreviewUrl(config);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setLoaded(false);
    return () => { void removeLayoutPreviewStorage({ id }); };
  }, [id]);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const measure = () => setWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scale = width > 0 ? Math.min(1, width / size.width, MAX_VISIBLE_HEIGHT / size.height) : 0;
  const title = `Live preview: ${spec.label}, ${size.label.toLowerCase()} ${size.width} by ${size.height}, ${theme} theme, sample data`;

  if (!delivered) {
    return (
      <div className="dp-lx-preview dp-lx-preview-planned" role="note">
        {presentationModeDefinition(spec.shell).label} is planned and not available yet, so there is nothing to preview.
      </div>
    );
  }

  return (
    <figure className="dp-lx-preview" ref={box} data-testid="layout-preview-frame" data-device={device} data-theme={theme}>
      <div className="dp-lx-preview-stage" style={{ height: scale ? Math.round(size.height * scale) : MAX_VISIBLE_HEIGHT / 2, width: scale ? Math.round(size.width * scale) : '100%' }}>
        {scale > 0 && (
          <iframe
            key={id}
            src={src}
            title={title}
            loading="lazy"
            width={size.width}
            height={size.height}
            onLoad={() => setLoaded(true)}
            style={{ transform: `scale(${scale})`, width: size.width, height: size.height }}
          />
        )}
        {!loaded && <span className="dp-lx-preview-loading" aria-hidden="true">Loading preview…</span>}
      </div>
      <figcaption className="dp-muted">
        {size.label} · {size.width}×{size.height} · {theme === 'dark' ? 'Dark' : 'Light'} · sample data. You can tap around; nothing here changes your planner.
      </figcaption>
    </figure>
  );
};
