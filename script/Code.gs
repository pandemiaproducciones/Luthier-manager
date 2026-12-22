/**
 * 🛠️ Luthier Manager v3.2 - Backend (Google Apps Script)
 *
 * Novedades:
 *  - Portal de clientes por luthier (enlace ?luthier=usuario). El ID de la hoja privada nunca sale a la página pública.
 *  - El horario sale de la pestaña "configuracion" de cada luthier (hora_inicio, hora_fin, duracion_cita, dias_laborales).
 *  - Las columnas nuevas (telefono, repuestos, fecha_entrega, id_cliente) se crean solas si no existen.
 *  - Cada ingreso de instrumento = un ticket nuevo. Actualizar un ticket NO crea filas nuevas.
 *  - Al crear un ticket, el cliente se guarda solo en la pestaña "clientes".
 *  - Estados de trabajo: RECIBIDO → EN PROCESO → TERMINADO → ENTREGADO.
 *  - v3.1: corregir y eliminar instrumentos, reparaciones y clientes.
 *  - v3.2: logo y paleta de colores propios por luthier (desde la hoja maestra).
 */

const APP_NAME = "Luthier Manager v3.2";
const MASTER_SS_ID = "14d9KryVyULKqvPPw6VPGYfozm9NF8lATsxgaKBWiM9I";

const TABS = {
  MASTER_USUARIOS: "usuarios_activos",
  CLIENTES: "clientes",
  REPARACIONES: "reparaciones",
  AGENDA: "agenda",
  CONFIGURACION: "configuracion"
};

// Columnas que debe tener cada pestaña. Si falta alguna, se agrega al final automáticamente.
const HEADERS = {
  clientes: ["id_cliente", "nombre", "telefono", "email", "agrupacion"],
  reparaciones: ["id_ticket", "fecha_ingreso", "cliente", "instrumentos", "marca", "serie", "estado",
                 "diagnostico", "trabajo_realizado", "costo_total", "telefono", "repuestos", "fecha_entrega", "id_cliente"],
  agenda: ["id_cita", "fecha", "hora", "cliente", "telefono", "estado"]
};

const ESTADOS_TRABAJO = ["RECIBIDO", "EN PROCESO", "TERMINADO", "ENTREGADO"];
const ESTADOS_LIBRES = ["RECHAZADA", "CANCELADA", "LIBERADO"]; // estados de agenda que NO ocupan la hora

// ───────────────────────── ENTRADA ─────────────────────────

function doGet(e) {
  return json_({ status: "online", version: APP_NAME, timestamp: new Date() });
}

