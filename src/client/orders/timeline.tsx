// The five stages from top to bottom. A brass line fills from each stage towards the next one.
// Which stage is now always comes from the server; the clock here only moves the line.
import { useCallback } from "react";
import { formatTime } from "@/client/format";
import { CheckIcon, CrossIcon, HandiIcon } from "@/client/ui/icons";
import type { OrderJson } from "@/server/services/orders";
import { STAGE_TEXT } from "./stages";
import styles from "./timeline.module.css";

export function Timeline({ order }: { order: OrderJson }) {
  const { status, timeline, cancelled_at: cancelledAt } = order;

  // A cancelled order shows the stages it reached, and then the cancel.
  if (cancelledAt) {
    return (
      <ol className={styles.timeline} aria-label="Order progress">
        {timeline
          .filter((stage) => stage.at <= cancelledAt)
          .map((stage) => (
            <li key={stage.status} className={`${styles.stage} ${styles.past}`}>
              <Rail icon={<CheckIcon size={16} />} line={<span className={styles.cut} />} />
              <div className={styles.text}>
                <p className={styles.label}>{STAGE_TEXT[stage.status].label}</p>
                <Time at={stage.at} />
              </div>
            </li>
          ))}
        <li className={`${styles.stage} ${styles.cancelled}`} aria-current="step">
          <Rail icon={<CrossIcon size={16} />} last />
          <div className={styles.text}>
            <p className={styles.label}>{STAGE_TEXT.CANCELLED.label}</p>
            <Time at={cancelledAt} />
          </div>
        </li>
      </ol>
    );
  }

  const currentIndex = timeline.findIndex((stage) => stage.status === status);
  const delivered = status === "DELIVERED";

  return (
    <ol className={styles.timeline} aria-label="Order progress">
      {timeline.map((stage, index) => {
        const next = timeline[index + 1];
        const state = index < currentIndex || delivered ? "past" : index === currentIndex ? "current" : "coming";
        return (
          <li
            key={stage.status}
            className={`${styles.stage} ${styles[state]}`}
            aria-current={index === currentIndex ? "step" : undefined}
          >
            <Rail
              icon={
                state === "past" ? <CheckIcon size={16} /> : state === "current" ? <HandiIcon size={26} /> : null
              }
              line={
                next &&
                (state === "current" ? (
                  <Flow from={stage.at} to={next.at} />
                ) : state === "past" ? (
                  <span className={styles.full} />
                ) : null)
              }
              last={!next}
            />
            <div className={styles.text}>
              <p className={styles.label}>
                {STAGE_TEXT[stage.status].label}
                {state === "current" && <span className={styles.tag}>Now</span>}
              </p>
              {index === currentIndex && <p className={styles.note}>{STAGE_TEXT[stage.status].now}</p>}
              <Time at={stage.at} expected={state === "coming"} />
              {state === "coming" && <span className="visually-hidden">Not reached yet</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// The dot of a stage and the line below it.
function Rail({ icon, line, last }: { icon: React.ReactNode; line?: React.ReactNode; last?: boolean }) {
  return (
    <div className={styles.rail} aria-hidden="true">
      <span className={styles.dot}>{icon}</span>
      {!last && <span className={styles.line}>{line}</span>}
    </div>
  );
}

// The line under the current stage grows with the time, and waits just short of the next dot
// until the server says that stage has started.
function Flow({ from, to }: { from: string; to: string }) {
  const place = useCallback(
    (element: HTMLSpanElement | null) => {
      if (!element) return;
      const start = Date.parse(from);
      const length = Math.max(1, Date.parse(to) - start);
      const passed = Math.min(length, Math.max(0, Date.now() - start));
      element.style.setProperty("--passed", String(passed / length));
      element.style.animationDuration = `${length}ms`;
      element.style.animationDelay = `${-passed}ms`;
    },
    [from, to],
  );
  return <span ref={place} className={styles.flow} />;
}

function Time({ at, expected = false }: { at: string; expected?: boolean }) {
  return (
    <p className={`${styles.time} numbers`}>
      {expected && "about "}
      <time dateTime={at}>{formatTime(at)}</time>
    </p>
  );
}
