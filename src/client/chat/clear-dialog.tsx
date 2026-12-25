import { useState } from "react";
import { flushSync } from "react-dom";
import { ApiError } from "@/client/api";
import { messageFor, type Message } from "@/client/messages";
import { Button } from "@/client/ui/button";
import { Dialog } from "@/client/ui/dialog";
import { Notice } from "@/client/ui/notice";
import styles from "./clear-dialog.module.css";

// The usual text for this code is about sending a message.
const STILL_ANSWERING: Message = { title: "Genie is still answering", hint: "Wait for the reply, then try again." };

type ClearDialogProps = {
  open: boolean;
  onClose: () => void;
  onClear: () => Promise<void>; // throws an ApiError
  onCleared: () => void;
};

export function ClearDialog({ open, onClose, onClear, onCleared }: ClearDialogProps) {
  const [clearing, setClearing] = useState(false);
  const [failure, setFailure] = useState<Message | null>(null);

  function close() {
    if (clearing) return;
    setFailure(null);
    onClose();
  }

  async function clear() {
    setClearing(true);
    setFailure(null);
    try {
      await onClear();
      flushSync(() => {
        setClearing(false);
        onClose();
      });
      onCleared(); // the button that opened this dialog is gone
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      setClearing(false);
      setFailure(error.code === "CHAT_BUSY" ? STILL_ANSWERING : messageFor(error.code));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Clear this chat?"
      footer={
        <>
          <Button variant="secondary" disabled={clearing} onClick={close}>
            Keep it
          </Button>
          <Button variant="danger" loading={clearing} onClick={clear}>
            Clear chat
          </Button>
        </>
      }
    >
      <div className={styles.text}>
        <p>All messages are deleted, and a preview that is still open can no longer be confirmed.</p>
        <p>Your cart and your orders stay.</p>
        {failure && (
          <Notice tone="error" title={failure.title}>
            {failure.hint}
          </Notice>
        )}
      </div>
    </Dialog>
  );
}
