// Prompt 2.4 (UX-24-H6): optional controller input for the Game Menu, through the standard Gamepad API.
//
// Polling runs only while a controller is connected and the window is visible. The D-pad and the left stick move
// focus, A activates, B goes back, the shoulder buttons change category and Start opens the menu. Physical controller
// testing is pending; keyboard and touch remain complete without a controller.

import { useEffect, useRef } from 'react';
import type { Direction } from './spatialFocus';

export interface GamepadHandlers {
  /** A modal may take over while the shell remains mounted. Wait for release on focus transfer. */
  ownsInput?: () => boolean;
  move: (direction: Direction) => void;
  activate: () => void;
  back: () => void;
  previousCategory: () => void;
  nextCategory: () => void;
  menu: () => void;
}

const BUTTON = { a: 0, b: 1, lb: 4, rb: 5, start: 9, up: 12, down: 13, left: 14, right: 15 } as const;
const REPEAT_DELAY_MS = 380;
const REPEAT_RATE_MS = 140;
const STICK_DEADZONE = 0.55;

/** The logical inputs pressed on a standard-mapping gamepad. Pure, for tests. */
export function readGamepad(pad: Pick<Gamepad, 'buttons' | 'axes'>): Set<string> {
  const pressed = new Set<string>();
  const down = (index: number) => Boolean(pad.buttons[index]?.pressed);
  if (down(BUTTON.a)) pressed.add('activate');
  if (down(BUTTON.b)) pressed.add('back');
  if (down(BUTTON.lb)) pressed.add('previousCategory');
  if (down(BUTTON.rb)) pressed.add('nextCategory');
  if (down(BUTTON.start)) pressed.add('menu');
  const x = pad.axes[0] ?? 0;
  const y = pad.axes[1] ?? 0;
  if (down(BUTTON.up) || y < -STICK_DEADZONE) pressed.add('up');
  if (down(BUTTON.down) || y > STICK_DEADZONE) pressed.add('down');
  if (down(BUTTON.left) || x < -STICK_DEADZONE) pressed.add('left');
  if (down(BUTTON.right) || x > STICK_DEADZONE) pressed.add('right');
  return pressed;
}

export function useGamepadNavigation(enabled: boolean, handlers: GamepadHandlers): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    let frame = 0;
    const held = new Map<string, { since: number; last: number }>();
    let ready = !handlersRef.current.ownsInput;

    // A background tab can stop receiving frames before poll sees the lost focus.
    const suspend = () => {
      ready = false;
      held.clear();
    };
    const poll = () => {
      frame = 0;
      const pads = Array.from(navigator.getGamepads?.() ?? []).filter((pad): pad is Gamepad => Boolean(pad && pad.connected));
      if (!pads.length) { held.clear(); return; }
      const owns = handlersRef.current.ownsInput?.() ?? !document.querySelector('dialog.dp-help[open]');
      if (!owns || document.visibilityState !== 'visible' || !document.hasFocus()) {
        suspend();
      } else {
        const pressed = new Set<string>();
        for (const pad of pads) for (const input of readGamepad(pad)) pressed.add(input);
        if (!ready) {
          ready = pressed.size === 0 && pads.every(pad => !pad.buttons.some(button => button.pressed));
          frame = window.requestAnimationFrame(poll);
          return;
        }
        const now = performance.now();
        for (const input of Array.from(held.keys())) if (!pressed.has(input)) held.delete(input);
        for (const input of pressed) {
          const state = held.get(input);
          const directional = input === 'up' || input === 'down' || input === 'left' || input === 'right';
          let fire = false;
          if (!state) {
            held.set(input, { since: now, last: now });
            fire = true;
          } else if (directional && now - state.since > REPEAT_DELAY_MS && now - state.last > REPEAT_RATE_MS) {
            state.last = now;
            fire = true;
          }
          if (!fire) continue;
          const h = handlersRef.current;
          if (directional) h.move(input as Direction);
          else if (input === 'activate') h.activate();
          else if (input === 'back') h.back();
          else if (input === 'previousCategory') h.previousCategory();
          else if (input === 'nextCategory') h.nextCategory();
          else if (input === 'menu') h.menu();
        }
      }
      frame = window.requestAnimationFrame(poll);
    };

    const start = () => { if (!frame) frame = window.requestAnimationFrame(poll); };
    const anyConnected = () => Array.from(navigator.getGamepads?.() ?? []).some(pad => Boolean(pad && pad.connected));
    window.addEventListener('blur', suspend);
    document.addEventListener('visibilitychange', suspend);
    window.addEventListener('gamepadconnected', start);
    if (anyConnected()) start();
    return () => {
      window.removeEventListener('blur', suspend);
      document.removeEventListener('visibilitychange', suspend);
      window.removeEventListener('gamepadconnected', start);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [enabled]);
}
