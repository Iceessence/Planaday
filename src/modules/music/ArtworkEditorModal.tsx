import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ImagePlus, RotateCcw, ShieldCheck, Upload, X } from 'lucide-react';
import {
  ARTWORK_VALIDATION_LIMITS,
  validateAndSanitizeArtwork,
  type ArtworkValidationResult,
} from '../../core/artworkValidation';
import { musicArtworkManager, type ArtworkTargetInput } from '../../core/musicArtwork';
import {
  getExplicitTrackOverridesForAlbum,
  resolveManualArtworkOverride,
  type ResolvedManualArtworkOverride,
} from '../../core/musicArtworkOverrides';
import {
  resolveCanonicalAlbumKey,
  resolveCanonicalTrackKey,
  resolveLogicalLibraryId,
} from '../../core/musicLibraryIdentity';
import type { NavidromeAlbum, NavidromeTrack } from '../../core/navidrome';
import type { NavidromeServerConfig } from '../../core/types';
import { MusicArtwork } from './MusicArtwork';

export interface ArtworkEditorTarget {
  initialScope: 'album' | 'track';
  track?: NavidromeTrack | null;
  album?: NavidromeAlbum | null;
  albumTracks?: NavidromeTrack[];
}

export interface ArtworkEditorModalProps {
  open: boolean;
  target: ArtworkEditorTarget | null;
  profileScope: string;
  server: NavidromeServerConfig | null;
  settings?: ArtworkTargetInput['settings'];
  onClose: () => void;
  onSaved?: (detail: { scope: 'album' | 'track'; action: 'saved' | 'removed' }) => void;
  onToast?: (msg: string) => void;
}

