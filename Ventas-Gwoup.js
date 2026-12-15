"use strict";

const crypto = require("node:crypto");
const { promisify } = require("node:util");
const mongoose = require("mongoose");
const Grupo = require("./models/Grupo");
const Vendor = require("./models/vendor");
const Ticket = require("./models/Ticket");
const BRAND = process.env.PORTAL_BRAND || "NUMBER ONE LOTO 2";
const groupCollection = () => Grupo.collection;
const vendorCollection = () => Vendor.collection;
const ticketCollection = () => Ticket.collection;
const findGroup = (id, projection = { nombre: 1, estatus: 1 }) =>
  /^[a-f0-9]{24}$/i.test(id) ? Grupo.findById(id, projection).lean() : null;

const scrypt = promisify(crypto.scrypt);
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const random = () => crypto.randomBytes(32).toString("hex");
const equal = (a, b) => crypto.timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
const accounts = () => mongoose.connection.collection("nbl_group_ventas_accounts");
const sessions = () => mongoose.connection.collection("nbl_group_ventas_sessions");
const pinAttempts = () => mongoose.connection.collection("nbl_group_ventas_pin_attempts");
const pinWindow = 15 * 60 * 1000;
const pinRe = /^[0-9]{4}$/;
const OWNER = "__Host-nbl_ventas_owner";
const GROUP = "__Host-nbl_ventas_group";
const options = { path: "/", secure: true, httpOnly: true, sameSite: "strict" };
const sessionMs = 8 * 60 * 60 * 1000;
const userRe = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const gidRe = /^[a-f0-9]{24}$/i;
let ready;

function init() {
  if (!ready) ready = Promise.all([
    accounts().createIndex({ username: 1 }, { unique: true }),
    sessions().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    pinAttempts().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  ]).catch(err => { ready = null; throw err; });
  return ready;
}

function readCookie(req, name) {
  const part = String(req.headers.cookie || "").split(";").map(s => s.trim())
    .find(s => s.startsWith(name + "="));
  const raw = part?.slice(name.length + 1) || "";
  return /^[a-f0-9]{64}$/.test(raw) ? raw : "";
}

function sameOrigin(req) {
  if (req.get("Sec-Fetch-Site") === "cross-site") return false;
  const origin = req.get("Origin");
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return url.protocol === "https:" && url.host.toLowerCase() === String(req.get("Host") || "").toLowerCase();
  } catch { return false; }
}

const deny = res => res.status(401).json({ ok: false, message: "Konekte sou kont ki gen aksè a." });
const noStore = res => res.set("Cache-Control", "no-store");

function ownerConfig() {
  const accessKey = process.env.NBL_VENTAS_OWNER_KEY || process.env.NBL_DEVICE_ADMIN_SECRET || "";
  if (accessKey.length < 32 || accessKey.length > 512) return null;
  const version = crypto.createHmac("sha256", accessKey).update("ventas-owner-session").digest("hex");
  return { accessKey, version };
}

function shareKey(account) {
  const config = ownerConfig();
  if (!config || !account) return "";
  return crypto.createHmac("sha256", config.accessKey)
    .update("group-link:" + account._id + ":" + account.version).digest("hex");
}

async function deriveGroupPin(pin, salt) {
  const config = ownerConfig();
  if (!config) throw new Error("Missing master configuration");
  const protectedPin = crypto.createHmac("sha256", config.accessKey)
    .update("group-pin:" + pin).digest("hex");
  return (await scrypt(protectedPin, salt, 64)).toString("hex");
}

async function reservePinAttempt(account) {
  const bucket = Math.floor(Date.now() / pinWindow);
  await init();
  try {
    const result = await pinAttempts().findOneAndUpdate(
      { _id: account._id + ":" + account.version + ":" + bucket },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 2) * pinWindow) } },
      { upsert: true, returnDocument: "after" }
    );
    return Number((result?.value ?? result)?.count) <= 5;
  } catch (err) {
    if (err.code === 11000) return false;
    throw err;
  }
}

