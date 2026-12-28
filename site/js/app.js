// ==========================================================================
// Mesa del Agua · SPA Moderna (Mapa + Ficha + Fotos instantáneas + Gráficos)
// ==========================================================================

import {
  CALIDAD_COLORS,
  ESTADO_COLORS,
  ORDEN_ASISTENCIA,
  ORDEN_CALIDAD,
  ORDEN_ESTADO,
  ORDEN_PROBLEMAS,
  ORDEN_TECNOLOGIAS,
  ORDEN_USUARIOS,
  TECNOLOGIAS,
  TEC_COLOR_MAP,
  badgeClassCalidad,
  badgeClassEstado,
  buildAllMatrices,
  escapeHtml,
  formatDateAR,
  formatInt,
  store,
} from "./data.js";
import {
  exportFichaIndividualPdf,
  exportObrasCsv,
  exportObrasKml,
  exportResumenTerritorialPdf,
  exportResumenXlsx,
} from "./exports.js";

const $ = (id) => document.getElementById(id);

const state = {
  view: "mapa",
  filtered: [],
  selectedId: null,
  selectedPhotoIdx: 0,
  tableSort: { key: "fecha", dir: "desc" },
  charts: {},
  statsDirty: true,
  terrDirty: true,
  tableDirty: true,
};

let map = null;
let plainLayer = null;
let clusterLayer = null;
let highlightRing = null;
let markerById = new Map();
let toastTimer = null;

// ---------------- Utilidades ----------------
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 3200);
}

function isDark() {
  return document.documentElement.getAttribute("data-theme") === "dark";
}

function updateThemeIcon() {
  $("themeIcon").innerHTML = isDark()
    ? '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>'
    : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
}

function toggleTheme() {
  const next = isDark() ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try { localStorage.setItem("mesa_theme", next); } catch {}
  updateThemeIcon();
  state.statsDirty = true;
  if (state.view === "estadisticas") renderStats();
}

function chartColors() {
  return {
    text: isDark() ? "#cbd5e1" : "#334155",
    grid: isDark() ? "rgba(148,163,184,0.16)" : "rgba(15,23,42,0.08)",
  };
}

function populateSelect(el, values, placeholder) {
  const prev = el.value;
  el.innerHTML = `<option value="">${escapeHtml(placeholder)}</option>` +
    values.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
  if (values.includes(prev)) el.value = prev;
}

function countBy(arr, keyFn) {
  const mapCount = new Map();
  for (const item of arr) {
    const k = keyFn(item) || "Sin dato";
    mapCount.set(k, (mapCount.get(k) || 0) + 1);
  }
  return mapCount;
}

// ---------------- Navegación ----------------
function switchView(view) {
  state.view = view;
  document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  document.querySelectorAll(".section-view").forEach((s) => s.classList.toggle("hidden", s.id !== `view-${view}`));
  // Mostrar filtros en mapa/estadísticas/territorial/tabla; ocultarlos en Acerca de
  $("filtersPanel").classList.toggle("hidden", view === "acerca");
  $("kpiStrip").classList.toggle("hidden", view === "acerca");

  if (view === "mapa" && map) setTimeout(() => map.invalidateSize(), 60);
  if (view === "estadisticas" && state.statsDirty) renderStats();
  if (view === "territorial" && state.terrDirty) renderTerritorial();
  if (view === "tabla" && state.tableDirty) renderTable();

  try { history.replaceState(null, "", `#${view}`); } catch {}
}

// ---------------- Filtros ----------------
function updateDeptoOptions() {
  const prov = $("fProv").value;
  const deptos = [...new Set(
    store.obras
      .filter((o) => (!prov || o.prov === prov) && o.depto && o.depto !== "Sin asignar")
      .map((o) => o.depto)
  )].sort((a, b) => a.localeCompare(b, "es"));
  populateSelect($("fDepto"), deptos, "Todos");
}

