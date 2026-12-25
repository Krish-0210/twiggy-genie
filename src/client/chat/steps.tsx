import { useId, useState } from "react";
import { formatCount, formatDuration } from "@/client/format";
import { messageFor } from "@/client/messages";
import { CheckIcon, ChevronIcon, CrossIcon, SpinnerIcon } from "@/client/ui/icons";
import styles from "./steps.module.css";
import type { Step, Turn } from "./types";

// Below this the time would read "0.0 s". A step that our own checks stop takes no time.
const SHORT_MS = 50;

// What Genie did for this answer, as one quiet line that opens to a list.
// It is open while Genie works and folds up when the words begin, unless the user decides otherwise.
export function Steps({ turn, waitingText }: { turn: Turn; waitingText: string }) {
  const [choice, setChoice] = useState<boolean | null>(null); // null: the user did not touch it
  const listId = useId();
  const { steps } = turn;
  const isRunning = turn.status === "running";
  const isWorking = isRunning && turn.text === "";
  const isOpen = choice ?? isWorking;

  const current = isRunning ? steps.find((step) => step.state === "running") : undefined;
  const workingText = current?.label ?? (isWorking ? waitingText : null);
  if (steps.length === 0) return workingText && <Working text={workingText} />;

  // The current step is in the line itself, so the list has the others.
  const listed = steps.filter((step) => step !== current);
  return (
    <div>
      <button
        type="button"
        className={styles.line}
        aria-expanded={isOpen}
        aria-controls={listId}
        onClick={() => setChoice(!isOpen)}
      >
        {workingText ? <Working text={workingText} /> : <Summary steps={steps} />}
        <ChevronIcon size={16} className={styles.chevron} />
      </button>
      <ol id={listId} hidden={!isOpen} className={styles.list}>
        {listed.map((step) => (
          <StepLine key={step.callId} step={step} />
        ))}
      </ol>
    </div>
  );
}

function Working({ text }: { text: string }) {
  return (
    <span className={styles.working}>
      <SpinnerIcon size={16} className={styles.spinner} />
      {text}
    </span>
  );
}

function Summary({ steps }: { steps: Step[] }) {
  const time = steps.reduce((sum, step) => sum + (step.durationMs ?? 0), 0);
  const refused = steps.filter((step) => step.state === "failed").length;
  return (
    <span className="numbers">
      {formatCount(steps.length, "step")}
      {time >= SHORT_MS && `, ${formatDuration(time)}`}
      {refused > 0 && `, ${refused} stopped`}
    </span>
  );
}

function StepLine({ step }: { step: Step }) {
  const failed = step.state === "failed";
  return (
    <li className={styles.step}>
      {failed ? <CrossIcon size={16} className={styles.cross} /> : <CheckIcon size={16} className={styles.tick} />}
      <span>
        {step.label}
        <span className="visually-hidden">{failed ? ", stopped" : ", done"}</span>
        {step.code && <span className={styles.reason}>{messageFor(step.code).title}</span>}
      </span>
      {step.durationMs !== null && step.durationMs >= SHORT_MS && <span className="numbers">{formatDuration(step.durationMs)}</span>}
    </li>
  );
}