async function ownerSession(req) {
  const config = ownerConfig();
  const raw = readCookie(req, OWNER);
  if (!config || !raw) return null;
  const record = await sessions().findOne({
    _id: hash(raw), role: "owner", version: config.version, expiresAt: { $gt: new Date() }
  });
  return record ? { raw } : null;
}

async function groupSession(req) {
  const raw = readCookie(req, GROUP);
  if (!raw) return null;
  const record = await sessions().findOne({ _id: hash(raw), role: "group", expiresAt: { $gt: new Date() } });
  if (!record) return null;
  const account = await accounts().findOne({ _id: record.groupId, enabled: true, version: record.version });
  if (!account) return null;
  const group = await findGroup(record.groupId);
  if (!group || !group.nombre || group.estatus === "Bloqueado") return null;
  return { group, account };
}

let minute = 0;
let busy = 0;
const attempts = new Map();
function allowLogin(namespace, req, user) {
  const current = Math.floor(Date.now() / 60000);
  if (minute !== current) { minute = current; attempts.clear(); }
  const key = namespace + ":" + String(req.ip || "") + ":" + user;
  const bucket = namespace + ":*";
  const total = (attempts.get(bucket) || 0) + 1;
  if (busy >= 4 || total > 90) return false;
  attempts.set(bucket, total);
  const hits = (attempts.get(key) || 0) + 1;
  attempts.set(key, hits);
  return hits <= 10;
}

async function createSession(req, res, name, data) {
  await init();
  const previous = readCookie(req, name);
  if (previous) await sessions().deleteOne({ _id: hash(previous), role: data.role });
  const raw = random();
  await sessions().insertOne({ _id: hash(raw), ...data, expiresAt: new Date(Date.now() + sessionMs) });
  res.cookie(name, raw, { ...options, maxAge: sessionMs });
}

async function logout(req, res, name, role) {
  const raw = readCookie(req, name);
  if (raw) await sessions().deleteOne({ _id: hash(raw), role });
  res.clearCookie(name, options);
}

function esc(value) {
  const chars = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value ?? "").replace(/[&<>"']/g, c => chars[c]);
}

const style = `
*{box-sizing:border-box}body{margin:0;color:#e4e6f4;background:linear-gradient(180deg,#20243d,#1c2037);font:16px Arial,sans-serif;min-height:100vh}
main{width:min(100%,1000px);margin:auto;padding:12px}
.topbar,.card{background:#292e48;border-radius:15px;padding:14px;margin-bottom:16px}
.topbar{display:flex;justify-content:space-between;align-items:center;color:#e4e6f4}
h1{font-size:24px;margin:12px 0 20px}
label{display:block;color:#bbc1d6;font-size:13px;margin:10px 0 5px}
input,select{width:100%;padding:12px;color:#e4e6f4;background:#292e48;border:1px solid #414866;border-radius:10px;font:inherit;color-scheme:dark;min-width:0}
.btn{padding:10px 14px;background:#7162f2;border:0;border-radius:8px;color:white;font:inherit;cursor:pointer;margin-top:12px}
a{color:#d2cbff}.date-range{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.scroll{overflow-x:auto;border-radius:12px;margin-top:14px}table{width:100%;min-width:630px;border-collapse:collapse;font-size:14px;background:#292e48}
th,td{text-align:right;white-space:nowrap;border:1px solid #414866;padding:13px 10px;color:#bcc4de}th{background:#434961}th:first-child,td:first-child{text-align:left}
tbody tr:nth-child(even){background:#313652}tfoot{font-weight:bold}.result-ok{color:#49d7a4}.result-bad,.err{color:#ff8587}
.login{max-width:400px;margin:8vh auto}.notice{color:#bbc1d6}
`;

function page(res, title, body, status = 200, script = "", embedded = false) {
  noStore(res);
  const nonce = script ? random() : "";
  res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors " + (embedded ? "'self'" : "'none'") + "; base-uri 'none'" +
    (nonce ? "; script-src 'nonce-" + nonce + "'" : ""));
  res.set("Referrer-Policy", "same-origin");
  return res.status(status).send('<!doctype html><html lang="ht"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    esc(title) + '</title><style>' + style + '</style><main>' + body + '</main>' +
    (nonce ? '<script nonce="' + nonce + '">' + script + '</script>' : '') + '</html>');
}

