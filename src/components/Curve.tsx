import { useEffect, useRef, useState } from "react";
import type { Project } from "../content";
import { prefersReducedMotion } from "../lib/motion";
import { navigate } from "../lib/router";

/* Motion tuning. Offsets are in card slots; "per frame" means per 1/60 s (frame-rate independent). */
const WHEEL = 0.0077; // slots moved per px of horizontal wheel delta (the OS momentum gives the glide)
const WHEEL_KICK = 0.025; // velocity a wheel step leaves behind, as a fraction of its move
const DRAG_KICK = 0.14; // velocity a drag step leaves behind
const FRICTION = 0.952; // velocity kept per frame once input stops
const DRIFT = (0.001 * 22) / (2 * Math.PI); // idle auto-scroll, slots per frame (0.001 radius, ~0.21 slots/s); content moves left to right
const DRIFT_EASE = 0.22; // how fast the ring settles into the drift after 80 ms without input
const GOAL_EASE = 0.14; // keys and focus glide to a card at this rate
// Speed effects follow an input "impulse" that decays, not the raw velocity, so they swell with
// a swipe and relax as it ends.
const IMPULSE_DECAY = 0.86;
const SQUEEZE = 0.15; // cards lose this much height at full impulse
const EXPAND = 0.12; // and the ring widens this much about the screen centre
const BEND = 0.2; // top and bottom rows sink toward the ring axis by this many card heights
const BLUR = 0.034; // horizontal smear, in texture widths
const FX_EASE = 0.42;
// The glass rim along the left and right edges: refracts the picture outward with a spectral split.
const RIM_PX = 150; // rim width, capped at 18% of the canvas
const RIM_BEND = 0.26;
const RIM_FLARE = 0.3; // vertical share of the refraction
const RIM_DISP = 0.1; // spread between red and blue
const RIM_SHEEN = 0.05;

// Geometry: a ring of 22 slots, seen from √2 radii from its axis (≈5.5 cards in view, ends at ~0.6
// of the centre's height). Cards fill 98.5% of a slot, 16:10, with a continuous-curvature
// (superellipse) corner of 2% of their height.
const SLOTS = 22;
const ALPHA = (2 * Math.PI) / SLOTS;
const DIST = Math.SQRT2;
const FILL = 0.985;
const HALF_W = (FILL * ALPHA) / 2;
const HALF_H = HALF_W / 1.6;
const SIL_A = Math.sqrt(1 - 1 / DIST ** 2) / (DIST - 1 / DIST); // screen slope of the silhouette
const SIZE = 1.1; // overall scale (front card ≈ 31% of the width); with the rim's push the
//   resting ring's ends land just inside the screen edges, as on the reference
const VISIBLE = Math.acos(1 / DIST) / ALPHA + 0.5; // slots from the centre to the silhouette
const LAYER_W = 1024;
const LAYER_H = 640;
const GRID_X = 24; // mesh quads per card
const GRID_Y = 10;

const glf = (n: number) => n.toFixed(6); // GLSL float literal

// World units are CSS px. The ring's front touches z = 0, its axis is at z = -uRadius, and the
// eye is uP in front of z = 0. y points down.
const cardVert = `#version 300 es
in vec2 aPos;            // [-0.5, 0.5]^2 over the card
uniform vec2 uSize;      // card w, h
uniform vec2 uView;      // canvas size
uniform float uP;
uniform float uRadius;
uniform float uAngle;    // card centre round the ring, + to the right
uniform vec3 uFx;        // height scale, width scale, barrel sink of the top/bottom edges
out vec2 vLocal;
out float vShade;

// Moves a point d further from the ring axis.
vec3 pushOut(vec3 w, float d) {
  vec2 r = vec2(w.x, w.z + uRadius);
  float len = max(length(r), 1e-3);
  return vec3(r * (len + d) / len, w.y).xzy - vec3(0.0, 0.0, uRadius);
}

void main() {
  vec2 l = aPos * (uSize + 8.0); // 4 px of margin all round for the antialiased edge
  vLocal = l;
  float th = uAngle + l.x / uRadius;
  vShade = 0.82 + 0.18 * max(cos(th), 0.0); // cards turning away go slightly darker
  vec3 w = vec3(uRadius * sin(th), l.y * uFx.x, uRadius * (cos(th) - 1.0));

  // Barrel: top and bottom rows sink toward the axis, the centre line stays.
  float v = clamp(2.0 * l.y / uSize.y, -1.0, 1.0);
  w = pushOut(w, -uFx.z * (1.0 - sqrt(max(0.0, 1.0 - v * v))));

  w.x *= uFx.y;
  float depth = uP - w.z;
  gl_Position = vec4(w.x * uP / (uView.x * 0.5), -w.y * uP / (uView.y * 0.5), depth - 2.0, depth);
}`;