function applyFilters() {
  const from = $("fFrom").value;
  const to = $("fTo").value;
  const prov = $("fProv").value;
  const depto = $("fDepto").value;
  const tec = $("fTec").value;
  const uso = $("fUso").value;
  const estado = $("fEstado").value;
  const calidad = $("fCalidad").value;
  const usuario = $("fUsuario").value;
  const asis = $("fAsis").value;
  const q = $("fSearch").value.trim().toLowerCase();
  const onlyPhoto = $("fOnlyPhoto").checked;

  let activeCount = 0;
  if (from && from > (store.meta.fecha_min || "")) activeCount++;
  if (to && to < (store.meta.fecha_max || "")) activeCount++;
  if (prov) activeCount++;
  if (depto) activeCount++;
  if (tec) activeCount++;
  if (uso) activeCount++;
  if (estado) activeCount++;
  if (calidad) activeCount++;
  if (usuario) activeCount++;
  if (asis) activeCount++;
  if (q) activeCount++;
  if (onlyPhoto) activeCount++;

  $("filterActiveCount").textContent = activeCount ? `${activeCount} filtro${activeCount > 1 ? "s" : ""} activo${activeCount > 1 ? "s" : ""}` : "Sin filtros activos";

  const rows = store.obras.filter((o) => {
    if (from && o.fecha && o.fecha < from) return false;
    if (to && o.fecha && o.fecha > to) return false;
    if (prov && o.prov !== prov) return false;
    if (depto && o.depto !== depto) return false;
    if (tec && o.tec_txt !== tec) return false;
    if (uso && o.en_uso !== uso) return false;
    if (estado && o.estado !== estado) return false;
    if (calidad && o.calidad !== calidad) return false;
    if (usuario && o.usuario !== usuario) return false;
    if (asis && o.asistencia !== asis) return false;
    if (onlyPhoto && !(o.fotos && o.fotos.length)) return false;
    if (q) {
      const hay = `${o.titulo} ${o.tec_txt} ${o.tec_detalle} ${o.depto} ${o.prov} ${o.usuario} ${o.asistencia_full} ${o.problema_full} ${o.tratamiento_cual}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  state.filtered = rows;
  $("filterResultCount").textContent = `Mostrando ${formatInt(rows.length)} de ${formatInt(store.obras.length)} obras`;

  // Si la obra seleccionada quedó fuera del filtro, limpiar ficha
  if (state.selectedId && !rows.some((o) => o.id === state.selectedId)) {
    state.selectedId = null;
    clearHighlight();
    renderFichaEmpty();
  }

  state.statsDirty = true;
  state.terrDirty = true;
  state.tableDirty = true;

  renderKpis(rows);
  renderMapMarkers(rows);
  if (state.view === "estadisticas") renderStats();
  if (state.view === "territorial") renderTerritorial();
  if (state.view === "tabla") renderTable();
}

function resetFilters() {
  $("fFrom").value = store.meta.fecha_min || "";
  $("fTo").value = store.meta.fecha_max || "";
  $("fProv").value = "";
  updateDeptoOptions();
  $("fDepto").value = "";
  $("fTec").value = "";
  $("fUso").value = "";
  $("fEstado").value = "";
  $("fCalidad").value = "";
  $("fUsuario").value = "";
  $("fAsis").value = "";
  $("fSearch").value = "";
  $("fOnlyPhoto").checked = false;
  applyFilters();
}

// ---------------- KPIs ----------------
function renderKpis(rows) {
  const n = rows.length;
  const provSet = new Set(rows.map((o) => o.prov).filter((p) => p && p !== "Sin asignar"));
  const deptoSet = new Set(rows.map((o) => o.depto).filter((d) => d && d !== "Sin asignar"));
  $("kpiTotal").textContent = formatInt(n);
  $("kpiTotalMeta").textContent = n ? `${deptoSet.size} deptos · ${provSet.size} prov.` : "Sin coincidencias";

  const enUso = rows.filter((o) => o.en_uso === "Si").length;
  const inact = rows.filter((o) => o.en_uso === "No").length;
  const pctUso = n ? Math.round((enUso / n) * 100) : 0;
  $("kpiEnUso").textContent = n ? `${pctUso}%` : "—";
  $("kpiEnUsoMeta").textContent = `${formatInt(enUso)} activas · ${formatInt(inact)} sin uso`;

  const fams = rows.reduce((s, o) => s + (Number(o.familias) || 0), 0);
  const conFam = rows.filter((o) => o.familias !== null && o.familias !== undefined).length;
  $("kpiFamilias").textContent = formatInt(fams);
  $("kpiFamiliasMeta").textContent = `declaradas en ${formatInt(conFam)} obras`;

  const calBuena = rows.filter((o) => o.calidad === "Buena").length;
  const calMala = rows.filter((o) => o.calidad === "Mala").length;
  const pctCal = n ? Math.round((calBuena / n) * 100) : 0;
  $("kpiCalidad").textContent = n ? `${pctCal}%` : "—";
  $("kpiCalidadMeta").textContent = `${calBuena} buena · ${calMala} mala`;

  const conFoto = rows.filter((o) => o.fotos && o.fotos.length).length;
  const pctFoto = n ? Math.round((conFoto / n) * 100) : 0;
  $("kpiFotos").textContent = formatInt(conFoto);
  $("kpiFotosMeta").textContent = n ? `${pctFoto}% con registro fotográfico` : "—";
}

// ---------------- Mapa Leaflet ----------------
function addGeorefControl(targetMap) {
  const GeorefCtrl = L.Control.extend({
    options: { position: "topleft" },
    onAdd() {
      const wrap = L.DomUtil.create("div", "georef-ctrl leaflet-bar");
      const btn = L.DomUtil.create("button", "georef-toggle", wrap);
      btn.type = "button";
      btn.title = "Buscar localidad (Georef Argentina)";
      btn.textContent = "🔍";

      const box = L.DomUtil.create("div", "georef-box hidden", wrap);
      const input = L.DomUtil.create("input", "", box);
      input.type = "text";
      input.placeholder = "Buscar localidad...";
      const list = L.DomUtil.create("div", "georef-results hidden", box);

      L.DomEvent.disableClickPropagation(wrap);
      L.DomEvent.disableScrollPropagation(list);

      btn.onclick = (e) => {
        e.preventDefault();
        box.classList.toggle("hidden");
        if (!box.classList.contains("hidden")) input.focus();
      };

      let timer = null;
      input.oninput = () => {
        clearTimeout(timer);
        const q = input.value.trim();
        if (q.length < 3) { list.innerHTML = ""; list.classList.add("hidden"); return; }
        timer = setTimeout(async () => {
          try {
            const res = await fetch(`https://apis.datos.gob.ar/georef/api/localidades?nombre=${encodeURIComponent(q)}&max=6`);
            const data = await res.json();
            const locs = data.localidades || [];
            if (!locs.length) { list.classList.add("hidden"); return; }
            list.innerHTML = locs.map((l) => `
              <div class="georef-item" data-lat="${l.centroide.lat}" data-lon="${l.centroide.lon}" data-name="${escapeHtml(l.nombre)}" data-sub="${escapeHtml(l.departamento.nombre + ", " + l.provincia.nombre)}">
                <strong>${escapeHtml(l.nombre)}</strong>, ${escapeHtml(l.departamento.nombre)}, ${escapeHtml(l.provincia.nombre)}
              </div>
            `).join("");
            list.classList.remove("hidden");
          } catch {}
        }, 260);
      };

      list.onclick = (e) => {
        const item = e.target.closest(".georef-item");
        if (!item) return;
        const lat = Number(item.dataset.lat);
        const lon = Number(item.dataset.lon);
        targetMap.flyTo([lat, lon], 13);
        L.popup().setLatLng([lat, lon])
          .setContent(`<strong>${escapeHtml(item.dataset.name)}</strong><br><span style="font-size:12px;">${escapeHtml(item.dataset.sub)}</span>`)
          .openOn(targetMap);
        box.classList.add("hidden");
      };

      return wrap;
    },
  });
  new GeorefCtrl().addTo(targetMap);
}

