// Green AI – top sürme takibi, 2. kısım: hazırlık denetimi, set, sonuçlar, kayıt, ses, çizim, teşhis ve arayüz.
// surme.js ile aynı kapsamı paylaşır ve ondan SONRA yüklenmelidir.
"use strict";
// ---------- Hazırlık denetimi ----------
let readyHintAt = 0;
function readyChecks() {
  if (!vw) return;
  const now = performance.now(), b = body;
  const fresh = !!b && now - lastPoseWall < 1200;
  const set = (id, ok, txt) => { const e = $(id); e.className = "chk " + (ok === null ? "" : ok ? "ok" : "no"); e.textContent = T(txt); };
  set("ckBody", havePose ? !!fresh : null, fresh ? "Vücudun görünüyor" : (havePose ? "Vücudun görünmüyor" : "Vücut"));
  set("ckFeet", havePose && fresh ? !!b.feet : null, fresh && b.feet ? "Ayakların görünüyor" : "Ayaklar");
  const ballOk = now - lastObsAt < 1200 || now - acqAt < 1500;
  set("ckBall", ballOk, ballOk ? "Top bulundu" : "Top aranıyor");
  if (run && run.phase !== "done") return;
  if (now - readyHintAt < 4000 || now - srcStartAt < 2500 || fileMode) return;
  readyHintAt = now;
  if (havePose && !fresh) banner("Vücudun görünmüyor: kameraya dönük dur, 2–3 adım geri git.", 3500);
  else if (havePose && fresh && !b.feet) banner("Ayakların görünmüyor: biraz geri git ya da telefonu daha alçağa koy.", 3500);
  else if (havePose && fresh && b.torso < Math.max(W(), H()) * 0.07) banner("Çok uzaktasın: biraz yaklaş.", 3500);
  else if (!ballOk) banner("Top görünmüyor: topu kameraya göster.", 3500);
}

