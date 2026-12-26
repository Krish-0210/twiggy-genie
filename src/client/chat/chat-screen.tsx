"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { formatCount } from "@/client/format";
import { Dialog } from "@/client/ui/dialog";
import { ArrowDownIcon, CartIcon, PinIcon, SpinnerIcon, TrashIcon } from "@/client/ui/icons";
import { CartPanel } from "./cart-panel";
import { CountedRupees } from "./counted-rupees";
import { ChatNotice } from "./chat-notice";
import styles from "./chat-screen.module.css";
import { ClearDialog } from "./clear-dialog";
import { Composer } from "./composer";
import { canAnswer, confirmationCard } from "./confirmation";
import { MessageList } from "./message-list";
import { Starters, type ChatProfile } from "./starters";
import { useChat } from "./use-chat";
import { useFollow } from "./use-follow";

export function ChatScreen({ profile }: { profile: ChatProfile & { addressLine: string } }) {
  const chat = useChat();
  const { turns, activity, cart, tick } = chat;
  const [openDialog, setOpenDialog] = useState<"cart" | "clear" | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const { isAway, jumpToEnd } = useFollow(messagesRef, turns, chat.problem ?? activity);

  // The clock only runs while there is a preview that can still be confirmed.
  const card = confirmationCard(turns, chat.now);
  const cardIsOpen = canAnswer(card, false);
  useEffect(() => {
    if (!cardIsOpen) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [cardIsOpen, tick]);

  function fillBox(text: string) {
    chat.setDraft(text);
    boxRef.current?.focus();
  }

  // For buttons that go away when they are pressed: the keyboard focus stays in the chat.
  function goToMessages() {
    jumpToEnd();
    messagesRef.current?.focus({ preventScroll: true });
  }

  const isEmpty = turns.length === 0;
  const cartPanel = <CartPanel cart={cart} failed={chat.cartFailed} onRetry={chat.loadCart} />;

  return (
    <div className={styles.layout}>
      <div className={styles.chat}>
        <h1 className="visually-hidden">Genie</h1>
        <div className={styles.bar}>
          <div className={styles.barContent}>
            <Link href="/profile" className={styles.address} aria-label={`Delivering to ${profile.addressLine}. Change`}>
              <PinIcon size={18} />
              <span>{profile.addressLine}</span>
            </Link>
            <button type="button" className={styles.cartButton} data-filled={cart !== null && cart.items.length > 0} onClick={() => setOpenDialog("cart")}>
              <CartIcon />
              <span className="visually-hidden">Open </span>
              <span className={styles.cartWord}>Cart</span>
              {cart !== null && cart.items.length > 0 && (
                <span className={`${styles.cartSum} numbers`}>
                  <span className={styles.cartCount}>{formatCount(cart.item_count, "item")}, </span>
                  <CountedRupees amount={cart.total} />
                </span>
              )}
            </button>
            {!isEmpty && (
              <button
                type="button"
                className={styles.clearButton}
                disabled={activity !== null}
                onClick={() => setOpenDialog("clear")}
              >
                <TrashIcon />
                <span className={styles.clearText}>Clear chat</span>
              </button>
            )}
          </div>
        </div>

        <div ref={messagesRef} tabIndex={-1} className={styles.messages}>
          {isEmpty && activity === "opening" && (
            <p className={styles.opening}>
              <SpinnerIcon className={styles.spinner} />
              Opening your chat
            </p>
          )}
          {isEmpty && activity !== "opening" && <Starters profile={profile} onPick={fillBox} />}
          {!isEmpty && (
            <MessageList
              turns={turns}
              arrived={chat.arrived}
              card={card}
              busy={!chat.canSend}
              isReopened={activity === "opening"}
              now={chat.now}
              onSend={(text, confirmationId) => {
                chat.sendText(text, confirmationId);
                goToMessages();
              }}
              onReuse={fillBox}
            />
          )}
        </div>

        {/* The finished reply, once. The words that appear one by one are not read out. */}
        <p role="status" className="visually-hidden">
          {chat.announcement}
        </p>

        <div className={styles.dock}>
          {isAway && !isEmpty && (
            <button type="button" className={styles.jump} onClick={goToMessages}>
              <ArrowDownIcon size={16} />
              Jump to latest
            </button>
          )}
          <ChatNotice
            activity={activity}
            unreachable={chat.unreachable}
            problem={chat.problem}
            secondsLeft={chat.secondsLeft}
            onCheckNow={chat.checkNow}
            onSendAgain={() => {
              chat.sendAgain();
              goToMessages();
            }}
          />
          <Composer
            ref={boxRef}
            value={chat.draft}
            onChange={chat.setDraft}
            canSend={chat.canSend}
            onSend={() => {
              chat.sendDraft();
              jumpToEnd();
            }}
          />
        </div>
      </div>

      <aside className={styles.cart} aria-label="Cart">
        {cartPanel}
      </aside>

      {/* Below 1100px the same panel opens as a drawer. */}
      <Dialog open={openDialog === "cart"} onClose={() => setOpenDialog(null)} title="Cart" placement="drawer">
        {cartPanel}
      </Dialog>
      <ClearDialog
        open={openDialog === "clear"}
        onClose={() => setOpenDialog(null)}
        onClear={chat.clearChat}
        onCleared={() => boxRef.current?.focus()}
      />
    </div>
  );
}
