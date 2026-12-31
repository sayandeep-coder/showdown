# Surge Dispatch

When one small grocery store suddenly gets 20 times its normal orders, the stores nearby help.
A prototype for Showdownn 2.0, NIT Durgapur, Logistics problem 01. It covers 8 dark stores in Mumbai.

Open [index.html](index.html). It is one file and needs no internet.

**Orders, riders, stock and weather are simulated, and the 8 store positions are representative. The map and its streets
are real (OpenStreetMap).** Live traffic and one-way streets are not in the model. Nothing on the live map is a
recording: the dispatch engine runs in the browser.

![The dashboard: the 3D city and the main results](screenshots/dashboard-top.png)

## The page

**Dashboard** opens first and shows **saved results**: averages of 40 simulated evenings, measured before with
`tests/benchmark.mjs`. They do not change with the live map.

- At the top, two paper models of the city play one evening, without and with Surge Dispatch. Below them are the four
  main results and the 240 test runs.
- Then all four methods side by side, also where another method is better. The buttons change the surge and the weather.
  **Run it live** opens the same situation on the live map.
- The trade-off with earliest arrival, which loses fewer orders, has its own table.
- Further down: areas that lose, spoiled food, why orders are lost, what is simulated, and two CSV files with the results.
- Differences between percentages are in percentage points, taken before rounding.

**Live map** runs **one evening while you watch**.

| Part | What it does |
|---|---|
| Pick an evening | Normal evening, 20× surge, 25× surge, surge in heavy rain, store closes. Each starts again at 18:35 with the same orders |
| Numbers | The two sides of the running evening. More controls: surge, rain, another store, closing a store, the ideas as switches |
| Decisions | Every decision of the engine with its time and stores: surges, redirected orders, riders, grouped trips, refused, cancelled and lost orders, closed stores |
| Why | One order: the parts of the estimate, every store that was compared, its stock and free riders, and why it was not chosen |
| What if | Copies this moment and tries four strategies, each in the same 3 possible futures over the next 20 minutes. An estimate, not a prediction. The running evening does not change |
| Play, speed, start again | Under the map. One second is one minute at 1× |

- The 20×, 25× and rain evenings are number 1039 of the 40 benchmark evenings, the one closest to the average. A test proves
  that the live map ends with the saved score. In "store closes", Chembur closes at 18:45 in the middle of a 20× surge.
  That evening is not part of the benchmark.
- An address such as `index.html#live/20x-rain` opens a situation directly.
- Click an area to see how long an order takes from each nearby store. Click a store, or a rider, for its details.
- Drag to move, scroll or pinch to zoom. With the map in focus: arrow keys, `+`, `-`, `0` for all stores, `B` for the
  next rider, `A` for the next busy area, space to pause, `Esc` to close.
- **On time** counts only orders that were placed at least 15 minutes ago, so both sides are judged on the same orders.
  It says "Too early to say" until 15 minutes after a surge starts and 20 orders are old enough.

**How it works** explains the four ideas, and counts the orders on time after each one.

## What works, and what is not built

| Works today, in this page | Not built yet |
|---|---|
| The dispatch engine, with all four ideas and early refusals | A link to real stores, stock systems or rider apps |
| Surges, heavy rain and store closures that you can switch on | Live orders and live weather: both are simulated |
| Rides along real OpenStreetMap streets | Live traffic, jams and one-way streets |
| Decisions, reasons, what-if, saved benchmark and CSV files | A server, a database, accounts |

It uses no AI model while it runs. LightGBM was used once, before, to describe a normal evening.

## How the benchmark was made

1. **Evenings.** 40 simulated evenings (seeds 1001 to 1040) in 6 situations: 15, 20 and 25 times the orders at Chembur,
   each in dry weather and in heavy rain. That makes 240 test runs for each method.
2. **Tuning.** The settings were chosen on seeds 1 to 20 only. The 40 evenings were never used for it.
3. **Same start.** In a run, all four methods get the same orders, riders, stock and rain.
4. **What counts.** Every order placed from 18:30 to 19:30. The clock runs on until each one is delivered or lost.
5. **On time.** At the door within 15 minutes, as a share of all orders placed. A lost order counts as not on time.
6. **Lost.** The customer cancelled because the order was still in the store after 30 minutes, an item was out of stock,
   no open store was near enough, or the order was refused early. Only Surge Dispatch refuses early. No store closes in
   the benchmark, so closures cost no orders there. On the live map they can.
7. **Repeatable.** `node tests/benchmark.mjs` writes the same `source/benchmark.json` every time.

## Results

Every number here and on the dashboard comes from these 40 evenings. Each cell reads: nearest rider / simple grouping / earliest arrival /
**Surge Dispatch**.