const cardFrag = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 vLocal;
in float vShade;
uniform sampler2DArray uTex;
uniform float uLayer;
uniform vec2 uSize;
uniform float uCorner;
uniform float uBlur;     // texture widths
out vec4 o;

// Rounded box whose corners are a power-4 superellipse (curvature eases into the straight edge).
float sdCard(vec2 p) {
  vec2 d = abs(p) - uSize * 0.5 + uCorner;
  vec2 m = max(d, 0.0);
  return pow(pow(m.x, 4.0) + pow(m.y, 4.0), 0.25) + min(max(d.x, d.y), 0.0) - uCorner;
}

void main() {
  float dist = sdCard(vLocal);
  float fw = max(fwidth(dist), 1e-4);
  float alpha = clamp(0.5 - dist / fw, 0.0, 1.0);
  vec3 layer = vec3(clamp(vLocal / uSize + 0.5, 0.0, 1.0), uLayer);
  vec3 col = texture(uTex, layer).rgb;
  if (uBlur > 1e-5) {
    // A spinning ring smears sideways: a short symmetric 5-tap blur.
    vec3 bx = vec3(uBlur, 0.0, 0.0);
    col = col * 0.36
      + (texture(uTex, layer - bx).rgb + texture(uTex, layer + bx).rgb) * 0.24
      + (texture(uTex, layer - 2.0 * bx).rgb + texture(uTex, layer + 2.0 * bx).rgb) * 0.08;
  }
  // A whisper of ink round the edge, so a white card still reads on a white page.
  col = mix(col, vec3(0.07), (1.0 - smoothstep(0.0, 1.5, -dist / fw)) * 0.1);
  col *= vShade;
  o = vec4(col * alpha, alpha);
}`;

const postVert = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const postFrag = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform vec2 uRes;       // device px
uniform float uRim;      // device px
out vec4 o;

vec3 spectrum(float t) {
  return clamp(vec3(abs(t * 6.0 - 3.0) - 1.0, 2.0 - abs(t * 6.0 - 2.0), 2.0 - abs(t * 6.0 - 4.0)), 0.0, 1.0);
}

vec4 scene(vec2 px) { return texture(uScene, px / uRes + 0.5); }

void main() {
  vec2 px = gl_FragCoord.xy - uRes * 0.5;
  // Glass rim: inside uRim of the left or right edge the picture is refracted outward (sampled
  // toward the centre, a little toward the centre line too), with each wavelength bent by a
  // slightly different amount. Taps are offset per pixel so the colour fringes stay continuous.
  float d = min(gl_FragCoord.x, uRes.x - gl_FragCoord.x);
  float e = clamp(1.0 - d / uRim, 0.0, 1.0);
  float k = e * e * (3.0 - 2.0 * e);
  if (k <= 0.0) {
    o = scene(px);
    return;
  }
  float side = px.x < 0.0 ? 1.0 : -1.0;
  float lift = -px.y / max(abs(px.x), 1.0);
  vec2 offset = vec2(side, lift * ${glf(RIM_FLARE)}) * ${glf(RIM_BEND)} * uRim * k;
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 acc = vec3(0.0), wsum = vec3(0.0);
  float alpha = 0.0;
  for (int i = 0; i < 12; i++) {
    float s = (float(i) + jitter) / 12.0;
    vec4 c = scene(px + offset * (1.0 + ${glf(RIM_DISP)} * k * (1.0 - 2.0 * s)));
    vec3 w = spectrum(s * 0.75); // red bends furthest, violet least
    acc += c.rgb * w;
    wsum += w;
    alpha += c.a;
  }
  vec4 c = vec4(acc / wsum, alpha / 12.0);
  c.rgb = mix(c.rgb, vec3(c.a), k * k * ${glf(RIM_SHEEN)});
  o = c;
}`;