function doPost(e) {
  let response = { status: "error", message: "Acción no válida" };
  try {
    const data = e.postData ? JSON.parse(e.postData.contents) : e.parameter;
    switch (data.action) {
      // Público (portal de clientes)
      case "getPublicProfile":     response = getPublicProfile(data.luthier); break;
      case "getMonthAvailability": response = getMonthAvailability(resolveSheetId_(data), data.year, data.month); break;
      case "getAvailableSlots":    response = getAvailableSlots(resolveSheetId_(data), data.date); break;
      case "bookAppointment":      response = bookAppointment(resolveSheetId_(data), data.bookingData); break;
      // Luthier
      case "login":                response = loginUser(data.usuario, data.clave); break;
      case "getAgendaForDate":     response = getAgendaForDate(data.sheetId, data.date); break;
      case "getPendingRequests":   response = getPendingRequests(data.sheetId); break;
      case "confirmAppointment":   response = confirmAppointment(data.sheetId, data.citaId, data.status); break;
      case "toggleBlockSlot":      response = toggleBlockSlot(data.sheetId, data.date, data.time, data.blockAction); break;
      case "toggleFullDayBlock":   response = toggleFullDayBlock(data.sheetId, data.date, data.blockAction); break;
      case "getClients":           response = getClients(data.sheetId); break;
      case "getActiveJobs":        response = getActiveJobs(data.sheetId); break;
      case "createTicket":         response = createTicket(data.sheetId, data.ticketData); break;
      case "updateTicket":         response = updateTicket(data.sheetId, data.ticketData); break;
      case "getHistory":           response = getHistory(data.sheetId); break;
      case "editTickets":          response = editTickets(data.sheetId, data.ids, data.fields); break;
      case "deleteTickets":        response = deleteTickets(data.sheetId, data.ids); break;
      case "editClient":           response = editClient(data.sheetId, data.client); break;
      case "deleteClient":         response = deleteClient(data.sheetId, data.client); break;
      default: response = { status: "error", message: "Acción desconocida: " + data.action };
    }
  } catch (error) {
    response = { status: "error", message: error.message || error.toString() };
  }
  return json_(response);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ───────────────────────── LUTHIERS ─────────────────────────

function getMasterRows_() {
  return SpreadsheetApp.openById(MASTER_SS_ID).getSheetByName(TABS.MASTER_USUARIOS).getDataRange().getValues();
}

function findLuthier_(usuario) {
  const u = String(usuario || "").toLowerCase().trim();
  if (!u) return null;
  const rows = getMasterRows_();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).toLowerCase().trim() === u) {
      return { usuario: String(rows[i][0]).trim(), nombre: String(rows[i][2]).trim(), rol: rows[i][3], sheetId: String(rows[i][4]).trim(),
               tema: themeFromRow_(rows[0], rows[i]) };
    }
  }
  return null;
}

// Logo y colores del luthier (columnas logo, color_principal, color_oscuro, color_fondo de la hoja maestra)
function themeFromRow_(header, row) {
  const h = header.map(x => String(x).trim().toLowerCase());
  const get = k => { const i = h.indexOf(k); return i === -1 ? "" : String(row[i] || "").trim(); };
  const color = c => /^#?[0-9a-f]{6}$/i.test(c) ? (c[0] === "#" ? c : "#" + c).toUpperCase() : "";
  return { logo: get("logo"), principal: color(get("color_principal")), oscuro: color(get("color_oscuro")), fondo: color(get("color_fondo")) };
}

// Las acciones públicas llegan con "luthier" (usuario). Así el ID de la hoja nunca se publica.
function resolveSheetId_(data) {
  if (data.luthier) {
    const l = findLuthier_(data.luthier);
    if (!l || !l.sheetId) throw new Error("No encontramos a este luthier. Revisa el enlace.");
    return l.sheetId;
  }
  if (data.sheetId) return data.sheetId;
  throw new Error("Falta indicar el luthier.");
}

function loginUser(usuario, clave) {
  const rows = getMasterRows_();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).toLowerCase().trim() === String(usuario).toLowerCase().trim() &&
        String(rows[i][1]).trim() === String(clave).trim()) {
      return { status: "success", data: { usuario: String(rows[i][0]).trim(), nombre: rows[i][2], rol: rows[i][3], sheetId: rows[i][4] } };
    }
  }
  return { status: "error", message: "Usuario o clave incorrectos" };
}

function getPublicProfile(usuario) {
  const l = findLuthier_(usuario);
  if (!l) return { status: "error", message: "No encontramos a este luthier. Revisa el enlace." };
  const cfg = getConfig_(SpreadsheetApp.openById(l.sheetId));
  return { status: "success", data: { nombre: l.nombre || l.usuario, diasLaborales: cfg.dias, tema: l.tema } };
}

// ───────────────────────── TABLAS (por nombre de columna) ─────────────────────────

function getTable_(ss, tabName) {
  let sheet = ss.getSheetByName(tabName);
  const wanted = HEADERS[tabName] || [];
  if (!sheet) sheet = ss.insertSheet(tabName);
  const lastCol = sheet.getLastColumn();
  let header = lastCol ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase()) : [];
  const missing = wanted.filter(h => header.indexOf(h) === -1);
  if (missing.length) {
    sheet.getRange(1, header.length + 1, 1, missing.length).setValues([missing]);
    header = header.concat(missing);
  }
  const col = {};
  header.forEach((h, i) => { if (h && col[h] === undefined) col[h] = i; });
  const lastRow = sheet.getLastRow();
  const rows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, header.length).getValues() : [];
  return { sheet: sheet, col: col, width: header.length, rows: rows };
}

