// Green AI hızlı top takibi (v2: top sürme için hareket sınırı ayarlanabilir). Ayrı bir iş parçacığında, her kamera karesinde çalışır:
//  1) Hareket: son üç kareyi karşılaştırır; hareket eden, top büyüklüğünde ve yuvarlağa yakın lekeyi bulur (havadaki top).
//  2) Renk: topun olması beklenen yerin çevresinde turuncu pikselleri arar (eldeki ya da yavaş giden top).
// Kareler ya doğrudan kameradan akar (Chrome, Safari 18) ya da ana sayfa her karede küçültülmüş bir kopya gönderir.
// Ana ekran bu hesapları hiç beklemez.
"use strict";
const WM = 320;                      // hareket aramasının genişliği (piksel)
let origin = 0, hint = null;
let fc = null, fx = null, rc = null, rx = null, tc = null, tx = null;
const ring = [null, null, null]; let ri = 0, have = 0, ringN = 0;
let motionOffUntil = 0, labels = null, stack = null, onArr = null;
let streamOn = false, streamTrack = null, streamReader = null, dimBad = 0, okSent = false;
let thumb = null, DBGW = null;                    // son karenin 32x18 parlaklık özeti (akışı doğrulamak için)
// Kıpırdamayan turuncu (forma, duvar): top sürmede her karede güncellenir; uzun süre turuncu kalan pikseller renk aramasında yok sayılır
let pers = null, persOn = false;
const PERS_MAX = 30;
const isStatic = (x, y) => { if (!persOn || !pers) return false; const xi = x | 0, yi = y | 0; if (xi < 0 || yi < 0 || xi >= persW || yi >= persH) return false; return pers[yi * persW + xi] >= PERS_MAX; };
let persW = 0, persH = 0;
const toMain = (tw) => self.performance.timeOrigin + tw - origin;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Kesin turuncu (top rengi) testi
function isBall(R, G, B) {
  const r = R / 255, g = G / 255, b = B / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), dl = mx - mn;
  if (mx < 0.35 || dl / mx < 0.55 || mx !== r) return false;
  const h = 60 * (((g - b) / dl) % 6);
  return h >= 5 && h <= 28;
}
// Yumuşak turuncu ağırlığı (0–1): hareket bulanıklığında ve loş ışıkta soluklaşan top için
function orangeW(r, g, b) {
  if (r < g || g < b || r < 50) return 0;
  const dl = r - b; if (dl < 20) return 0;
  const h = 60 * (g - b) / dl;
  if (h < 4 || h > 42) return 0;
  return clamp((dl / r - 0.38) / 0.3, 0, 1);
}