function loginPage(res, message = "", status = 200, key = "") {
  return page(res, "Ventas | " + BRAND, '<div class="card login"><h1>Ventas</h1>' +
    (message ? '<p class="err">' + esc(message) + '</p>' : '') +
    '<form method="post" action="/grupo/ventas/login"><input id="groupKey" type="hidden" name="key" value="' + esc(key) + '">' +
    '<label for="username">Non itilizatè</label>' +
    '<input id="username" name="username" autocomplete="username" maxlength="64" required>' +
    '<label for="password">PIN 4 chif</label><input id="password" name="password" type="password" inputmode="numeric" pattern="[0-9]{4}" autocomplete="current-password" maxlength="4" required>' +
    '<button class="btn">Konekte</button></form></div>', status,
    'const key = location.hash.slice(1); if (/^[a-f0-9]{64}$/.test(key)) document.getElementById("groupKey").value = key;');
}

function todayISO() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const d = new Date(value + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value ? value : "";
}

const fields = ["venta", "comisionGrupo", "comision", "premios", "resultado"];
const money = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function salesPage(res, { group, vendors, rows, seller, start, end, sort }) {
  const cells = row => fields.map((f, index) => {
    const value = Number(row[f]) || 0;
    return '<td' + (index === 4 ? ' class="' + (value < 0 ? "result-bad" : "result-ok") + '"' : '') + '>' + money.format(value) + '</td>';
  }).join("");
  const totals = Object.fromEntries(fields.map(f => [f, rows.reduce((sum, row) => sum + (Number(row[f]) || 0), 0)]));
  const formOptions = vendors.map(v => '<option value="' + esc(v.id) + '"' +
    (v.id === seller ? ' selected' : '') + '>' + esc(v.nombre || v.nom || v.id) + '</option>').join("");
  const sortQuery = new URLSearchParams({ start, end, seller, sort: sort === "asc" ? "desc" : "asc" });
  return page(res, "Ventas · " + group, '<div class="topbar"><strong>' + esc(BRAND) + '</strong><form method="post" action="/grupo/ventas/logout"><button class="btn">Salir</button></form></div>' +
    '<h1>Ventas</h1><form action="/grupo/ventas"><div class="date-range"><div><label for="start">Desde</label>' +
    '<input id="start" type="date" name="start" value="' + esc(start) + '" required></div>' +
    '<div><label for="end">Hasta</label><input id="end" type="date" name="end" value="' + esc(end) + '" required></div></div>' +
    '<label for="group">Zona</label><input id="group" value="' + esc(group) + '" readonly>' +
    '<label for="seller">Vendedor</label><select id="seller" name="seller"><option value="">- VENDEDOR -</option>' +
    formOptions + '</select><button class="btn">Filtrar</button></form>' +
    '<div class="scroll"><table><thead><tr><th>VENDEDOR</th><th><a href="/grupo/ventas?' + esc(sortQuery.toString()) + '">VENTA ↕</a></th>' +
    '<th>COMISIÓN GRUPO</th><th>COMISIÓN</th><th>PREMIOS</th><th>RESULTADO</th></tr></thead><tbody>' +
    (rows.length ? rows.map((row, i) => '<tr><td>' + (i + 1) + ') ' + esc(row.nombre) + '</td>' + cells(row) + '</tr>').join("") :
      '<tr><td colspan="6">Pa gen vant pou peryòd sa a.</td></tr>') + '</tbody>' +
    (rows.length ? '<tfoot><tr><td>Total</td>' + cells(totals) + '</tr></tfoot>' : '') + '</table></div>', 200, `
      const start = document.getElementById("start");
      const end = document.getElementById("end");
      const seller = document.getElementById("seller");

      for (const field of [start, end, seller]) {
        field.addEventListener("change", () => {
          if (start.value && end.value && start.value <= end.value) {
            seller.form.requestSubmit();
          }
        });
      }
    `);
}

