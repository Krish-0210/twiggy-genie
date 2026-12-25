import { formatCountdown, formatCount } from "@/client/format";
import { messageFor } from "@/client/messages";
import { Button } from "@/client/ui/button";
import { Notice } from "@/client/ui/notice";
import styles from "./chat-notice.module.css";
import type { Activity, ChatProblem } from "./use-chat";

type ChatNoticeProps = {
  activity: Activity | null;
  unreachable: boolean;
  problem: ChatProblem | null;
  secondsLeft: number;
  onCheckNow: () => void;
  onSendAgain: () => void;
};

// The one message above the text box: what is wrong with the chat as a whole, and what to do.
// A reply that failed says so in its own place in the chat.
export function ChatNotice({ activity, unreachable, problem, secondsLeft, onCheckNow, onSendAgain }: ChatNoticeProps) {
  // Without an answer we look again every 2 seconds. The button is for people who cannot wait.
  const checkNow = unreachable && (
    <Button variant="secondary" onClick={onCheckNow}>
      Check now
    </Button>
  );

  if (activity === "checking") {
    return (
      <Notice title="Connection lost. Checking what happened..." action={checkNow}>
        {unreachable ? "There is no answer yet. We keep trying." : "Your message is not sent a second time."}
      </Notice>
    );
  }
  if (activity === "waiting") {
    return (
      <Notice title="Genie is still answering. One moment." action={checkNow}>
        Your new message waits in the box. You can send it when the other reply is finished.
      </Notice>
    );
  }
  if (activity === "opening" && unreachable) {
    return (
      <Notice tone="error" title="Could not open your chat" action={checkNow}>
        Check your internet. We keep trying.
      </Notice>
    );
  }

  switch (problem?.kind) {
    case "not_received":
      return (
        <Notice
          tone="error"
          title="This message was not received"
          action={
            <Button variant="secondary" onClick={onSendAgain}>
              Send again
            </Button>
          }
        >
          <p className={styles.quote}>“{problem.message.text}”</p>
        </Notice>
      );
    case "was_busy":
      return <Notice title="The other reply is finished">You can send your message now.</Notice>;
    case "refused": {
      const { title, hint } = messageFor(problem.error.code);
      const hadToWait = problem.error.retryAfterSeconds !== null;
      return (
        <Notice tone="error" title={title}>
          {hadToWait ? <WaitText seconds={secondsLeft} /> : hint}
        </Notice>
      );
    }
    default:
      return null;
  }
}

function WaitText({ seconds }: { seconds: number }) {
  if (seconds === 0) return "You can send your message now.";
  // For the daily limit nobody needs seconds.
  const time = seconds > 3600 ? `about ${formatCount(Math.ceil(seconds / 3600), "hour")}` : formatCountdown(seconds * 1000);
  return (
    <>
      Your cart and orders are safe.{" "}
      {/* The ticking number is not read out again and again. */}
      <span aria-live="off" className="numbers">
        You can send again in {time}.
      </span>
    </>
  );
}
