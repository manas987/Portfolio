import { useEffect, useRef, useState } from "react";
import { config } from "../config";
import { ArrowUp, Close } from "../lib/icons";
import { prefersReducedMotion } from "../lib/motion";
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
  // Asked something since the panel last opened: from then on it is a conversation, and the
  // idle auto-close would shut it on someone reading the answer with the mouse elsewhere.
  const [engaged, setEngaged] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const spoke = useRef(false);
  // Happy: while the mouse is on the ball, and for a moment after it finishes an answer.
  const [ballHover, setBallHover] = useState(false);
  const [proud, setProud] = useState(false);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) {
      setProud(true);
      const timer = window.setTimeout(() => setProud(false), 1800);
      wasBusy.current = busy;
      return () => window.clearTimeout(timer);
    }
    wasBusy.current = busy;
  }, [busy]);
  const bubbleRef = useRef<HTMLButtonElement>(null);

  const last = turns[turns.length - 1];
  const answering = busy && last?.role === "model";
  const thinking = answering && !last.text;

  // The first words of an answer: the mouth opens for a beat and a puff of dust flies from it
  // into the reply. Once per answer, not per chunk.
  useEffect(() => {
    if (!answering || !last?.text || spoke.current) return;
    spoke.current = true;
    setSpeaking(true);
    window.setTimeout(() => setSpeaking(false), 900);
    if (open) dust(bubbleRef.current, logRef.current?.lastElementChild);
  }, [answering, last?.text, open]);

  useEffect(() => {
    if (!open) setEngaged(false);
  }, [open]);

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
  // nothing is typed, no answer is streaming, and nothing has been asked since it opened.
  // Every keystroke restarts the clock. Hover-capable devices only: on touch there is no
  // "pointer left" to go on, so the panel stays until it is closed.
  useEffect(() => {
    if (!open || hovered || draft || busy || engaged) return;
    if (!window.matchMedia("(hover: hover)").matches) return;
    const timer = window.setTimeout(() => setOpen(false), 700);
    return () => window.clearTimeout(timer);
  }, [open, hovered, draft, busy, engaged]);

  if (!config.chat.enabled) return null;

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;

    const history = [...turns, { role: "user" as const, text: question }];
    setTurns([...history, { role: "model", text: "" }]);
    setDraft("");
    setBusy(true);
    setEngaged(true);
    spoke.current = false;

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
        ref={bubbleRef}
        type="button"
        className="chat-bubble"
        // Hover opens, after a beat so a cursor passing the corner does not trigger it. Mouse
        // only: touch and pen get the click. The click right after a hover-open keeps the panel
        // open instead of toggling it shut under the cursor that just opened it.
        onPointerEnter={(e) => {
          if (e.pointerType !== "mouse") return;
          setHovered(true);
          setBallHover(true);
          if (open) return;
          hoverTimer.current = window.setTimeout(() => {
            hoverOpened.current = true;
            setOpen(true);
          }, 120);
        }}
        onPointerLeave={() => {
          setHovered(false);
          setBallHover(false);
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
        <EyeTracker
          shape="Ball"
          size={48}
          eyeScale={1.5}
          talk={false}
          within="html"
          thinking={thinking}
          speaking={speaking}
          happy={(ballHover || proud) && !busy}
          // Thinking, it re-reads the question (the user turn just above the empty reply);
          // while the answer streams it reads along, eyes on the newest word.
          gaze={
            thinking
              ? () => logRef.current?.querySelector(".chat-turn:nth-last-child(2)")
              : answering && last.text
                ? () => logRef.current?.querySelector(".chat-turn:last-child .chat-word:last-child")
                : undefined
          }
        />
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
                {/* Answers go in word by word, each one settling out of a blur as it
                    mounts. Keyed by position, so a word already shown never replays. */}
                {(turn.role === "model"
                  ? turn.text &&
                    turn.text.split(/(?<=\s)/).map((word, w) => (
                      <span key={w} className="chat-word">
                        {word}
                      </span>
                    ))
                  : turn.text) ||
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

/**
 * A puff of dust from the ball's mouth into the first line of the answer. Plain elements
 * animated with WAAPI and removed when they land: twenty-odd nodes for under a second, so a
 * canvas would be more machinery than motion. Each grain bows out to the left on the way up
 * (the panel sits up and left of the ball) by a different amount, so the cloud fans out
 * instead of travelling as a line, then shrinks to nothing where the words appear.
 */
function dust(from: Element | null, to: Element | null | undefined) {
  if (!from || !to || prefersReducedMotion()) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  // The mouth sits a little below the ball's centre.
  const x0 = a.left + a.width / 2;
  const y0 = a.top + a.height * 0.68;
  // Staggered over ~0.6s so it reads as a breath coming out, not one explosion.
  for (let i = 0; i < 36; i++) {
    const grain = document.createElement("i");
    grain.className = "chat-dust";
    const size = 2 + Math.random() * 2.5;
    grain.style.width = grain.style.height = `${size}px`;
    document.body.appendChild(grain);
    // Lands somewhere along the first line or two of the reply.
    const tx = b.left + 6 + Math.random() * Math.max(0, Math.min(b.width - 12, 220));
    const ty = b.top + 4 + Math.random() * 18;
    const mx = (x0 + tx) / 2 - 30 - Math.random() * 70;
    const my = (y0 + ty) / 2 + (Math.random() - 0.5) * 70;
    grain
      .animate(
        [
          { transform: `translate(${x0}px, ${y0}px) scale(0.4)`, opacity: 0 },
          { transform: `translate(${mx}px, ${my}px) scale(1)`, opacity: 1, offset: 0.45 },
          { transform: `translate(${tx}px, ${ty}px) scale(0.2)`, opacity: 0 },
        ],
        {
          duration: 700 + Math.random() * 300,
          delay: i * 18,
          easing: "cubic-bezier(0.3, 0.6, 0.3, 1)",
          fill: "backwards",
        },
      )
      .finished.finally(() => grain.remove());
  }
}