// --- Renk: tahmin edilen yerin çevresi ---
function colorRoi(d, w, m, skip) {
  const xs = [], ys = [];
  for (let i = 0, p = 0; i < d.length; i += 4, p++) if (isBall(d[i], d[i + 1], d[i + 2])) { const x = p % w, y = (p / w) | 0; if (skip && skip(x, y)) continue; xs.push(x); ys.push(y); }
  const rk = m.rk, expect = Math.PI * rk * rk;
  if (xs.length < Math.max(4, expect * 0.15)) return null;
  let cx0 = xs.reduce((s, v) => s + v, 0) / xs.length, cy0 = ys.reduce((s, v) => s + v, 0) / ys.length;
  cx0 = (cx0 + m.px) / 2; cy0 = (cy0 + m.py) / 2;
  let n = 0, sx = 0, sy = 0; const lim = (rk * 1.5 + 2) ** 2;
  for (let j = 0; j < xs.length; j++) { const dx = xs[j] - cx0, dy = ys[j] - cy0; if (dx * dx + dy * dy <= lim) { n++; sx += xs[j]; sy += ys[j]; } }
  if (n < Math.max(4, expect * 0.15) || n > expect * 3 + 30) return null;
  const fx2 = sx / n, fy2 = sy / n;
  if (!dense(xs, ys, fx2, fy2, rk)) return null;
  return { cx: fx2, cy: fy2, n };
}
// Top dolu bir turuncu lekedir: merkezinin çevresindeki diskin en az %30'u turuncu olmalı.
// Ahşap parkedeki gürültü benekleri seyrek kalır ve elenir.
function dense(xs, ys, cx, cy, r) {
  const rr = Math.max(1.5, r * 1.1), lim = rr * rr; let k = 0;
  for (let j = 0; j < xs.length; j++) { const dx = xs[j] - cx, dy = ys[j] - cy; if (dx * dx + dy * dy <= lim) k++; }
  return k >= Math.max(4, 0.3 * Math.PI * lim);
}
// --- Renk: bütün karede en büyük turuncu küme (top kaybolunca) ---
function colorFull(d, w, reW) {
  const cell = 6, cells = new Map(), xs = [], ys = [];
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    if (!isBall(d[i], d[i + 1], d[i + 2])) continue;
    const x = p % w, y = (p / w) | 0, key = ((x / cell) | 0) + "," + ((y / cell) | 0);
    if (isStatic(x, y)) continue;
    xs.push(x); ys.push(y);
    const c = cells.get(key) || { n: 0, sx: 0, sy: 0 }; c.n++; c.sx += x; c.sy += y; cells.set(key, c);
  }
  let best = null; for (const c of cells.values()) if (!best || c.n > best.n) best = c;
  if (!best || best.n < 5) return null;
  // en yoğun hücrenin çevresinde topu tam ortala, sonra yoğunluğunu denetle
  let cx = best.sx / best.n, cy = best.sy / best.n;
  const R = reW ? reW * 1.6 : 8; let n = 0, sx = 0, sy = 0;
  for (let j = 0; j < xs.length; j++) { const dx = xs[j] - cx, dy = ys[j] - cy; if (dx * dx + dy * dy <= R * R) { n++; sx += xs[j]; sy += ys[j]; } }
  if (n < 5) return null;
  cx = sx / n; cy = sy / n;
  const r = reW || Math.max(2, Math.sqrt(n / Math.PI));
  if (!dense(xs, ys, cx, cy, r)) return null;
  return { cx, cy, n };
}
// Küçük karenin içinden tahmin bölgesini kesip renk ara (ayrı yakın çekim gelmediyse)
function roiFromSmall(img, pr, kW) {
  const w = img.width, h = img.height, d = img.data;
  const half = clamp(pr.r * 3.2 * kW, 6, Math.min(w, h) / 3);
  const x0 = Math.round(clamp(pr.x * kW - half, 0, w - 4)), y0 = Math.round(clamp(pr.y * kW - half, 0, h - 4));
  const x1 = Math.round(clamp(pr.x * kW + half, x0 + 4, w)), y1 = Math.round(clamp(pr.y * kW + half, y0 + 4, h));
  const sw = x1 - x0, sh = y1 - y0, sub = new Uint8ClampedArray(sw * sh * 4);
  for (let y = 0; y < sh; y++) sub.set(d.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x1) * 4), y * sw * 4);
  const res = colorRoi(sub, sw, { rk: Math.max(1.5, pr.r * kW), px: pr.x * kW - x0, py: pr.y * kW - y0 }, persOn ? (x, y) => isStatic(x0 + x, y0 + y) : null);
  if (!res) return null;
  return { x: (x0 + res.cx) / kW, y: (y0 + res.cy) / kW, r: clamp(Math.sqrt(res.n / Math.PI) / kW, pr.r * 0.6, pr.r * 1.6) };
}

