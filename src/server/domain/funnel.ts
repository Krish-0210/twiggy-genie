// An ordered filter pipeline. Search uses it to apply its filters one by one and to
// explain an empty result: the first step that left nothing is the reason.

// keep is null when the filter is not set, so the step keeps everything.
export type FunnelStep<T> = { filter: string; keep: ((item: T) => boolean) | null };

export type FunnelResult<T> = {
  remaining: T[];
  // Step name -> how many items were left after that step.
  counts: Record<string, number>;
  // The first step that brought the count to 0, or null if something is left.
  firstEmptyStep: string | null;
};

// Each step runs once, in order. A step is never retried or relaxed to find a result.
export function runFunnel<T>(items: T[], steps: FunnelStep<T>[]): FunnelResult<T> {
  let remaining = items;
  const counts: Record<string, number> = {};
  let firstEmptyStep: string | null = null;

  for (const step of steps) {
    if (step.keep !== null) {
      remaining = remaining.filter(step.keep);
    }
    counts[step.filter] = remaining.length;
    if (remaining.length === 0 && firstEmptyStep === null) {
      firstEmptyStep = step.filter;
    }
  }

  return { remaining, counts, firstEmptyStep };
}
