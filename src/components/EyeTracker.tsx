import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

/* Eye tracker from Bencho (bencho.dev), MIT — bencho.dev/licence. */

/* ══ Eye tracker ═══════════════════════════════════════════
   A ball with two eyes that watches your cursor, wherever it is
   on the page.

   ── THE EYES ARE ON THE BALL, NOT IN FRONT OF IT ───────────
   The easy version slides two shapes toward the pointer, and it
   reads as stickers on a disc. Here each eye is a point on the
   sphere's surface: looking left turns the ball, so an eye
   travels along the curve, and the one heading for the rim
   moves less and narrows as it turns away from you while the
   other swings wide. That foreshortening is the whole trick —
   it is what makes a flat circle read as something round.

   One turn (yaw and pitch) is the state, sprung toward where
   the pointer is; both eyes are read off it, so they can never
   disagree. It relaxes back to facing you when the pointer
   leaves the window, and it blinks on its own now and then.

   Written straight to the DOM every frame, never through state:
   a pointer move is not a render. */

/* ── inlined from lab/spring ──────────────────────── */
/* ── one spring, for everything that settles ───────────────
   The maths was already on this bench twice, copied by hand:
   Humidity's wheel and Brightness's column both accumulate
   velocity toward a target, damp it, and snap when both the
   delta and the velocity fall under 0.02. Two copies is a
   coincidence; five would be a policy, so it comes out here
   before the elastic blocks are written against it.

   The two shipped copies are deliberately NOT refactored onto
   this. They work, they are tuned, and rewriting the innards
   of two live components to prove a point about duplication
   is how a good afternoon becomes a bad one. This is the one
   new code uses.

   Frames, not milliseconds. `dt` is expressed in sixtieths of
   a second and the damping is RAISED to it rather than
   multiplied by it, so a dropped frame decays the same amount
   of energy as the two frames it replaced. Multiplying is the
   version that makes a spring behave differently on a busy
   page, which is the hardest kind of bug to see.

   The loop parks itself the moment the value has settled.
   CLAUDE.md is not complimentary about the one permanent
   requestAnimationFrame already on this bench and there is no
   case for five more. */

/* Read once, the way the wheel and the pill nav do. A
   preference, not a live input. */
const stillness = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const R = 50; /* the ball's radius, in the 100-unit viewBox */

/* ── the eyes: a style, and where they rest ─────────────────
   Every style is two rounded rectangles, the same size as each
   other — the difference between styles is only their width,
   height and corner — so they all ride the same sphere and
   blink the same way. Any difference in SIZE between the two is
   depth, worked out from the turn, never drawn in.

   The face goes where you are: straight on, centred and level
   when you are on top of it, and it comes back to centre when
   the pointer leaves the window. */
type Eye = { w: number; h: number; r: number };

const SLANT: Eye = { w: 9, h: 15, r: 4.5 };
const STYLES: Record<string, Eye> = {
  Slant: SLANT,
  Dots: { w: 11, h: 11, r: 5.5 },
  Squares: { w: 12, h: 12, r: 3.5 },
};
/* half the gap between the eyes, as a fraction of the radius */
const GAP = 0.19;
/* how far a look to a corner tilts the pair, in degrees at the
   rim — a glance up and right leans them back, like the logo */
const TILT = 64;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/* ── it talks back when you poke it ─────────────────────────
   A press on the toy (never on the mark) opens a little chat
   bubble off its lower right — the pet's bubble, same shape and
   tints — types one short line into it a letter at a time,
   holds it to be read, and folds it away. Never the same line
   twice running. */
const LINES = [
  "Hey, I see you.",
  "Boop.",
  "That tickles.",
  "Hi there!",
  "Stop poking me.",
  "I'm watching you.",
  "Again? Okay.",
  "You found me.",
];
const TINTS = ["#3b5bff", "#179c52", "#e0307f"];
const KEY_MS = 38;
const HOLD_MS = 1500;
/* how long nobody has to move, click or type before it dozes off */
const NAP_MS = 20000;

/* ── the body, in three shapes ──────────────────────────────
   The eyes are worked out on a sphere whatever the body is, so
   the turn reads the same on all three; the body is only the
   outline they are clipped to. The cube is a soft square, the
   pill lies on its side — both keep the eyes' resting spot
   inside them. */
