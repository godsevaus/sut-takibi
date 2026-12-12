// Green AI – top sürme (dripling) takibi.
// Kamera görüntüsünde topun zemine her vuruşu sayılır; hangi elle sürüldüğü, crossover'lar,
// driplingin yüksekliği, tempo ve ritim ölçülür. Her şey telefonda çalışır; görüntü hiçbir yere gönderilmez.
// Top her karede fast-worker.js ile (hareket + turuncu renk), vücut det-worker.js ile (MediaPipe) izlenir.
// Kod iki dosyadadır: surme.js (takip ve sayım) ve surme-ui.js (set, sonuç, çizim, arayüz).
// İkisi aynı kapsamı paylaşır (düz betik, en üst düzey); surme.html bu sırayla yükler.
"use strict";
const MP_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const POSE_LITE = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
const BALL_MODELS = [
  "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite",
  "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite"
];
const VERSION = "sürme 1";
const SB_URL = "https://rrclszekoyuorgnweriy.supabase.co", SB_KEY = "sb_publishable_Ii6hME2sydsTCpAn-sL90Q_fhcVQyXO";
const DBG = new URLSearchParams(location.search);
const KEY_SETS = "greenai.dribbles", KEY_BEST = "greenai.dribbleBest", KEY_OPTS = "greenai.dribOpts";
const WORKOUT_DRIBBLES = 300;   // bir günde bu kadar dripling, günün antrenmanı sayılır (app-core.js ile aynı)
const T = (s) => (window.STX ? window.STX.t(s) : s);

const $ = (id) => document.getElementById(id);
const video = $("vid");
video.playsInline = true; video.muted = true;
const canvas = $("canvas"), ctx = canvas.getContext("2d");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ema = (prev, v, a) => (v === null || v === undefined ? prev : (prev === null || prev === undefined ? v : prev * (1 - a) + v * a));
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((p, q) => p - q); return s[s.length >> 1]; };
const loadJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v === null ? d : v; } catch (e) { return d; } };
const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };

// ---------- Ayarlar ----------
const opts = Object.assign({ voice: true, lines: true, mode: "free", facing: "environment" }, loadJSON(KEY_OPTS, {}));
let targetFps = 30; try { targetFps = localStorage.getItem("greenai.fps") === "60" ? 60 : 30; } catch (e) {}
let hand = "left";
try { const app = JSON.parse(localStorage.getItem("basketballAi.v2") || "{}"); if (app.answers && (app.answers.hand === "left" || app.answers.hand === "right")) hand = app.answers.hand; } catch (e) {}
if (opts.hand === "left" || opts.hand === "right") hand = opts.hand;
const weakSide = () => (hand === "left" ? "R" : "L");
const MODES = ["free", "t30", "x30", "w30"];
if (MODES.indexOf(opts.mode) < 0) opts.mode = "free";
const saveOpts = () => saveJSON(KEY_OPTS, opts);

// ---------- Durum ----------
let stream = null, fileMode = false, facing = opts.facing === "user" ? "user" : "environment", wakeLock = null, running = false;
let vw = 0, vh = 0, cs = 1, level = 0;
const W = () => vw || canvas.width, H = () => vh || canvas.height;
let lastTs = 0;
function nowTs() { let ts = Math.round(performance.now()); if (ts <= lastTs) ts = lastTs + 1; lastTs = ts; return ts; }
const frameTime = (now) => (fileMode ? video.currentTime * 1000 : now);

const setStatus = (t) => { $("status").textContent = T(t); };
let bannerTimer = 0;
function banner(t, ms) {
  const b = $("banner"); clearTimeout(bannerTimer);
  b.textContent = t ? T(t) : ""; b.hidden = !t;
  if (t && ms) bannerTimer = setTimeout(() => { b.hidden = true; }, ms);
}

