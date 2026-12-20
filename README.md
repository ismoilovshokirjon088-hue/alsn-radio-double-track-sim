# alsn-radio-double-track-sim

Interactive 2D simulation of a double-track railway section: trackside sensors at KPTSh-5/7 send ALSN codes over a fibre ring to the RBC, while trains keep two-way radio with base stations on both sides of the line, with handover and base-station failure. Three static pages, no build:

- `index.html`: short schematic section.
- `line.html`: the long Tashkent – Jizzakh section (about 230 km, 16 stations) on our own diagram, no map tiles. Click a station to open it; click any train, base station, fibre cable, sensor (KPTSh-5/7), block, signal or the RBC to see how it works and what it is connected to. Base stations, fibre cables and sensors can be switched off, damaged or made to send a false code, to see how trains and the RBC react.
- `map.html`: the same model on OpenRailwayMap.

All pages work the same way in three languages: Russian, Uzbek (Latin) and English. Switch with the Ру / O'z / En buttons in the header; the choice is remembered in the browser and shared by all pages. Station names on the map follow the language when OpenStreetMap has them (`name:ru`, `name:uz`, `name:en`).

## What it shows

- **Two tracks, six trains.** Track I runs right to left, track II left to right. The lamp above each train shows the ALSN code it receives from the rails (З, Ж, КЖ).
- **Trackside sensors (Д).** One per block section, at the KPTSh-5/7 cabinet on the track edge. The sensor of an occupied block sends its data over the fibre (ВОЛС) ring to the RBC.
- **Base stations on both sides of the line.** They are placed in a zig-zag and joined by the same fibre ring. Each train links to the nearest base station and hands over to the next one. The second-nearest base station is shown as a thin dotted link.
- **Base-station failure.** Click a base station to switch it off. Trains move to a neighbouring base station; a train with no base station in range keeps running on ALSN alone.
- **Dispatcher panel (АРМ ДСП).** A table shows each train's MAC address, track, block, speed, ALSN code, serving base station and channel. The RBC event log lists block entries, handovers and lost links.

## Model

| Parameter | Value |
|---|---|
| Section length | 12 km |
| Block sections | 8 × 1.5 km |
| ALSN code | КЖ if the next block ahead is occupied, Ж if the one after it is, otherwise З |
| Speed on Ж / КЖ | limited to 60 % / 30 % of the set speed |
| Handover | to a base station at least 0.4 km closer than the serving one |
| Base stations | 1 to 5 per side, radius 1 to 6 km |

All values are illustrative.

## Controls

- Pause and reset.
- Train speed, 60 to 350 km/h.
- Base stations per side, 1 to 5.
- Base-station radius, 1 to 6 km.
- Time acceleration: ×10, ×20 or ×60.

## Map version: Tashkent – Jizzakh on OpenRailwayMap

`map.html` runs the same model on the real Tashkent – Jizzakh section of the Tashkent – Samarkand line.

- **Map:** OpenStreetMap base with an OpenRailwayMap overlay. A selector switches between infrastructure, signalling, speed limits and electrification.
- **Line:** the page loads the line from OpenStreetMap through the Overpass API in the browser, finds the rail route between the two end stations and lists every station along it. Clicking a station in the list moves the map there.
- **Model on the line:** 2 km block sections with a trackside sensor at each, base stations on alternating sides every few kilometres (step adjustable), trains in both directions with ALSN codes, handover and base-station failure. Clicking a train's row in the table follows it on the map.
- **Data use:** the route is cached in the browser after the first load. A file `data/line.json`, if present, is used instead of Overpass.

Map data © OpenStreetMap contributors (ODbL). OpenRailwayMap style CC-BY-SA 2.0. The OpenRailwayMap tile service is free for public, non-commercial use with this attribution.

## Run

Open `index.html` (schematic) or `map.html` (map) in a browser. No install or build is needed; `map.html` needs an internet connection for the map and OpenStreetMap data. To publish it online, turn on GitHub Pages for this repository (Settings → Pages → Deploy from branch `main`, folder `/`).
