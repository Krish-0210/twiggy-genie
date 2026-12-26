// The state of the chat screen: the turns, the cart, the text box and what is going on right now.
// The rules for sending and checking are in send.ts, without React.
//
// Nothing here sends a message by itself, and no effect ever does: every POST starts with a click or
// the Enter key. The one exception is sendSpoken, which only the voice listener calls, and only when
// src/client/voice/auto-send.ts allows it.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError } from "@/client/api";
import { request } from "@/client/api";
import { showReply, showRupeeSign } from "@/client/format";
import { useCountdown } from "@/client/use-countdown";
import { createPause, loadConversation, newMessage, sendMessage, waitUntilIdle, type Message } from "./send";
import { applyEvent, newTurn, turnFromSaved } from "./turns";
import type { Conversation, GenieEvent, Turn } from "./types";
import { useCart } from "./use-cart";

// What the chat is busy with. null: free, a message can be sent.
export type Activity =
  | "opening" // loading the chat, or waiting for a reply that was already running
  | "sending" // the reply is on its way
  | "checking" // the connection broke: looking what happened to the message
  | "waiting" // the message was refused, because another reply is still running
  | "clearing";

export type ChatProblem =
  | { kind: "refused"; error: ApiError }
  | { kind: "was_busy" } // the other reply is finished now
  | { kind: "not_received"; message: Message };

// How long a reply that just finished counts as new, so its cards may animate in. Longer than the
// longest of those animations, and short enough that nothing plays twice.
const ARRIVAL_MS = 1_000;