// ---------- Set (antrenman) ----------
let run = null, lastSaved = null;
const MODE_SEC = { free: 0, t30: 30, x30: 30, w30: 30 };
function modeInfo(m) {
  if (m === "free") return "Durana kadar say. 20 saniye dripling olmazsa set kendiliğinden biter.";
  if (m === "t30") return "30 saniyede kaç dripling? Rekorunu geç.";
  if (m === "x30") return "30 saniyede kaç crossover? Bilgi bankası ölçütü: orta 45–55, ileri 65 ve üstü.";
  return weakSide() === "R" ? "30 saniye yalnızca zayıf elinle (sağ el). Diğer elin ayrı sayılır." : "30 saniye yalnızca zayıf elinle (sol el). Diğer elin ayrı sayılır.";
}
function setMode(m) {
  if (run && run.phase !== "done") return;
  opts.mode = m; saveOpts();
  document.querySelectorAll(".modes button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === m)));
  $("modeInfo").textContent = T(modeInfo(m));
  updateHud();
}
function newRun(mode, file) {
  return { mode, file: !!file, phase: "count", ev: [], lost: 0, t0: 0, tEnd: 0, startedAt: performance.now(), said10: false, lastWeakNag: 0, strongRun: 0, spoken: 0 };
}
function startRun(mode, file) {
  $("res").hidden = true;
  run = newRun(file ? "free" : mode, file);
  if (file) { run.phase = "live"; run.t0 = video.currentTime * 1000; run.startedAt = performance.now(); }
  else {
    run.countFrom = performance.now(); speak("3");
    // oyuncu sayıyı uzaktan görsün: görüntü ve sayaç ekranda olsun
    try { document.querySelector(".stage").scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
  }
  showRunUi();
}
function goPressed() {
  if (!vw) return;
  if (!run || run.phase === "done") startRun(opts.mode, false);
  else if (run.phase === "count") { run = null; $("countdown").hidden = true; showRunUi(); }
  else finishRun("elle");
}
function showRunUi() {
  const live = run && run.phase !== "done";
  const b = $("btnGo");
  b.textContent = T(!live ? "Başla" : run.phase === "count" ? "İptal" : "Bitir");
  b.classList.toggle("primary", !live || run.phase === "count");
  document.querySelectorAll(".modes button").forEach((x) => { x.disabled = !!live; });
  updateHud();
}
function runEvent(ev) {
  run.ev.push(ev);
  const sc = score(run);
  if (run.mode === "free" && opts.voice && sc > 0 && sc % 25 === 0 && sc !== run.spoken) { run.spoken = sc; speak(String(sc)); }
  if (run.mode === "w30") {
    if (ev.hand !== "?" && ev.hand !== weakSide()) run.strongRun++; else if (ev.hand === weakSide()) run.strongRun = 0;
    if (run.strongRun >= 3 && performance.now() - run.lastWeakNag > 6000) { run.lastWeakNag = performance.now(); run.strongRun = 0; speak(weakSide() === "R" ? "Sağ elinle." : "Sol elinle."); }
  }
  updateHud();
}
// El değiştirme crossover sayılır, ama yalnızca dripling kesilmeden sürerken: iki driplingin arası son driplinglerin
// temposuna uymalı (topu iki elle tutup öbür elle yeniden başlamak crossover değildir)
function counts(r) {
  const ev = r.ev; let L = 0, R = 0, X = 0, wide = 0, wideN = 0;
  const gaps = [];
  for (let i = 0; i < ev.length; i++) {
    if (ev[i].hand === "L") L++; else if (ev[i].hand === "R") R++;
    const gap = i ? ev[i].t - ev[i - 1].t : 1e9;
    const med = gaps.length ? median(gaps.slice(-5)) : 600;
    const flowing = gap < Math.max(800, Math.min(1000, 1.6 * med));
    if (i && gap < 1200) gaps.push(gap);
    if (i && flowing && ev[i].hand !== "?" && ev[i - 1].hand !== "?" && ev[i].hand !== ev[i - 1].hand) {
      X++;
      if (ev[i].tx !== null && ev[i - 1].tx !== null && ev[i].shW) { wide += Math.abs(ev[i].tx - ev[i - 1].tx) / ev[i].shW; wideN++; }
    }
  }
  return { n: ev.length, L, R, X, weak: weakSide() === "R" ? R : L, wide: wideN ? wide / wideN : null, wideN };
}
function score(r) { const c = counts(r); return r.mode === "x30" ? c.X : r.mode === "w30" ? c.weak : c.n; }
function scoreLabel(m) { return m === "x30" ? "crossover" : m === "w30" ? "zayıf el" : "dripling"; }
const fmtTime = (s) => { s = Math.max(0, Math.round(s)); return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); };
const dec = (v, d) => { const s = (Math.round(v * 10 ** d) / 10 ** d).toFixed(d); return (window.STX && window.STX.lang !== "tr" && window.STX.lang !== "de" && window.STX.lang !== "fr" && window.STX.lang !== "ru") ? s : s.replace(".", ","); };
function liveTempo(nowT) {
  const ev = run.ev.filter((e) => nowT - e.t < 3000);
  if (ev.length < 3) return null;
  return (ev.length - 1) / ((ev[ev.length - 1].t - ev[0].t) / 1000);
}
function updateHud() {
  const m = run ? run.mode : opts.mode;
  if (!run) { $("hNum").textContent = "0"; $("hLab").textContent = T(scoreLabel(m)); $("hTime").textContent = MODE_SEC[m] ? fmtTime(MODE_SEC[m]) : "00:00"; $("hLine").textContent = ""; return; }
  const c = counts(run);
  $("hNum").textContent = String(score(run));
  $("hLab").textContent = T(scoreLabel(run.mode));
  const bits = [];
  if (c.L + c.R) bits.push(T("Sol " + c.L + " · Sağ " + c.R));
  if (run.mode !== "x30" && c.X) bits.push(T(c.X + " crossover"));
  if (run.mode !== "free" && run.mode !== "t30") bits.push(T(c.n + " dripling"));
  const tnow = run.file ? video.currentTime * 1000 : performance.now();
  const tp = run.phase === "live" ? liveTempo(tnow) : null;
  if (tp) bits.push(T(dec(tp, 1) + "/sn"));
  $("hLine").textContent = bits.join(" · ");
}
// Zamanlayıcı: geri sayım, süre, otomatik bitiş (kareden bağımsız)
setInterval(() => {
  if (!run || run.phase === "done") return;
  const now = performance.now();
  if (run.phase === "count") {
    const left = 3 - Math.floor((now - run.countFrom) / 1000);
    const cd = $("countdown");
    if (left > 0) {
      cd.hidden = false;
      if (cd.textContent !== String(left)) { cd.textContent = String(left); if (left < 3) speak(String(left)); }
      $("hTime").textContent = MODE_SEC[run.mode] ? fmtTime(MODE_SEC[run.mode]) : "00:00";
    } else {
      cd.textContent = T("Başla!"); setTimeout(() => { if (cd.textContent === T("Başla!")) cd.hidden = true; }, 700);
      speak("Başla!");
      run.phase = "live"; run.t0 = now; run.startedAt = now; lastBounceAt = now;
      if (MODE_SEC[run.mode]) run.tEnd = run.t0 + MODE_SEC[run.mode] * 1000;
      showRunUi();
    }
    return;
  }
  const tnow = run.file ? video.currentTime * 1000 : now;
  if (run.tEnd) {
    const left = (run.tEnd - tnow) / 1000;
    $("hTime").textContent = fmtTime(Math.ceil(Math.max(0, left)));
    if (left <= 10 && !run.said10 && left > 8) { run.said10 = true; speak("10 saniye"); }
    if (tnow > run.tEnd + 350) finishRun("süre");
  } else {
    $("hTime").textContent = fmtTime((tnow - run.t0) / 1000);
    const lastEv = run.ev.length ? run.ev[run.ev.length - 1].t : run.t0;
    if (!run.file && tnow - lastEv > 20000) finishRun("durdu");
  }
  if (run && run.phase === "live") updateHud();
}, 100);

function summarize(r) {
  const c = counts(r), ev = r.ev;
  // süre: zamanlı modlarda 30 sn; serbestte ilk ve son dripling arası (boşta geçen süre sayılmaz)
  const secs = r.tEnd ? (r.tEnd - r.t0) / 1000 : (ev.length >= 2 ? (ev[ev.length - 1].t - ev[0].t) / 1000 + 0.5 : 1);
  let tempo = null, cv = null, best10 = 0;
  if (ev.length >= 2) {
    const ints = []; for (let i = 1; i < ev.length; i++) { const d = (ev[i].t - ev[i - 1].t) / 1000; if (d < 1.2) ints.push(d); }
    if (ints.length >= 2) {
      const mean = ints.reduce((s, v) => s + v, 0) / ints.length;
      tempo = 1 / mean;
      const sd = Math.sqrt(ints.reduce((s, v) => s + (v - mean) ** 2, 0) / (ints.length - 1));
      cv = sd / mean;
    }
    let j = 0; for (let i = 0; i < ev.length; i++) { while (ev[i].t - ev[j].t > 10000) j++; best10 = Math.max(best10, i - j + 1); }
  } else best10 = ev.length;
  let low = 0, mid = 0, high = 0; ev.forEach((e) => { if (e.h === "low") low++; else if (e.h === "mid") mid++; else if (e.h === "high") high++; });
  return { mode: r.mode, n: c.n, l: c.L, r: c.R, x: c.X, weak: c.weak, wide: c.wide, wideN: c.wideN, secs: Math.max(1, Math.round(secs)), tempo, cv, best10, low, mid, high, lost: r.lost, score: score(r), file: r.file };
}
// En fazla iki ipucu (Bilgi Bankası, Top Sürme): önce yükseklik, sonra zayıf el, crossover genişliği, ritim
function cuesFor(s) {
  const out = [], hk = s.low + s.mid + s.high;
  if (hk >= 8 && s.high / hk >= 0.4) out.push(`Bel üstü dripling oranı: %${Math.round(s.high / hk * 100)}. Topu yere daha sert it; diz ile bel arasında kalsın.`);
  if (s.mode === "free" && s.l + s.r >= 30) {
    const wp = Math.round((weakSide() === "R" ? s.r : s.l) / (s.l + s.r) * 100);
    if (wp < 35) out.push(weakSide() === "R" ? `Zayıf elinin (sağ) payı: %${wp}. Her çalışmanın ilk ve son setini zayıf elinle yap.` : `Zayıf elinin (sol) payı: %${wp}. Her çalışmanın ilk ve son setini zayıf elinle yap.`);
  }
  if (s.wideN >= 5 && s.wide < 0.9) out.push("Crossover'ların dar. Top omuzlarının dışına kadar gitsin, alçak ve sert geçir.");
  if (s.cv !== null && s.n >= 15 && s.cv > 0.35) out.push("Ritmin düzensiz. Önce aynı tempoda sür, sonra hızlan.");
  if (!out.length && s.n >= 15) out.push(s.mode === "x30" ? "Temiz set. Crossover'ları alçak tutmaya devam et ve rekorunu zorla." : "Temiz set: alçak, düzenli ve kontrollü. Şimdi rekorunu geçmeyi dene.");
  return out.slice(0, 2);
}
function rhythmText(cv) { return cv === null ? null : cv < 0.2 ? "düzenli" : cv < 0.35 ? "biraz düzensiz" : "düzensiz"; }
function levelText(s) { if (s.mode !== "x30") return null; return s.x >= 65 ? "Seviye (bilgi bankası): ileri" : s.x >= 45 ? "Seviye (bilgi bankası): orta" : "Seviye (bilgi bankası): orta seviyenin altı (orta: 45–55)"; }

function finishRun(why) {
  if (!run || run.phase === "done") return;
  if (run.phase === "count") { run = null; $("countdown").hidden = true; showRunUi(); return; }
  run.phase = "done";
  const s = summarize(run);
  run.sum = s;
  showRunUi();
  const rec = saveSet(s);
  showResults(s, rec);
  if (why === "durdu") banner("20 saniyedir dripling yok; set bitti.", 3500);
  else if (why === "süre") banner("Süre bitti!", 2000);
  else banner("Set bitti.", 1500);
  let say = (why === "süre" ? T("Süre!") + " " : "") + T(s.mode === "x30" ? s.score + " crossover." : s.mode === "w30" ? s.score + " zayıf el driplingi." : s.score + " dripling.");
  if (rec && rec.newBest) say += " " + T("Yeni rekor!");
  speak(say, true);
  renderToday();
}
function showResults(s, rec) {
  const box = $("res"); box.hidden = false;
  $("resTitle").textContent = T(s.file ? "Video sonucu" : "Set sonucu");
  $("rN").textContent = String(s.n);
  $("rLR").textContent = s.l + s.r ? s.l + " / " + s.r : "–";
  $("rX").textContent = String(s.x);
  $("rT").textContent = s.tempo ? dec(s.tempo, 1) : "–";
  const hk = s.low + s.mid + s.high, hb = $("rHbar");
  $("rHeightBox").hidden = hk < 3;
  if (hk) {
    hb.innerHTML = "";
    [["#7BD88F", s.low], ["#7CC4FF", s.mid], ["#FF9B8A", s.high]].forEach(([c, v]) => { if (!v) return; const i = document.createElement("i"); i.style.background = c; i.style.width = (v / hk * 100).toFixed(1) + "%"; hb.appendChild(i); });
    $("lgLow").textContent = T("Diz altı %" + Math.round(s.low / hk * 100)); $("lgMid").textContent = T("Diz–bel %" + Math.round(s.mid / hk * 100)); $("lgHigh").textContent = T("Bel üstü %" + Math.round(s.high / hk * 100));
    $("lgLow").hidden = !s.low; $("lgMid").hidden = !s.mid; $("lgHigh").hidden = !s.high;
  }
  const more = [];
  if (s.tempo) more.push(T("En iyi 10 sn: " + s.best10 + " dripling"));
  const rt = rhythmText(s.cv); if (rt) more.push(T("Ritim: " + rt));
  if (s.mode === "w30") more.push(T("Zayıf el " + s.weak + ", diğer el " + (s.n - s.weak)));
  const lv = levelText(s); if (lv) more.push(T(lv));
  if (s.lost > 3000 && s.n) more.push(T("Top " + Math.round(s.lost / 1000) + " saniye görünmedi; sayım eksik olabilir."));
  if (!s.n) more.push(T("Hiç dripling sayılmadı. Bütün vücudun ve top görünüyor mu? Telefon sabit mi?"));
  $("rMore").textContent = more.join(" · ");
  const rr = $("rRec"), what = s.mode === "free" ? "En iyi 10 sn: " : "";
  rr.hidden = !(rec && (rec.newBest || rec.best));
  if (rec && rec.newBest) { rr.textContent = T("Yeni rekor! " + what + rec.val); rr.style.color = ""; }
  else if (rec && rec.best) { rr.textContent = T("Rekorun: " + what + rec.best); rr.style.color = "var(--muted)"; }
  const ul = $("rCues"); ul.innerHTML = "";
  cuesFor(s).forEach((c) => { const li = document.createElement("li"); li.textContent = T(c); ul.appendChild(li); });
  $("btnDel").hidden = !rec; $("btnDel").disabled = false; $("btnDel").textContent = T("Bu seti sil");
}

// ---------- Kayıt ----------
const bestKey = (m) => (m === "free" ? "free10" : m);
function saveSet(s) {
  if (s.n < 10 && !(s.mode !== "free" && s.score > 0)) { lastSaved = null; return null; }
  const rec = { date: Date.now(), mode: s.mode, n: s.n, l: s.l, r: s.r, x: s.x, weak: s.weak, secs: s.secs, tempo: s.tempo ? Math.round(s.tempo * 10) / 10 : null, cv: s.cv !== null ? Math.round(s.cv * 100) / 100 : null, best10: s.best10, low: s.low, mid: s.mid, high: s.high, score: s.score, file: s.file ? 1 : 0 };
  const arr = loadJSON(KEY_SETS, []); arr.push(rec);
  const ok = saveJSON(KEY_SETS, arr.slice(-300));
  if (!ok) { banner("Bu tarayıcı kaydetmeye izin vermedi.", 3000); return null; }
  const bests = loadJSON(KEY_BEST, {}), k = bestKey(s.mode), val = s.mode === "free" ? s.best10 : s.score;
  const prev = bests[k] || 0, out = { date: rec.date, best: prev || null, newBest: false, val };
  if (val > prev && !s.file) { out.prevBest = prev; bests[k] = val; out.newBest = prev > 0; saveJSON(KEY_BEST, bests); }
  lastSaved = { date: rec.date, mode: s.mode, val, prevBest: prev };
  return out;
}
function deleteLast() {
  if (!lastSaved) return;
  const arr = loadJSON(KEY_SETS, []).filter((x) => x && x.date !== lastSaved.date);
  saveJSON(KEY_SETS, arr);
  const bests = loadJSON(KEY_BEST, {}), k = bestKey(lastSaved.mode);
  if (bests[k] === lastSaved.val && lastSaved.val > (lastSaved.prevBest || 0)) { if (lastSaved.prevBest) bests[k] = lastSaved.prevBest; else delete bests[k]; saveJSON(KEY_BEST, bests); }
  lastSaved = null;
  $("btnDel").textContent = T("Silindi."); $("btnDel").disabled = true; $("rRec").hidden = true;
  renderToday();
}
function locale() { return { tr: "tr-TR", en: "en-GB", de: "de-DE", fr: "fr-FR", ru: "ru-RU", ar: "ar", fa: "fa-IR", rw: "rw-RW" }[(window.STX && window.STX.lang) || "tr"] || "tr-TR"; }
function renderToday() {
  const arr = loadJSON(KEY_SETS, []), d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const today = arr.filter((x) => x && x.date >= d0.getTime());
  const tot = today.reduce((s, x) => s + (x.n || 0), 0);
  $("today").textContent = !today.length ? T("Henüz set yok.") :
    T(tot >= WORKOUT_DRIBBLES ? "Bugün " + today.length + " set, " + tot + " dripling. Günün antrenmanı sayıldı." : "Bugün " + today.length + " set, " + tot + " dripling. Günün antrenmanı için " + (WORKOUT_DRIBBLES - tot) + " dripling kaldı.");
  const ul = $("setList"); ul.innerHTML = "";
  const ML = { free: "Serbest", t30: "30 sn", x30: "Crossover", w30: "Zayıf el" };
  today.slice(-8).reverse().forEach((x) => {
    let tm = ""; try { tm = new Date(x.date).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }); } catch (e) {}
    const li = document.createElement("li");
    const lr = x.l + x.r ? " · " + T("Sol %" + Math.round(x.l / (x.l + x.r) * 100)) : "";
    li.textContent = tm + " · " + T(ML[x.mode] || "Serbest") + " · " + T(x.n + " dripling") + (x.mode === "x30" ? " · " + T(x.x + " crossover") : "") + lr + (x.tempo ? " · " + T(dec(x.tempo, 1) + "/sn") : "");
    ul.appendChild(li);
  });
  const b = loadJSON(KEY_BEST, {}), parts = [];
  if (b.t30) parts.push(T("30 sn: " + b.t30)); if (b.x30) parts.push(T("Crossover: " + b.x30)); if (b.w30) parts.push(T("Zayıf el: " + b.w30)); if (b.free10) parts.push(T("En iyi 10 sn: " + b.free10));
  $("bests").textContent = parts.length ? T("Rekorların") + ": " + parts.join(" · ") : "";
}

