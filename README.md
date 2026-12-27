# Surge Dispatch

When one small grocery store suddenly gets 20 times its normal orders, the stores nearby help.
A prototype for Showdownn 2.0, NIT Durgapur, Logistics problem 01. It covers 8 dark stores in Mumbai.

Open [index.html](index.html). It is one file and needs no internet.

**Orders, riders, stock and rain are simulated. Store positions and the map are real.** Nothing on the page is a
recording: the map, the 3D city and the live numbers come from the dispatch engine running in the browser.

![The dashboard, with the 3D city at the top](screenshots/dashboard-top.png)

## The page

**Dashboard** opens first. At the top, two paper models of the city play the same evening, without and with Surge
Dispatch. Each floor of a tower is one waiting order. Below are the results of 40 simulated evenings. The main card
shows dry weather and heavy rain together. The buttons change the size of the surge, and the weather of the other cards.

**Live map** runs the simulation while you watch.

| Control | What it changes |
|---|---|
| Start the surge | Sends 15 to 25 times the normal orders to the chosen store for 27 minutes. Press again to let it fade |
| Heavy rain | Rides take 1.35 times as long, a quarter of the riders stop after their trip, and demand rises by 41% |
| Without, With, Both | Each store alone, our engine, or both side by side with the same orders |
| More controls | The store, the size of the surge, closing a store, and three of the ideas as switches |
| Play, speed, start again | Under the map. One second is one minute at 1× |

- Click an area to see how long an order takes from each nearby store. Click a store, or a rider, for its details.
- Drag to move, scroll or pinch to zoom. With the map in focus: arrow keys, `+`, `-`, `0` for all stores, `B` for the
  next rider, `A` for the next busy area, space to pause, `Esc` to close.
- **Order now, arrives in** is the engine's own estimate for an order placed at this moment near the busy store.
- **On time** says "Too early to say" until 15 minutes after a surge starts. A late order only counts once it is 15
  minutes old, so an earlier score would look too good.

**How it works** explains the four ideas, and counts the orders on time after each one.

## Results

Every number here and on the page comes from the same 40 evenings (seeds 1001 to 1040). They were never used to build
or tune the engine. The surge hits Chembur. Each cell reads: each store alone / simple grouping / **Surge Dispatch**.

| Average of 40 evenings | 15x dry | 15x rain | 20x dry | 20x rain | 25x dry | 25x rain |
|---|---|---|---|---|---|---|
| Orders on time, % | 54.4 / 41.2 / **89.1** | 52.9 / 36.4 / **67.7** | 46.2 / 34.8 / **76.3** | 46.3 / 31.9 / **57.4** | 40.6 / 30.4 / **65.2** | 41.6 / 28.4 / **50.7** |
| Near the busy store, % | 14.9 / 10.8 / **81.5** | 7.8 / 7.5 / **49.1** | 10.8 / 7.4 / **63.3** | 5.8 / 5.6 / **38.4** | 8.5 / 5.6 / **50.4** | 4.8 / 4.3 / **32.2** |
| Everywhere else, % | 99.9 / 76.4 / **98.0** | 92.1 / 61.5 / **84.1** | 99.9 / 76.4 / **96.2** | 92.1 / 61.5 / **79.0** | 99.9 / 76.4 / **92.7** | 92.1 / 61.5 / **76.2** |
| Average minutes | 13.9 / 18.3 / **12.3** | 14.0 / 18.9 / **16.7** | 13.1 / 17.7 / **15.3** | 13.5 / 18.4 / **18.2** | 12.9 / 17.7 / **17.5** | 13.2 / 18.2 / **18.8** |
| Slowest 10% take over, min | 30.4 / 33.6 / **18.1** | 29.6 / 34.4 / **36.6** | 28.2 / 32.4 / **30.1** | 27.0 / 33.2 / **39.3** | 27.6 / 32.4 / **36.0** | 26.1 / 32.4 / **40.8** |
| Lost orders, % | 23.9 / 17.7 / **0.1** | 28.6 / 23.8 / **4.8** | 38.1 / 33.5 / **0.5** | 39.0 / 35.1 / **12.6** | 46.2 / 42.0 / **3.3** | 45.8 / 42.5 / **20.2** |
| Spoiled cold food, % | 0.9 / 2.8 / **1.2** | 1.8 / 5.7 / **3.4** | 0.5 / 2.1 / **1.7** | 1.3 / 4.5 / **3.4** | 0.4 / 1.7 / **2.1** | 1.1 / 3.7 / **3.1** |
| Idle rider time, % | 73 / 77 / **63** | 48 / 58 / **38** | 74 / 78 / **59** | 49 / 58 / **37** | 74 / 78 / **56** | 49 / 58 / **37** |
| Orders per trip | 1.0 / 1.9 / **1.2** | 1.0 / 1.9 / **1.3** | 1.0 / 1.9 / **1.3** | 1.0 / 1.9 / **1.4** | 1.0 / 1.9 / **1.4** | 1.0 / 1.9 / **1.4** |
| Most orders waiting | 65 / 64 / **38** | 78 / 76 / **50** | 89 / 87 / **62** | 101 / 100 / **64** | 106 / 105 / **82** | 118 / 117 / **71** |

