"""
Turns OpenStreetMap roads, railways and water into source/map_data.json, the city under the simulation.

Run:  python analytics/prepare_map.py

The result is saved in the project, so this only has to run again to refresh the map. The first run
downloads about 14 MB from the public Overpass server (no key needed) into analytics/osm_raw/.
The page itself never loads a map tile.

Map data (c) OpenStreetMap contributors, Open Database Licence (ODbL).
"""
import collections
import json
import pathlib
import urllib.parse
import urllib.request

import numpy as np
import pandas as pd
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import linemerge, polygonize, unary_union

from projection import KM_PER_DEG_LAT, make_projection

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = pathlib.Path(__file__).resolve().parent / "osm_raw"
OUT = ROOT / "source" / "map_data.json"

UNIT_KM = 0.005                         # positions are stored as whole steps of 5 metres
MAP_BOX = box(-9.8, -11.6, 9.8, 11.6)   # kilometres around the average store position
CLASSES = {"trunk": 0, "primary": 0, "secondary": 1, "tertiary": 2, "residential": 3, "unclassified": 3, "living_street": 3}
STREET = 3                              # the smallest class, kept only where our customers live
PLACE_RANK = ["suburb", "quarter", "neighbourhood"]


# ------------------------------------------------------------------ download
def fetch(name, query):
    """Reads a layer from osm_raw/, or downloads it there first."""
    path = RAW / f"{name}.json"
    if not path.exists():
        print(f"Downloading {name}")
        body = urllib.parse.urlencode({"data": f"[out:json][timeout:80];{query}"}).encode()
        request = urllib.request.Request("https://overpass-api.de/api/interpreter", data=body,
                                         headers={"User-Agent": "static-map-builder/1.0"})
        RAW.mkdir(exist_ok=True)
        path.write_bytes(urllib.request.urlopen(request, timeout=100).read())
    return json.loads(path.read_text(encoding="utf-8"))["elements"]


def download(stores, service):
    lat0, lon0 = stores.lat.mean(), stores.lon.mean()
    km_per_deg_lon = 111.32 * np.cos(np.radians(lat0))

    def area(x0, y0, x1, y1):
        return f"({lat0 + y0 / KM_PER_DEG_LAT:.4f},{lon0 + x0 / km_per_deg_lon:.4f},{lat0 + y1 / KM_PER_DEG_LAT:.4f},{lon0 + x1 / km_per_deg_lon:.4f})"

    city, near = area(*MAP_BOX.bounds), area(*service.bounds)
    return {
        "roads": fetch("roads", f'way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"]{city};out geom;'),
        "streets": fetch("streets", f'way["highway"~"^(residential|unclassified|living_street)$"]{near};out geom;'),
        "rail": fetch("rail", f'way["railway"~"^(rail|subway|light_rail|monorail)$"]["service"!~"."]{city};out geom;'),
        "water": fetch("water", f'(way["natural"="water"]{city};relation["natural"="water"]{city};way["natural"="coastline"]{city};way["waterway"~"^(river|canal)$"]{city};);out geom;'),
        "places": fetch("places", f'node["place"~"^(suburb|quarter|neighbourhood)$"]{near};out;'),
    }


# ------------------------------------------------------------------ roads as a network
def road_network(ways, project, service):
    """
    Splits every road where roads meet. The page draws these pieces and also finds bike routes on them.
    Motorways are returned separately: bikes are not allowed on Mumbai's Eastern Freeway.
    """
    position, used, motorways, kept = {}, collections.Counter(), [], []
    for way in {w["id"]: w for w in ways}.values():
        kind = way["tags"]["highway"].replace("_link", "")
        x, y = project([p["lat"] for p in way["geometry"]], [p["lon"] for p in way["geometry"]])
        if kind == "motorway":
            motorways.append(LineString(zip(x, y)))
            continue
        for node, point in zip(way["nodes"], zip(x, y)):
            position[node] = point
        used.update(way["nodes"])
        used.update([way["nodes"][0], way["nodes"][-1]])      # an end always counts as a meeting point
        kept.append((CLASSES[kind], way["nodes"]))

    pieces = []
    for kind, nodes in kept:
        start = 0
        for i in range(1, len(nodes)):
            if used[nodes[i]] > 1:
                pieces.append((kind, nodes[start:i + 1]))
                start = i
    pieces = [p for p in pieces if p[1][0] != p[1][-1] and MAP_BOX.contains(Point(position[p[1][0]]))
              and (p[0] != STREET or service.contains(Point(position[p[1][0]])))]
    return largest_part(join_pieces(pieces)), position, motorways


