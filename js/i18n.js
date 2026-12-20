/* Three interface languages, the same on both pages: Russian, Uzbek (Latin), English.
   Static text: elements with data-i18n="key" (text) and data-i18n-attr="attr:key;attr:key".
   Script text: I18N.t("key", {var: value}). */
(function () {
  "use strict";
  const D = {
    ru: {
      "lang": "Русский",
      "abbr.train": "Т", "abbr.bs": "БС", "abbr.sensor": "Д", "abbr.fibre": "ВОЛС", "abbr.alsn": "АЛСН",
      "code.З": "З", "code.Ж": "Ж", "code.КЖ": "КЖ",
      "ctl.pause": "Пауза", "ctl.play": "Пуск", "ctl.reset": "Сброс",
      "ctl.speed": "Скорость, км/ч", "ctl.nbs": "БС с каждой стороны", "ctl.radius": "Радиус БС, км", "ctl.accel": "Ускорение времени",
      "ctl.trains": "Поездов в каждую сторону", "ctl.isd": "Шаг БС, км", "ctl.layer": "Слой OpenRailwayMap",
      "layer.standard": "Инфраструктура", "layer.signals": "Сигнализация", "layer.maxspeed": "Скорости", "layer.electrification": "Электрификация",
      "th.train": "Поезд", "th.mac": "MAC", "th.track": "Путь", "th.block": "Блок", "th.km": "Км", "th.stretch": "Перегон", "th.kmh": "км/ч", "th.alsn": "АЛСН", "th.bs": "БС", "th.channel": "Канал",
      "ch.both": "АЛСН + радио", "ch.alsn": "только АЛСН",
      "kpi.time": "время", "kpi.msgs": "сообщений в RBC", "kpi.bs": "БС в работе", "kpi.lost": "поездов без радио", "kpi.len": "длина линии", "kpi.st": "станций",
      "h.dsp": "АРМ ДСП: поезда", "h.log": "Журнал RBC", "h.stations": "Станции", "h.scheme": "Схема участка",
      "idx.title": "Двухпутный участок: поезда, БС, датчики, RBC",
      "idx.lead": "Поезда получают код АЛСН по рельсам и одновременно связь по радио с БС по обе стороны пути; датчики Д передают коды по кольцу ВОЛС в RBC.",
      "idx.tomap": "Полная симуляция: участок Ташкент — Джизак",
      "idx.hint": "Нажмите на БС на схеме, чтобы отключить или включить её. Участок 12 км, 8 блок-участков по 1,5 км; данные условные.",
      "idx.svg": "Схема участка с движущимися поездами",
      "map.title": "Ташкент — Джизак: АЛСН, радио и RBC на реальной линии",
      "map.lead": "Поезда получают код АЛСН по рельсам и связь с БС по обе стороны пути; путевые датчики и БС передают данные по ВОЛС в RBC.",
      "map.toscheme": "Схема участка", "nav.line": "Длинный участок Ташкент — Джизак на своей схеме",
      "map.stnote": "Нажмите на станцию, чтобы перейти к ней.",
      "map.hint": "Нажмите на БС на карте, чтобы отключить или включить её. Нажмите на строку поезда, чтобы следить за ним. Датчики видны при увеличении карты. Блок-участки по 2 км, скорости и размещение БС условные.",
      "map.credit": "Данные: © участники OpenStreetMap (ODbL). Слой: OpenRailwayMap (CC-BY-SA 2.0).",
      "map.loading": "Загрузка линии из OpenStreetMap…", "map.loadingMb": "Загрузка линии из OpenStreetMap… {mb} МБ", "map.building": "Построение маршрута…",
      "map.error": "Не удалось загрузить линию из OpenStreetMap ({e}). Обновите страницу через минуту.",
      "map.fibreTip": "ВОЛС вдоль линии", "map.goto": "Перейти к станции {s}", "map.bsToggle": "{bs}: включить или отключить",
      "map.scheme": "Линейная схема участка: пути I и II, станции, БС и поезда",
      "log.bsOff": "{bs} отключена", "log.bsOn": "{bs} снова в работе",
      "log.block": "{t} вошёл в блок {b}, {s} → RBC: код {c}",
      "log.noRadio": "{t}: нет радиосвязи, движение по АЛСН", "log.noRadioKm": "{t}: нет радиосвязи, движение по АЛСН (км {km})",
      "log.restored": "{t} → {bs}: связь восстановлена", "log.linked": "{t} → {bs}: связь установлена", "log.ho": "{t}: хэндовер {a} → {b}",
      "log.nbs": "Число БС: {n}", "log.reset": "Сброс симуляции", "log.start": "Симуляция запущена: 6 поездов, {n} БС",
      "log.arrive": "{t} прибыл в {a}, новый рейс из {b}", "log.ntr": "Поездов в каждую сторону: {n}", "log.isd": "Шаг БС: {k} км, БС: {n}",
      "log.line": "Линия {a} — {b}: {km} км, {s} станций, {n} БС"
    },
    uz: {
      "lang": "O'zbekcha",
      "abbr.train": "T", "abbr.bs": "BS", "abbr.sensor": "D", "abbr.fibre": "OTAL", "abbr.alsn": "ALSN",
      "code.З": "Y", "code.Ж": "S", "code.КЖ": "QS",
      "ctl.pause": "Pauza", "ctl.play": "Davom", "ctl.reset": "Qayta boshlash",
      "ctl.speed": "Tezlik, km/soat", "ctl.nbs": "Har tomonda BS soni", "ctl.radius": "BS radiusi, km", "ctl.accel": "Vaqtni tezlashtirish",
      "ctl.trains": "Har yo'nalishda poyezdlar", "ctl.isd": "BS oralig'i, km", "ctl.layer": "OpenRailwayMap qatlami",
      "layer.standard": "Infratuzilma", "layer.signals": "Signalizatsiya", "layer.maxspeed": "Tezliklar", "layer.electrification": "Elektrlashtirish",
      "th.train": "Poyezd", "th.mac": "MAC", "th.track": "Yo'l", "th.block": "Blok", "th.km": "Km", "th.stretch": "Peregon", "th.kmh": "km/soat", "th.alsn": "ALSN", "th.bs": "BS", "th.channel": "Kanal",
      "ch.both": "ALSN + radio", "ch.alsn": "faqat ALSN",
      "kpi.time": "vaqt", "kpi.msgs": "RBC ga xabarlar", "kpi.bs": "ishlayotgan BS", "kpi.lost": "radiosiz poyezdlar", "kpi.len": "liniya uzunligi", "kpi.st": "stansiya",
      "h.dsp": "DSP ish joyi: poyezdlar", "h.log": "RBC jurnali", "h.stations": "Stansiyalar", "h.scheme": "Uchastka sxemasi",
      "idx.title": "Ikki yo'lli uchastka: poyezdlar, BS, datchiklar, RBC",
      "idx.lead": "Poyezdlar ALSN kodini relsdan oladi va bir vaqtda yo'lning ikki tomonidagi BS bilan radio aloqada bo'ladi; D datchiklar kodlarni OTAL halqasi orqali RBC ga uzatadi.",
      "idx.tomap": "To'liq simulyatsiya: Toshkent — Jizzax uchastkasi",
      "idx.hint": "BS ni o'chirish yoki yoqish uchun sxemada uni bosing. Uchastka 12 km, 1,5 km lik 8 ta blok-uchastka; qiymatlar shartli.",
      "idx.svg": "Harakatlanayotgan poyezdlar bilan uchastka sxemasi",
      "map.title": "Toshkent — Jizzax: ALSN, radio va RBC haqiqiy liniyada",
      "map.lead": "Poyezdlar ALSN kodini relsdan va yo'lning ikki tomonidagi BS dan radio aloqa oladi; yo'l datchiklari va BS ma'lumotni OTAL orqali RBC ga uzatadi.",
      "map.toscheme": "Uchastka sxemasi", "nav.line": "Toshkent — Jizzax uzun uchastkasi o'z sxemamizda",
      "map.stnote": "Stansiyaga o'tish uchun uni bosing.",
      "map.hint": "BS ni o'chirish yoki yoqish uchun xaritada uni bosing. Poyezd ortidan borish uchun uning qatorini bosing. Datchiklar xarita yaqinlashtirilganda ko'rinadi. Blok-uchastkalar 2 km, tezlik va BS joylashuvi shartli.",
      "map.credit": "Ma'lumotlar: © OpenStreetMap ishtirokchilari (ODbL). Qatlam: OpenRailwayMap (CC-BY-SA 2.0).",
      "map.loading": "Liniya OpenStreetMap dan yuklanmoqda…", "map.loadingMb": "Liniya OpenStreetMap dan yuklanmoqda… {mb} MB", "map.building": "Marshrut qurilmoqda…",
      "map.error": "Liniyani OpenStreetMap dan yuklab bo'lmadi ({e}). Bir daqiqadan keyin sahifani yangilang.",
      "map.fibreTip": "Liniya bo'ylab OTAL", "map.goto": "{s} stansiyasiga o'tish", "map.bsToggle": "{bs}: yoqish yoki o'chirish",
      "map.scheme": "Uchastkaning chiziqli sxemasi: I va II yo'l, stansiyalar, BS va poyezdlar",
      "log.bsOff": "{bs} o'chirildi", "log.bsOn": "{bs} qayta ishga tushdi",
      "log.block": "{t} {b}-blokka kirdi, {s} → RBC: kod {c}",
      "log.noRadio": "{t}: radioaloqa yo'q, ALSN bo'yicha harakat", "log.noRadioKm": "{t}: radioaloqa yo'q, ALSN bo'yicha harakat ({km} km)",
      "log.restored": "{t} → {bs}: aloqa tiklandi", "log.linked": "{t} → {bs}: aloqa o'rnatildi", "log.ho": "{t}: handover {a} → {b}",
      "log.nbs": "BS soni: {n}", "log.reset": "Simulyatsiya qayta boshlandi", "log.start": "Simulyatsiya boshlandi: 6 ta poyezd, {n} ta BS",
      "log.arrive": "{t} {a} ga yetib keldi, {b} dan yangi reys", "log.ntr": "Har yo'nalishda poyezdlar: {n}", "log.isd": "BS oralig'i: {k} km, BS soni: {n}",
      "log.line": "Liniya {a} — {b}: {km} km, {s} ta stansiya, {n} ta BS"
    },
    en: {
      "lang": "English",
      "abbr.train": "T", "abbr.bs": "BS", "abbr.sensor": "S", "abbr.fibre": "Fibre", "abbr.alsn": "ALSN",
      "code.З": "G", "code.Ж": "Y", "code.КЖ": "RY",
      "ctl.pause": "Pause", "ctl.play": "Play", "ctl.reset": "Reset",
      "ctl.speed": "Speed, km/h", "ctl.nbs": "Base stations per side", "ctl.radius": "BS radius, km", "ctl.accel": "Time speed-up",
      "ctl.trains": "Trains each way", "ctl.isd": "BS spacing, km", "ctl.layer": "OpenRailwayMap layer",
      "layer.standard": "Infrastructure", "layer.signals": "Signalling", "layer.maxspeed": "Speed limits", "layer.electrification": "Electrification",
      "th.train": "Train", "th.mac": "MAC", "th.track": "Track", "th.block": "Block", "th.km": "Km", "th.stretch": "Between stations", "th.kmh": "km/h", "th.alsn": "ALSN", "th.bs": "BS", "th.channel": "Channel",
      "ch.both": "ALSN + radio", "ch.alsn": "ALSN only",
      "kpi.time": "time", "kpi.msgs": "messages to RBC", "kpi.bs": "base stations in service", "kpi.lost": "trains without radio", "kpi.len": "line length", "kpi.st": "stations",
      "h.dsp": "Dispatcher: trains", "h.log": "RBC log", "h.stations": "Stations", "h.scheme": "Track diagram",
      "idx.title": "Double-track section: trains, base stations, sensors, RBC",
      "idx.lead": "Trains read the ALSN code from the rails and keep radio contact with base stations on both sides of the line; trackside sensors send the codes over a fibre ring to the RBC.",
      "idx.tomap": "Full simulation: Tashkent – Jizzakh section",
      "idx.hint": "Click a base station in the diagram to switch it off or on. The section is 12 km with 8 block sections of 1.5 km; values are illustrative.",
      "idx.svg": "Diagram of the section with moving trains",
      "map.title": "Tashkent – Jizzakh: ALSN, radio and RBC on the real line",
      "map.lead": "Trains read the ALSN code from the rails and keep radio contact with base stations on both sides of the line; trackside sensors and base stations send data over fibre to the RBC.",
      "map.toscheme": "Section diagram", "nav.line": "Long Tashkent – Jizzakh section on our own diagram",
      "map.stnote": "Click a station to go to it.",
      "map.hint": "Click a base station on the map to switch it off or on. Click a train's row to follow it. Sensors appear when you zoom in. Block sections are 2 km; speeds and base-station placement are illustrative.",
      "map.credit": "Data: © OpenStreetMap contributors (ODbL). Layer: OpenRailwayMap (CC-BY-SA 2.0).",
      "map.loading": "Loading the line from OpenStreetMap…", "map.loadingMb": "Loading the line from OpenStreetMap… {mb} MB", "map.building": "Building the route…",
      "map.error": "Couldn't load the line from OpenStreetMap ({e}). Reload the page in a minute.",
      "map.fibreTip": "Fibre along the line", "map.goto": "Go to {s} station", "map.bsToggle": "{bs}: switch on or off",
      "map.scheme": "Linear diagram of the section: tracks I and II, stations, base stations and trains",
      "log.bsOff": "{bs} switched off", "log.bsOn": "{bs} back in service",
      "log.block": "{t} entered block {b}, {s} → RBC: code {c}",
      "log.noRadio": "{t}: no radio link, running on ALSN", "log.noRadioKm": "{t}: no radio link, running on ALSN (km {km})",
      "log.restored": "{t} → {bs}: link restored", "log.linked": "{t} → {bs}: link established", "log.ho": "{t}: handover {a} → {b}",
      "log.nbs": "Base stations: {n}", "log.reset": "Simulation reset", "log.start": "Simulation started: 6 trains, {n} base stations",
      "log.arrive": "{t} arrived at {a}, new run from {b}", "log.ntr": "Trains each way: {n}", "log.isd": "BS spacing: {k} km, base stations: {n}",
      "log.line": "Line {a} – {b}: {km} km, {s} stations, {n} base stations"
    }
  };
  const LANGS = ["ru", "uz", "en"], KEY = "alsn-sim-lang";
  const pick = () => {
    try { const s = localStorage.getItem(KEY); if (LANGS.includes(s)) return s; } catch (e) { /* storage blocked */ }
    const n = (navigator.language || "ru").slice(0, 2);
    return LANGS.includes(n) ? n : "ru";
  };
  let lang = pick();
  const listeners = [];
  const t = (k, v) => { let s = (D[lang] && D[lang][k]) ?? D.ru[k] ?? k; if (v) for (const x in v) s = s.split("{" + x + "}").join(v[x]); return s; };
  function apply(root = document) {
    document.documentElement.lang = lang;
    root.querySelectorAll("[data-i18n]").forEach(e => { e.textContent = t(e.dataset.i18n); });
    root.querySelectorAll("[data-i18n-attr]").forEach(e => e.dataset.i18nAttr.split(";").forEach(p => { const [a, k] = p.split(":"); if (a && k) e.setAttribute(a.trim(), t(k.trim())); }));
    root.querySelectorAll("[data-lang]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.lang === lang)));
  }
  function set(l) {
    if (!LANGS.includes(l) || l === lang) return;
    lang = l; try { localStorage.setItem(KEY, l); } catch (e) { /* storage blocked */ }
    apply(); listeners.forEach(f => f(l));
  }
  /* language switch: <div class="langs"><button data-lang="ru">…</button>…</div> */
  document.addEventListener("click", e => { const b = e.target.closest && e.target.closest("[data-lang]"); if (b) set(b.dataset.lang); });
  const extend = d => { for (const l in d) D[l] = Object.assign(D[l] || {}, d[l]); };
  const tIn = (l, k, v) => { let s = (D[l] && D[l][k]) ?? D.ru[k] ?? k; if (v) for (const x in v) s = s.split("{" + x + "}").join(v[x]); return s; };
  self.I18N = { t, tIn, apply, set, extend, get lang() { return lang; }, onChange: f => listeners.push(f) };
})();
