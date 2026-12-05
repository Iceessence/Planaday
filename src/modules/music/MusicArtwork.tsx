import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Disc3, ImagePlus, Music2, RefreshCw } from 'lucide-react';
import {
  musicArtworkManager,
  type ArtworkDisplayVariant,
  type ArtworkTargetInput,
  type ResolvedArtwork,
} from '../../core/musicArtwork';
import { resolveLogicalLibraryId } from '../../core/musicLibraryIdentity';
import type { NavidromeAlbum, NavidromeTrack } from '../../core/navidrome';
import type { NavidromeServerConfig } from '../../core/types';

export interface MusicArtworkProps {
  profileScope: string;
  server?: NavidromeServerConfig | null;
  settings?: ArtworkTargetInput['settings'];
  track?: NavidromeTrack | null;
  album?: NavidromeAlbum | null;
  serverId?: string;
  trackId?: string;
  albumId?: string;
  albumName?: string;
  albumArtist?: string;
  artistName?: string;
  year?: number;
  coverArtId?: string;
  /** Pre-resolved artwork (e.g., from musicPlayer snapshot) avoids duplicate async lookups. */
  resolvedOverride?: ResolvedArtwork | null;
  variant?: ArtworkDisplayVariant;
  /** Fixed pixel size (square). Omit to fill parent container (1:1 aspect-ratio). */
  size?: number;
  /** 'high' elevates hero LCP artwork without lazy-loading; 'lazy' defers off-screen thumbnails. */
  priority?: 'high' | 'lazy';
  allowRemoteFetch?: boolean;
  showSourceBadge?: boolean;
  /** When true and no valid cover is available, offers Retry / Add Cover actions on placeholder. */
  showPlaceholderActions?: boolean;
  onEditCover?: () => void;
  onResolved?: (art: ResolvedArtwork) => void;
  className?: string;
  style?: React.CSSProperties;
  alt?: string;
  iconKind?: 'music' | 'disc';
}

function sourceBadgeLabel(art: ResolvedArtwork | null): string | null {
  if (!art || art.source === 'placeholder') return null;
  if (art.source === 'manual_track') return 'Custom Track';
  if (art.source === 'manual_album') return 'Custom Cover';
  if (art.source === 'embedded_audio') return 'Embedded';
  return null;
}

