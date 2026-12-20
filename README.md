# alsn-radio-double-track-sim

Interactive simulation of the double-track Tashkent – Jizzakh section: trains read the ALSN code from the rails and the same code by radio, sent from each KPTSh-5/7 cabinet over a fibre ring to the RBC and on to the train through a base station. Static pages, no build, no map tiles.

All pages work the same way in Russian, Uzbek (Latin) and English. Switch with the Ру / O'z / En buttons; the choice is remembered in the browser.

## Pages

- `index.html`: the main simulation, drawn as a dispatcher's screen.
- `scheme.html`: the short schematic section used in the article.

## What the main simulation shows

- **Section:** the high-speed line from Toshkent-Yo'lovchi (Tashkent-Passazhirsky) to Jizzax, 237 km, with 41 stations, passing loops and halts in the order OpenRailwayMap shows them, and ESR codes where the station table has one; station tracks, sidings 3 to 6 with numbered points, entry, exit and siding signals, block signals, and KPTSh cabinets with sensors on every block.
- **Trains:** high-speed, passenger, suburban and freight trains, numbered UZT 000, 002, 004… in the even direction (track II) and UZT 001, 003… in the odd direction (track I). Each has its own length, acceleration, braking and stops; stopping trains use a free siding so others pass on the main track.
- **ALSN plus radio:** the train compares the code from the rails with the radio code. If they differ it takes the stricter one and the RBC logs the mismatch. With radio the train also sees up to six blocks ahead; without radio ALSN alone limits it to 160 km/h.
- **Network:** a base station at every station plus line sites, fibre cables A and B between them (a ring: one cable can fail), and the RBC at Gulistan.
- **Click any object** (train, base station, cable, sensor, block, signal, station, RBC) to see its status and connections. **Double-click a train** for the driver's screen; **double-click the dispatcher's desk** at a station for the trains on the adjacent sections.
- **Cases to try:** stop a train (the trains behind get Ж, then КЖ), radio modem or ALSN receiver failure on a train, base station off, cable damage, sensor off or sending a false G code, a section speed limit up to 400 km/h, time speed-up from ×1 to ×300.

Distances are measured roughly from the map; block lengths, train mix and base-station placement are illustrative. Suburban trains run Tashkent – Gulistan.

## Run

Open `index.html` in a browser, or serve the folder with any static server.
