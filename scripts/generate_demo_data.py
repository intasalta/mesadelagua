#!/usr/bin/env python3
"""
Genera un dataset realista de DEMOSTRACIÓN (Salta y Jujuy) para previsualizar
Mesa del Agua antes de conectar KOBO_TOKEN en GitHub Secrets.
También genera miniaturas WebP y fotos JPEG de ejemplo con Pillow.
"""

from __future__ import annotations

import random
import sys
from datetime import date, timedelta
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sync_kobo  # noqa: E402

SAMPLE_POINTS = [
    ("Salta", "Rivadavia", -22.275, -62.708),
    ("Salta", "Rivadavia", -23.140, -62.580),
    ("Salta", "Rivadavia", -24.183, -62.883),
    ("Salta", "Rivadavia", -23.850, -63.120),
    ("Salta", "General San Martín", -22.516, -63.800),
    ("Salta", "General San Martín", -23.020, -63.950),
    ("Salta", "Orán", -23.133, -64.333),
    ("Salta", "Orán", -23.318, -64.222),
    ("Salta", "Anta", -24.433, -63.983),
    ("Salta", "Anta", -24.726, -64.191),
    ("Salta", "Anta", -25.083, -64.116),
    ("Salta", "Metán", -25.496, -64.972),
    ("Jujuy", "Santa Bárbara", -23.970, -64.304),
    ("Jujuy", "Ledesma", -23.644, -64.472),
    ("Jujuy", "San Pedro", -24.231, -64.867),
]

TEC_KEYS = list(sync_kobo.TECNOLOGIA_CONFIG.keys())
TEC_WEIGHTS = [24, 10, 18, 12, 11, 8, 9, 4, 4]
ASIS_OPTS = ["ONG", "Nación", "Provincia", "Propio", "Sin asistencia", "Otros"]
ASIS_WEIGHTS = [28, 16, 22, 18, 12, 4]
USU_OPTS = ["Comunidad indígena", "Familia rural criolla", "Escuelas", "Familias urbanas", "Centro de salud"]
USU_WEIGHTS = [30, 42, 14, 10, 4]
PROB_OPTS = [
    "Cantidad/Calidad del agua",
    "Sistema de captación",
    "Sistema de conducción",
    "Sistema de almacenamiento",
    "Otras",
]
TRAT_OPTS = ["Clorado", "Hervido", "Filtrado", "Sin especificar"]
OTROS_DET = ["Aljibe comunitario", "Cosecha de agua en techo", "Aguada natural mejorada"]


def make_demo_photo(thumb_path: Path, full_path: Path, title: str, subtitle: str, accent_hex: str) -> None:
    thumb_path.parent.mkdir(parents=True, exist_ok=True)
    full_path.parent.mkdir(parents=True, exist_ok=True)

    # Color base + gradiente visual agradable de "cielo y agua"
    w, h = 960, 640
    img = Image.new("RGB", (w, h), "#0f2952")
    draw = ImageDraw.Draw(img)

    # Cielo
    for y in range(h):
        if y < 380:
            t = y / 380
            r = int(20 + 60 * t)
            g = int(70 + 95 * t)
            b = int(125 + 85 * t)
        else:
            t = (y - 380) / (h - 380)
            r = int(14 + 28 * (1 - t))
            g = int(95 - 35 * t)
            b = int(130 - 45 * t)
        draw.line([(0, y), (w, y)], fill=(r, g, b))

    # Silueta estilizada de obra/tanque/horizonte
    draw.rectangle([0, 360, w, 390], fill="#2d4c2f")
    draw.rounded_rectangle([320, 250, 640, 385], radius=16, fill="#d9e4ef", outline="#1e3a5f", width=4)
    draw.ellipse([320, 232, 640, 272], fill="#eaf2fa", outline="#1e3a5f", width=4)
    draw.rectangle([420, 385, 540, 420], fill="#64748b")
    draw.rounded_rectangle([24, 515, w - 24, h - 24], radius=14, fill="#0b1f42")
    draw.rectangle([24, 515, 40, h - 24], fill=accent_hex)

    # Texto simple con fuente default
    draw.text((62, 542), f"FOTO DE DEMOSTRACION - {title}", fill="#f8fafc")
    draw.text((62, 572), f"{subtitle}  |  Al conectar KOBO_TOKEN se reemplaza por las fotos reales", fill="#93c5fd")

    img.save(full_path, format="JPEG", quality=80, optimize=True)
    thumb = img.copy()
    thumb.thumbnail((360, 360), Image.Resampling.LANCZOS)
    thumb.save(thumb_path, format="WEBP", quality=74)


