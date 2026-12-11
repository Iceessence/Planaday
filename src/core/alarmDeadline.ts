export interface ElapsedClock {
  now: () => number;
  schedule: (callback: () => void, delayMs: number) => () => void;
}

export const elapsedClock: ElapsedClock = {
  now: () => performance.now(),
  schedule: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
};

/** One cancellable deadline for one delivery. Scheduling time and time-zone changes never extend it. */
export function startAlarmDeadline(durationMs: number, expire: () => void, clock = elapsedClock) {
  const until = clock.now() + durationMs;
  let active = true;
  let clear = () => {};
  const cancel = () => {
    active = false;
    clear();
  };
  const check = () => {
    if (!active) return;
    clear();
    const remaining = until - clock.now();
    if (remaining > 0) {
      clear = clock.schedule(check, remaining);
      return;
    }
    cancel();
    expire();
  };
  check();
  return { check, cancel };
}
