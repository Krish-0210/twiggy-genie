// A value from the server that stays up to date while the screen is open.
import { useEffect, useRef, useState } from "react";
import { request } from "@/client/api";
import { createPoller, type Poller } from "./polling";

// isDone must be the same function on every render (define it outside the component).
export function usePolled<T>(path: string, first: T, isDone: (data: T) => boolean) {
  const [data, setData] = useState(first);
  const [failed, setFailed] = useState(false); // the last request failed, so data may be old
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const poller = useRef<Poller<T> | null>(null);
  const firstData = useRef(first);

  useEffect(() => {
    const current = createPoller<T>({
      load: (signal) => request<T>(path, { signal }),
      isDone,
      onData: (next) => {
        firstData.current = next;
        setData(next);
        setFailed(false);
        setCheckedAt(new Date().toISOString());
      },
      onError: () => setFailed(true),
      isHidden: () => document.hidden,
    });
    poller.current = current;
    const onVisibility = () => current.visibilityChanged();
    document.addEventListener("visibilitychange", onVisibility);
    current.start(firstData.current);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      current.stop();
    };
  }, [path, isDone]);

  return {
    data,
    failed,
    checkedAt,
    refresh: () => poller.current?.refresh(),
    replace: (next: T) => poller.current?.replace(next),
  };
}
