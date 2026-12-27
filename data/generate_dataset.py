"""
Simulated quick-commerce dataset for the dark-store surge project (Mumbai, 8 stores).

Run:            python generate_dataset.py
With real rain: python generate_dataset.py --weather open_meteo_mumbai.csv

The weather file needs hourly rows from START for DAYS days, with the Open-Meteo
columns time, temperature_2m and precipitation. Orders are regenerated to match it.

Needs: pip install numpy pandas h3
Every assumption is in the settings below. Same SEED = same dataset.
"""
import argparse
import io
import pathlib

import h3
import numpy as np
import pandas as pd

OUT = pathlib.Path(__file__).resolve().parent
SEED = 2027
START, DAYS = "2026-07-01", 90
OPEN_H, CLOSE_H = 6, 24
H3_RES = 8

# ---------------------------------------------------------------- stores
# id, name, lat, lon, area demand factor
STORES = [
    (30860, "Ghatkopar West", 19.0882376, 72.8967225, 1.15),
    (33503, "Ghatkopar East", 19.0825794, 72.9102582, 1.05),
    (34556, "Chembur", 19.0713153, 72.9006132, 1.15),
    (31225, "Powai", 19.1182329, 72.9076071, 1.25),
    (34272, "Bhandup West (South)", 19.1288031, 72.9270062, 0.85),
    (34410, "Bhandup West (North)", 19.148135644128928, 72.93126857576884, 0.85),
    (31287, "Mulund West", 19.1649574, 72.9393033, 0.95),
    (30673, "Govandi-Deonar", 19.0482406, 72.9156335, 0.75),
]
HOT_STORES = (30860, 34556)          # the demo surge is centred here
PICKERS, PICK_MIN = 4, 3.0           # pickers on shift, minutes to pick one order
RIDERS_DEFAULT, RIDERS_MAX = 8, 10   # riders per store per shift
RIDER_KMH = 18.0

# Approximate neighbourhood centres used to place customers: lat, lon, weight
AREAS = {
    30860: [(19.0955, 72.8935, 1.0), (19.0890, 72.8985, 1.2), (19.0825, 72.8935, 0.7)],
    33503: [(19.0815, 72.9125, 1.1), (19.0800, 72.9045, 0.7), (19.0870, 72.9085, 1.0)],
    34556: [(19.0635, 72.9000, 1.2), (19.0690, 72.8960, 0.9), (19.0740, 72.9030, 0.7)],
    31225: [(19.1175, 72.9100, 1.5), (19.1115, 72.8960, 0.9), (19.1115, 72.9220, 0.7)],
    34272: [(19.1300, 72.9255, 1.0), (19.1360, 72.9300, 0.8)],
    34410: [(19.1445, 72.9340, 1.1), (19.1510, 72.9290, 0.8)],
    31287: [(19.1710, 72.9480, 1.2), (19.1660, 72.9390, 0.8), (19.1575, 72.9420, 0.7)],
    30673: [(19.0550, 72.9130, 1.0), (19.0470, 72.9100, 0.9)],
}
SPREAD_KM = 0.45

# ---------------------------------------------------------------- demand
# orders per hour for an average store on a normal weekday, hour 6 to 23
HOURLY = dict(zip(range(6, 24), [3, 6, 8, 8, 7, 7, 8, 8, 6, 5, 6, 8, 10, 12, 12, 10, 7, 4]))
DOW = [0.95, 0.94, 0.96, 0.98, 1.06, 1.18, 1.22]    # Monday to Sunday
RAIN_MAX_UPLIFT = 0.55       # heavy rain adds up to 55% (evening), about 60% of that by day
EVENTS = [                   # date, name, type, demand factor, from hour, to hour
    ("2026-07-12", "Simulated big match 1", "match", 1.35, 18, 23),
    ("2026-08-02", "Simulated big match 2", "match", 1.35, 18, 23),
    ("2026-08-15", "Independence Day", "holiday", 1.20, 8, 22),
    ("2026-08-28", "Raksha Bandhan", "festival", 1.35, 8, 21),
    ("2026-09-04", "Janmashtami", "festival", 1.25, 10, 23),
    ("2026-09-14", "Ganesh Chaturthi", "festival", 1.45, 7, 22),
    ("2026-09-20", "Simulated big match 3", "match", 1.35, 18, 23),
]

