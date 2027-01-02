/* index.html?r=<key>: words for a section of the Uzbek network (window.SEC from geo/r/<key>/section.js) */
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