// ---------- Ses ----------
function speak(text, interrupt) {
  if (!opts.voice || !text || !("speechSynthesis" in window)) return;
  const lg = (window.STX && window.STX.lang) || "tr";
  const VOICE = { tr: "tr-TR", en: "en-US", de: "de-DE", fr: "fr-FR", ru: "ru-RU", ar: "ar-SA", fa: "fa-IR", rw: "rw-RW" };
  try { if (interrupt) speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(T(text)); u.lang = VOICE[lg] || "tr-TR"; u.rate = 1.1; speechSynthesis.speak(u); } catch (e) {}
}

// ---------- Çizim ----------
const BONES = [[11, 13], [13, 15], [12, 14], [14, 16], [11, 12], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
function draw(now, t) {
  ctx.setTransform(cs, 0, 0, cs, 0, 0);
  ctx.clearRect(0, 0, W(), H());
  const b = bodyAt(t), lw = Math.max(2, W() / 400);
  if (b && opts.lines) {
    const x0 = Math.max(0, b.box.x0), x1 = Math.min(W(), b.box.x1), fs = Math.max(12, W() / 60);
    ctx.setLineDash([10, 8]); ctx.lineWidth = lw;
    ctx.font = `600 ${fs}px Inter, system-ui, sans-serif`;
    [[b.hipY, "rgba(255,155,138,.75)", T("bel")], [b.kneeY, "rgba(123,216,143,.75)", T("diz")]].forEach(([y, c, lab]) => {
      ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      ctx.fillStyle = c;
      if (mirror) { ctx.save(); ctx.translate(x1 - 4, y - 4); ctx.scale(-1, 1); ctx.fillText(lab, 0, 0); ctx.restore(); }
      else ctx.fillText(lab, x0 + 4, y - 4);
    });
    ctx.setLineDash([]);
  }
  if (b && level < 2 && now - lastPoseWall < 400) {
    ctx.lineWidth = lw; ctx.strokeStyle = "rgba(243,244,246,.55)";
    for (const [a, c] of BONES) { if (!visp(b.P[a]) || !visp(b.P[c])) continue; ctx.beginPath(); ctx.moveTo(b.P[a].x, b.P[a].y); ctx.lineTo(b.P[c].x, b.P[c].y); ctx.stroke(); }
    const wk = weakSide() === "L" ? 15 : 16;
    [[15, "#FF8A3D"], [16, "#7CC4FF"]].forEach(([i, c]) => { if (!visp(b.P[i])) return; ctx.fillStyle = c; ctx.beginPath(); ctx.arc(b.P[i].x, b.P[i].y, Math.max(4, W() / 160) * (i === wk ? 1.3 : 1), 0, Math.PI * 2); ctx.fill(); });
  }
  // top izi (son 0,5 sn) ve top
  const tr = obs.filter((o) => t - o.t < 500);
  if (tr.length > 1) {
    ctx.strokeStyle = "rgba(140,255,180,.55)"; ctx.lineWidth = Math.max(2, W() / 300); ctx.lineJoin = "round"; ctx.beginPath();
    tr.forEach((o, i) => (i ? ctx.lineTo(o.x, o.y) : ctx.moveTo(o.x, o.y))); ctx.stroke();
  }
  const last = obs.length ? obs[obs.length - 1] : null;
  if (last && t - last.t < 200) { ctx.strokeStyle = "#7BFFB0"; ctx.lineWidth = Math.max(3, W() / 280); ctx.beginPath(); ctx.arc(last.x, last.y, last.r, 0, Math.PI * 2); ctx.stroke(); }
  // zemine vuruş halkaları: sol el turuncu, sağ el mavi
  const pn = performance.now();
  for (const p of pops) {
    const age = pn - p.at; if (age > 450) continue;
    const k = age / 450;
    ctx.strokeStyle = (p.hand === "L" ? "rgba(255,138,61," : p.hand === "R" ? "rgba(124,196,255," : "rgba(243,244,246,") + (1 - k).toFixed(2) + ")";
    ctx.lineWidth = Math.max(3, W() / 250); ctx.beginPath(); ctx.ellipse(p.x, p.y + p.r, p.r * (1 + 1.6 * k), p.r * (0.35 + 0.5 * k), 0, 0, Math.PI * 2); ctx.stroke();
  }
}

// ---------- Teşhis ve isteğe bağlı rapor ----------
function uaShort() {
  const u = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(u) ? "iOS " + (((u.match(/OS (\d+)[_.](\d+)/) || []).slice(1, 3)).join(".")) : /Android/.test(u) ? "Android " + ((u.match(/Android ([\d.]+)/) || [])[1] || "") : /Mac/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows" : /Linux/.test(u) ? "Linux" : "?";
  const br = /CriOS/.test(u) ? "Chrome" : /FxiOS/.test(u) ? "Firefox" : /EdgiOS|EdgA|Edg\//.test(u) ? "Edge" : /SamsungBrowser/.test(u) ? "Samsung" : /Instagram|FBAN|FBAV|WhatsApp|Snapchat|TikTok/.test(u) ? "uygulama içi" : /Chrome\//.test(u) ? "Chrome " + ((u.match(/Chrome\/(\d+)/) || [])[1] || "") : /Safari/.test(u) ? "Safari " + ((u.match(/Version\/(\d+(\.\d+)?)/) || [])[1] || "") : "?";
  return os + ", " + br;
}
function perfAvg() {
  const n = perfHist.length || 1, s = { fps: 0, cam: 0, drop: 0, main: 0 };
  for (const p of perfHist) { s.fps += p.fps; s.cam += p.cam; s.drop += p.drop; s.main += p.main; }
  return { fps: Math.round(s.fps / n), cam: Math.round(s.cam / n), drop: Math.round(s.drop / n), main: Math.round(s.main / n * 10) / 10, n: perfHist.length };
}
function diagLines() {
  const lines = [
    "Sürüm: " + VERSION,
    "Telefon: " + uaShort(),
    "Kamera: " + (stream ? `${camRes} @ ${camFps || "?"} → ${camReal} fps` : (vw ? `video ${vw}×${vh} → ${camReal} fps` : "–")),
    "İşlenen: " + `${fps} fps · −${dropPct}% · ${Math.round(mainMs)} ms`,
    "Modeller: " + `${modeText()} · ${msPose}/${msBall} ms · ${detRate}/s`,
    "Hızlı takip: " + (fastW ? `${fastMode} · ${fastRate} fps · ${Math.round(fastMs)} ms` : "yok"),
    "Top: " + `${obsRate}/s` + (expR() ? ` · r ${Math.round(expR())}` : ""),
    "Seviye: " + level + (levelLog.length ? " (" + levelLog.join("→") + ")" : "")
  ];
  if (workerErr || fastErr) lines.push("Sorun: " + [workerErr, fastErr].filter(Boolean).join(" | "));
  return lines.map((l) => T(l));
}
function renderDiag() { $("diag").replaceChildren(...diagLines().map((t) => { const d = document.createElement("div"); d.textContent = t; return d; })); }
function perfReport() {
  const a = perfAvg(), s = run && run.sum;
  return {
    v: VERSION, ua: navigator.userAgent.slice(0, 300), dev: uaShort(), cores: navigator.hardwareConcurrency || null, mem: navigator.deviceMemory || null,
    scr: [screen.width, screen.height, Math.round((window.devicePixelRatio || 1) * 100) / 100], lang: (window.STX && window.STX.lang) || "tr",
    src: stream ? "kamera" : "video", cam: { res: camRes, set: camFps, real: a.cam, now: camReal, facing },
    proc: { fps: a.fps, drop: a.drop, main: a.main, n: a.n, level, levels: levelLog.slice() },
    ml: { mode: detMode, info: wInfo.trim(), err: workerErr.slice(0, 300), pose: msPose, ball: msBall, rate: detRate },
    fast: { mode: fastMode, err: fastErr.slice(0, 120), rate: fastRate, ms: Math.round(fastMs * 10) / 10 },
    ball: { rate: obsRate, r: expR() ? Math.round(expR()) : null },
    set: s ? { mode: s.mode, n: s.n, secs: s.secs, lost: s.lost } : null
  };
}
async function sendPerf() {
  try {
    const r = await fetch(SB_URL + "/rest/v1/perf_reports", { method: "POST", headers: { apikey: SB_KEY, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ app: "surme", report: perfReport() }) });
    if (!r.ok) throw new Error(String(r.status));
    banner("Rapor gönderildi, teşekkürler!", 2500); return true;
  } catch (e) { banner("Gönderilemedi; internet bağlantını kontrol et.", 3000); return false; }
}
function flashBtn(b, text) { const old = b.textContent; b.textContent = T(text); b.disabled = true; setTimeout(() => { b.textContent = old; b.disabled = false; }, 2500); }