# ---------------------------------------------------------------- products
# name, category, estimated MRP, popularity, rain factor, shelf life (days), often bought in 2+
PRODUCTS = [
    ("Toned Milk 500 ml", "Dairy", 30, 10, 1.1, 2, 1), ("Bread 400 g", "Bakery", 45, 7, 1.3, 4, 0),
    ("Eggs 6 pack", "Dairy", 60, 6, 1.2, 14, 0), ("Curd 400 g", "Dairy", 45, 5, 0.9, 7, 0),
    ("Paneer 200 g", "Dairy", 95, 4, 1.1, 7, 0), ("Butter 100 g", "Dairy", 62, 3, 1.1, 90, 0),
    ("Onion 1 kg", "Vegetables", 40, 6, 1.2, 10, 0), ("Potato 1 kg", "Vegetables", 35, 5, 1.2, 14, 0),
    ("Tomato 500 g", "Vegetables", 30, 5, 1.0, 5, 0), ("Ginger 100 g", "Vegetables", 20, 3, 1.5, 14, 0),
    ("Banana 6 pcs", "Fruits", 45, 4, 0.8, 4, 0), ("Rice 1 kg", "Staples", 75, 3, 1.0, 180, 0),
    ("Atta 5 kg", "Staples", 260, 2, 1.0, 90, 0), ("Toor Dal 1 kg", "Staples", 160, 2, 1.0, 180, 0),
    ("Besan 500 g", "Staples", 60, 2, 2.0, 120, 0), ("Tea 250 g", "Beverages", 140, 3, 1.6, 365, 0),
    ("Cola 750 ml", "Beverages", 40, 4, 0.7, 180, 1), ("Instant Noodles 4 pack", "Snacks", 60, 5, 1.8, 240, 0),
    ("Potato Chips 90 g", "Snacks", 40, 5, 1.3, 120, 1), ("Ice Cream 500 ml", "Frozen", 150, 3, 0.4, 180, 0),
    ("Mosquito Repellent Refill", "Household", 85, 2, 1.6, 730, 0), ("AA Batteries 4 pack", "Household", 90, 1, 2.0, 1460, 0),
    ("Umbrella", "Rainwear", 349, 0.5, 8.0, 1825, 0), ("Raincoat", "Rainwear", 499, 0.3, 8.0, 1825, 0),
]

KM_LAT = 110.57
KM_LON = 111.32 * np.cos(np.radians(19.1))


def stores_df():
    s = pd.DataFrame(STORES, columns=["store_id", "store_name", "lat", "lon", "demand_factor"])
    s["h3_res8"] = [h3.latlng_to_cell(a, b, H3_RES) for a, b in zip(s.lat, s.lon)]
    s["pickers_on_shift"], s["pick_minutes_per_order"] = PICKERS, PICK_MIN
    s["pick_capacity_per_hour"] = int(PICKERS * 60 / PICK_MIN)
    s["riders_on_shift"], s["service_radius_km"] = RIDERS_DEFAULT, 6.0
    s["opens_at"], s["closes_at"] = "06:00", "24:00"
    return s


def nearest_store(lat, lon, s):
    dx = (lon[:, None] - s.lon.values) * KM_LON
    dy = (lat[:, None] - s.lat.values) * KM_LAT
    return s.store_id.values[np.hypot(dx, dy).argmin(1)]


def simulated_weather(rng):
    """Hourly monsoon rain: wet and dry spells, heavier in July than in September."""
    t = pd.date_range(START, periods=DAYS * 24, freq="h")
    month_mm = {7: 850, 8: 560, 9: 380}
    spell, wet, rain = 0.0, False, np.zeros(len(t))
    for i, ts in enumerate(t):
        if i % 24 == 0:
            spell = 0.75 * spell + rng.normal(0, 0.55)
        p_start = np.clip(0.10 * np.exp(spell), 0.01, 0.6)
        wet = rng.random() < (0.78 if wet else p_start)
        if wet:
            rain[i] = rng.gamma(0.7, 4.0) * np.exp(0.5 * spell)
    for m, mm in month_mm.items():
        k = t.month == m
        if rain[k].sum() > 0:
            rain[k] *= mm * (k.sum() / 24 / 30.5) / rain[k].sum()
    rain = np.minimum(rain, 60).round(1)
    temp = 28 + 2.2 * np.sin((t.hour.values - 9) / 24 * 2 * np.pi) - 1.5 * (rain > 1) + rng.normal(0, 0.4, len(t))
    return pd.DataFrame({"time": t, "temperature_2m": temp.round(1), "precipitation": rain})


