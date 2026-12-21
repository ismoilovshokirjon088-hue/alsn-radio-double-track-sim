# alsn-radio-double-track-sim

Interactive simulation of the double-track Tashkent – Jizzakh section: trains read the ALSN code from the rails and the same code by radio, sent from each KPTSh-5/7 cabinet over a fibre ring to the RBC and on to the train through a base station. Static pages, no build, no map tiles.

All pages work the same way in Russian, Uzbek (Latin) and English. Switch with the Ру / O'z / En buttons; the choice is remembered in the browser.

## Pages

- `index.html`: the main simulation, drawn as a dispatcher's screen.
- `scheme.html`: the short schematic section used in the article.

## What the main simulation shows

- **Section:** the high-speed line from Toshkent-Yo'lovchi (Tashkent-Passazhirsky) to Jizzax, 237 km, with 41 stations, passing loops and halts in the order OpenRailwayMap shows them, and ESR codes where the station table has one; station tracks, sidings 3 to 6 with numbered points, and KPTSh cabinets with sensors on every block.
- **Signals (ПТЭ, Инструкция по сигнализации):** entry signals Ч and Н at the station boundary 250 m before the first facing point, exit signals НI, Н3, Н5 and ЧII, Ч4, Ч6 at the end of each receiving track, shunting signals М, and block signals at every automatic-block joint numbered by kilometre (odd on track I, even on track II). The block sections are aligned to the stations: one section from entry signal to entry signal, the stretch between stations split into sections of about 2 km. An entry signal shows two yellow when the route goes to a siding.
- **Level crossings:** a guarded crossing on every stretch longer than 3 km with automatic crossing signalling: crossing lights (two red flashing, white flashing while open), automatic barriers, barrier plates (УЗП), barrier signals 50 m before the crossing on each track and "С" whistle signs 1 km before. The warning starts 40 s before the train at the section's speed limit; barriers come down after 8 s.
- **Station dispatcher's workstation (АРМ ДСП):** double-click the desk at a station for a screen in the style of a computer-based interlocking: station plan with sections, points and signals (red occupied, white route set), both adjacent stretches with block signals, halts and level crossings, approach and stretch indicators, and tabs for trains, signals, level crossings and power and links. Day and night palettes. The dispatcher can close and open entry and exit signals, close a level crossing or switch on its barrier signals.
- **Train radio (dispatcher – driver):** the "Train radio" tab of the АРМ ДСП and the driver's screen carry regulated calls: call, stop, allow to proceed, a 40 km/h restriction to the next station, extra caution; the driver can request departure and report a locomotive fault or an obstruction. Calls go over the digital radio channel (base station and fibre) and fall back to the 160 MHz train radio within 15 km of the station when the train's radio modem or base station is down.
- **Voice on the train radio:** every radio message is spoken aloud (browser speech synthesis; the driver has a lower voice, Russian is used when the browser has no voice for the interface language). The "Speak" button lets the dispatcher or the driver give the order by voice (speech recognition in Chrome and Edge); the dispatcher can name the train by its number. A "Voice" switch mutes it.
- **Connection diagrams:** clicking a KPTSh-5/7 sensor shows its chain from the rail circuit through the track transformer, KPTSh-5/7, the sensor and its SFP module to the splice on cable A or B, the two neighbouring base-station nodes and the fibre path to the RBC; clicking a base station shows mast, RRU, BBU, power, the ring switch on both cables and its path to the RBC. Colours follow the live state (cut cable, switched-off sensor or base station).
- **RBC:** the RBC rack stands in the interlocking post of Гулистан station next to the dispatcher's desk and is dropped into the fibre ring there.
- **Trains table and RBC log:** both open from dropdown buttons; the trains can be filtered by track and category, the log by train movements, faults, radio, signals and crossings.
- **Level crossings and road traffic:** cars arrive at random from both sides, cross only while the crossing lights flash white and wait at the stop line while the red lights flash. Over 140 km/h (where the Uzbek crossing rules of 2022, clause 21, require an attendant) a train closes the crossing 1 minute ahead in the model; slower trains close it 40 s ahead at the section limit. "Car arrives" adds a car; "Car stalled on the crossing" leaves one on the track: the CCTV analytics sees it in about 6 s (about 20 s by the attendant when the crossing cameras are down), the barrier signals turn red and drivers in the area get a radio warning; "Clear the crossing" removes it.
- **Frequencies:** ALSN 25 Hz (25 kV 50 Hz AC traction), LTE-R in a band chosen in the controls (B8 900 MHz by default; the line has no LTE-R yet, so the band is an assumption) and DMR Tier II repeaters at every station on five channels from 151.725 to 156.925 MHz. They are shown in the trains table, the cab and the train and base-station panels.
- **DMR next to LTE-R:** dispatcher–driver calls go over both at once; if one is down (base station, radio modem, DMR repeater or the train's DMR radio) the other keeps the link.
- **CCTV:** two cameras at each station and two at each level crossing, spliced into the fibre through PoE switches, stream to a video server (NVR) next to the RBC in the Гулистан post. Only the crossing obstruction alarm goes to the RBC; safety data and video are kept apart.
- **Train sheet wording:** the АРМ ДСП trains tab shows arriving, passing through, standing on a track, departing, departed or passed, and the traffic control shows the traffic volume in train pairs a day.
- **Trains:** high-speed, passenger, suburban and freight trains, numbered UZT 000, 002, 004… in the even direction (track II) and UZT 001, 003… in the odd direction (track I). Each has its own length, acceleration, braking and stops; stopping trains use a free siding so others pass on the main track.
- **ALSN plus radio:** the train compares the code from the rails with the radio code. If they differ it takes the stricter one and the RBC logs the mismatch. With radio the train also sees up to six blocks ahead; without radio ALSN alone limits it to 160 km/h.
- **Network:** a base station at every station plus line sites, fibre cables A and B between them (a ring: one cable can fail), and the RBC at Gulistan.
- **Click any object** (train, base station, cable, sensor, block, signal, station, RBC) to see its status and connections. **Double-click a train** for the driver's screen; **double-click the dispatcher's desk** at a station for the АРМ ДСП screen.
- **Cases to try:** stop a train (the trains behind get Ж, then КЖ), radio modem or ALSN receiver failure on a train, base station off, cable damage, sensor off or sending a false G code, a section speed limit up to 350 km/h (high-speed trains run at up to 350 km/h), closing an exit or entry signal from the АРМ ДСП, an obstruction on a level crossing (barrier signals red, trains stop before it), time speed-up from ×1 to ×300.

Distances are measured roughly from the map; block lengths, train mix and base-station placement are illustrative. Suburban trains run Tashkent – Gulistan.

## Run

Open `index.html` in a browser, or serve the folder with any static server.
