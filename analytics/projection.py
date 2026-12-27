"""Latitude and longitude to kilometres. The data and the map must use the same one to line up."""
import numpy as np

KM_PER_DEG_LAT = 110.57


def make_projection(stores):
    """Kilometres east and north of the average store position."""
    lat0, lon0 = stores.lat.mean(), stores.lon.mean()
    km_per_deg_lon = 111.32 * np.cos(np.radians(lat0))
    return lambda lat, lon: ((np.asarray(lon) - lon0) * km_per_deg_lon,
                             (np.asarray(lat) - lat0) * KM_PER_DEG_LAT)
