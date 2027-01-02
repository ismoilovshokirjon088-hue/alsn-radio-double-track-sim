/* index.html?r=<key>: words for a section of the Uzbek network (window.SEC from geo/r/<key>/section.js) */
I18N.extend({
  ru: { "s.single": "однопутный перегон", "log.meet": "№ {t} ждёт скрещения на станции {s}", "log.meetGo": "№ {t}: перегон свободен, отправление со станции {s}" },
  uz: { "s.single": "bir yo'lli peregon", "log.meet": "{t}-poyezd {s} stansiyasida qarama-qarshi poyezdni kutmoqda", "log.meetGo": "{t}-poyezd: peregon bo'sh, {s} stansiyasidan jo'nadi" },
  en: { "s.single": "single-track stretch", "log.meet": "{t} waits at {s} to meet a train from the other direction", "log.meetGo": "{t}: stretch clear, leaves {s}" }
});
if (window.SEC && window.SEC.name) {
  const S = window.SEC, n = S.name, km = l => String(S.len).replace(".", l === "en" ? "." : ","), tr = l => S.tracks > 1 ? { ru: "двухпутный", uz: "ikki yo'lli", en: "double track" }[l] : { ru: "однопутный", uz: "bir yo'lli", en: "single track" }[l];
  I18N.extend({
    ru: { "s.title": "Участок " + n.ru + ": АЛСН + радиоканал",
      "s.hint": "Перетаскивайте схему мышью, колесо меняет масштаб. Участок " + n.ru + ", " + km("ru") + " км, " + tr("ru") + ". Трасса, станции и разъезды, число путей и переезды по OpenStreetMap (через Overture Maps), маршрут построен OpenRailRouting, профиль по Copernicus GLO-30. Кодов ESR в данных нет («—»). Блок-участки по 2 км, состав движения и размещение БС условные." },
    uz: { "s.title": n.uz + " uchastkasi: ALSN + radiokanal",
      "s.hint": "Sxemani sichqoncha bilan suring, g'ildirak masshtabni o'zgartiradi. Uchastka " + n.uz + ", " + km("uz") + " km, " + tr("uz") + ". Trassa, stansiya va razyezdlar, yo'llar soni va kesishmalar OpenStreetMap bo'yicha (Overture Maps orqali), yo'nalish OpenRailRouting bilan, profil Copernicus GLO-30 bo'yicha. Ma'lumotlarda ESR kodlari yo'q («—»). 2 km lik blok-uchastkalar, poyezdlar tarkibi va BS joylashuvi shartli." },
    en: { "s.title": n.en + " section: ALSN plus radio",
      "s.hint": "Drag the diagram to move along the line; the mouse wheel zooms. Section " + n.en + ", " + km("en") + " km, " + tr("en") + ". Alignment, stations and passing loops, number of tracks and level crossings from OpenStreetMap (via Overture Maps), routed with OpenRailRouting, profile from Copernicus GLO-30. The data has no ESR codes (“—”). 2 km block sections, train mix and base-station placement are illustrative." }
  });
  document.title = n.ru + ": АЛСН + радиоканал";
}
/* the section picker in the header: Tashkent – Jizzakh (this page) and every section of geo/r/index.json */
(() => {
  const p = document.querySelector(".brand p"); if (!p) return;
  const sel = document.createElement("select"); sel.id = "secSel"; sel.className = "secsel"; sel.setAttribute("aria-label", "section");
  const cur = window.SEC ? window.SEC.key : "tj", nm = (x, l) => x.name[l] || x.name.ru;
  const fill = idx => {
    const l = I18N.lang, tj = { ru: "Ташкент — Джизак", uz: "Toshkent — Jizzax", en: "Tashkent — Jizzakh" };
    sel.innerHTML = `<option value="tj">${tj[l] || tj.ru} · 231.5 km</option>` + Object.entries(idx).map(([k, x]) => `<option value="${k}">${nm(x, l)} · ${x.len} km${x.tracks === 1 ? " · " + ({ ru: "однопутный", uz: "bir yo'lli", en: "single track" }[l]) : ""}</option>`).join("");
    sel.value = cur;
  };
  let IDX = {};
  (window.fetch ? fetch("geo/r/index.json?v=20270102i") : Promise.reject(new Error("no fetch"))).then(r => r.ok ? r.json() : {}).then(j => { IDX = j || {}; fill(IDX); }).catch(() => fill({}));
  I18N.onChange(() => fill(IDX));
  sel.addEventListener("change", () => { location.href = sel.value === "tj" ? "index.html" : "index.html?r=" + encodeURIComponent(sel.value); });
  p.append(" · ", sel);
})();