// --- Hareket: üç kare farkı + bağlı bölgeler ---
function motion(d, w, h, t, pr, reW, kW, allow, mfMax, so) {
  const n = w * h, k = ri;
  if (ringN !== n) { ring[0] = ring[1] = ring[2] = null; have = 0; ringN = n; pers = null; }   // kare boyutu değişti: geçmişi sil
  let cur = ring[k];
  if (!cur) cur = ring[k] = { Y: new Uint8Array(n), C: new Uint8Array(n) };
  const Y = cur.Y, C = cur.C;
  persOn = !!so;
  if (so && !pers) { pers = new Uint8Array(n); persW = w; persH = h; }
  if (so) {
    for (let i = 0, p = 0; p < n; i += 4, p++) {
      const r = d[i], g = d[i + 1], b = d[i + 2]; Y[p] = (r * 77 + g * 150 + b * 29) >> 8; C[p] = (r - g + 255) >> 1;
      const pv = pers[p];
      pers[p] = isBall(r, g, b) ? (pv < 255 ? pv + 1 : 255) : (pv > 3 ? pv - 3 : 0);
    }
  } else for (let i = 0, p = 0; p < n; i += 4, p++) { const r = d[i], g = d[i + 1], b = d[i + 2]; Y[p] = (r * 77 + g * 150 + b * 29) >> 8; C[p] = (r - g + 255) >> 1; }
  ri = (k + 1) % 3; have = Math.min(3, have + 1);
  if (have < 3 || !allow || t < motionOffUntil) { if (DBGW) DBGW.push({ skip: { have, allow, off: t < motionOffUntil } }); return { c: null, mf: 0 }; }
  const A = ring[(k + 2) % 3], B = ring[(k + 1) % 3];   // A: bir önceki kare, B: iki önceki kare
  if (!A || !B) return { c: null, mf: 0 };
  const AY = A.Y, AC = A.C, BY = B.Y, BC = B.C;
  // Kamera gürültüsüne göre eşik
  const hist = new Uint32Array(64); let cnt = 0;
  for (let p = 0; p < n; p += 11) { const v = Math.abs(Y[p] - AY[p]) + Math.abs(C[p] - AC[p]); hist[Math.min(63, v >> 2)]++; cnt++; }
  let acc = 0, p60 = 0; for (let i = 0; i < 64; i++) { acc += hist[i]; if (acc >= cnt * 0.6) { p60 = i * 4 + 2; break; } }
  const T = clamp(p60 * 3 + 14, 20, 70);
  const mv = (p) => (Math.abs(Y[p] - AY[p]) + Math.abs(C[p] - AC[p]) > T) && (Math.abs(Y[p] - BY[p]) + Math.abs(C[p] - BC[p]) > T);
  // 2x2 bloklar
  const bw = w >> 1, bh = h >> 1, nb = bw * bh;
  if (!labels || labels.length !== nb) { labels = new Int32Array(nb); stack = new Int32Array(nb); onArr = new Uint8Array(nb); }
  let onN = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const p0 = by * 2 * w + bx * 2;
      const c = (mv(p0) ? 1 : 0) + (mv(p0 + 1) ? 1 : 0) + (mv(p0 + w) ? 1 : 0) + (mv(p0 + w + 1) ? 1 : 0);
      const on = c >= 2 ? 1 : 0; onArr[by * bw + bx] = on; onN += on;
    }
  }
  const mf = onN / nb;
  if (DBGW && (mf > 0.12 || !onN)) DBGW.push({ T, onN, mf: +mf.toFixed(3), p60 });
  if (mf > (mfMax || 0.12)) { motionOffUntil = t + 350; return { c: null, mf }; }   // kamera oynadı ya da ışık değişti (top sürmede oyuncu daha çok hareket eder: sınır daha yüksek)
  if (!onN) return { c: null, mf };
  // Bağlı bölgeler (8 komşu)
  labels.fill(0);
  const comps = []; let nl = 0;
  for (let i = 0; i < nb; i++) {
    if (!onArr[i] || labels[i]) continue;
    nl++; let sp = 0; stack[sp++] = i; labels[i] = nl;
    let area = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    while (sp) {
      const q = stack[--sp], qx = q % bw, qy = (q / bw) | 0;
      area++; if (qx < x0) x0 = qx; if (qx > x1) x1 = qx; if (qy < y0) y0 = qy; if (qy > y1) y1 = qy;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = qy + dy; if (ny < 0 || ny >= bh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = qx + dx; if (nx < 0 || nx >= bw || (!dx && !dy)) continue;
          const j = ny * bw + nx; if (onArr[j] && !labels[j]) { labels[j] = nl; stack[sp++] = j; }
        }
      }
    }
    comps.push({ id: nl, area, x0, y0, x1, y1 });
  }
  const minPx = reW ? Math.max(4, Math.PI * (0.45 * reW) ** 2) : 6;
  const maxPx = reW ? Math.PI * (2.2 * reW) ** 2 * 1.6 : Math.PI * (0.07 * w) ** 2;
  let best = null;
  for (const cp of comps) {
    const apx = cp.area * 4; if (apx < minPx || apx > maxPx) continue;
    const bwPx = (cp.x1 - cp.x0 + 1) * 2, bhPx = (cp.y1 - cp.y0 + 1) * 2;
    const asp = Math.max(bwPx, bhPx) / Math.max(1, Math.min(bwPx, bhPx)), fill = apx / (bwPx * bhPx);
    let ow = 0, osx = 0, osy = 0, mn = 0, msx = 0, msy = 0;
    for (let y = cp.y0 * 2; y < (cp.y1 + 1) * 2 && y < h; y++) {
      for (let x = cp.x0 * 2; x < (cp.x1 + 1) * 2 && x < w; x++) {
        if (labels[(y >> 1) * bw + (x >> 1)] !== cp.id) continue;
        const p = y * w + x; if (!mv(p)) continue;
        mn++; msx += x; msy += y;
        const o = orangeW(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]); ow += o; osx += o * x; osy += o * y;
      }
    }
    if (mn < 3) continue;
    const of = ow / mn, cx = ow > 2 ? osx / ow : msx / mn, cy = ow > 2 ? osy / ow : msy / mn;
    const rcA = Math.sqrt(apx / Math.PI), rr = Math.min(rcA, Math.max(Math.min(bwPx, bhPx) / 2, rcA * 0.6));
    const sz = reW ? Math.exp(-(Math.log(Math.max(0.5, rr) / reW) ** 2) / 0.5) : 0.6;
    const sh = asp <= 1.8 ? 1 : Math.max(0, 1 - (asp - 1.8) / 2.2);
    const fl = fill >= 0.4 ? 1 : fill / 0.4;
    const co = 0.3 + 0.7 * Math.min(1, of / 0.35);
    let pz = 1;
    if (pr) {
      let gate = Math.max(3 * (reW || 4), w * 0.05) + Math.hypot(pr.vx, pr.vy) * kW * 0.1;
      // top eldeyken ya da duruyorken: elden çıkışta bir anda hızlanır, arama alanı geçen süreyle büyür
      if (pr.held || (!pr.vx && !pr.vy)) gate = Math.max(gate, w * (0.07 + 1.4 * pr.age / 1000));
      const dd = Math.hypot(cx - pr.x * kW, cy - pr.y * kW); pz = Math.exp(-((dd / gate) ** 2) / 2);
    }
    const score = sz * sh * fl * co * pz;
    if (!best || score > best.score) best = { x: cx, y: cy, rr, score, of };
  }
  if (DBGW) DBGW.push({ T, onN, comps: comps.length, best: best ? { x: Math.round(best.x), y: Math.round(best.y), rr: +best.rr.toFixed(1), score: +best.score.toFixed(3), of: +best.of.toFixed(2) } : null, reW: reW && +reW.toFixed(1), pr: pr ? { x: Math.round(pr.x * kW), y: Math.round(pr.y * kW), held: pr.held, age: Math.round(pr.age) } : null, sizes: comps.slice(0, 6).map((c) => c.area) });
  if (!best) return { c: null, mf };
  const ok = pr ? best.score > 0.16 : (best.score > 0.33 && best.of >= 0.22);
  if (!ok) return { c: null, mf };
  const r = reW ? clamp(best.rr, 0.6 * reW, 1.6 * reW) : best.rr;
  return { c: { x: best.x / kW, y: best.y / kW, r: r / kW, score: best.score }, mf };
}