function val_(t, row, name) {
  const i = t.col[name];
  return i === undefined ? "" : row[i];
}

function str_(t, row, name) {
  return String(val_(t, row, name) === null ? "" : val_(t, row, name)).trim();
}

function newRow_(t, obj) {
  const arr = new Array(t.width).fill("");
  for (const k in obj) if (t.col[k] !== undefined) arr[t.col[k]] = obj[k];
  return arr;
}

// rowIdx = posición dentro de t.rows (0 = primera fila de datos)
function setCell_(t, rowIdx, name, value) {
  if (t.col[name] === undefined) return;
  t.sheet.getRange(rowIdx + 2, t.col[name] + 1).setValue(value);
  t.rows[rowIdx][t.col[name]] = value;
}

// ───────────────────────── CONFIGURACIÓN / HORARIO ─────────────────────────

function getConfig_(ss) {
  const cfg = { hora_inicio: "9:00", hora_fin: "18:00", duracion_cita: "60", dias_laborales: "lun,mar,mie,jue,vie,sab" };
  const sh = ss.getSheetByName(TABS.CONFIGURACION);
  if (sh) {
    sh.getDataRange().getDisplayValues().slice(1).forEach(r => {
      const k = String(r[0]).trim().toLowerCase();
      if (k && String(r[1]).trim()) cfg[k] = String(r[1]).trim();
    });
  }
  const start = toMinutes_(cfg.hora_inicio, 9 * 60);
  const end = toMinutes_(cfg.hora_fin, 18 * 60);
  const dur = Math.max(15, parseInt(cfg.duracion_cita, 10) || 60);
  const slots = [];
  for (let m = start; m + dur <= end; m += dur) slots.push(pad_(Math.floor(m / 60)) + ":" + pad_(m % 60));

  const map = { dom: 0, lun: 1, mar: 2, mie: 3, jue: 4, vie: 5, sab: 6 };
  const dias = String(cfg.dias_laborales).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .split(/[,;\s]+/).map(d => map[d.slice(0, 3)]).filter(d => d !== undefined);

  return { slots: slots, dias: dias.length ? dias : [1, 2, 3, 4, 5, 6] };
}

function toMinutes_(txt, fallback) {
  const p = String(txt).trim().split(":");
  const h = parseInt(p[0], 10), m = parseInt(p[1] || "0", 10);
  return isNaN(h) ? fallback : h * 60 + (isNaN(m) ? 0 : m);
}

function pad_(n) { return (n < 10 ? "0" : "") + n; }

function isWorkingDay_(dateStr, cfg) {
  const p = dateStr.split("-").map(Number);
  return cfg.dias.indexOf(new Date(p[0], p[1] - 1, p[2]).getDay()) !== -1;
}

function activeAgendaRows_(t, dateStr) {
  const out = [];
  t.rows.forEach((r, i) => {
    const estado = str_(t, r, "estado").toUpperCase();
    if (formatDate(val_(t, r, "fecha")) === dateStr && ESTADOS_LIBRES.indexOf(estado) === -1) out.push({ r: r, i: i, estado: estado });
  });
  return out;
}

// ───────────────────────── AGENDA ─────────────────────────

function getMonthAvailability(sheetId, year, month) {
  const ss = SpreadsheetApp.openById(sheetId);
  const cfg = getConfig_(ss);
  const t = getTable_(ss, TABS.AGENDA);
  const prefix = year + "-" + pad_(Number(month));
  const count = {};
  t.rows.forEach(r => {
    const d = formatDate(val_(t, r, "fecha"));
    const estado = str_(t, r, "estado").toUpperCase();
    if (d.indexOf(prefix) === 0 && ESTADOS_LIBRES.indexOf(estado) === -1) count[d] = (count[d] || 0) + 1;
  });
  const result = {};
  for (const d in count) result[d] = count[d] >= cfg.slots.length ? "FULL" : "PARTIAL";
  return { status: "success", data: result, diasLaborales: cfg.dias };
}