def load_weather(path):
    text = pathlib.Path(path).read_text(encoding="utf-8-sig").splitlines()
    first = next(i for i, line in enumerate(text) if line.lower().startswith("time"))
    w = pd.read_csv(io.StringIO("\n".join(text[first:])))
    w.columns = [c.split(" (")[0].strip() for c in w.columns]
    w["time"] = pd.to_datetime(w["time"])
    w = w[["time", "temperature_2m", "precipitation"]]
    need = pd.date_range(START, periods=DAYS * 24, freq="h")
    w = w.set_index("time").reindex(need)
    if w.precipitation.isna().any():
        raise SystemExit(f"Weather file must cover every hour from {need[0]} to {need[-1]}")
    return w.rename_axis("time").reset_index()


def place_customers(rng, zones):
    lat, lon = np.empty(len(zones)), np.empty(len(zones))
    for sid, areas in AREAS.items():
        k = np.where(zones == sid)[0]
        a = np.array(areas)
        pick = rng.choice(len(a), len(k), p=a[:, 2] / a[:, 2].sum())
        off = np.clip(rng.normal(0, SPREAD_KM, (len(k), 2)), -2 * SPREAD_KM, 2 * SPREAD_KM)
        lat[k] = a[pick, 0] + off[:, 0] / KM_LAT
        lon[k] = a[pick, 1] + off[:, 1] / KM_LON
    return lat.round(6), lon.round(6)


def make_items(rng, order_ids, raining, prod):
    n = np.minimum(1 + rng.poisson(1.9, len(order_ids)), 8)
    base = prod.popularity.values
    logw = np.log(np.where(raining[:, None], base * prod.rain_demand_factor.values, base))
    rank = np.argsort(-(logw + rng.gumbel(size=(len(order_ids), len(prod)))), axis=1)
    rows = np.repeat(np.arange(len(order_ids)), n)
    pos = np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)
    p = rank[rows, pos]
    many = prod.often_multiple.values[p] == 1
    qty = 1 + np.where(many, rng.binomial(2, 0.4, len(p)), rng.binomial(1, 0.08, len(p)))
    return pd.DataFrame({"order_id": order_ids[rows], "product_id": prod.product_id.values[p],
                         "quantity": qty, "unit_price_inr": prod.mrp_inr.values[p]})