function makeThumb(img) {
  const w = img.width, h = img.height, d = img.data, out = new Float32Array(32 * 18);
  for (let ty = 0; ty < 18; ty++) for (let tx2 = 0; tx2 < 32; tx2++) {
    const x = Math.min(w - 1, Math.floor((tx2 + 0.5) * w / 32)), y = Math.min(h - 1, Math.floor((ty + 0.5) * h / 18)), p = (y * w + x) * 4;
    out[ty * 32 + tx2] = d[p] * 0.3 + d[p + 1] * 0.59 + d[p + 2] * 0.11;
  }
  return out;
}
function corr(a, b, map) {
  let ma = 0, mb = 0; const n = a.length;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[map(i)]; }
  ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[map(i)] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa < 1e-6 || sbb < 1e-6 ? null : sab / Math.sqrt(saa * sbb);
}

function extrap(h, tf) {
  const p = h && h.pred; if (!p) return null;
  const age = p.age + (tf - h.t); if (age > 450) return null;
  const dt = (tf - h.t) / 1000;
  return { x: p.x + p.vx * dt, y: p.y + p.vy * dt, r: p.r, vx: p.vx, vy: p.vy, age, held: !!p.held };
}
function roiRect(pr, vw, vh) {
  const half = clamp(pr.r * 3.2, 14, Math.min(vw, vh) / 3);
  const x0 = Math.round(clamp(pr.x - half, 0, vw - 4)), y0 = Math.round(clamp(pr.y - half, 0, vh - 4));
  const x1 = Math.round(clamp(pr.x + half, x0 + 4, vw)), y1 = Math.round(clamp(pr.y + half, y0 + 4, vh));
  const sw = x1 - x0, sh = y1 - y0, k = Math.min(1, 64 / Math.max(sw, sh));
  return { x0, y0, sw, sh, k, dw: Math.max(4, Math.round(sw * k)), dh: Math.max(4, Math.round(sh * k)), px: (pr.x - x0) * k, py: (pr.y - y0) * k, rk: pr.r * k };
}
function ctx2(which, w, h) {
  // Küçültürken pikseller ortalanır: kamera gürültüsü azalır, küçük top daha net seçilir
  const smooth = (c) => { try { c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "medium"; } catch (e) {} return c; };
  if (which === 0) { if (!fc) { fc = new OffscreenCanvas(w, h); fx = fc.getContext("2d", { willReadFrequently: true }); } if (fc.width !== w || fc.height !== h) { fc.width = w; fc.height = h; } return smooth(fx); }
  if (!rc) { rc = new OffscreenCanvas(w, h); rx = rc.getContext("2d", { willReadFrequently: true }); } if (rc.width !== w || rc.height !== h) { rc.width = w; rc.height = h; } return smooth(rx);
}