function initMap() {
  const argenmap = L.tileLayer(
    "https://wms.ign.gob.ar/geoserver/gwc/service/tms/1.0.0/capabaseargenmap@EPSG%3A3857@png/{z}/{x}/{-y}.png",
    { attribution: "IGN Argenmap", maxZoom: 20, maxNativeZoom: 18 }
  );
  const googleHybrid = L.tileLayer(
    "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
    { attribution: "Google Híbrido", maxZoom: 22, maxNativeZoom: 18 }
  );
  const googleSat = L.tileLayer(
    "https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}",
    { attribution: "Google Satélite", maxZoom: 22, maxNativeZoom: 18 }
  );
  const osm = L.tileLayer(
    "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    { attribution: "OpenStreetMap", maxZoom: 19 }
  );

  map = L.map("mainMap", {
    center: [-23.8, -63.8],
    zoom: 7,
    maxZoom: 22,
    layers: [argenmap],
  });

  L.control.layers(
    {
      "Argenmap (IGN)": argenmap,
      "Google Híbrido": googleHybrid,
      "Google Satélite": googleSat,
      "OpenStreetMap": osm,
    },
    null,
    { position: "topright" }
  ).addTo(map);

  addGeorefControl(map);

  // Leyenda plegable
  const legend = L.control({ position: "bottomright" });
  legend.onAdd = () => {
    const div = L.DomUtil.create("div", "map-legend");
    div.innerHTML = `<details open><summary>Leyenda</summary><div class="legend-list">` +
      TECNOLOGIAS.map((t) => `<div class="legend-row"><span class="legend-dot" style="background:${t.color};"></span><span>${escapeHtml(t.titulo)}</span></div>`).join("") +
      `</div></details>`;
    L.DomEvent.disableClickPropagation(div);
    return div;
  };
  legend.addTo(map);

  plainLayer = L.layerGroup().addTo(map);
  clusterLayer = L.markerClusterGroup({ maxClusterRadius: 40 });
}

function clearHighlight() {
  if (highlightRing && map) {
    map.removeLayer(highlightRing);
    highlightRing = null;
  }
}

function renderMapMarkers(rows, fit = true) {
  if (!map) return;
  plainLayer.clearLayers();
  clusterLayer.clearLayers();
  markerById.clear();

  const useCluster = $("clusterToggle").checked;
  if (useCluster) {
    if (map.hasLayer(plainLayer)) map.removeLayer(plainLayer);
    if (!map.hasLayer(clusterLayer)) map.addLayer(clusterLayer);
  } else {
    if (map.hasLayer(clusterLayer)) map.removeLayer(clusterLayer);
    if (!map.hasLayer(plainLayer)) map.addLayer(plainLayer);
  }

  const target = useCluster ? clusterLayer : plainLayer;
  const bounds = [];

  for (const o of rows) {
    if (o.lat === null || o.lon === null) continue;
    const isInactive = o.en_uso === "No";
    const m = L.circleMarker([o.lat, o.lon], {
      radius: isInactive ? 7.5 : 8,
      color: isInactive ? "#fef08a" : "#ffffff",
      weight: isInactive ? 2.5 : 2,
      fillColor: o.tec_color || "#334155",
      fillOpacity: 0.92,
    });

    const thumbHtml = o.fotos?.length
      ? `<img class="popup-thumb" src="${escapeHtml(o.fotos[0].thumb)}" alt="Foto" loading="lazy" />`
      : "";
    m.bindPopup(`
      <div class="popup-box" style="--pop-color:${escapeHtml(o.tec_color)};">
        <div class="popup-title">${escapeHtml(o.titulo)}</div>
        <div class="popup-row"><strong>${escapeHtml(o.depto)}, ${escapeHtml(o.prov)}</strong></div>
        <div class="popup-row">Fecha: ${formatDateAR(o.fecha)} · En uso: <strong>${escapeHtml(o.en_uso || "—")}</strong></div>
        ${thumbHtml}
      </div>
    `, { maxWidth: 240 });

    m.on("click", () => selectObra(o.id, false));
    target.addLayer(m);
    markerById.set(o.id, m);
    bounds.push([o.lat, o.lon]);
  }

  if (fit && bounds.length && !state.selectedId) {
    map.fitBounds(bounds, { padding: [32, 32], maxZoom: 12 });
  }
}

