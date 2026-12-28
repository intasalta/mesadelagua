// ==========================================================================
// Configuración maestra, carga de datos y constructores de matrices
// ==========================================================================

export const TECNOLOGIAS = [
  { cod: "cisterna_de_consumo", titulo: "Cisterna de consumo", color: "#0284c7" },
  { cod: "AUTOMATIC_4", titulo: "Pozo somero", color: "#16a34a" },
  { cod: "AUTOMATIC_1", titulo: "Pozo profundo", color: "#166534" },
  { cod: "AUTOMATIC", titulo: "Cisterna productiva", color: "#0e7490" },
  { cod: "AUTOMATIC_2", titulo: "Tanque australiano", color: "#dc2626" },
  { cod: "represa", titulo: "Represa", color: "#ea580c" },
  { cod: "red_de_distribuci_n", titulo: "Red de distribución", color: "#9333ea" },
  { cod: "madrejones", titulo: "Madrejones", color: "#64748b" },
  { cod: "otros", titulo: "Otros", color: "#334155" },
];

export const TEC_COLOR_MAP = Object.fromEntries(TECNOLOGIAS.map((t) => [t.titulo, t.color]));
export const ORDEN_TECNOLOGIAS = TECNOLOGIAS.map((t) => t.titulo);
export const ORDEN_ASISTENCIA = ["ONG", "Nación", "Provincia", "Propio", "Otros", "Sin asistencia"];
export const ORDEN_USUARIOS = ["Comunidad indígena", "Familia rural criolla", "Escuelas", "Familias urbanas", "Otros"];
export const ORDEN_ESTADO = ["Bueno", "Regular", "Malo"];
export const ORDEN_CALIDAD = ["Buena", "Regular", "Mala"];
export const ORDEN_PROBLEMAS = [
  "Cantidad/Calidad del agua",
  "Sistema de captación",
  "Sistema de conducción",
  "Sistema de almacenamiento",
  "Otras",
];

export const ESTADO_COLORS = { Bueno: "#16a34a", Regular: "#f59e0b", Malo: "#dc2626", "Sin dato": "#64748b" };
export const CALIDAD_COLORS = { Buena: "#0284c7", Regular: "#f59e0b", Mala: "#dc2626", "Sin dato": "#64748b" };

export function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatDateAR(iso) {
  if (!iso || iso.length < 10) return "No reg.";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export function formatInt(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "0";
  return Number(n).toLocaleString("es-AR");
}

export function badgeClassEstado(val) {
  if (val === "Bueno") return "badge-green";
  if (val === "Regular") return "badge-amber";
  if (val === "Malo") return "badge-red";
  return "badge-gray";
}

export function badgeClassCalidad(val) {
  if (val === "Buena") return "badge-blue";
  if (val === "Regular") return "badge-amber";
  if (val === "Mala") return "badge-red";
  return "badge-gray";
}

/**
 * Construye una matriz territorial Departamento x Categoría por provincia (Salta / Jujuy),
 * equivalente exacta a _matriz_por_provincia() en app.py.
 */
export function buildMatrixByProv(obras, getValue, columns) {
  const out = {};
  for (const prov of ["Salta", "Jujuy"]) {
    const subset = obras.filter((o) => o.prov === prov);
    if (!subset.length) {
      out[prov] = { columns, rows: [], totals: null };
      continue;
    }
    const byDepto = new Map();
    const totals = Object.fromEntries(columns.map((c) => [c, 0]));
    let grandTotal = 0;

    for (const o of subset) {
      const depto = o.depto || "Sin asignar";
      const cat = getValue(o);
      if (!byDepto.has(depto)) {
        byDepto.set(depto, Object.fromEntries(columns.map((c) => [c, 0])));
      }
      const counts = byDepto.get(depto);
      if (counts[cat] !== undefined) {
        counts[cat] += 1;
        totals[cat] += 1;
        grandTotal += 1;
      }
    }

    const rows = [...byDepto.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], "es"))
      .map(([depto, counts]) => {
        const total = columns.reduce((s, c) => s + counts[c], 0);
        return { depto, counts, total };
      });

    out[prov] = { columns, rows, totals: { counts: totals, total: grandTotal } };
  }
  return out;
}

export function buildAllMatrices(obras) {
  const inactivas = obras.filter((o) => o.en_uso === "No");
  return [
    {
      key: "TEC",
      titulo: "1. Tecnologías",
      data: buildMatrixByProv(obras, (o) => (ORDEN_TECNOLOGIAS.includes(o.tec_txt) ? o.tec_txt : "Otros"), ORDEN_TECNOLOGIAS),
    },
    {
      key: "ASIS",
      titulo: "2. Asistencia Técnica",
      data: buildMatrixByProv(obras, (o) => (ORDEN_ASISTENCIA.includes(o.asistencia) ? o.asistencia : "Sin asistencia"), ORDEN_ASISTENCIA),
    },
    {
      key: "USU",
      titulo: "3. Usuarios",
      data: buildMatrixByProv(obras, (o) => (ORDEN_USUARIOS.includes(o.usuario) ? o.usuario : "Otros"), ORDEN_USUARIOS),
    },
    {
      key: "ESTADO",
      titulo: "4. Estado Funcional de las Obras",
      data: buildMatrixByProv(obras, (o) => (ORDEN_ESTADO.includes(o.estado) ? o.estado : "Malo"), ORDEN_ESTADO),
    },
    {
      key: "CALIDAD",
      titulo: "5. Calidad del Agua",
      data: buildMatrixByProv(obras, (o) => (ORDEN_CALIDAD.includes(o.calidad) ? o.calidad : "Mala"), ORDEN_CALIDAD),
    },
    {
      key: "NO_USO",
      titulo: "6. Causas de Inactividad (Obras sin uso)",
      data: buildMatrixByProv(
        inactivas,
        (o) => (ORDEN_PROBLEMAS.includes(o.problema) ? o.problema : "Otras"),
        ORDEN_PROBLEMAS
      ),
    },
  ];
}

// ---------------- Store ----------------
class MesaStore {
  constructor() {
    this.meta = null;
    this.obras = [];
    this.byId = new Map();
  }

  async _fetchJson(path, bust = "") {
    const url = bust ? `${path}?v=${encodeURIComponent(bust)}` : path;
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status} al leer ${path}`);
    return res.json();
  }

  async init() {
    const meta = await this._fetchJson("data/meta.json", String(Date.now()));
    this.meta = meta;
    const obras = await this._fetchJson("data/obras.json", meta.data_hash || "1");
    this.obras = obras;
    this.byId = new Map(obras.map((o) => [o.id, o]));
    return this;
  }
}

export const store = new MesaStore();
