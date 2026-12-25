import { useId, type FormEvent, type KeyboardEvent, type Ref } from "react";
import { Button } from "@/client/ui/button";
import { ArrowUpIcon } from "@/client/ui/icons";
import type { MAX_MESSAGE_CHARS } from "@/server/genie/limits";
import styles from "./composer.module.css";

// Only the type comes from the server, so another limit there is a compile error here.
const MAX_CHARS: typeof MAX_MESSAGE_CHARS = 1_000;
const COUNT_FROM = 900;

type ComposerProps = {
  ref: Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (text: string) => void;
  canSend: boolean; // typing is always possible
  onSend: () => void;
};

export function Composer({ ref, value, onChange, canSend, onSend }: ComposerProps) {
  const id = useId();
  const length = value.trim().length;
  const isTooLong = length > MAX_CHARS;
  const isReady = canSend && length > 0 && !isTooLong;

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (isReady) onSend();
  }

  function onKeyDown(event: KeyboardEvent) {
    // While a word is being composed (Hindi, Japanese), Enter only accepts that word.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  }

  return (
    <form method="post" onSubmit={submit}>
      <label htmlFor={id} className="visually-hidden">
        Message to Genie
      </label>
      <div className={styles.box}>
        {/* data-text: a hidden copy of the text that makes the box as high as its content. */}
        <div className={styles.grow} data-text={value}>
          <textarea
            ref={ref}
            id={id}
            rows={1}
            value={value}
            placeholder="Tell Genie what you would like"
            enterKeyHint="send"
            aria-invalid={isTooLong}
            aria-describedby={`${id}-note`}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={onKeyDown}
          />
        </div>
        <Button type="submit" aria-label="Send" disabled={!isReady} className={styles.send}>
          <ArrowUpIcon />
        </Button>
      </div>
      <div id={`${id}-note`} className={styles.note}>
        <span>Nothing is ordered until you say yes.</span>
        {length >= COUNT_FROM ? (
          <span className={`numbers ${isTooLong ? styles.tooLong : ""}`}>
            {length.toLocaleString("en-IN")} of {MAX_CHARS.toLocaleString("en-IN")}
          </span>
        ) : (
          <span className={styles.keys}>Shift + Enter for a new line</span>
        )}
      </div>
    </form>
  );
}