function getAvailableSlots(sheetId, dateStr) {
  const ss = SpreadsheetApp.openById(sheetId);
  const cfg = getConfig_(ss);
  const t = getTable_(ss, TABS.AGENDA);
  const taken = {};
  activeAgendaRows_(t, dateStr).forEach(x => { taken[formatTime(val_(t, x.r, "hora"))] = true; });

  const tz = Session.getScriptTimeZone();
  const today = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");
  const nowTime = Utilities.formatDate(new Date(), tz, "HH:mm");

  const slots = cfg.slots.map(s => {
    let status = taken[s] ? "OCUPADO" : "DISPONIBLE";
    if (dateStr < today || (dateStr === today && s <= nowTime)) status = "PASADO";
    return { time: s, status: status };
  });
  return { status: "success", slots: slots };
}

function bookAppointment(sheetId, b) {
  if (!b || !b.fecha || !b.hora || !String(b.cliente || "").trim() || !String(b.telefono || "").trim()) {
    return { status: "error", message: "Faltan datos de la reserva." };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.openById(sheetId);
    const cfg = getConfig_(ss);
    if (!isWorkingDay_(b.fecha, cfg) || cfg.slots.indexOf(b.hora) === -1) {
      return { status: "error", message: "Ese horario no está disponible." };
    }
    const t = getTable_(ss, TABS.AGENDA);
    const ocupado = activeAgendaRows_(t, b.fecha).some(x => formatTime(val_(t, x.r, "hora")) === b.hora);
    if (ocupado) return { status: "error", message: "Esa hora acaba de ser reservada. Elige otra, por favor." };

    t.sheet.appendRow(newRow_(t, {
      id_cita: "C-" + new Date().getTime(),
      fecha: "'" + b.fecha,
      hora: "'" + b.hora,
      cliente: String(b.cliente).trim(),
      telefono: "'" + String(b.telefono).trim(),
      estado: "PENDIENTE"
    }));
    return { status: "success", message: "Solicitud enviada" };
  } finally {
    lock.releaseLock();
  }
}

function getAgendaForDate(sheetId, dateStr) {
  const ss = SpreadsheetApp.openById(sheetId);
  const cfg = getConfig_(ss);
  const t = getTable_(ss, TABS.AGENDA);
  const map = {};
  activeAgendaRows_(t, dateStr).forEach(x => {
    map[formatTime(val_(t, x.r, "hora"))] = {
      id: str_(t, x.r, "id_cita"), cliente: str_(t, x.r, "cliente"), telefono: str_(t, x.r, "telefono"), estado: x.estado
    };
  });
  const times = cfg.slots.slice();
  Object.keys(map).forEach(h => { if (times.indexOf(h) === -1) times.push(h); }); // citas fuera del horario actual
  times.sort();
  const data = times.map(h => map[h]
    ? { id: map[h].id, fecha: dateStr, hora: h, cliente: map[h].cliente, telefono: map[h].telefono, estado: map[h].estado }
    : { id: "", fecha: dateStr, hora: h, cliente: "", telefono: "", estado: "LIBRE" });
  return { status: "success", data: data, laborable: isWorkingDay_(dateStr, cfg) };
}

function getPendingRequests(sheetId) {
  const t = getTable_(SpreadsheetApp.openById(sheetId), TABS.AGENDA);
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
  const out = [];
  t.rows.forEach(r => {
    const fecha = formatDate(val_(t, r, "fecha"));
    if (str_(t, r, "estado").toUpperCase() === "PENDIENTE" && fecha >= today) {
      out.push({ id: str_(t, r, "id_cita"), fecha: fecha, hora: formatTime(val_(t, r, "hora")), cliente: str_(t, r, "cliente"), telefono: str_(t, r, "telefono"), estado: "PENDIENTE" });
    }
  });
  out.sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
  return { status: "success", data: out };
}

