// ==========================================================================
// Exportadores cliente para Mesa del Agua:
// - PDF Ficha Individual (con foto + vista satelital + mapa departamental)
// - PDF Resumen Territorial (horizontal, 6 matrices Salta/Jujuy + logo)
// - Excel multi-hoja (.xlsx) con las 12 matrices + hoja Obras_Filtradas
// - CSV y KML
// ==========================================================================

import { buildAllMatrices, escapeHtml, formatDateAR } from "./data.js";

let _pdfLogosPromise = null;

function getPdfLogos() {
  if (!_pdfLogosPromise) {
    _pdfLogosPromise = Promise.all([
      loadImageAsDataUrl("assets/logo_mesa.png", { maxWidth: 640 }),
      loadImageAsDataUrl("assets/logo_inta.png", { maxWidth: 320 }),
      loadImageAsDataUrl("assets/logo_fundapaz.png", { maxWidth: 520 }),
      loadImageAsDataUrl("assets/logoGobiernoSalta.png", { maxWidth: 520 }),
    ]).then(([mesa, inta, fundapaz, salta]) => ({ mesa, inta, fundapaz, salta }));
  }
  return _pdfLogosPromise;
}

function drawPdfHeaderMesa(doc, mesaLogo, title, subtitle, pageW, barH = 26) {
  doc.setFillColor(11, 37, 69);
  doc.rect(0, 0, pageW, barH, "F");
  doc.setFillColor(2, 132, 199);
  doc.rect(0, barH, pageW, 1.4, "F");

  // Pastilla blanca rectangular para respetar la proporción horizontal de logo_mesa.png (3.75:1)
  const pillX = 12;
  const pillW = pageW > 250 ? 54 : 50;
  const pillH = barH - 8;
  const pillY = 4;
  let textX = 14;

  if (mesaLogo) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(pillX, pillY, pillW, pillH, 2, 2, "F");
      const sz = fitInBox(mesaLogo.width, mesaLogo.height, pillW - 4, pillH - 3);
      doc.addImage(
        mesaLogo.dataUrl,
        "PNG",
        pillX + (pillW - sz.w) / 2,
        pillY + (pillH - sz.h) / 2,
        sz.w,
        sz.h
      );
      textX = pillX + pillW + 6;
    } catch {}
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(pageW > 250 ? 13 : 12);
  doc.text(title, textX, barH * 0.45);
  if (subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(pageW > 250 ? 8.6 : 8.4);
    doc.setTextColor(210, 228, 255);
    doc.text(subtitle, textX, barH * 0.74);
  }
  doc.setTextColor(15, 23, 42);
}

function drawPdfFooterLogos(doc, logos, leftText, rightText) {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const footerTop = pageH - 18;

  // Línea separadora sutil
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(margin, footerTop, pageW - margin, footerTop);

  // Logos institucionales centrados en el pie: INTA · FUNDAPAZ · Gobierno de Salta
  const items = [
    { img: logos.inta, maxW: 11, maxH: 10 },
    { img: logos.fundapaz, maxW: 20, maxH: 10 },
    { img: logos.salta, maxW: 30, maxH: 9 },
  ].filter((it) => it.img);

  if (items.length) {
    const gap = 8;
    const sized = items.map((it) => ({
      ...it,
      ...fitInBox(it.img.width, it.img.height, it.maxW, it.maxH),
    }));
    const totalW = sized.reduce((s, it) => s + it.w, 0) + gap * (sized.length - 1);
    let x = (pageW - totalW) / 2;
    const centerY = footerTop + 6.5;

    for (const it of sized) {
      try {
        doc.addImage(it.img.dataUrl, "PNG", x, centerY - it.h / 2, it.w, it.h);
      } catch {}
      x += it.w + gap;
    }
  }

  // Textos discretos a los costados
  doc.setFont("helvetica", "italic");
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text(leftText, margin, pageH - 3.5);
  doc.text(rightText, pageW - margin, pageH - 3.5, { align: "right" });
}

