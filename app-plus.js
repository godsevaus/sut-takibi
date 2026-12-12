// Green AI ek paket 3: antrenman sayacı, set arası mola sayacı, "geri al", kişisel rekorlar, haftalık hedef.
// app-extra.js'den sonra, app-main.js'den önce yüklenir. app-main.js içindeki renderVals bunu gaPlus(...) ile çağırır.

// ---------- Antrenman sayacı ----------
function woElapsed(s) {
  if (s.woDay !== todayStr()) { return 0; }
  return Math.max(0, (s.woAcc || 0) + (s.woStart ? Date.now() - s.woStart : 0));
}
// Sayaçla 5 dakikadan uzun çalışıldıysa gerçek süre, yoksa planlanan süre kaydedilir
function woMinutes(s, planned) {
  var m = Math.round(woElapsed(s) / 60000);
  return m >= 5 ? Math.min(m, 240) : planned;
}
function fmtClock(ms) {
  var t = Math.floor(Math.max(0, ms) / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
}
var __plusTick = null;
function plusTicker(self, on) {
  if (on && !__plusTick) { __plusTick = setInterval(function () { self.setState({ now: Date.now() }); }, 1000); }
  if (!on && __plusTick) { clearInterval(__plusTick); __plusTick = null; }
}

// ---------- Geri al ----------
var UNDO_KEYS = ['woAcc', 'woStart', 'streak', 'lastDone', 'covered', 'restUsed', 'restDays', 'hist', 'wk', 'totalWorkouts', 'totalPoints', 'q', 'bestStreak'];
function undoSnap(s) {
  var u = { day: todayStr(), seen: s.sessionsSeen || 0 };
  UNDO_KEYS.forEach(function (k) { u[k] = s[k] === undefined ? null : JSON.parse(JSON.stringify(s[k])); });
  return u;
}

// ---------- Kişisel rekorlar ----------
function bestWeekMinutes(s) {
  var best = (s.wk && s.wk.minutes) || 0, by = {};
  Object.keys(s.hist || {}).forEach(function (d) { var w = weekOfDay(d); by[w] = (by[w] || 0) + (s.hist[d] || 0); });
  Object.keys(by).forEach(function (w) { if (by[w] > best) { best = by[w]; } });
  return best;
}

function gaPlus(self, s, out, c) {
  var L = c.L;
  var today = todayStr();

  // Sayaç
  var el = woElapsed(s), running = !!s.woStart && s.woDay === today;
  var restMs = s.restEnd ? s.restEnd - Date.now() : 0;
  if (s.restEnd && restMs <= 0) {
    setTimeout(function () {
      var r = self.state.restEnd;
      if (r && r <= Date.now()) {
        try { if (navigator.vibrate) { navigator.vibrate([250, 120, 250]); } } catch (e) {}
        self.setState({ restEnd: 0, restDone: true });
      }
    }, 0);
  }
  plusTicker(self, (c.tab === 'train' && running) || restMs > 0);
  out.p = {
    title: L('Antrenman sayacı', 'Workout timer'),
    clock: fmtClock(el),
    running: running, notRunning: !running, hasTime: el > 0,
    sub: running
      ? L('Süre işliyor. Bitirince "Antrenmanı tamamladım"a bas; gerçek süren kaydedilir.', 'The clock is running. When you finish, tap "I finished the workout" and your real time is saved.')
      : (el > 0 ? L('Duraklatıldı. Devam etmek için tekrar başlat.', 'Paused. Tap start again to continue.')
        : L('Başlatırsan süren tutulur; 5 dakikadan uzun antrenmanlarda tahmini süre yerine gerçek süren kaydedilir.', 'Start it to time your session; if you train longer than 5 minutes, your real time is saved instead of the estimate.')),
    startLbl: el > 0 ? L('Devam et', 'Resume') : L('Başlat', 'Start'),
    pauseLbl: L('Duraklat', 'Pause'), resetLbl: L('Sıfırla', 'Reset'),
    restTitle: L('Set arası mola', 'Rest between sets'),
    restActive: restMs > 0, restIdle: !(restMs > 0),
    restClock: fmtClock(restMs + 999),
    restDone: !!s.restDone && !(restMs > 0),
    restDoneText: L('Mola bitti, sıradaki sete geç!', 'Rest is over, start the next set!'),
    restCancel: L('İptal', 'Cancel'),
    rests: [30, 60, 90].map(function (n) {
      return { label: n + L(' sn', ' s'), aria: L(n + ' saniyelik mola başlat', 'Start a ' + n + '-second rest'), pick: function () { self.setState({ restEnd: Date.now() + n * 1000, restDone: false }); } };
    })
  };
  out.woStart = function () { var p = { woStart: Date.now(), woDay: today }; if (self.state.woDay !== today) { p.woAcc = 0; } self.setState(p); };
  out.woPause = function () { self.setState({ woAcc: woElapsed(self.state), woStart: 0 }); };
  out.woReset = function () { self.setState({ woAcc: 0, woStart: 0, woDay: today }); };
  out.restCancelFn = function () { self.setState({ restEnd: 0, restDone: false }); };

  // Geri al (sadece aynı gün, kamerayla doğrulanmamışsa)
  var u = s.undo;
  out.canUndo = !!(s.doneToday && !s.verifiedToday && u && u.day === today && (u.seen || 0) === (s.sessionsSeen || 0));
  out.undoLbl = L('Yanlışlıkla mı bastın? Geri al', 'Tapped by mistake? Undo');
  out.undoDone = function () {
    var cur = self.state, uu = cur.undo;
    if (!uu || uu.day !== todayStr() || !cur.doneToday || cur.verifiedToday || (uu.seen || 0) !== (cur.sessionsSeen || 0)) { return; }
    var p = { doneToday: false, undo: null };
    UNDO_KEYS.forEach(function (k) { p[k] = uu[k] === null ? undefined : uu[k]; });
    self.setState(p);
  };

  // Klan bilgisi internetten alınamadıysa "klan kur / katıl" yerine hata ve tekrar dene göster
  if (out.c2) {
    var netErr = !!s.clanNetErr && !s.clan && s.sbOk === true;
    out.c2.netErr = netErr;
    if (netErr) { out.c2.none = false; out.c2.loading = false; }
    out.c2.netErrText = L('Klan bilgisi alınamadı. İnternetini kontrol edip tekrar dene.', 'Could not load your clan. Check your internet and try again.');
    out.c2.retryLbl = L('Tekrar dene', 'Try again');
    out.clanRetry = function () { self.setState({ clanLoaded: false, clanNetErr: false }); setTimeout(function () { clanRefresh(self, true); }, 0); };
  }

  // Haftalık hedef
  var freq = c.freq || 0, wo = (s.wk && s.wk.workouts) || 0;
  out.goalMet = freq > 0 && wo >= freq;
  out.goalMetText = wo > freq
    ? L('Haftalık hedefini aştın: ' + wo + ' antrenman. Harika gidiyorsun!', 'You beat your weekly goal: ' + wo + ' workouts. Great job!')
    : L('Haftalık hedefine ulaştın! Bu haftaki ekstra antrenmanlar bonus.', 'You reached your weekly goal! Any extra workouts this week are a bonus.');

  // Kişisel rekorlar
  if ((s.streak || 0) > (s.bestStreak || 0)) {
    setTimeout(function () { var st = self.state; if ((st.streak || 0) > (st.bestStreak || 0)) { self.setState({ bestStreak: st.streak }); } }, 0);
  }
  var bestStreak = Math.max(s.bestStreak || 0, s.streak || 0);
  var ftBest = (s.ftHist || []).reduce(function (m, x) { return Math.max(m, x.n); }, s.ft === null || s.ft === undefined ? -1 : s.ft);
  var bw = bestWeekMinutes(s);
  out.recTitle = L('Rekorların', 'Your records');
  out.records = [
    { label: L('En uzun seri', 'Longest streak'), value: String(bestStreak), note: L('gün', 'days') },
    { label: L('En iyi serbest atış', 'Best free-throw test'), value: ftBest < 0 ? '–' : ftBest + ' / 10', note: ftBest < 0 ? L('test yapılmadı', 'no test yet') : L('10 atışta', 'out of 10') },
    { label: L('En çok çalışılan hafta', 'Biggest training week'), value: bw + L(' dk', ' min'), note: L('bir haftada', 'in one week') },
    { label: L('Toplam antrenman', 'Total workouts'), value: String(s.totalWorkouts || 0), note: L('başından beri', 'since you started') }
  ];

  // Top sürme takibi (surme.html): antrenman kartı, istatistik, rekorlar
  var wk = s.wk || {}, db = s.dribBest || {}, pc = function (v) { return c.en ? v + '%' : '%' + v; };
  if (out.a) {
    out.a.dribTitle = L('Top sürme takibi', 'Dribble tracking');
    out.a.questNote = L('Kamerayla yapılan görevler şut ve top sürme takibinden kendiliğinden işlenir. Süre dolunca görevler yenilenir; tamamlayıp almayı unuttuğun ödül seviye puanına eklenir.', 'Camera missions update by themselves from shot and dribble tracking. Missions refresh when the timer runs out; a finished reward you forgot to claim is added to your level points.');
  }
  out.dribSub = wk.drib
    ? L('Bu hafta ' + wk.drib + ' dripling. Sağ ve sol el, crossover ve yükseklik ölçülür.', 'This week ' + wk.drib + ' dribbles. Left and right hand, crossovers and height are measured.')
    : L('Kamerayla driplinglerini say: sağ ve sol el, crossover, yükseklik ve tempo. Günde 300 dripling, günün antrenmanı sayılır.', 'Count your dribbles on camera: left and right hand, crossovers, height and tempo. 300 dribbles in a day count as your workout.');
  if ((s.dribTotal || 0) > 0) { out.statsEmpty = false; }
  // Alt menü: uzun etiketler (dile göre) biraz küçülür, iki kelimelik uzun etiket iki satıra iner; kesilmez
  if (out.tabs) {
    out.tabs.forEach(function (tb) {
      var lab = window.__tx ? window.__tx(tb.label) : tb.label, n = (lab || '').length;
      tb.fs = n >= 9 ? '10px' : '11px';
      tb.ws = n > 9 && /\s/.test(lab) ? 'normal' : 'nowrap';
    });
  }
  // kamerayla doğrulanan antrenman şut ya da top sürme takibinden gelebilir
  if (s.doneToday && s.verifiedToday) { out.todayButton = L('Bugün tamamlandı · kamerayla', 'Done for today · tracked'); }
  if (out.stats && out.stats.length) {
    out.stats.splice(6, 0,
      { label: L('Dripling', 'Dribbles'), value: String(wk.drib || 0), note: s.dribTotal ? L('bu hafta · toplam ' + s.dribTotal, 'this week · ' + s.dribTotal + ' total') : L('top sürme takibiyle dolar', 'fills in with dribble tracking') },
      { label: L('Zayıf el', 'Weak hand'), value: wk.dribLR ? pc(Math.round((wk.dribWeak || 0) / wk.dribLR * 100)) : '–', note: L('bu haftaki driplinglerin', 'of your dribbles this week') });
  }
  out.records.push(
    { label: L('30 sn dripling', '30 s dribbles'), value: db.t30 ? String(db.t30) : '–', note: db.t30 ? L('en iyi', 'best') : L('test yapılmadı', 'no test yet') },
    { label: L('30 sn crossover', '30 s crossovers'), value: db.x30 ? String(db.x30) : '–', note: db.x30 ? L('orta 45–55, ileri 65+', 'intermediate 45–55, advanced 65+') : L('test yapılmadı', 'no test yet') });

  // Gizlilik ve hesap silme (Profil sekmesi)
  var online = s.sbOk === true;
  out.dl = {
    title: L('Gizlilik ve hesabın', 'Privacy and your account'),
    privLink: L('Gizlilik sayfasını oku', 'Read the privacy page'),
    privNote: L('Hangi bilgilerin saklandığını ve kimlerin görebildiğini buradan okuyabilirsin.', 'See what is stored and who can see it.'),
    canDelete: online && !s.delStep,
    confirm: online && !!s.delStep,
    needLogin: !online && !!s.email,
    noAccount: !online && !s.email,
    deleteBtn: L('Hesabımı sil', 'Delete my account'),
    warnTitle: L('Hesabın kalıcı olarak silinsin mi?', 'Delete your account for good?'),
    warnBody: L('E-postan, takma adın, cevapların, ilerlemen, puanların, klan üyeliğin ve klan mesajların sunucudan silinir. Bu cihazdaki kayıt da temizlenir. Bu işlem geri alınamaz. Klanın kurucusuysan klan başka bir üyeye geçer.', 'Your email, nickname, answers, progress, points, clan membership and clan messages are deleted from the server. The data on this device is cleared too. This cannot be undone. If you founded a clan, it passes to another member.'),
    yesBtn: s.delBusy ? L('Siliniyor…', 'Deleting…') : L('Evet, kalıcı olarak sil', 'Yes, delete for good'),
    noBtn: L('Vazgeç', 'Cancel'),
    loginText: L('Hesabını silmek için önce e-postanla tekrar giriş yap.', 'To delete your account, sign in with your email again first.'),
    loginBtn: L('Giriş yap', 'Sign in'),
    noAccountText: L('Sunucuda hesabın yok; verilerin sadece bu cihazda. Hepsini silmek için yukarıdaki "Her şeyi sıfırla ve baştan başla" düğmesini kullan.', 'You have no account on the server; your data is only on this device. To delete it all, use "Reset everything and start over" above.'),
    err: s.delErr || ''
  };
  out.delAsk = function () { self.setState({ delStep: 1, delErr: '' }); };
  out.delCancel = function () { if (!self.state.delBusy) { self.setState({ delStep: 0, delErr: '' }); } };
  out.delConfirm = function () {
    if (self.state.delBusy) { return; }
    self.setState({ delBusy: true, delErr: '' });
    sb().then(function (cl) {
      return cl.rpc('delete_my_account').then(function (r) {
        if (r.error) { throw r.error; }
        try { if (typeof pushDisable === 'function') { pushDisable().catch(function () {}); } } catch (e) {}
        return cl.auth.signOut({ scope: 'local' }).catch(function () {});
      });
    }).then(function () {
      if (self.pushT) { clearTimeout(self.pushT); self.pushT = null; }
      self.lastSig = null;
      try { clanUnsub(self); } catch (e) {}
      try {
        var ls = window.localStorage, drop = [];
        for (var i = 0; i < ls.length; i++) { var k = ls.key(i); if (k === STORE_KEY || /^greenai\./.test(k) || /^sb-.*-auth-token/.test(k)) { drop.push(k); } }
        drop.forEach(function (k) { ls.removeItem(k); });
      } catch (e) {}
      var fresh = self.freshState();
      fresh.lang = self.state.lang;
      qEnsure(fresh);
      self.setState(fresh);
      var t = document.getElementById('gaToast');
      if (t) {
        t.textContent = (window.__tx || String)(L('Hesabın ve tüm verilerin silindi.', 'Your account and all your data were deleted.'));
        t.style.background = '#1E2A20'; t.style.borderColor = '#7BD88F'; t.style.display = 'block';
        setTimeout(function () { t.style.display = 'none'; t.style.background = '#2A1A18'; t.style.borderColor = '#FF9B8A'; }, 6000);
      }
    }).catch(function (e) {
      console.warn('Green AI delete', e);
      self.setState({ delBusy: false, delErr: L('Hesap silinemedi. İnternetini kontrol edip tekrar dene.', 'Could not delete the account. Check your internet and try again.') });
    });
  };
}

// Bu paketin çevirileri: her satır [İngilizce, de, fr, ru, ar, fa, rw]. Dil dosyası yüklendikten sonra sözlüğe eklenir.
var GA_LP = ['de', 'fr', 'ru', 'ar', 'fa', 'rw'];
var GA_ROWS_P = [
  ["Privacy and your account", "Datenschutz und dein Konto", "Confidentialité et ton compte", "Конфиденциальность и твой аккаунт", "الخصوصية وحسابك", "حریم خصوصی و حساب تو", "Ibanga na konti yawe"],
  ["Read the privacy page", "Datenschutzseite lesen", "Lire la page de confidentialité", "Прочитать страницу о конфиденциальности", "اقرأ صفحة الخصوصية", "صفحهٔ حریم خصوصی را بخوان", "Soma paji y'ibanga"],
  ["See what is stored and who can see it.", "Sieh nach, was gespeichert wird und wer es sehen kann.", "Découvre ce qui est enregistré et qui peut le voir.", "Узнай, что хранится и кто это видит.", "اطّلع على ما يُحفَظ ومن يمكنه رؤيته.", "ببین چه چیزهایی ذخیره می‌شود و چه کسی می‌تواند آن‌ها را ببیند.", "Reba ibibikwa n'ababibona."],
  ["Delete my account", "Mein Konto löschen", "Supprimer mon compte", "Удалить мой аккаунт", "احذف حسابي", "حسابم را حذف کن", "Siba konti yanjye"],
  ["Delete your account for good?", "Konto endgültig löschen?", "Supprimer ton compte définitivement ?", "Удалить аккаунт навсегда?", "هل تريد حذف حسابك نهائيًا؟", "حسابت برای همیشه حذف شود؟", "Urashaka gusiba konti yawe burundu?"],
  ["Your email, nickname, answers, progress, points, clan membership and clan messages are deleted from the server. The data on this device is cleared too. This cannot be undone. If you founded a clan, it passes to another member.", "Deine E-Mail, dein Spitzname, deine Antworten, dein Fortschritt, deine Punkte, deine Clan-Mitgliedschaft und deine Clan-Nachrichten werden vom Server gelöscht. Auch die Daten auf diesem Gerät werden entfernt. Das kann nicht rückgängig gemacht werden. Wenn du einen Clan gegründet hast, geht er an ein anderes Mitglied.", "Ton e-mail, ton pseudo, tes réponses, ta progression, tes points, ton appartenance au clan et tes messages de clan sont supprimés du serveur. Les données sur cet appareil sont aussi effacées. C'est irréversible. Si tu as fondé un clan, il passe à un autre membre.", "Твоя почта, ник, ответы, прогресс, очки, членство в клане и сообщения в клане удаляются с сервера. Данные на этом устройстве тоже стираются. Это нельзя отменить. Если ты основал клан, он перейдёт другому участнику.", "يُحذف من الخادم بريدك الإلكتروني واسمك المستعار وإجاباتك وتقدّمك ونقاطك وعضويتك في العشيرة ورسائلك فيها. وتُمسح البيانات على هذا الجهاز أيضًا. لا يمكن التراجع عن ذلك. إذا كنت مؤسس عشيرة فستنتقل إلى عضو آخر.", "ایمیل، نام مستعار، پاسخ‌ها، پیشرفت، امتیازها، عضویت در کلن و پیام‌های کلنت از سرور حذف می‌شود. داده‌های این دستگاه هم پاک می‌شود. این کار برگشت‌پذیر نیست. اگر بنیان‌گذار کلن باشی، کلن به عضو دیگری می‌رسد.", "Imeyili yawe, izina ry'irihimbano, ibisubizo, aho ugeze, amanota, kuba umunyamuryango w'itsinda n'ubutumwa bwawe mu itsinda bisibwa kuri seriveri. Ibiri kuri iki gikoresho na byo birasibwa. Ntibishobora gusubizwa. Niba ari wowe washinze itsinda, rihabwa undi munyamuryango."],
  ["Deleting…", "Wird gelöscht…", "Suppression…", "Удаление…", "جارٍ الحذف…", "در حال حذف…", "Birasibwa…"],
  ["Yes, delete for good", "Ja, endgültig löschen", "Oui, supprimer définitivement", "Да, удалить навсегда", "نعم، احذف نهائيًا", "بله، برای همیشه حذف کن", "Yego, siba burundu"],
  ["To delete your account, sign in with your email again first.", "Um dein Konto zu löschen, melde dich zuerst wieder mit deiner E-Mail an.", "Pour supprimer ton compte, reconnecte-toi d'abord avec ton e-mail.", "Чтобы удалить аккаунт, сначала снова войди по почте.", "لحذف حسابك، سجّل الدخول ببريدك الإلكتروني مجددًا أولًا.", "برای حذف حساب، اول دوباره با ایمیلت وارد شو.", "Kugira ngo usibe konti yawe, banza wongere winjire ukoresheje imeyili yawe."],
  ["You have no account on the server; your data is only on this device. To delete it all, use \"Reset everything and start over\" above.", "Du hast kein Konto auf dem Server; deine Daten sind nur auf diesem Gerät. Um alles zu löschen, nutze oben „Alles zurücksetzen und neu anfangen“.", "Tu n'as pas de compte sur le serveur ; tes données sont seulement sur cet appareil. Pour tout supprimer, utilise « Tout réinitialiser et recommencer » plus haut.", "У тебя нет аккаунта на сервере; данные хранятся только на этом устройстве. Чтобы удалить всё, нажми выше «Сбросить всё и начать заново».", "ليس لديك حساب على الخادم؛ بياناتك موجودة على هذا الجهاز فقط. لحذفها كلها، استخدم «أعد ضبط كل شيء وابدأ من جديد» في الأعلى.", "در سرور حسابی نداری؛ داده‌هایت فقط روی این دستگاه است. برای پاک کردن همه، از «همه‌چیز را پاک کن و از نو شروع کن» در بالا استفاده کن.", "Nta konti ufite kuri seriveri; amakuru yawe ari kuri iki gikoresho gusa. Kugira ngo uyasibe yose, koresha \"Siba byose utangire bushya\" hejuru."],
  ["Could not delete the account. Check your internet and try again.", "Konto konnte nicht gelöscht werden. Prüfe dein Internet und versuch es erneut.", "Impossible de supprimer le compte. Vérifie ta connexion et réessaie.", "Не удалось удалить аккаунт. Проверь интернет и попробуй снова.", "تعذّر حذف الحساب. تحقّق من الإنترنت وحاول مجددًا.", "حساب حذف نشد. اینترنتت را بررسی کن و دوباره امتحان کن.", "Ntitwabashije gusiba konti. Reba interineti wongere ugerageze."],
  ["Your account and all your data were deleted.", "Dein Konto und alle deine Daten wurden gelöscht.", "Ton compte et toutes tes données ont été supprimés.", "Твой аккаунт и все данные удалены.", "تم حذف حسابك وكل بياناتك.", "حساب و همهٔ داده‌هایت حذف شد.", "Konti yawe n'amakuru yawe yose byasibwe."],
  ["Privacy page", "Datenschutz", "Confidentialité", "Конфиденциальность", "صفحة الخصوصية", "صفحهٔ حریم خصوصی", "Paji y'ibanga"],
  ["Dribble tracking", "Dribbel-Tracking", "Suivi du dribble", "Отслеживание дриблинга", "تتبّع المراوغة", "ردیابی دریبل", "Gukurikirana gutembereza umupira"],
  ["Camera missions update by themselves from shot and dribble tracking. Missions refresh when the timer runs out; a finished reward you forgot to claim is added to your level points.", "Kamera-Missionen aktualisieren sich selbst über das Wurf- und Dribbel-Tracking. Wenn die Zeit abläuft, werden die Missionen erneuert; eine erledigte, aber nicht abgeholte Belohnung wird deinen Levelpunkten gutgeschrieben.", "Les missions caméra se mettent à jour toutes seules grâce au suivi des tirs et du dribble. Quand le temps est écoulé, les missions sont renouvelées ; une récompense terminée mais non réclamée est ajoutée à tes points de niveau.", "Задания с камерой обновляются сами по отслеживанию бросков и дриблинга. Когда время выходит, задания обновляются; выполненная, но не полученная награда добавляется к очкам уровня.", "تتحدّث مهام الكاميرا تلقائيًا من تتبّع الرميات والمراوغة. عند انتهاء الوقت تتجدّد المهام، وتُضاف المكافأة المكتملة التي نسيت استلامها إلى نقاط مستواك.", "مأموریت‌های دوربین خودشان از ردیابی شوت و دریبل به‌روز می‌شوند. وقتی زمان تمام شود مأموریت‌ها عوض می‌شوند؛ جایزهٔ کامل‌شده‌ای که نگرفته باشی به امتیاز سطحت اضافه می‌شود.", "Inshingano za kamera zivugururwa ubwazo binyuze mu gukurikirana gutera no gutembereza umupira. Igihe kirangiye inshingano zirahinduka; igihembo warangije ukibagirwa kugifata cyongerwa ku manota y'urwego rwawe."],
  ["This week {0} dribbles. Left and right hand, crossovers and height are measured.", "Diese Woche {0} Dribblings. Linke und rechte Hand, Crossover und Höhe werden gemessen.", "Cette semaine {0} dribbles. Main gauche et droite, crossovers et hauteur sont mesurés.", "На этой неделе ударов: {0}. Измеряются левая и правая рука, кроссоверы и высота.", "هذا الأسبوع {0} مراوغة. تُقاس اليد اليسرى واليمنى والمراوغة العرضية والارتفاع.", "این هفته {0} دریبل. دست چپ و راست، کراس‌اوور و ارتفاع اندازه گرفته می‌شود.", "Iki cyumweru inshuro {0}. Ukuboko kw'ibumoso n'ukw'iburyo, crossover n'uburebure birapimwa."],
  ["Count your dribbles on camera: left and right hand, crossovers, height and tempo. {0} dribbles in a day count as your workout.", "Zähl deine Dribblings mit der Kamera: linke und rechte Hand, Crossover, Höhe und Tempo. {0} Dribblings an einem Tag zählen als dein Training.", "Compte tes dribbles avec la caméra : main gauche et droite, crossovers, hauteur et tempo. {0} dribbles dans la journée comptent comme ton entraînement.", "Считай дриблинг камерой: левая и правая рука, кроссоверы, высота и темп. {0} ударов за день засчитываются как тренировка.", "عُدّ مراوغاتك بالكاميرا: اليد اليسرى واليمنى، المراوغة العرضية، الارتفاع والإيقاع. تُحسب {0} مراوغة في اليوم تمرينك.", "دریبل‌هایت را با دوربین بشمار: دست چپ و راست، کراس‌اوور، ارتفاع و سرعت. {0} دریبل در روز، تمرین آن روز حساب می‌شود.", "Bara inshuro utembereza umupira ukoresheje kamera: ukuboko kw'ibumoso n'ukw'iburyo, crossover, uburebure n'umuvuduko. Inshuro {0} ku munsi zibarwa nk'imyitozo yawe."],
  ["Dribbles", "Dribblings", "Dribbles", "Дриблинг", "المراوغات", "دریبل‌ها", "Gutembereza"],
  ["fills in with dribble tracking", "füllt sich mit dem Dribbel-Tracking", "se remplit avec le suivi du dribble", "заполняется отслеживанием дриблинга", "يمتلئ مع تتبّع المراوغة", "با ردیابی دریبل پر می‌شود", "byuzuzwa no gukurikirana gutembereza"],
  ["Weak hand", "Schwache Hand", "Main faible", "Слабая рука", "اليد الضعيفة", "دست ضعیف", "Ukuboko kudakomeye"],
  ["of your dribbles this week", "deiner Dribblings diese Woche", "de tes dribbles cette semaine", "твоего дриблинга на этой неделе", "من مراوغاتك هذا الأسبوع", "از دریبل‌های این هفته", "by'inshuro zawe z'iki cyumweru"],
  ["{0} s dribbles", "{0} s Dribblings", "{0} s de dribbles", "Дриблинг за {0} с", "مراوغات {0} ث", "دریبل {0} ثانیه", "Gutembereza amasegonda {0}"],
  ["{0} s crossovers", "{0} s Crossover", "{0} s de crossovers", "Кроссоверы за {0} с", "مراوغات عرضية {0} ث", "کراس‌اوور {0} ثانیه", "Crossover amasegonda {0}"],
  ["best", "Bestwert", "meilleur", "лучший", "الأفضل", "بهترین", "byiza kurusha"],
  ["intermediate {0}–{1}, advanced {2}+", "mittel {0}–{1}, fortgeschritten {2}+", "intermédiaire {0}–{1}, avancé {2}+", "средний {0}–{1}, продвинутый {2}+", "متوسط {0}–{1}، متقدم {2}+", "متوسط {0}–{1}، پیشرفته {2}+", "hagati {0}–{1}, hejuru {2}+"],
  ["Do {0} dribbles on camera", "Mach {0} Dribblings vor der Kamera", "Fais {0} dribbles devant la caméra", "Сделай {0} ударов мяча на камеру", "نفّذ {0} مراوغة أمام الكاميرا", "{0} دریبل جلوی دوربین بزن", "Tembereza umupira inshuro {0} imbere ya kamera"],
  ["Do {0} crossovers on camera", "Mach {0} Crossover vor der Kamera", "Fais {0} crossovers devant la caméra", "Сделай {0} кроссоверов на камеру", "نفّذ {0} مراوغة عرضية أمام الكاميرا", "{0} کراس‌اوور جلوی دوربین بزن", "Kora crossover {0} imbere ya kamera"],
  ["Do {0} weak-hand dribbles on camera", "Mach {0} Dribblings mit der schwachen Hand vor der Kamera", "Fais {0} dribbles de la main faible devant la caméra", "Сделай {0} ударов слабой рукой на камеру", "نفّذ {0} مراوغة باليد الضعيفة أمام الكاميرا", "{0} دریبل با دست ضعیف جلوی دوربین بزن", "Tembereza umupira inshuro {0} n'ukuboko kudakomeye imbere ya kamera"],
  ["Score {0} in the {1}-second crossover test", "Schaff {0} im {1}-Sekunden-Crossover-Test", "Fais {0} au test de crossover de {1} secondes", "Набери {0} в тесте кроссовера за {1} секунд", "سجّل {0} في اختبار المراوغة العرضية لمدة {1} ثانية", "در آزمون کراس‌اوور {1} ثانیه‌ای به {0} برس", "Gera kuri {0} mu isuzuma rya crossover ry'amasegonda {1}"],
  ["refreshes in {0} days", "erneuert in {0} Tagen", "renouvelé dans {0} jours", "обновится через {0} дн.", "يتجدد بعد {0} يوم", "تا {0} روز دیگر نو می‌شود", "bizavugururwa mu minsi {0}"],
  ["refreshes in {0} days {1} hours", "erneuert in {0} T. {1} Std.", "renouvelé dans {0} j {1} h", "обновится через {0} д {1} ч", "يتجدد بعد {0} يوم و{1} ساعة", "تا {0} روز و {1} ساعت دیگر نو می‌شود", "bizavugururwa mu minsi {0} n'amasaha {1}"],
  ["refreshes in {0} hours {1} minutes", "erneuert in {0} Std. {1} Min.", "renouvelé dans {0} h {1} min", "обновится через {0} ч {1} мин", "يتجدد بعد {0} ساعة و{1} دقيقة", "تا {0} ساعت و {1} دقیقه دیگر نو می‌شود", "bizavugururwa mu masaha {0} n'iminota {1}"],
  ["refreshes in {0} hours", "erneuert in {0} Std.", "renouvelé dans {0} h", "обновится через {0} ч", "يتجدد بعد {0} ساعة", "تا {0} ساعت دیگر نو می‌شود", "bizavugururwa mu masaha {0}"],
  ["refreshes in {0} minutes", "erneuert in {0} Min.", "renouvelé dans {0} min", "обновится через {0} мин", "يتجدد بعد {0} دقيقة", "تا {0} دقیقه دیگر نو می‌شود", "bizavugururwa mu minota {0}"],
  ["{0} ready to claim", "{0} bereit zum Abholen", "{0} à réclamer", "можно забрать: {0}", "{0} جاهزة للاستلام", "{0} آماده دریافت", "{0} biteguye gufatwa"],
  ["Training", null, "Séances", "Занятия", null, null, null],
  ["Profile", null, null, null, null, null, "Konti"],
  ["Daily", null, "Jour", "День", null, null, null],
  ["Weekly", null, "Semaine", "Неделя", null, null, null],
  ["Monthly", null, "Mois", "Месяц", null, null, null]
];
function plusI18n(lang) {
  var i = GA_LP.indexOf(lang), D = window.GA_I18N && window.GA_I18N[lang];
  if (i < 0 || !D || D['\u0000plus']) { return; }
  GA_ROWS_P.forEach(function (r) { if (r[i + 1] != null) { D[r[0]] = r[i + 1]; } });
  D['\u0000plus'] = true;
}

// Giriş ekranındaki "Gizlilik sayfası" bağlantısı: app-main.js'e dokunmadan giriş ekranına yazı ekler
(function hookAuth() {
  if (typeof Component === 'undefined' || typeof __comp === 'undefined' || !__comp) { setTimeout(hookAuth, 0); return; }
  if (Component.prototype.__plusAuth) { return; }
  var orig = Component.prototype.renderVals;
  Component.prototype.renderVals = function () {
    var out = orig.apply(this, arguments);
    try { plusI18n(this.state.lang); } catch (e) {}
    if (out && out.au) { out.au.privacy = this.state.lang === 'tr' ? 'Gizlilik sayfası' : 'Privacy page'; }
    return out;
  };
  Component.prototype.__plusAuth = true;
  __comp.setState({});
})();
