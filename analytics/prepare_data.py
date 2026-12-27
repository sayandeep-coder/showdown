"""
Turns the CSV files in data/ into source/web_data.json, the only data the page needs.

Run:  python analytics/prepare_data.py

Five parts, in the same order as main():
  1. hexagons     which areas order, and the outline of each area
  2. forecast     normal orders per store and half hour, learned with LightGBM
  3. comparison   is the forecast any better than simple averages?
  4. detector     how fast can we notice a surge, and how often are we wrong?
  5. samples      real rows from the dataset that the page draws live orders from

demand_factor, rain_demand_factor and popularity are never used as features. They are
the recipe the simulated orders were made with, so a model that saw them would be cheating.
"""
import json
import pathlib

import h3
import lightgbm as lgb
import numpy as np
import pandas as pd
from scipy.stats import poisson

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "source" / "web_data.json"

SEED = 7
TEST_DAYS = 14
EVENING = (18, 22)            # the hours the page can show
HEAVY_RAIN_MM = 7.5           # mm in one hour; India's weather office calls rain above this heavy
DETECT_WINDOW_MIN = 5
DETECT_P = 1e-4
DETECT_MIN_ORDERS = 6
SAMPLES_PER_STORE = 300

KM_PER_DEG_LAT = 110.57
FEATURES = ["store_id", "hour", "minute", "day_of_week", "is_weekend", "event_type",
            "rain_prev_hour_mm", "rain_forecast_mm", "orders_prev_30min", "orders_prev_60min",
            "orders_same_slot_yesterday", "orders_same_slot_last_week"]


def load():
    read = lambda name, **kw: pd.read_csv(DATA / f"{name}.csv", **kw)
    return {
        "stores": read("stores"), "products": read("products"), "inventory": read("inventory"),
        "riders": read("riders"), "events": read("events"),
        "orders": read("orders", parse_dates=["created_at"]), "items": read("order_items"),
        "demand": read("demand_30min", parse_dates=["slot_start"], keep_default_na=True),
        "weather": read("weather_hourly", parse_dates=["time"]),
    }


def make_projection(stores):
    """Latitude and longitude to kilometres east and north of the average store position."""
    lat0, lon0 = stores.lat.mean(), stores.lon.mean()
    km_per_deg_lon = 111.32 * np.cos(np.radians(lat0))
    return lambda lat, lon: ((np.asarray(lon) - lon0) * km_per_deg_lon,
                             (np.asarray(lat) - lat0) * KM_PER_DEG_LAT)


# ------------------------------------------------------------------ 1. hexagons
def hexagons(orders, project):
    days = orders.created_at.dt.normalize().nunique()
    per_day = (orders.groupby("h3_res8").size() / days).sort_values(ascending=False)
    cells = []
    for cell, rate in per_day.items():
        lat, lon = zip(*h3.cell_to_boundary(cell))
        x, y = project(lat, lon)
        cells.append({"id": cell, "perDay": round(float(rate), 2),
                      "outline": [[round(float(a), 3), round(float(b), 3)] for a, b in zip(x, y)]})
    top10 = per_day.head(10).sum() / per_day.sum()
    return cells, float(top10)


# ------------------------------------------------------------------ 2. forecast
def train_forecast(demand):
    d = demand.copy()
    d["store_id"] = d.store_id.astype("category")
    d["event_type"] = d.event_type.fillna("none").astype("category")
    first_test_day = d.slot_start.max().normalize() - pd.Timedelta(days=TEST_DAYS - 1)
    train, test = d[d.slot_start < first_test_day], d[d.slot_start >= first_test_day]
    model = lgb.LGBMRegressor(objective="poisson", n_estimators=300, learning_rate=0.03, num_leaves=15,
                              min_child_samples=80, subsample=0.8, subsample_freq=1, colsample_bytree=0.8,
                              random_state=SEED, n_jobs=1, deterministic=True, force_row_wise=True, verbose=-1)
    model.fit(train[FEATURES], train.orders_target)
    return model, train, test.assign(forecast=model.predict(test[FEATURES]))


def normal_levels(model, train, stores):
    """Forecast for a dry evening without events, averaged over the seven days of the week."""
    dry = train[(train.event_type == "none") & (train.rain_prev_hour_mm == 0) & (train.rain_forecast_mm == 0)]
    dry = dry[(dry.hour >= EVENING[0]) & (dry.hour < EVENING[1])]
    lags = [c for c in FEATURES if c.startswith("orders_")]
    rows = dry.groupby(["store_id", "hour", "minute", "day_of_week", "is_weekend"], observed=True)[lags].mean().reset_index()
    rows["event_type"] = pd.Categorical(["none"] * len(rows), categories=train.event_type.cat.categories)
    rows["rain_prev_hour_mm"] = rows["rain_forecast_mm"] = 0.0
    rows["per_hour"] = model.predict(rows[FEATURES]) * 2
    table = rows.groupby(["store_id", "hour", "minute"], observed=True).per_hour.mean().unstack(["hour", "minute"])
    table = table.sort_index(axis=1).loc[stores.store_id]
    slots = [f"{h:02d}:{m:02d}" for h, m in table.columns]
    return slots, table.round(2).values.tolist()


