import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PAUSE_MS } from "@/client/voice/auto-send";
import { createListener } from "@/client/voice/listener";
import type { Recogniser } from "@/client/voice/recognition";

class FakeRecogniser implements Recogniser {
  lang = "";
  continuous = true;
  interimResults = false;
  maxAlternatives = 5;
  onstart: Recogniser["onstart"] = null;
  onresult: Recogniser["onresult"] = null;
  onnomatch: Recogniser["onnomatch"] = null;
  onerror: Recogniser["onerror"] = null;
  onend: Recogniser["onend"] = null;
  start = vi.fn();
  stop = vi.fn();
  // Like a browser: abort() also sends events, here at once.
  abort = vi.fn(() => {
    this.onerror?.({ error: "aborted" });
    this.onend?.();
  });

  hear(...parts: string[]) {
    this.onresult?.({ results: parts.map((transcript) => [{ transcript }]) });
  }
  fail(error: string) {
    this.onerror?.({ error });
    this.onend?.();
  }
}

function setUp() {
  const recognisers: FakeRecogniser[] = [];
  const screen = { box: "", bill: false, canSend: true };
  const sent: string[] = [];
  const listener = createListener({
    create: () => {
      const recogniser = new FakeRecogniser();
      recognisers.push(recogniser);
      return recogniser;
    },
    host: {
      readBox: () => screen.box,
      showText: (text) => void (screen.box = text),
      billIsOpen: () => screen.bill,
      canSend: () => screen.canSend,
      send: (text) => void sent.push(text),
    },
  });
  // Starts and returns the recogniser of this session.
  const speak = (...parts: string[]) => {
    listener.start("en-IN");
    const recogniser = recognisers.at(-1)!;
    recogniser.onstart?.();
    if (parts.length > 0) recogniser.hear(...parts);
    return recogniser;
  };
  return { listener, recognisers, screen, sent, speak };
}

const idle = (note: string | null = null) => ({ phase: "idle", note });
const PAUSING = { phase: "pausing", note: "sending" };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  expect(vi.getTimerCount()).toBe(0); // no test leaves something behind
  vi.useRealTimers();
});

describe("a normal message", () => {
  test("is shown live and sent once after the pause", () => {
    const { listener, recognisers, screen, sent } = setUp();
    const phases: string[] = [];
    const unsubscribe = listener.subscribe(() => phases.push(listener.getState().phase));

    listener.start("hi-IN");
    const [recogniser] = recognisers;
    expect(recogniser).toMatchObject({ lang: "hi-IN", continuous: false, interimResults: true, maxAlternatives: 1 });
    expect(recogniser.start).toHaveBeenCalledOnce();
    recogniser.onstart?.();
    recogniser.hear(" कुछ ");
    expect(screen.box).toBe("कुछ");
    recogniser.hear(" कुछ तीखा", " 300 के अंदर ", "");
    expect(screen.box).toBe("कुछ तीखा 300 के अंदर");
    recogniser.onend?.();

    expect(listener.getState()).toEqual(PAUSING);
    vi.advanceTimersByTime(PAUSE_MS - 1);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual(["कुछ तीखा 300 के अंदर"]);
    expect(listener.getState()).toEqual(idle());
    expect(phases).toEqual(["starting", "listening", "pausing", "idle"]);

    // Nothing can send it a second time.
    recogniser.hear("again");
    recogniser.onend?.();
    vi.advanceTimersByTime(100_000);
    expect(sent).toHaveLength(1);

    unsubscribe();
    listener.start("en-IN");
    expect(phases).toHaveLength(4);
    listener.cancel();
  });

  test("sends what was checked, whatever the box says", () => {
    const { screen, sent, speak } = setUp();
    speak("one dosa").onend?.();
    screen.box = "yes";
    vi.advanceTimersByTime(PAUSE_MS);
    expect(sent).toEqual(["one dosa"]);
  });

  test("a word that the browser takes back is not sent", () => {
    const { listener, screen, sent, speak } = setUp();
    const recogniser = speak("dosa");
    recogniser.hear("");
    recogniser.onend?.();
    expect([screen.box, sent, listener.getState()]).toEqual(["", [], idle("no_speech")]);
  });
});

