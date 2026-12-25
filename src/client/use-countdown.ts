import { useEffect, useState } from "react";

// Seconds left of a wait the server asked for. start(seconds) begins it, 0 means no wait.
export function useCountdown() {
  const [secondsLeft, setSecondsLeft] = useState(0);
  const running = secondsLeft > 0;

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setSecondsLeft((left) => Math.max(0, left - 1)), 1000);
    return () => clearInterval(timer);
  }, [running]);

  return { secondsLeft, start: setSecondsLeft };
}