// Bir karenin küçük kopyası (ve varsa topun yakın çekimi) hazır: hareket + renk, sonra ana sayfaya tek gözlem
function analyze(small, roiImg, roiMeta, t, vw, vh, pr, h, mode, t0) {
  const kW = small.width / vw;
  const rExp = h && h.rExp ? h.rExp : (pr ? pr.r : null);
  const reW = rExp ? rExp * kW : null;
  const mres = motion(small.data, small.width, small.height, t, pr, reW, kW, !h || h.motion !== false, h && h.mfMax, h && h.staticOrange);
  let cc = null;
  if (pr && pr.age < 400) {
    if (roiImg) {
      const m = roiMeta, res = colorRoi(roiImg.data, roiImg.width, m, persOn ? (x, y) => isStatic((m.x0 + x / m.k) * kW, (m.y0 + y / m.k) * kW) : null);
      if (res) cc = { x: m.x0 + res.cx / m.k, y: m.y0 + res.cy / m.k, r: clamp(Math.sqrt(res.n / Math.PI) / m.k, pr.r * 0.6, pr.r * 1.6) };
    } else cc = roiFromSmall(small, pr, kW);
  }
  let fcand = null;
  if (!pr && !mres.c && (!h || h.colorAssist !== false)) {
    const res = colorFull(small.data, small.width, reW);
    if (res) fcand = { x: res.cx / kW, y: res.cy / kW, r: Math.max(6, Math.sqrt(res.n / Math.PI) / kW * 1.4) };
  }
  const mc = mres.c; let out = null;
  if (mc && cc) {
    if (Math.hypot(mc.x - cc.x, mc.y - cc.y) < 2.2 * Math.max(mc.r, cc.r)) out = { x: cc.x * 0.6 + mc.x * 0.4, y: cc.y * 0.6 + mc.y * 0.4, r: cc.r, src: "renk+hareket", w: 0.85 };
    else out = { x: cc.x, y: cc.y, r: cc.r, src: "renk", w: 0.7 };   // anlaşmazlıkta turuncu renk (daha kesin) kazanır
  } else if (cc) out = { x: cc.x, y: cc.y, r: cc.r, src: "renk", w: 0.7 };
  else if (mc) out = { x: mc.x, y: mc.y, r: mc.r, src: "hareket", w: 0.55 };
  else if (fcand) out = { x: fcand.x, y: fcand.y, r: fcand.r, src: "renk", w: 0.5 };
  if (mode === "akış") thumb = makeThumb(small);
  const msg = { type: "obs", t, ms: performance.now() - t0, mf: Math.round(mres.mf * 1000) / 1000, mode, bm: mode === "kare" };
  if (h && h.dbg) { if (!DBGW) DBGW = []; if (DBGW.length) { msg.dbg = DBGW.slice(); DBGW.length = 0; } }
  if (out) Object.assign(msg, out); else msg.none = true;
  self.postMessage(msg);
}

