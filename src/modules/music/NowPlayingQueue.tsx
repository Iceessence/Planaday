// Prompt 2.1 (MUSIC-21-15): the Now Playing queue. Compact rows; history, the current song, what is up next and the
// shuffle cycle are counted separately; songs are reordered by dragging the handle or with the keyboard and the action
// sheet; clearing asks first; only the rows in view are rendered, so a queue of tens of thousands of songs stays fast.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, GripVertical, Heart, ListEnd, ListPlus, ListStart,
  MoreHorizontal, Play, Save, Star, Trash2,
} from 'lucide-react';
import { musicPlayer } from '../../core/musicPlayer';
import { openPlaylistPanel } from '../../core/musicPlaylistPanel';
import { formatHalfStars, musicRatings } from '../../core/musicRatings';
import type { NavidromeTrack } from '../../core/navidrome';
import { offlineMusicManager, type SavedPlaybackQueueRecord } from '../../core/offlineMusic';
import type { AppSettings, MusicConfig, NavidromeServerConfig } from '../../core/types';
import { ActionSheet, ConfirmSheet, type SheetAction } from '../../components/Common/Mobile';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { MusicArtwork } from './MusicArtwork';
import { musicInfoFieldsFor, musicInfoLine } from '../../core/musicInfoFields';
import { isPlaceholderMetadata } from '../../core/musicLibraryIdentity';
import { StarRatingControl } from './StarRatingControl';

export const QUEUE_ROW_HEIGHT = 56;
export const QUEUE_HEADER_HEIGHT = 36;
const OVERSCAN = 6;

export interface QueueSummary {
  total: number;
  history: number;
  upcoming: number;
  /** The shuffle cycle of the current song, when the queue is a shuffle cycle. */
  cycle: { number: number; played: number; total: number; nextQueued: number } | null;
}

/** Counts the parts of the queue separately: what was played, the current song, what is up next and the cycle. */
export function queueSummary(queue: ReadonlyArray<Pick<NavidromeTrack, 'shuffleCycle'>>, currentIndex: number): QueueSummary {
  const current = currentIndex >= 0 && currentIndex < queue.length ? currentIndex : -1;
  const history = current < 0 ? 0 : current;
  const upcoming = current < 0 ? queue.length : queue.length - current - 1;
  const cycleNumber = current >= 0 ? queue[current].shuffleCycle : undefined;
  let cycle: QueueSummary['cycle'] = null;
  if (typeof cycleNumber === 'number') {
    let total = 0;
    let played = 0;
    let nextQueued = 0;
    queue.forEach((entry, index) => {
      if (entry.shuffleCycle === cycleNumber) {
        total++;
        if (index < current) played++;
      } else if ((entry.shuffleCycle ?? 0) > cycleNumber) nextQueued++;
    });
    cycle = { number: cycleNumber, played, total, nextQueued };
  }
  return { total: queue.length, history, upcoming, cycle };
}

/** Where "Play next" moves a queue entry: directly after the current song, whichever side it comes from. */
export function playNextTarget(from: number, current: number): number {
  return from < current ? current : current + 1;
}

/** The range a dragged entry may move within: history stays history and upcoming stays upcoming. */
export function reorderBounds(index: number, current: number, length: number): [number, number] {
  if (current < 0) return [0, length - 1];
  if (index < current) return [0, current - 1];
  if (index > current) return [current + 1, length - 1];
  return [index, index];
}

type QueueItem =
  | { kind: 'header'; key: string; section: 'history' | 'current' | 'upcoming'; label: string; collapsible?: boolean; open?: boolean }
  | { kind: 'track'; key: string; index: number };