function confirmAppointment(sheetId, citaId, newStatus) {
  const t = getTable_(SpreadsheetApp.openById(sheetId), TABS.AGENDA);
  for (let i = 0; i < t.rows.length; i++) {
    if (str_(t, t.rows[i], "id_cita") === String(citaId).trim()) {
      setCell_(t, i, "estado", newStatus);
      return { status: "success" };
    }
  }
  return { status: "error", message: "Cita no encontrada. Recarga la página." };
}

function toggleBlockSlot(sheetId, dateStr, timeStr, action) {
  const t = getTable_(SpreadsheetApp.openById(sheetId), TABS.AGENDA);
  const activos = activeAgendaRows_(t, dateStr).filter(x => formatTime(val_(t, x.r, "hora")) === timeStr);
  if (action === "BLOQUEAR") {
    if (activos.length) return { status: "error", message: "Esa hora ya está ocupada." };
    t.sheet.appendRow(newRow_(t, { id_cita: "B-" + new Date().getTime(), fecha: "'" + dateStr, hora: "'" + timeStr, cliente: "BLOQUEO", telefono: "-", estado: "BLOQUEADO" }));
  } else {
    activos.forEach(x => { if (x.estado === "BLOQUEADO") setCell_(t, x.i, "estado", "LIBERADO"); });
  }
  return { status: "success" };
}

function toggleFullDayBlock(sheetId, dateStr, action) {
  const ss = SpreadsheetApp.openById(sheetId);
  const cfg = getConfig_(ss);
  const t = getTable_(ss, TABS.AGENDA);
  const activos = activeAgendaRows_(t, dateStr);
  if (action === "BLOQUEAR") {
    const ocupadas = {};
    activos.forEach(x => { ocupadas[formatTime(val_(t, x.r, "hora"))] = true; });
    const nuevas = cfg.slots.filter(s => !ocupadas[s]).map((s, k) =>
      newRow_(t, { id_cita: "B-" + new Date().getTime() + "-" + k, fecha: "'" + dateStr, hora: "'" + s, cliente: "BLOQUEO", telefono: "-", estado: "BLOQUEADO" }));
    if (nuevas.length) t.sheet.getRange(t.sheet.getLastRow() + 1, 1, nuevas.length, t.width).setValues(nuevas);
  } else {
    activos.forEach(x => { if (x.estado === "BLOQUEADO") setCell_(t, x.i, "estado", "LIBERADO"); });
  }
  return { status: "success" };
}

// ───────────────────────── CLIENTES ─────────────────────────

function digits_(s) { return String(s || "").replace(/\D/g, ""); }

function getClients(sheetId) {
  const t = getTable_(SpreadsheetApp.openById(sheetId), TABS.CLIENTES);
  const data = t.rows.filter(r => str_(t, r, "nombre")).map(r => ({
    id: str_(t, r, "id_cliente"), nombre: str_(t, r, "nombre"), telefono: str_(t, r, "telefono"),
    email: str_(t, r, "email"), agrupacion: str_(t, r, "agrupacion")
  }));
  data.sort((a, b) => a.nombre.localeCompare(b.nombre));
  return { status: "success", data: data };
}