const BALL = "M50 0 A50 50 0 1 1 49.99 0 Z";
const SHAPES: Record<string, string> = {
  Ball: BALL,
  /* a smaller circle, the same area as the hexagon, for the mark
     that changes between the two */
  Circle: "M50 7 A43 43 0 1 1 49.99 7 Z",
  Cube: "M30 6 H70 A24 24 0 0 1 94 30 V70 A24 24 0 0 1 70 94 H30 A24 24 0 0 1 6 70 V30 A24 24 0 0 1 30 6 Z",
  Pill: "M34 17 H66 A33 33 0 0 1 66 83 H34 A33 33 0 0 1 34 17 Z",
  /* six sides with softened corners: stood on a point, and lying
     on a flat side */
  Hexagon: "M59.53 8.50 L81.18 21.00 Q90.70 26.50 90.70 37.50 L90.70 62.50 Q90.70 73.50 81.18 79.00 L59.53 91.50 Q50.00 97.00 40.47 91.50 L18.82 79.00 Q9.30 73.50 9.30 62.50 L9.30 37.50 Q9.30 26.50 18.82 21.00 L40.47 8.50 Q50.00 3.00 59.53 8.50 Z",
  "Hex flat": "M91.50 59.53 L79.00 81.18 Q73.50 90.70 62.50 90.70 L37.50 90.70 Q26.50 90.70 21.00 81.18 L8.50 59.53 Q3.00 50.00 8.50 40.47 L21.00 18.82 Q26.50 9.30 37.50 9.30 L62.50 9.30 Q73.50 9.30 79.00 18.82 L91.50 40.47 Q97.00 50.00 91.50 59.53 Z",
};

/* ── morphing between shapes ────────────────────────────────
   The shapes are written as different kinds of path — arcs for
   the ball and the pill, lines and curves for the hexagon — so
   they cannot be tweened as they are. Each is read instead as
   its distance from the centre at a set of evenly spaced angles
   (they are all star-shaped about the centre, so a ray from the
   middle crosses each edge once), and a morph is those distances
   eased from one set to the other and drawn back out as a path.
   Measured once per shape, off the browser's own hit-testing,
   and kept. */
const RAYS = 120;
const radii = new Map<string, number[]>();

function measure(shape: string): number[] {
  const hit = radii.get(shape);
  if (hit) return hit;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", SHAPES[shape] ?? BALL);
  svg.appendChild(path);
  document.body.appendChild(svg);
  const pt = svg.createSVGPoint();
  const out: number[] = [];
  for (let i = 0; i < RAYS; i++) {
    const a = (i / RAYS) * Math.PI * 2 - Math.PI / 2;
    let lo = 0, hi = 60;
    for (let k = 0; k < 16; k++) {
      const mid = (lo + hi) / 2;
      pt.x = 50 + Math.cos(a) * mid;
      pt.y = 50 + Math.sin(a) * mid;
      if (path.isPointInFill(pt)) lo = mid; else hi = mid;
    }
    out.push(lo);
  }
  svg.remove();
  radii.set(shape, out);
  return out;
}

function outline(r: number[]): string {
  let d = "";
  r.forEach((v, i) => {
    const a = (i / r.length) * Math.PI * 2 - Math.PI / 2;
    d += `${i ? "L" : "M"}${(50 + Math.cos(a) * v).toFixed(2)} ${(50 + Math.sin(a) * v).toFixed(2)}`;
  });
  return d + "Z";
}

