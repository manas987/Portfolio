import { useEffect, useRef, useState } from "react";
import { config } from "../config";
import { ArrowUp, Close } from "../lib/icons";
import { EyeTracker } from "./EyeTracker";

type Turn = { role: "user" | "model"; text: string };

const SUGGESTIONS = [
  "How does the exchange recover from a crash?",
  "What did he work on at Ascendlink?",
  "What has he built on mobile and with AI?",
];

export function Chat() {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef(0);
  const hoverOpened = useRef(false);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        "button:not([disabled]), input, [href]",
      );
      if (!focusable.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [turns]);

  // Folds itself away after 0.7s of nobody using it: the mouse is off the ball and the panel,
  // nothing is typed, no answer is streaming. Every keystroke and streamed chunk restarts
  // the clock. Hover-capable devices only: on touch there is no "pointer left" to go on,
  // so the panel stays until it is closed.
  useEffect(() => {
    if (!open || hovered || draft || busy) return;
    if (!window.matchMedia("(hover: hover)").matches) return;
    const timer = window.setTimeout(() => setOpen(false), 700);
    return () => window.clearTimeout(timer);
  }, [open, hovered, draft, busy, turns]);

  if (!config.chat.enabled) return null;

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;

    const history = [...turns, { role: "user" as const, text: question }];
    setTurns([...history, { role: "model", text: "" }]);
    setDraft("");
    setBusy(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ turns: history }),
      });

      if (!response.ok) {
        // The server already writes a readable sentence for every failure it owns
        // (unconfigured, rate-limited, upstream down). Show that rather than a generic.
        const reason = (await response.text().catch(() => "")).trim();
        setTurns([
          ...history,
          { role: "model", text: reason || "That request did not go through." },
        ]);
        return;
      }
      if (!response.body) throw new Error("no body");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let answer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        answer += decoder.decode(value, { stream: true });
        setTurns([...history, { role: "model", text: answer }]);
      }

      if (!answer.trim()) {
        setTurns([
          ...history,
          { role: "model", text: "I did not get an answer back. Try again?" },
        ]);
      }
    } catch {
      setTurns([
        ...history,
        {
          role: "model",
          text: "Something went wrong reaching the model. Manas is at " +
            (config.email || "his email") + " if it keeps failing.",
        },
      ]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  return (
    <>
      <button
        type="button"
        className="chat-bubble"
        // Hover opens, after a beat so a cursor passing the corner does not trigger it. Mouse
        // only: touch and pen get the click. The click right after a hover-open keeps the panel
        // open instead of toggling it shut under the cursor that just opened it.
        onPointerEnter={(e) => {
          if (e.pointerType !== "mouse") return;
          setHovered(true);
          if (open) return;
          hoverTimer.current = window.setTimeout(() => {
            hoverOpened.current = true;
            setOpen(true);
          }, 120);
        }}
        onPointerLeave={() => {
          setHovered(false);
          window.clearTimeout(hoverTimer.current);
          hoverOpened.current = false;
        }}
        onClick={() => {
          window.clearTimeout(hoverTimer.current);
          setOpen((v) => (hoverOpened.current ? true : !v));
          hoverOpened.current = false;
        }}
        aria-expanded={open}
        aria-controls="chat-panel"
        aria-label={open ? "Close the portfolio agent" : "Ask about this work"}
      >
        <EyeTracker shape="Ball" size={48} eyeScale={1.5} talk={false} within="html" />
      </button>

      <div
        id="chat-panel"
        className="chat-panel"
        data-open={open}
        role="dialog"
        aria-label={`${config.chat.name}, portfolio agent`}
        aria-modal="false"
        ref={panelRef}
        onPointerEnter={(e) => e.pointerType === "mouse" && setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        inert={!open}
      >
        <div className="chat-head">
          <span className="chat-status" aria-hidden />
          <p className="chat-name">{config.chat.name}</p>
          <p className="chat-role">portfolio agent</p>
          <button
            type="button"
            className="chat-close"
            onClick={() => setOpen(false)}
            aria-label="Close"
          >
            <Close size={14} />
          </button>
        </div>

        <div className="chat-log" ref={logRef}>
          {turns.length === 0 ? (
            <div className="chat-empty">
              <p className="body-copy">
                Ask about the projects, their architecture, or the stack.
                Answers come from his own notes.
              </p>
              <div className="chat-suggestions">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="chat-suggestion"
                    onClick={() => void send(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            turns.map((turn, i) => (
              <div key={i} className="chat-turn" data-role={turn.role}>
                {turn.text ||
                  (busy && i === turns.length - 1 ? (
                    <span className="chat-typing" aria-label="Thinking">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : null)}
              </div>
            ))
          )}
        </div>

        <form
          className="chat-input"
          onSubmit={(e) => {
            e.preventDefault();
            void send(draft);
          }}
        >
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={turns.length ? "Ask a follow-up..." : "Ask anything..."}
            aria-label="Message"
            autoComplete="off"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            aria-label="Send"
          >
            <ArrowUp size={14} />
          </button>
        </form>
      </div>
    </>
  );
}