// Busca al cliente por teléfono (o por nombre si no hay teléfono). Si no existe, lo crea.
function upsertClient_(ss, nombre, telefono) {
  const t = getTable_(ss, TABS.CLIENTES);
  const tel = digits_(telefono);
  const nom = String(nombre).trim().toLowerCase();
  for (let i = 0; i < t.rows.length; i++) {
    const r = t.rows[i];
    const rTel = digits_(str_(t, r, "telefono"));
    const sameTel = tel && rTel && (rTel.slice(-10) === tel.slice(-10));
    const sameName = str_(t, r, "nombre").toLowerCase() === nom;
    if (sameTel || (!tel && sameName) || (sameName && !rTel)) {
      if (tel && !rTel) setCell_(t, i, "telefono", "'" + String(telefono).trim());
      return { id: str_(t, r, "id_cliente"), nombre: str_(t, r, "nombre"), telefono: str_(t, r, "telefono") || String(telefono || "").trim() };
    }
  }
  const id = "CLI-" + new Date().getTime();
  t.sheet.appendRow(newRow_(t, { id_cliente: id, nombre: String(nombre).trim(), telefono: tel ? "'" + String(telefono).trim() : "" }));
  return { id: id, nombre: String(nombre).trim(), telefono: String(telefono || "").trim() };
}

// ───────────────────────── TRABAJOS (TICKETS) ─────────────────────────

function ticketFromRow_(t, r) {
  let estado = str_(t, r, "estado").toUpperCase();
  if (!estado || estado === "EN ESPERA") estado = "RECIBIDO";
  return {
    id: str_(t, r, "id_ticket"),
    fechaIngreso: formatDate(val_(t, r, "fecha_ingreso")),
    fechaEntrega: formatDate(val_(t, r, "fecha_entrega")),
    cliente: str_(t, r, "cliente"),
    idCliente: str_(t, r, "id_cliente"),
    telefono: str_(t, r, "telefono"),
    instrumento: str_(t, r, "instrumentos"),
    marca: str_(t, r, "marca"),
    serie: str_(t, r, "serie"),
    estado: estado,
    diagnostico: str_(t, r, "diagnostico"),
    trabajo: str_(t, r, "trabajo_realizado"),
    repuestos: str_(t, r, "repuestos"),
    costo: val_(t, r, "costo_total") === "" ? "" : Number(val_(t, r, "costo_total")) || 0
  };
}

// Completa teléfonos faltantes (tickets viejos) con la libreta de clientes o la agenda.
function fillPhones_(ss, tickets) {
  if (!tickets.some(x => !x.telefono)) return tickets;
  const phones = {};
  const ta = getTable_(ss, TABS.AGENDA);
  ta.rows.forEach(r => { const n = str_(ta, r, "cliente").toLowerCase(); const p = str_(ta, r, "telefono"); if (n && digits_(p)) phones[n] = p; });
  const tc = getTable_(ss, TABS.CLIENTES);
  tc.rows.forEach(r => { const n = str_(tc, r, "nombre").toLowerCase(); const p = str_(tc, r, "telefono"); if (n && digits_(p)) phones[n] = p; });
  tickets.forEach(x => { if (!x.telefono) x.telefono = phones[x.cliente.toLowerCase()] || ""; });
  return tickets;
}

function getActiveJobs(sheetId) {
  const ss = SpreadsheetApp.openById(sheetId);
  const t = getTable_(ss, TABS.REPARACIONES);
  const seen = {};
  const jobs = [];
  t.rows.forEach(r => {
    const x = ticketFromRow_(t, r);
    if (!x.id || seen[x.id]) return; // ignora filas repetidas viejas
    seen[x.id] = true;
    if (x.estado !== "ENTREGADO" && x.estado !== "CANCELADO") jobs.push(x);
  });
  jobs.sort((a, b) => ESTADOS_TRABAJO.indexOf(a.estado) - ESTADOS_TRABAJO.indexOf(b.estado) || a.fechaIngreso.localeCompare(b.fechaIngreso));
  return { status: "success", data: fillPhones_(ss, jobs) };
}

function getHistory(sheetId) {
  const ss = SpreadsheetApp.openById(sheetId);
  const t = getTable_(ss, TABS.REPARACIONES);
  const seen = {};
  const list = [];
  t.rows.forEach(r => {
    const x = ticketFromRow_(t, r);
    if (!x.id || seen[x.id]) return;
    seen[x.id] = true;
    list.push(x);
  });
  return { status: "success", data: fillPhones_(ss, list) };
}