describe("start", () => {
  test("does nothing while the chat is busy or the microphone is in use", () => {
    const { listener, recognisers, screen, speak } = setUp();
    screen.canSend = false;
    listener.start("en-IN");
    expect(recognisers).toHaveLength(0);
    screen.canSend = true;
    speak("one dosa");
    listener.start("en-IN");
    recognisers[0].onend?.();
    listener.start("en-IN"); // in the pause
    expect(recognisers).toHaveLength(1);
    expect(listener.getState()).toEqual(PAUSING);
    listener.cancel();
  });

  test("may throw", () => {
    const { listener, screen } = setUp();
    const host = { readBox: () => "", showText: () => {}, billIsOpen: () => false, canSend: () => true, send: () => {} };
    const broken = new FakeRecogniser();
    broken.start.mockImplementation(() => {
      throw new Error("InvalidStateError");
    });
    const creates = [
      () => broken,
      () => {
        throw new Error("no service");
      },
    ];
    for (const create of creates) {
      const other = createListener({ create, host });
      other.start("en-IN");
      expect(other.getState()).toEqual(idle("unavailable"));
    }
    expect([listener.getState(), screen.box]).toEqual([idle(), ""]);
  });

  test("takes the old note away", () => {
    const { listener, speak } = setUp();
    speak().fail("network");
    expect(listener.getState()).toEqual(idle("no_network"));
    listener.start("en-IN");
    expect(listener.getState()).toEqual({ phase: "starting", note: null });
    listener.cancel();
  });
});

describe("errors", () => {
  test.each([
    ["not-allowed", "blocked"],
    ["service-not-allowed", "unavailable"],
    ["audio-capture", "no_microphone"],
    ["no-speech", "no_speech"],
    ["network", "no_network"],
    ["language-not-supported", "language"],
    ["aborted", "other"], // by the browser, not by us
    ["something-new", "other"],
  ])("%s keeps the text and never sends", (error, note) => {
    const { listener, screen, sent, speak } = setUp();
    speak("one dosa").fail(error);
    expect(listener.getState()).toEqual(idle(note));
    vi.advanceTimersByTime(100_000);
    expect([screen.box, sent]).toEqual(["one dosa", []]);
  });

  test("nothing heard", () => {
    const { listener, speak } = setUp();
    speak().onend?.();
    expect(listener.getState()).toEqual(idle("no_speech"));
    speak().onnomatch?.();
    expect(listener.getState()).toEqual(idle("no_speech"));
  });
});

describe("stop", () => {
  test("keeps the last words and never sends", () => {
    const { listener, screen, sent, speak } = setUp();
    const recogniser = speak("one");
    listener.stop();
    listener.stop();
    expect(recogniser.stop).toHaveBeenCalledOnce();
    expect(listener.getState().phase).toBe("stopping");
    recogniser.hear("one dosa");
    recogniser.onend?.();
    expect(listener.getState()).toEqual(idle("press_send"));
    vi.advanceTimersByTime(100_000);
    expect([screen.box, sent]).toEqual(["one dosa", []]);
  });

  test("gives up when the browser never ends", () => {
    const { listener, sent, speak } = setUp();
    const recogniser = speak("one dosa");
    recogniser.stop.mockImplementation(() => {
      throw new Error("InvalidStateError");
    });
    listener.stop();
    vi.advanceTimersByTime(2_999);
    expect(recogniser.abort).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(recogniser.abort).toHaveBeenCalledOnce();
    expect([listener.getState(), sent]).toEqual([idle("press_send"), []]);
  });

  test("an 'aborted' after it is no error", () => {
    const { listener, speak } = setUp();
    const recogniser = speak("one dosa");
    listener.stop();
    recogniser.fail("aborted");
    expect(listener.getState()).toEqual(idle("press_send"));
  });

  test("happens by itself after 60 seconds", () => {
    const { listener, sent, speak } = setUp();
    const recogniser = speak("one dosa");
    vi.advanceTimersByTime(60_000);
    expect(recogniser.stop).toHaveBeenCalledOnce();
    recogniser.onend?.();
    vi.advanceTimersByTime(100_000);
    expect([listener.getState(), sent]).toEqual([idle("press_send"), []]);
  });

  test("in the pause it stops the sending", () => {
    const { listener, sent, speak } = setUp();
    speak("one dosa").onend?.();
    listener.stop();
    vi.advanceTimersByTime(100_000);
    expect([listener.getState(), sent]).toEqual([idle(), []]);
  });
});