On time means within 15 minutes of ordering, as a share of **all** orders placed. Orders that were cancelled, out of
stock or refused count as failures.

Surge Dispatch had more orders on time than each store alone in 40 of 40 evenings, in all six situations. It is
**worse** on:

- **Quiet areas.** They share their riders and packers, so fewer of their orders are on time, most of all in rain.
- **Average minutes, everywhere except 15x in dry weather.** Each store alone looks fast partly because its slowest
  customers gave up and are not counted.
- **The slowest 10%, everywhere except 15x in dry weather.** We deliver late orders that the other method loses.
- **Spoiled cold food, in all six situations.** Trips are longer and come from further away.

### What each idea adds

Orders on time, %, as the ideas are switched on one after the other.

| | 15x dry | 15x rain | 20x dry | 20x rain | 25x dry | 25x rain |
|---|---|---|---|---|---|---|
| No idea: each store alone | 54.4 | 52.9 | 46.2 | 46.3 | 40.6 | 41.6 |
| 1. Share the orders | 72.8 | **41.2** | 57.4 | **33.7** | 48.5 | **28.5** |
| 2. Share the riders | 76.9 | 42.2 | 61.9 | 33.4 | 53.4 | 27.9 |
| 3. Group the orders | 89.1 | 69.0 | 76.9 | 58.4 | 65.0 | 49.2 |
| 4. Pack at the right time | 89.1 | 67.7 | 76.3 | 57.4 | 65.2 | 50.7 |
| Spoiled cold food, step 3 → step 4 | 1.0 → 1.2 | 3.5 → 3.4 | 2.0 → 1.7 | 4.0 → 3.4 | 2.2 → 2.1 | 3.9 → 3.1 |

- Sharing orders without grouping makes a rainy evening worse, because the extra distance uses up the riders.
- **Packing at the right time does not bring more orders on time.** Less cold food spoils in five of the six
  situations, and slightly more in the smallest surge in dry weather.
- The last step is the complete engine. It also refuses an order at once if the best estimate is above 28 minutes, so
  step 4 shows the effect of both.
- One idea alone is not enough. At 20x in dry weather, grouping alone gives 47.4%, sharing riders 48.4% and sharing
  orders 57.4%.

## How the engine decides

All of it is in [source/engine.js](source/engine.js), in this order.

1. **Notice.** It counts orders per store over 5 minutes. If that count would happen by chance less than once in 10,000
   times on a normal evening, it is a surge.
2. **Share the orders.** For every store within 5 km that has all the items, it plays the next minutes forward: packers,
   riders, distance. The nearest store wins unless another is clearly faster. During a surge, an order that a calm store
   can also deliver on time goes there, to spare the busy one.
3. **Pack at the right time.** Frozen and chilled orders are not packed if they would only stand and wait for a rider.
4. **Group the orders.** It tries every group of 1 to 3 waiting orders in every sequence. Nobody joins a trip that would
   break another customer's promise or spoil their food.
5. **Share the riders.** A quiet store lends a rider if that saves at least one order elsewhere. It always keeps two.
6. **Be honest.** If the best estimate is above 28 minutes, it refuses the order at once.

These are rules and exhaustive search over small choices, not a trained model and not a proven optimum.

| Time to notice a surge | 15x | 20x | 25x |
|---|---|---|---|
| Dry weather | 3.0 min | 2.6 min | 2.2 min |
| Heavy rain | 3.3 min | 2.8 min | 2.4 min |

## Assumptions

