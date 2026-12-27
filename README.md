# Waterline

Live dispatch for 8 Mumbai dark stores when one of them suddenly gets 20 times its normal orders.
A prototype for Showdownn 2.0, NIT Durgapur, Logistics problem 01.

Open [index.html](index.html). It is one file, needs no internet, and starts by itself.

**Orders, riders, stock and rain are simulated. Store positions and the map are real.** Nothing on the page is a
recording: every bike, hexagon and number comes from the dispatch engine running in the browser.

## Using the page

If nobody touches it for 10 seconds, it plays the story once. Any click takes over.

| Button | What it changes in the simulation |
|---|---|
| Surge | Sends 15 to 25 times the normal orders to the chosen store for 27 minutes. Press again to let it fade |
| Heavy rain | Rides take 1.35 times as long, a quarter of the riders stop after their trip, demand rises by 41% |
| Close store | Orders not yet picked move to other stores |
| Group orders | One rider may take up to 3 orders |
| Borrow riders | Idle riders from quiet stores ride to the busy one, and go home afterwards |
| Shift areas | Orders may go to another store, so the boundaries move |
| Auto | The full engine: all three, plus picking in step with riders and honest refusals |
| Compare | Nearest rider on the left, our engine on the right, same orders. If every switch is off, it also turns Auto on |

- Click a store to choose it, or use the list.
- Click a hexagon for its waiting orders, the time from each nearby store, and why its store was chosen.
- Click a bike for its route, numbered stops and arrival times.
- Click the status line for the activity log.
- Drag to move, scroll or pinch to zoom. With the map in focus: arrow keys, `+`, `-`, `0` for all stores, `B` for the
  next bike, `A` for the next busy area, space to pause, `Esc` to close.

**Reading the map.** A darker hexagon has more orders waiting. A thick line groups the hexagons one store serves. On our
map a hexagon belongs to the store that received most of its orders in the last 5 minutes, or to its nearest store if it
had none. The engine still decides order by order; the hexagons only show the result.

## Benchmark

40 evenings (seeds 1001 to 1040) that were never used while building or tuning. The surge hits Chembur. Each cell
reads: nearest rider / simple batching / **our engine**.

| Mean of 40 evenings | 15x dry | 15x rain | 20x dry | 20x rain | 25x dry | 25x rain |
|---|---|---|---|---|---|---|
| Orders on time, % | 54.4 / 41.2 / **89.1** | 52.9 / 36.4 / **67.7** | 46.2 / 34.8 / **76.3** | 46.3 / 31.9 / **57.4** | 40.6 / 30.4 / **65.2** | 41.6 / 28.4 / **50.7** |
| In the surge area, % | 14.9 / 10.8 / **81.5** | 7.8 / 7.5 / **49.1** | 10.8 / 7.4 / **63.3** | 5.8 / 5.6 / **38.4** | 8.5 / 5.6 / **50.4** | 4.8 / 4.3 / **32.2** |
| In all other areas, % | 99.9 / 76.4 / **98.0** | 92.1 / 61.5 / **84.1** | 99.9 / 76.4 / **96.2** | 92.1 / 61.5 / **79.0** | 99.9 / 76.4 / **92.7** | 92.1 / 61.5 / **76.2** |
| Average minutes | 13.9 / 18.3 / **12.3** | 14.0 / 18.9 / **16.7** | 13.1 / 17.7 / **15.3** | 13.5 / 18.4 / **18.2** | 12.9 / 17.7 / **17.5** | 13.2 / 18.2 / **18.8** |
| Slowest 10% take over, min | 30.4 / 33.6 / **18.1** | 29.6 / 34.4 / **36.6** | 28.2 / 32.4 / **30.1** | 27.0 / 33.2 / **39.3** | 27.6 / 32.4 / **36.0** | 26.1 / 32.4 / **40.8** |
| Lost orders, % | 23.9 / 17.7 / **0.1** | 28.6 / 23.8 / **4.8** | 38.1 / 33.5 / **0.5** | 39.0 / 35.1 / **12.6** | 46.2 / 42.0 / **3.3** | 45.8 / 42.5 / **20.2** |
| Spoiled cold food, % | 0.9 / 2.8 / **1.2** | 1.8 / 5.7 / **3.4** | 0.5 / 2.1 / **1.7** | 1.3 / 4.5 / **3.4** | 0.4 / 1.7 / **2.1** | 1.1 / 3.7 / **3.1** |
| Idle rider time, % | 73 / 77 / **63** | 48 / 58 / **38** | 74 / 78 / **59** | 49 / 58 / **37** | 74 / 78 / **56** | 49 / 58 / **37** |
| Orders per trip | 1.0 / 1.9 / **1.2** | 1.0 / 1.9 / **1.3** | 1.0 / 1.9 / **1.3** | 1.0 / 1.9 / **1.4** | 1.0 / 1.9 / **1.4** | 1.0 / 1.9 / **1.4** |
| Most orders waiting | 65 / 64 / **38** | 78 / 76 / **50** | 89 / 87 / **62** | 101 / 100 / **64** | 106 / 105 / **82** | 118 / 117 / **71** |

On time means within 15 minutes of ordering, as a share of **all** orders placed. Cancelled, out of stock and refused
orders count as failures.

Our engine was ahead of nearest rider on orders on time in 40 of 40 evenings in all six situations. It is **worse** on:

- **Quiet areas.** They share their riders and pickers, so fewer of their orders are on time, most of all in rain.
- **Average minutes, everywhere except 15x in dry weather.** Nearest rider looks fast partly because its slowest customers
  gave up and are not counted.
- **The slowest 10%, everywhere except 15x in dry weather.** We deliver late orders that the other method loses.
- **Spoiled cold food, in all six situations.** Trips are longer and come from further away.