function managePage(res, group, account, csrf, message = "", status = 200, embedded = false) {
  const url = "/jesyon-ventas/gwoup/" + group._id + (embedded ? "?embed=1" : "");
  return page(res, "Aksè Ventas · " + group.nombre,
    (embedded ? '' : '<p><a href="/jesyon-ventas">← Jesyon gwoup</a></p>') + '<div class="card"><h1>Aksè Ventas · ' + esc(group.nombre) + '</h1>' +
    '<p>Aksè: ' + (account?.enabled ? "Aktive" : "Pa aktive") + '</p>' +
    (message ? '<p' + (status >= 400 ? ' class="err"' : '') + '>' + esc(message) + '</p>' : '') +
    (account?.enabled && shareKey(account)
      ? '<p><a href="/grupo/ventas#' + shareKey(account) + '" target="_blank" rel="noopener">Lyen prive pou responsab la</a></p>'
      : '') +
    '<form method="post" action="' + url + '"><input type="hidden" name="csrf" value="' + csrf + '">' +
    '<label for="username">Non itilizatè</label><input id="username" name="username" value="' + esc(account?.username) + '" maxlength="64" required>' +
    '<label for="password">Nouvo PIN 4 chif</label><input id="password" name="password" type="password" inputmode="numeric" pattern="[0-9]{4}" autocomplete="new-password" maxlength="4" required>' +
    '<button class="btn">Anrejistre aksè</button></form>' +
    (account?.enabled ? '<form method="post" action="' + url + '"><input type="hidden" name="csrf" value="' + csrf + '">' +
      '<button class="btn" name="action" value="disable">Retire aksè</button></form>' : '') + '</div>', status, "", embedded);
}

function ownerLoginPage(res, message = "", status = 200, groupId = "") {
  return page(res, "Jesyon aksè Ventas", '<div class="card login"><h1>Jesyon aksè Ventas</h1>' +
    (message ? '<p class="err">' + esc(message) + '</p>' : '') +
    '<form method="post" action="/jesyon-ventas/login">' +
    (groupId ? '<input type="hidden" name="groupId" value="' + esc(groupId) + '">' : '') +
    '<label for="key">Kòd jesyon aparèy la</label><input id="key" name="key" type="password" maxlength="512" autocomplete="off" required>' +
    '<button class="btn">Konekte</button></form></div>', status, "", Boolean(groupId));
}