- **Nearest rider**: the nearest store and its first free rider, one order for each trip. The page calls it "without".
- **Simple grouping**: the nearest store. Riders wait up to 3 minutes to take up to 3 orders together.
- **Earliest arrival**: each order goes to the store that can deliver it first. Riders take up to 3 waiting orders. It does
  not look at other customers.

| Average of 40 evenings | 15x dry | 15x rain | 20x dry | 20x rain | 25x dry | 25x rain |
|---|---|---|---|---|---|---|
| Orders on time, % | 49.7 / 35.5 / 70.4 / **81.4** | 43.5 / 29.6 / 33.0 / **54.3** | 42.5 / 30.1 / 52.1 / **69.2** | 38.1 / 25.8 / 24.6 / **45.5** | 37.4 / 26.4 / 39.3 / **58.3** | 34.2 / 23.0 / 20.1 / **39.3** |
| Near the busy store, % | 11.1 / 8.7 / 52.1 / **70.8** | 6.2 / 5.9 / 13.3 / **33.9** | 8.4 / 6.1 / 31.1 / **54.9** | 4.8 / 4.2 / 9.3 / **25.1** | 6.6 / 4.7 / 21.1 / **42.2** | 3.9 / 3.2 / 7.2 / **20.2** |
| Everywhere else, % | 94.1 / 66.4 / 91.6 / **93.8** | 76.0 / 50.2 / 50.1 / **72.1** | 94.1 / 66.4 / 84.0 / **91.2** | 76.0 / 50.2 / 41.9 / **68.5** | 94.1 / 66.4 / 72.7 / **88.0** | 76.0 / 50.2 / 37.9 / **65.5** |
| Average minutes | 14.8 / 19.6 / 13.4 / **14.0** | 16.2 / 21.1 / 22.0 / **17.9** | 14.1 / 19.0 / 16.2 / **16.5** | 15.6 / 20.2 / 26.1 / **19.3** | 13.9 / 18.9 / 18.9 / **18.5** | 15.5 / 20.0 / 28.1 / **20.1** |
| Slowest 10% take over, min | 31.7 / 35.4 / 21.1 / **24.5** | 31.9 / 37.7 / 37.2 / **36.5** | 28.6 / 34.1 / 26.5 / **32.7** | 29.7 / 35.7 / 43.8 / **39.2** | 28.1 / 33.7 / 30.4 / **37.0** | 29.4 / 35.2 / 47.2 / **39.8** |
| Lost orders, % | 28.4 / 21.6 / 0.0 / **1.5** | 31.1 / 26.1 / 0.9 / **14.9** | 41.5 / 36.3 / 0.0 / **4.5** | 40.9 / 37.5 / 6.1 / **22.4** | 49.0 / 44.5 / 0.1 / **9.1** | 47.3 / 44.4 / 13.9 / **29.7** |
| ... refused early, % | 0.0 / 0.0 / 0.0 / **0.0** | 0.0 / 0.0 / 0.0 / **4.9** | 0.0 / 0.0 / 0.0 / **0.8** | 0.0 / 0.0 / 0.0 / **11.0** | 0.0 / 0.0 / 0.0 / **3.5** | 0.0 / 0.0 / 0.0 / **17.7** |
| Spoiled cold food, % | 1.7 / 5.2 / 3.0 / **1.3** | 3.8 / 9.0 / 18.2 / **2.1** | 1.3 / 3.9 / 5.5 / **1.4** | 2.9 / 7.0 / 23.4 / **1.9** | 0.9 / 3.3 / 8.6 / **1.3** | 2.5 / 6.2 / 22.8 / **1.6** |
| Idle rider time, % | 68 / 73 / 58 / **59** | 38 / 49 / 24 / **34** | 69 / 74 / 52 / **55** | 38 / 49 / 20 / **33** | 69 / 74 / 46 / **53** | 38 / 49 / 18 / **33** |
| Orders per trip | 1.0 / 1.9 / 1.2 / **1.2** | 1.0 / 1.9 / 1.6 / **1.2** | 1.0 / 1.8 / 1.4 / **1.3** | 1.0 / 1.9 / 1.8 / **1.3** | 1.0 / 1.8 / 1.5 / **1.3** | 1.0 / 1.9 / 1.8 / **1.3** |
| Longest queue, orders | 69 / 66 / 35 / **42** | 82 / 79 / 54 / **58** | 92 / 90 / 55 / **65** | 105 / 102 / 80 / **71** | 110 / 107 / 76 / **84** | 122 / 119 / 105 / **79** |
| Evenings ahead of nearest rider | 40 of 40 | 40 of 40 | 40 of 40 | 39 of 40 | 40 of 40 | 36 of 40 |
| Evenings ahead of earliest arrival | 40 of 40 | 40 of 40 | 40 of 40 | 40 of 40 | 40 of 40 | 40 of 40 |

### Test runs won, on one measure