### What each button adds

Orders on time at 20x, from `node tests/explore.mjs`. This uses the tuning seeds 1 to 20, so read it as a guide, not as a
benchmark result.

| Switched on | Dry | Rain |
|---|---|---|
| Nothing (nearest rider) | 44.7% | 46.0% |
| Group orders | 45.6% | 47.8% |
| Borrow riders | 46.9% | 45.9% |
| Shift areas | 57.2% | **34.2%** |
| All three | 75.9% | 57.6% |
| Auto | 75.5% | 57.2% |

No single button solves a surge. Shifting areas without grouping makes a rainy evening worse, because the extra distance
uses up the riders.

## How the engine decides

All of it is in [source/engine.js](source/engine.js), in this order.

1. **Notice.** It counts orders per store over 5 minutes. If that count would happen by chance less than once in 10,000
   times on a normal evening, it is a surge.
2. **Choose a store.** For every store within 5 km that has all the items, it plays the next minutes forward: pickers,
   riders, distance. The nearest store wins unless another is clearly faster. During a surge, an order that a calm store
   can also deliver on time goes there, to spare the busy one.
3. **Pick in step with riders.** Frozen and chilled orders are not picked if they would only stand and wait.
4. **Choose the trip.** It tries every group of 1 to 3 waiting orders in every sequence. Nobody joins a trip that would
   break another customer's promise or spoil their food.
5. **Share riders.** A quiet store lends a rider if that saves at least one order elsewhere. It always keeps two.
6. **Be honest.** If the best estimate is above 28 minutes, it refuses the order at once.

These are rules and exhaustive search over small choices, not a trained model and not a proven optimum.

## Assumptions

- The evening starts at 18:30. The page opens at 18:42, after 12 simulated minutes. One second is one minute at 1×.
- A surge builds for 2 minutes, holds for 20 and fades for 5.
- Each store has 4 pickers at 3 minutes an order, and 8 riders at 18 km/h. Handing over takes 1.5 minutes.
- The road is 1.4 times the straight line.
- A customer cancels if the order has not left the store after 30 minutes.
- Frozen food spoils 12 minutes after picking, chilled food after 25.

## Limits

- **Roads are longer than we assume.** On the OpenStreetMap streets we saved, the median trip is 1.76 times the straight
  line, not 1.4. With that value our engine still leads on the tuning seeds, but by less: 65% against 42% in dry weather
  and 48% against 40% in rain.
- **Bikes follow real streets, but their times come from the engine.** So a bike on a winding route looks a little faster
  than one on a straight route. One-way streets are ignored, and there is no traffic.
- **The live score flatters nearest rider at first.** A late order only counts once it is 15 minutes old, while a refused
  order counts at once. Give a surge about 15 simulated minutes.
- **All demand is simulated**, and the rules were tuned with the surge at Chembur.
- Rain demand rests on only 16 half hours of heavy rain in the data.

## What the order data shows

From `analytics/prepare_data.py`, on 115,255 simulated orders over 90 days.

- 29% of orders come from the 10 busiest of 99 hexagons.
- A normal evening brings 11.8 orders an hour to a store.
- Forecast error per half hour: LightGBM 1.90, the usual average 2.01, the last hour 2.28. The model is
  only slightly better than an average, and it does not predict surges. It only tells us what is normal.
- False alarms: 0.79 a day over all stores when checking at every order, as the page does. Counted in separate
  5-minute blocks the figure is 0.07.

| Surge | Time to notice, sudden | If it builds over 2 min |
|---|---|---|
| 15x | 2.0 min | 3.0 min |
| 20x | 1.5 min | 2.5 min |
| 25x | 1.2 min | 2.2 min |

## Running it

You need Node for the tests and Python for the analysis (we used Node 24 and Python 3.12). The page itself needs neither.

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r analytics/requirements.txt
.venv\Scripts\python analytics/prepare_data.py
node --test "tests/*.test.mjs"
node tests/benchmark.mjs
.venv\Scripts\python analytics/build.py
```

- `analytics/prepare_map.py` refreshes the map. It downloads about 14 MB from OpenStreetMap once. You do not need it, because
  the result is saved in `source/map_data.json`.
- `node tests/explore.mjs` measures each button. `node tests/tune.mjs` is how the settings were found.
- On Windows, Smart App Control blocked the `h3` package once on first use. It worked on the next try.

| Where | What |
|---|---|
| `index.html` | The finished page, about 630 KB. Built, so do not edit it |
| `source/engine.js` | The simulation and every decision. The page, the tests and the benchmark all use this one file |
| `source/city.js`, `art.js`, `app.js` | Streets and routes, drawings, and the page itself |
| `source/DESIGN.md` | The design plan |
| `analytics/` | Data preparation, map preparation, build |
| `tests/` | Tests, benchmark, tuning |
| `data/` | The simulated dataset |

## Putting it on Vercel

Import the repository, choose "Other" as the framework, and leave the build command and output folder empty. Vercel then
serves `index.html` as it is. `.vercelignore` keeps the rest off the server. No keys or settings are needed.

## Credits

- Map: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), Open Database Licence (ODbL). 76 of 99 areas
  have a name because OpenStreetMap has a named place inside them. The download used the Overpass API.
- Font: [Anek Latin](https://github.com/EkType/Anek) by Ek Type, SIL Open Font Licence, from `@fontsource-variable/anek-latin`,
  cut down to the characters we use with fontTools. The licence is in [source/font/OFL.txt](source/font/OFL.txt).
- Python: pandas, NumPy, SciPy, H3, LightGBM, Shapely. Page and tests: no libraries.
- Bikes, stores and icons are our own drawings.
