// Green AI şut takibi: yapay zekâ modelleri bu ayrı iş parçacığında çalışır.
// Böylece ana ekran (kamera görüntüsü, top izi, iskelet) model beklerken donmaz.
// Ana sayfadan gelen her "job" bir kare (ImageBitmap) taşır; sonuçlar geri gönderilir.
let V = null, fileset = null, pose = null, ball = null;

async function make(Task, opts) {
  let last = null;
  for (const delegate of ["GPU", "CPU"]) {
    try { return await Task.createFromOptions(fileset, { ...opts, baseOptions: { ...opts.baseOptions, delegate } }); }
    catch (e) { last = e; }
  }
  throw last;
}
const poseOpts = (url) => ({ baseOptions: { modelAssetPath: url }, runningMode: "VIDEO", numPoses: 1, minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });

async function init(m) {
  try {
    try { V = await import(m.mp); } catch (e) { V = await import(m.mp + "/vision_bundle.mjs"); }
    fileset = await V.FilesetResolver.forVisionTasks(m.wasm);
    pose = await make(V.PoseLandmarker, poseOpts(m.pose));
    for (const url of m.balls) {
      try { ball = await make(V.ObjectDetector, { baseOptions: { modelAssetPath: url }, runningMode: "IMAGE", scoreThreshold: 0.2, maxResults: 4, categoryAllowlist: ["sports ball"] }); break; }
      catch (e) { ball = null; }
    }
    self.postMessage({ type: "ready", ball: !!ball });
  } catch (e) {
    self.postMessage({ type: "fail", err: String((e && e.message) || e) });
  }
}

function job(m) {
  const out = { type: "res", id: m.id, t: m.t, rect: m.rect || null };
  try {
    if (m.poseImg && pose) {
      const t0 = performance.now();
      const r = pose.detectForVideo(m.poseImg, m.ts);
      const lm = r.landmarks && r.landmarks[0];
      out.lm = lm ? lm.map((p) => ({ x: p.x, y: p.y, visibility: p.visibility })) : null;
      out.msPose = performance.now() - t0;
    }
    if (m.ballImg && ball) {
      const t1 = performance.now();
      const r = ball.detect(m.ballImg);
      out.dets = (r.detections || []).map((d) => ({ x: d.boundingBox.originX, y: d.boundingBox.originY, w: d.boundingBox.width, h: d.boundingBox.height, s: d.categories[0].score }));
      out.iw = m.ballImg.width; out.ih = m.ballImg.height;
      out.msBall = performance.now() - t1;
    }
  } catch (e) { out.err = String((e && e.message) || e); }
  try { if (m.poseImg) m.poseImg.close(); } catch (e) {}
  try { if (m.ballImg) m.ballImg.close(); } catch (e) {}
  self.postMessage(out);
}

async function switchPose(url) {
  try { const p = await make(V.PoseLandmarker, poseOpts(url)); if (pose) pose.close(); pose = p; self.postMessage({ type: "pose", ok: true }); }
  catch (e) { self.postMessage({ type: "pose", ok: false }); }
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "init") init(m);
  else if (m.type === "job") job(m);
  else if (m.type === "pose") switchPose(m.url);
};