export const MusicArtwork: React.FC<MusicArtworkProps> = React.memo(
  ({
    profileScope,
    server,
    settings,
    track,
    album,
    serverId,
    trackId,
    albumId,
    albumName,
    albumArtist,
    artistName,
    year,
    coverArtId,
    resolvedOverride,
    variant = 'card',
    size,
    priority = 'lazy',
    allowRemoteFetch = true,
    showSourceBadge = false,
    showPlaceholderActions = false,
    onEditCover,
    onResolved,
    className,
    style,
    alt = '',
    iconKind = 'disc',
  }) => {
    const artworkVer = useSyncExternalStore(musicArtworkManager.subscribe, musicArtworkManager.getVersion);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [inView, setInView] = useState<boolean>(
      priority === 'high' || Boolean(resolvedOverride) || typeof IntersectionObserver === 'undefined'
    );
    const [resolved, setResolved] = useState<ResolvedArtwork | null>(resolvedOverride ?? null);
    const [imgFailed, setImgFailed] = useState(false);
    const [retryNonce, setRetryNonce] = useState(0);
    const reqSeqRef = useRef(0);

    const effServerId = serverId ?? track?.serverId ?? album?.serverId ?? server?.id ?? 'local';
    const effTrackId = trackId ?? track?.id;
    const effAlbumId = albumId ?? track?.albumId ?? album?.id;
    const effAlbumName = albumName ?? track?.album ?? album?.name;
    const effAlbumArtist = albumArtist ?? track?.albumArtist;
    const effArtistName = artistName ?? track?.artist ?? album?.artist;
    const effYear = year ?? track?.year ?? album?.year;
    const effCoverArtId = coverArtId ?? track?.coverArt ?? album?.coverArt;
    const logicalLibraryId = resolveLogicalLibraryId(server, effServerId);
    // Prompt 2.1 (MUSIC-21-17): a cover resolved for one song or album is shown only for that identity. When the
    // identity changes the placeholder shows until the new cover resolves, never the previous item's cover.
    const identityKey = [profileScope, logicalLibraryId, effServerId, effTrackId, effAlbumId, effAlbumName, effAlbumArtist, effArtistName, effCoverArtId, variant].join('|');
    const [resolvedKey, setResolvedKey] = useState<string | null>(resolvedOverride ? identityKey : null);

    // Sync directly when a parent (such as musicPlayer) already supplies an authoritative ResolvedArtwork
    useEffect(() => {
      if (resolvedOverride !== undefined) {
        setResolved(resolvedOverride);
        setImgFailed(false);
      }
    }, [resolvedOverride]);

    // Observe viewport visibility for lazy thumbnails so large libraries stay smooth and bounded
    useEffect(() => {
      if (inView || priority === 'high' || resolvedOverride !== undefined) return;
      const el = containerRef.current;
      if (!el || typeof IntersectionObserver === 'undefined') {
        setInView(true);
        return;
      }
      const io = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            setInView(true);
            io.disconnect();
          }
        },
        { rootMargin: '220px' }
      );
      io.observe(el);
      return () => io.disconnect();
    }, [inView, priority, resolvedOverride]);

    useEffect(() => {
      if (resolvedOverride !== undefined) return;
      if (!inView) return;
      const seq = ++reqSeqRef.current;
      let cancelled = false;

      void musicArtworkManager
        .resolveArtwork({
          profileScope,
          server,
          serverId: effServerId,
          logicalLibraryId,
          trackId: effTrackId,
          albumId: effAlbumId,
          albumName: effAlbumName,
          albumArtist: effAlbumArtist,
          artistName: effArtistName,
          year: effYear,
          coverArtId: effCoverArtId,
          variant,
          settings,
          allowRemoteFetch,
          forceRefresh: retryNonce > 0,
        })
        .then((art) => {
          if (cancelled || seq !== reqSeqRef.current) return;
          setResolved(art);
          setResolvedKey(identityKey);
          setImgFailed(false);
          onResolved?.(art);
        })
        .catch(() => {
          if (cancelled || seq !== reqSeqRef.current) return;
          setImgFailed(true);
        });

      return () => {
        cancelled = true;
      };
    }, [
      resolvedOverride,
      inView,
      artworkVer,
      retryNonce,
      profileScope,
      server?.id,
      server?.localUrl,
      server?.remoteUrl,
      server?.logicalLibraryId,
      effServerId,
      logicalLibraryId,
      effTrackId,
      effAlbumId,
      effAlbumName,
      effAlbumArtist,
      effArtistName,
      effYear,
      effCoverArtId,
      variant,
      allowRemoteFetch,
    ]);

    const active = resolvedOverride !== undefined ? resolvedOverride : resolvedKey === identityKey ? resolved : null;
    const validSrc = !imgFailed && active?.webUrl ? active.webUrl : '';
    const badge = showSourceBadge && validSrc ? sourceBadgeLabel(active) : null;
    const iconSize = size ? Math.max(14, Math.round(size * 0.44)) : variant === 'full' ? 64 : 34;

    const boxStyle: React.CSSProperties = {
      ...(size
        ? {
            width: size,
            height: size,
            borderRadius: size <= 44 ? 8 : 12,
          }
        : {}),
      ...style,
    };

    const handleImgError = () => {
      setImgFailed(true);
      musicArtworkManager.handleRenderedImageError(active?.hash ?? null, effServerId);
    };

    return (
      <div
        ref={containerRef}
        className={`dp-music-art-box ${!validSrc ? 'is-placeholder' : ''} ${className ?? ''}`.trim()}
        style={boxStyle}
        data-artwork-source={validSrc ? active?.source ?? 'placeholder' : 'placeholder'}
        data-artwork-status={imgFailed ? 'failed' : active?.status ?? 'missing'}
      >
        {validSrc ? (
          <img
            key={`${active?.revision ?? 'img'}:${validSrc.slice(0, 48)}`}
            src={validSrc}
            alt={alt}
            loading={priority === 'high' ? undefined : 'lazy'}
            decoding="async"
            {...(priority === 'high' ? ({ fetchPriority: 'high' } as Record<string, string>) : {})}
            onError={handleImgError}
          />
        ) : (
          <div className="dp-artwork-placeholder" aria-hidden={!showPlaceholderActions}>
            {iconKind === 'music' ? (
              <Music2 size={iconSize} opacity={0.55} aria-hidden="true" />
            ) : (
              <Disc3 size={iconSize} opacity={0.55} aria-hidden="true" />
            )}
            {showPlaceholderActions && variant === 'full' && (
              <div className="dp-artwork-placeholder-meta">
                <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  {active?.status === 'unavailable_from_source'
                    ? 'No cover available from server'
                    : active?.status === 'failed' || imgFailed
                      ? 'Cover could not load'
                      : 'No local cover yet'}
                </span>
                <div className="dp-row" style={{ gap: '0.35rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      setImgFailed(false);
                      setRetryNonce((n) => n + 1);
                      if (resolvedOverride !== undefined) {
                        musicArtworkManager.notifyOverridesChanged('Manual artwork retry requested');
                      }
                    }}
                  >
                    <RefreshCw size={12} aria-hidden="true" /> Retry
                  </button>
                  {onEditCover && (
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm dp-btn-primary"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditCover();
                      }}
                    >
                      <ImagePlus size={12} aria-hidden="true" /> Add Cover
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
        {badge && (
          <span className="dp-artwork-badge" aria-label={`Artwork source: ${badge}`}>
            {badge}
          </span>
        )}
      </div>
    );
  }
);