**These wins count only orders delivered within 15 minutes.** They say nothing about lost orders.

- More of them than nearest rider in **235 of 240** test runs. The other 5 are all in heavy rain: 2 were equal, and 3 were
  worse, by 1, 2 and 7 orders. The dashboard shows them in red and grey.
- More of them than earliest arrival in **240 of 240** test runs.

### The trade-off: on time, or not lost

**Earliest arrival is better at accepting orders.** It never refuses one, and it loses fewer than Surge Dispatch in all 6
situations. But more of its orders come late, and in heavy rain about a fifth of them arrive spoiled. Surge Dispatch gives up
some orders, so that more of the others arrive within 15 minutes.

| | On time, %: earliest arrival | On time, %: Surge Dispatch (points) | Lost, %: earliest arrival | Lost, %: Surge Dispatch (points) |
|---|---|---|---|---|
| 15x dry | 70.4 | **81.4** (+11.0) | **0.0** | 1.5 (+1.5) |
| 15x rain | 33.0 | **54.3** (+21.3) | **0.9** | 14.9 (+14.0) |
| 20x dry | 52.1 | **69.2** (+17.2) | **0.0** | 4.5 (+4.5) |
| 20x rain | 24.6 | **45.5** (+20.8) | **6.1** | 22.4 (+16.4) |
| 25x dry | 39.3 | **58.3** (+19.0) | **0.1** | 9.1 (+9.0) |
| 25x rain | 20.1 | **39.3** (+19.2) | **13.9** | 29.7 (+15.8) |

If it matters most that no order is lost, earliest arrival is the better choice in this simulation. If the 15 minutes
matter most, Surge Dispatch is.

### Where Surge Dispatch is worse

- **Quiet areas.** They share their riders and packers, so fewer of their orders are on time, most of all in rain.
- **Lost orders, compared with earliest arrival.** See the table above. In dry weather its queue is shorter too.
- **Average minutes, everywhere except 15x in dry weather.** Nearest rider looks fast partly because its slowest
  customers gave up and are not counted.
- **The slowest 10%, everywhere except 15x in dry weather.** We deliver late orders that nearest rider loses.
- **Refusals in rain.** At 25x in heavy rain it refuses 18 of 100 orders early.

### What each idea adds

Orders on time, %, as the ideas are switched on one after the other.

| | 15x dry | 15x rain | 20x dry | 20x rain | 25x dry | 25x rain |
|---|---|---|---|---|---|---|
| No idea: nearest rider | 49.7 | 43.5 | 42.5 | 38.1 | 37.4 | 34.2 |
| 1. Share the orders | 64.5 | 30.5 | 47.8 | 25.2 | 38.9 | 21.8 |
| 2. Share the riders | 65.4 | 30.5 | 51.1 | 25.2 | 42.7 | 21.8 |
| 3. Group the orders | 81.6 | 54.8 | 69.3 | 45.2 | 57.1 | 37.0 |
| 4. Pack at the right time | 81.4 | 54.3 | 69.2 | 45.5 | 58.3 | 39.3 |
| Spoiled cold food, step 3 → step 4 | 1.5 → 1.3 | 2.4 → 2.1 | 1.5 → 1.4 | 2.4 → 1.9 | 1.4 → 1.3 | 1.9 → 1.6 |

- Sharing orders without grouping makes a rainy evening worse, because the extra distance uses up the riders.
- **Packing at the right time hardly changes the orders on time.** It is there for cold food: a little less of it spoils.
- The last step is the complete engine. It also refuses an order at once if the best estimate is above 28 minutes, so
  step 4 shows the effect of both.
- One idea alone is not enough. At 20x in dry weather, grouping alone gives 43.7%, sharing riders 42.7% and sharing
  orders 47.8%. All together give 69.2%.

## How the engine decides

All of it is in [source/engine.js](source/engine.js), in this order.

1. **Notice.** It counts orders per store over 5 minutes. If that count would happen by chance less than once in 10,000
   times on a normal evening, it is a surge.
2. **Share the orders.** For every store within 5 km that has all the items, it plays the next minutes forward: packers,
   riders, streets. The nearest store wins unless another is clearly faster. During a surge, an order that a calm store
   can also deliver on time goes there, to spare the busy one. If every store is late, it takes the one that holds up
   other customers the least.
3. **Pack at the right time.** Frozen and chilled orders are not packed if they would only stand and wait for a rider.
4. **Group the orders.** It tries every group of 1 to 3 waiting orders in every sequence. Nobody joins a trip that would
   break another customer's promise or spoil their food.
5. **Share the riders.** A quiet store lends a rider if that is worth at least 1.6 orders on time. It always keeps four.
6. **Be honest.** If the best estimate is above 28 minutes, it refuses the order at once.

These are rules and exhaustive search over small choices, not a trained model and not a proven optimum.

