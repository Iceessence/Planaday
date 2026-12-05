// Prompt 2.1 (MUSIC-21-15): the compact, virtualized Now Playing queue.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NowPlayingQueue, playNextTarget, QUEUE_HEADER_HEIGHT, QUEUE_ROW_HEIGHT, queueLayout, queueSummary, reorderBounds, visibleRange,
} from '../src/modules/music/NowPlayingQueue';
import { musicPlayer } from '../src/core/musicPlayer';
import type { NavidromeTrack } from '../src/core/navidrome';
import type { AppSettings } from '../src/core/types';

function tracks(count: number, cycle?: (index: number) => number | undefined): NavidromeTrack[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `t${index}`, serverId: 'server', title: `Song ${index}`, artist: 'Artist', album: 'Album', durationSec: 180,
    queueEntryId: `q${index}`, shuffleCycle: cycle?.(index),
  }) as NavidromeTrack);
}

describe('Prompt 2.1 queue model', () => {
  it('counts history, up next and the shuffle cycle separately', () => {
    const queue = tracks(70, index => index < 32 ? 1 : index < 64 ? 2 : 3);
    expect(queueSummary(queue, 40)).toEqual({
      total: 70, history: 40, upcoming: 29, cycle: { number: 2, played: 8, total: 32, nextQueued: 6 },
    });
    expect(queueSummary(tracks(5), 0)).toMatchObject({ history: 0, upcoming: 4, cycle: null });
    expect(queueSummary(tracks(5), -1)).toMatchObject({ history: 0, upcoming: 5 });
    expect(queueSummary([], -1)).toEqual({ total: 0, history: 0, upcoming: 0, cycle: null });
  });

  it('moves Play next directly after the current song and keeps history and up next apart while reordering', () => {
    expect(playNextTarget(2, 5)).toBe(5); // from history: the current song shifts up one
    expect(playNextTarget(9, 5)).toBe(6);
    expect(reorderBounds(2, 5, 10)).toEqual([0, 4]);
    expect(reorderBounds(7, 5, 10)).toEqual([6, 9]);
    expect(reorderBounds(5, 5, 10)).toEqual([5, 5]);
    expect(reorderBounds(3, -1, 10)).toEqual([0, 9]);
  });

  it('lays out headers and fixed-height rows and renders only the rows in view', () => {
    const collapsed = queueLayout(10_000, 4_000, false);
    // History header, Now playing header, the current row, Up next header and the 5,999 upcoming rows.
    expect(collapsed.items).toHaveLength(4 + 5_999);
    expect(collapsed.height).toBe(3 * QUEUE_HEADER_HEIGHT + 6_000 * QUEUE_ROW_HEIGHT);
    const expanded = queueLayout(10_000, 4_000, true);
    expect(expanded.items).toHaveLength(3 + 10_000);
    const [first, last] = visibleRange(expanded.offsets, expanded.height, 100_000, 800);
    expect(last - first).toBeLessThan(30);
    expect(expanded.offsets[first]).toBeLessThanOrEqual(100_000);
    expect(visibleRange([], 0, 0, 800)).toEqual([0, -1]);
  });
});

describe('Prompt 2.1 queue view', () => {
  let host: HTMLDivElement;
  let root: Root;
  let scroller: HTMLDivElement;
  beforeEach(() => {
    musicPlayer.__resetForTests();
    document.body.innerHTML = '';
    scroller = document.createElement('div');
    host = document.createElement('div');
    scroller.appendChild(host);
    document.body.appendChild(scroller);
    root = createRoot(host);
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
  });
  afterEach(() => act(() => root.unmount()));

  const render = (queue: NavidromeTrack[], currentIndex: number) => act(async () => root.render(
    <NowPlayingQueue queue={queue} currentIndex={currentIndex} profileScope="scope" servers={[]} activeServer={null}
      settings={{} as AppSettings} musicCfg={undefined} scrollParent={{ current: scroller }} pushToast={vi.fn()}
      savedQueues={[]} queueName="" onQueueNameChange={vi.fn()} onSaveQueue={vi.fn()} onDeleteSavedQueue={vi.fn()}
      onSaveAsPlaylist={vi.fn()} onDownloadQueue={vi.fn()} onOpenDetails={vi.fn()} />));

  it('renders a window of a very large queue, not every row', async () => {
    await render(tracks(20_000), 10);
    const rows = document.querySelectorAll('.dp-queue-row');
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.length).toBeLessThan(80);
    expect(document.querySelector('.dp-queue-summary')?.textContent).toContain('19,989 up next');
    expect(document.querySelector('.dp-queue-row.is-current')?.getAttribute('aria-current')).toBe('true');
  });

  it('reorders with the keyboard within up next and asks before clearing', async () => {
    const move = vi.spyOn(musicPlayer, 'moveQueueItem').mockImplementation(() => undefined);
    const clear = vi.spyOn(musicPlayer, 'clearQueue').mockImplementation(() => undefined);
    await render(tracks(6), 1);
    const handle = document.querySelector<HTMLButtonElement>('[data-queue-handle="3"]')!;
    await act(async () => { handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); });
    expect(move).toHaveBeenLastCalledWith(3, 2);
    const nextHandle = document.querySelector<HTMLButtonElement>('[data-queue-handle="2"]')!;
    await act(async () => { nextHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); });
    // The first upcoming song cannot be moved into history or above the current song.
    expect(move).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-queue-handle="1"]')).toBeNull();
    expect(document.querySelector('[role="status"]')?.textContent).toContain('Moved “Song 3”');

    const clearButton = [...document.querySelectorAll('button')].find(button => button.textContent?.includes('Clear queue'))!;
    await act(async () => clearButton.click());
    expect(clear).not.toHaveBeenCalled();
    const confirm = [...document.querySelectorAll('.dp-dialog-footer button')].map(button => button.textContent);
    expect(confirm).toEqual(['Cancel', 'Clear 5 songs']);
    await act(async () => ([...document.querySelectorAll<HTMLButtonElement>('.dp-dialog-footer button')][1]).click());
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('offers every queue action with a full label in the action sheet', async () => {
    await render(tracks(6), 1);
    const more = document.querySelector<HTMLButtonElement>('button[aria-label="More actions for Song 4"]')!;
    await act(async () => more.click());
    const labels = [...document.querySelectorAll('.dp-action-sheet-item')].map(item => item.textContent);
    expect(labels).toEqual(['Play now', 'Play next', 'Move up', 'Move down', 'Move to the end', 'Add to Playlist',
      'Add to favorites', 'Rate song', 'Download song', 'Remove from queue']);
  });
});