def join_pieces(pieces):
    """Where exactly two pieces of the same class meet, there is no real junction. Join them into one."""
    pieces = dict(enumerate(pieces))
    at = collections.defaultdict(set)
    for i, (_, nodes) in pieces.items():
        at[nodes[0]].add(i)
        at[nodes[-1]].add(i)
    for node in list(at):
        if len(at[node]) != 2:
            continue
        i, j = at[node]
        (kind, a), (other, b) = pieces[i], pieces[j]
        if kind != other:
            continue
        a = a if a[-1] == node else a[::-1]
        b = b if b[0] == node else b[::-1]
        if a[0] == b[-1]:
            continue                                          # joining them would make a closed loop
        pieces[i] = (kind, a + b[1:])
        del pieces[j]
        at[b[-1]].discard(j)
        at[b[-1]].add(i)
        at[node].clear()
    return list(pieces.values())


def largest_part(pieces):
    """Keeps the biggest connected network, so a route always exists between any two places."""
    names = sorted({n for _, nodes in pieces for n in (nodes[0], nodes[-1])})
    number = {n: i for i, n in enumerate(names)}
    ends = np.array([[number[nodes[0]], number[nodes[-1]]] for _, nodes in pieces])
    _, part = connected_components(coo_matrix((np.ones(len(ends)), ends.T), shape=(len(names),) * 2), directed=False)
    biggest = np.bincount(part).argmax()
    return [p for p, (a, _) in zip(pieces, ends) if part[a] == biggest]


# ------------------------------------------------------------------ water
def water_shapes(elements, project):
    def line(points):
        return list(zip(*project([p["lat"] for p in points], [p["lon"] for p in points])))

    shapes, coast, rivers = [], [], []
    for e in elements:
        tags = e["tags"]
        if e["type"] == "relation":
            rings = {role: [LineString(line(m["geometry"])) for m in e["members"] if m.get("role") == role and len(m.get("geometry", [])) > 1]
                     for role in ("outer", "inner")}
            outer, inner = (unary_union(list(polygonize(unary_union(rings[r])))) if rings[r] else Polygon() for r in ("outer", "inner"))
            shapes.append(outer.difference(inner))
        elif tags.get("natural") == "coastline":
            coast.append(LineString(line(e["geometry"])))
        elif tags.get("natural") == "water" and len(e["geometry"]) > 3:
            shapes.append(Polygon(line(e["geometry"])).buffer(0))
        elif "waterway" in tags:
            rivers.append(LineString(line(e["geometry"])))
    shapes += sea(coast)
    water = unary_union(shapes).intersection(MAP_BOX).simplify(0.015)
    parts = [p for p in (water.geoms if isinstance(water, MultiPolygon) else [water]) if p.area > 0.008]
    return parts, clipped(rivers, 0.015)