// Ana sayfadan gelen kare (yedek yol)
function onBitmapFrame(m) {
  const t0 = performance.now();
  let small = null, roiImg = null;
  if (streamOn && okSent) {   // kameradan doğrudan akış çalışıyor: bu kopyaya gerek yok
    try { m.full && m.full.close(); } catch (e) {}
    try { m.roi && m.roi.close(); } catch (e) {}
    self.postMessage({ type: "obs", t: m.t, none: true, ms: 0, mf: 0, mode: "kare", bm: true });
    return;
  }
  try {
    const sh = Math.max(4, Math.round(WM * m.vh / m.vw)), c = ctx2(0, WM, sh);
    c.drawImage(m.full, 0, 0, WM, sh); small = c.getImageData(0, 0, WM, sh);
    if (m.roi && m.rm) { const r2 = ctx2(1, m.rm.dw, m.rm.dh); r2.drawImage(m.roi, 0, 0, m.rm.dw, m.rm.dh); roiImg = r2.getImageData(0, 0, m.rm.dw, m.rm.dh); }
  } catch (e) {
    self.postMessage({ type: "obs", t: m.t, none: true, fail: !fx, err: String((e && e.message) || e).slice(0, 80), ms: 0, mf: 0, mode: "kare", bm: true });
  }
  try { m.full && m.full.close(); } catch (e) {}
  try { m.roi && m.roi.close(); } catch (e) {}
  if (small) analyze(small, roiImg, m.rm, m.t, m.vw, m.vh, m.pred, m, "kare", t0);
}

