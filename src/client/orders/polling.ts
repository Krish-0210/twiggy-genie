// Asking the server again and again, one request at a time. No React and no page here, so the
// rules (when to start, pause and stop) can be tested on their own.

export const POLL_INTERVAL_MS = 10_000;
// A request that never answers would end the polling, so it is given up after this long.
export const POLL_TIMEOUT_MS = 15_000;

export type PollerOptions<T> = {
  load: (signal: AbortSignal) => Promise<T>;
  isDone: (data: T) => boolean; // nothing can change any more, so stop asking
  onData: (data: T) => void;
  onError: (error: unknown) => void;
  isHidden: () => boolean; // a hidden tab does not ask
};

export function createPoller<T>({ load, isDone, onData, onError, isHidden }: PollerOptions<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: AbortController | null = null; // the request on its way, if any
  let stopped = true;

  function wait() {
    clearTimeout(timer);
    if (!stopped && !isHidden()) timer = setTimeout(ask, POLL_INTERVAL_MS);
  }

  async function ask() {
    clearTimeout(timer);
    if (stopped || running) return;
    const mine = new AbortController();
    running = mine;
    const timeout = setTimeout(() => mine.abort(), POLL_TIMEOUT_MS);
    try {
      const data = await load(mine.signal);
      if (running !== mine) return; // dropped: a newer answer is here or on its way
      stopped = isDone(data);
      onData(data);
    } catch (error) {
      if (running !== mine) return;
      onError(error);
    } finally {
      clearTimeout(timeout);
      if (running === mine) {
        running = null;
        wait();
      }
    }
  }

  // Forget the request on its way, so that its answer cannot overwrite a newer one.
  function drop() {
    const old = running;
    running = null;
    old?.abort();
  }

  return {
    // first is what the page already shows. It may be a little old, so ask at once.
    start(first: T) {
      stopped = isDone(first);
      if (!isHidden()) void ask();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      drop();
    },
    visibilityChanged() {
      if (isHidden()) clearTimeout(timer);
      else void ask();
    },
    // Ask now, for example after the server refused something.
    refresh() {
      drop();
      void ask();
    },
    // The server sent the new state in another answer, such as the one to a cancel.
    replace(data: T) {
      drop();
      stopped = isDone(data);
      onData(data);
      wait();
    },
  };
}

export type Poller<T> = ReturnType<typeof createPoller<T>>;