def main() -> int:
    rng = random.Random(20261228)
    start = date(2023, 3, 1)
    end = date(2026, 12, 20)
    span_days = (end - start).days

    obras = []
    # Creamos 4 fotos demo reutilizables (en el repo real cada obra tiene su propia foto)
    demo_photo_cache = {}

    for i in range(1, 211):
        prov, depto, bl, bL = SAMPLE_POINTS[rng.randrange(len(SAMPLE_POINTS))]
        lat = round(bl + rng.uniform(-0.18, 0.18), 6)
        lon = round(bL + rng.uniform(-0.18, 0.18), 6)
        fecha = (start + timedelta(days=rng.randint(0, span_days))).isoformat()

        tec_cod = rng.choices(TEC_KEYS, weights=TEC_WEIGHTS, k=1)[0]
        cfg = sync_kobo.TECNOLOGIA_CONFIG[tec_cod]
        tec_det = rng.choice(OTROS_DET) if tec_cod == "otros" else ""
        titulo = tec_det if tec_det else cfg["titulo"]

        en_uso = "Si" if rng.random() < 0.80 else "No"
        estado = rng.choices(
            ["Bueno", "Regular", "Malo"],
            weights=[58, 30, 12] if en_uso == "Si" else [10, 38, 52],
            k=1,
        )[0]
        calidad = rng.choices(["Buena", "Regular", "Mala"], weights=[55, 31, 14], k=1)[0]
        asis = rng.choices(ASIS_OPTS, weights=ASIS_WEIGHTS, k=1)[0]
        asis_det = "Convenio territorial local" if (asis in ("ONG", "Provincia", "Nación") and rng.random() < 0.35) else ""
        asis_full = f"{asis} ({asis_det})" if asis_det else asis

        usuario = rng.choices(USU_OPTS, weights=USU_WEIGHTS, k=1)[0]
        familias = rng.randint(1, 6) if usuario == "Familia rural criolla" else rng.randint(8, 65)
        trat = "Si" if rng.random() < 0.36 else "No"
        trat_cual = rng.choice(TRAT_OPTS) if trat == "Si" else ""

        prob = rng.choice(PROB_OPTS) if en_uso == "No" else ""
        prob_det = "Falta de repuesto / bomba dañada" if prob == "Otras" else ""
        prob_full = f"Otras: {prob_det}" if prob_det else prob

        fotos = []
        if rng.random() < 0.62:
            # Reutiliza 1 de 6 archivos de muestra por tecnología para mantener demo ultra liviana
            key = tec_cod
            if key not in demo_photo_cache:
                thumb_rel = f"data/fotos/thumb/demo_{key}.webp"
                full_rel = f"data/fotos/full/demo_{key}.jpg"
                make_demo_photo(
                    sync_kobo.DATA_DIR / "fotos" / "thumb" / f"demo_{key}.webp",
                    sync_kobo.DATA_DIR / "fotos" / "full" / f"demo_{key}.jpg",
                    cfg["titulo"].upper(),
                    f"{depto}, {prov}",
                    cfg["color"],
                )
                demo_photo_cache[key] = {"id": f"demo_{key}", "thumb": thumb_rel, "full": full_rel}
            fotos.append(demo_photo_cache[key])

        obras.append({
            "id": 9000 + i,
            "fecha": fecha,
            "lat": lat,
            "lon": lon,
            "prov": prov,
            "depto": depto,
            "tec_cod": tec_cod,
            "tec_txt": cfg["titulo"],
            "tec_color": cfg["color"],
            "tec_detalle": tec_det,
            "titulo": titulo,
            "estado": estado,
            "en_uso": en_uso,
            "problema": prob,
            "problema_det": prob_det,
            "problema_full": prob_full,
            "asistencia": asis,
            "asistencia_det": asis_det,
            "asistencia_full": asis_full,
            "usuario": usuario,
            "familias": familias,
            "calidad": calidad,
            "tratamiento": trat,
            "tratamiento_cual": trat_cual,
            "fotos": fotos,
        })

    sync_kobo.write_outputs(
        obras,
        {"descargadas": len(demo_photo_cache), "reutilizadas": 0, "fallidas": 0, "eliminadas": 0},
        raw_count=len(obras) + 5,
        sin_coords=5,
        is_demo=True,
        force_rebuild=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
