import React, { useEffect, useRef } from 'react';

export type EyePhase = 'idle' | 'reading' | 'writing' | 'done';

// Глаз в духе Python-примера пользователя: ASCII-сетка с богатой ramp-градацией,
// текстурированная радужка с волокнами, склера с прожилками, кожа с шумом,
// изогнутые ресницы, звёзды и плавные моргания. Адаптация под фазы чата Nexus:
// idle — живой цикл «открылся → смотрит → моргнул → закрылся», reading — взгляд по строкам,
// writing — взгляд вниз. Полного зоома в космос из примера здесь нет: глаз — шапка чата.

const COLS = 104;
const ROWS = 52;
const CW = 9;
const CH = 9;
const WIDTH = COLS * CW;
const HEIGHT = ROWS * CH;
const RAMP = " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";
const NR = RAMP.length - 1;
const WO = 0.78;
const HU = 0.3;
const HL = 0.2;
const RI = 0.27;
const RP0 = 0.098;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const sstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const ease = (t: number) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Одномерный value-noise массив (как noise1d/_up2 в примере), нормализованный в [0,1]. */
function makeNoise1D(n: number, grids: [number, number][], rng: () => number): Float32Array {
  const out = new Float32Array(n);
  for (const [g, w] of grids) {
    const base = Array.from({ length: g }, () => rng());
    for (let i = 0; i < n; i++) {
      const idx = (i * g) / n;
      const i0 = Math.floor(idx) % g;
      const fr = idx - Math.floor(idx);
      const f = fr * fr * (3 - 2 * fr);
      out[i] += w * (base[i0] * (1 - f) + base[(i0 + 1) % g] * f);
    }
  }
  let mean = 0;
  for (let i = 0; i < n; i++) mean += out[i];
  mean /= n;
  let sd = 0;
  for (let i = 0; i < n; i++) sd += (out[i] - mean) * (out[i] - mean);
  sd = Math.sqrt(sd / n);
  for (let i = 0; i < n; i++) out[i] = clamp01(0.5 + (out[i] - mean) / (sd * 3 + 1e-9));
  return out;
}

