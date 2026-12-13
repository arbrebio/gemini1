"""Indices de végétation, zonage et carte de préconisation - Arbre Bio Africa.

Pour une image Sentinel-2 L2A ou une orthophoto multispectrale de drone.

  Installation : python -m pip install -r requirements.txt

  Sentinel-2 (un fichier par bande, dossier IMG_DATA) :
    python python/indices.py --b03 B03_10m.jp2 --b04 B04_10m.jp2 --b08 B08_10m.jp2 \\
        --b05 B05_20m.jp2 --b8a B8A_20m.jp2 --b11 B11_20m.jp2 --offset -1000 \\
        --parcelle qgis/parcelles.geojson --code P-A --zones 3 --doses 120 100 80

  Drone (une seule image, numéros de bandes à adapter) :
    python python/indices.py --image drone.tif --bandes green=2 red=3 rededge=4 nir=5 --echelle 1 \\
        --parcelle qgis/parcelles.geojson --code P-A

--offset -1000 : images Sentinel-2 produites depuis janvier 2022 (version 04.00 et suivantes).
--echelle      : diviseur vers la réflectance (10000 pour Sentinel-2, 1 si le drone donne déjà 0 à 1).
Les doses vont de la zone la plus faible à la plus forte.
"""
import argparse
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.features import geometry_mask, shapes
from rasterio.windows import Window, from_bounds
from rasterio.windows import transform as window_transform
from shapely.geometry import shape


def nd(a, b):
    s = a + b
    return np.where(s > 0, (a - b) / np.where(s > 0, s, 1), np.nan)


FORMULAS = {
    "ndvi": (("nir", "red"), nd),
    "ndre": (("nir08", "rededge"), nd),
    "savi": (("nir", "red"), lambda n, r: np.where(n + r > 0, 1.5 * (n - r) / (n + r + 0.5), np.nan)),
    "ndwi": (("green", "nir"), nd),      # McFeeters : eau de surface
    "ndmi": (("nir08", "swir"), nd),     # Gao : eau du feuillage
}


def read(path, band, bounds, crs, shape_=None):
    """Lit la partie utile d'une bande, ramenée à la grille de référence."""
    with rasterio.open(path) as src:
        if crs is not None and src.crs != crs:
            raise SystemExit(f"{path} : projection différente des autres bandes.")
        w = from_bounds(*bounds, transform=src.transform)
        if shape_ is None:
            c0, r0 = np.floor(w.col_off), np.floor(w.row_off)
            w = Window(c0, r0, np.ceil(w.col_off + w.width) - c0, np.ceil(w.row_off + w.height) - r0)
        data = src.read(band, window=w, boundless=True, fill_value=0, out_shape=shape_, resampling=Resampling.nearest).astype("float64")
        if src.nodata is not None:
            data[data == src.nodata] = 0
        return data, window_transform(w, src.transform), src.crs


def kmeans(values, k):
    centres = np.quantile(values, (np.arange(k) + 0.5) / k)
    for _ in range(200):
        label = np.abs(values[:, None] - centres[None, :]).argmin(1)
        new = np.array([values[label == i].mean() if (label == i).any() else centres[i] for i in range(k)])
        if np.allclose(new, centres, atol=1e-9):
            break
        centres = new
    return np.sort(centres)


def main():
    p = argparse.ArgumentParser(description="Indices, zonage et préconisation")
    for b in ("b03", "b04", "b05", "b08", "b8a", "b11"):
        p.add_argument(f"--{b}")
    p.add_argument("--image")
    p.add_argument("--bandes", nargs="*", default=[])
    p.add_argument("--echelle", type=float, default=10000)
    p.add_argument("--offset", type=float, default=0)
    p.add_argument("--parcelle", required=True)
    p.add_argument("--code")
    p.add_argument("--indice", default="ndvi", choices=list(FORMULAS))
    p.add_argument("--zones", type=int, default=3)
    p.add_argument("--doses", type=float, nargs="*")
    p.add_argument("--sortie", default="resultats")
    a = p.parse_args()

    if a.image:
        bands = {k: (a.image, int(v)) for k, v in (x.split("=") for x in a.bandes)}
        bands.setdefault("nir08", bands.get("nir"))
    else:
        bands = {"green": a.b03, "red": a.b04, "nir": a.b08, "rededge": a.b05, "nir08": a.b8a, "swir": a.b11}
        bands = {k: (v, 1) for k, v in bands.items() if v}
    bands = {k: v for k, v in bands.items() if v}
    if "nir" not in bands or "red" not in bands:
        raise SystemExit("Il faut au moins les bandes rouge et proche infrarouge.")

    field = gpd.read_file(a.parcelle)
    if a.code:
        field = field[field["code"] == a.code]
    if field.empty:
        raise SystemExit("Parcelle introuvable dans le fichier.")
    with rasterio.open(bands["nir"][0]) as src:
        ref_crs = src.crs
    field = field.to_crs(ref_crs)

    nir, transform, _ = read(*bands["nir"], field.total_bounds, ref_crs)
    h, w = nir.shape
    bounds = rasterio.transform.array_bounds(h, w, transform)
    raw = {k: (nir if k == "nir" else read(*v, bounds, ref_crs, (h, w))[0]) for k, v in bands.items()}
    inside = geometry_mask(field.geometry, (h, w), transform, invert=True)
    valid = inside & np.all([r != 0 for r in raw.values()], axis=0)
    refl = {k: np.maximum(0, (r + a.offset) / a.echelle) for k, r in raw.items()}

    out = Path(a.sortie)
    out.mkdir(parents=True, exist_ok=True)
    profile = dict(driver="GTiff", height=h, width=w, count=1, dtype="float32", crs=ref_crs, transform=transform, nodata=-9999, compress="deflate")
    results = {}
    for name, (need, f) in FORMULAS.items():
        if all(n in refl for n in need):
            v = np.where(valid, f(*(refl[n] for n in need)), np.nan)
            results[name] = v
            with rasterio.open(out / f"{name}.tif", "w", **profile) as dst:
                dst.write(np.where(np.isnan(v), -9999, v).astype("float32"), 1)
            print(f"{name.upper():5s} moyenne {np.nanmean(v):.3f}  médiane {np.nanmedian(v):.3f}  CV {100 * np.nanstd(v, ddof=1) / abs(np.nanmean(v)):.1f} %")

    if a.indice not in results:
        raise SystemExit(f"Bandes manquantes pour {a.indice}.")
    v = results[a.indice]
    ok = ~np.isnan(v)
    centres = kmeans(v[ok], a.zones)
    zones = np.zeros(v.shape, dtype="uint8")
    zones[ok] = np.abs(v[ok][:, None] - centres[None, :]).argmin(1) + 1
    polys = gpd.GeoDataFrame([{"zone": int(z), "geometry": shape(g)} for g, z in shapes(zones, mask=ok, transform=transform)], crs=ref_crs).dissolve("zone").reset_index()
    polys["area_ha"] = polys.area / 10000
    if a.doses:
        if len(a.doses) != a.zones:
            raise SystemExit(f"Donnez {a.zones} doses, de la zone la plus faible à la plus forte.")
        polys["rate"] = [a.doses[z - 1] for z in polys["zone"]]
        print(f"Quantité totale : {(polys['rate'] * polys['area_ha']).sum():.1f}")
    print(polys.drop(columns="geometry").to_string(index=False))
    polys.to_crs(4326).to_file(out / f"zones_{a.indice}.shp")
    print(f"Fichiers écrits dans {out.resolve()}")


if __name__ == "__main__":
    main()