// ---------- Modeller (det-worker.js; olmazsa bu sayfada) ----------
let worker = null, detMode = "", detBusy = false, detSentAt = 0, detTimer = null, jobNo = 0, localGap = 90;
let havePose = false, haveBall = false, modelsDone = false, wInfo = "", workerErr = "", pose = null, ball = null, fileset = null;
let detN = 0, detRate = 0, msPose = 0, msBall = 0, lastResAt = 0, lastJobMs = 0;
function modelsReady() {
  modelsDone = true;
  setStatus(haveBall ? "Hazır. Kamerayı aç ya da video yükle." : "Vücut takibi hazır. Top modeli yüklenemedi; top hareketi ve rengiyle izlenecek.");
}
function loadHelp() {
  let inFrame = true; try { inFrame = window.self !== window.top; } catch (e) {}
  return inFrame
    ? "Takip modelleri bu önizlemede yüklenemiyor. Sayfayı bir web adresinden aç. Top yine izlenir ama el ve yükseklik ölçülemez."
    : "Takip modelleri yüklenemedi. İnternet bağlantını kontrol edip sayfayı yeniden aç. Top yine izlenir ama el ve yükseklik ölçülemez.";
}
function initWorker() {
  return new Promise((resolve) => {
    if (typeof Worker === "undefined" || typeof createImageBitmap === "undefined") { resolve(false); return; }
    let w = null, done = false, to = null;
    const finish = (ok) => { if (done) return; done = true; clearTimeout(to); if (!ok && w) { try { w.terminate(); } catch (e) {} } resolve(ok); };
    to = setTimeout(() => { workerErr = "zaman aşımı"; finish(false); }, 240000);
    try { w = new Worker("det-worker.js?v=3"); } catch (e) { workerErr = "açılamadı"; finish(false); return; }
    w.onerror = (e) => { workerErr = "yüklenemedi " + ((e && e.message) || ""); finish(false); };
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "ready") {
        worker = w; detMode = "worker"; havePose = true; haveBall = !!m.ball; wInfo = (m.gpu ? " GPU" : " CPU") + (m.how === "cjs" ? " (eski yol)" : "");
        if (m.errs && m.errs.length && !m.gpu) workerErr = m.errs.join(" | ");
        w.onmessage = (ev) => { if (ev.data.type === "res") { clearTimeout(detTimer); onResult(ev.data); } };
        w.onerror = () => { detBusy = false; };
        modelsReady(); finish(true);
      } else if (m.type === "fail") { workerErr = m.err + (m.errs && m.errs.length ? " | " + m.errs.join(" | ") : ""); finish(false); }
    };
    w.postMessage({ type: "init", mp: MP_URL, wasm: WASM, pose: POSE_LITE, balls: BALL_MODELS });
  });
}
async function makeTask(Task, o) {
  try { return await Task.createFromOptions(fileset, { ...o, baseOptions: { ...o.baseOptions, delegate: "GPU" } }); }
  catch (e) { return await Task.createFromOptions(fileset, { ...o, baseOptions: { ...o.baseOptions, delegate: "CPU" } }); }
}
async function initLocal() {
  try {
    const V = await import(MP_URL);
    fileset = await V.FilesetResolver.forVisionTasks(WASM);
    pose = await makeTask(V.PoseLandmarker, { baseOptions: { modelAssetPath: POSE_LITE }, runningMode: "VIDEO", numPoses: 1, minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
    for (const url of BALL_MODELS) {
      try { ball = await makeTask(V.ObjectDetector, { baseOptions: { modelAssetPath: url }, runningMode: "IMAGE", scoreThreshold: 0.2, maxResults: 4, categoryAllowlist: ["sports ball"] }); break; }
      catch (e) { ball = null; }
    }
    detMode = "local"; havePose = !!pose; haveBall = !!ball;
    modelsReady();
  } catch (e) { modelsDone = true; setStatus(loadHelp()); }
}
async function initModels() { if (await initWorker()) return; await initLocal(); }
setTimeout(() => { if (!modelsDone) $("status").textContent = T("Modeller hâlâ yükleniyor…") + " " + T(loadHelp()); }, 20000);

// Modele küçültülmüş kare (iş parçacığına ImageBitmap)
const cvPose = document.createElement("canvas"), cvBall = document.createElement("canvas");
let grabDirect = true;
async function grab(rect, dw, dh, cv) {
  if (detMode === "worker" && grabDirect) {
    try { return await createImageBitmap(video, rect.x, rect.y, rect.w, rect.h, { resizeWidth: dw, resizeHeight: dh, resizeQuality: "low" }); }
    catch (e) { grabDirect = false; }
  }
  if (cv.width !== dw || cv.height !== dh) { cv.width = dw; cv.height = dh; }
  cv.getContext("2d").drawImage(video, rect.x, rect.y, rect.w, rect.h, 0, 0, dw, dh);
  return detMode === "worker" ? await createImageBitmap(cv) : cv;
}
function cropSq(cx, cy, size) {
  size = Math.round(Math.min(size, W(), H()));
  return { x: Math.round(clamp(cx - size / 2, 0, W() - size)), y: Math.round(clamp(cy - size / 2, 0, H() - size)), w: size, h: size };
}
const DUTY = [0.15, 0.35, 0.6, 1.0], LOCALF = [2.3, 3, 4, 5.5];
function planJob(now) {
  jobNo++;
  const last = obs.length ? obs[obs.length - 1] : null, lost = !last || now - last.t > 400;
  let wantBall = haveBall && (lost ? jobNo % 2 === 0 : jobNo % 6 === 0);
  let wantPose = havePose && !wantBall;
  if (!wantPose && !wantBall) wantPose = havePose;
  let rect = null;
  if (wantBall) {
    const md = Math.min(W(), H()), b = body;
    if (!lost) rect = cropSq(last.x, last.y, clamp(last.r * 12, 160, md));
    else if (b && b.floorY) rect = cropSq(b.midX, (b.hipY + b.floorY) / 2, clamp(b.torso * 4.2, 200, md));
    else rect = { x: 0, y: 0, w: W(), h: H(), full: true };
  }
  return { wantPose, wantBall, rect };
}
async function sendJob(now, t) {
  if (!detMode || detBusy || !video.videoWidth) return;
  if (detMode === "local" && now - detSentAt < localGap) return;
  if (detMode === "worker" && now - lastResAt < lastJobMs * DUTY[level]) return;
  const p = planJob(now);
  if (!p.wantPose && !p.wantBall) return;
  detBusy = true; detSentAt = now;
  try {
    const pw = Math.min(480, W()), ph = Math.round(pw * H() / W());
    const poseImg = p.wantPose ? await grab({ x: 0, y: 0, w: W(), h: H() }, pw, ph, cvPose) : null;
    let ballImg = null;
    if (p.wantBall) {
      const full = !!p.rect.full, dw = full ? Math.min(512, W()) : 320, dh = full ? Math.round(dw * H() / W()) : 320;
      ballImg = await grab(p.rect, dw, dh, cvBall);
    }
    const job = { type: "job", id: jobNo, t, ts: nowTs(), rect: p.rect, poseImg, ballImg };
    if (detMode === "worker") {
      worker.postMessage(job, [poseImg, ballImg].filter(Boolean));
      detTimer = setTimeout(() => { detBusy = false; }, 3000);
    } else setTimeout(() => runLocal(job), 0);
  } catch (e) { detBusy = false; }
}
function runLocal(m) {
  const t0 = performance.now(), out = { id: m.id, t: m.t, rect: m.rect };
  try {
    if (m.poseImg && pose) { const r = pose.detectForVideo(m.poseImg, m.ts); out.lm = (r.landmarks && r.landmarks[0]) || null; out.msPose = performance.now() - t0; }
    if (m.ballImg && ball) {
      const t1 = performance.now(), r = ball.detect(m.ballImg);
      out.dets = (r.detections || []).map((d) => ({ x: d.boundingBox.originX, y: d.boundingBox.originY, w: d.boundingBox.width, h: d.boundingBox.height, s: d.categories[0].score }));
      out.iw = m.ballImg.width; out.ih = m.ballImg.height; out.msBall = performance.now() - t1;
    }
  } catch (e) {}
  localGap = Math.max(100, (performance.now() - t0) * LOCALF[level]);
  onResult(out);
}
const modelR = [];   // modelin bulduğu top yarıçapları (boyut kalibrasyonu)
let acq = null, acqAt = 0;   // model topu bulduysa: hızlı takibe ipucu
function onResult(m) {
  detBusy = false; detN++;
  lastResAt = performance.now();
  lastJobMs = ema(lastJobMs || null, lastResAt - detSentAt, 0.3);
  if (m.msPose !== undefined) msPose = Math.round(ema(msPose || null, m.msPose, 0.2));
  if (m.msBall !== undefined) msBall = Math.round(ema(msBall || null, m.msBall, 0.2));
  if (m.lm !== undefined) onPose(m.lm, m.t);
  if (m.dets && m.rect && m.iw) {
    const rc = m.rect, kx = rc.w / m.iw, ky = rc.h / m.ih, b = body;
    let ds = m.dets.map((d) => ({ x: rc.x + (d.x + d.w / 2) * kx, y: rc.y + (d.y + d.h / 2) * ky, r: Math.max(d.w * kx, d.h * ky) / 2, s: d.s }));
    if (b) ds = ds.filter((d) => d.r > b.torso * 0.12 && d.r < b.torso * 0.5 && inBox(b, d.x, d.y));
    else ds = ds.filter((d) => d.r > 3 && d.r < Math.min(W(), H()) * 0.2);
    if (ds.length) {
      const last = obs.length ? obs[obs.length - 1] : null;
      ds.sort((p, q) => (last ? Math.hypot(p.x - last.x, p.y - last.y) - Math.hypot(q.x - last.x, q.y - last.y) : q.s - p.s));
      const d = ds[0];
      if (d.s > 0.3) { modelR.push(d.r); if (modelR.length > 9) modelR.shift(); }
      acq = { x: d.x, y: d.y, r: d.r, t: m.t }; acqAt = performance.now();
    }
  }
}

// ---------- Vücut ----------
const poseHist = [];   // {t, P}: son 2,5 sn
let body = null, prevP = null, prevPT = 0, torsoS = null, lastPoseWall = 0;
const visp = (p) => p && p.v > 0.5;
function onPose(lm, t) {
  if (!lm) return;
  const P = lm.map((p) => ({ x: p.x * W(), y: p.y * H(), v: p.visibility === undefined ? 1 : p.visibility }));
  if (prevP && t - prevPT < 300) {
    for (let i = 0; i < P.length; i++) if (visp(P[i]) && visp(prevP[i])) { P[i].x = prevP[i].x * 0.3 + P[i].x * 0.7; P[i].y = prevP[i].y * 0.3 + P[i].y * 0.7; }
  }
  prevP = P; prevPT = t; lastPoseWall = performance.now();
  poseHist.push({ t, P }); while (poseHist.length && t - poseHist[0].t > 2500) poseHist.shift();
  const b = deriveBody(P, t);
  if (b) body = b;
}
function deriveBody(P, t) {
  const ls = P[11], rs = P[12], lh = P[23], rh = P[24];
  if (!visp(ls) || !visp(rs) || !visp(lh) || !visp(rh)) return null;
  const sh = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 }, hp = { x: (lh.x + rh.x) / 2, y: (lh.y + rh.y) / 2 };
  const tor = Math.hypot(sh.x - hp.x, sh.y - hp.y);
  if (tor < 8) return null;
  torsoS = ema(torsoS, tor, 0.25);
  const knees = [P[25], P[26]].filter(visp), ankles = [P[27], P[28]].filter(visp);
  const kneeY = knees.length ? knees.reduce((s, p) => s + p.y, 0) / knees.length : hp.y + 0.9 * torsoS;
  const ankleY = ankles.length ? Math.max(...ankles.map((p) => p.y)) : null;
  const floorY = ankleY !== null ? ankleY + 0.16 * torsoS : null;
  const core = [ls, rs, lh, rh, P[13], P[14], P[15], P[16], P[25], P[26], P[27], P[28]].filter(visp);
  const x0 = Math.min(...core.map((p) => p.x)), x1 = Math.max(...core.map((p) => p.x));
  const bottom = floorY !== null ? floorY : Math.max(kneeY + torsoS, hp.y + 1.8 * torsoS);
  return {
    t, P, torso: torsoS, midX: hp.x, hipY: hp.y, kneeY, floorY, feet: ankles.length === 2 && ankleY < H() * 0.985,
    shW: Math.abs(ls.x - rs.x), facing: ls.x >= rs.x ? 1 : -1,
    box: { x0: x0 - 1.1 * torsoS, x1: x1 + 1.1 * torsoS, y0: sh.y - 0.7 * torsoS, y1: bottom + 0.6 * torsoS }
  };
}
const bodyAt = (t) => (body && Math.abs(t - body.t) < 1500 ? body : null);
const inBox = (b, x, y) => !b.box || (x >= b.box.x0 && x <= b.box.x1 && y >= b.box.y0 && y <= b.box.y1);
function poseAt(t) {
  let best = null, bd = 1e9;
  for (const p of poseHist) { const d = Math.abs(p.t - t); if (d < bd) { bd = d; best = p; } }
  return best && bd < 350 ? best.P : null;
}
// Topun beklenen yarıçapı: model ölçtüyse ondan, yoksa gövde boyundan (top ≈ gövdenin %24,5'i)
function expR() {
  const rb = torsoS ? torsoS * 0.245 : null, rm = modelR.length >= 3 ? median(modelR) : null;
  if (rm && (!rb || (rm > rb * 0.6 && rm < rb * 1.6))) return rm;
  if (rb) return rb;
  return obs.length ? obs[obs.length - 1].r : null;
}

// ---------- Top izi ----------
const obs = [];      // kabul edilen gözlemler {t,x,y,r,src}
let alt = [], unlockUntil = 0, lastObsAt = 0, obsN = 0, obsRate = 0;
function onObs(o) {
  if (!(o.r > 0) || !isFinite(o.x) || !isFinite(o.y)) return;
  const re = expR();
  if (re && (o.r < re * 0.4 || o.r > re * 2.4)) return;
  const b = bodyAt(o.t);
  if (b && !inBox(b, o.x, o.y)) return;
  const last = obs.length ? obs[obs.length - 1] : null;
  if (last && o.t <= last.t) return;
  if (last && o.t - last.t < 300 && performance.now() >= unlockUntil) {
    const rr = re || last.r, tor = b ? b.torso : rr / 0.245;
    const lim = Math.max(3 * rr, 0.4 * tor) + 60 * rr * (o.t - last.t) / 1000;
    if (Math.hypot(o.x - last.x, o.y - last.y) > lim) { altPush(o, lim); return; }
  }
  accept(o);
}
const obsLog = [];
function accept(o) {
  if (DBG.has("obslog")) { obsLog.push([Math.round(o.t), Math.round(o.x), Math.round(o.y), Math.round(o.r), o.src]); if (obsLog.length > 3000) obsLog.shift(); }
  const last = obs.length ? obs[obs.length - 1] : null;
  // kayıp süre yalnızca dripling sürerken sayılır (topu elde tutarken görünmemesi sayımı etkilemez)
  if (run && run.phase === "live" && last && o.t - last.t > 150 && o.t > run.t0 && lastEv && last.t - lastEv.t < 1200) run.lost += Math.min(o.t - last.t, 3000);
  obs.push(o); obsN++; lastObsAt = performance.now();
  while (obs.length && o.t - obs[0].t > 3000) obs.shift();
  alt.length = 0;
  feed(o);
}
// İz yanlış bir şeye kilitlendiyse: reddedilen gözlemler kendi aralarında tutarlı bir yol çiziyorsa ona geç
function altPush(o, lim) {
  alt.push(o); while (alt.length && o.t - alt[0].t > 500) alt.shift();
  const last = obs[obs.length - 1];
  if (alt.length < 5 || (last && o.t - last.t < 150)) return;
  for (let i = 1; i < alt.length; i++) if (Math.hypot(alt[i].x - alt[i - 1].x, alt[i].y - alt[i - 1].y) > lim) return;
  const keep = alt.slice(); obs.length = 0; resetDet(); keep.forEach(accept);
}
function predict(now, t) {
  if (now < unlockUntil) return null;
  const n = obs.length;
  if (!n) return acq && t - acq.t < 400 ? { x: acq.x, y: acq.y, r: acq.r, vx: 0, vy: 0, age: t - acq.t, held: false } : null;
  const a = obs[n - 1], age = t - a.t;
  if (age > 400) return acq && t - acq.t < 400 ? { x: acq.x, y: acq.y, r: acq.r, vx: 0, vy: 0, age: t - acq.t, held: false } : null;
  let vx = 0, vy = 0;
  if (n >= 2) { const b = obs[n - 2], dt = (a.t - b.t) / 1000; if (dt > 0 && dt < 0.12) { vx = (a.x - b.x) / dt; vy = (a.y - b.y) / dt; } }
  const bd = bodyAt(t), r = expR() || a.r;
  if (vy > 0 && bd && bd.floorY && a.y > bd.floorY - 2.2 * r) vy = 0;   // zemine yakın: yerin altına tahmin yürütme
  const h = Math.min(age, 100) / 1000;
  return { x: a.x + vx * h, y: a.y + vy * h, r, vx, vy, age, held: false };
}

// ---------- Dripling algılama ----------
// Topun dikey hareketinde iniş → zemin → çıkış dönüşü aranır. Bir dönüş dripling sayılırsa:
// iniş yeterince uzun (en az 1,5 top yarıçapı), hızlı, dizin altında bitti ve top yeniden yükseldi.
const det = { dir: 0, ext: null, top: null, cand: null, vDown: 0, vUp: 0, lastB: -1e9, prev: null };
const floorHist = [];
function resetDet() { det.dir = 0; det.ext = null; det.top = null; det.cand = null; det.vDown = 0; det.vUp = 0; det.prev = null; }
function feed(o) {
  const re = expR() || o.r, b = bodyAt(o.t), tor = b ? b.torso : re / 0.245;
  const hy = Math.max(0.45 * re, 0.035 * tor);
  const p = det.prev;
  if (p && o.t - p.t > 800) resetDet();
  const q = det.prev; det.prev = o;
  const v = q && o.t - q.t <= 120 && o.t > q.t ? (o.y - q.y) / ((o.t - q.t) / 1000) : null;
  if (det.dir === 0) {
    if (!det.top || o.y < det.top.y || o.t - det.top.t > 1500) det.top = o;
    if (o.y > det.top.y + hy) { det.dir = 1; det.ext = o; det.vDown = Math.max(0, v || 0); }
    return;
  }
  if (det.dir === 1) {
    if (o.y >= det.ext.y) { det.ext = o; if (v !== null && v > det.vDown) det.vDown = v; return; }
    if (det.ext.y - o.y > hy) {
      const bottom = det.ext;
      det.cand = { bottom, top: det.top, vDown: det.vDown, gap: o.t - bottom.t > 130, gapMs: o.t - bottom.t };
      det.dir = -1; det.ext = o; det.vUp = v !== null && v < 0 ? -v : 0;
      tryConfirm(re, tor, b);
    }
    return;
  }
  // det.dir === -1: çıkış
  if (o.y <= det.ext.y) {
    det.ext = o; if (v !== null && -v > det.vUp) det.vUp = -v;
    if (det.cand) tryConfirm(re, tor, b);
    return;
  }
  if (o.y - det.ext.y > hy) {
    if (det.cand) { tryConfirm(re, tor, b, true); det.cand = null; }
    det.top = det.ext; det.dir = 1; det.ext = o; det.vDown = v !== null && v > 0 ? v : 0;
  }
}
const hyOf = (re, tor) => Math.max(0.45 * re, 0.035 * tor);
function tryConfirm(re, tor, b, last) {
  const c = det.cand; if (!c) return;
  const by = c.bottom.y, topY = c.top ? c.top.y : by;
  const drop = by - topY, rise = by - det.ext.y, Vmin = 7 * re;
  const no = () => { det.cand = null; };
  if (c.bottom.t - det.lastB < 100) return no();
  const bb = b || bodyAt(c.bottom.t);
  // çok hızlı alçak driplingde en alt kare kaçabilir: iniş kısa görünür. Top dizin epey altındaysa ve hızlıysa yine say.
  const lowFast = bb && by >= bb.kneeY + 0.15 * bb.torso && c.vDown >= 1.5 * Vmin;
  if (drop < (lowFast ? 1.0 : 1.5) * re) return no();
  if (!c.gap && c.vDown < Vmin) return no();
  if (bb) {
    // top görünmeden aşağıda kaybolduysa (bacak arkası, kadraj dışı): son görüldüğü yer uyluğun ortasından aşağıda olmalı ve hızla düşüyor olmalı
    if (c.gap) { if (by < (bb.hipY + bb.kneeY) / 2 || c.vDown < 2 * Vmin || c.gapMs > 450) return no(); }
    else if (by < bb.kneeY) return no();
  }
  if (floorHist.length >= 3 && !c.gap) { const fm = median(floorHist); if (by < fm - Math.max(2.2 * re, 0.45 * tor)) return no(); }
  if (rise < Math.max(re, hyOf(re, tor)) || det.vUp < Vmin) { if (last) no(); return; }   // henüz yeterince yükselmedi
  det.lastB = c.bottom.t; det.cand = null;
  floorHist.push(by); if (floorHist.length > 9) floorHist.shift();
  onBounce(c, re, tor);
}

// Topun belli bir andaki yeri (izden ara değer)
function ballAtT(t) {
  for (let i = obs.length - 1; i > 0; i--) {
    const a = obs[i - 1], b = obs[i];
    if (a.t <= t && t <= b.t) { if (b.t - a.t > 150) return null; const k = (t - a.t) / Math.max(1, b.t - a.t); return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }; }
  }
  return null;
}
// Hangi el sürdü? Top yere düşmeden önce ona en çok yaklaşan bilek (elin topu bıraktığı an).
// Pencere: bir önceki vuruştan sonraki çıkışın ortasından bu vuruşa kadar. Bilek yoksa vücudun hangi tarafı.
function releaseHand(tb, prevT, re, tor) {
  const lo = prevT && tb - prevT < 1200 ? Math.max(tb - 420, prevT + 0.4 * (tb - prevT)) : tb - 380, hi = tb - 30;
  // iki el de topun üstündeyse (topu iki elle tutarken) o an karar vermez; bir elin açıkça yakın olduğu en yakın anı seçer
  let best = null, any = null;
  for (const p of poseHist) {
    if (p.t < lo || p.t > hi) continue;
    const bp = ballAtT(p.t); if (!bp) continue;
    const L = visp(p.P[15]) ? Math.hypot(p.P[15].x - bp.x, p.P[15].y - bp.y) : 1e9, R = visp(p.P[16]) ? Math.hypot(p.P[16].x - bp.x, p.P[16].y - bp.y) : 1e9;
    const near = Math.min(L, R), far = Math.max(L, R), c = { near, far, hand: L < R ? "L" : "R" };
    if (near >= 1e9) continue;
    if (!any || near < any.near) any = c;
    if ((far > near * 1.35 || far === 1e9) && (!best || near < best.near)) best = c;
  }
  const pick = best || any;
  if (pick && pick.near < Math.max(3.5 * re, 0.75 * tor) && (pick.far > pick.near * 1.25 || pick.far === 1e9)) return pick.hand;
  const b = bodyAt(tb), bp = ballAtT(tb - 120);
  if (b && bp) {
    const dx = (bp.x - b.midX) * b.facing;
    if (Math.abs(dx) > 0.12 * b.torso) return dx > 0 ? "L" : "R";
  }
  return "?";
}
// Yükseklik: iki vuruş arasındaki en üst nokta (topun yerden ne kadar yükseldiği) diz ve bel çizgisine göre
function heightClass(pt) {
  if (!pt) return null;
  const b = bodyAt(pt.t); if (!b) return null;
  if (pt.y >= b.kneeY - 0.06 * b.torso) return "low";
  if (pt.y < b.hipY - 0.1 * b.torso) return "high";
  return "mid";
}
const pops = [];   // çizim: zemine vuruş halkaları
let idleB = 0, lastBounceAt = 0, lastEv = null;
const gapHist = [];
function onBounce(c, re, tor) {
  const top = c.top && c.top !== c.bottom ? c.top : null;
  const prev = lastEv, gap = prev ? c.bottom.t - prev.t : 1e9;
  const flowing = gap < Math.max(800, Math.min(1000, 1.6 * (median(gapHist) || 600)));
  if (gap < 1200) { gapHist.push(gap); if (gapHist.length > 5) gapHist.shift(); }
  const ev = { t: c.bottom.t, x: c.bottom.x, y: c.bottom.y, hand: releaseHand(c.bottom.t, prev ? prev.t : 0, re, tor), h: null, tx: top ? top.x : null, ty: top ? top.y : null, gap: c.gap };
  // seri içindeki driplingin yüksekliği: önceki vuruştan sonraki tepe. Serinin ilk driplingi ikincininkini alır.
  if (flowing) { ev.h = heightClass(top); if (prev.first && prev.h === null) prev.h = ev.h; }
  else ev.first = true;
  lastEv = ev;
  const b = bodyAt(ev.t); ev.shW = b ? b.shW : null;
  pops.push({ at: performance.now(), x: ev.x, y: ev.y, hand: ev.hand, r: re });
  if (pops.length > 12) pops.shift();
  lastBounceAt = performance.now();
  if (run && run.phase === "live" && ev.t >= run.t0 && (!run.tEnd || ev.t <= run.tEnd)) runEvent(ev);
  else idleB++;
}