// ---------------- Ficha Técnica Lateral ----------------
function renderFichaEmpty() {
  $("fichaTitle").textContent = "Seleccioná una obra";
  $("fichaLoc").textContent = "Hacé clic en un marcador del mapa";
  $("fichaContent").className = "ficha-placeholder";
  $("fichaContent").innerHTML = `Al elegir un punto vas a ver al instante sus datos técnicos, la <strong>fotografía de campo</strong> (con zoom) y la descarga en <strong>PDF</strong>.`;
}

function selectObra(id, panMap = true) {
  const obra = store.byId.get(Number(id));
  if (!obra) return;
  state.selectedId = obra.id;
  state.selectedPhotoIdx = 0;

  clearHighlight();
  if (map && obra.lat !== null && obra.lon !== null) {
    highlightRing = L.circleMarker([obra.lat, obra.lon], {
      radius: 16,
      color: "#FFD700",
      weight: 3.5,
      fillColor: "#FFEA00",
      fillOpacity: 0.25,
      interactive: false,
    }).addTo(map);
    if (panMap) {
      map.flyTo([obra.lat, obra.lon], Math.max(map.getZoom(), 14));
      const mk = markerById.get(obra.id);
      if (mk && !$("clusterToggle").checked) mk.openPopup();
    }
  }

  renderFicha(obra);
}