function fmtKiB(bytes: number): string {
  if (!bytes) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const ArtworkEditorModal: React.FC<ArtworkEditorModalProps> = ({
  open,
  target,
  profileScope,
  server,
  settings,
  onClose,
  onSaved,
  onToast,
}) => {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [scope, setScope] = useState<'album' | 'track'>(target?.initialScope ?? 'album');
  const [existingOverride, setExistingOverride] = useState<ResolvedManualArtworkOverride | null>(null);
  const [explicitTrackOverrideCount, setExplicitTrackOverrideCount] = useState(0);
  const [replaceTrackOverrides, setReplaceTrackOverrides] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validation, setValidation] = useState<ArtworkValidationResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [validating, setValidating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const track = target?.track ?? null;
  const album = target?.album ?? null;
  const serverId = track?.serverId ?? album?.serverId ?? server?.id ?? 'local';
  const logicalLibraryId = resolveLogicalLibraryId(server, serverId);

  const albumTargetId = resolveCanonicalAlbumKey({
    albumId: album?.id ?? track?.albumId,
    album: album?.name ?? track?.album,
    albumArtist: track?.albumArtist,
    artist: album?.artist ?? track?.artist,
    year: album?.year ?? track?.year,
  });
  const trackTargetId = resolveCanonicalTrackKey(track?.id);
  const canChooseAlbum = Boolean(albumTargetId);
  const canChooseTrack = Boolean(trackTargetId);

  // Reset form state when target opens/changes
  useEffect(() => {
    if (!open || !target) return;
    const initScope: 'album' | 'track' =
      target.initialScope === 'track' && trackTargetId
        ? 'track'
        : albumTargetId
          ? 'album'
          : 'track';
    setScope(initScope);
    setSelectedFile(null);
    setValidation(null);
    setReplaceTrackOverrides(false);
    setErrorMsg('');
  }, [open, target?.initialScope, track?.id, album?.id, albumTargetId, trackTargetId]);

  // Revoke preview blob URL on change/unmount
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Open/close native modal <dialog> cleanly (top layer + inert background + Esc handling)
  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && target) {
      if (typeof el.showModal === 'function' && !el.open) {
        try {
          el.showModal();
        } catch {
          // jsdom / already open
        }
      }
    } else if (el.open) {
      try {
        el.close();
      } catch {
        // ignore
      }
    }
  }, [open, target]);

  // Light-dismiss fallback for browsers without native <dialog closedby="any">
  useEffect(() => {
    const el = dialogRef.current;
    if (!el || !open) return;
    if (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) onClose();
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
    };
  }, [open, onClose]);

  // Load existing override & track override conflict count for current scope
  useEffect(() => {
    if (!open || !target) return;
    let cancelled = false;
    void (async () => {
      const ov = await resolveManualArtworkOverride({
        profileScope,
        logicalLibraryId,
        trackId: scope === 'track' ? track?.id : undefined,
        albumId: album?.id ?? track?.albumId,
        albumName: album?.name ?? track?.album,
        albumArtist: track?.albumArtist,
        artistName: album?.artist ?? track?.artist,
        year: album?.year ?? track?.year,
        settings,
      }).catch(() => null);
      if (cancelled) return;
      setExistingOverride(ov && ov.targetScope === scope ? ov : null);

      if (scope === 'album' && albumTargetId) {
        const trackIds = (target.albumTracks ?? (track ? [track] : [])).map((t) => t.id);
        const trackOvs = await getExplicitTrackOverridesForAlbum({
          profileScope,
          logicalLibraryId,
          trackIds,
          settings,
        }).catch(() => []);
        if (!cancelled) setExplicitTrackOverrideCount(trackOvs.length);
      } else {
        setExplicitTrackOverrideCount(0);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, target, scope, profileScope, logicalLibraryId, track?.id, album?.id, albumTargetId, settings]);

  if (!open || !target) return null;

  const albumLabel = album?.name || track?.album || 'Unknown Album';
  const trackLabel = track?.title || 'Selected Track';
  const artistLabel = album?.artist || track?.artist || '';
  const affectedAlbumTracks = target.albumTracks ?? [];

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg('');
    setValidating(true);
    setSelectedFile(file);
    try {
      const res = await validateAndSanitizeArtwork(file);
      setValidation(res);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (res.ok && res.sanitizedBytes && res.mimeType) {
        const ab = res.sanitizedBytes.buffer.slice(
          res.sanitizedBytes.byteOffset,
          res.sanitizedBytes.byteOffset + res.sanitizedBytes.byteLength
        ) as ArrayBuffer;
        setPreviewUrl(URL.createObjectURL(new Blob([ab], { type: res.mimeType })));
      } else {
        setPreviewUrl('');
        setErrorMsg(res.error || 'Selected image could not be validated. Your existing cover was kept.');
      }
    } catch (err) {
      setValidation(null);
      setPreviewUrl('');
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read selected image.');
    } finally {
      setValidating(false);
    }
  };

  const handleSave = async () => {
    if (!selectedFile || !validation?.ok) return;
    const targetId = scope === 'track' ? trackTargetId : albumTargetId;
    if (!targetId) {
      setErrorMsg('Cannot identify the album or track target for this cover.');
      return;
    }
    setSaving(true);
    setErrorMsg('');
    try {
      const res = await musicArtworkManager.saveManualCover({
        fileOrBytes: selectedFile,
        fileName: selectedFile.name,
        profileScope,
        logicalLibraryId,
        serverId,
        targetScope: scope,
        targetId,
        albumId: album?.id ?? track?.albumId,
        albumName: albumLabel,
        artistName: artistLabel,
        trackTitle: track?.title,
        replaceTrackOverrides: scope === 'album' ? replaceTrackOverrides : false,
        affectedTrackIds: affectedAlbumTracks.map((t) => t.id),
        settings,
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'Could not save cover image. Existing cover remains unchanged.');
        return;
      }
      onToast?.(
        scope === 'album'
          ? `Saved custom album cover for "${albumLabel}"${res.replacedTrackOverrideCount ? ` (updated ${res.replacedTrackOverrideCount} track override(s))` : ''}.`
          : `Saved custom track cover for "${trackLabel}".`
      );
      onSaved?.({ scope, action: 'saved' });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save manual cover.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    const targetId = scope === 'track' ? trackTargetId : albumTargetId;
    if (!targetId) return;
    setSaving(true);
    setErrorMsg('');
    try {
      await musicArtworkManager.removeManualCover({
        profileScope,
        logicalLibraryId,
        serverId,
        targetScope: scope,
        targetId,
        settings,
      });
      onToast?.(
        scope === 'album'
          ? `Removed custom cover for "${albumLabel}" — restored default provider artwork.`
          : `Removed custom cover for "${trackLabel}" — restored album/provider artwork.`
      );
      onSaved?.({ scope, action: 'removed' });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove custom cover.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="dp-artwork-editor-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) onClose();
      }}
    >
      <div className="dp-stack" style={{ gap: '0.85rem' }}>
        <div className="dp-row-between" style={{ alignItems: 'flex-start', gap: '0.5rem' }}>
          <div>
            <h1 id={titleId} style={{ margin: 0, fontSize: '1.1rem' }}>
              {existingOverride ? 'Change Custom Cover' : 'Add Custom Cover'}
            </h1>
            <div className="dp-muted" style={{ fontSize: '0.82rem', marginTop: 2 }}>
              {scope === 'track' ? `${trackLabel} — ${albumLabel}` : albumLabel}
              {artistLabel ? ` · ${artistLabel}` : ''}
            </div>
          </div>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            aria-label="Close cover editor"
            disabled={saving}
            onClick={onClose}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {/* Scope Selector (Album-wide vs Track-level) */}
        {canChooseAlbum && canChooseTrack && (
          <fieldset className="dp-artwork-scope-fieldset">
            <legend style={{ fontWeight: 600, fontSize: '0.82rem', marginBottom: 4 }}>Apply cover to</legend>
            <div className="dp-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
              <label className="dp-artwork-scope-opt">
                <input
                  type="radio"
                  name="artwork-scope"
                  value="album"
                  checked={scope === 'album'}
                  onChange={() => setScope('album')}
                />
                <span>
                  <strong>Entire Album</strong> ({albumLabel})
                  {affectedAlbumTracks.length > 0 ? ` · ${affectedAlbumTracks.length} track(s)` : ''}
                </span>
              </label>
              <label className="dp-artwork-scope-opt">
                <input
                  type="radio"
                  name="artwork-scope"
                  value="track"
                  checked={scope === 'track'}
                  onChange={() => setScope('track')}
                />
                <span>
                  <strong>Only This Track</strong> ({trackLabel})
                </span>
              </label>
            </div>
          </fieldset>
        )}

        {/* Current vs New Cover Preview */}
        <div className="dp-artwork-preview-grid">
          <div className="dp-stack" style={{ gap: '0.35rem', alignItems: 'center' }}>
            <span className="dp-muted" style={{ fontSize: '0.76rem', fontWeight: 600 }}>Current Cover</span>
            <MusicArtwork
              profileScope={profileScope}
              server={server}
              settings={settings}
              track={scope === 'track' ? track : null}
              album={album ?? (track ? { id: track.albumId || '', serverId, name: track.album, artist: track.artist, songCount: affectedAlbumTracks.length, durationSec: 0, coverArt: track.coverArt, year: track.year } : null)}
              variant="card"
              size={128}
              showSourceBadge
            />
          </div>

          <div className="dp-stack" style={{ gap: '0.35rem', alignItems: 'center' }}>
            <span className="dp-muted" style={{ fontSize: '0.76rem', fontWeight: 600 }}>New Preview</span>
            <div className="dp-music-art-box" style={{ width: 128, height: 128 }}>
              {previewUrl ? (
                <img src={previewUrl} alt="Preview of selected cover" />
              ) : (
                <ImagePlus size={36} opacity={0.45} aria-hidden="true" />
              )}
            </div>
          </div>
        </div>

        {/* File Picker & Validation Status */}
        <div className="dp-stack" style={{ gap: '0.45rem' }}>
          <div className="dp-row" style={{ gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              autoFocus
              disabled={validating || saving}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} aria-hidden="true" /> {selectedFile ? 'Choose Different Image…' : 'Choose Image (JPG, PNG, WebP)…'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              aria-label="Select album or track cover image"
              onChange={(e) => void handleFileChange(e)}
            />
            <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
              Max {Math.round(ARTWORK_VALIDATION_LIMITS.maxRawBytes / (1024 * 1024))} MB · JPG, PNG, or WebP
            </span>
          </div>

          {validating && <div className="dp-muted" role="status" style={{ fontSize: '0.8rem' }}>Validating image &amp; stripping metadata…</div>}

          {validation?.ok && (
            <div className="dp-badge" role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem' }}>
              <CheckCircle2 size={14} aria-hidden="true" />
              Validated {validation.mimeType?.replace('image/', '').toUpperCase()} · {validation.width}×{validation.height} · {fmtKiB(validation.sizeBytes ?? 0)}
              {validation.metadataStripped ? ' (EXIF/metadata stripped)' : ''}
            </div>
          )}

          {errorMsg && (
            <div className="dp-banner danger" role="alert" style={{ margin: 0, fontSize: '0.82rem' }}>
              <AlertTriangle size={15} aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Explicit Track Override Preservation Option for Album-Wide Changes */}
        {scope === 'album' && explicitTrackOverrideCount > 0 && (
          <label className="dp-row" style={{ gap: '0.45rem', alignItems: 'flex-start', fontSize: '0.8rem' }}>
            <input
              type="checkbox"
              checked={replaceTrackOverrides}
              onChange={(e) => setReplaceTrackOverrides(e.target.checked)}
            />
            <span>
              Also replace <strong>{explicitTrackOverrideCount}</strong> existing track-level custom cover(s) on this album
              (unchecked keeps those individual track covers intact).
            </span>
          </label>
        )}

        {/* Read-Only Safety & Sync Notice */}
        <div className="dp-muted" style={{ display: 'flex', alignItems: 'flex-start', gap: '0.4rem', fontSize: '0.76rem' }}>
          <ShieldCheck size={14} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <span>
            Custom covers are stored inside Planaday, sync across your signed-in devices, and are included in Planaday backups. Your music server and original audio files are never modified.
          </span>
        </div>

        {/* Actions */}
        <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            {existingOverride && (
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                disabled={saving}
                onClick={() => void handleRemove()}
              >
                <RotateCcw size={13} aria-hidden="true" /> Reset to Provider Cover
              </button>
            )}
          </div>
          <div className="dp-row" style={{ gap: '0.45rem' }}>
            <button type="button" className="dp-btn dp-btn-sm" disabled={saving} onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm dp-btn-primary"
              disabled={!validation?.ok || validating || saving}
              onClick={() => void handleSave()}
            >
              {saving ? 'Saving…' : 'Save Cover'}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
};