// ---------- Arayüz ----------
function openSheet(open) {
  $("sheet").hidden = !open; $("sheetBg").hidden = !open;
  if (open && vw) renderDiag();
  (open ? $("sheetClose") : $("btnSettings")).focus();
}
function pressSet(id, on) { $(id).setAttribute("aria-pressed", String(on)); }
function setHand(h) { hand = h; opts.hand = h; saveOpts(); pressSet("handL", h === "left"); pressSet("handR", h === "right"); $("modeInfo").textContent = T(modeInfo(opts.mode)); }
function setFpsChoice(n) {
  targetFps = n; try { localStorage.setItem("greenai.fps", String(n)); } catch (e) {}
  pressSet("fps30", n === 30); pressSet("fps60", n === 60);
  if (stream) setCamFps(n, false);
}
$("btnSettings").onclick = () => openSheet(true);
$("sheetClose").onclick = () => openSheet(false);
$("sheetBg").onclick = () => openSheet(false);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("sheet").hidden) openSheet(false); });
$("btnCam").onclick = () => { openSheet(false); startCamera(); };
$("emptyCam").onclick = () => startCamera();
$("emptyFile").onclick = () => $("file").click();
$("file").onchange = (e) => { const f = e.target.files && e.target.files[0]; if (f) { openSheet(false); startFile(f); } e.target.value = ""; };
$("btnFlip").onclick = () => { facing = facing === "environment" ? "user" : "environment"; opts.facing = facing; saveOpts(); startCamera(); };
$("fps30").onclick = () => setFpsChoice(30);
$("fps60").onclick = () => setFpsChoice(60);
$("handL").onclick = () => setHand("left");
$("handR").onclick = () => setHand("right");
$("btnVoice").onclick = () => { opts.voice = !opts.voice; saveOpts(); pressSet("btnVoice", opts.voice); if (!opts.voice) { try { speechSynthesis.cancel(); } catch (e) {} } else speak("Sesli sayım açık."); };
$("btnLines").onclick = () => { opts.lines = !opts.lines; saveOpts(); pressSet("btnLines", opts.lines); };
$("btnGo").onclick = goPressed;
$("btnAgain").onclick = () => { if (fileMode) { $("file").click(); return; } startRun(opts.mode, false); };
$("btnDel").onclick = deleteLast;
document.querySelectorAll(".modes button").forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
$("btnFs").onclick = async () => {
  const st = document.querySelector(".stage");
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (st.requestFullscreen) await st.requestFullscreen();
    else if (st.webkitRequestFullscreen) st.webkitRequestFullscreen();
  } catch (e) { setStatus("Tam ekran bu tarayıcıda açılamadı."); }
};
document.addEventListener("fullscreenchange", () => { $("btnFs").textContent = T(document.fullscreenElement ? "Tam ekrandan çık" : "Tam ekran"); });
$("btnDiagCopy").onclick = async () => {
  try { await navigator.clipboard.writeText(diagLines().join("\n") + "\n" + JSON.stringify(perfReport())); flashBtn($("btnDiagCopy"), "Kopyalandı"); }
  catch (e) { flashBtn($("btnDiagCopy"), "Kopyalanamadı"); }
};
$("btnDiagSend").onclick = async () => { $("btnDiagSend").disabled = true; const ok = await sendPerf(); flashBtn($("btnDiagSend"), ok ? "Gönderildi" : "Gönderilemedi"); };

pressSet("fps30", targetFps === 30); pressSet("fps60", targetFps === 60);
pressSet("handL", hand === "left"); pressSet("handR", hand === "right");
pressSet("btnVoice", opts.voice); pressSet("btnLines", opts.lines);
setMode(opts.mode);
renderToday();
showRunUi();
if (window.STX) window.STX.dom();
initFast();
initModels();
if (DBG.has("expose")) window.__drib = () => ({
  phase: run ? run.phase : "idle", mode: run ? run.mode : opts.mode, ev: run ? run.ev.map((e) => ({ t: Math.round(e.t), hand: e.hand, h: e.h, gap: e.gap, x: Math.round(e.x), y: Math.round(e.y) })) : [],
  sum: run && run.sum ? run.sum : null, score: run ? score(run) : 0, fps, camFps, camReal, level, fastMode, fastErr, detMode, workerErr, obsRate, idleB, lost: run ? run.lost : 0, r: expR(), haveBody: !!body,
  obs: DBG.has("obslog") ? obsLog.slice() : undefined
});