describe("cancel", () => {
  test.each(["cancel", "dispose"] as const)("%s ends the listening, and late events change nothing", (end) => {
    const { listener, screen, sent, speak } = setUp();
    const recogniser = speak("one dosa");
    listener[end]();
    expect(recogniser.abort).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    screen.box = "typed";
    recogniser.onstart?.();
    recogniser.hear("one dosa please");
    recogniser.onnomatch?.();
    recogniser.fail("network");
    expect([listener.getState(), screen.box, sent]).toEqual([idle(), "typed", []]);
  });

  test("typing in the pause stops the sending and keeps the text", () => {
    const { listener, screen, sent, speak } = setUp();
    speak("one dosa").onend?.();
    vi.advanceTimersByTime(PAUSE_MS - 1);
    listener.cancel();
    vi.advanceTimersByTime(100_000);
    expect([listener.getState(), screen.box, sent]).toEqual([idle(), "one dosa", []]);
  });

  test("an old session does not disturb a new one, also after dispose", () => {
    const { listener, screen, sent, speak } = setUp();
    const old = speak("old");
    listener.dispose();
    screen.box = "";
    const recogniser = speak("one dosa");
    old.hear("old words");
    old.fail("network");
    expect([listener.getState().phase, screen.box]).toEqual(["listening", "one dosa"]);
    recogniser.onend?.();
    old.onend?.();
    vi.advanceTimersByTime(PAUSE_MS);
    expect(sent).toEqual(["one dosa"]);
  });

  test("takes a note away", () => {
    const { listener, speak } = setUp();
    speak().fail("network");
    listener.cancel();
    expect(listener.getState()).toEqual(idle());
  });
});

describe("only written into the box", () => {
  const nothingSent = (sent: string[]) => {
    vi.advanceTimersByTime(100_000);
    expect(sent).toEqual([]);
  };

  test("an answer to an open bill", () => {
    const { listener, screen, sent, speak } = setUp();
    screen.bill = true;
    speak("make it two").onend?.();
    expect([listener.getState(), screen.box]).toEqual([idle("press_send_bill"), "make it two"]);
    nothingSent(sent);
  });

  test("a bill that is open only at the start, or only while the user speaks", () => {
    const { listener, screen, sent, speak } = setUp();
    screen.bill = true;
    const first = speak();
    screen.bill = false; // it has expired
    first.hear("make it two");
    first.onend?.();
    expect(listener.getState()).toEqual(idle("press_send_bill"));

    screen.box = "";
    const second = speak();
    screen.bill = true;
    second.hear("make it");
    screen.bill = false;
    second.hear("make it two");
    second.onend?.();
    expect(listener.getState()).toEqual(idle("press_send_bill"));
    nothingSent(sent);
  });

  test("a bill that opens in the pause", () => {
    const { listener, screen, sent, speak } = setUp();
    speak("make it two").onend?.();
    screen.bill = true;
    vi.advanceTimersByTime(PAUSE_MS);
    expect(listener.getState()).toEqual(idle("press_send_bill"));
    nothingSent(sent);
  });

  test("when the chat became busy in the pause", () => {
    const { listener, screen, sent, speak } = setUp();
    speak("one dosa").onend?.();
    screen.canSend = false;
    vi.advanceTimersByTime(PAUSE_MS);
    expect(listener.getState()).toEqual(idle("press_send"));
    nothingSent(sent);
  });

  test.each(["yes", "हाँ", "haan kar do", "cancel my order"])("%j without a bill", (text) => {
    const { listener, screen, sent, speak } = setUp();
    speak(text).onend?.();
    expect([listener.getState(), screen.box]).toEqual([idle("press_send"), text]);
    nothingSent(sent);
  });

  test.each([
    ["One dosa", "One dosa and an idli"],
    ["One dosa\n", "One dosa\nand an idli"],
  ])("beside the text %j", (before, after) => {
    const { listener, screen, sent, speak } = setUp();
    screen.box = before;
    speak("and an", "idli").onend?.();
    expect([listener.getState(), screen.box]).toEqual([idle("press_send"), after]);
    nothingSent(sent);
  });
});