def rain_uplift(demand, weather):
    """Orders in heavy-rain evenings divided by what the same store, weekday and time sees when dry."""
    d = demand[(demand.hour >= 17) & (demand.hour < 23) & (demand.event_type.fillna("none") == "none")].copy()
    d["rain"] = d.slot_start.dt.floor("h").map(weather.set_index("time").precipitation)
    key = ["store_id", "hour", "minute", "day_of_week"]
    usual = d[d.rain == 0].groupby(key).orders_target.mean().rename("usual")
    heavy = d[d.rain >= HEAVY_RAIN_MM].join(usual, on=key).dropna(subset=["usual"])
    return float(heavy.orders_target.sum() / heavy.usual.sum()), int(heavy.slot_start.nunique())


# ------------------------------------------------------------------ 3. honest comparison
def compare_forecasts(train, test):
    usual = train.groupby(["store_id", "hour", "minute"], observed=True).orders_target.mean().rename("usual")
    t = test.join(usual, on=["store_id", "hour", "minute"])
    error = lambda guess: float((t.orders_target - guess).abs().mean())
    return {"lightgbm": error(t.forecast), "usualAverage": error(t.usual),
            "movingAverage60min": error(t.orders_prev_60min.astype(float) / 2)}


# ------------------------------------------------------------------ 4. surge detector
def is_surge(count, expected):
    """Would this many orders be a one-in-ten-thousand fluke at the normal level?"""
    return (count >= DETECT_MIN_ORDERS) & (poisson.sf(count - 1, expected) < DETECT_P)


def expected_in_window(test):
    """Forecast orders per 5 minutes, looked up by store and time."""
    level = test.set_index(["store_id", "slot_start"]).forecast.to_dict()
    return lambda store, when: level[(store, when.floor("30min"))] * DETECT_WINDOW_MIN / 30


def false_alarms(orders, test, expected):
    """Replay the 14 test days. Alarms within 30 minutes of each other at one store count once."""
    recent = orders[orders.created_at >= test.slot_start.min()]
    alarms = 0
    for store, group in recent.groupby("nearest_store_id"):
        times = group.created_at.sort_values().tolist()
        start, last_alarm = 0, times[0] - pd.Timedelta(days=1)
        for i, now in enumerate(times):        # the count can only rise when an order arrives
            while times[start] <= now - pd.Timedelta(minutes=DETECT_WINDOW_MIN):
                start += 1
            if is_surge(i - start + 1, expected(store, now)):
                if now - last_alarm > pd.Timedelta(minutes=30):
                    alarms += 1
                last_alarm = now
    return alarms / TEST_DAYS


def false_alarms_in_blocks(orders, test, expected):
    """The same test on separate 5-minute blocks. It looks better only because it checks far less
    often. We publish both, because the live detector checks all the time."""
    recent = orders[orders.created_at >= test.slot_start.min()]
    blocks = recent.groupby(["nearest_store_id", recent.created_at.dt.floor("5min")]).size()
    level = np.array([expected(store, when) for store, when in blocks.index])
    return float(is_surge(blocks.values, level).sum() / TEST_DAYS)


def time_to_detect(orders, test, expected, multiplier, build_up_min, rng, trials=800):
    """Add a surge on top of real test-day orders and time how long the detector needs."""
    recent = orders[orders.created_at >= test.slot_start.min()]
    by_store = {s: g.created_at.sort_values().values for s, g in recent.groupby("nearest_store_id")}
    days = pd.DatetimeIndex(test.slot_start.dt.normalize().unique())
    stores, waits = list(by_store), []
    for _ in range(trials):
        store = stores[rng.integers(len(stores))]
        begin = days[rng.integers(len(days))] + pd.Timedelta(minutes=float(rng.uniform(EVENING[0] * 60, EVENING[1] * 60 - 30)))
        level = expected(store, begin)
        horizon = 30.0
        n = rng.poisson(level / DETECT_WINDOW_MIN * (multiplier - 1) * horizon)
        extra = np.sort(rng.uniform(0, horizon, n))
        if build_up_min:                       # thin the first minutes so the surge grows in a straight line
            extra = extra[rng.uniform(size=len(extra)) < extra / build_up_min]
        around = by_store[store]
        around = (around - np.datetime64(begin)) / np.timedelta64(1, "m")
        around = around[(around > -DETECT_WINDOW_MIN) & (around < horizon)]
        arrivals = np.sort(np.concatenate([around, extra]))
        counts = np.arange(1, len(arrivals) + 1) - np.searchsorted(arrivals, arrivals - DETECT_WINDOW_MIN, side="right")
        hit = arrivals[is_surge(counts, level) & (arrivals > 0)]
        waits.append(hit[0] if len(hit) else np.nan)
    waits = np.array(waits)
    return {"medianMin": round(float(np.nanmedian(waits)), 2), "slowest10pctMin": round(float(np.nanpercentile(waits, 90)), 2),
            "missed": int(np.isnan(waits).sum()), "trials": trials}


