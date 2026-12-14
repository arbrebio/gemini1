"""Analyse des relevés agronomiques - Arbre Bio Africa.

Installation :  python -m pip install -r requirements.txt
Utilisation  :  python python/analyse.py      (résultats dans le dossier « resultats »)
"""
from pathlib import Path

import numpy as np
import pandas as pd

VARIABLE = "yield.yield_t_ha"  # identifiants : voir donnees/variables.csv
ROOT = Path(__file__).resolve().parent.parent
DATA, OUT = ROOT / "donnees", ROOT / "resultats"


def load(name, dates=()):
    df = pd.read_csv(DATA / f"{name}.csv", encoding="utf-8-sig")
    for c in dates:
        df[c] = pd.to_datetime(df[c])
    return df


def main():
    OUT.mkdir(exist_ok=True)
    plots, records = load("plots"), load("records")
    m, sat = load("measurements", ["record_date"]), load("satellite", ["acquired_on"])
    if m.empty:
        print("Aucune mesure dans cet export : élargissez la période ou incluez les relevés à valider.")
        return
    m = m.merge(plots[["plot_id", "code"]], on="plot_id").merge(records[["record_id", "treatment"]], on="record_id")

    # 1. Statistiques par parcelle et par variable
    stats = m.groupby(["code", "variable_id"])["value"].agg(n="count", moyenne="mean", ecart_type="std", minimum="min", mediane="median", maximum="max").reset_index()
    stats["cv_pct"] = 100 * stats["ecart_type"] / stats["moyenne"].abs().replace(0, np.nan)
    stats.to_csv(OUT / "statistiques_python.csv", index=False)

    # 2. Mesures en colonnes (une ligne par parcelle et par jour), prêtes pour un modèle
    wide = m.pivot_table(index=["code", "record_date"], columns="variable_id", values="value", aggfunc="mean")
    wide.to_csv(OUT / "tableau_large.csv")

    # 3. Variable étudiée en face du dernier NDVI connu
    y = m[m["variable_id"] == VARIABLE].sort_values("record_date")
    ndvi = sat[sat["index_name"] == "ndvi"][["plot_id", "acquired_on", "mean"]].rename(columns={"mean": "ndvi"}).sort_values("acquired_on")
    if len(y) and len(ndvi):
        pair = pd.merge_asof(y, ndvi, left_on="record_date", right_on="acquired_on", by="plot_id").dropna(subset=["ndvi"])
        pair[["code", "record_date", "value", "ndvi"]].to_csv(OUT / "ndvi_et_variable.csv", index=False)
        if len(pair) >= 3 and pair["ndvi"].std() > 0 and pair["value"].std() > 0:
            slope, intercept = np.polyfit(pair["ndvi"], pair["value"], 1)
            r2 = np.corrcoef(pair["ndvi"], pair["value"])[0, 1] ** 2
            print(f"{VARIABLE} = {slope:.3f} x NDVI + {intercept:.3f}   (R2 = {r2:.2f}, n = {len(pair)})")
    print(f"Terminé : {OUT}")


if __name__ == "__main__":
    main()