// Kameradan doğrudan gelen kare (hızlı yol)
function onStreamFrame(frame, tf) {
  const t0 = performance.now();
  let small = null, roiImg = null, roiMeta = null, vw = 0, vh = 0, pr = null;
  try {
    vw = frame.displayWidth; vh = frame.displayHeight;
    if (frame.rotation) { self.postMessage({ type: "stream-bad", why: "döndürülmüş kare" }); stopStream(); return; }
    if (!hint) return;
    if (Math.abs(hint.vw - vw) > 2 || Math.abs(hint.vh - vh) > 2) {
      if (++dimBad > 20) { self.postMessage({ type: "stream-bad", why: "boyut " + vw + "x" + vh + " / " + hint.vw + "x" + hint.vh }); stopStream(); }
      return;
    }
    dimBad = 0;
    const sh = Math.max(4, Math.round(WM * vh / vw)), c = ctx2(0, WM, sh);
    c.drawImage(frame, 0, 0, WM, sh); small = c.getImageData(0, 0, WM, sh);
    pr = extrap(hint, tf);
    if (pr && pr.age < 400) {
      roiMeta = roiRect(pr, vw, vh);
      const r2 = ctx2(1, roiMeta.dw, roiMeta.dh);
      r2.drawImage(frame, roiMeta.x0, roiMeta.y0, roiMeta.sw, roiMeta.sh, 0, 0, roiMeta.dw, roiMeta.dh);
      roiImg = r2.getImageData(0, 0, roiMeta.dw, roiMeta.dh);
    }
  } catch (e) {
    self.postMessage({ type: "stream-bad", why: String((e && e.message) || e).slice(0, 80) }); stopStream(); return;
  } finally { try { frame.close(); } catch (e) {} }
  if (!okSent) { okSent = true; self.postMessage({ type: "stream-ok" }); }
  analyze(small, roiImg, roiMeta, tf, vw, vh, pr, hint, "akış", t0);
}
async function startStream(readable, track) {
  stopStream();
  try {
    if (!readable) {
      if (typeof MediaStreamTrackProcessor !== "function") { self.postMessage({ type: "stream-bad", why: "akış desteklenmiyor" }); try { track.stop(); } catch (e) {} return; }
      streamTrack = track;
      readable = new MediaStreamTrackProcessor({ track, maxBufferSize: 2 }).readable;
    }
    const my = readable.getReader(); streamReader = my; streamOn = true; okSent = false; dimBad = 0;
    while (streamOn && streamReader === my) {
      const { value: frame, done } = await my.read();
      if (done || !frame) break;
      if (!streamOn || streamReader !== my) { try { frame.close(); } catch (e) {} break; }
      onStreamFrame(frame, toMain(performance.now()));
    }
  } catch (e) { self.postMessage({ type: "stream-bad", why: String((e && e.message) || e).slice(0, 80) }); }
}
function stopStream() {
  streamOn = false;
  const r = streamReader; streamReader = null;
  try { if (r) r.cancel().catch(() => {}); } catch (e) {}
  try { if (streamTrack) streamTrack.stop(); } catch (e) {}
  streamTrack = null;
}
function onCheck(m) {
  let res = { type: "check", id: m.id, c0: null, c180: null, cfh: null };
  try {
    if (!tc) { tc = new OffscreenCanvas(32, 18); tx = tc.getContext("2d", { willReadFrequently: true }); }
    tx.drawImage(m.bmp, 0, 0, 32, 18);
    const d = tx.getImageData(0, 0, 32, 18).data, a = new Float32Array(576);
    for (let i = 0; i < 576; i++) a[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
    if (thumb) {
      res.c0 = corr(a, thumb, (i) => i);
      res.c180 = corr(a, thumb, (i) => 575 - i);
      res.cfh = corr(a, thumb, (i) => ((i / 32) | 0) * 32 + (31 - (i % 32)));
    }
  } catch (e) {}
  try { m.bmp.close(); } catch (e) {}
  self.postMessage(res);
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "init") origin = m.origin || 0;
  else if (m.type === "hint") hint = m;
  else if (m.type === "frame") onBitmapFrame(m);
  else if (m.type === "stream") startStream(m.readable, null);
  else if (m.type === "track") startStream(null, m.track);
  else if (m.type === "check") onCheck(m);
  else if (m.type === "stop") { stopStream(); have = 0; thumb = null; }
  else if (m.type === "reset") { have = 0; motionOffUntil = 0; pers = null; }
};