# ------------------------------------------------------------------ 5. samples and store facts
def order_samples(orders, items, stores, cells, products, project):
    hours = orders.created_at.dt.hour
    evening = orders[(hours >= EVENING[0]) & (hours < EVENING[1])]
    cell_no = {c["id"]: i for i, c in enumerate(cells)}
    product_no = {p: i for i, p in enumerate(products.product_id)}
    out = []
    for store in stores.store_id:
        pick = evening[evening.nearest_store_id == store].sample(SAMPLES_PER_STORE, random_state=SEED).sort_values("order_id")
        lines = items[items.order_id.isin(pick.order_id)].groupby("order_id")
        baskets = {oid: [[product_no[p], int(q)] for p, q in zip(g.product_id, g.quantity)] for oid, g in lines}
        x, y = project(pick.customer_lat, pick.customer_lon)
        out.append([[round(float(a), 3), round(float(b), 3), cell_no[h], baskets[oid]]
                    for a, b, h, oid in zip(x, y, pick.h3_res8, pick.order_id)])
    return out


def cold_chain(product):
    if product.category == "Frozen":
        return "frozen"
    if product.category == "Dairy" and "Eggs" not in product.product_name:
        return "chilled"
    return "ambient"


def store_facts(d, project):
    stores, products = d["stores"], d["products"]
    x, y = project(stores.lat, stores.lon)
    stock = d["inventory"].pivot(index="store_id", columns="product_id", values="stock_on_hand")
    stock = stock.loc[stores.store_id, products.product_id]
    crew = d["riders"][(d["riders"]["shift"] == "evening") & (d["riders"].active_by_default == 1)]
    return [{"id": int(s.store_id), "name": s.store_name, "x": round(float(x[i]), 3), "y": round(float(y[i]), 3),
             "pickers": int(s.pickers_on_shift), "pickMin": float(s.pick_minutes_per_order),
             "riders": crew[crew.store_id == s.store_id].sort_values("rider_number").rider_id.tolist(),
             "stock": [int(v) for v in stock.loc[s.store_id]]} for i, s in enumerate(stores.itertuples())]


# ------------------------------------------------------------------ main
def main():
    d = load()
    project = make_projection(d["stores"])
    rng = np.random.default_rng(SEED)

    cells, top10 = hexagons(d["orders"], project)
    print(f"Hexagons with orders           {len(cells)}")
    print(f"Orders in the 10 busiest       {top10:.1%}")

    model, train, test = train_forecast(d["demand"])
    slots, per_hour = normal_levels(model, train, d["stores"])
    uplift, heavy_slots = rain_uplift(d["demand"], d["weather"])
    print(f"Normal evening level           {np.mean(per_hour):.1f} orders per hour per store")
    print(f"Heavy rain raises orders by    {uplift - 1:.0%} ({heavy_slots} half hours above {HEAVY_RAIN_MM} mm)")

    errors = compare_forecasts(train, test)
    for name, value in errors.items():
        print(f"Average error, {name:<19} {value:.2f} orders per half hour")

    expected = expected_in_window(test)
    alarms = false_alarms(d["orders"], test, expected)
    alarms_blocks = false_alarms_in_blocks(d["orders"], test, expected)
    print(f"False alarms, all stores       {alarms:.2f} per day checking at every order, {alarms_blocks:.2f} in separate 5-minute blocks")
    detection = []
    for m in (15, 20, 25):
        sudden = time_to_detect(d["orders"], test, expected, m, 0, rng)
        gradual = time_to_detect(d["orders"], test, expected, m, 2, rng)
        detection.append({"surge": m, "sudden": sudden, "gradual": gradual})
        print(f"Time to detect {m}x             {sudden['medianMin']:.1f} min if sudden, {gradual['medianMin']:.1f} min if it builds over 2 min")

    products = d["products"]
    web = {
        "about": "Built by analytics/prepare_data.py. Everything except store coordinates is simulated.",
        "stores": store_facts(d, project),
        "products": [{"name": p.product_name, "cold": cold_chain(p)} for p in products.itertuples()],
        "hexagons": cells,
        "normal": {"slots": slots, "ordersPerHour": per_hour},
        "rainUplift": round(uplift, 3),
        "samples": order_samples(d["orders"], d["items"], d["stores"], cells, products, project),
        "findings": {
            "orders": len(d["orders"]), "days": int(d["orders"].created_at.dt.normalize().nunique()), "testDays": TEST_DAYS,
            "hexagons": len(cells), "top10Share": round(top10, 4), "forecastError": {k: round(v, 3) for k, v in errors.items()},
            "normalPerHour": round(float(np.mean(per_hour)), 2), "heavyRainMm": HEAVY_RAIN_MM, "heavyRainSlots": heavy_slots,
            "falseAlarmsPerDay": round(alarms, 3),
            "falseAlarmsPerDayInBlocks": round(alarms_blocks, 3), "detection": detection,
        },
        "detector": {"windowMin": DETECT_WINDOW_MIN, "p": DETECT_P, "minOrders": DETECT_MIN_ORDERS},
    }
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(web, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