def sea(coast):
    """OpenStreetMap draws coastlines with the water on the right-hand side. That tells sea from land."""
    faces = list(polygonize(unary_union([MAP_BOX.boundary, *[c.intersection(MAP_BOX) for c in coast]])))
    right_side = []
    for c in coast:
        (x0, y0), (x1, y1) = c.coords[len(c.coords) // 2 - 1], c.coords[len(c.coords) // 2]
        length = max(np.hypot(x1 - x0, y1 - y0), 1e-9)
        right_side.append(Point((x0 + x1) / 2 + (y1 - y0) / length * 0.003, (y0 + y1) / 2 - (x1 - x0) / length * 0.003))
    return [f for f in faces if any(f.contains(p) for p in right_side)]


def clipped(lines, tolerance):
    merged = linemerge(unary_union([l.intersection(MAP_BOX) for l in lines])) if lines else []
    return [l.simplify(tolerance) for l in getattr(merged, "geoms", [merged]) if l.length > 0.05]


# ------------------------------------------------------------------ names of areas
def area_names(places, hexagons, project):
    """A hexagon gets a name only if OpenStreetMap has a named place inside it. The biggest kind of place wins."""
    points = []
    for p in places:
        name = p["tags"].get("name:en") or p["tags"].get("name") or ""
        if name and name.isascii():
            points.append((PLACE_RANK.index(p["tags"]["place"]), name, Point(*map(float, project(p["lat"], p["lon"])))))
    names = []
    for h in hexagons:
        cell = Polygon(h["outline"])
        inside = [(rank, cell.centroid.distance(point), name) for rank, name, point in points if cell.contains(point)]
        names.append(min(inside)[2] if inside else None)
    twice = [n for n, count in collections.Counter(names).items() if n and count > 1]
    return [None if n in twice else n for n in names]         # one name for two areas would be confusing


# ------------------------------------------------------------------ small numbers for a small page
def steps(coords):
    """Whole-number steps from point to point. Short to write, exact to 5 metres."""
    grid = np.round(np.asarray(coords) / UNIT_KM).astype(int)
    keep = np.r_[True, np.any(np.diff(grid, axis=0) != 0, axis=1)]
    grid = grid[keep]
    return np.diff(grid, axis=0, prepend=[[0, 0]]).ravel().tolist()


def pack_network(pieces, position):
    ends = {n for _, nodes in pieces for n in (nodes[0], nodes[-1])}
    # Neighbours in the list are neighbours in the city, so the steps between them stay small.
    order = sorted(ends, key=lambda n: (round(position[n][1] / 0.25), position[n][0] if round(position[n][1] / 0.25) % 2 else -position[n][0]))
    number = {n: i for i, n in enumerate(order)}
    grid = np.round(np.array([position[n] for n in order]) / UNIT_KM).astype(int)
    roads = [[] for _ in range(STREET + 1)]
    for kind, nodes in pieces:
        if number[nodes[0]] > number[nodes[-1]]:
            nodes = nodes[::-1]
        a, b = number[nodes[0]], number[nodes[-1]]
        shape = np.array(LineString([position[n] for n in nodes]).simplify(0.008).coords)[1:-1]
        bends = np.diff(np.vstack([grid[a], np.round(shape / UNIT_KM).astype(int)]), axis=0).ravel().tolist() if len(shape) else []
        roads[kind].append((a, b - a, bends))
    packed = []
    for group in roads:
        flat, before = [], 0
        for a, further, bends in sorted(group):
            flat += [a - before, further, len(bends) // 2, *bends]
            before = a
        packed.append(flat)
    return np.diff(grid, axis=0, prepend=[[0, 0]]).ravel().tolist(), packed, order


def road_factor(pieces, position, order, stores, samples):
    """How much longer is the road than the straight line? A check on the 1.4 that the engine assumes."""
    number = {n: i for i, n in enumerate(order)}
    a = [number[nodes[0]] for _, nodes in pieces]
    b = [number[nodes[-1]] for _, nodes in pieces]
    km = [LineString([position[n] for n in nodes]).length for _, nodes in pieces]
    graph = coo_matrix((km, (a, b)), shape=(len(order),) * 2).tocsr()
    tree = cKDTree([position[n] for n in order])
    ratios = []
    for store, orders in zip(stores, samples):
        doors = np.array([o[:2] for o in orders])
        straight = np.hypot(doors[:, 0] - store["x"], doors[:, 1] - store["y"])
        gap, near = tree.query(doors)
        gap0, home = tree.query([store["x"], store["y"]])
        road = dijkstra(graph, directed=False, indices=home)[near] + gap + gap0
        ratios += (road[straight > 0.5] / straight[straight > 0.5]).tolist()
    return ratios


def main():
    stores = pd.read_csv(ROOT / "data" / "stores.csv")
    web = json.loads((ROOT / "source" / "web_data.json").read_text(encoding="utf-8"))
    project = make_projection(stores)
    service = unary_union([Polygon(h["outline"]) for h in web["hexagons"]]).buffer(0.4)
    raw = download(stores, service)

    pieces, position, motorways = road_network(raw["roads"] + raw["streets"], project, service)
    nodes, roads, order = pack_network(pieces, position)
    rail = clipped([LineString(list(zip(*project([p["lat"] for p in w["geometry"]], [p["lon"] for p in w["geometry"]])))) for w in raw["rail"]], 0.012)
    lakes, rivers = water_shapes(raw["water"], project)
    names = area_names(raw["places"], web["hexagons"], project)
    ratios = road_factor(pieces, position, order, web["stores"], web["samples"])

    print(f"Road network                   {len(order)} junctions, {len(pieces)} pieces of road")
    print(f"Road distance / straight line  median {np.median(ratios):.2f}, middle half {np.percentile(ratios, 25):.2f} to {np.percentile(ratios, 75):.2f}")
    print(f"Areas with a real name         {sum(n is not None for n in names)} of {len(names)}")
    OUT.write_text(json.dumps({
        "about": "Built by analytics/prepare_map.py. Map data (c) OpenStreetMap contributors, ODbL.",
        "unitKm": UNIT_KM, "roadFactor": {"median": round(float(np.median(ratios)), 2)},
        "nodes": nodes, "roads": roads,
        "motorways": [steps(l.coords) for l in clipped(motorways, 0.012)],
        "rail": [steps(l.coords) for l in rail],
        "water": [[steps(r.coords) for r in (p.exterior, *p.interiors)] for p in lakes],
        "rivers": [steps(l.coords) for l in rivers],
        "areaNames": names,
    }, separators=(",", ":"), ensure_ascii=False), encoding="utf-8", newline="\n")
    print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
