import { createId } from './db';
import { offlineMusicDb, type PersistedPlayerState, type PlaybackQueueChunk } from './offlineMusic';
import type { NavidromeTrack } from './navidrome';

const CHUNK_SIZE = 256;
type QueueState = Omit<PersistedPlayerState, 'queue' | 'unshuffledQueue' | 'queueRevision' | 'queueLength' | 'originalQueueLength'>;

export class PlaybackQueueStore {
  private revisions = new WeakMap<NavidromeTrack[], { original: NavidromeTrack[]; id: string }>();

  async save(state: QueueState, queue: NavidromeTrack[], original: NavidromeTrack[]): Promise<void> {
    const remembered = this.revisions.get(queue);
    const revision = remembered?.original === original ? remembered.id : createId('musicq');
    this.revisions.set(queue, { original, id: revision });
    await offlineMusicDb.transaction('rw', [offlineMusicDb.playerState, offlineMusicDb.queueChunks], async () => {
      const current = await offlineMusicDb.playerState.get(state.id);
      // A progress update should only write the cursor and flags, even for a whole-library queue.
      if (current?.queueRevision === revision) {
        await offlineMusicDb.playerState.put({ ...current, ...state });
        return;
      }
      const originalDiffers = original.length > 0 &&
        (queue.length !== original.length || queue.some((track, index) => track !== original[index]));
      const chunks: PlaybackQueueChunk[] = [];
      const add = (order: PlaybackQueueChunk['order'], tracks: NavidromeTrack[]) => {
        for (let offset = 0; offset < tracks.length; offset += CHUNK_SIZE) {
          chunks.push({ id: `${state.id}:${order}:${offset}`, stateId: state.id, order, offset,
            tracks: tracks.slice(offset, offset + CHUNK_SIZE) });
        }
      };
      add('active', queue);
      if (originalDiffers) add('original', original);
      await offlineMusicDb.queueChunks.where('stateId').equals(state.id).delete();
      await offlineMusicDb.queueChunks.bulkPut(chunks);
      await offlineMusicDb.playerState.put({ ...state, queue: [], queueRevision: revision,
        queueLength: queue.length, originalQueueLength: originalDiffers ? original.length : 0 });
    });
  }

  async load(id: string): Promise<PersistedPlayerState | undefined> {
    return offlineMusicDb.transaction('r', [offlineMusicDb.playerState, offlineMusicDb.queueChunks], async () => {
      const state = await offlineMusicDb.playerState.get(id);
      if (!state?.queueRevision) return state;
      const chunks = await offlineMusicDb.queueChunks.where('stateId').equals(id).toArray();
      function assemble(order: PlaybackQueueChunk['order'], length: number) {
        const tracks: NavidromeTrack[] = [];
        for (const chunk of chunks.filter(row => row.order === order).sort((a, b) => a.offset - b.offset)) {
          if (chunk.offset !== tracks.length) throw new Error('The saved playback queue is incomplete.');
          tracks.push(...chunk.tracks);
        }
        if (tracks.length !== length) throw new Error('The saved playback queue is incomplete.');
        return tracks;
      }
      const queue = assemble('active', state.queueLength ?? 0);
      const unshuffledQueue = state.originalQueueLength ? assemble('original', state.originalQueueLength) : queue;
      this.revisions.set(queue, { original: unshuffledQueue, id: state.queueRevision });
      return { ...state, queue, unshuffledQueue };
    });
  }
}