// ---------- Kaynaklar ----------
async function startCamera() {
  stopSource();
  const hi = targetFps === 60 ? [
    { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, min: 50 } },
    { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 60, min: 50 } }
  ] : [];
  const tries = [...hi,
    { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, min: 24 } },
    { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    {}
  ];
  let denied = false;
  for (const v of tries) {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, ...v } }); break; }
    catch (e) { if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) { denied = true; break; } }
  }
  if (!stream) { setStatus(denied ? "Kamera izni verilmedi. Tarayıcıya kamera izni ver ya da video yükle." : "Kamera açılamadı. Video yüklemeyi dene."); return; }
  try { const st = stream.getVideoTracks()[0].getSettings(); camFps = Math.round(st.frameRate || 0); camRes = (st.width || "?") + "×" + (st.height || "?"); } catch (e) { camFps = 0; camRes = ""; }
  fileMode = false;
  video.srcObject = stream; video.playbackRate = 1;
  try { await video.play(); } catch (e) {}
  onSourceReady();
  fastAttachStream();
  if (targetFps === 60 && camFps && camFps < 50) banner("Bu kamera 60 kare/sn veremiyor; 30 ile devam ediliyor.", 3500);
  $("btnFlip").disabled = false;
  keepAwake();
  setStatus("Kamera hazır. Telefonu sabitle, kameraya dönük dur ve Başla'ya bas.");
}
async function keepAwake() {
  try { if ("wakeLock" in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => { wakeLock = null; }); } } catch (e) {}
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") { if (stream) { keepAwake(); lastFastMsgAt = performance.now(); fastStreamAt = performance.now(); } }
  else if (run && (run.phase === "live" || run.phase === "count") && !fileMode) finishRun("gizlendi");
});
function startFile(f) {
  stopSource();
  fileMode = true;
  setStatus("Video açılıyor…");
  video.onerror = () => setStatus("Bu video açılamadı. MP4 (H.264) dene; iPhone'da Ayarlar > Kamera > Biçimler > \"En Uyumlu\" yardımcı olur.");
  video.onloadeddata = async () => {
    video.playbackRate = 1; video.loop = false;
    onSourceReady();
    setStatus(havePose ? "Video analiz ediliyor. Sayım video bitince sonuçlanır." : (modelsDone ? loadHelp() : "Video açıldı. Modeller hâlâ yükleniyor…"));
    startRun("free", true);
    try { await video.play(); } catch (e) {}
  };
  video.onended = () => { if (run && run.file && run.phase === "live") finishRun("bitti"); };
  video.src = URL.createObjectURL(f);
}
function stopSource() {
  if (run && run.phase !== "done") { run = null; showRunUi(); }
  fastDetachStream();
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  camFps = 0; camRes = ""; camDown = false;
  if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
  $("btnFlip").disabled = true;
  video.pause(); video.onended = null; video.removeAttribute("src"); video.srcObject = null;
  obs.length = 0; alt.length = 0; resetDet(); floorHist.length = 0; poseHist.length = 0; body = null; prevP = null; torsoS = null; modelR.length = 0; acq = null;
  lastPresented = -1; camFrames = 0; perfHist.length = 0; vw = 0; vh = 0; pops.length = 0; idleB = 0; lastEv = null; gapHist.length = 0;
  if (fastW) fastW.postMessage({ type: "reset" });
}
// Ön kamerada görüntü ayna gibi gösterilir (çizimler de); hesaplar ham görüntüde yapılır
let mirror = false;
function setMirror() {
  mirror = !fileMode && facing === "user";
  const tf = mirror ? "scaleX(-1)" : "";
  video.style.transform = tf; canvas.style.transform = tf;
}
function onSourceReady() {
  setMirror();
  sizeCanvas();
  $("placeholder").hidden = true; $("frame").hidden = false; $("hud").hidden = false; $("btnFs").hidden = false;
  $("btnGo").disabled = false;
  srcStartAt = performance.now(); levelAt = srcStartAt; calm = 0; downBlockUntil = 0; lastDownAt = 0; lowLightShown = false;
  level = DBG.has("level") ? clamp(+DBG.get("level") || 0, 0, 3) : 0; levelLog.length = 0; applyCanvasSize();
  fpsT = Math.round(performance.now()); fpsCount = 0; camFrames = 0; detN = 0; fastN = 0; obsN = 0; lastQualFrames = -1;
  if (!running) {
    running = true;
    if (video.requestVideoFrameCallback) {
      const tick = (t, md) => {
        video.requestVideoFrameCallback(tick);
        if (md && typeof md.presentedFrames === "number") { const d = lastPresented >= 0 ? md.presentedFrames - lastPresented : 1; camFrames += d > 0 && d < 30 ? d : 1; lastPresented = md.presentedFrames; }
        else camFrames++;
        try { processFrame(true); } catch (e) { console.warn("Green AI kare", e); }
      };
      video.requestVideoFrameCallback(tick);
    } else requestAnimationFrame(loop);
  }
}
function sizeCanvas() {
  const ow = vw, oh = vh;
  vw = video.videoWidth; vh = video.videoHeight;
  if (ow && oh && (ow !== vw || oh !== vh)) { obs.length = 0; resetDet(); floorHist.length = 0; poseHist.length = 0; body = null; prevP = null; torsoS = null; modelR.length = 0; }
  applyCanvasSize();
}
function applyCanvasSize() {
  if (!vw) return;
  cs = Math.min(1, (level >= 2 ? 640 : 960) / Math.max(vw, vh, 1));
  const w = Math.round(vw * cs), h = Math.round(vh * cs);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  placeCanvas();
}
// Çizim katmanı, videonun ekranda görünen kısmına tam otursun (dik telefonda ya da tam ekranda kenarlarda boşluk kalabilir)
function placeCanvas() {
  if (!vw) return;
  const cw = video.clientWidth, ch = video.clientHeight;
  if (!cw || !ch) return;
  const k = Math.min(cw / vw, ch / vh), w = vw * k, h = vh * k;
  const st = canvas.style;
  st.left = ((cw - w) / 2 + video.offsetLeft) + "px"; st.top = ((ch - h) / 2 + video.offsetTop) + "px"; st.width = w + "px"; st.height = h + "px";
}
window.addEventListener("resize", placeCanvas);
window.addEventListener("orientationchange", () => setTimeout(placeCanvas, 300));
document.addEventListener("fullscreenchange", () => setTimeout(placeCanvas, 100));
video.addEventListener("loadedmetadata", () => setTimeout(placeCanvas, 50));