/** The rows of the list in order, with fixed heights, and the offset of each. */
export function queueLayout(length: number, current: number, showHistory: boolean): { items: QueueItem[]; offsets: number[]; height: number } {
  const items: QueueItem[] = [];
  const summary = { history: current < 0 ? 0 : current, upcoming: current < 0 ? length : length - current - 1 };
  if (summary.history > 0) {
    items.push({ kind: 'header', key: 'h-history', section: 'history', label: `History · ${summary.history.toLocaleString()} played`, collapsible: true, open: showHistory });
    if (showHistory) for (let index = 0; index < current; index++) items.push({ kind: 'track', key: `t-${index}`, index });
  }
  if (current >= 0) {
    items.push({ kind: 'header', key: 'h-current', section: 'current', label: 'Now playing' });
    items.push({ kind: 'track', key: `t-${current}`, index: current });
  }
  items.push({ kind: 'header', key: 'h-upcoming', section: 'upcoming', label: summary.upcoming ? `Up next · ${summary.upcoming.toLocaleString()}` : 'Nothing up next' });
  for (let index = Math.max(0, current + 1); index < length; index++) items.push({ kind: 'track', key: `t-${index}`, index });
  const offsets: number[] = new Array(items.length);
  let height = 0;
  items.forEach((item, position) => {
    offsets[position] = height;
    height += item.kind === 'header' ? QUEUE_HEADER_HEIGHT : QUEUE_ROW_HEIGHT;
  });
  return { items, offsets, height };
}

