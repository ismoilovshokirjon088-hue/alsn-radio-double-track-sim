# alsn-radio-double-track-sim

Interactive 2D simulation of a double-track railway section: trackside sensors at KPTSh-5/7 send ALSN codes over a fibre ring to the RBC, while trains keep two-way radio with base stations on both sides of the line, with handover and base-station failure. Single HTML page, no build.

The interface is in Russian.

## What it shows

- **Two tracks, six trains.** Track I runs right to left, track II left to right. The lamp above each train shows the ALSN code it receives from the rails (З, Ж, КЖ).
- **Trackside sensors (Д).** One per block section, at the KPTSh-5/7 cabinet on the track edge. The sensor of an occupied block sends its data over the fibre (ВОЛС) ring to the RBC.
- **Base stations on both sides of the line.** They are placed in a zig-zag and joined by the same fibre ring. Each train links to the nearest base station and hands over to the next one. The second-nearest base station is shown as a thin dotted link.
- **Base-station failure.** Click a base station to switch it off. Trains move to a neighbouring base station; a train with no base station in range keeps running on ALSN alone ("только АЛСН").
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

## Run

Open `index.html` in a browser. No install or build is needed. To publish it online, turn on GitHub Pages for this repository (Settings → Pages → Deploy from branch `main`, folder `/`).