- The evening starts at 18:30. The live map opens at 18:42, after 12 simulated minutes.
- A surge builds for 2 minutes, holds for 20 and fades for 5. In the 40 evenings it starts at 18:35.
- Each store has 4 packers at 3 minutes an order, and 8 riders at 18 km/h. Handing over takes 1.5 minutes.
- The road is 1.4 times the straight line.
- A customer cancels if the order has not left the store after 30 minutes.
- Frozen food spoils 12 minutes after packing, chilled food after 25.

## Limits

- **The arrival estimates are too hopeful in a surge.** At 20x, orders near Chembur took 19.0 minutes on average when
  the engine had expected 15.6. In rain it was 23.4 instead of 17.9. More orders keep coming after the estimate is made.
- **Roads are longer than we assume.** On the OpenStreetMap streets we saved, the median trip is 1.76 times the straight
  line, not 1.4. With that value the engine still leads at 20x, but by less: 65.3% against 43.6% in dry weather and
  48.6% against 40.0% in rain.
- **Riders on the map follow real streets, but their times come from the engine.** So a rider on a winding route looks a
  little faster than one on a straight route. One-way streets are ignored, and there is no traffic.
- **All demand is simulated**, and the rules were tuned with the surge at Chembur.
- Rain demand rests on only 16 half hours of heavy rain in the data.

## The order data

These numbers describe the data the simulation is built on, not the 40 evenings. They come from
`analytics/prepare_data.py`: 115,255 simulated orders over 90 days.

- 29% of orders come from the 10 busiest of 99 areas.
- A normal evening brings 11.8 orders an hour to a store.
- Forecast error per half hour: LightGBM 1.90, the usual average 2.01, the last hour 2.28. The model is only slightly
  better than an average, and it does not predict surges. It only tells us what is normal.
- False alarms: 0.79 a day over all stores when checking at every order, as the page does.

## Running it

You need Node for the tests and Python for the analysis (we used Node 24 and Python 3.12). The page itself needs neither.

```powershell
node --test "tests/*.test.mjs"
node tests/benchmark.mjs
node tests/ideas.mjs
python analytics/build.py
```

- Run `benchmark.mjs` before `ideas.mjs`. The second one stops if its first and last step are not the benchmark's results.
- `build.py` joins the files in `source/` into `index.html`. It needs no extra packages.
- To prepare the order data again, install `analytics/requirements.txt` and run `analytics/prepare_data.py`.
- `analytics/prepare_map.py` refreshes the map. It downloads about 14 MB from OpenStreetMap once. You do not need it,
  because the result is saved in `source/map_data.json`.
- `node tests/explore.mjs` measures single ideas and longer roads. `node tests/tune.mjs` is how the settings were found,
  on seeds 1 to 20.

| Where | What |
|---|---|
| `index.html` | The finished page, about 730 KB. Built, so do not edit it |
| `source/engine.js` | The simulation and every decision. The page, the tests and the benchmark all use this one file |
| `source/live.js`, `city.js`, `art.js` | The live map: controls and popups, streets and routes, riders and rain |
| `source/dashboard.js`, `charts.js`, `paper.js`, `evening.js` | The dashboard, its charts, the 3D city and the evening it plays |
| `source/app.js`, `page.js`, `pictures.js` | The three pages, shared helpers, and the drawings for How it works |
| `source/benchmark.json`, `ideas.json` | The published results |
| `analytics/` | Data preparation, map preparation, build |
| `tests/` | Tests, benchmark, tuning |
| `data/` | The simulated dataset |
| `screenshots/` | Pictures of the page on a laptop and at phone size |

## Putting it on Vercel

Import the repository, choose "Other" as the framework, and leave the build command and output folder empty. Vercel then
serves `index.html` as it is. `.vercelignore` keeps everything else off the server. No keys or settings are needed.

## Credits

- Map: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), Open Database Licence (ODbL). 76 of 99 areas
  have a name because OpenStreetMap has a named place inside them. The download used the Overpass API.
- Font: [Anek Latin](https://github.com/EkType/Anek) by Ek Type, SIL Open Font Licence, from `@fontsource-variable/anek-latin`,
  cut down to the characters we use with fontTools. The licence is in [source/font/OFL.txt](source/font/OFL.txt).
- Python: pandas, NumPy, SciPy, H3, LightGBM, Shapely. Page and tests: no libraries.
- Riders, stores and icons are our own drawings.