function createTicket(sheetId, d) {
  if (!d || !String(d.cliente || "").trim() || !String(d.instrumento || "").trim()) {
    return { status: "error", message: "Falta el nombre del cliente o el instrumento." };
  }
  const ss = SpreadsheetApp.openById(sheetId);
  const cli = upsertClient_(ss, d.cliente, d.telefono);
  const t = getTable_(ss, TABS.REPARACIONES);
  const id = "T-" + new Date().getTime();
  t.sheet.appendRow(newRow_(t, {
    id_ticket: id,
    fecha_ingreso: new Date(),
    cliente: cli.nombre,
    id_cliente: cli.id,
    telefono: cli.telefono ? "'" + cli.telefono : "",
    instrumentos: String(d.instrumento).trim(),
    marca: String(d.marca || "").trim(),
    serie: String(d.serie || "").trim(),
    estado: "RECIBIDO",
    diagnostico: String(d.diagnostico || "").trim()
  }));
  return { status: "success", id: id };
}

function updateTicket(sheetId, d) {
  if (!d || !d.id) return { status: "error", message: "Falta el número del ticket." };
  const t = getTable_(SpreadsheetApp.openById(sheetId), TABS.REPARACIONES);
  for (let i = 0; i < t.rows.length; i++) {
    if (str_(t, t.rows[i], "id_ticket") !== String(d.id).trim()) continue;
    const estado = String(d.estado || "").toUpperCase();
    if (ESTADOS_TRABAJO.indexOf(estado) !== -1) setCell_(t, i, "estado", estado);
    ["diagnostico", "trabajo_realizado", "repuestos"].forEach(k => {
      const key = k === "trabajo_realizado" ? "trabajo" : k;
      if (d[key] !== undefined) setCell_(t, i, k, String(d[key]).trim());
    });
    if (d.costo !== undefined) {
      const n = Number(String(d.costo).replace(/[^\d.]/g, ""));
      setCell_(t, i, "costo_total", String(d.costo).trim() === "" ? "" : (isNaN(n) ? 0 : n));
    }
    if (estado === "ENTREGADO" && !str_(t, t.rows[i], "fecha_entrega")) setCell_(t, i, "fecha_entrega", new Date());
    applyIdentity_(t, i, d);
    return { status: "success" };
  }
  return { status: "error", message: "No se encontró el ticket." };
}

// Corrige los datos del instrumento (y el teléfono) de una fila
function applyIdentity_(t, i, f) {
  if (f.instrumento !== undefined && String(f.instrumento).trim()) setCell_(t, i, "instrumentos", String(f.instrumento).trim());
  if (f.marca !== undefined) setCell_(t, i, "marca", String(f.marca).trim());
  if (f.serie !== undefined) setCell_(t, i, "serie", String(f.serie).trim());
  if (f.telefono !== undefined) setCell_(t, i, "telefono", String(f.telefono).trim() ? "'" + String(f.telefono).trim() : "");
}

// Corrige instrumento / marca / serie en todas las reparaciones indicadas (un instrumento completo)
function editTickets(sheetId, ids, fields) {
  if (!ids || !ids.length || !fields) return { status: "error", message: "No hay nada que corregir." };
  if (fields.instrumento !== undefined && !String(fields.instrumento).trim()) return { status: "error", message: "El instrumento no puede quedar vacío." };
  const t = getTable_(SpreadsheetApp.openById(sheetId), TABS.REPARACIONES);
  const set = {}; ids.forEach(id => { set[String(id).trim()] = true; });
  let n = 0;
  for (let i = 0; i < t.rows.length; i++) {
    if (set[str_(t, t.rows[i], "id_ticket")]) { applyIdentity_(t, i, fields); n++; }
  }
  return n ? { status: "success", updated: n } : { status: "error", message: "No se encontraron las reparaciones." };
}