def finish_orders(o, items, s):
    g = items.assign(v=items.quantity * items.unit_price_inr).groupby("order_id")
    o["item_count"] = o.order_id.map(g.quantity.sum())
    o["order_value_inr"] = o.order_id.map(g.v.sum())
    o["h3_res8"] = [h3.latlng_to_cell(a, b, H3_RES) for a, b in zip(o.customer_lat, o.customer_lon)]
    o["nearest_store_id"] = nearest_store(o.customer_lat.values, o.customer_lon.values, s)
    return o


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weather")
    args = ap.parse_args()
    rng = np.random.default_rng(SEED)
    s = stores_df()

    prod = pd.DataFrame(PRODUCTS, columns=["product_name", "category", "mrp_inr", "popularity",
                                           "rain_demand_factor", "shelf_life_days", "often_multiple"])
    prod.insert(0, "product_id", np.arange(101, 101 + len(prod)))

    weather_rng = np.random.default_rng(SEED + 1)
    w = load_weather(args.weather) if args.weather else simulated_weather(weather_rng)
    w["source"] = "supplied file" if args.weather else "simulated"

    ev = pd.DataFrame(EVENTS, columns=["date", "event_name", "event_type", "demand_factor", "from_hour", "to_hour"])

    # ---- 90 days of orders, in 30-minute slots
    slots = pd.date_range(START, periods=DAYS * 48, freq="30min")
    slots = slots[(slots.hour >= OPEN_H) & (slots.hour < CLOSE_H)]
    hour = slots.hour.values + slots.minute.values / 60
    hx = np.arange(6, 25)
    curve = np.interp(hour + 0.25, hx + 0.5, [HOURLY[h] for h in range(6, 24)] + [2]) / 2
    rain = w.set_index("time").precipitation.reindex(slots.floor("h")).values
    evening = np.where((hour >= 17) & (hour < 23), 1.0, 0.6)
    rain_f = 1 + RAIN_MAX_UPLIFT * evening * (1 - np.exp(-rain / 5))
    ev_f, ev_type = np.ones(len(slots)), np.full(len(slots), "none", dtype=object)
    for d, _, kind, f, h0, h1 in EVENTS:
        k = (slots.normalize() == pd.Timestamp(d)) & (hour >= h0) & (hour < h1)
        ev_f[k], ev_type[k] = f, kind
    dow_f = np.array(DOW)[slots.dayofweek]
    growth = 1 + 0.10 * np.arange(len(slots)) / len(slots)
    day_no = (slots.normalize() - pd.Timestamp(START)).days.values
    day_f = np.exp(rng.normal(0, 0.07, DAYS))[day_no]

    parts, true_rate = [], {}
    for sid, *_, factor in STORES:
        noise = np.zeros(len(slots))
        for i in range(1, len(slots)):
            noise[i] = 0.8 * noise[i - 1] + rng.normal(0, 0.10)
        spike = np.ones(len(slots))
        for i in np.where(rng.random(len(slots)) < 0.004)[0]:
            spike[i:i + rng.integers(2, 5)] = rng.uniform(1.5, 2.2)
        rate = factor * curve * dow_f * rain_f * ev_f * growth * day_f * np.exp(noise) * spike
        n = rng.poisson(rate)
        idx = np.repeat(np.arange(len(slots)), n)
        parts.append(pd.DataFrame({"slot": idx, "zone": sid}))
    o = pd.concat(parts, ignore_index=True)
    o["created_at"] = slots[o.slot] + pd.to_timedelta(rng.integers(0, 1800, len(o)), unit="s")
    o = o.sort_values("created_at", ignore_index=True)
    o["order_id"] = np.arange(1_000_001, 1_000_001 + len(o))
    o["customer_lat"], o["customer_lon"] = place_customers(rng, o.zone.values)
    items = make_items(rng, o.order_id.values, rain[o.slot.values] > 0.5, prod)
    o = finish_orders(o, items, s)
    orders = o[["order_id", "created_at", "customer_lat", "customer_lon", "h3_res8",
                "nearest_store_id", "item_count", "order_value_inr"]]

    # ---- forecasting table: only columns known at the start of each slot, plus the target
    cnt = o.groupby(["slot", "nearest_store_id"]).size().unstack(fill_value=0)
    cnt = cnt.reindex(index=range(len(slots)), columns=s.store_id.values, fill_value=0)
    per_day = (CLOSE_H - OPEN_H) * 2
    fc = np.maximum(0, rain * np.exp(rng.normal(0, 0.35, len(slots))) + np.where(rng.random(len(slots)) < 0.08, rng.exponential(2, len(slots)), 0))
    prev_rain = w.set_index("time").precipitation.shift(1).reindex(slots.floor("h")).values
    d30 = []
    for sid in s.store_id:
        y = cnt[sid].astype(float).reset_index(drop=True)
        since_open = np.arange(len(slots)) % per_day       # recent-order lags restart each morning
        p1 = y.shift(1).where(since_open >= 1, 0)
        p2 = y.shift(2).where(since_open >= 2, 0)
        d30.append(pd.DataFrame({
            "slot_start": slots, "store_id": sid, "hour": slots.hour, "minute": slots.minute,
            "day_of_week": slots.dayofweek, "is_weekend": (slots.dayofweek >= 5).astype(int),
            "event_type": ev_type, "rain_prev_hour_mm": prev_rain, "rain_forecast_mm": fc.round(1),
            "orders_prev_30min": p1, "orders_prev_60min": p1 + p2,
            "orders_same_slot_yesterday": y.shift(per_day), "orders_same_slot_last_week": y.shift(7 * per_day),
            "orders_target": y.astype(int)}))
    d30 = pd.concat(d30).sort_values(["slot_start", "store_id"], ignore_index=True)
    lag = [c for c in d30 if c.startswith("orders_")]
    d30[lag] = d30[lag].astype("Int64")

    # ---- stock at the start of the live demo (18:00)
    sold = items.merge(o[["order_id", "nearest_store_id"]]).groupby(["nearest_store_id", "product_id"]).quantity.sum() / DAYS
    inv = sold.rename("avg_daily_units").reset_index().rename(columns={"nearest_store_id": "store_id"})
    inv = inv.merge(prod[["product_id", "shelf_life_days"]])
    cover = np.where(inv.shelf_life_days <= 7, 1.2, 2.5)
    inv["max_stock"] = np.maximum(np.ceil(inv.avg_daily_units * cover), 6).astype(int)
    inv["reorder_level"] = np.maximum(np.ceil(inv.max_stock * 0.3), 2).astype(int)
    inv["stock_on_hand"] = np.floor(inv.max_stock * rng.uniform(0.25, 0.9, len(inv))).astype(int)
    inv["avg_daily_units"] = inv.avg_daily_units.round(1)
    inv = inv[["store_id", "product_id", "stock_on_hand", "reorder_level", "max_stock", "avg_daily_units"]]

    # ---- riders: two shifts, up to 10 per store; use rider_number 1 to 8 by default
    riders = pd.DataFrame([(sid, sh, a, b, n) for sid in s.store_id
                           for sh, a, b in (("morning", "06:00", "15:00"), ("evening", "15:00", "24:00"))
                           for n in range(1, RIDERS_MAX + 1)],
                          columns=["store_id", "shift", "shift_start", "shift_end", "rider_number"])
    riders.insert(0, "rider_id", [f"R{i:04d}" for i in range(1, len(riders) + 1)])
    riders["avg_speed_kmh"] = np.clip(rng.normal(RIDER_KMH, 1.0, len(riders)), 15, 21).round(1)
    riders["max_orders_per_trip"] = 1
    riders["active_by_default"] = (riders.rider_number <= RIDERS_DEFAULT).astype(int)

    # ---- live demo stream: 18:00 to 22:00, surge 19:00 to 21:00
    # keep rows where min_demand_multiplier <= the scenario's demand_multiplier
    fac = s.set_index("store_id").demand_factor
    demo = []
    def add(total, m0, m1, zones, mult):
        p = fac[list(zones)].values
        k = rng.poisson(total)
        demo.append(pd.DataFrame({"min": np.sort(rng.uniform(m0, m1, k)),
                                  "zone": rng.choice(list(zones), k, p=p / p.sum()), "min_demand_multiplier": mult}))
    add(80 * 4, 0, 240, s.store_id.values, 1.0)
    add(80 * 2 * 0.5, 60, 180, HOT_STORES, 1.5)
    add(80 * 2 * 0.5, 60, 180, HOT_STORES, 2.0)
    add(80 * 2 * 1.0, 60, 180, HOT_STORES, 3.0)
    demo = pd.concat(demo).sort_values("min", ignore_index=True)
    demo["order_id"] = np.arange(9_000_001, 9_000_001 + len(demo))
    demo["seconds_from_start"] = (demo["min"] * 60).astype(int)
    demo["clock_time"] = (pd.Timestamp("2026-01-01 18:00") + pd.to_timedelta(demo.seconds_from_start, unit="s")).dt.strftime("%H:%M:%S")
    demo["customer_lat"], demo["customer_lon"] = place_customers(rng, demo.zone.values)
    demo_items = make_items(rng, demo.order_id.values, np.ones(len(demo), bool), prod)
    demo = finish_orders(demo, demo_items, s)
    demo = demo[["order_id", "seconds_from_start", "clock_time", "min_demand_multiplier", "customer_lat", "customer_lon",
                 "h3_res8", "nearest_store_id", "item_count", "order_value_inr"]]

    sc = pd.DataFrame([
        ("S1", "Normal evening", 1.0, 1.00, 8, "", ""), ("S2", "Mild surge", 1.5, 1.00, 8, "", ""),
        ("S3", "Double demand", 2.0, 1.00, 8, "", ""), ("S4", "Double demand and light rain", 2.0, 1.10, 8, "", ""),
        ("S5", "Double demand and rain (main demo)", 2.0, 1.25, 8, "", ""), ("S6", "Double demand and heavy rain", 2.0, 1.40, 8, "", ""),
        ("S7", "Triple demand and rain", 3.0, 1.25, 8, "", ""), ("S8", "Main demo with fewer riders", 2.0, 1.25, 6, "", ""),
        ("S9", "Main demo with more riders", 2.0, 1.25, 10, "", ""), ("S10", "Main demo, Chembur closes", 2.0, 1.25, 8, 34556, "19:45"),
    ], columns=["scenario_id", "scenario_name", "demand_multiplier", "travel_time_factor", "riders_per_store", "closed_store_id", "closed_from"])

    prod = prod.drop(columns="often_multiple")
    for name, df in {"stores": s, "riders": riders, "products": prod, "inventory": inv, "weather_hourly": w, "events": ev,
                     "orders": orders, "order_items": items, "demand_30min": d30, "demo_orders": demo,
                     "demo_order_items": demo_items, "demo_scenarios": sc}.items():
        df.to_csv(OUT / f"{name}.csv", index=False)
        print(f"{name + '.csv':24}{len(df):>9,} rows")


if __name__ == "__main__":
    main()