function mount(app) {
  const run = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  app.get("/jesyon-ventas", run(async (req, res) => {
    const current = await ownerSession(req);
    if (!current) return ownerLoginPage(res);
    const groups = await groupCollection().find({}, { projection: { nombre: 1, estatus: 1 } }).sort({ nombre: 1 }).toArray();
    const active = new Set((await accounts().find({ enabled: true }, { projection: { _id: 1 } }).toArray()).map(a => a._id));
    const links = groups.map(g => '<tr><td>' + esc(g.nombre) + '</td><td>' +
      (g.estatus === "Bloqueado" ? "Bloke" : active.has(String(g._id)) ? "Aksè aktive" : "San aksè") +
      '</td><td><a href="/jesyon-ventas/gwoup/' + esc(g._id) + '">Aksè Ventas</a></td></tr>').join("");
    return page(res, "Jesyon aksè Ventas", '<div class="topbar"><strong>' + esc(BRAND) +
      '</strong><form method="post" action="/jesyon-ventas/logout"><button class="btn">Salir</button></form></div>' +
      '<h1>Jesyon aksè Ventas</h1><div class="scroll"><table><thead><tr><th>Gwoup</th><th>Aksè</th><th></th></tr></thead><tbody>' +
      links + '</tbody></table></div>');
  }));

  app.post("/jesyon-ventas/login", run(async (req, res) => {
    if (!sameOrigin(req)) return res.sendStatus(403);
    const inputId = req.body?.groupId;
    const groupId = typeof inputId === "string" && gidRe.test(inputId) ? inputId : "";
    const config = ownerConfig();
    if (!config) return ownerLoginPage(res, "Jesyon Ventas la poko konfigire.", 503, groupId);
    const key = req.body?.key;
    if (typeof key !== "string" || key.length > 512) return ownerLoginPage(res, "Kòd jesyon an pa bon.", 401, groupId);
    if (!allowLogin("owner", req, "")) return ownerLoginPage(res, "Tann yon ti moman epi eseye ankò.", 429, groupId);
    if (!equal(key, config.accessKey)) return ownerLoginPage(res, "Kòd jesyon an pa bon.", 401, groupId);
    await createSession(req, res, OWNER, { role: "owner", version: config.version });
    return res.redirect(303, groupId ? "/jesyon-ventas/gwoup/" + groupId + "?embed=1" : "/jesyon-ventas");
  }));

  app.post("/jesyon-ventas/logout", run(async (req, res) => {
    if (!sameOrigin(req)) return res.sendStatus(403);
    await logout(req, res, OWNER, "owner");
    return res.redirect(303, "/jesyon-ventas");
  }));

  const manage = run(async (req, res) => {
    const id = String(req.params.id || "");
    if (!gidRe.test(id)) return res.sendStatus(404);
    const embedded = req.query.embed === "1";
    const master = await ownerSession(req);
    if (!master) {
      return embedded ? ownerLoginPage(res, "", 200, id) : res.redirect(303, "/jesyon-ventas");
    }
    const group = await findGroup(id);
    if (!group) return res.sendStatus(404);
    const csrf = hash("nbl-group-csrf:" + master.raw);
    const account = await accounts().findOne({ _id: id });
    if (req.method === "GET") return managePage(res, group, account, csrf, req.query.ok === "1" ? "Aksè a anrejistre." : "", 200, embedded);
    const body = req.body || {};
    if (!sameOrigin(req) || typeof body.csrf !== "string" || !equal(body.csrf, csrf)) return res.sendStatus(403);

    if (body.action === "disable") {
      await accounts().updateOne({ _id: id }, { $set: { enabled: false, version: random() } });
    } else {
      const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
      const password = body.password;
      if (!userRe.test(username) || typeof password !== "string" || !pinRe.test(password)) {
        return managePage(res, group, account, csrf, "Antre yon non itilizatè valab ak yon PIN 4 chif.", 400, embedded);
      }
      await init();
      const salt = random();
      const derived = await deriveGroupPin(password, salt);
      try {
        await accounts().updateOne({ _id: id }, { $set: { username, enabled: true, salt, passwordHash: derived, version: random() } }, { upsert: true });
      } catch (err) {
        if (err.code !== 11000) throw err;
        return managePage(res, group, account, csrf, "Non itilizatè sa deja sèvi pou yon lòt gwoup.", 409, embedded);
      }
    }
    return res.redirect(303, "/jesyon-ventas/gwoup/" + id + (embedded ? "?embed=1&ok=1" : "?ok=1"));
  });
  app.get("/jesyon-ventas/gwoup/:id", manage);
  app.post("/jesyon-ventas/gwoup/:id", manage);

  app.post("/grupo/ventas/login", run(async (req, res) => {
    if (!sameOrigin(req)) return res.sendStatus(403);
    const { username, password, key } = req.body || {};
    const user = typeof username === "string" ? username.trim().toLowerCase() : "";
    const validKey = typeof key === "string" && /^[a-f0-9]{64}$/.test(key) ? key : "";
    const fail = () => loginPage(res, "Verifye lyen prive a, non itilizatè a ak PIN lan.", 401, validKey);
    if (!userRe.test(user) || typeof password !== "string" || !pinRe.test(password) || !validKey) return fail();
    if (!allowLogin("group", req, user)) return loginPage(res, "Tann yon ti moman epi eseye ankò.", 429, validKey);
    busy++;
    try {
      const account = await accounts().findOne({ username: user, enabled: true });
      const expectedKey = shareKey(account);
      if (!expectedKey || !equal(validKey, expectedKey)) return fail();
      if (!await reservePinAttempt(account)) return loginPage(res, "Twòp tantativ. Tann yon ti moman epi eseye ankò.", 429, validKey);
      const derived = await deriveGroupPin(password, account.salt);
      if (!equal(derived, account.passwordHash)) return fail();
      const group = await findGroup(account._id, { estatus: 1 });
      if (!group || group.estatus === "Bloqueado") return loginPage(res, "Kont gwoup sa a pa disponib.", 401);
      await createSession(req, res, GROUP, { role: "group", groupId: account._id, version: account.version });
      return res.redirect(303, "/grupo/ventas");
    } finally { busy--; }
  }));

  app.post("/grupo/ventas/logout", run(async (req, res) => {
    if (!sameOrigin(req)) return res.sendStatus(403);
    await logout(req, res, GROUP, "group");
    return res.redirect(303, "/grupo/ventas");
  }));

  app.get("/grupo/ventas", run(async (req, res) => {
    const current = await groupSession(req);
    if (!current) return loginPage(res);
    const group = current.group.nombre;
    const start = validDate(req.query.start) || todayISO();
    const end = validDate(req.query.end) || start;
    const seller = typeof req.query.seller === "string" ? req.query.seller.trim().toUpperCase() : "";
    const sort = ["asc", "desc"].includes(req.query.sort) ? req.query.sort : "";
    const vendors = (await vendorCollection().find({}, {
      projection: { _id: 0, id: 1, nom: 1, nombre: 1, zona: 1, groupe: 1, comision: 1, nblCommissionHistory: 1 }
    }).toArray())
      .filter(v => String(v.zona || v.groupe || "").trim() === group && String(v.id || "").trim())
      .map(v => ({ ...v, id: String(v.id).trim().toUpperCase() }))
      .sort((a, b) => String(a.nombre || a.nom || a.id).localeCompare(String(b.nombre || b.nom || b.id)));
    if (start > end) return page(res, "Ventas", '<p>Dat kòmansman an dwe vini anvan dat fen an.</p><a href="/grupo/ventas">Tounen nan Ventas</a>', 400);
    if (seller && !vendors.some(v => v.id === seller)) return res.sendStatus(404);
    const allowed = seller ? vendors.filter(v => v.id === seller) : vendors;
    const rows = allowed.length ? await loadVentasRows(start, end, allowed) : [];
    rows.sort((a, b) => sort === "asc" ? a.venta - b.venta : sort === "desc" ? b.venta - a.venta :
      a.resultado >= 0 && b.resultado >= 0 ? b.venta - a.venta : b.resultado - a.resultado);
    return salesPage(res, { group, vendors, rows, seller, start, end, sort });
  }));
}