function loadImageAsDataUrl(url, { drawPin = null, maxWidth = 1024, timeoutMs = 9000 } = {}) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => {
      img.src = "";
      resolve(null);
    }, timeoutMs);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);

        if (drawPin) {
          const cx = w / 2;
          const cy = h / 2;
          const r = drawPin.radius || 10;
          ctx.beginPath();
          ctx.arc(cx, cy, r + 3, 0, Math.PI * 2);
          ctx.fillStyle = "#000000";
          ctx.fill();
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = drawPin.color || "#FFD700";
          ctx.fill();
        }
        resolve({
          dataUrl: canvas.toDataURL(drawPin ? "image/jpeg" : "image/png", 0.88),
          width: w,
          height: h,
          format: drawPin ? "JPEG" : "PNG",
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function fitInBox(srcW, srcH, maxW, maxH) {
  const scale = Math.min(maxW / srcW, maxH / srcH);
  return { w: srcW * scale, h: srcH * scale };
}

// ---------------- CSV ----------------
export function exportObrasCsv(filename, obras) {
  const headers = [
    "ID", "Fecha", "Provincia", "Departamento", "Tecnología", "Detalle",
    "Estado", "En uso", "Causa no uso", "Calidad agua", "Tratamiento",
    "Cuál tratamiento", "Asistencia técnica", "Tipo usuario", "Familias",
    "Latitud", "Longitud", "Tiene foto",
  ];
  const esc = (v) => {
    const s = String(v ?? "");
    return /[",\n\r;]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = [
    headers.map(esc).join(","),
    ...obras.map((o) =>
      [
        o.id, formatDateAR(o.fecha), o.prov, o.depto, o.tec_txt, o.tec_detalle,
        o.estado, o.en_uso, o.problema_full, o.calidad, o.tratamiento,
        o.tratamiento_cual, o.asistencia_full, o.usuario, o.familias ?? "",
        o.lat, o.lon, o.fotos?.length ? "Si" : "No",
      ].map(esc).join(",")
    ),
  ];
  triggerDownload(
    new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" }),
    filename
  );
}

// ---------------- KML ----------------
export function exportObrasKml(filename, obras) {
  const placemarks = obras
    .filter((o) => o.lat !== null && o.lon !== null)
    .map((o) => {
      const pairs = [
        ["Fecha de relevamiento", formatDateAR(o.fecha)],
        ["Provincia", o.prov],
        ["Departamento", o.depto],
        ["Tecnología", o.tec_txt],
        ["Detalle otras fuentes", o.tec_detalle],
        ["Estado de la obra", o.estado],
        ["¿En uso?", o.en_uso],
        ["Causas del no uso", o.en_uso === "No" ? o.problema_full : ""],
        ["Calidad del agua", o.calidad],
        ["Realiza tratamiento", o.tratamiento],
        ["¿Cuál tratamiento?", o.tratamiento === "Si" ? o.tratamiento_cual : ""],
        ["Asistencia técnica", o.asistencia_full],
        ["Tipo de usuario", o.usuario],
        ["Familias usuarias", o.familias ?? ""],
      ].filter(([, v]) => String(v ?? "").trim() !== "");

      const html =
        "<h3>Detalles de la obra</h3><table border='1' style='border-collapse:collapse;width:100%;'>" +
        pairs.map(([k, v]) => `<tr><td style='padding:4px;'><b>${escapeHtml(k)}</b></td><td style='padding:4px;'>${escapeHtml(v)}</td></tr>`).join("") +
        "</table>";

      return `    <Placemark>
      <name>${escapeHtml(o.titulo)}</name>
      <description><![CDATA[${html}]]></description>
      <Point>
        <coordinates>${o.lon},${o.lat},0</coordinates>
      </Point>
    </Placemark>`;
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Obras_Filtradas_Mesa_del_Agua</name>
    <description>Exportación espacial de obras filtradas</description>
${placemarks}
  </Document>
</kml>`;

  triggerDownload(
    new Blob([xml], { type: "application/vnd.google-earth.kml+xml;charset=utf-8" }),
    filename
  );
}

// ---------------- Excel multi-hoja ----------------
export function exportResumenXlsx(filename, obras) {
  if (typeof window.XLSX === "undefined") {
    throw new Error("Librería de Excel (SheetJS) no disponible.");
  }
  const XLSX = window.XLSX;
  const wb = XLSX.utils.book_new();
  const matrices = buildAllMatrices(obras);

  for (const m of matrices) {
    for (const prov of ["Salta", "Jujuy"]) {
      const data = m.data[prov];
      const header = ["Departamento", ...data.columns, "Total"];
      const aoa = [header];
      for (const row of data.rows) {
        aoa.push([row.depto, ...data.columns.map((c) => row.counts[c]), row.total]);
      }
      if (data.totals) {
        aoa.push(["Totales", ...data.columns.map((c) => data.totals.counts[c]), data.totals.total]);
      }
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws["!cols"] = [{ wch: 24 }, ...data.columns.map((c) => ({ wch: Math.max(11, c.length + 2) })), { wch: 10 }];
      XLSX.utils.book_append_sheet(wb, ws, `${m.key}_${prov}`.slice(0, 31));
    }
  }

  // Hoja adicional con el listado detallado filtrado
  const rawHeader = [
    "ID", "Fecha", "Provincia", "Departamento", "Tecnología", "Detalle",
    "Estado", "En uso", "Causa no uso", "Calidad", "Tratamiento", "Cuál",
    "Asistencia", "Usuario", "Familias", "Lat", "Lon",
  ];
  const rawAoa = [
    rawHeader,
    ...obras.map((o) => [
      o.id, formatDateAR(o.fecha), o.prov, o.depto, o.tec_txt, o.tec_detalle,
      o.estado, o.en_uso, o.problema_full, o.calidad, o.tratamiento, o.tratamiento_cual,
      o.asistencia_full, o.usuario, o.familias ?? "", o.lat, o.lon,
    ]),
  ];
  const wsRaw = XLSX.utils.aoa_to_sheet(rawAoa);
  XLSX.utils.book_append_sheet(wb, wsRaw, "Obras_Filtradas");

  XLSX.writeFile(wb, filename);
}

// ---------------- PDF Ficha Individual ----------------
export async function exportFichaIndividualPdf(obra) {
  if (!window.jspdf?.jsPDF) {
    throw new Error("Librería jsPDF no disponible.");
  }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const logos = await getPdfLogos();

  // Encabezado institucional con logo_mesa rectangular
  drawPdfHeaderMesa(
    doc,
    logos.mesa,
    "MESA DEL AGUA PARA EL CHACO SALTEÑO",
    "Mapeo Digital de Obras e Infraestructura Hídrica",
    210,
    27
  );

  doc.setTextColor(15, 41, 82);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.5);
  doc.text("FICHA TÉCNICA DE RELEVAMIENTO", 105, 36.5, { align: "center" });

  // Tabla de datos
  const rows = [
    ["Obra / Tecnología", obra.titulo || obra.tec_txt],
    ["Fecha relevamiento", formatDateAR(obra.fecha)],
    ["Provincia / Depto.", `${obra.prov} – ${obra.depto}`],
    ["Estado de obra", obra.estado || "No reg."],
    ["¿En uso?", obra.en_uso || "No reg."],
  ];
  if (obra.en_uso === "No" && obra.problema_full) {
    rows.push(["Causa inactividad", obra.problema_full]);
  }
  rows.push(
    ["Asistencia técnica", obra.asistencia_full || "No reg."],
    ["Tipo de usuario", obra.usuario || "No reg."],
    ["Familias usuarias", obra.familias !== null && obra.familias !== undefined ? String(obra.familias) : "No reg."],
    ["Calidad del agua", obra.calidad || "No reg."],
    ["Tratamiento del agua", obra.tratamiento || "No reg."]
  );
  if (obra.tratamiento === "Si" && obra.tratamiento_cual) {
    rows.push(["Cuál tratamiento", obra.tratamiento_cual]);
  }
  rows.push(["Coordenadas (GPS)", `${Number(obra.lat).toFixed(5)}, ${Number(obra.lon).toFixed(5)}`]);

  doc.autoTable({
    startY: 41,
    body: rows,
    theme: "grid",
    styles: { fontSize: 8.8, cellPadding: 2.3, textColor: [15, 23, 42] },
    columnStyles: {
      0: { cellWidth: 46, fontStyle: "bold", textColor: [15, 41, 82], fillColor: [241, 245, 249] },
      1: { cellWidth: 136 },
    },
    margin: { left: 14, right: 14, bottom: 22 },
  });

  let y = (doc.lastAutoTable?.finalY || 130) + 6;

  // Cargar en paralelo foto real + vista satelital + mapa político (ArcGIS)
  const deltaZoom = 0.005;
  const bboxZoom = `${obra.lon - deltaZoom},${obra.lat - deltaZoom},${obra.lon + deltaZoom},${obra.lat + deltaZoom}`;
  const urlSat = `https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/export?bbox=${bboxZoom}&bboxSR=4326&imageSR=4326&size=600,600&dpi=150&format=jpg&f=image`;

  const deltaLat = 0.7;
  const deltaLon = 1.1;
  const bboxPol = `${obra.lon - deltaLon},${obra.lat - deltaLat},${obra.lon + deltaLon},${obra.lat + deltaLat}`;
  const urlPol = `https://services.arcgisonline.com/arcgis/rest/services/World_Street_Map/MapServer/export?bbox=${bboxPol}&bboxSR=4326&imageSR=4326&size=1400,460&dpi=160&format=jpg&f=image`;

  const fotoUrl = obra.fotos?.length ? obra.fotos[0].full : null;

  const [satImg, fotoImg, polImg] = await Promise.all([
    loadImageAsDataUrl(urlSat, { drawPin: { color: "#FFD700", radius: 11 }, maxWidth: 600, timeoutMs: 8000 }),
    fotoUrl ? loadImageAsDataUrl(fotoUrl, { drawPin: null, maxWidth: 900, timeoutMs: 7000 }) : Promise.resolve(null),
    loadImageAsDataUrl(urlPol, { drawPin: { color: "#E63946", radius: 13 }, maxWidth: 1400, timeoutMs: 8000 }),
  ]);

  // Fila superior: Vista satelital + Foto de la obra
  const topBoxes = [];
  if (satImg) topBoxes.push({ title: "Vista Satelital (Detalle)", img: satImg });
  if (fotoImg) topBoxes.push({ title: "Fotografía de la Obra", img: fotoImg });

  if (topBoxes.length) {
    const gap = 4;
    const boxW = topBoxes.length === 2 ? (182 - gap) / 2 : 182;
    const boxH = 62;
    topBoxes.forEach((box, idx) => {
      const x = 14 + idx * (boxW + gap);
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(148, 163, 184);
      doc.rect(x, y, boxW, 7, "FD");
      doc.rect(x, y + 7, boxW, boxH, "S");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(15, 41, 82);
      doc.text(box.title, x + boxW / 2, y + 4.8, { align: "center" });

      const sz = fitInBox(box.img.width, box.img.height, boxW - 3, boxH - 3);
      doc.addImage(
        box.img.dataUrl,
        box.img.format,
        x + (boxW - sz.w) / 2,
        y + 7 + (boxH - sz.h) / 2,
        sz.w,
        sz.h
      );
    });
    y += 7 + boxH + 6;
  }

  // Fila inferior: Mapa político de contexto
  if (polImg && y + 58 < 276) {
    const boxW = 182;
    const boxH = 52;
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(148, 163, 184);
    doc.rect(14, y, boxW, 7, "FD");
    doc.rect(14, y + 7, boxW, boxH, "S");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(15, 41, 82);
    doc.text("Ubicación Departamental / Provincial", 14 + boxW / 2, y + 4.8, { align: "center" });

    const sz = fitInBox(polImg.width, polImg.height, boxW - 3, boxH - 3);
    doc.addImage(polImg.dataUrl, polImg.format, 14 + (boxW - sz.w) / 2, y + 7 + (boxH - sz.h) / 2, sz.w, sz.h);
  }

  // Pie de página con logos institucionales en todas las páginas
  const fichaPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= fichaPages; i++) {
    doc.setPage(i);
    drawPdfFooterLogos(
      doc,
      logos,
      `Mesa del Agua · v2.0.0 · Ficha #${obra.id} · ${new Date().toLocaleDateString("es-AR")}`,
      `Página ${i} de ${fichaPages} · CC BY-NC-SA 4.0`
    );
  }

  doc.save(`ficha_obra_${obra.id}.pdf`);
}

// ---------------- PDF Resumen Territorial ----------------
export async function exportResumenTerritorialPdf(obras, periodLabel) {
  if (!window.jspdf?.jsPDF) {
    throw new Error("Librería jsPDF no disponible.");
  }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const logos = await getPdfLogos();
  const matrices = buildAllMatrices(obras);

  matrices.forEach((m, idx) => {
    if (idx > 0) doc.addPage();
    drawPdfHeaderMesa(
      doc,
      logos.mesa,
      "MESA DEL AGUA · RESUMEN TERRITORIAL DE OBRAS",
      `${m.titulo}  ·  ${periodLabel}  ·  ${obras.length} obras filtradas`,
      297,
      24
    );

    let y = 31;
    for (const prov of ["Salta", "Jujuy"]) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(15, 41, 82);
      doc.text(`Provincia: ${prov}`, 12, y);
      y += 3;

      const d = m.data[prov];
      if (!d.rows.length) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text("Sin registros para los filtros seleccionados.", 12, y + 4);
        y += 12;
        continue;
      }

      const body = d.rows.map((r) => [r.depto, ...d.columns.map((c) => r.counts[c]), r.total]);
      if (d.totals) {
        body.push(["Totales", ...d.columns.map((c) => d.totals.counts[c]), d.totals.total]);
      }

      doc.autoTable({
        startY: y,
        head: [["Departamento", ...d.columns, "Total"]],
        body,
        styles: { fontSize: 7.4, cellPadding: 1.9, halign: "center" },
        headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: "bold" },
        columnStyles: { 0: { halign: "left", cellWidth: 42 } },
        didParseCell: (data) => {
          if (data.row.index === body.length - 1) {
            data.cell.styles.fontStyle = "bold";
            data.cell.styles.fillColor = [226, 232, 240];
          }
        },
        margin: { left: 12, right: 12, bottom: 22 },
      });

      y = (doc.lastAutoTable?.finalY || y + 30) + 9;
    }
  });

  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    drawPdfFooterLogos(
      doc,
      logos,
      `Mesa del Agua · v2.0.0 · ${new Date().toLocaleDateString("es-AR")}`,
      `Página ${i} de ${pages} · CC BY-NC-SA 4.0`
    );
  }

  doc.save("informe_mesa_agua.pdf");
}