function renderFicha(o) {
  $("fichaTitle").textContent = o.titulo;
  $("fichaLoc").textContent = `${o.depto} · ${o.prov} · ${formatDateAR(o.fecha)}`;

  const fotos = o.fotos || [];
  let photoHtml = `<div class="ficha-no-photo">Sin fotografía registrada</div>`;
  if (fotos.length) {
    const f = fotos[Math.min(state.selectedPhotoIdx, fotos.length - 1)];
    const navHtml = fotos.length > 1
      ? `<button class="photo-nav prev" id="photoPrev" type="button">‹</button><button class="photo-nav next" id="photoNext" type="button">›</button>`
      : "";
    photoHtml = `
      <div class="ficha-photo-wrap" id="fichaPhotoBox">
        <img src="${escapeHtml(f.full)}" alt="Fotografía de ${escapeHtml(o.titulo)}" />
        ${navHtml}
        <span class="photo-zoom-hint">${fotos.length > 1 ? `${state.selectedPhotoIdx + 1}/${fotos.length} · ` : ""}Ampliar</span>
      </div>
    `;
  }

  const usoBadge = o.en_uso === "Si"
    ? `<span class="badge badge-green">En uso</span>`
    : o.en_uso === "No"
      ? `<span class="badge badge-red">Sin uso</span>`
      : `<span class="badge badge-gray">Uso S/D</span>`;
  const estBadge = o.estado ? `<span class="badge ${badgeClassEstado(o.estado)}">Estado: ${escapeHtml(o.estado)}</span>` : "";
  const calBadge = o.calidad ? `<span class="badge ${badgeClassCalidad(o.calidad)}">Agua: ${escapeHtml(o.calidad)}</span>` : "";

  const alertHtml = o.en_uso === "No" && o.problema_full
    ? `<div class="ficha-alert"><strong>Causa de inactividad:</strong> ${escapeHtml(o.problema_full)}</div>`
    : "";

  const tratStr = o.tratamiento === "Si" && o.tratamiento_cual
    ? `Sí (${o.tratamiento_cual})`
    : o.tratamiento || "No reg.";

  $("fichaContent").className = "";
  $("fichaContent").innerHTML = `
    ${photoHtml}
    <div class="ficha-body">
      <div class="ficha-badges">${usoBadge}${estBadge}${calBadge}</div>
      ${alertHtml}
      <dl class="ficha-list">
        <dt>Tecnología</dt><dd>${escapeHtml(o.tec_txt)}</dd>
        <dt>Fecha relev.</dt><dd class="tabular">${formatDateAR(o.fecha)}</dd>
        <dt>Asistencia téc.</dt><dd>${escapeHtml(o.asistencia_full || "No reg.")}</dd>
        <dt>Tipo usuario</dt><dd>${escapeHtml(o.usuario || "No reg.")}</dd>
        <dt>Familias</dt><dd class="tabular">${o.familias !== null && o.familias !== undefined ? formatInt(o.familias) : "No reg."}</dd>
        <dt>Tratamiento</dt><dd>${escapeHtml(tratStr)}</dd>
        <dt>GPS</dt><dd class="tabular">${Number(o.lat).toFixed(5)}, ${Number(o.lon).toFixed(5)}</dd>
      </dl>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button id="btnFichaPdf" class="btn btn-primary" style="flex:1;" type="button">Descargar Ficha PDF</button>
        <a class="btn" href="https://www.google.com/maps?q=${o.lat},${o.lon}" target="_blank" rel="noopener" title="Abrir en Google Maps">Maps</a>
      </div>
    </div>
  `;

  if (fotos.length) {
    $("fichaPhotoBox").addEventListener("click", (e) => {
      if (e.target.closest(".photo-nav")) return;
      const cur = fotos[Math.min(state.selectedPhotoIdx, fotos.length - 1)];
      $("lightboxImg").src = cur.full;
      $("lightboxCaption").textContent = `${o.titulo} · ${o.depto}, ${o.prov} (${formatDateAR(o.fecha)})`;
      $("lightbox").classList.remove("hidden");
    });
    if ($("photoPrev")) {
      $("photoPrev").addEventListener("click", (e) => {
        e.stopPropagation();
        state.selectedPhotoIdx = (state.selectedPhotoIdx - 1 + fotos.length) % fotos.length;
        renderFicha(o);
      });
      $("photoNext").addEventListener("click", (e) => {
        e.stopPropagation();
        state.selectedPhotoIdx = (state.selectedPhotoIdx + 1) % fotos.length;
        renderFicha(o);
      });
    }
  }

  $("btnFichaPdf").addEventListener("click", async () => {
    const btn = $("btnFichaPdf");
    btn.disabled = true;
    btn.textContent = "Generando PDF...";
    try {
      await exportFichaIndividualPdf(o);
      showToast("Ficha técnica PDF descargada.");
    } catch (err) {
      showToast(`Error PDF: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = "Descargar Ficha PDF";
    }
  });
}

// ---------------- Estadísticas (10 gráficos mejorados) ----------------
function setChart(key, canvasId, config) {
  const el = $(canvasId);
  if (!el) return;
  if (state.charts[key]) state.charts[key].destroy();
  state.charts[key] = new Chart(el, config);
}

function renderStats() {
  state.statsDirty = false;
  const rows = state.filtered;
  const pal = chartColors();
  const total = rows.length || 1;

  // 1. Tecnologías (barras horizontales ordenadas con % tooltip)
  const tecCounts = [...countBy(rows, (o) => o.tec_txt).entries()].sort((a, b) => b[1] - a[1]);
  setChart("tec", "chTec", {
    type: "bar",
    data: {
      labels: tecCounts.map((x) => x[0]),
      datasets: [{
        data: tecCounts.map((x) => x[1]),
        backgroundColor: tecCounts.map((x) => TEC_COLOR_MAP[x[0]] || "#64748b"),
        borderRadius: 6,
      }],
    },
    options: {
      indexAxis: "y",
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => `${c.raw} obras (${((c.raw / total) * 100).toFixed(1)}%)` } },
      },
      scales: {
        x: { beginAtZero: true, grid: { color: pal.grid }, ticks: { color: pal.text, precision: 0 } },
        y: { grid: { display: false }, ticks: { color: pal.text, font: { size: 11, weight: 600 } } },
      },
    },
  });

  // 2. Estado por Tecnología (apilado)
  const tecLabels = tecCounts.map((x) => x[0]);
  setChart("estadoTec", "chEstadoTec", {
    type: "bar",
    data: {
      labels: tecLabels,
      datasets: ORDEN_ESTADO.map((est) => ({
        label: est,
        data: tecLabels.map((t) => rows.filter((o) => o.tec_txt === t && o.estado === est).length),
        backgroundColor: ESTADO_COLORS[est],
        borderRadius: 3,
      })),
    },
    options: {
      indexAxis: "y",
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: pal.text } } },
      scales: {
        x: { stacked: true, beginAtZero: true, grid: { color: pal.grid }, ticks: { color: pal.text, precision: 0 } },
        y: { stacked: true, grid: { display: false }, ticks: { color: pal.text, font: { size: 10.5 } } },
      },
    },
  });

  // 3. Estado funcional (doughnut)
  const estMap = countBy(rows, (o) => o.estado || "Sin dato");
  const estOrder = [...ORDEN_ESTADO, "Sin dato"].filter((k) => estMap.get(k));
  setChart("estado", "chEstado", {
    type: "doughnut",
    data: {
      labels: estOrder,
      datasets: [{ data: estOrder.map((k) => estMap.get(k)), backgroundColor: estOrder.map((k) => ESTADO_COLORS[k]), borderWidth: 0 }],
    },
    options: { responsive: true, maintainAspectRatio: false, cutout: "62%", plugins: { legend: { position: "bottom", labels: { color: pal.text } } } },
  });

  // 4. Calidad del agua (doughnut)
  const calMap = countBy(rows, (o) => o.calidad || "Sin dato");
  const calOrder = [...ORDEN_CALIDAD, "Sin dato"].filter((k) => calMap.get(k));
  setChart("calidad", "chCalidad", {
    type: "doughnut",
    data: {
      labels: calOrder,
      datasets: [{ data: calOrder.map((k) => calMap.get(k)), backgroundColor: calOrder.map((k) => CALIDAD_COLORS[k]), borderWidth: 0 }],
    },
    options: { responsive: true, maintainAspectRatio: false, cutout: "62%", plugins: { legend: { position: "bottom", labels: { color: pal.text } } } },
  });

  // 5. Asistencia técnica
  const asisCounts = ORDEN_ASISTENCIA.map((a) => [a, rows.filter((o) => o.asistencia === a).length]).filter((x) => x[1] > 0);
  setChart("asis", "chAsis", {
    type: "bar",
    data: {
      labels: asisCounts.map((x) => x[0]),
      datasets: [{ data: asisCounts.map((x) => x[1]), backgroundColor: "#0284c7", borderRadius: 6 }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { color: pal.text, font: { size: 10.5 } } },
        y: { beginAtZero: true, grid: { color: pal.grid }, ticks: { color: pal.text, precision: 0 } },
      },
    },
  });

  // 6. Calidad por Tecnología (apilado)
  setChart("calidadTec", "chCalidadTec", {
    type: "bar",
    data: {
      labels: tecLabels,
      datasets: ORDEN_CALIDAD.map((cal) => ({
        label: cal,
        data: tecLabels.map((t) => rows.filter((o) => o.tec_txt === t && o.calidad === cal).length),
        backgroundColor: CALIDAD_COLORS[cal],
        borderRadius: 3,
      })),
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: pal.text } } },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { color: pal.text, font: { size: 10 }, maxRotation: 30 } },
        y: { stacked: true, beginAtZero: true, grid: { color: pal.grid }, ticks: { color: pal.text, precision: 0 } },
      },
    },
  });

  // 7. Tipos de usuario
  const usuCounts = [...countBy(rows, (o) => o.usuario || "Sin dato").entries()].sort((a, b) => b[1] - a[1]);
  setChart("usuario", "chUsuario", {
    type: "bar",
    data: {
      labels: usuCounts.map((x) => x[0]),
      datasets: [{ data: usuCounts.map((x) => x[1]), backgroundColor: "#0d9488", borderRadius: 6 }],
    },
    options: {
      indexAxis: "y",
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { beginAtZero: true, grid: { color: pal.grid }, ticks: { color: pal.text, precision: 0 } },
        y: { grid: { display: false }, ticks: { color: pal.text, font: { size: 11 } } },
      },
    },
  });

  // 8. Causas del No Uso
  const inact = rows.filter((o) => o.en_uso === "No");
  $("chProbCaption").textContent = inact.length
    ? `${inact.length} obras inactivas identificadas`
    : "Todas las obras filtradas están en uso";
  const probCounts = ORDEN_PROBLEMAS.map((p) => [p, inact.filter((o) => o.problema === p).length]).sort((a, b) => b[1] - a[1]);
  setChart("prob", "chProb", {
    type: "bar",
    data: {
      labels: probCounts.map((x) => x[0]),
      datasets: [{ data: probCounts.map((x) => x[1]), backgroundColor: "#dc2626", borderRadius: 6 }],
    },
    options: {
      indexAxis: "y",
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { beginAtZero: true, grid: { color: pal.grid }, ticks: { color: pal.text, precision: 0 } },
        y: { grid: { display: false }, ticks: { color: pal.text, font: { size: 10.5 } } },
      },
    },
  });

  // 9. Familias usuarias por departamento (Top 10)
  const famByDepto = new Map();
  for (const o of rows) {
    if (!o.depto || o.depto === "Sin asignar") continue;
    famByDepto.set(o.depto, (famByDepto.get(o.depto) || 0) + (Number(o.familias) || 0));
  }
  const topFam = [...famByDepto.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  setChart("famDepto", "chFamDepto", {
    type: "bar",
    data: {
      labels: topFam.map((x) => x[0]),
      datasets: [{ data: topFam.map((x) => x[1]), backgroundColor: "#2563eb", borderRadius: 6 }],
    },
    options: {
      indexAxis: "y",
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { beginAtZero: true, grid: { color: pal.grid }, ticks: { color: pal.text, precision: 0 } },
        y: { grid: { display: false }, ticks: { color: pal.text, font: { size: 11 } } },
      },
    },
  });
}

// ---------------- Resumen Territorial ----------------
function renderTerritorial() {
  state.terrDirty = false;
  const rows = state.filtered;
  const inact = rows.filter((o) => o.en_uso === "No").length;
  $("terrControlText").textContent = `Control de consistencia: ${formatInt(rows.length)} obras procesadas · ${formatInt(inact)} obras sin uso`;

  const matrices = buildAllMatrices(rows);
  $("matricesContainer").innerHTML = matrices.map((m) => {
    const provBlocks = ["Salta", "Jujuy"].map((prov) => {
      const d = m.data[prov];
      if (!d.rows.length) {
        return `<div class="matrix-block"><h4>${escapeHtml(prov)}</h4><div class="card-caption">Sin registros para los filtros activos.</div></div>`;
      }
      const maxCell = d.rows.reduce((mx, r) => Math.max(mx, ...d.columns.map((c) => r.counts[c])), 1);
      const head = `<tr><th>Departamento</th>${d.columns.map((c) => `<th class="num">${escapeHtml(c)}</th>`).join("")}<th class="num">Total</th></tr>`;
      const body = d.rows.map((r) => `
        <tr>
          <td><strong>${escapeHtml(r.depto)}</strong></td>
          ${d.columns.map((c) => {
            const v = r.counts[c];
            if (!v) return `<td class="num zero-cell">0</td>`;
            const alpha = Math.min(0.42, 0.08 + (v / maxCell) * 0.34);
            return `<td class="num" style="background:rgba(2,132,199,${alpha.toFixed(2)});">${v}</td>`;
          }).join("")}
          <td class="num"><strong>${r.total}</strong></td>
        </tr>
      `).join("");
      const totRow = d.totals
        ? `<tr class="total-row"><td>Totales</td>${d.columns.map((c) => `<td class="num">${d.totals.counts[c]}</td>`).join("")}<td class="num">${d.totals.total}</td></tr>`
        : "";
      return `<div class="matrix-block"><h4>${escapeHtml(prov)}</h4><div class="table-wrap"><table class="data-table"><thead>${head}</thead><tbody>${body}${totRow}</tbody></table></div></div>`;
    }).join("");

    return `<div class="card" style="margin-bottom:16px;"><div class="card-header"><h3 class="card-title">${escapeHtml(m.titulo)}</h3></div>${provBlocks}</div>`;
  }).join("");
}

// ---------------- Listado de Obras ----------------
function renderTable() {
  state.tableDirty = false;
  const { key, dir } = state.tableSort;
  const mult = dir === "asc" ? 1 : -1;
  const sorted = [...state.filtered].sort((a, b) => {
    if (key === "familias") return ((a.familias || 0) - (b.familias || 0)) * mult;
    return String(a[key] || "").localeCompare(String(b[key] || ""), "es") * mult;
  });

  $("tableCount").textContent = `${formatInt(sorted.length)} obras filtradas`;
  const tbody = $("obrasTableBody");
  if (!sorted.length) {
    tbody.innerHTML = `<tr><td colspan="10" class="empty-state">No hay obras para los filtros seleccionados.</td></tr>`;
    return;
  }

  tbody.innerHTML = sorted.map((o) => {
    const thumb = o.fotos?.length
      ? `<img class="table-thumb" src="${escapeHtml(o.fotos[0].thumb)}" alt="Foto" loading="lazy" />`
      : `<span class="card-caption">—</span>`;
    const usoBadge = o.en_uso === "Si" ? `<span class="badge badge-green">Sí</span>` : o.en_uso === "No" ? `<span class="badge badge-red">No</span>` : "—";
    return `
      <tr>
        <td>${thumb}</td>
        <td class="tabular">${formatDateAR(o.fecha)}</td>
        <td><strong>${escapeHtml(o.titulo)}</strong></td>
        <td>${escapeHtml(o.depto)}</td>
        <td>${escapeHtml(o.prov)}</td>
        <td><span class="badge ${badgeClassEstado(o.estado)}">${escapeHtml(o.estado || "—")}</span></td>
        <td>${usoBadge}</td>
        <td><span class="badge ${badgeClassCalidad(o.calidad)}">${escapeHtml(o.calidad || "—")}</span></td>
        <td class="num tabular">${o.familias !== null && o.familias !== undefined ? formatInt(o.familias) : "—"}</td>
        <td style="white-space:nowrap;text-align:right;">
          <button class="btn btn-sm" type="button" data-open-id="${o.id}">Ver</button>
          <button class="btn btn-sm" type="button" data-pdf-id="${o.id}">PDF</button>
        </td>
      </tr>
    `;
  }).join("");
}

// ---------------- Acerca de ----------------
function renderAboutStats() {
  const m = store.meta;
  $("aboutStatsGrid").innerHTML = [
    ["Última actualización", m.updated_at_art || "—"],
    ["Obras publicadas", formatInt(m.total_obras)],
    ["Obras con fotografía", `${formatInt(m.obras_con_foto)} (${formatInt(m.total_fotos)} fotos)`],
    ["Peso total de fotos", `${m.fotos_peso_mb ?? 0} MB`],
    ["Rango de fechas", `${formatDateAR(m.fecha_min)} – ${formatDateAR(m.fecha_max)}`],
    ["Sin GPS omitidas", formatInt(m.sin_coords_omitidas || 0)],
  ].map(([k, v]) => `
    <div style="background:var(--surface-subtle);border:1px solid var(--border);border-radius:10px;padding:10px 12px;">
      <div class="kpi-label">${escapeHtml(k)}</div>
      <div style="font-size:0.93rem;font-weight:700;margin-top:2px;">${escapeHtml(v)}</div>
    </div>
  `).join("");
}

// ---------------- Eventos ----------------
function bindEvents() {
  $("themeToggle").addEventListener("click", toggleTheme);
  document.querySelectorAll(".nav-tab").forEach((btn) => btn.addEventListener("click", () => switchView(btn.dataset.view)));

  $("toggleFiltersBtn").addEventListener("click", () => {
    const hidden = $("filtersGrid").classList.toggle("hidden");
    $("toggleFiltersBtn").textContent = hidden ? "Mostrar filtros" : "Ocultar filtros";
  });
  $("resetFiltersBtn").addEventListener("click", resetFilters);

  $("fProv").addEventListener("change", () => { updateDeptoOptions(); applyFilters(); });
  ["fFrom", "fTo", "fDepto", "fTec", "fUso", "fEstado", "fCalidad", "fUsuario", "fAsis", "fOnlyPhoto"].forEach((id) => {
    $(id).addEventListener("change", applyFilters);
  });
  $("fSearch").addEventListener("input", applyFilters);
  $("clusterToggle").addEventListener("change", () => renderMapMarkers(state.filtered, false));
  $("fitMapBtn").addEventListener("click", () => {
    state.selectedId = null;
    clearHighlight();
    renderFichaEmpty();
    renderMapMarkers(state.filtered, true);
  });

  // Exportaciones territoriales y tabla
  $("btnTerrPdf").addEventListener("click", async () => {
    try {
      showToast("Generando informe PDF territorial...");
      await exportResumenTerritorialPdf(
        state.filtered,
        `${formatDateAR($("fFrom").value)} al ${formatDateAR($("fTo").value)}`
      );
    } catch (err) {
      showToast(`Error PDF: ${err.message}`);
    }
  });
  $("btnTerrXls").addEventListener("click", () => {
    try {
      exportResumenXlsx("resumen_mesa_agua.xlsx", state.filtered);
      showToast("Excel multi-hoja descargado.");
    } catch (err) {
      showToast(`Error Excel: ${err.message}`);
    }
  });
  $("btnTerrKml").addEventListener("click", () => {
    exportObrasKml("obras_filtradas.kml", state.filtered);
    showToast("KML descargado.");
  });
  $("btnRawCsv").addEventListener("click", () => exportObrasCsv("obras_mesa_agua.csv", state.filtered));
  $("btnRawKml").addEventListener("click", () => exportObrasKml("obras_filtradas.kml", state.filtered));

  // Ordenar tabla
  document.querySelectorAll("#view-tabla th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const k = th.dataset.sort;
      state.tableSort = state.tableSort.key === k
        ? { key: k, dir: state.tableSort.dir === "asc" ? "desc" : "asc" }
        : { key: k, dir: k === "fecha" || k === "familias" ? "desc" : "asc" };
      renderTable();
    });
  });

  $("obrasTableBody").addEventListener("click", async (e) => {
    const openBtn = e.target.closest("[data-open-id]");
    if (openBtn) {
      switchView("mapa");
      setTimeout(() => selectObra(Number(openBtn.dataset.openId), true), 90);
      return;
    }
    const pdfBtn = e.target.closest("[data-pdf-id]");
    if (pdfBtn) {
      const o = store.byId.get(Number(pdfBtn.dataset.pdfId));
      if (o) {
        showToast("Generando ficha PDF...");
        await exportFichaIndividualPdf(o).catch((err) => showToast(`Error PDF: ${err.message}`));
      }
    }
  });

  // Lightbox
  $("lightboxClose").addEventListener("click", () => $("lightbox").classList.add("hidden"));
  $("lightbox").addEventListener("click", (e) => {
    if (e.target === $("lightbox")) $("lightbox").classList.add("hidden");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") $("lightbox").classList.add("hidden");
  });
}

// ---------------- Bootstrap ----------------
async function bootstrap() {
  updateThemeIcon();
  try {
    await store.init();
  } catch (err) {
    $("loadingOverlay").innerHTML = `
      <div style="max-width:420px;text-align:center;padding:24px;">
        <div style="font-weight:800;font-size:1.1rem;margin-bottom:8px;">No se pudieron cargar los datos</div>
        <div style="font-size:0.85rem;color:var(--text-muted);">${escapeHtml(err.message)}</div>
      </div>
    `;
    return;
  }

  const m = store.meta;
  $("statusText").textContent = m.is_demo ? `Demo · ${m.updated_at_art}` : `Actualizado: ${m.updated_at_art}`;
  $("statusDot").classList.toggle("demo", Boolean(m.is_demo));
  $("demoBanner").classList.toggle("hidden", !m.is_demo);
  $("footerMeta").textContent = `${formatInt(m.total_obras)} obras · ${formatInt(m.total_fotos)} fotos (${m.fotos_peso_mb ?? 0} MB) · Corte: ${m.updated_at_art}`;

  // Poblar filtros
  $("fFrom").value = m.fecha_min || "";
  $("fTo").value = m.fecha_max || "";
  $("fFrom").min = m.fecha_min || "";
  $("fFrom").max = m.fecha_max || "";
  $("fTo").min = m.fecha_min || "";
  $("fTo").max = m.fecha_max || "";

  populateSelect($("fProv"), [...new Set(store.obras.map((o) => o.prov).filter((p) => p && p !== "Sin asignar"))].sort(), "Todas");
  updateDeptoOptions();
  populateSelect($("fTec"), ORDEN_TECNOLOGIAS, "Todas");
  populateSelect($("fAsis"), ORDEN_ASISTENCIA, "Todas");

  initMap();
  bindEvents();
  applyFilters();
  renderAboutStats();

  $("loadingOverlay").classList.add("hidden");

  const hash = location.hash.replace("#", "");
  if (["estadisticas", "territorial", "tabla", "acerca"].includes(hash)) switchView(hash);

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

bootstrap();