function hash2(ix: number, iy: number): number {
  const h = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

interface LidEdges {
  vu: number;
  vl: number;
  cu: number;
  cl: number;
}

function lidEdges(u0: number, ou: number): LidEdges {
  const s = u0 / WO;
  const wu = s < -0.12 ? 0.88 : 1.12;
  const cu = Math.pow(Math.max(0, 1 - Math.pow((s + 0.12) / wu, 2)), 0.8);
  const cl = Math.pow(Math.max(0, 1 - Math.pow(s - 0.08, 2)), 0.9);
  const vc = 0.03 * cl;
  const vl = vc + (HL * cl - vc) * (0.35 + 0.65 * ou);
  const vu = vl + (-HU * cu - vl) * ou;
  return { vu, vl, cu, cl };
}

export default function EyeIndicator(props: { phase: EyePhase; progress?: number; accentColor?: string; theme?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<EyePhase>(props.phase);
  const progressRef = useRef(props.progress ?? 0);

  useEffect(() => {
    phaseRef.current = props.phase;
  }, [props.phase]);
  useEffect(() => {
    progressRef.current = props.progress ?? 0;
  }, [props.progress]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rng = mulberry32(5);
    const NA = 1024;
    const A1 = makeNoise1D(NA, [[900, 0.5], [300, 0.3], [120, 0.2]], rng);
    const A2 = makeNoise1D(NA, [[700, 0.5], [200, 0.3], [80, 0.2]], rng);
    const A3 = makeNoise1D(NA, [[13, 1]], rng);
    const A4 = makeNoise1D(NA, [[48, 1]], rng);

    const starRng = mulberry32(11);
    const stars = Array.from({ length: 170 }, () => ({
      x: starRng() * WIDTH,
      y: starRng() * HEIGHT,
      ph: starRng() * 6.28,
      fr: 1 + starRng() * 2.5,
      warm: starRng() < 0.3,
      big: starRng() < 0.08,
    }));

    const lashRng = mulberry32(21);
    const UP_L = Array.from({ length: 40 }, (_, i) => ({
      s0: -0.92 + (1.84 * i) / 39,
      lf: 0.92 + lashRng() * 0.16,
    }));
    const LO_L = Array.from({ length: 18 }, (_, i) => ({
      s0: -0.7 + (1.4 * i) / 17,
      lf: 0.9 + lashRng() * 0.2,
    }));

    // Растровые координаты клеток — один раз.
    const cellU = new Float32Array(COLS);
    for (let c = 0; c < COLS; c++) cellU[c] = ((c + 0.5) * CW - WIDTH / 2) / HEIGHT;
    const cellV = new Float32Array(ROWS);
    for (let r = 0; r < ROWS; r++) cellV[r] = ((r + 0.5) * CH - HEIGHT / 2) / HEIGHT;

    const colorCache = new Map<number, string>();
    const cssColor = (r: number, g: number, b: number, a: number) => {
      const ri = Math.max(0, Math.min(255, Math.round(r * 255)));
      const gi = Math.max(0, Math.min(255, Math.round(g * 255)));
      const bi = Math.max(0, Math.min(255, Math.round(b * 255)));
      const ab = Math.max(0, Math.min(15, Math.round(a * 15)));
      const key = (ab << 24) | (ri << 16) | (gi << 8) | bi;
      let s = colorCache.get(key);
      if (!s) {
        s = ab >= 15 ? `rgb(${ri},${gi},${bi})` : `rgba(${ri},${gi},${bi},${(ab / 15).toFixed(2)})`;
        if (colorCache.size < 8192) colorCache.set(key, s);
      }
      return s;
    };

    const pickLashChar = (angRad: number) => {
      let deg = ((angRad * 180) / Math.PI) % 180;
      if (deg < 0) deg += 180;
      if (deg < 25 || deg >= 155) return '-';
      if (deg < 70) return '/';
      if (deg < 110) return '|';
      return '\\';
    };

    let raf = 0;
    let frame = 0;
    let last = 0;
    let smoothOpen = 0;
    let smoothLookX = 0;
    let smoothLookY = 0;
    // Бленд цели между фазами: при смене фазы цель плавно перетекает за ~6 кадров.
    let lastPhase: EyePhase = phaseRef.current;
    let prevRawTarget = 0;
    let blendFrom = 0;
    let blendK = 1;

    const render = (ts: number) => {
      raf = requestAnimationFrame(render);
      if (ts - last < 40) return;
      last = ts;
      frame++;
      if (document.hidden) return;
      const t = ts / 1000;
      const phase = phaseRef.current;
      const progress = Math.max(0, Math.min(1, progressRef.current || 0));

      // Целевая открытость и взгляд по фазам.
      let openTarget = 1;
      let lookX = 0;
      let lookY = 0;
      const blinkFrame = (cycle: number, from: number, width: number) => {
        const b = frame % cycle;
        return b > from ? 0.45 + 0.55 * Math.abs(Math.cos(((b - from) / width) * Math.PI)) : 1;
      };
      if (phase === 'idle') {
        // Живой цикл примера: открылся → смотрит → закрылся → пауза.
        const cyc = t % 9.5;
        if (cyc < 1.3) openTarget = ease(cyc / 1.3);
        else if (cyc < 7.3) openTarget = 1;
        else if (cyc < 8.6) openTarget = 1 - ease((cyc - 7.3) / 1.3);
        else openTarget = 0;
        if (openTarget > 0.5) openTarget *= blinkFrame(170, 152, 18);
        lookX = 0.03 * Math.sin(t * 0.7) + 0.015 * Math.sin(t * 1.9 + 2);
        lookY = 0.018 * Math.sin(t * 0.9 + 1);
      } else if (phase === 'reading') {
        const p = Math.min(1, progress / 0.12);
        openTarget = p * p * (3 - 2 * p);
        openTarget *= blinkFrame(170, 152, 18);
        const inLine = (progress * 4) % 1;
        lookX = -0.055 + 0.11 * inLine;
        lookY = -0.028 + 0.056 * progress;
      } else if (phase === 'writing') {
        openTarget = blinkFrame(150, 134, 16);
        lookX = 0.02 * Math.sin(t * 1.3);
        lookY = -0.045;
      } else {
        openTarget = Math.abs(Math.cos(progress * Math.PI));
      }

      // Бленд цели при смене фазы: цель не прыгает, а перетекает за ~6 кадров.
      const rawTarget = openTarget;
      if (phase !== lastPhase) {
        blendFrom = prevRawTarget;
        blendK = 0;
        lastPhase = phase;
      }
      if (blendK < 1) {
        blendK = Math.min(1, blendK + 1 / 10);
        openTarget = mix(blendFrom, rawTarget, ease(blendK));
      }
      prevRawTarget = rawTarget;

      // Асимметричное сглаживание: открытие отзывчивое, закрытие мягкое.
      const openRate = openTarget > smoothOpen ? 0.1 : 0.03;
      smoothOpen += (openTarget - smoothOpen) * openRate;
      if (Math.abs(openTarget - smoothOpen) < 0.002) smoothOpen = openTarget;
      smoothLookX += (lookX - smoothLookX) * 0.04;
      smoothLookY += (lookY - smoothLookY) * 0.04;
      const ou = smoothOpen;
      const gx = smoothLookX;
      const gy = smoothLookY;
      const Rp = RP0 * (0.82 + 0.18 * ou) * (1 + 0.03 * Math.sin(t * 1.9));
      // Лёгкое «дыхание» зума в покое.
      const zoom = phase === 'idle' ? 1 + 0.018 * Math.sin(t * 0.45) : 1;

      ctx.clearRect(0, 0, WIDTH, HEIGHT);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // Звёзды.
      ctx.font = 'bold 9px "Cascadia Mono", Consolas, "Courier New", monospace';
      for (const s of stars) {
        const a = 0.16 + 0.5 * (0.5 + 0.5 * Math.sin(t * s.fr + s.ph));
        ctx.fillStyle = s.warm ? `rgba(255,224,178,${a.toFixed(2)})` : `rgba(190,214,255,${a.toFixed(2)})`;
        ctx.fillText(s.big ? '*' : '.', s.x, s.y);
      }

      // Сцена глаза по клеткам.
      for (let r = 0; r < ROWS; r++) {
        const v0 = cellV[r] / zoom;
        for (let c = 0; c < COLS; c++) {
          const u = cellU[c] / zoom;
          const s = u / WO;
          if (Math.abs(s) > 1.35 && Math.abs(v0) > 0.34) continue;
          const { vu, vl, cu } = lidEdges(u, ou);
          const vt = v0 + 0.055 * s;
          const du = vt - vu;
          const dl = vl - vt;
          const dIn = Math.min(du, dl);
          const inside = dIn > 0;

          let cr: number, cg: number, cb: number, alpha = 1;

          if (inside) {
            const pmU = u - gx;
            const pmV = v0 - gy;
            const rad = Math.sqrt(pmU * pmU + pmV * pmV);

            // Радужка.
            const rn = clamp01((rad - Rp) / Math.max(0.001, RI - Rp));
            const ia = Math.floor((((Math.atan2(pmV, pmU) / (2 * Math.PI)) % 1) + 1) % 1 * NA) % NA;
            const rb = rn * 14;
            const i0 = Math.floor(rb);
            const fr = rb - i0;
            const f =
              0.55 * A1[ia] +
              0.45 * (A2[(ia + i0 * 131) % NA] * (1 - fr) + A2[(ia + (i0 + 1) * 131) % NA] * fr);
            const ang01 = (((Math.atan2(pmV, pmU) / (2 * Math.PI)) % 1) + 1) % 1;
            const zig = Math.abs(((ang01 * 34) % 1) - 0.5) * 2 - 0.5;
            const cring = 0.34 + 0.2 * (A3[ia] - 0.5) + 0.035 * zig;
            const mm = sstep(-0.1, 0.22, rn - cring);
            let ir: [number, number, number] = [
              mix(0.8, 0.42, mm) * (0.45 + 1.05 * f),
              mix(0.45, 0.2, mm) * (0.45 + 1.05 * f),
              mix(0.1, 0.06, mm) * (0.45 + 1.05 * f),
            ];
            const ringGlow = Math.exp(-Math.pow((rn - cring) / 0.07, 2)) * (0.2 + f);
            ir = [ir[0] + 0.22 * ringGlow, ir[1] + 0.11 * ringGlow, ir[2]];
            const cry = A4[ia] > 0.72 ? sstep(0.65, 0.18, rn) : 0;
            const limbal = sstep(0.62, 1.0, rn);
            const pupRing = sstep(0, 0.07, rn);
            let dim = (1 - 0.55 * cry) * (1 - 0.82 * limbal) * (0.55 + 0.45 * pupRing);
            dim *= 0.3 + 0.7 * sstep(0, 0.16, du);
            ir = [ir[0] * dim, ir[1] * dim, ir[2] * dim];

            // Склера.
            const cw = sstep(0.4, 0.95, Math.abs(s));
            const shScl = (0.38 + 0.62 * sstep(0, 0.22, du)) * (0.72 + 0.28 * sstep(0, 0.1, dl)) * (1 - 0.3 * cw);
            let scl: [number, number, number] = [0.8 * shScl, 0.82 * shScl, 0.86 * shScl];
            const cornerMix = cw * 0.35;
            scl = [
              mix(scl[0], 0.86 * shScl, cornerMix),
              mix(scl[1], 0.5 * shScl, cornerMix),
              mix(scl[2], 0.46 * shScl, cornerMix),
            ];
            const veinN = valueNoise2(u * 85 + 40, v0 * 85 + 70);
            const vein = clamp01((veinN - 0.925) * 14) * (0.25 + 0.75 * cw) * sstep(0.12, 0.32, Math.abs(pmU));
            scl = [mix(scl[0], 0.62, vein * 0.65), mix(scl[1], 0.15, vein * 0.65), mix(scl[2], 0.14, vein * 0.65)];

            const im = sstep(RI + 0.015, RI - 0.015, rad);
            cr = mix(scl[0], ir[0], im);
            cg = mix(scl[1], ir[1], im);
            cb = mix(scl[2], ir[2], im);

            // Зрачок и блики.
            const pm = sstep(Rp + 0.012, Rp - 0.012, rad);
            if (pm > 0) {
              cr = mix(cr, 0.015, pm);
              cg = mix(cg, 0.016, pm);
              cb = mix(cb, 0.028, pm);
            }
            if (rad < RI * 1.15 && ou > 0.15) {
              const fade = clamp01((ou - 0.15) / 0.5);
              const d1 = (pmU - 0.075) * (pmU - 0.075) + (pmV + 0.04) * (pmV + 0.04);
              const hl = Math.exp(-d1 / (0.03 * 0.03)) * fade;
              const d2 = (pmU + 0.045) * (pmU + 0.045) + (pmV - 0.05) * (pmV - 0.05);
              const hl2 = Math.exp(-d2 / (0.009 * 0.009 + 0.0004)) * 0.4 * fade;
              cr += (hl + hl2) * 1.1;
              cg += (hl + hl2) * 1.05;
              cb += (hl + hl2) * 1.0;
            }
            // Тёмная линия верхнего века.
            if (du < 0.035 && vt < 0.5 * (vu + vl)) {
              const lineK = Math.exp(-Math.pow(du / 0.01, 2)) * (1 - 0.3 * ou) * 0.9;
              cr = mix(cr, 0.05, clamp01(lineK));
              cg = mix(cg, 0.03, clamp01(lineK));
              cb = mix(cb, 0.022, clamp01(lineK));
            }
            void cu;
          } else {
            // Кожа вокруг глаза с затуханием в прозрачность.
            const distOut = -dIn;
            // Кожа — только тонкая кромка у век: дальше прозрачность = общий фон чата, без пятна/колонны по краям.
            alpha = sstep(0.1, 0.015, distOut);
            alpha *= sstep(1.18, 0.98, Math.abs(s)) * 0.85;
            if (alpha <= 0.02) continue;
            const above = du < 0;
            const dd = above ? -du : -dl;
            let sh = 0.5 + 0.5 * sstep(0, 0.3, dd);
            sh *= 1 + 0.1 * Math.exp(-Math.pow((v0 + 0.2) / 0.09, 2));
            if (above) {
              const crPos = 0.075 + 0.03 * (1 - ou);
              sh *= 1 - 0.42 * Math.exp(-Math.pow((Math.abs(du) - crPos) / 0.02, 2));
            }
            const tx = valueNoise2(u * 120 + 100, v0 * 120 + 100);
            cr = 0.62 * (0.9 + 0.2 * tx) * sh;
            cg = 0.4 * (0.9 + 0.2 * tx) * sh;
            cb = 0.29 * (0.9 + 0.2 * tx) * sh;
            // Уголок глаза (слезное мясцо).
            const cgD = Math.exp(-(Math.pow((u + WO * 0.9) / 0.045, 2) + Math.pow((vt - 0.025) / 0.032, 2))) * sstep(0.1, 0.5, ou);
            if (cgD > 0.02) {
              cr = mix(cr, 0.82, cgD * 0.85);
              cg = mix(cg, 0.42, cgD * 0.85);
              cb = mix(cb, 0.38, cgD * 0.85);
            }
            void vl;
          }

          const lum = clamp01(0.3 * cr + 0.6 * cg + 0.1 * cb);
          const idx = Math.min(NR, Math.floor(Math.pow(lum, 0.72) * NR));
          const ch = RAMP[idx];
          if (ch === ' ' && alpha < 0.35) continue;
          ctx.fillStyle = cssColor(cr, cg, cb, alpha);
          ctx.fillText(ch, (c + 0.5) * CW, (r + 0.5) * CH);
        }
      }

      // Ресницы поверх сцены.
      const stampLash = (
        baseU: number,
        baseV: number,
        a0: number,
        len: number,
        curl: number,
        root: [number, number, number],
        tip: [number, number, number],
        nmax: number,
        tipChar: string,
      ) => {
        const n = Math.max(2, Math.min(nmax, Math.floor((len * HEIGHT) / (CW * 0.85))));
        const step = len / n;
        let ue = baseU;
        let ve = baseV;
        for (let k = 1; k <= n; k++) {
          const tt = k / n;
          const aa = a0 + curl * tt * tt;
          ue += Math.cos(aa) * step;
          ve += Math.sin(aa) * step;
          const uc = ue * zoom;
          const vc = ve * zoom;
          const c = Math.floor(((uc * HEIGHT + WIDTH / 2) / CW));
          const r = Math.floor(((vc * HEIGHT + HEIGHT / 2) / CH));
          if (r < 0 || r >= ROWS || c < 0 || c >= COLS) continue;
          const ch = k === n && n >= 4 ? tipChar : pickLashChar(aa);
          ctx.fillStyle = cssColor(mix(root[0], tip[0], tt), mix(root[1], tip[1], tt), mix(root[2], tip[2], tt), 0.95);
          ctx.fillText(ch, (c + 0.5) * CW, (r + 0.5) * CH);
        }
      };

      const clAll = 1 - Math.pow(Math.max(0, ou), 0.8);
      for (const l of UP_L) {
        const u0 = l.s0 * WO;
        const { vu } = lidEdges(u0, ou);
        const bv = vu - 0.055 * l.s0;
        const aOpen = ((-90 + 26 * l.s0) * Math.PI) / 180;
        const aClosed = ((90 - 20 * l.s0) * Math.PI) / 180;
        const a0 = aOpen + (aClosed - aOpen) * clAll;
        const edge = Math.sqrt(Math.max(0, 1 - l.s0 * l.s0));
        const len = (0.07 + 0.05 * edge) * l.lf;
        const curl = (((-22 * l.s0) * Math.PI) / 180) * (1 - clAll);
        stampLash(u0, bv, a0, len, curl, [0.16, 0.1, 0.07], [0.3, 0.19, 0.13], 12, "'");
      }
      for (const l of LO_L) {
        const u0 = l.s0 * WO;
        const { vl, cl } = lidEdges(u0, ou);
        const bv = vl - 0.055 * l.s0;
        const a0 = ((90 - 20 * l.s0) * Math.PI) / 180;
        const len = 0.034 * (0.5 + 0.8 * cl) * l.lf;
        stampLash(u0, bv, a0, len, (((12 * (l.s0 > 0 ? 1 : -1)) * Math.PI) / 180), [0.17, 0.11, 0.08], [0.3, 0.2, 0.14], 6, '.');
      }
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={canvasRef} width={WIDTH} height={HEIGHT} className="eye-indicator-canvas" aria-hidden="true" />;
}