// Borra filas de una tabla de abajo hacia arriba (para que no se corran los números de fila)
function deleteRows_(t, test) {
  let n = 0;
  for (let i = t.rows.length - 1; i >= 0; i--) {
    if (test(t.rows[i])) { t.sheet.deleteRow(i + 2); n++; }
  }
  return n;
}

function deleteTickets(sheetId, ids) {
  if (!ids || !ids.length) return { status: "error", message: "No hay nada que eliminar." };
  const t = getTable_(SpreadsheetApp.openById(sheetId), TABS.REPARACIONES);
  const set = {}; ids.forEach(id => { set[String(id).trim()] = true; });
  const n = deleteRows_(t, r => set[str_(t, r, "id_ticket")]);
  return { status: "success", deleted: n };
}

// Un cliente se reconoce por su id o, en tickets viejos sin id, por su nombre
function clientMatcher_(t, nameCol, c) {
  const nom = String(c.nombreAnterior || c.nombre || "").trim().toLowerCase();
  const id = String(c.id || "").trim();
  return r => {
    const rid = t.col["id_cliente"] !== undefined ? str_(t, r, "id_cliente") : "";
    if (id && rid) return rid === id;
    return nom !== "" && str_(t, r, nameCol).toLowerCase() === nom;
  };
}

function editClient(sheetId, c) {
  if (!c || !String(c.nombre || "").trim()) return { status: "error", message: "El nombre no puede quedar vacío." };
  const ss = SpreadsheetApp.openById(sheetId);
  const nombre = String(c.nombre).trim();
  const tel = String(c.telefono || "").trim();
  const telCell = tel ? "'" + tel : "";

  const tc = getTable_(ss, TABS.CLIENTES);
  const isClient = clientMatcher_(tc, "nombre", c);
  let found = false;
  tc.rows.forEach((r, i) => {
    if (isClient(r)) { setCell_(tc, i, "nombre", nombre); setCell_(tc, i, "telefono", telCell); found = true; }
  });
  if (!found) tc.sheet.appendRow(newRow_(tc, { id_cliente: c.id || "CLI-" + new Date().getTime(), nombre: nombre, telefono: telCell }));

  const tr = getTable_(ss, TABS.REPARACIONES);
  const isTicket = clientMatcher_(tr, "cliente", c);
  tr.rows.forEach((r, i) => {
    if (isTicket(r)) { setCell_(tr, i, "cliente", nombre); setCell_(tr, i, "telefono", telCell); }
  });
  return { status: "success" };
}

function deleteClient(sheetId, c) {
  if (!c || (!c.id && !String(c.nombre || "").trim())) return { status: "error", message: "Falta el cliente." };
  const ss = SpreadsheetApp.openById(sheetId);
  const tr = getTable_(ss, TABS.REPARACIONES);
  const tickets = deleteRows_(tr, clientMatcher_(tr, "cliente", c));
  const tc = getTable_(ss, TABS.CLIENTES);
  deleteRows_(tc, clientMatcher_(tc, "nombre", c));
  return { status: "success", deleted: tickets };
}

// ───────────────────────── FORMATOS ─────────────────────────

function formatDate(dateObj) {
  if (!dateObj) return "";
  if (dateObj instanceof Date) return Utilities.formatDate(dateObj, Session.getScriptTimeZone(), "yyyy-MM-dd");
  const s = String(dateObj).replace("'", "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); // dd/mm/aaaa
  if (m) return m[3] + "-" + pad_(Number(m[2])) + "-" + pad_(Number(m[1]));
  try { return Utilities.formatDate(new Date(s), Session.getScriptTimeZone(), "yyyy-MM-dd"); } catch (e) { return ""; }
}

function formatTime(timeObj) {
  if (!timeObj) return "";
  if (timeObj instanceof Date) return Utilities.formatDate(timeObj, Session.getScriptTimeZone(), "HH:mm");
  const parts = String(timeObj).replace("'", "").trim().split(":");
  return parts.length >= 2 ? parts[0].padStart(2, "0") + ":" + parts[1].slice(0, 2).padStart(2, "0") : String(timeObj);
}