// ---------- Hızlı top takibi (fast-worker.js) ----------
let fastW = null, fastMode = "", fastBusy = false, fastBusyAt = 0, fastErr = "", fastClone = null, fastN = 0, fastRate = 0, fastMs = 0;
let fastStreamAt = 0, lastFastMsgAt = 0, checkId = 0, checkBad = 0, checkTick = 0;
const WM = 320, cvFast = document.createElement("canvas");
function initFast() {
  if (DBG.has("nofast") || typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") return;
  try { fastW = new Worker("fast-worker.js?v=2"); } catch (e) { fastW = null; fastErr = "açılamadı"; return; }
  fastW.onmessage = onFast;
  fastW.onerror = (e) => { fastErr = "hata " + ((e && e.message) || ""); fastW = null; fastMode = ""; fastBusy = false; if (fastClone) { try { fastClone.stop(); } catch (x) {} fastClone = null; } };
  fastW.postMessage({ type: "init", origin: performance.timeOrigin });
  fastMode = "kare";
}
function fastAttachStream() {
  if (!fastW || !stream || DBG.has("nostream")) return;
  const track = stream.getVideoTracks()[0]; if (!track) return;
  let clone = null;
  try {
    clone = track.clone();
    if (typeof MediaStreamTrackProcessor === "function") {
      const proc = new MediaStreamTrackProcessor({ track: clone, maxBufferSize: 2 });
      fastW.postMessage({ type: "stream", readable: proc.readable }, [proc.readable]);
      fastClone = clone;
    } else { fastW.postMessage({ type: "track", track: clone }, [clone]); fastClone = null; }
    fastMode = "akış?"; fastStreamAt = performance.now(); lastFastMsgAt = fastStreamAt; checkBad = 0;
  } catch (e) {
    try { if (clone) clone.stop(); } catch (x) {}
    fastClone = null; fastMode = "kare"; fastErr = "akış: " + String((e && e.message) || e).slice(0, 60);
  }
}
function fastDetachStream() {
  if (fastW && (fastMode === "akış" || fastMode === "akış?")) fastW.postMessage({ type: "stop" });
  if (fastClone) { try { fastClone.stop(); } catch (e) {} fastClone = null; }
  if (fastW) fastMode = "kare";
}
function onFast(e) {
  const m = e.data;
  if (m.type === "obs") {
    if (m.bm) fastBusy = false;
    if (m.fail) { fastErr = m.err || "çizim yok"; try { fastW.terminate(); } catch (x) {} fastW = null; fastMode = ""; return; }
    if (m.mode === "kare" && fastMode === "akış") return;
    if (m.mode === "akış") lastFastMsgAt = performance.now();
    if (m.mode === "akış" && fastMode !== "akış") return;
    fastN++; fastMs = ema(fastMs || null, m.ms, 0.1);
    if (!m.none) onObs({ x: m.x, y: m.y, r: m.r, src: m.src, t: m.t });
  } else if (m.type === "stream-ok") { if (fastMode === "akış?") fastCheck(true); }
  else if (m.type === "stream-bad") { fastErr = "akış: " + (m.why || ""); fastDetachStream(); }
  else if (m.type === "check") {
    const bad = m.c0 !== null && m.c0 < 0.5 && ((m.c180 !== null && m.c180 > m.c0 + 0.15) || (m.cfh !== null && m.cfh > m.c0 + 0.15));
    if (bad) { if (fastMode === "akış?" || ++checkBad >= 2) { fastErr = "akış görüntüsü ters"; fastDetachStream(); } }
    else { checkBad = 0; if (fastMode === "akış?") fastMode = "akış"; }
  }
}
async function fastCheck(first) {
  if (!fastW || !(fastMode === "akış" || (first && fastMode === "akış?"))) return;
  try { const bmp = await createImageBitmap(video, { resizeWidth: 32, resizeHeight: 18, resizeQuality: "low" }); if (fastW) fastW.postMessage({ type: "check", id: ++checkId, bmp }, [bmp]); else bmp.close(); } catch (e) {}
}
function fastHint(now, t) {
  const pr = predict(now, t);
  return { vw: W(), vh: H(), t, pred: pr, rExp: expR(), colorAssist: true, motion: true, mfMax: 0.3, staticOrange: true, dbg: false };
}
let smallDirect = true;
async function grabSmall(dw, dh) {
  if (smallDirect) {
    try { return await createImageBitmap(video, { resizeWidth: dw, resizeHeight: dh, resizeQuality: "medium" }); } catch (e) { smallDirect = false; }
  }
  if (cvFast.width !== dw || cvFast.height !== dh) { cvFast.width = dw; cvFast.height = dh; }
  cvFast.getContext("2d").drawImage(video, 0, 0, dw, dh);
  return await createImageBitmap(cvFast);
}
function fastStep(now, t) {
  const h = fastHint(now, t);
  if (fastMode === "akış" || fastMode === "akış?") fastW.postMessage({ type: "hint", ...h });
  if (fastMode === "akış") return;
  if (fastBusy && now - fastBusyAt < 300) return;
  fastBusy = true; fastBusyAt = now;
  const fw = Math.min(W(), level >= 2 ? WM : WM * 2), fh = Math.max(4, Math.round(fw * H() / W()));
  grabSmall(fw, fh).then((full) => {
    if (!fastW) { try { full.close(); } catch (e) {} fastBusy = false; return; }
    fastW.postMessage({ type: "frame", t, full, roi: null, rm: null, vw: W(), vh: H(), pred: h.pred, rExp: h.rExp, colorAssist: true, motion: true, mfMax: 0.3, staticOrange: true }, [full]);
  }).catch(() => { fastBusy = false; });
}
// Yedek yol (hızlı takip açılamazsa): topu bu sayfada rengiyle ara
const roiCv = document.createElement("canvas"), rctx = roiCv.getContext("2d", { willReadFrequently: true });
function isBallColor(R, G, B) {
  const r = R / 255, g = G / 255, b = B / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), dl = mx - mn;
  if (mx < 0.35 || dl / mx < 0.55 || mx !== r) return false;
  const hh = 60 * (((g - b) / dl) % 6);
  return hh >= 5 && hh <= 28;
}
function colorAt(x0, y0, sw, sh, dw, dh, near) {
  if (roiCv.width !== dw || roiCv.height !== dh) { roiCv.width = dw; roiCv.height = dh; }
  rctx.drawImage(video, x0, y0, sw, sh, 0, 0, dw, dh);
  const d = rctx.getImageData(0, 0, dw, dh).data, k = dw / sw;
  let n = 0, sx = 0, sy = 0;
  const cx0 = near ? (near.x - x0) * k : null, cy0 = near ? (near.y - y0) * k : null, lim = near ? (near.r * k * 1.6 + 2) ** 2 : 1e12;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    if (!isBallColor(d[i], d[i + 1], d[i + 2])) continue;
    const x = p % dw, y = (p / dw) | 0;
    if (near && (x - cx0) ** 2 + (y - cy0) ** 2 > lim) continue;
    n++; sx += x; sy += y;
  }
  if (n < 5) return null;
  return { x: x0 + sx / n / k, y: y0 + sy / n / k, r: Math.max(4, Math.sqrt(n / Math.PI) / k) };
}
let frameNo = 0;
function colorTrack(now, t) {
  const pr = predict(now, t);
  if (pr) {
    const half = clamp(pr.r * 3.2, 14, Math.min(W(), H()) / 3);
    const x0 = Math.round(clamp(pr.x - half, 0, W() - 4)), y0 = Math.round(clamp(pr.y - half, 0, H() - 4));
    const sw = Math.round(clamp(2 * half, 4, W() - x0)), sh = Math.round(clamp(2 * half, 4, H() - y0)), k = Math.min(1, 64 / Math.max(sw, sh));
    const c = colorAt(x0, y0, sw, sh, Math.max(4, Math.round(sw * k)), Math.max(4, Math.round(sh * k)), pr);
    if (c) onObs({ ...c, r: clamp(c.r, pr.r * 0.6, pr.r * 1.6), src: "renk", t });
  } else if (frameNo % 3 === 0) {
    const dw = 192, dh = Math.round(dw * H() / W());
    const c = colorAt(0, 0, W(), H(), dw, dh, null);
    if (c) onObs({ ...c, src: "renk", t });
  }
}