function parseAmount(value) {
  const n = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

function publicVendor(v) {
  return {
    nombre: String(v.nombre || v.nom || "").trim(),
    zona: String(v.zona || v.groupe || "").trim(),
    estatus: String(v.estatus || "Activo"),
    comision: v.comision || { general: "0", zona: "0" }
  };
}

async function loadVentasRows(start, end, scopeVendors) {
    function isoToFR(v){
      const s = String(v || "").trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const p = s.split("-");
        return p[2] + "/" + p[1] + "/" + p[0];
      }
      return s;
    }

  function buildDateQuery(a, b){
      const fa = isoToFR(a);
      const fb = isoToFR(b || a);
      const q = {};

      if (fa && fb && fa === fb) {
        q.dateLabel = fa;
      } else if (fa && fb) {
        const ai = String(a || "").trim();
        const bi = String(b || a || "").trim();
        q.$expr = {
          $and: [
            { $gte: [ { $concat: [ { $substr: ["$dateLabel", 6, 4] }, "-", { $substr: ["$dateLabel", 3, 2] }, "-", { $substr: ["$dateLabel", 0, 2] } ] }, ai ] },
            { $lte: [ { $concat: [ { $substr: ["$dateLabel", 6, 4] }, "-", { $substr: ["$dateLabel", 3, 2] }, "-", { $substr: ["$dateLabel", 0, 2] } ] }, bi ] }
          ]
        };
      } else if (fa) {
        q.dateLabel = fa;
      }
      return q;
    }

    // NBL: admin-vandè ak istwa komisyon v1
    const { nblCommissionAt } = require("./admin");
    if (!scopeVendors.length) return [];
    const ticketQuery = buildDateQuery(start, end);
    ticketQuery.vendeur = { $in: scopeVendors.map(v => v.id) };

    const vendorsArr = scopeVendors;
    const tickets = await ticketCollection().aggregate([
    { $match: ticketQuery },
    {
      $group: {
        _id: { vendeur: "$vendeur", createdAt: "$createdAt" },
        venta: {
          $sum: {
            $cond: [
              { $ne: [{ $toUpper: "$status" }, "ANILE"] },
              { $toDouble: "$total" },
              0
            ]
          }
        },
        premios: {
          $sum: {
            $cond: [
              { $eq: [{ $toUpper: "$status" }, "GANYE"] },
              { $toDouble: "$premio" },
              0
            ]
          }
        }
      }
    }
    ], { maxTimeMS: 15000 }).toArray();

    const vendeurs = Object.create(null);
    vendorsArr.forEach(v => {
      const id = String(v.id || "").trim().toUpperCase();
      if (id) vendeurs[id] = v;
    });

    const map = Object.create(null);

    for (const t of tickets) {
  const id = String(t._id?.vendeur || "").trim().toUpperCase();
      if (!id || !Object.prototype.hasOwnProperty.call(vendeurs, id)) continue;

      const vendor = publicVendor(vendeurs[id]);

      if (!map[id]) {
        map[id] = {
          id,
          nombre: vendor.nombre || vendor.nom || id,
          zona: vendor.zona || vendor.groupe || "",
          venta: 0,
          comision: 0,
          comisionGrupo: 0,
          premios: 0,
          resultado: 0,
          estatus: vendor.estatus || "Activo"
        };
      }

      const rates = nblCommissionAt({
        ...vendor,
        nblCommissionHistory: vendeurs[id].nblCommissionHistory
      }, t._id.createdAt);
      const rate = parseAmount(rates.comision?.general ?? rates.comisionGeneral ?? rates.com_general ?? 0);
      const rateGrupo = parseAmount(rates.comision?.zona ?? rates.comisionZona ?? rates.com_zona ?? 0);
      const venta = parseAmount(t.venta);
      map[id].venta += venta;
      map[id].comision += venta * rate / 100;
      map[id].comisionGrupo += venta * rateGrupo / 100;
      map[id].premios += parseAmount(t.premios);
    }

    Object.keys(map).forEach(id => {
      map[id].resultado = parseAmount(map[id].venta) - parseAmount(map[id].comision) - parseAmount(map[id].premios);
    });

    return Object.values(map).filter(r => parseAmount(r.venta) > 0);
}

module.exports = { mount };