export function useChat() {
  const [turns, setTurns] = useState<Turn[]>([]);
  // The turn that finished just now, while the screen was open. Never one of a saved chat.
  const [arrived, setArrived] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date()); // for the countdown of the preview
  const [activity, setActivity] = useState<Activity | null>("opening");
  const [unreachable, setUnreachable] = useState(false); // the last look at the chat got no answer
  const [problem, setProblem] = useState<ChatProblem | null>(null);
  const [draft, setDraft] = useState(""); // the text in the box
  const [announcement, setAnnouncement] = useState(""); // the finished reply, for screen readers
  const { secondsLeft, start: startCountdown } = useCountdown(); // after "too many messages"
  const { cart, failed: cartFailed, showCart, loadCart } = useCart();
  const [pause] = useState(createPause);

  // A ref and not state: a second click can come before React has drawn the first one.
  const isFree = useRef(false);
  const leaving = useRef<AbortSignal>(null); // aborted when the user leaves the screen

  // Every change of the turns also moves the clock, so a new preview starts with the right time.
  const changeTurns = useCallback((change: (turns: Turn[]) => Turn[]) => {
    setTurns(change);
    setNow(new Date());
  }, []);

  const tick = useCallback(() => setNow(new Date()), []);

  const showConversation = useCallback(
    (conversation: Conversation) => changeTurns(() => conversation.turns.map(turnFromSaved)),
    [changeTurns],
  );

  useEffect(() => {
    if (arrived === null) return;
    const timer = setTimeout(() => setArrived(null), ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [arrived]);

  const setFree = useCallback(() => {
    isFree.current = true;
    setActivity(null);
    setUnreachable(false);
  }, []);

  // Opening the screen: load the chat, and wait if a reply is still running.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    leaving.current = signal;
    isFree.current = false;

    async function open() {
      let hadToWait = false;
      const conversation = await waitUntilIdle({
        load: async () => {
          const loaded = await loadConversation(signal);
          hadToWait ||= loaded.busy;
          if (!signal.aborted) {
            showConversation(loaded);
            if (hadToWait && !loaded.busy) setArrived(loaded.turns.at(-1)?.message_id ?? null);
          }
          return loaded;
        },
        wait: pause.wait,
        signal,
        onCheck: (answered) => setUnreachable(!answered),
      });
      if (conversation === null) return;
      setFree();
      if (hadToWait) {
        setAnnouncement(showReply(conversation.turns.at(-1)?.reply ?? "", false));
        void loadCart(); // that reply may have changed it
      }
    }
    void open();
    void loadCart();

    return () => {
      controller.abort();
      pause.skip();
    };
  }, [loadCart, pause, setFree, showConversation]);

  // fromBox: the text was typed, so it goes back into the box when it was not accepted.
  async function send(message: Message, fromBox: boolean) {
    const signal = leaving.current;
    if (!isFree.current || signal === null) return;
    isFree.current = false;
    setActivity("sending");
    setProblem(null);
    setAnnouncement("");
    if (fromBox) setDraft("");

    let turn = newTurn(message.messageId, message.text);
    changeTurns((current) => [...current, turn]);

    function onEvent(event: GenieEvent) {
      turn = applyEvent(turn, event);
      changeTurns((current) => [...current.slice(0, -1), turn]);
      // In the same render as the cards, which appear once the turn is no longer running.
      if (event.type === "done") setArrived(message.messageId);
      if (event.type === "cart_updated") showCart(event.cart);
      if (event.type === "order_updated") void loadCart(); // placing an order empties the cart
    }

    function takeBack() {
      changeTurns((current) => current.filter(({ messageId }) => messageId !== message.messageId));
      if (fromBox) setDraft((typed) => (typed === "" ? message.text : `${message.text}\n${typed}`));
    }

    const result = await sendMessage(message, {
      fetch: window.fetch,
      load: () => loadConversation(signal),
      wait: pause.wait,
      signal,
      onEvent,
      onConnectionLost: () => setActivity("checking"),
      onChatBusy: () => {
        setActivity("waiting");
        takeBack();
      },
      onCheck: (answered) => setUnreachable(!answered),
    });
    if (result.kind === "stopped") return; // the page goes away

    if (result.kind === "refused") {
      takeBack();
      setProblem(result);
      startCountdown(result.error.retryAfterSeconds ?? 0);
    } else if (result.kind !== "done") {
      showConversation(result.conversation);
      const saved = result.conversation.turns.find(({ message_id }) => message_id === message.messageId);
      if (saved) turn = turnFromSaved(saved);
      if (result.kind === "loaded") setArrived(message.messageId);
      if (result.kind === "not_received") setProblem({ kind: "not_received", message });
      if (result.kind === "busy") setProblem({ kind: "was_busy" });
      if (result.kind === "old_bill") setProblem({ kind: "refused", error: result.error });
    }
    // After a broken connection or a failed turn we may have missed a change.
    if (result.kind !== "done" || turn.status === "failed") void loadCart();
    if (result.kind === "done" || result.kind === "loaded") setAnnouncement(turn.text ? showReply(turn.text, false) : showRupeeSign(turn.error?.message ?? ""));
    setFree();
  }

  // Throws an ApiError when the server refuses. The cart and the orders stay.
  async function clearChat() {
    if (!isFree.current) return;
    isFree.current = false;
    setActivity("clearing");
    try {
      await request("/api/chat", { method: "DELETE" });
      changeTurns(() => []);
      setProblem(null); // also forgets "Send again": the server no longer knows the old message ids
      setAnnouncement("The chat is empty now.");
    } finally {
      setFree();
    }
  }

  const canSend = activity === null && secondsLeft === 0;

  return {
    turns,
    arrived,
    now,
    tick,
    activity,
    unreachable,
    problem,
    secondsLeft,
    canSend,
    announcement,
    draft,
    setDraft,
    cart,
    cartFailed,
    loadCart,
    clearChat,
    checkNow: pause.skip,
    sendDraft: () => canSend && draft.trim() !== "" && void send(newMessage(draft), true),
    // Exactly this text, not what is in the box: it is the text that was checked. If it is refused it
    // goes back into the box, like a typed one.
    sendSpoken: (text: string) => canSend && text.trim() !== "" && void send(newMessage(text), true),
    // For the buttons of the cards.
    sendText: (text: string, confirmationId?: string) => canSend && void send(newMessage(text, confirmationId), false),
    // The same message with the same id, so the server can never run it twice. The yes of a Confirm
    // button never goes into the box: typed again, it would no longer belong to its bill.
    sendAgain: () =>
      problem?.kind === "not_received" && void send(problem.message, problem.message.confirmationId === undefined),
  };
}