// ---------- Kare döngüsü, ölçüm ve otomatik hafifletme ----------
let fpsCount = 0, fpsT = 0, fps = 0, camFps = 0, camRes = "", mainMs = 0;
let camFrames = 0, lastPresented = -1, camReal = 0, dropPct = 0, levelAt = 0, calm = 0, downBlockUntil = 0, lastDownAt = 0;
let camDown = false, srcStartAt = 0, lowLightShown = false, lastQualFrames = -1, lastVideoTime = -1;
const perfHist = [], levelLog = [];
const burnMs = +(DBG.get("burn") || 0);
function loop() { requestAnimationFrame(loop); processFrame(false); }
function processFrame(fromVfc) {
  if (video.readyState < 2) return;
  if (!fromVfc) {
    if (video.currentTime === lastVideoTime) return;
    const q = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
    if (q && lastQualFrames >= 0) camFrames += Math.max(1, q.totalVideoFrames - lastQualFrames); else camFrames++;
    if (q) lastQualFrames = q.totalVideoFrames;
  }
  lastVideoTime = video.currentTime;
  const t0 = performance.now();
  if (video.videoWidth && (video.videoWidth !== vw || video.videoHeight !== vh)) sizeCanvas();
  const now = nowTs(), t = frameTime(now);
  frameNo++; fpsCount++;
  if (window.__gtHook) window.__gtHook(now);
  if (now - fpsT > 1000) secondTick(now);
  sendJob(now, t);
  if (fastW) fastStep(now, t); else colorTrack(now, t);
  stuckCheck(now, t);
  draw(now, t);
  if (burnMs) { const e = performance.now() + burnMs; while (performance.now() < e); }
  mainMs = ema(mainMs || null, performance.now() - t0, 0.1);
}
// İz kıpırdamayan bir şeye takıldıysa (dripling sürerken): hızlı takip bir süre her yere baksın
function stuckCheck(now, t) {
  if (!run || run.phase !== "live" || now < unlockUntil || obs.length < 10) return;
  if (now - lastBounceAt < 2500 || now - run.startedAt < 2500) return;
  const recent = obs.filter((o) => t - o.t < 1500);
  if (recent.length < 10) return;
  const xs = recent.map((o) => o.x), ys = recent.map((o) => o.y), r = expR() || recent[0].r;
  if (Math.max(...xs) - Math.min(...xs) < 0.8 * r && Math.max(...ys) - Math.min(...ys) < 0.8 * r) {
    unlockUntil = now + 700; obs.length = 0; resetDet(); lastBounceAt = now;
  }
}
function secondTick(now) {
  const dt = now - fpsT;
  fps = Math.round(fpsCount * 1000 / dt); detRate = Math.round(detN * 1000 / dt); fastRate = Math.round(fastN * 1000 / dt); obsRate = Math.round(obsN * 1000 / dt);
  camReal = Math.max(fps, Math.round(camFrames * 1000 / dt));
  if (stream && camFps && camReal > camFps * 1.2) camReal = Math.max(fps, camFps);
  dropPct = camReal ? Math.max(0, Math.round((1 - fps / camReal) * 100)) : 0;
  fpsCount = 0; detN = 0; fastN = 0; camFrames = 0; obsN = 0; fpsT = now;
  const tt = performance.now(), warm = tt - srcStartAt > 3000;
  if (warm) { perfHist.push({ fps, cam: camReal, drop: dropPct, main: mainMs }); if (perfHist.length > 30) perfHist.shift(); }
  adapt(tt, warm);
  if (fastMode === "akış?" && tt - fastStreamAt > 2500) { fastErr = "akış gelmedi"; fastDetachStream(); }
  if (fastMode === "akış" && tt - lastFastMsgAt > 2000) { fastErr = "akış durdu"; fastDetachStream(); }
  if (fastMode === "akış" && ++checkTick % 3 === 0) fastCheck();
  updateHudFps(); readyChecks();
  if (!$("sheet").hidden) renderDiag();
}
function adapt(t, warm) {
  if (!warm || DBG.has("level")) return;
  const drop = dropPct / 100;
  if (drop > 0.12 && t - levelAt > 2000 && level < 3) {
    if (t - lastDownAt < 10000) downBlockUntil = t + 30000;
    setLevel(level + 1, t); calm = 0;
  } else if (drop < 0.04 && mainMs < 8) {
    calm++;
    if (calm >= 6 && level > 0 && t - levelAt > 4000 && t > downBlockUntil) { setLevel(level - 1, t); lastDownAt = t; calm = 0; }
  } else calm = 0;
}
function setLevel(n, t) {
  const old = level; level = n; levelAt = t;
  levelLog.push(n); if (levelLog.length > 20) levelLog.shift();
  if ((old >= 2) !== (n >= 2)) applyCanvasSize();
  if (n > old && stream && camFps > 35) { setCamFps(30, true); return; }
  if (n >= 3 && stream && !camDown) downshiftCamera();
}
async function downshiftCamera() {
  camDown = true;
  try {
    const tr = stream.getVideoTracks()[0], st = tr.getSettings(), sw = st.width || vw, sh = st.height || vh;
    if (Math.max(sw, sh) <= 700) return;
    const k = (Math.max(sw, sh) > 1000 ? 960 : 640) / Math.max(sw, sh);
    await tr.applyConstraints({ width: { ideal: Math.round(sw * k) }, height: { ideal: Math.round(sh * k) }, frameRate: { ideal: 30 } });
    const s2 = tr.getSettings(); camRes = (s2.width || "?") + "×" + (s2.height || "?");
    if (fastMode === "akış" || fastMode === "akış?") { fastDetachStream(); fastAttachStream(); }
  } catch (e) {}
}
async function setCamFps(n, auto) {
  if (!stream) return;
  const tr = stream.getVideoTracks()[0];
  try { await tr.applyConstraints({ frameRate: n === 60 ? { ideal: 60, min: 50 } : { ideal: 30 } }); }
  catch (e) { try { await tr.applyConstraints({ frameRate: { ideal: n } }); } catch (x) {} }
  try { camFps = Math.round(tr.getSettings().frameRate || 0); } catch (e) {}
  if (fastMode === "akış" || fastMode === "akış?") { fastDetachStream(); fastAttachStream(); }
  perfHist.length = 0; srcStartAt = performance.now(); levelAt = srcStartAt; calm = 0;
  if (auto) { level = Math.max(0, level - 1); applyCanvasSize(); banner("Telefon 60 kare/sn'ye yetişemedi; 30'a düşürüldü.", 3500); }
  else if (n === 60 && camFps && camFps < 50) banner("Bu kamera 60 kare/sn veremiyor; 30 ile devam ediliyor.", 3500);
}
function modeText() { return detMode === "worker" ? "arka plan" + wInfo : (detMode === "local" ? "yerel" : (modelsDone ? "model yok" : "yükleniyor")); }
function updateHudFps() {
  const low = !!stream && camReal > 0 && camReal < 24 && dropPct < 10;
  const parts = [T((stream ? "Kamera " : "Video ") + camReal), T("işlenen " + fps + " kare/sn")];
  if (level) parts.push(T("seviye " + level));
  if (low) parts.push(T("Işık az, kamera yavaşladı"));
  const el = $("hFps"); el.textContent = parts.join(" · ");
  const good = (stream ? fps >= (camFps > 35 ? 54 : 27) : dropPct <= 8) || low;
  el.style.color = good ? "var(--good)" : (stream ? fps >= 20 : dropPct <= 25) ? "#FFC27A" : "var(--bad)";
  if (low && !lowLightShown && performance.now() - srcStartAt > 4000) { lowLightShown = true; banner(`Kamera bu ışıkta saniyede ${camReal} kare veriyor. Daha aydınlık bir yerde dene ya da ışıkları aç.`, 5000); }
}