/** The first and last item to render for a viewport, by binary search over the offsets. */
export function visibleRange(offsets: number[], height: number, top: number, viewport: number, overscan = OVERSCAN): [number, number] {
  if (!offsets.length) return [0, -1];
  const find = (y: number) => {
    let low = 0;
    let high = offsets.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (offsets[mid] <= y) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  const start = find(Math.max(0, Math.min(top, height)));
  const end = find(Math.max(0, Math.min(top + viewport, height)));
  return [Math.max(0, start - overscan), Math.min(offsets.length - 1, end + overscan)];
}

export const NowPlayingQueue: React.FC<{
  queue: NavidromeTrack[];
  currentIndex: number;
  profileScope: string;
  servers: NavidromeServerConfig[];
  activeServer: NavidromeServerConfig | null;
  settings: AppSettings;
  musicCfg: MusicConfig | undefined;
  scrollParent: React.RefObject<HTMLElement | null>;
  pushToast: (message: string) => void;
  savedQueues: SavedPlaybackQueueRecord[];
  queueName: string;
  onQueueNameChange: (value: string) => void;
  onSaveQueue: () => void;
  onDeleteSavedQueue: (id: string) => Promise<void> | void;
  onSaveAsPlaylist: () => void;
  onDownloadQueue: () => void;
  onOpenDetails: () => void;
}> = ({
  queue, currentIndex, profileScope, servers, activeServer, settings, musicCfg, scrollParent, pushToast, savedQueues,
  queueName, onQueueNameChange, onSaveQueue, onDeleteSavedQueue, onSaveAsPlaylist, onDownloadQueue, onOpenDetails,
}) => {
  const [showHistory, setShowHistory] = useState(false);
  const [menuIndex, setMenuIndex] = useState<number | null>(null);
  const [ratingIndex, setRatingIndex] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<null | { kind: 'clear' } | { kind: 'delete-saved'; saved: SavedPlaybackQueueRecord }>(null);
  const [announcement, setAnnouncement] = useState('');
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number } | null>(null);
  const [view, setView] = useState({ top: 0, height: 800 });
  const listRef = useRef<HTMLDivElement | null>(null);
  const dragStart = useRef<{ y: number; from: number; pointerId: number } | null>(null);
  const restoreHandle = useRef<number | null>(null);
  const summary = useMemo(() => queueSummary(queue, currentIndex), [queue, currentIndex]);
  const queueFields = useMemo(() => musicInfoFieldsFor(musicCfg?.infoFields, 'queue'), [musicCfg?.infoFields]);
  const layout = useMemo(() => queueLayout(queue.length, currentIndex, showHistory), [queue.length, currentIndex, showHistory]);
  const serverFor = useCallback((track: NavidromeTrack) => servers.find(server => server.id === track.serverId) ?? activeServer, [servers, activeServer]);

  // The overlay scrolls as a whole; the list renders the rows inside that scroll position.
  const measure = useCallback(() => {
    const parent = scrollParent.current;
    const list = listRef.current;
    if (!parent || !list) return;
    const listTop = list.getBoundingClientRect().top - parent.getBoundingClientRect().top + parent.scrollTop;
    const height = parent.clientHeight || 800;
    setView(previous => {
      const top = parent.scrollTop - listTop;
      return Math.abs(previous.top - top) < 8 && previous.height === height ? previous : { top, height };
    });
  }, [scrollParent]);

  useEffect(() => {
    const parent = scrollParent.current;
    if (!parent) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    parent.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    measure();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      parent.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [measure, scrollParent]);

  // Opening the queue shows the current song near the top, as the paged queue did.
  useLayoutEffect(() => {
    const parent = scrollParent.current;
    const list = listRef.current;
    if (!parent || !list || parent.scrollTop > 0) return;
    const position = layout.items.findIndex(item => item.kind === 'track' && item.index === currentIndex);
    if (position < 0) return;
    const listTop = list.getBoundingClientRect().top - parent.getBoundingClientRect().top;
    parent.scrollTop = Math.max(0, listTop + layout.offsets[position] - QUEUE_HEADER_HEIGHT * 2);
    measure();
    // Only when the queue tab opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // After a keyboard move, focus follows the moved song's handle.
  useEffect(() => {
    if (restoreHandle.current === null) return;
    const index = restoreHandle.current;
    restoreHandle.current = null;
    listRef.current?.querySelector<HTMLButtonElement>(`[data-queue-handle="${index}"]`)?.focus();
  });

  const move = (from: number, to: number, how: 'keyboard' | 'drag' | 'menu') => {
    if (from === to || to < 0 || to >= queue.length) return;
    const title = queue[from]?.title ?? 'Song';
    musicPlayer.moveQueueItem(from, to);
    const nextCurrent = from === currentIndex ? to : from < currentIndex && to >= currentIndex ? currentIndex - 1 : from > currentIndex && to <= currentIndex ? currentIndex + 1 : currentIndex;
    const position = to > nextCurrent ? `${(to - nextCurrent).toLocaleString()} in Up next` : `${(to + 1).toLocaleString()} in History`;
    setAnnouncement(`Moved “${title}” to position ${position}.`);
    if (how === 'keyboard') restoreHandle.current = to;
  };

  const onHandleKey = (event: React.KeyboardEvent, index: number) => {
    const [low, high] = reorderBounds(index, currentIndex, queue.length);
    const target = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1
      : event.key === 'Home' ? low : event.key === 'End' ? high : null;
    if (target === null) return;
    event.preventDefault();
    move(index, Math.min(high, Math.max(low, target)), 'keyboard');
  };

  const onHandlePointerDown = (event: React.PointerEvent, index: number) => {
    if (event.button !== 0 || index === currentIndex) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    dragStart.current = { y: event.clientY, from: index, pointerId: event.pointerId };
    setDrag({ from: index, to: index, dy: 0 });
  };
  const onHandlePointerMove = (event: React.PointerEvent) => {
    const start = dragStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const dy = event.clientY - start.y;
    const [low, high] = reorderBounds(start.from, currentIndex, queue.length);
    const to = Math.min(high, Math.max(low, start.from + Math.round(dy / QUEUE_ROW_HEIGHT)));
    setDrag({ from: start.from, to, dy });
    // Scroll the overlay while dragging near its edges.
    const parent = scrollParent.current;
    if (parent) {
      const box = parent.getBoundingClientRect();
      if (event.clientY < box.top + 48) parent.scrollTop -= 12;
      else if (event.clientY > box.bottom - 48) parent.scrollTop += 12;
    }
  };
  const onHandlePointerUp = (event: React.PointerEvent) => {
    const start = dragStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    dragStart.current = null;
    const target = drag?.to ?? start.from;
    setDrag(null);
    if (target !== start.from) move(start.from, target, 'drag');
  };
  const cancelDrag = () => {
    dragStart.current = null;
    setDrag(null);
  };

  const [first, last] = visibleRange(layout.offsets, layout.height, view.top, view.height);
  const rows: React.ReactNode[] = [];
  for (let position = first; position <= last; position++) {
    const item = layout.items[position];
    if (!item) continue;
    const top = layout.offsets[position];
    if (item.kind === 'header') {
      rows.push(item.collapsible
        ? <button key={item.key} type="button" className="dp-queue-header dp-queue-header-toggle" style={{ top }}
            aria-expanded={item.open} onClick={() => setShowHistory(open => !open)}>
            {item.open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}{item.label}
          </button>
        : <div key={item.key} className="dp-queue-header" style={{ top }} role="heading" aria-level={3}>{item.label}</div>);
      continue;
    }
    const index = item.index;
    const track = queue[index];
    if (!track) continue;
    const halfStars = musicRatings.getCachedHalfStars(profileScope, track.serverId, track.id);
    const isCurrent = index === currentIndex;
    const isHistory = currentIndex >= 0 && index < currentIndex;
    const dragging = drag?.from === index;
    const shift = drag && !dragging
      ? drag.from < index && drag.to >= index ? -QUEUE_ROW_HEIGHT : drag.from > index && drag.to <= index ? QUEUE_ROW_HEIGHT : 0
      : 0;
    const style: React.CSSProperties = {
      top,
      transform: dragging ? `translateY(${drag.dy}px)` : shift ? `translateY(${shift}px)` : undefined,
    };
    rows.push(
      <div key={track.queueEntryId ?? item.key} className={`dp-queue-row${isCurrent ? ' is-current' : ''}${isHistory ? ' is-history' : ''}${dragging ? ' is-dragging' : ''}`}
        style={style} role="listitem" aria-current={isCurrent || undefined}>
        <button type="button" className="dp-queue-row-main" onClick={() => void musicPlayer.playQueuedTrack(index)}
          aria-label={`${isCurrent ? 'Now playing' : 'Play'} ${track.title} by ${track.artist}`} title={`${track.title} — ${track.artist}`}>
          <MusicArtwork profileScope={profileScope} server={serverFor(track)} settings={settings} track={track} variant="thumb" size={40} iconKind="music" />
          <span className="dp-queue-row-text">
            <span className="dp-queue-row-title">{track.title}</span>
            <span className="dp-queue-row-subtitle">{musicInfoLine(queueFields, track, { halfStars }) || (isPlaceholderMetadata(track.artist) ? 'Unknown artist' : track.artist)}</span>
          </span>
        </button>
        {!isCurrent && <button type="button" className="dp-music-icon-btn dp-queue-handle" data-queue-handle={index}
          aria-label={`Reorder ${track.title}. Drag, or use the arrow keys.`}
          onKeyDown={event => onHandleKey(event, index)} onPointerDown={event => onHandlePointerDown(event, index)}
          onPointerMove={onHandlePointerMove} onPointerUp={onHandlePointerUp} onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}>
          <GripVertical size={18} aria-hidden="true" />
        </button>}
        <button type="button" className="dp-music-icon-btn" aria-label={`More actions for ${track.title}`} aria-haspopup="dialog"
          onClick={() => setMenuIndex(index)}>
          <MoreHorizontal size={18} aria-hidden="true" />
        </button>
      </div>,
    );
  }

  const menuTrack = menuIndex === null ? null : queue[menuIndex] ?? null;
  const menuActions = (): Array<SheetAction | 'separator'> => {
    if (menuIndex === null || !menuTrack) return [];
    const index = menuIndex;
    const [low, high] = reorderBounds(index, currentIndex, queue.length);
    const isCurrent = index === currentIndex;
    const server = serverFor(menuTrack);
    const halfStars = musicRatings.getCachedHalfStars(profileScope, menuTrack.serverId, menuTrack.id);
    const nextTarget = playNextTarget(index, currentIndex);
    return [
      ...(!isCurrent ? [{ id: 'play', label: 'Play now', icon: <Play size={18} />, onSelect: () => void musicPlayer.playQueuedTrack(index) }] : []),
      ...(!isCurrent && currentIndex >= 0 && index !== currentIndex + 1
        ? [{ id: 'play-next', label: 'Play next', icon: <ListStart size={18} />, onSelect: () => move(index, nextTarget, 'menu') }] : []),
      ...(!isCurrent ? [
        { id: 'up', label: 'Move up', icon: <ArrowUp size={18} />, disabled: index <= low, onSelect: () => move(index, index - 1, 'menu') },
        { id: 'down', label: 'Move down', icon: <ArrowDown size={18} />, disabled: index >= high, onSelect: () => move(index, index + 1, 'menu') },
        ...(index > currentIndex ? [{ id: 'end', label: 'Move to the end', icon: <ListEnd size={18} />, disabled: index >= high, onSelect: () => move(index, high, 'menu') }] : []),
      ] : []),
      'separator',
      { id: 'playlist', label: 'Add to Playlist', icon: <ListPlus size={18} />, onSelect: () => openPlaylistPanel(menuTrack) },
      {
        id: 'favorite', label: menuTrack.starred ? 'Remove from favorites' : 'Add to favorites', icon: <Heart size={18} />, pressed: Boolean(menuTrack.starred),
        onSelect: () => {
          const starred = !menuTrack.starred;
          void musicRatings.setFavorite(profileScope, menuTrack, starred, { server, settings })
            .then(() => {
              if (isCurrent) musicPlayer.updateCurrentTrackMeta({ starred });
              pushToast(starred ? `Added “${menuTrack.title}” to favorites.` : `Removed “${menuTrack.title}” from favorites.`);
            })
            .catch(() => pushToast('Could not save this favorite.'));
        },
      },
      { id: 'rate', label: halfStars ? `Rate song (currently ${formatHalfStars(halfStars)})` : 'Rate song', icon: <Star size={18} />, onSelect: () => setRatingIndex(index) },
      {
        id: 'download', label: 'Download song', icon: <Download size={18} />, disabled: !server,
        onSelect: () => {
          if (!server) return;
          void offlineMusicManager.downloadTrack(menuTrack, server, {
            profileScope, quality: musicCfg?.downloadQuality ?? 'original', wifiOnly: musicCfg?.wifiOnlyDownloads ?? true,
            maxStorageMb: musicCfg?.maxOfflineStorageMb ?? 2048, settings,
          }).then(result => pushToast(result.ok
            ? result.alreadyDownloaded ? 'Already saved for offline listening.' : `Downloaded “${menuTrack.title}” for offline playback.`
            : result.error || 'Download failed.'));
        },
      },
      ...(isCurrent ? [{ id: 'details', label: 'Details', icon: <MoreHorizontal size={18} />, onSelect: onOpenDetails }] : []),
      'separator',
      { id: 'remove', label: 'Remove from queue', icon: <Trash2 size={18} />, tone: 'danger' as const, onSelect: () => {
        const title = menuTrack.title;
        musicPlayer.removeQueueItem(index);
        setAnnouncement(`Removed “${title}” from the queue.`);
      } },
    ];
  };
  const ratingTrack = ratingIndex === null ? null : queue[ratingIndex] ?? null;
  const otherSongs = Math.max(0, queue.length - (currentIndex >= 0 ? 1 : 0));

  return (
    <div className="dp-card dp-stack dp-queue">
      <div className="dp-queue-summary" role="group" aria-label="Queue totals">
        <span><strong>{summary.total.toLocaleString()}</strong> in queue</span>
        <span><strong>{summary.history.toLocaleString()}</strong> played</span>
        <span><strong>{summary.upcoming.toLocaleString()}</strong> up next</span>
        {summary.cycle && <span>Cycle {summary.cycle.number}: <strong>{summary.cycle.played.toLocaleString()}</strong> of {summary.cycle.total.toLocaleString()} played
          {summary.cycle.nextQueued > 0 && <> · next cycle queued ({summary.cycle.nextQueued.toLocaleString()})</>}</span>}
      </div>
      <div className="dp-queue-actions">
        {activeServer && queue.length > 0 && <>
          <button type="button" className="dp-btn dp-btn-sm" onClick={onSaveAsPlaylist}><ListPlus size={14} aria-hidden="true" /> Save as Playlist</button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={onDownloadQueue}><Download size={14} aria-hidden="true" /> Download Queue</button>
        </>}
        {otherSongs > 0 && <button type="button" className="dp-btn dp-btn-sm" onClick={() => setConfirm({ kind: 'clear' })}>
          <Trash2 size={14} aria-hidden="true" /> Clear queue…
        </button>}
      </div>
      <div className="dp-queue-save">
        <label className="dp-stack dp-queue-save-name">
          <span>Queue name</span>
          <input className="dp-input" value={queueName} onChange={event => onQueueNameChange(event.target.value)}
            placeholder="Optional" enterKeyHint="done" autoComplete="off"
            onKeyDown={event => { if (event.key === 'Enter' && queue.length) { event.preventDefault(); onSaveQueue(); } }} />
        </label>
        <button type="button" className="dp-btn dp-btn-primary" disabled={!queue.length} onClick={onSaveQueue}><Save size={14} aria-hidden="true" /> Save queue</button>
      </div>
      {savedQueues.length > 0 && <details className="dp-queue-saved">
        <summary>Saved queues ({savedQueues.length.toLocaleString()})</summary>
        {savedQueues.map(saved => (
          <div key={saved.id} className="dp-queue-saved-row">
            <span className="dp-queue-saved-name">{saved.name} <span className="dp-muted">· {saved.tracks.length.toLocaleString()} songs</span></span>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => {
              void musicPlayer.playQueue(saved.tracks, saved.currentIndex, true, { startPositionSec: saved.positionSec });
              pushToast(`Restored saved queue “${saved.name}”.`);
            }}><Play size={12} aria-hidden="true" /> Restore</button>
            <button type="button" className="dp-btn dp-btn-sm" aria-label={`Delete saved queue ${saved.name}`}
              onClick={() => setConfirm({ kind: 'delete-saved', saved })}><Trash2 size={12} aria-hidden="true" /></button>
          </div>
        ))}
      </details>}
      <div ref={listRef} className="dp-queue-list" role="list" aria-label="Playback queue" style={{ height: layout.height }}>
        {rows}
      </div>
      <div className="visually-hidden" role="status" aria-live="polite">{announcement}</div>

      {menuTrack && <ActionSheet open title="Queue actions" subtitle={<>{menuTrack.title} · {menuTrack.artist}</>}
        onClose={() => setMenuIndex(null)} actions={menuActions()} />}
      {ratingTrack && <ModalDialog open sheet title="Rate song" onClose={() => setRatingIndex(null)}>
        <div className="dp-sheet-subtitle">{ratingTrack.title} · {ratingTrack.artist}</div>
        <StarRatingControl halfStars={musicRatings.getCachedHalfStars(profileScope, ratingTrack.serverId, ratingTrack.id)}
          allowHalfStarMinimum={musicCfg?.allowHalfStarMinimum}
          onChange={next => void musicRatings.setRating(profileScope, ratingTrack, next, {
            source: 'planaday', allowHalfStarMinimum: musicCfg?.allowHalfStarMinimum, syncToNavidrome: musicCfg?.syncRatingsToNavidrome,
            server: serverFor(ratingTrack), settings,
          }).then(() => setRatingIndex(null))} />
      </ModalDialog>}
      <ConfirmSheet open={confirm?.kind === 'clear'} title="Clear the queue?"
        message={<>
          <span>{otherSongs.toLocaleString()} {otherSongs === 1 ? 'song' : 'songs'} will be removed from the queue{currentIndex >= 0 ? '; the current song keeps playing' : ''}.</span>
          <span className="dp-muted">Downloads, playlists, ratings and listening history are not changed. Save the queue first to keep it.</span>
        </>}
        confirmLabel={`Clear ${otherSongs.toLocaleString()} ${otherSongs === 1 ? 'song' : 'songs'}`}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          musicPlayer.clearQueue();
          setAnnouncement('The queue was cleared.');
        }} />
      <ConfirmSheet open={confirm?.kind === 'delete-saved'} title="Delete saved queue?"
        message={confirm?.kind === 'delete-saved' ? <span>“{confirm.saved.name}” ({confirm.saved.tracks.length.toLocaleString()} songs) will be deleted. The songs themselves are not affected.</span> : null}
        confirmLabel="Delete saved queue"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const saved = confirm?.kind === 'delete-saved' ? confirm.saved : null;
          setConfirm(null);
          if (saved) void onDeleteSavedQueue(saved.id);
        }} />
    </div>
  );
};
