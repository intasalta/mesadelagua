#!/usr/bin/env python3
"""
ETL de sincronización Mesa del Agua (KoboToolbox INTA Territorios)
-> site/data/obras.json, site/data/meta.json, site/data/obras.kml
   y fotografías optimizadas incrementales en site/data/fotos/{thumb,full}/.

Ventajas:
- Paginación robusta para Kobo KPI v2 (dict {results, next} y lista plana start+limit).
- Precalcula Provincia / Departamento usando shapely + data_ref/deptos.geojson
  (los usuarios ya NO descargan los 9,1 MB del GeoJSON).
- Normaliza todas las etiquetas y métricas (tecnología, estado, calidad,
  asistencia técnica, usuario, problemas, familias usuarias, tratamiento).
- Descarga e optimiza fotografías de forma INCREMENTAL:
    * thumb/{rec}_{att}.webp  (máx 360px, WebP q=75 -> ~12-18 KB)
    * full/{rec}_{att}.jpg    (máx 1024px, JPEG q=80 -> ~80-110 KB, compatible con jsPDF)
  Aplica ImageOps.exif_transpose para corregir fotos verticales de celular.
- Compara hash SHA-256 para evitar commits basura en GitHub Actions.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import sys
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import requests
from PIL import Image, ImageOps

try:
    from shapely.geometry import Point, shape
    from shapely.prepared import prep
    SHAPELY_OK = True
except Exception:
    SHAPELY_OK = False

# ---------------------------------------------------------------------------
# Configuración
# ---------------------------------------------------------------------------

DEFAULT_FORM_ID = "aHNGU6dn2MFGMpg9Y5M5sn"
ART_TZ = timezone(timedelta(hours=-3))

ROOT_DIR = Path(__file__).resolve().parent.parent
GEOJSON_PATH = ROOT_DIR / "data_ref" / "deptos.geojson"
DATA_DIR = ROOT_DIR / "site" / "data"
FOTOS_THUMB_DIR = DATA_DIR / "fotos" / "thumb"
FOTOS_FULL_DIR = DATA_DIR / "fotos" / "full"

THUMB_MAX_PX = 360
THUMB_QUALITY = 74
FULL_MAX_PX = 1024
FULL_QUALITY = 80

TECNOLOGIA_CONFIG: dict[str, dict[str, str]] = {
    "cisterna_de_consumo": {"titulo": "Cisterna de consumo", "color": "#0284c7"},
    "AUTOMATIC": {"titulo": "Cisterna productiva", "color": "#0e7490"},
    "AUTOMATIC_4": {"titulo": "Pozo somero", "color": "#16a34a"},
    "AUTOMATIC_1": {"titulo": "Pozo profundo", "color": "#166534"},
    "represa": {"titulo": "Represa", "color": "#ea580c"},
    "red_de_distribuci_n": {"titulo": "Red de distribución", "color": "#9333ea"},
    "AUTOMATIC_2": {"titulo": "Tanque australiano", "color": "#dc2626"},
    "madrejones": {"titulo": "Madrejones", "color": "#64748b"},
    "otros": {"titulo": "Otros", "color": "#334155"},
}

MAPEOS = {
    "asistencia": {
        "ong": "ONG",
        "instituci_n_nacionales": "Nación",
        "instituci_n_provinciales": "Provincia",
        "propio": "Propio",
        "otros": "Otros",
        "sin_asistencia": "Sin asistencia",
        "otro": "Otros",
    },
    "estado": {"bueno": "Bueno", "regular": "Regular", "malo": "Malo"},
    "calidad": {"buena": "Buena", "regular": "Regular", "mala": "Mala"},
    "usuario": {
        "csalud": "Centro de salud",
        "com_ind": "Comunidad indígena",
        "comunidad indígena": "Comunidad indígena",
        "comununidad indígena": "Comunidad indígena",
        "escuelas": "Escuelas",
        "escuela": "Escuelas",
        "prod_af": "Familia rural criolla",
        "furbanas": "Familias urbanas",
        "familia urbana": "Familias urbanas",
        "familias urbanas": "Familias urbanas",
    },
    "problemas": {
        "cantidad_calidad_del_agua": "Cantidad/Calidad del agua",
        "sistema_de_captaci_n__bomba__t": "Sistema de captación",
        "sistema_de_conducci_n__manguer": "Sistema de conducción",
        "sistema_de_almacenamiento__cis": "Sistema de almacenamiento",
        "otras": "Otras",
    },
}


# ---------------------------------------------------------------------------
# Utilidades de entorno y HTTP
# ---------------------------------------------------------------------------

def load_local_env() -> None:
    env_path = ROOT_DIR / ".env"
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


def _append_query_params(url: str, extra: dict[str, str]) -> str:
    parsed = urlparse(url)
    query = dict(parse_qsl(parsed.query, keep_blank_values=True))
    query.update(extra)
    return urlunparse(parsed._replace(query=urlencode(query)))


def fetch_kobo_all(
    base_url: str,
    headers: dict[str, str],
    page_size: int = 500,
    timeout: int = 60,
    max_retries: int = 3,
) -> list[dict[str, Any]]:
    """Descarga todos los registros de Kobo manejando paginación dict/list."""
    session = requests.Session()
    session.headers.update(headers)

    def _get(url: str) -> Any:
        last_err: Exception | None = None
        for attempt in range(1, max_retries + 1):
            try:
                r = session.get(url, timeout=timeout)
                r.raise_for_status()
                return r.json()
            except Exception as exc:
                last_err = exc
                wait = attempt * 4
                print(f"[AVISO] Intento {attempt}/{max_retries} falló ({exc}). Reintentando en {wait}s...")
                time.sleep(wait)
        raise RuntimeError(f"Error al conectar con Kobo tras {max_retries} intentos: {last_err}")

    url = _append_query_params(base_url, {"limit": str(page_size), "start": "0"})
    all_items: list[dict[str, Any]] = []
    seen_ids: set[Any] = set()
    start = 0
    page = 0

    while url and page < 200:
        page += 1
        payload = _get(url)

        if isinstance(payload, dict) and "results" in payload:
            batch = payload.get("results") or []
            if not batch:
                break
            new_items = []
            for it in batch:
                rid = it.get("_id") if isinstance(it, dict) else None
                if rid is not None:
                    if rid in seen_ids:
                        continue
                    seen_ids.add(rid)
                new_items.append(it)
            all_items.extend(new_items)
            print(f"      · página {page}: +{len(new_items)} (acumulado: {len(all_items)})")
            next_url = payload.get("next")
            if next_url and new_items:
                url = next_url
                continue
            break

        if isinstance(payload, list):
            if not payload:
                break
            new_items = []
            for it in payload:
                rid = it.get("_id") if isinstance(it, dict) else None
                if rid is not None:
                    if rid in seen_ids:
                        continue
                    seen_ids.add(rid)
                new_items.append(it)
            if not new_items:
                if page == 2 and len(payload) >= page_size:
                    print("[AVISO] El servidor ignoró 'start'; reintentando sin 'limit'.")
                    direct = _get(base_url)
                    if isinstance(direct, list):
                        for it in direct:
                            rid = it.get("_id") if isinstance(it, dict) else None
                            if rid is not None and rid in seen_ids:
                                continue
                            if rid is not None:
                                seen_ids.add(rid)
                            all_items.append(it)
                break
            all_items.extend(new_items)
            print(f"      · página {page}: +{len(new_items)} (acumulado: {len(all_items)})")
            start += len(payload)
            url = _append_query_params(base_url, {"limit": str(page_size), "start": str(start)})
            continue

        raise RuntimeError(f"Formato inesperado de Kobo: {type(payload).__name__}")

    return all_items


# ---------------------------------------------------------------------------
# Utilidades de limpieza y mapeo
# ---------------------------------------------------------------------------

def flatten_record(raw: dict[str, Any]) -> dict[str, Any]:
    """Aplana claves con '/' o '.' igual que pandas json_normalize + split."""
    out: dict[str, Any] = {}
    for k, v in raw.items():
        if isinstance(v, dict):
            for sk, sv in v.items():
                short = sk.split("/")[-1].split(".")[-1]
                out.setdefault(short, sv)
        else:
            short = k.split("/")[-1].split(".")[-1]
            out[short] = v
    return out


def clean_str(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    if s.lower() in ("none", "nan", "null", "no reg."):
        return ""
    return s


def first_non_empty(rec: dict[str, Any], keys: list[str]) -> str:
    for k in keys:
        if k in rec:
            s = clean_str(rec[k])
            if s:
                return s
    return ""


def map_label(val: Any, tipo: str) -> str:
    s = clean_str(val)
    if not s:
        return ""
    low = s.lower()
    if tipo == "problemas":
        for key, label in MAPEOS["problemas"].items():
            if key in low:
                return label
        return "Otras"
    return MAPEOS.get(tipo, {}).get(low, s)


def normalize_si_no(val: Any) -> str:
    s = clean_str(val).lower()
    if s in ("si", "sí", "s", "yes", "true", "1"):
        return "Si"
    if s in ("no", "n", "false", "0"):
        return "No"
    return clean_str(val)


def parse_date_iso(rec: dict[str, Any]) -> str | None:
    col_fecha = next(
        (k for k in rec.keys() if "fecha" in k.lower() or "relevamiento" in k.lower()),
        None,
    )
    if not col_fecha:
        return None
    raw = clean_str(rec.get(col_fecha))
    if not raw:
        return None
    cand = raw[:10]
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(cand, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def parse_coords(rec: dict[str, Any]) -> tuple[float | None, float | None]:
    geo = rec.get("_geolocation")
    if isinstance(geo, (list, tuple)) and len(geo) >= 2:
        try:
            lat, lon = float(geo[0]), float(geo[1])
            if not (math.isnan(lat) or math.isnan(lon)) and -90 <= lat <= 90 and -180 <= lon <= 180:
                return round(lat, 6), round(lon, 6)
        except (ValueError, TypeError):
            pass

    for k, v in rec.items():
        if "ubicac" in k.lower() or "gps" in k.lower() or "coorden" in k.lower():
            if isinstance(v, str):
                parts = v.split()
                if len(parts) >= 2:
                    try:
                        lat, lon = float(parts[0]), float(parts[1])
                        if -90 <= lat <= 90 and -180 <= lon <= 180:
                            return round(lat, 6), round(lon, 6)
                    except ValueError:
                        pass
    return None, None


def parse_int_or_none(val: Any) -> int | None:
    s = clean_str(val)
    if not s:
        return None
    try:
        num = float(s.replace(",", "."))
        if math.isnan(num) or num < 0:
            return None
        return int(round(num))
    except ValueError:
        return None


# ---------------------------------------------------------------------------
# Asignación espacial (Shapely + deptos.geojson)
# ---------------------------------------------------------------------------

def load_deptos_index(geojson_path: Path) -> dict[str, list[dict[str, Any]]]:
    if not SHAPELY_OK or not geojson_path.exists():
        print("[AVISO] Shapely o deptos.geojson no disponible; se omite asignación espacial.")
        return {"Salta": [], "Jujuy": []}

    gj = json.loads(geojson_path.read_text(encoding="utf-8"))
    idx: dict[str, list[dict[str, Any]]] = {"Salta": [], "Jujuy": []}
    for feat in gj.get("features", []):
        props = feat.get("properties") or {}
        prov = str(props.get("prov") or props.get("Provincia") or props.get("province") or "").strip().title()
        if prov not in idx:
            continue
        nam = str(props.get("nam") or props.get("depto") or props.get("name") or "").strip()
        geom_raw = feat.get("geometry")
        if not geom_raw:
            continue
        geom = shape(geom_raw)
        idx[prov].append({
            "prov": prov,
            "nam": nam,
            "bounds": geom.bounds,
            "pgeom": prep(geom),
        })
    print(f"      -> Índice espacial cargado: {len(idx['Salta'])} deptos Salta, {len(idx['Jujuy'])} deptos Jujuy.")
    return idx


def assign_depto(lat: float, lon: float, prov_api: str, idx: dict[str, list[dict[str, Any]]]) -> tuple[str, str]:
    candidates = idx.get(prov_api) if prov_api in idx else (idx["Salta"] + idx["Jujuy"])
    pt = Point(lon, lat)
    for feat in candidates:
        minx, miny, maxx, maxy = feat["bounds"]
        if not (minx <= lon <= maxx and miny <= lat <= maxy):
            continue
        try:
            if feat["pgeom"].contains(pt) or feat["pgeom"].intersects(pt):
                return feat["prov"], feat["nam"]
        except Exception:
            continue
    return prov_api or "Sin asignar", "Sin asignar"


# ---------------------------------------------------------------------------
# Descarga incremental y optimización de fotografías
# ---------------------------------------------------------------------------

def download_attachment_bytes(
    session: requests.Session,
    form_id: str,
    rec_id: int,
    att_id: int | str,
    headers_api: dict[str, str],
    timeout: int = 20,
) -> bytes | None:
    url = f"https://territorios.inta.gob.ar/api/v2/assets/{form_id}/data/{rec_id}/attachments/{att_id}/"
    try:
        res = session.get(url, headers=headers_api, timeout=timeout, allow_redirects=True)
        if res.status_code != 200:
            return None
        ctype = res.headers.get("Content-Type", "").lower()
        if "json" in ctype:
            meta = res.json()
            dl_url = meta.get("download_url") or meta.get("file_url") or meta.get("download_small_url")
            if not dl_url:
                return None
            if any(tok in dl_url for tok in ("amazon", "s3", "X-Amz")):
                res = session.get(dl_url, timeout=timeout)
            else:
                res = session.get(dl_url, headers=headers_api, timeout=timeout)
            ctype = res.headers.get("Content-Type", "").lower()
        if res.status_code == 200 and ("image" in ctype or len(res.content) > 1000):
            return res.content
    except Exception as exc:
        print(f"[AVISO] No se pudo bajar foto {rec_id}_{att_id}: {exc}")
    return None


def optimize_and_save_photo(raw_bytes: bytes, thumb_path: Path, full_path: Path) -> bool:
    try:
        with Image.open(BytesIO(raw_bytes)) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            elif img.mode == "L":
                img = img.convert("RGB")

            # Versión completa optimizada (JPEG para compatibilidad directa con jsPDF)
            full_img = img.copy()
            full_img.thumbnail((FULL_MAX_PX, FULL_MAX_PX), Image.Resampling.LANCZOS)
            full_path.parent.mkdir(parents=True, exist_ok=True)
            full_img.save(full_path, format="JPEG", quality=FULL_QUALITY, optimize=True, progressive=True)

            # Miniatura liviana (WebP)
            thumb_img = img.copy()
            thumb_img.thumbnail((THUMB_MAX_PX, THUMB_MAX_PX), Image.Resampling.LANCZOS)
            thumb_path.parent.mkdir(parents=True, exist_ok=True)
            thumb_img.save(thumb_path, format="WEBP", quality=THUMB_QUALITY, method=4)
        return True
    except Exception as exc:
        print(f"[AVISO] Error optimizando imagen {full_path.name}: {exc}")
        return False


def sync_photos_for_records(
    raw_items: list[dict[str, Any]],
    valid_rec_ids: set[int],
    form_id: str,
    token: str,
    refresh_photos: bool = False,
) -> tuple[dict[int, list[dict[str, str]]], dict[str, int]]:
    FOTOS_THUMB_DIR.mkdir(parents=True, exist_ok=True)
    FOTOS_FULL_DIR.mkdir(parents=True, exist_ok=True)

    session = requests.Session()
    headers_api = {"Authorization": f"Token {token}"}

    fotos_by_rec: dict[int, list[dict[str, str]]] = {}
    expected_thumbs: set[str] = set()
    expected_fulls: set[str] = set()
    stats = {"descargadas": 0, "reutilizadas": 0, "fallidas": 0, "eliminadas": 0}

    for raw in raw_items:
        raw_id = raw.get("_id") or raw.get("id")
        if raw_id is None or not str(raw_id).isdigit():
            continue
        rec_id = int(raw_id)
        if rec_id not in valid_rec_ids:
            continue

        atts = raw.get("_attachments") or []
        if isinstance(atts, str):
            try:
                atts = json.loads(atts)
            except Exception:
                atts = []
        if not isinstance(atts, list) or not atts:
            continue

        rec_fotos: list[dict[str, str]] = []
        for att in atts:
            if not isinstance(att, dict):
                continue
            # Solo procesar imágenes
            mimetype = str(att.get("mimetype") or "").lower()
            filename = str(att.get("filename") or "").lower()
            if mimetype and not mimetype.startswith("image/") and not filename.endswith((".jpg", ".jpeg", ".png", ".webp")):
                continue
            att_id = att.get("id")
            if att_id is None:
                continue

            base_name = f"{rec_id}_{att_id}"
            thumb_name = f"{base_name}.webp"
            full_name = f"{base_name}.jpg"
            thumb_path = FOTOS_THUMB_DIR / thumb_name
            full_path = FOTOS_FULL_DIR / full_name

            if not refresh_photos and thumb_path.exists() and full_path.exists():
                stats["reutilizadas"] += 1
            else:
                img_bytes = download_attachment_bytes(session, form_id, rec_id, att_id, headers_api)
                if img_bytes and optimize_and_save_photo(img_bytes, thumb_path, full_path):
                    stats["descargadas"] += 1
                else:
                    stats["fallidas"] += 1
                    continue

            expected_thumbs.add(thumb_name)
            expected_fulls.add(full_name)
            rec_fotos.append({
                "id": str(att_id),
                "thumb": f"data/fotos/thumb/{thumb_name}",
                "full": f"data/fotos/full/{full_name}",
            })

        if rec_fotos:
            fotos_by_rec[rec_id] = rec_fotos

    # Limpiar fotos huérfanas (si se borró un registro en Kobo)
    for folder, expected in ((FOTOS_THUMB_DIR, expected_thumbs), (FOTOS_FULL_DIR, expected_fulls)):
        for f in folder.iterdir():
            if f.is_file() and f.name != ".gitkeep" and f.name not in expected:
                f.unlink()
                stats["eliminadas"] += 1

    return fotos_by_rec, stats


# ---------------------------------------------------------------------------
# Exportación JSON + KML
# ---------------------------------------------------------------------------

def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def generate_kml(obras: list[dict[str, Any]], target_path: Path) -> None:
    kml = ET.Element("kml", xmlns="http://www.opengis.net/kml/2.2")
    doc = ET.SubElement(kml, "Document")
    ET.SubElement(doc, "name").text = "Obras_Mesa_del_Agua"
    ET.SubElement(doc, "description").text = "Mapeo Digital de Obras Hídricas - Chaco Salteño"

    for o in obras:
        if o.get("lat") is None or o.get("lon") is None:
            continue
        pm = ET.SubElement(doc, "Placemark")
        ET.SubElement(pm, "name").text = o["titulo"]
        rows = [
            ("Fecha", o["fecha"] or "No reg."),
            ("Provincia", o["prov"]),
            ("Departamento", o["depto"]),
            ("Tecnología", o["tec_txt"]),
            ("Estado", o["estado"] or "No reg."),
            ("¿En uso?", o["en_uso"] or "No reg."),
            ("Causa inactividad", o["problema_full"] if o["en_uso"] == "No" else ""),
            ("Calidad del agua", o["calidad"] or "No reg."),
            ("Tratamiento", o["tratamiento"] or "No reg."),
            ("Cuál tratamiento", o["tratamiento_cual"] if o["tratamiento"] == "Si" else ""),
            ("Asistencia técnica", o["asistencia_full"] or "No reg."),
            ("Tipo de usuario", o["usuario"] or "No reg."),
            ("Familias usuarias", str(o["familias"]) if o["familias"] is not None else "No reg."),
        ]
        html = "<h3>Detalles de la obra</h3><table border='1' style='border-collapse:collapse;'>"
        for lbl, val in rows:
            if val:
                html += f"<tr><td style='padding:3px 6px;'><b>{lbl}</b></td><td style='padding:3px 6px;'>{val}</td></tr>"
        html += "</table>"
        ET.SubElement(pm, "description").text = html
        pt = ET.SubElement(pm, "Point")
        ET.SubElement(pt, "coordinates").text = f"{o['lon']},{o['lat']},0"

    target_path.parent.mkdir(parents=True, exist_ok=True)
    tree = ET.ElementTree(kml)
    ET.indent(tree, space="  ")
    tree.write(target_path, encoding="utf-8", xml_declaration=True)


def compute_hash(obras: list[dict[str, Any]]) -> str:
    return hashlib.sha256(
        json.dumps(obras, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).hexdigest()[:16]


def calc_fotos_size_mb() -> float:
    total = 0
    for folder in (FOTOS_THUMB_DIR, FOTOS_FULL_DIR):
        if folder.exists():
            for f in folder.iterdir():
                if f.is_file():
                    total += f.stat().st_size
    return round(total / (1024 * 1024), 2)


def write_outputs(
    obras: list[dict[str, Any]],
    photo_stats: dict[str, int],
    raw_count: int,
    sin_coords: int,
    is_demo: bool = False,
    force_rebuild: bool = False,
) -> bool:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    new_hash = compute_hash(obras)
    meta_path = DATA_DIR / "meta.json"

    if not force_rebuild and meta_path.exists():
        try:
            old = json.loads(meta_path.read_text(encoding="utf-8"))
            if old.get("data_hash") == new_hash and old.get("is_demo") == is_demo and photo_stats.get("descargadas", 0) == 0 and photo_stats.get("eliminadas", 0) == 0:
                print(f"[INFO] Sin cambios en obras ni fotos (hash={new_hash}).")
                return False
        except Exception:
            pass

    obras.sort(key=lambda o: (o.get("fecha") or "", o.get("id") or 0), reverse=True)
    fechas = [o["fecha"] for o in obras if o.get("fecha")]
    now_utc = datetime.now(timezone.utc)
    now_art = now_utc.astimezone(ART_TZ)

    write_json(DATA_DIR / "obras.json", obras)
    generate_kml(obras, DATA_DIR / "obras.kml")

    meta = {
        "updated_at_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "updated_at_art": now_art.strftime("%d/%m/%Y %H:%M h"),
        "data_hash": new_hash,
        "is_demo": is_demo,
        "total_raw": raw_count,
        "total_obras": len(obras),
        "sin_coords_omitidas": sin_coords,
        "obras_con_foto": sum(1 for o in obras if o.get("fotos")),
        "total_fotos": sum(len(o.get("fotos") or []) for o in obras),
        "fotos_peso_mb": calc_fotos_size_mb(),
        "fotos_sync": photo_stats,
        "fecha_min": min(fechas) if fechas else None,
        "fecha_max": max(fechas) if fechas else None,
    }
    write_json(meta_path, meta)

    print(
        f"[OK] Publicadas {len(obras)} obras ({meta['obras_con_foto']} con foto, "
        f"{meta['fotos_peso_mb']} MB) | hash={new_hash} | demo={is_demo}"
    )
    return True


def main() -> int:
    load_local_env()
    token = os.environ.get("KOBO_TOKEN", "").strip()
    if not token:
        print("[ERROR] Falta KOBO_TOKEN. Definilo en GitHub Secrets, en .env o en el entorno.", file=sys.stderr)
        return 1

    form_id = os.environ.get("FORM_ID", DEFAULT_FORM_ID).strip()
    force = os.environ.get("FORCE_REBUILD", "").lower() in ("1", "true", "yes")
    refresh_photos = os.environ.get("REFRESH_PHOTOS", "").lower() in ("1", "true", "yes")
    url = f"https://territorios.inta.gob.ar/api/v2/assets/{form_id}/data/?format=json"
    headers = {"Authorization": f"Token {token}"}

    print("[1/4] Descargando relevamientos de Mesa del Agua desde Kobo...")
    raw_items = fetch_kobo_all(url, headers=headers)
    if not raw_items:
        print("[ERROR] Kobo devolvió vacío; se aborta para no pisar los datos publicados.", file=sys.stderr)
        return 1
    print(f"      -> {len(raw_items)} registros recibidos.")

    print("[2/4] Cargando límites departamentales (Salta / Jujuy) y normalizando registros...")
    deptos_idx = load_deptos_index(GEOJSON_PATH)

    obras_prelim: list[dict[str, Any]] = []
    valid_ids: set[int] = set()
    sin_coords = 0

    for idx_pos, raw in enumerate(raw_items):
        rec = flatten_record(raw)
        lat, lon = parse_coords(rec)
        if lat is None or lon is None:
            sin_coords += 1
            continue

        raw_id = raw.get("_id") or raw.get("id") or (idx_pos + 1)
        rec_id = int(raw_id) if str(raw_id).isdigit() else (idx_pos + 1)
        valid_ids.add(rec_id)

        prov_raw = first_non_empty(rec, ["provincia", "Provincia"]).lower()
        prov_api = {"salta": "Salta", "jujuy": "Jujuy"}.get(prov_raw, "")
        prov_geo, depto = assign_depto(lat, lon, prov_api, deptos_idx)
        prov_final = prov_api or prov_geo or "Sin asignar"

        tec_cod = first_non_empty(rec, ["tecnolog"]) or "otros"
        if tec_cod not in TECNOLOGIA_CONFIG:
            tec_cod = "otros"
        tec_cfg = TECNOLOGIA_CONFIG[tec_cod]
        tec_detalle = first_non_empty(rec, ["Detalle_otras_fuentes_de_agua", "detalle_otras_fuentes_de_agua"])
        titulo = tec_detalle if (tec_cod == "otros" and tec_detalle) else tec_cfg["titulo"]

        asis_raw = first_non_empty(rec, ["asistencia_t_cnica_de_la_obra", "Asistencia_t_cnica_de_la_obra", "asistencia"])
        asis_corta = map_label(asis_raw, "asistencia") or "Sin asistencia"
        desea_ampliar = first_non_empty(rec, ["Desea_ampliar_su_respuesta", "desea_ampliar_su_respuesta"]).lower()
        asis_det = first_non_empty(rec, ["Detalle_de_la_asistencia_t_cnica", "detalle_de_la_asistencia_t_cnica"])
        asis_full = f"{asis_corta} ({asis_det})" if (desea_ampliar in ("si", "sí") and asis_det) else asis_corta

        en_uso = normalize_si_no(first_non_empty(rec, ["En_uso", "en_uso"]))
        prob_raw = first_non_empty(rec, ["Problemas_asociados_al_No_uso", "problemas_asociados_al_no_uso", "causas_del_no_uso"])
        prob_txt = map_label(prob_raw, "problemas") if en_uso == "No" else ""
        prob_det = first_non_empty(rec, ["Ampliar_la_respuesta", "ampliar_la_respuesta"]) if en_uso == "No" else ""
        prob_full = f"Otras: {prob_det}" if (prob_txt == "Otras" and prob_det) else prob_txt

        tratamiento = normalize_si_no(first_non_empty(rec, ["Realiza_tratamiento_del_agua_a", "realiza_tratamiento_del_agua_a"]))
        trat_cual = first_non_empty(rec, ["Cual", "cual"]) if tratamiento == "Si" else ""

        obras_prelim.append({
            "id": rec_id,
            "fecha": parse_date_iso(rec),
            "lat": lat,
            "lon": lon,
            "prov": prov_final,
            "depto": depto,
            "tec_cod": tec_cod,
            "tec_txt": tec_cfg["titulo"],
            "tec_color": tec_cfg["color"],
            "tec_detalle": tec_detalle,
            "titulo": titulo,
            "estado": map_label(first_non_empty(rec, ["estado_de_la_obra", "Estado_de_la_obra", "estado"]), "estado"),
            "en_uso": en_uso,
            "problema": prob_txt,
            "problema_det": prob_det,
            "problema_full": prob_full,
            "asistencia": asis_corta,
            "asistencia_det": asis_det if desea_ampliar in ("si", "sí") else "",
            "asistencia_full": asis_full,
            "usuario": map_label(first_non_empty(rec, ["usuario", "Usuario"]), "usuario"),
            "familias": parse_int_or_none(first_non_empty(rec, ["Cantidad_de_familias_usuarias", "cantidad_de_familias_usuarias"])),
            "calidad": map_label(first_non_empty(rec, ["calidad_del_agua", "Calidad_del_agua", "calidad"]), "calidad"),
            "tratamiento": tratamiento,
            "tratamiento_cual": trat_cual,
            "fotos": [],
        })

    print(f"      -> {len(obras_prelim)} obras georreferenciadas ({sin_coords} sin GPS omitidas).")

    print("[3/4] Sincronizando fotografías incrementales (WebP thumb + JPEG 1024px)...")
    fotos_by_rec, photo_stats = sync_photos_for_records(
        raw_items, valid_ids, form_id, token, refresh_photos=refresh_photos
    )
    for o in obras_prelim:
        o["fotos"] = fotos_by_rec.get(o["id"], [])
    print(
        f"      -> descargadas: {photo_stats['descargadas']}, "
        f"reutilizadas: {photo_stats['reutilizadas']}, "
        f"fallidas: {photo_stats['fallidas']}, "
        f"eliminadas: {photo_stats['eliminadas']}."
    )

    print("[4/4] Escribiendo JSON, KML y metadatos...")
    changed = write_outputs(obras_prelim, photo_stats, len(raw_items), sin_coords, is_demo=False, force_rebuild=force)
    print(f"Finalizado. Cambios escritos: {'SÍ' if changed else 'NO'}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