The engine writes down what it saw for each decision. The panels Decisions and Why only read those notes.

| Time to notice a surge | 15x | 20x | 25x |
|---|---|---|---|
| Dry weather | 3.0 min | 2.6 min | 2.2 min |
| Heavy rain | 3.3 min | 2.8 min | 2.4 min |

## Assumptions

- The evening starts at 18:30. The live map opens at 18:35, after 5 simulated minutes.
- A surge builds for 2 minutes, holds for 20 and fades for 5. In the 40 evenings it starts at 18:35.
- Each store has 4 packers at 3 minutes an order, and 8 riders at 18 km/h. Handing over takes 1.5 minutes.
- Every ride follows the saved OpenStreetMap streets, by the shortest way. In heavy rain it takes 1.35 times as long, a
  quarter of the riders stop after their trip, and demand rises by 41%.
- A customer cancels if the order has not left the store after 30 minutes.
- Frozen food spoils 12 minutes after packing, chilled food after 25.

## Limits

- **The arrival estimates are too hopeful in a surge.** At 20x, orders near Chembur took 20.3 minutes on average when
  the engine had expected 16.3. In rain it was 25.0 instead of 19.9. More orders keep coming after the estimate is made.
- **No live traffic, no jams, no one-way streets.** Every street has the same speed.
- **The what-if is an estimate, not a prediction.** It tries only 3 possible futures and does not know the real one. In 24 checks during a 20x surge it was off by 5.7
  points of orders on time on average, and by 15 at most (`node tests/whatif.mjs`).
- **All demand is simulated**, and the rules were tuned with the surge at Chembur.
- Rain demand rests on only 16 half hours of heavy rain in the data.

## The order data

These numbers describe the data the simulation is built on, not the 40 evenings. They come from
`analytics/prepare_data.py`: 115,255 synthetic orders over 90 days, 8 stores and 99 demand areas.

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
- `node tests/explore.mjs` measures each idea alone. `node tests/whatif.mjs` checks the what-if against what then
  happens. `node tests/tune.mjs` is how the settings were found, on seeds 1 to 20.

| Where | What |
|---|---|
| `index.html` | The finished page, about 820 KB. Built, so do not edit it |
| `source/engine.js` | The simulation and every decision. The page, the tests and the benchmark all use this one file |
| `source/scenarios.js` | The ready-made evenings |
| `source/live.js`, `city.js`, `art.js` | The live map: controls and popups, streets and routes, riders and rain |
| `source/desk.js`, `decisions.js`, `explain.js`, `whatif.js` | The panel beside the map: the list of decisions, the reasons, and the what-if |
| `source/dashboard.js`, `charts.js`, `csv.js`, `paper.js`, `evening.js` | The dashboard, its charts and files, the 3D city and the evening it plays |
| `source/app.js`, `page.js`, `pictures.js` | The three pages, shared helpers, and the drawings for How it works |
| `source/benchmark.json`, `ideas.json` | The published results |
| `analytics/` | Data preparation, map preparation, build |
| `tests/` | Tests, benchmark, tuning |
| `data/` | The simulated dataset |
| `screenshots/` | Pictures of the page on a laptop and at phone size |

## Putting it on Vercel

The page is one static file: no build step, no server, no keys, no settings. `.vercelignore` lets only `index.html` through.
Rebuild it first if you changed something in `source/`: `python analytics/build.py`.

**From this folder.** This uploads the files as they are on your computer. It needs Node 22 or newer.

```powershell
npm install -g vercel
```
```powershell
vercel login
```
```powershell
vercel
```

Accept the suggested answers and keep `./` as the folder. The first deployment of a new project is already the public one.
For later versions run `vercel --prod`.

**From GitHub.** Commit and push first, because Vercel only sees what is on GitHub.

1. On vercel.com choose Add New, then Project, and import the repository.
2. Framework preset: Other. Root directory: the repository itself.
3. Build command: switch on Override and leave it empty. Leave the output directory as it is.
4. Deploy. Vercel publishes the branch `main`. Other branches get a preview address. To publish another branch, change it
   under Settings, Environments, Production, Branch Tracking.

**Then check** that the address opens the dashboard, that `/#live/20x` still shows the map after a refresh, and that it works
on a phone.

## Credits

- Map: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), Open Database Licence (ODbL). 76 of 99 areas
  have a name because OpenStreetMap has a named place inside them. The download used the Overpass API.
- Font: [Anek Latin](https://github.com/EkType/Anek) by Ek Type, SIL Open Font Licence, from `@fontsource-variable/anek-latin`,
  cut down to the characters we use with fontTools. The licence is in [source/font/OFL.txt](source/font/OFL.txt).
- Python: pandas, NumPy, SciPy, H3, LightGBM, Shapely. Page and tests: no libraries.
- Riders, stores and icons are our own drawings.