/** Draws a project into a 16:10 layer: its shot (cover), or its art on a tint until there is one. */
function paint(ctx: CanvasRenderingContext2D, project: Project, img?: HTMLImageElement) {
  const { width: w, height: h } = ctx.canvas;
  ctx.globalCompositeOperation = "source-over";
  if (img && project.shot) {
    const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    ctx.drawImage(img, (w - img.naturalWidth * s) / 2, (h - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    return;
  }
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, project.tint[0]);
  g.addColorStop(1, project.tint[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  if (img) {
    // The art ships on #f3f3f3. Lifting it by 255/243 turns that ground pure white, and multiply
    // then drops it onto the tint, so no grey square shows.
    const s = Math.min(w / img.naturalWidth, h / img.naturalHeight) * 0.9;
    ctx.globalCompositeOperation = "multiply";
    ctx.filter = "brightness(1.0494)";
    ctx.drawImage(img, (w - img.naturalWidth * s) / 2, (h - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    ctx.filter = "none";
  }
}

/** Frame-rate independent ease of `a` toward `b`: `k` is the share covered per 1/60 s. */
const ease = (a: number, b: number, k: number, t: number) => a + (b - a) * (1 - Math.pow(1 - k, t));
const smooth = (x: number) => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};
/** 0 below `edge`, easing to 1 just above it. */
const above = (x: number, edge: number) => smooth((x - edge) / Math.max(0.04, 2 * edge));


/**
 * An endless ring of project shots. It drifts on its own. A sideways swipe or a drag spins it
 * directly (the trackpad's own momentum gives the glide), friction slows it, and it eases back
 * into the drift: no snapping. While a swipe is under way the cards squeeze, the ring widens and
 * bows into a barrel, and the shots smear. Along both screen edges a glass rim refracts the
 * picture outward with a rainbow split. Vertical scrolling is left to the page. Each card is a bent mesh; one rAF loop (skipped off
 * screen). Calls `onUnsupported(true)` when WebGL2 is missing, so the caller can fall back.
 */
export function Curve({ projects, onUnsupported }: { projects: Project[]; onUnsupported: (missing: boolean) => void }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const goRef = useRef<(i: number) => void>(() => {});
  const stepRef = useRef<(d: number) => void>(() => {});
  const [active, setActive] = useState(0);
  const n = projects.length;

  useEffect(() => {
    const wrap = wrapRef.current!;
    const canvas = canvasRef.current!;
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, antialias: false });
    if (!gl) return onUnsupported(true);
    const reduced = prefersReducedMotion();

    // --- GL setup ---
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? "shader");
      return sh;
    };
    const link = (vs: string, fs: string) => {
      const p = gl.createProgram()!;
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
      return p;
    };
    const cardProg = link(cardVert, cardFrag);
    const postProg = link(postVert, postFrag);
    const C = (name: string) => gl.getUniformLocation(cardProg, name);
    const P = (name: string) => gl.getUniformLocation(postProg, name);
    const u = {
      size: C("uSize"), view: C("uView"), p: C("uP"), radius: C("uRadius"), angle: C("uAngle"),
      fx: C("uFx"), layer: C("uLayer"), corner: C("uCorner"),
      blur: C("uBlur"), res: P("uRes"), rim: P("uRim"),
    };
    gl.useProgram(cardProg);
    gl.uniform1i(C("uTex"), 0);
    gl.useProgram(postProg);
    gl.uniform1i(P("uScene"), 1);

    // One card mesh, drawn once per visible slot.
    const cardVao = gl.createVertexArray();
    gl.bindVertexArray(cardVao);
    const verts: number[] = [];
    for (let j = 0; j <= GRID_Y; j++) for (let i = 0; i <= GRID_X; i++) verts.push(i / GRID_X - 0.5, j / GRID_Y - 0.5);
    const idx: number[] = [];
    for (let j = 0; j < GRID_Y; j++)
      for (let i = 0; i < GRID_X; i++) {
        const a = j * (GRID_X + 1) + i, b = a + GRID_X + 1;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    const vbuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    const aLoc = gl.getAttribLocation(cardProg, "aPos");
    gl.enableVertexAttribArray(aLoc);
    gl.vertexAttribPointer(aLoc, 2, gl.FLOAT, false, 0, 0);
    const ibuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);

    const postVao = gl.createVertexArray();
    gl.bindVertexArray(postVao);
    const pbuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pbuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const pLoc = gl.getAttribLocation(postProg, "p");
    gl.enableVertexAttribArray(pLoc);
    gl.vertexAttribPointer(pLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // The cards render here first; the rim pass reads it.
    const sceneTex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0);

    // --- Textures: one array layer per project ---
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(LAYER_W) + 1, gl.RGBA8, LAYER_W, LAYER_H, n);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    const scratch = document.createElement("canvas");
    scratch.width = LAYER_W;
    scratch.height = LAYER_H;
    const ctx = scratch.getContext("2d")!;
    const upload = (i: number, img?: HTMLImageElement, mip = true) => {
      paint(ctx, projects[i]!, img);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, LAYER_W, LAYER_H, 1, gl.RGBA, gl.UNSIGNED_BYTE, scratch);
      if (!mip) return;
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      kick();
    };
    let disposed = false;
    projects.forEach((p, i) => {
      const src = p.shot ?? p.image;
      if (!src) return;
      const img = new Image();
      img.decoding = "async";
      img.onload = () => !disposed && upload(i, img);
      img.src = src;
    });

    // --- Layout ---
    // The wrap (and its canvas) holds the ring; its centre is the ring's centre.
    let W = 0, H = 0, F = 0, R = 0, dpr = 1;
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = wrap.clientWidth;
      // Phones get bigger cards; the ring then runs off both edges.
      const zoom = Math.min(Math.max(1000 / W, 1), 1.7);
      // The resting ring spans 82% of the width before SIZE.
      F = ((0.41 * W) / SIL_A) * zoom * SIZE; // eye distance to the ring's front, CSS px
      R = F / (DIST - 1); // ring radius, CSS px
      H = Math.round(((2 * F * HALF_H) / (DIST - 1)) * 1.2);
      wrap.style.height = `${H}px`;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      kick();
    };
    const cardPx = () => (F * ALPHA) / (DIST - 1); // front slot width, CSS px

    // --- Motion state ---
    // Card i spans u in [i, i + 1); start centred on the first one.
    let offset = 0.5, vel = 0, goal: number | null = null, lastInput = 0;
    let impulse = 0, squeeze = 1, expand = 1, bend = 0, blur = 0;
    let last = 0, frame = 0, shown = -1;

    /** Which project is under a point (CSS px in the wrap), or -1. Same maths as the shader. */
    const pick = (px: number, py: number) => {
      const a = (px - W / 2) / (F * expand), b = (H / 2 - py) / F;
      const k = a * a + 1;
      let r = 1, t = 0, v = 0;
      for (let i = 0; i < 3; i++) {
        const disc = DIST * DIST - k * (DIST * DIST - r * r);
        if (disc < 0) return -1;
        t = (DIST - Math.sqrt(disc)) / k;
        v = (b * t) / (HALF_H * squeeze);
        r = 1 - bend * (1 - Math.sqrt(1 - Math.min(v * v, 1)));
      }
      if (Math.abs(v) > 1) return -1;
      const uu = Math.atan2(a * t, DIST - t) / ALPHA + offset;
      if (Math.abs(uu - Math.floor(uu) - 0.5) > FILL / 2) return -1; // the gap between cards
      return ((Math.floor(uu) % n) + n) % n;
    };

    const cards: { angle: number; layer: number }[] = [];
    const render = (now: number) => {
      const t = last ? Math.min((now - last) / 16.667, 2) : 1; // frames elapsed
      last = now;
      const box = wrap.getBoundingClientRect();


      // --- Spin ---
      if (goal !== null) {
        offset = reduced ? goal : ease(offset, goal, GOAL_EASE, t);
        vel = 0;
        if (Math.abs(goal - offset) < 0.002) {
          offset = goal;
          goal = null;
          lastInput = now;
        }
      } else if (!reduced && !dragging) {
        // The finger drives the ring while dragging; physics takes over on release.
        vel *= Math.pow(FRICTION, t);
        if (now - lastInput > 80) vel = ease(vel, -DRIFT, DRIFT_EASE, t);
        offset += vel * t;
      }
      impulse *= Math.pow(IMPULSE_DECAY, t);
      const m = reduced ? 0 : above(impulse, 0.05);
      squeeze = ease(squeeze, 1 - SQUEEZE * m, FX_EASE, t);
      expand = ease(expand, 1 + EXPAND * m, FX_EASE, t);
      blur = ease(blur, (reduced ? 0 : above(impulse, 0.015)) * BLUR, FX_EASE, t);
      // The bow builds slowly and lets go fast once the ring has nearly stopped.
      const bendGoal = m * m * BEND * 2 * HALF_H;
      const still = 1 - smooth(Math.max(impulse, 18 * Math.abs(vel) * ALPHA) / 0.025);
      bend = ease(bend, bendGoal, bendGoal > bend ? 0.05 : 0.05 + 0.33 * still, t);

      // --- Draw (only while on screen) ---
      if (box.bottom > 0 && box.top < window.innerHeight) {
        const cardW = FILL * ALPHA * R, cardH = cardW / 1.6;
        const reach = Math.ceil(VISIBLE);
        const base = Math.floor(offset);
        cards.length = 0;
        for (let i = base - reach; i < base + reach + 1; i++) {
          const angle = (i + 0.5 - offset) * ALPHA;
          if (Math.abs(angle) > VISIBLE * ALPHA) continue;
          cards.push({ angle, layer: ((i % n) + n) % n });
        }
        cards.sort((a, b) => Math.cos(a.angle) - Math.cos(b.angle)); // far first

        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(cardProg);
        gl.bindVertexArray(cardVao);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.frontFace(gl.CW);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
        gl.uniform2f(u.size, cardW, cardH);
        gl.uniform2f(u.view, W, H);
        gl.uniform1f(u.p, F);
        gl.uniform1f(u.radius, R);
        gl.uniform3f(u.fx, squeeze, expand, bend * R);
        gl.uniform1f(u.corner, 0.02 * cardH);
        gl.uniform1f(u.blur, blur);
        for (const c of cards) {
          gl.uniform1f(u.angle, c.angle);
          gl.uniform1f(u.layer, c.layer);
          gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
        }
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.BLEND);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.useProgram(postProg);
        gl.bindVertexArray(postVao);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, sceneTex);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform2f(u.res, canvas.width, canvas.height);
        gl.uniform1f(u.rim, Math.min(RIM_PX, 0.18 * W) * dpr);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindVertexArray(null);
      }

      const idxActive = ((Math.floor(offset) % n) + n) % n;
      if (idxActive !== shown) setActive((shown = idxActive));
      const moving = !reduced || goal !== null;
      frame = moving ? requestAnimationFrame(render) : 0;
      if (!frame) last = 0;
    };
    const kick = () => {
      if (!frame) frame = requestAnimationFrame(render);
    };

    // --- Wheel: sideways only. Vertical scrolling belongs to the page. ---
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      const dx = e.deltaX * (e.deltaMode === 1 ? 16 : 1);
      const move = WHEEL * dx;
      offset += move;
      vel = WHEEL_KICK * move;
      goal = null;
      impulse = Math.max(impulse, Math.min(0.4, 0.0022 * Math.abs(dx)));
      lastInput = performance.now();
      kick();
    };

    // --- Drag ---
    let down = false, dragging = false, startX = 0, lastX = 0;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      down = true;
      dragging = false;
      startX = lastX = e.clientX;
      vel = 0;
      goal = null;
      lastInput = performance.now();
    };
    const onMove = (e: PointerEvent) => {
      if (!down) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      if (!dragging && Math.abs(e.clientX - startX) > 4) {
        dragging = true;
        wrap.classList.add("is-dragging");
        wrap.setPointerCapture(e.pointerId);
      }
      if (!dragging) return;
      offset -= dx / cardPx();
      vel = (-DRAG_KICK * dx) / cardPx();
      lastInput = performance.now();
      kick();
    };
    const release = () => {
      down = false;
      wrap.classList.remove("is-dragging");
      lastInput = performance.now();
    };
    const onUp = (e: PointerEvent) => {
      if (!down) return;
      const wasDrag = dragging;
      release();
      dragging = false;
      if (wasDrag) return;
      const rect = wrap.getBoundingClientRect();
      const i = pick(e.clientX - rect.left, e.clientY - rect.top);
      if (i >= 0) navigate(`/work/${projects[i]!.slug}`);
    };
    const onCancel = () => {
      release();
      dragging = false;
    };
    const onHover = (e: PointerEvent) => {
      if (down) return;
      const rect = wrap.getBoundingClientRect();
      wrap.style.cursor = pick(e.clientX - rect.left, e.clientY - rect.top) >= 0 ? "pointer" : "";
    };

    // Keys and focus glide to a card centre (card i is centred at offset i + 0.5).
    goRef.current = (i) => {
      const here = Math.floor(offset);
      const d = ((((i - here) % n) + n + Math.floor(n / 2)) % n) - Math.floor(n / 2);
      goal = here + d + 0.5;
      kick();
    };
    stepRef.current = (d) => {
      goal = Math.round((goal ?? offset) - 0.5) + 0.5 + d;
      kick();
    };

    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    wrap.addEventListener("wheel", onWheel, { passive: false });
    wrap.addEventListener("pointerdown", onDown);
    wrap.addEventListener("pointermove", onMove);
    wrap.addEventListener("pointermove", onHover);
    wrap.addEventListener("pointerup", onUp);
    wrap.addEventListener("pointercancel", onCancel);
    resize();
    // Tints first, one mip pass; images replace them as they load.
    projects.forEach((_, i) => upload(i, undefined, false));
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    kick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      ro.disconnect();
      wrap.removeEventListener("wheel", onWheel);
      wrap.removeEventListener("pointerdown", onDown);
      wrap.removeEventListener("pointermove", onMove);
      wrap.removeEventListener("pointermove", onHover);
      wrap.removeEventListener("pointerup", onUp);
      wrap.removeEventListener("pointercancel", onCancel);
      gl.deleteTexture(tex);
      gl.deleteTexture(sceneTex);
      gl.deleteFramebuffer(fbo);
      gl.deleteBuffer(vbuf);
      gl.deleteBuffer(ibuf);
      gl.deleteBuffer(pbuf);
      gl.deleteVertexArray(cardVao);
      gl.deleteVertexArray(postVao);
      gl.deleteProgram(cardProg);
      gl.deleteProgram(postProg);
    };
  }, [projects, n, onUnsupported]);

  const current = projects[active]!;
  return (
    <>
      <div
        className="curve"
        ref={wrapRef}
        role="region"
        aria-roledescription="carousel"
        aria-label="Projects"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") stepRef.current(-1);
          else if (e.key === "ArrowRight") stepRef.current(1);
          else if (e.key === "Enter") navigate(`/work/${current.slug}`);
        }}>
        <canvas ref={canvasRef} aria-hidden />
      </div>
      <ul className="sr-only">
        {projects.map((p, i) => (
          <li key={p.slug}>
            <a href={`/work/${p.slug}`} onFocus={() => goRef.current(i)}>
              {p.title}
            </a>
          </li>
        ))}
      </ul>
      <p className="curve-caption">
        <span key={current.slug} className="curve-name">
          <span className="curve-title">{current.title}</span>
          <span className="mono curve-meta">
            {current.kind} · {current.year}
          </span>
        </span>
      </p>
    </>
  );
}
