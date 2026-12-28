# Mesa del Agua · Chaco Salteño (Portal Web Moderno)

Versión moderna, rápida y adaptable a celulares del mapa de obras hídricas de la **Mesa del Agua** (INTA · FUNDAPAZ · Gobierno de Salta), diseñada para alojarse **gratis en GitHub Pages** y sincronizar automáticamente datos y **fotografías optimizadas** desde KoboToolbox mediante GitHub Actions.

## Mejoras principales respecto a Streamlit

- **Velocidad instantánea:** el cálculo espacial (`shapely` + `deptos.geojson` de 9,1 MB) se ejecuta **una sola vez en GitHub Actions**. Los visitantes descargan solo `obras.json` (~120 KB).
- **Fotografías instantáneas (Opción 1 – Incremental en el mismo repo):**
  - Cada foto se rota automáticamente (`ImageOps.exif_transpose`) y se guarda en:
    - `site/data/fotos/thumb/{id}_{adjunto}.webp` (360 px, ~15 KB) para popups y tabla.
    - `site/data/fotos/full/{id}_{adjunto}.jpg` (1024 px, ~90 KB) para la ficha, el zoom lightbox y el PDF individual.
  - En cada ejecución de GitHub Actions **solo se bajan las fotos nuevas**; las existentes se reutilizan y se eliminan automáticamente las huérfanas si se borra un registro en Kobo.
- **Todos los filtros originales + extras:** fecha inicio/fin, provincia, departamento en cascada, tecnología, ¿en uso?, estado, calidad, tipo de usuario, más asistencia técnica, *solo con fotografía*, buscador libre y agrupación opcional de marcadores.
- **9 gráficos interactivos (Chart.js):** incluye comparativas apiladas (*Estado por tecnología* y *Calidad por tecnología*), *Familias beneficiadas por departamento* y *Causas de inactividad*.
- **Exportaciones completas en navegador:** **Ficha Técnica Individual PDF** (con foto real, vista satelital y mapa departamental), **PDF Resumen Territorial (horizontal)**, **Excel multi-hoja (.xlsx)** con las 12 matrices Salta/Jujuy + hoja `Obras_Filtradas`, **CSV** y **KML**.
- **Modo oscuro por defecto**, buscador de localidades Georef Argentina, Argenmap (IGN) / Google Híbrido / Google Satélite / OpenStreetMap, PWA y vista previa para WhatsApp.

---

## Cómo probarlo en tu PC

El proyecto ya trae datos y fotografías de demostración (`is_demo: true`):

```powershell
cd C:\INTA\IA\mesagua\mesa-agua-web\site
python -m http.server 8080
```

Abrí `http://localhost:8080`.

Para probar con **datos y fotos reales de Kobo** localmente:
1. Copiá `.env.example` como `.env` en `C:\INTA\IA\mesagua\mesa-agua-web\` y pegá tu `KOBO_TOKEN`.
2. Ejecutá:
   ```powershell
   cd C:\INTA\IA\mesagua\mesa-agua-web
   pip install -r scripts\requirements.txt
   python scripts\sync_kobo.py
   ```
   *(El `.env` está en `.gitignore`, nunca se sube a GitHub).*

---

## Cómo publicarlo en GitHub Pages

1. Creá un repositorio **público** en GitHub (ej. `mesa-agua`) y subí el contenido de `mesa-agua-web\` a la rama `main`:
   ```powershell
   cd C:\INTA\IA\mesagua\mesa-agua-web
   git init
   git branch -M main
   git add .
   git status   # verificá que NO aparezca .env
   git commit -m "feat: portal web moderno Mesa del Agua"
   git remote add origin https://github.com/TU_USUARIO/mesa-agua.git
   git push -u origin main
   ```
2. **Cargá el secret:** `Settings → Secrets and variables → Actions → New repository secret` → Nombre **`KOBO_TOKEN`**.
3. **Permisos de escritura:** `Settings → Actions → General → Workflow permissions` → **Read and write permissions**.
4. **Activá Pages:** `Settings → Pages → Build and deployment → Source` → **`GitHub Actions`**.
5. **Primera sincronización real:** `Actions → "Actualizar datos y fotos desde Kobo" → Run workflow`.
   - Automáticamente reemplaza los datos demo, descarga todas las fotos optimizadas y dispara la publicación en GitHub Pages.
   - Si alguna vez querés recomprimir/rebajar todas las fotos, marcá la opción `refresh_photos` al ejecutar el workflow manualmente.