export function EyeTracker({
  /* how far the ball turns toward the pointer, 0..100 */
  follow = 60,
  /* how much the turn overshoots and settles, 0..100 */
  bounce = 30,
  size = 100,
  shape = "Cube",
  eyes: look = "Slant",
  /* the eyes' size against the body; a small mark wants them
     bigger than a big one does to read at all */
  eyeScale = 1,
  /* the eyes' width on its own, for a thinner or fuller stroke */
  eyeWidth = 1,
  /* how round the eyes' corners are, 1 fully round; below 1 they
     start to square off */
  eyeRound = 1,
  /* the eyes' height on its own */
  eyeHeight = 1,
  /* a mark rather than a toy: it ignores the pointer, looks
     straight ahead, glances somewhere every five seconds and
     blinks every two */
  idle = false,
  /* whether a press makes it talk. Off when it sits inside a
     button that already has a job for the click. */
  talk = true,
  /* the box it watches inside, as a selector; left unset it is the
     card, stage or board it sits in */
  within,
  /* eyes up and off to the side, narrowed, wandering: waiting on
     an answer. Wins over everything else. */
  thinking = false,
  /* the mouth is open */
  speaking = false,
  /* something to look at instead of the pointer, asked every
     frame so it can be an element that is still being written */
  gaze,
  /* ^ ^ eyes, a small smile and pink cheeks */
  happy = false,
}: {
  follow?: number;
  bounce?: number;
  size?: number;
  shape?: string;
  eyes?: string;
  eyeScale?: number;
  eyeWidth?: number;
  eyeRound?: number;
  eyeHeight?: number;
  idle?: boolean;
  talk?: boolean;
  within?: string;
  thinking?: boolean;
  speaking?: boolean;
  gaze?: () => Element | null | undefined;
  happy?: boolean;
} = {}) {
  const still = stillness();
  const pokes = talk && !idle;
  const box = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState("");
  const [talking, setTalking] = useState(false);
  const [tint, setTint] = useState(TINTS[0]);
  const turn = useRef(0);
  const lastLine = useRef(-1);
  useEffect(() => () => { turn.current++; }, []);
  const poke = async () => {
    if (!pokes) return;
    const mine = ++turn.current;
    const pool = LINES.map((_, i) => i).filter((i) => i !== lastLine.current);
    const i = pool[Math.floor(Math.random() * pool.length)] ?? 0;
    lastLine.current = i;
    const line = LINES[i] ?? "";
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    setTint(TINTS[Math.floor(Math.random() * TINTS.length)]);
    setTyped("");
    setTalking(true);
    for (let k = 1; k <= line.length; k++) {
      await wait(KEY_MS + Math.random() * 30);
      if (mine !== turn.current) return;
      setTyped(line.slice(0, k));
    }
    await wait(HOLD_MS);
    if (mine !== turn.current) return;
    setTalking(false);
  };
  const eyes = useRef<(SVGGElement | null)[]>([]);
  const mouthEl = useRef<SVGGElement>(null);
  const brows = useRef<(SVGPathElement | null)[]>([]);
  const cheeks = useRef<(SVGEllipseElement | null)[]>([]);
  const faceEl = useRef<SVGGElement>(null);
  const ballEl = useRef<SVGSVGElement>(null);
  const knobs = useRef({ follow, bounce, eyeScale, thinking, speaking, gaze, happy });
  knobs.current = { follow, bounce, eyeScale, thinking, speaking, gaze, happy };
  const base = STYLES[look] ?? SLANT;
  const eye = {
    w: base.w * eyeScale * eyeWidth,
    h: base.h * eyeScale * eyeHeight,
    r: base.r * eyeScale * eyeWidth * eyeRound,
  };
  const eyeNow = useRef(eye);
  eyeNow.current = eye;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    /* where the face is on the ball (fractions of the radius),
       its speed, and where it is heading — one spring on a point,
       read as a turn when the eyes are drawn */
    const t = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };
    /* where the pointer (or the idle glance) alone would have it look */
    const p = { tx: 0, ty: 0 };
    let raf = 0;
    let prev = 0;
    let blink = 0;
    let nextBlink = performance.now() + 2200;
    /* eased toward their targets each frame: how narrowed the eyes
       are (thinking), and how open the mouth is (speaking) */
    let squint = 0;
    let mouth = 0;
    /* how happy (^ ^ and blush), how asleep, and how far the whole
       face is tipped to one side — the same easing as the two above */
    let joy = 0;
    let sleep = 0;
    let lean = 0;
    /* ── the hop ─────────────────────────────────────────────
       A squash-and-stretch jump, played once when it starts
       talking (a big one: "oh! I know!") and when it is woken (a
       small one: a start). Written onto the whole svg, so the ball,
       face and all leave the button's shadow behind on the floor. */
    let hopAt = -1e9;
    let hopAmp = 1;
    const hop = (amp: number) => {
      if (still) return;
      hopAt = performance.now();
      hopAmp = amp;
    };
    let wasSpeaking = false;
    /* the last time anyone moved, clicked or typed; long enough
       after it, it falls asleep */
    let lastActive = performance.now();
    const wake = () => {
      if (sleep > 0.5) hop(0.55);
      lastActive = performance.now();
    };

    const draw = (now: number) => {
      /* a blink is 160ms down and up, as a squash on each eye —
         twice as slow while thinking, which reads as considering */
      const blinkMs = knobs.current.thinking ? 320 : 160;
      let lid = 1;
      if (now > nextBlink) {
        blink = now;
        nextBlink = now + (idle ? 2000 : knobs.current.thinking ? 1600 : 2600 + Math.random() * 3200);
      }
      const since = now - blink;
      if (since < blinkMs) lid = 1 - 0.9 * Math.sin((since / blinkMs) * Math.PI);
      /* asleep, the lids come all the way down */
      lid *= 1 - 0.95 * sleep;

      /* the head tilt is a turn of the whole face about the ball's
         centre, under the sphere maths: the ball is round, so only
         the features can be seen to go */
      faceEl.current?.setAttribute("transform", `rotate(${lean.toFixed(2)} 50 50)`);

      /* the turn that brings the front of the ball to the face's
         spot: yaw about the vertical, pitch about the horizontal */
      const as = (v: number) => Math.asin(clamp(v, -0.92, 0.92));
      const yaw = as(t.x);
      const pitch = -as(t.y);
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      /* the pair leans with a diagonal look and stands level on
         the axes: up-right and down-left lean one way, the other
         two the other, nothing straight on */
      const tilt = TILT * t.x * t.y;
      /* bigger eyes stand a little further apart */
      const g0 = GAP * Math.max(1, knobs.current.eyeScale * 0.8);

      [-g0, g0].forEach((x0, i) => {
        const g = eyes.current[i];
        if (!g) return;
        /* the eye as a point on the unit sphere, either side of
           the front, turned with the ball */
        const z0 = Math.sqrt(1 - x0 * x0);
        const x1 = x0 * cy + z0 * sy;
        const z1 = -x0 * sy + z0 * cy;
        const y2 = -z1 * sp;
        const z2 = z1 * cp;
        /* depth: the eye nearer the rim is further from you, so it
           is smaller all over and narrower still across the turn */
        const near = clamp(z2, 0, 1);
        const k = 0.45 + 0.55 * near;
        const sx = k * (0.7 + 0.3 * near);
        /* ── the size is written as a size, never as a scale ──
           A scale stretches the corner with the shape: an eye
           narrowed for depth or squashed by a blink had elliptical
           corners, rounder on one side than the other. Writing the
           width and height directly keeps every corner the same
           radius, clamped so it never exceeds half a side. */
        const e0 = eyeNow.current;
        const w = e0.w * sx;
        /* happy closes the eye from below into its ^: the open eye
           squashes as the arc fades in over it */
        /* asleep does the same into the other curve, a closed lid ‿ */
        const shut = Math.max(joy, sleep);
        const h = Math.max(0.6, e0.h * k * lid * (1 - 0.85 * shut));
        const rect = g.firstElementChild as SVGRectElement | null;
        if (rect) {
          rect.setAttribute("x", (-w / 2).toFixed(2));
          rect.setAttribute("y", (-h / 2).toFixed(2));
          rect.setAttribute("width", w.toFixed(2));
          rect.setAttribute("height", h.toFixed(2));
          rect.setAttribute("rx", Math.min(e0.r, w / 2, h / 2).toFixed(2));
          rect.style.opacity = (1 - shut).toFixed(2);
        }
        const arc = rect?.nextElementSibling as SVGPathElement | null | undefined;
        if (arc) {
          const aw = e0.w * 0.7 * sx;
          const ah = e0.h * 0.45 * k;
          /* happy bows up (^), asleep hangs down (‿) */
          const bow = joy >= sleep ? -1 : 1;
          arc.setAttribute(
            "d",
            `M${(-aw).toFixed(2)} ${(-bow * ah * 0.35).toFixed(2)} Q0 ${(bow * ah * 1.1).toFixed(2)} ${aw.toFixed(2)} ${(-bow * ah * 0.35).toFixed(2)}`,
          );
          arc.style.opacity = shut.toFixed(2);
        }
        g.setAttribute(
          "transform",
          `translate(${(50 + x1 * R).toFixed(2)} ${(50 + y2 * R).toFixed(2)}) rotate(${tilt.toFixed(2)})`,
        );
        g.style.opacity = z2 < 0.05 ? "0" : "1";
      });

      /* ── the brows: only while thinking, the 🤔 pair ────────────
         What makes the face "thinking" is that the two brows
         disagree: the left one lifted high and nearly flat, bobbing
         a slow "hmm"; the right one sitting low, right on its eye,
         its OUTER end curving down. Matching brows read as surprise
         (both up) or worry (both slanted in), and a low brow slanted
         toward the nose reads as anger — the first try did that and
         looked evil. They rise out of the eyes as they fade in, so
         they arrive instead of appearing. */
      const onBall = (x0: number, y0: number) => {
        const z0 = Math.sqrt(Math.max(0, 1 - x0 * x0 - y0 * y0));
        const x1 = x0 * cy + z0 * sy;
        const z1 = -x0 * sy + z0 * cy;
        return { x: 50 + x1 * R, y: 50 + (y0 * cp - z1 * sp) * R, z: y0 * sp + z1 * cp };
      };
      const hmm = 0.035 * (0.5 + 0.5 * Math.sin(now / 320));
      const rise = (1 - squint) * 0.12;
      [-g0, g0].forEach((x0, i) => {
        const b = brows.current[i];
        if (!b) return;
        const raised = i === 0;
        const at = onBall(x0, (raised ? -0.46 - hmm : -0.33) + rise);
        const near = clamp(at.z, 0, 1);
        const k = 0.45 + 0.55 * near;
        const bw = eyeNow.current.w * 0.85 * k * (0.7 + 0.3 * near);
        /* the raised brow is a shallow arch; the low one a deeper
           arch, hugging the top of its eye */
        const bh = (raised ? 2 : 4) * k;
        b.setAttribute("d", `M${(-bw).toFixed(2)} ${(bh / 2).toFixed(2)} Q0 ${(-bh * 1.5).toFixed(2)} ${bw.toFixed(2)} ${(bh / 2).toFixed(2)}`);
        /* clockwise turns drop the right end: on the low brow that
           is its outer end, which is the emoji's droop. The raised one
           tips the other way by a hair, its outer end up. */
        b.setAttribute(
          "transform",
          `translate(${at.x.toFixed(2)} ${at.y.toFixed(2)}) rotate(${(tilt + (raised ? -4 : 9)).toFixed(2)})`,
        );
        b.style.opacity = at.z < 0.05 ? "0" : squint.toFixed(2);
      });

      /* ── the cheeks: pink, below and outside each eye ───────────
         On the sphere like everything else, so they slide round and
         narrow with the turn. Soft rather than solid: a blush that
         is a hard disc reads as a sticker. */
      [-1, 1].forEach((side, i) => {
        const c = cheeks.current[i];
        if (!c) return;
        const at = onBall(side * (g0 + 0.2), 0.2);
        const near = clamp(at.z, 0, 1);
        const k = 0.45 + 0.55 * near;
        c.setAttribute("rx", (8 * k * (0.7 + 0.3 * near)).toFixed(2));
        c.setAttribute("ry", (4.5 * k).toFixed(2));
        c.setAttribute("cx", at.x.toFixed(2));
        c.setAttribute("cy", at.y.toFixed(2));
        c.style.opacity = at.z < 0.05 ? "0" : (0.75 * joy).toFixed(2);
      });

      /* ── the mouth: a point below the eyes, on the same sphere ──
         Same rotation as the eyes, with the y the eyes never needed
         (they sit on the equator; the mouth sits below it). Shut, it
         is not drawn at all — the face is eyes-only until it talks.
         Thinking draws the other mouth in the same spot: a small
         frown, the "hmm" face, faded in as the open one fades out. */
      const m = mouthEl.current;
      const rect = m?.firstElementChild as SVGRectElement | null | undefined;
      const frown = rect?.nextElementSibling as SVGPathElement | null | undefined;
      if (m && rect && frown) {
        const y0 = 0.36;
        const z0 = Math.sqrt(1 - y0 * y0);
        const x1 = z0 * sy;
        const z1 = z0 * cy;
        const y2 = y0 * cp - z1 * sp;
        const z2 = y0 * sp + z1 * cp;
        const near = clamp(z2, 0, 1);
        const k = 0.45 + 0.55 * near;
        const w = 16 * k * (0.7 + 0.3 * near) * (0.6 + 0.4 * mouth);
        const h = 0.6 + 13 * mouth * k;
        rect.setAttribute("x", (-w / 2).toFixed(2));
        rect.setAttribute("y", (-h / 2).toFixed(2));
        rect.setAttribute("width", w.toFixed(2));
        rect.setAttribute("height", h.toFixed(2));
        rect.setAttribute("rx", Math.min(w / 2, h / 2).toFixed(2));
        m.setAttribute("transform", `translate(${(50 + x1 * R).toFixed(2)} ${(50 + y2 * R).toFixed(2)})`);
        m.style.opacity = z2 < 0.05 ? "0" : "1";
        rect.style.opacity = mouth < 0.05 ? "0" : "1";
        /* the 🤔 mouth: flat from the left, its right end bending
           down. One end down, not both — an arch with both ends down
           read as sad. Sizes scale with depth like everything else
           on the face. */
        const fw = 8 * k * (0.7 + 0.3 * near);
        const fh = 4 * k;
        /* happy borrows the same stroke for a small smile, narrower
           than the hmm: whichever mood is stronger draws it */
        frown.setAttribute(
          "d",
          joy > squint
            ? `M${(-fw * 0.6).toFixed(2)} ${(-fh * 0.3).toFixed(2)} Q0 ${(fh * 1.3).toFixed(2)} ${(fw * 0.6).toFixed(2)} ${(-fh * 0.3).toFixed(2)}`
            : `M${(-fw).toFixed(2)} ${(-fh * 0.2).toFixed(2)} Q${(fw * 0.2).toFixed(2)} ${(-fh * 0.6).toFixed(2)} ${fw.toFixed(2)} ${(fh * 0.7).toFixed(2)}`,
        );
        frown.style.opacity = (Math.max(squint, joy) * (1 - mouth)).toFixed(2);
      }

      /* ── the hop, and asleep ──────────────────────────────────
         Squash on the floor, stretch on the way up, a parabola in
         the air, squash again on landing. Measured in the ball's
         own size so a bigger ball jumps higher. Asleep it breathes:
         a slow swell, nothing else moving. */
      const svg = ballEl.current;
      if (svg) {
        const u = (now - hopAt) / 560;
        let y = 0, sx = 1, sy = 1;
        if (u >= 0 && u < 0.14) {
          const a = u / 0.14;
          sx = 1 + 0.14 * a; sy = 1 - 0.14 * a;
        } else if (u >= 0.14 && u < 0.64) {
          const v = (u - 0.14) / 0.5;
          const s = 0.1 * (1 - v);
          sx = 1 - s; sy = 1 + s;
          y = -0.28 * Math.sin(Math.PI * v);
        } else if (u >= 0.64 && u < 1) {
          const q = 0.1 * Math.sin(Math.PI * ((u - 0.64) / 0.36));
          sx = 1 + q; sy = 1 - q;
        }
        sx = 1 + (sx - 1) * hopAmp;
        sy = 1 + (sy - 1) * hopAmp;
        y *= hopAmp;
        const breathe = 1 + 0.03 * sleep * Math.sin(now / 900);
        /* the layout width, which a transform does not change */
        const size = svg.clientWidth || 48;
        svg.style.transform =
          u >= 1 && sleep < 0.01
            ? ""
            : `translateY(${(y * size).toFixed(2)}px) scale(${(sx * breathe).toFixed(3)}, ${(sy * breathe).toFixed(3)})`;
        svg.toggleAttribute("data-asleep", sleep > 0.7);
      }
    };

    /* ── it only runs while it can be seen ───────────────────
       Off screen or in a background tab the loop stops; it starts
       again the moment the ball comes back into view */
    let seen = true;
    const tick = (now: number) => {
      if (!seen || document.hidden) { raf = 0; prev = 0; return; }
      const dt = prev ? Math.min(2.5, (now - prev) / 16.67) : 1;
      prev = now;

      /* ── what it is looking at, decided per frame ─────────────
         A gaze target beats thinking beats the pointer. The pointer
         target (p) is kept up to date underneath the other two, so
         when they let go it is already looking at you. */
      const mood = knobs.current;
      const target = mood.gaze?.();
      if (target) {
        const g = target.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        /* thinking over a piece of text reads it again: the eyes
           sweep slowly from one end of it to the other and back */
        const across = mood.thinking ? 0.5 + 0.35 * Math.sin(now / 700) : 0.5;
        const dx = g.left + g.width * across - (r.left + r.width / 2);
        const dy = g.top + g.height / 2 - (r.top + r.height / 2);
        const d = Math.hypot(dx, dy) || 1;
        /* thinking turns less far, so the brows and mouth stay on
           the side of the ball facing you */
        const far = Math.min(mood.thinking ? 0.26 : 0.75, Math.tanh(d / 160) * 0.9);
        t.tx = (dx / d) * far;
        t.ty = (dy / d) * far;
      } else if (mood.thinking) {
        /* nothing to read: a little up and to the left */
        t.tx = -0.18;
        t.ty = -0.3;
      } else if (mood.happy) {
        /* smiling, it faces you: the pointer pulls it only a little,
           so the ^ ^ and the cheeks stay on the front of the ball */
        t.tx = p.tx * 0.35;
        t.ty = p.ty * 0.35;
      } else {
        t.tx = p.tx;
        t.ty = p.ty;
      }
      const ease =(v: number, to: number, rate: number) => (still ? to : v + (to - v) * Math.min(1, rate * dt));
      squint = ease(squint, mood.thinking ? 1 : 0, 0.12);
      mouth = ease(mouth, mood.speaking ? 1 : 0, 0.3);
      /* not while it has anything to do: asleep only when it is
         neither thinking, talking, reading nor being smiled at */
      const drowsy =
        !idle && !mood.thinking && !mood.speaking && !mood.happy && !target && now - lastActive > NAP_MS;
      /* nods off slowly, wakes fast */
      sleep = ease(sleep, drowsy ? 1 : 0, drowsy ? 0.015 : 0.3);
      joy = ease(joy, mood.happy && !mood.thinking ? 1 : 0, 0.18);
      /* the puppy head-tilt while thinking; a slight droop asleep */
      lean = ease(lean, mood.thinking ? -12 : 8 * sleep, 0.08);
      if (mood.speaking && !wasSpeaking) hop(1);
      wasSpeaking = mood.speaking;
      if (sleep > 0.3) {
        /* asleep, the head drops forward */
        t.tx = 0;
        t.ty = 0.2;
      }

      if (still) {
        t.x = t.tx;
        t.y = t.ty;
      } else {
        /* one spring for both axes; Bounce loosens the damping */
        const k = 0.06;
        const d = 0.34 - (clamp(knobs.current.bounce, 0, 100) / 100) * 0.22;
        t.vx += ((t.tx - t.x) * k - t.vx * d) * dt;
        t.vy += ((t.ty - t.y) * k - t.vy * d) * dt;
        t.x += t.vx * dt;
        t.y += t.vy * dt;
      }
      draw(now);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const resume = () => { if (!raf && seen && !document.hidden) raf = requestAnimationFrame(tick); };
    const io = new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; resume(); });
    io.observe(el);
    document.addEventListener("visibilitychange", resume);
    const unwatch = () => { io.disconnect(); document.removeEventListener("visibilitychange", resume); };

    /* ── the face goes where you are ──────────────────────────
       A spot out along the pointer's direction, further the
       further away you are — so on top of it the face is dead
       centre, and off in a corner it is out by that corner's
       rim, turned, one eye smaller and the pair leaning. */
    /* ── only while you are in its card ─────────────────────
       It watches the pointer while the pointer is inside the
       card, stage or board it sits in, and faces front again the
       moment you leave — a wall of these all turning after a
       cursor crossing the page read as noise. The reach is
       measured against that card, so the eyes arrive at the rim
       as you arrive at its edge. */
    const frame = el.closest<HTMLElement>(within ?? ".bench-card, .dtl-block, .board, .sf-thumb") ?? el;
    const aim = (e: PointerEvent) => {
      wake();
      const f = frame.getBoundingClientRect();
      if (e.clientX < f.left || e.clientX > f.right || e.clientY < f.top || e.clientY > f.bottom) {
        p.tx = 0;
        p.ty = 0;
        return;
      }
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const reach = Math.max(60, Math.min(f.width, f.height) * 0.28);
      const far = Math.min(0.85, Math.tanh(d / reach) * (clamp(knobs.current.follow, 0, 100) / 100) * 1.5);
      p.tx = (dx / d) * far;
      p.ty = (dy / d) * far;
    };
    const rest = () => { p.tx = 0; p.ty = 0; };

    /* ── idle: straight ahead, and now and then a glance ──────
       Every 5 seconds it looks off in a random direction,
       holds it for a moment, and comes back to centre. */
    if (idle) {
      let glance = 0;
      const look = () => {
        const a = Math.random() * Math.PI * 2;
        const far = 0.45 + Math.random() * 0.25;
        p.tx = Math.cos(a) * far;
        p.ty = Math.sin(a) * far;
        glance = window.setTimeout(() => {
          rest();
          glance = window.setTimeout(look, 5000 - 900);
        }, 900);
      };
      glance = window.setTimeout(look, 5000);
      return () => {
        cancelAnimationFrame(raf);
        unwatch();
        window.clearTimeout(glance);
      };
    }

    window.addEventListener("pointermove", aim, { passive: true });
    document.documentElement.addEventListener("pointerleave", rest);
    /* typing and tapping count as being here too, not only moving */
    window.addEventListener("keydown", wake);
    window.addEventListener("pointerdown", wake);
    return () => {
      cancelAnimationFrame(raf);
      unwatch();
      window.removeEventListener("pointermove", aim);
      document.documentElement.removeEventListener("pointerleave", rest);
      window.removeEventListener("keydown", wake);
      window.removeEventListener("pointerdown", wake);
    };
  }, [still, idle, within]);

  const s = clamp(size, 16, 180);
  const body = SHAPES[shape] ?? BALL;
  const clip = `eyt-clip-${useId().replace(/:/g, "")}`;

  /* ── a change of shape is a morph, not a swap ─────────────
     The first shape is drawn from its own path; every change
     after that eases the outline across in about half a second,
     with a little overshoot so it lands. Both the body and the
     clip the eyes sit in are written each frame. */
  const bodyEl = useRef<SVGPathElement>(null);
  const clipEl = useRef<SVGPathElement>(null);
  const shown = useRef<number[] | null>(null);
  const from = useRef(shape);
  useLayoutEffect(() => {
    if (from.current === shape) return;
    const start = shown.current ?? measure(from.current);
    const end = measure(shape);
    from.current = shape;
    if (still) {
      shown.current = end;
      const d = outline(end);
      bodyEl.current?.setAttribute("d", d);
      clipEl.current?.setAttribute("d", d);
      return;
    }
    const t0 = performance.now();
    const ms = 520;
    let raf = 0;
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / ms);
      /* ease out with a touch of overshoot */
      const c = 1.3;
      const e = 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2);
      const r = start.map((a, i) => a + ((end[i] ?? a) - a) * e);
      shown.current = r;
      const d = outline(r);
      bodyEl.current?.setAttribute("d", d);
      clipEl.current?.setAttribute("d", d);
      if (u < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [shape, still]);
  return (
    <div
      className="eyt"
      ref={box}
      style={{ "--eyt-size": `${s}px` } as React.CSSProperties}
      role="img"
      aria-label="A ball with two eyes that follows the cursor"
    >
      <svg
        ref={ballEl}
        className="eyt-ball"
        viewBox="0 0 100 100"
        data-poke={pokes || undefined}
        onClick={pokes ? poke : undefined}
      >
        <defs>
          <clipPath id={clip}>
            <path ref={clipEl} d={shown.current ? outline(shown.current) : body} />
          </clipPath>
        </defs>
        <path ref={bodyEl} className="eyt-body" d={shown.current ? outline(shown.current) : body} />
        <g clipPath={`url(#${clip})`}>
        <g ref={faceEl}>
        {[0, 1].map((i) => (
          <ellipse
            key={`cheek-${i}`}
            className="eyt-cheek"
            style={{ opacity: 0 }}
            ref={(n) => {
              cheeks.current[i] = n;
            }}
          />
        ))}
        {[0, 1].map((i) => (
          <g key={i} ref={(n) => { eyes.current[i] = n; }}>
            <rect
              className="eyt-eye"
              x={-eye.w / 2}
              y={-eye.h / 2}
              width={eye.w}
              height={eye.h}
              rx={eye.r}
            />
            {/* the happy ^, drawn over the closing eye */}
            <path className="eyt-arc" style={{ opacity: 0 }} />
          </g>
        ))}
          <g ref={mouthEl} style={{ opacity: 0 }}>
            <rect className="eyt-eye" style={{ opacity: 0 }} />
            <path className="eyt-frown" style={{ opacity: 0 }} />
          </g>
          {[0, 1].map((i) => (
            <path
              key={i}
              className="eyt-brow"
              style={{ opacity: 0 }}
              ref={(n) => {
                brows.current[i] = n;
              }}
            />
          ))}
        </g>
        </g>
        {/* asleep: three z's float up off the top right, one after
            another. Outside the clip, they leave the ball. */}
        <g className="eyt-zzz" aria-hidden="true">
          <text x="74" y="18">z</text>
          <text x="74" y="18">z</text>
          <text x="74" y="18">z</text>
        </g>
      </svg>
      {pokes ? (
        <span
          className="eyt-say"
          data-on={talking || undefined}
          aria-live="polite"
          style={{ "--tint": tint } as React.CSSProperties}
        >
          <span>{typed}</span>
          <span className="eyt-caret" />
        </span>
      ) : null}
    </div>
  );
}
