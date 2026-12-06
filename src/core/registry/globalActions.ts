// Prompt 2.4 (UX-24-C6): actions that work from anywhere, without opening their module: music transport and quick
// capture. They call the same services the mini player and the capture button use.

import { useEffect } from 'react';
import { useApp } from '../AppContext';
import { musicPlayer } from '../musicPlayer';
import { registerGlobalActionHandler } from './actionRegistry';

/** The actions this file handles; tests check each is registered. */
export const GLOBAL_ACTION_IDS = ['music.playPause', 'music.next', 'music.previous', 'music.shuffle', 'today.quickAdd'] as const;

export function useGlobalActionHandlers(): void {
  const { setActiveView, setQuickCaptureOpen, pushToast } = useApp();
  useEffect(() => {
    const needsTrack = (run: () => unknown) => () => {
      if (!musicPlayer.getSnapshot().currentTrack) {
        setActiveView('music');
        pushToast('Nothing is queued. Choose something to play in Music.');
        return;
      }
      void run();
    };
    const removers = [
      registerGlobalActionHandler('music.playPause', needsTrack(() => musicPlayer.togglePlayPause())),
      registerGlobalActionHandler('music.next', needsTrack(() => musicPlayer.next())),
      registerGlobalActionHandler('music.previous', needsTrack(() => musicPlayer.previous())),
      registerGlobalActionHandler('music.shuffle', needsTrack(() => musicPlayer.toggleShuffle())),
      registerGlobalActionHandler('today.quickAdd', () => setQuickCaptureOpen(true)),
    ];
    return () => { for (const remove of removers) remove(); };
  }, [pushToast, setActiveView, setQuickCaptureOpen]);
}
