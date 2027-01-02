const express = require("express");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const Ticket = require("./models/Ticket");
const Vendor = require("./models/vendor");

const Sorteo = require("./models/Sorteo");
const Grupo = require("./models/Grupo");
const Limites = require("./models/Limites");
const Loteria = require("./models/Loteria");
const AppConfig = require("./models/AppConfig");
const multer = require("multer");


const app = express();
// NBL_SYSTEM_LOCK_V5
app.use(async (req, res, next) => {
  const p = req.path;
  if ((req.method === "GET" && p === "/master/vendors") ||
      (req.method === "POST" && (p === "/master/owner-account" || p === "/master/owner-account/logout"))) return next();
  try {
    if (Vendor.db.readyState !== 1) return res.status(503).json({ok:false,message:"Sistèm nan poko disponib."});
    const owner = await Vendor.db.collection("nbl_master_owner_v3").findOne({_id:"owner-v3"},{projection:{closed:1}});
    if (owner && owner.closed === true) {
      res.set("Cache-Control", "no-store");
      return res.status(503).json({ok:false,message:"Sistèm nan fèmen. Kontakte administrasyon an."});
    }
    next();
  } catch (err) { return res.status(503).json({ok:false,message:"Sistèm nan poko disponib."}); }
});

const nblDevice = require("./nbl-device");

if (!process.env.NBL_DEVICE_ENFORCE) {
  process.env.NBL_DEVICE_ENFORCE = "1";
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, "uploads/");
  },

  filename: (req, file, cb) => {
    cb(null, Date.now() + "-" + file.originalname);
  }
});

const upload = multer({ storage });

app.use(
  "/uploads",
  express.static("uploads")
);

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
nblDevice.mount(app);
require("./Ventas-Gwoup").mount(app);

mongoose.connect(
  process.env.MONGO_URI || "mongodb://127.0.0.1:27017/number_one_loto_2"
)
.then(async () => {
  console.log("Mongo connecté");
  await loadLimites();
})
.catch(err => console.error("Mongo erreur:", err.message));

mongoose.connection.once("open", async () => {

  try {

    await Ticket.collection.dropIndex("id_1").catch(() => {});
    await Ticket.collection.createIndex({ id: 1 }, { unique: true, sparse: true });
    await Ticket.collection.createIndex({ vendeur: 1, createdAt: -1 });
    await Ticket.collection.createIndex({ dateLabel: 1, vendeur: 1, status: 1 });
    await Sorteo.collection.createIndex({ date: 1, loteria: 1 });

    await Ticket.deleteMany({
      $or: [
        { id: null },
        { id: { $exists: false } },
        { id: "" }
      ]
    });

  } catch (err) {
    console.error("Erreur nettoyage tickets null:", err.message);
  }

});

const VENDEURS_FILE = path.join(__dirname, "vendeurs.json");

const TICKETS_FILE = path.join(__dirname, "tickets.json");

function ensureVendeursFile() {
  if (!fs.existsSync(VENDEURS_FILE)) {
    fs.writeFileSync(VENDEURS_FILE, JSON.stringify({}, null, 2), "utf8");
  }
}

function ensureTicketsFile() {
  if (!fs.existsSync(TICKETS_FILE)) {
    fs.writeFileSync(TICKETS_FILE, JSON.stringify([], null, 2), "utf8");
  }
}

function loadVendeursForLogin() {
  try {
    ensureVendeursFile();
    const raw = fs.readFileSync(VENDEURS_FILE, "utf8").trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch (err) {
    console.error("Erreur lecture vendeurs :", err);
    return {};
  }
}

function saveVendeursForLogin(vendeurs) {
  try {
    ensureVendeursFile();
    fs.writeFileSync(VENDEURS_FILE, JSON.stringify(vendeurs, null, 2), "utf8");
  } catch (err) {
    console.error("Erreur sauvegarde vendeurs :", err);
  }
}

function loadTickets() {
  try {
    ensureTicketsFile();
    const raw = fs.readFileSync(TICKETS_FILE, "utf8").trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error("Erreur lecture tickets :", err);
    return [];
  }
}

function saveTickets(tickets) {
  try {
    ensureTicketsFile();
    fs.writeFileSync(TICKETS_FILE, JSON.stringify(tickets, null, 2), "utf8");
  } catch (err) {
    console.error("Erreur sauvegarde tickets :", err);
  }
}

// NBL_VENDOR_SERVER_CLOCK
function nblNYParts(formatter, epoch) {
  const values = {};
  for (const piece of formatter.formatToParts(new Date(epoch))) values[piece.type] = piece.value;
  return {
    iso: values.year + "-" + values.month + "-" + values.day,
    dmy: values.day + "/" + values.month + "/" + values.year,
    day: values.weekday.toLowerCase(),
    minutes: (values.dayPeriod ? (Number(values.hour) % 12) + (String(values.dayPeriod).toLowerCase() === "pm" ? 12 : 0) : Number(values.hour) % 24) * 60 + Number(values.minute)
  };
}

function nblNYFormatter() {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit", weekday: "long",
    hour: "2-digit", minute: "2-digit", hour12: false
  });
}

const nblServerNYFormatter = nblNYFormatter();
function nblServerNY(epoch = Date.now()) {
  return nblNYParts(nblServerNYFormatter, epoch);
}

function formatDateTimeFR(date = new Date()) {
  return date.toLocaleString("fr-FR");
}

function formatDateFR(date = new Date()) {
  return date.toLocaleDateString("fr-FR");
}

function formatTimeFR(date = new Date()) {
  return date.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatFRDateInput(iso) {
  if (!iso) return "";
  const p = String(iso).split("-");
  if (p.length !== 3) return iso;
  return p[2] + "/" + p[1] + "/" + p[0];
}

function money(n) {
  return Number(n || 0).toLocaleString(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
}

function loginErrorPage(message) {
  return `
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Login échoué</title>
<style>
body{
margin:0;
min-height:100vh;
display:flex;
align-items:center;
justify-content:center;
background:#f2f2f2;
font-family:Arial,sans-serif;
padding:20px;
}
.box{
width:100%;
max-width:360px;
background:#fff;
border-radius:14px;
padding:24px;
box-shadow:0 8px 22px rgba(0,0,0,.08);
text-align:center;
}
.msg{
color:#d93025;
font-size:20px;
font-weight:700;
margin-bottom:16px;
}
a{
display:inline-block;
margin-top:6px;
text-decoration:none;
color:#3f7fe8;
font-weight:700;
}
</style>
</head>
<body>
<div class="box">
<div class="msg">${message}</div>
<a href="/">Retour</a>
</div>
</body>
</html>
`;
}

function detectDeviceInfo(userAgent = "") {
  const ua = String(userAgent || "").trim();
  const low = ua.toLowerCase();

  let marca = "DESCONOCIDO";
  let modelo = "WEB";
  let version = "?";
  let place = "?";

  if (low.includes("iphone")) {
    marca = "APPLE";
    modelo = "IPHONE";
    place = "TEL";

    const iosMatch = ua.match(/OS\s+(\d+(?:[_\.]\d+)*)/i);

    if (iosMatch) {
      version = iosMatch[1].replace(/_/g, ".");
    }

  } else if (low.includes("ipad")) {
    marca = "APPLE";
    modelo = "IPAD";
    place = "TAB";

    const iosMatch = ua.match(/OS\s+(\d+(?:[_\.]\d+)*)/i);

    if (iosMatch) {
      version = iosMatch[1].replace(/_/g, ".");
    }

  } else if (low.includes("android")) {
    place = "TEL";

    /*
      Pran vrè vèsyon Android lan.
      Egzanp: Android 7.1.1
    */
    const androidVersionMatch =
      ua.match(/Android\s+([0-9]+(?:\.[0-9]+)*)/i);

    if (androidVersionMatch) {
      version = androidVersionMatch[1];
    }

    /*
      Pran modèl aparèy la nan user-agent lan.
      Egzanp:
      Android 7.1.1; V2 Build/...
      Android 8.1.0; Q2i Build/...
      Android 13; H10S Build/...
    */
    let modelMatch =
      ua.match(
        /Android\s+[0-9.]+;\s*(?:[a-z]{2}[-_][a-z]{2};\s*)?([^;)]+?)(?:\s+Build\/|;|\))/i
      );

    if (modelMatch) {
      modelo = String(modelMatch[1] || "")
        .replace(/\s+wv$/i, "")
        .trim()
        .toUpperCase();
    } else {
      modelo = "ANDROID";
    }

    /*
      Detèmine mak la avèk modèl la.
      Sa pa chanje okenn lòt lojik koneksyon.
    */
    const modelLow = modelo.toLowerCase();

    if (
      modelLow === "v2" ||
      modelLow.includes("sunmi")
    ) {
      marca = "SUNMI";

    } else if (
      modelLow.includes("h10")
    ) {
      marca = "H10S";

    } else if (
      modelLow.includes("q2i") ||
      low.includes("alps")
    ) {
      marca = "ALPS";

    } else if (modelLow.includes("samsung")) {
      marca = "SAMSUNG";

    } else if (
      modelLow.startsWith("sm-") ||
      modelLow.startsWith("gt-")
    ) {
      marca = "SAMSUNG";

    } else if (
      modelLow.includes("huawei") ||
      modelLow.startsWith("ane-") ||
      modelLow.startsWith("lya-")
    ) {
      marca = "HUAWEI";

    } else if (
      modelLow.includes("xiaomi") ||
      modelLow.includes("redmi") ||
      modelLow.includes("poco")
    ) {
      marca = "XIAOMI";

    } else if (
      modelLow.includes("motorola") ||
      modelLow.startsWith("moto ")
    ) {
      marca = "MOTOROLA";

    } else {
      marca = modelo !== "ANDROID"
        ? modelo.split(" ")[0]
        : "ANDROID";
    }

  } else if (low.includes("windows")) {
    marca = "PC";
    modelo = "WINDOWS";
    place = "PC";

    const windowsMatch =
      ua.match(/Windows NT\s+([0-9.]+)/i);

    if (windowsMatch) {
      version = windowsMatch[1];
    }

  } else if (
    low.includes("macintosh") ||
    low.includes("mac os")
  ) {
    marca = "APPLE";
    modelo = "MAC";
    place = "PC";

    const macMatch =
      ua.match(/Mac OS X\s+([0-9_]+)/i);

    if (macMatch) {
      version = macMatch[1].replace(/_/g, ".");
    }

  } else if (low.includes("linux")) {
    marca = "PC";
    modelo = "LINUX";
    place = "PC";
  }

  return {
    marca: marca,
    modelo: modelo,
    version: version,
    place: place
  };
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (forwarded) {
    return String(forwarded).split(",")[0].trim();
  }
  return req.socket?.remoteAddress || req.connection?.remoteAddress || req.ip || "?";
}

function buildConnectionRow(req, vendeur) {
  const ua = req.headers["user-agent"] || "";
  const device = detectDeviceInfo(ua);
  const now = new Date();
  const deviceKey = String(req.body.deviceKey || req.headers["x-device-key"] || "").trim();

  return {
    id: deviceKey || ("DEV-" + Date.now()),
    deviceKey: deviceKey,
    marca: device.marca,
    modelo: device.modelo,
    version: device.version,
    app: vendeur.app || "2.9.32",
    vinculado: formatDateTimeFR(now),
    last: formatDateTimeFR(now),
    pin: Math.floor(Math.random() * 900) + 100,
    place: device.place,
    ip: getClientIp(req),
    userAgent: ua,
    co: true,
    on: true,
    st: true
  };
}


function normalizeStatus(status = "") {
  const s = String(status || "").trim().toUpperCase();

  if (s === "GANE" || s === "GANADO" || s === "GAGNE" || s === "WON" || s === "GANYE") return "GANYE";
  if (s === "PERDU" || s === "PERDIDO" || s === "LOST" || s === "PEDI") return "PEDI";
  if (s === "ANILE" || s === "ANULE" || s === "ANULADO" || s === "CANCELED") return "ANILE";

  return "ANATAN";
}

function statusLabel(status = "") {
  const s = normalizeStatus(status);
  if (s === "GANYE") return "GANYE";
  if (s === "PEDI") return "PEDI";
  if (s === "ANILE") return "ANILE";
  return "AN ATAN";
}

function getVendorCommissionRate(vendeurObj) {
  const general = Number(
    vendeurObj?.comision?.general ||
    vendeurObj?.comision?.generalComision ||
    vendeurObj?.comision?.generale ||
    0
  );
  if (general > 0) return general / 100;
  return 0.05;
}

function getTicketPremioValue(ticket) {
  const status = normalizeStatus(ticket.status);
  if (status !== "GANYE") return 0;
  return Number(ticket.premio || 0);
}

async function computeSummaries() {
  const vendeurs = loadVendeursForLogin();
  const tickets = loadTickets();
  if (!tickets.length) return [];
  const ids = [...new Set(tickets.map(t => String(t.vendeur || "").trim().toUpperCase()).filter(Boolean))];
  const rows = await Vendor.find({ id: { $in: ids } }).lean();
  const vendorMap = new Map(rows.map(v => [v.id, v]));
  const map = {};

  tickets.forEach((ticket) => {
    const vendeurId = String(ticket.vendeur || "").trim().toUpperCase();
    if (!vendeurId) return;

    if (!map[vendeurId]) {
      const vendeurObj = vendeurs[vendeurId] || {};
      map[vendeurId] = {
  vendeur: vendeurId,
  nombre: String(vendeurObj.nom || vendeurObj.nombre || vendeurId),

  zona: String(
    vendeurObj.zona ||
    vendeurObj.groupe ||
    vendeurObj.grupo ||
    ""
  ),

  venta: 0,
  premios: 0,

  // KOMISYON VENDEUR
  comision: 0,

  // KOMISYON GROUP
  comisionGrupo: 0,

  resultado: 0,

  tickets: 0,
  balanceAnterior: Number(vendeurObj.config?.credito || 0),
  balanceFinal: 0
};
    }

    const status = normalizeStatus(ticket.status);
    const total = Number(ticket.total || 0);
    const premio = getTicketPremioValue(ticket);

    if (status !== "ANILE") {
      const rates = nblCommissionAt(vendorMap.get(vendeurId) || vendeurs[vendeurId], ticket.createdAt);
      let groupRate = Number(rates.grupoComision || rates.groupCommission || rates.zonaComision || rates.comisionGrupo || 0);
      if (groupRate > 1) groupRate /= 100;
      map[vendeurId].comision += total * getVendorCommissionRate(rates);
      map[vendeurId].comisionGrupo += total * groupRate;
      map[vendeurId].venta += total;
      map[vendeurId].tickets += 1;
    }

    if (status === "GANYE") {
      map[vendeurId].premios += premio;
    }
  });

  Object.keys(map).forEach((id) => {
map[id].resultado =
  map[id].venta -
  map[id].comision -
  map[id].premios;

  });

  return Object.values(map);
}

app.get("/", async (req, res) => {
  let remembered = "";
  const code = await nblDevice.deviceCode(req).catch(() => "");
  if (process.env.NBL_DEVICE_ENFORCE === "1") {
    res.set("Cache-Control", "no-store");
    remembered = await nblDevice.rememberedId(req).catch(() => "");
  }
  res.send(`
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Login Vendeur</title>
<style>
*{box-sizing:border-box;}
html,body{
margin:0;
padding:0;
width:100%;
height:100%;
font-family:Arial,sans-serif;
background:#f2f2f2;
}
body{
display:flex;
align-items:center;
justify-content:center;
padding:20px;
}
.login-box{
width:100%;
max-width:380px;
background:#fff;
border-radius:16px;
box-shadow:0 8px 25px rgba(0,0,0,.08);
padding:28px 22px;
}
.title{
text-align:center;
font-size:26px;
font-weight:800;
color:#1c1c1c;
margin-bottom:22px;
}
.sub{
text-align:center;
color:#666;
margin-bottom:20px;
}
.input{
width:100%;
height:52px;
border:1px solid #d8d8d8;
border-radius:10px;
font-size:18px;
padding:0 14px;
margin-bottom:14px;
}
.btn{
width:100%;
height:54px;
border:none;
border-radius:12px;
background:#3f7fe8;
color:#fff;
font-size:22px;
font-weight:700;
cursor:pointer;
}
.note{
margin-top:16px;
color:#888;
font-size:14px;
text-align:center;
}
</style>
</head>
<body>
<form class="login-box" method="POST" action="/login">
<div class="title">NUMBER ONE LOTO 2</div>
<div class="sub">Connexion vendeur</div>
<input class="input" type="text" name="id" placeholder="Identifiant" autocomplete="username" required>
<input class="input" type="password" name="password" placeholder="Mot de passe" autocomplete="current-password" required>
<input type="hidden" name="deviceKey" id="deviceKey">
${process.env.NBL_DEVICE_ENFORCE === "1" ? '<label style="display:block;margin-bottom:14px"><input type="checkbox" name="rememberLogin" value="1"> Sonje koneksyon mwen</label>' : ''}
<button class="btn" type="submit">CONNECTER</button>
${code ? '<div class="note">DEVICE ID: <strong>' + code + '</strong></div>' : ''}
<div class="note">Entrez votre ID vendeur et votre mot de passe</div>
</form>

<script>
const form = document.querySelector(".login-box");
const idInput = document.querySelector('input[name="id"]');
const passInput = document.querySelector('input[name="password"]');
const deviceKeyInput = document.getElementById("deviceKey");

let deviceKey = localStorage.getItem("device_key");
if (!deviceKey) {
  deviceKey = "DEVKEY-" + Date.now() + "-" + Math.random().toString(36).slice(2);
  localStorage.setItem("device_key", deviceKey);
}
deviceKeyInput.value = deviceKey;

const rememberedId = ${JSON.stringify(remembered).replace(/</g, "\\u003c")};
const rememberBox = form.querySelector('[name="rememberLogin"]');

idInput.value = rememberedId || localStorage.getItem("saved_id") || "";

if (rememberBox) {
  localStorage.removeItem("saved_pass");
  rememberBox.checked = Boolean(rememberedId);

  function syncRemember() {
    const ready = rememberBox.checked && rememberedId &&
      idInput.value.trim().toUpperCase() === rememberedId;
    passInput.required = !ready;
    passInput.placeholder = ready ? "Connexion enregistrée" : "Mot de passe";
  }

  idInput.addEventListener("input", syncRemember);
  rememberBox.addEventListener("change", syncRemember);
  syncRemember();
} else {
  passInput.value = localStorage.getItem("saved_pass") || "";
}

form.addEventListener("submit", function () {
  localStorage.setItem("saved_id", idInput.value);
  if (${process.env.NBL_DEVICE_ENFORCE === "1"}) {
  localStorage.removeItem("saved_pass");
} else {
  localStorage.setItem("saved_pass", passInput.value);
}
  localStorage.removeItem("manual_logout");
  deviceKeyInput.value = localStorage.getItem("device_key") || deviceKey;
});
</script>

</body>
</html>
`);
});

app.post("/login", async (req, res) => {
  try {
    const id = String(req.body.id || "").trim().toUpperCase();
    const password = String(req.body.password || "").trim();

    const vendeur = await Vendor.findOne({ id });

    if (!vendeur) {
      return res.send(loginErrorPage("ID pa egziste ✖"));
    }

    const savedPassword = String(vendeur.password || vendeur.clave || "").trim();

        const resume = nblDevice.managed(id) &&
      !password && req.body.rememberLogin === "1";

    if (!resume && (!password || password !== savedPassword)) {
      return res.send(loginErrorPage("Identifiant ou mot de passe incorrect ✖"));
    }

    if (String(vendeur.estatus || "").toLowerCase() === "bloqueado") {
      return res.send(loginErrorPage("Vandè sa bloke ✖"));
    }

    if (nblDevice.managed(id)) {
  res.set("Cache-Control", "no-store");
 return await nblDevice.login(
  req, res, id,
  message => res.send(loginErrorPage(message)),
  async deviceId => {
    const row = buildConnectionRow(req, vendeur);
    row.id = deviceId;
    row.deviceKey = deviceId;

    const rows = Array.isArray(vendeur.conexiones)
      ? vendeur.conexiones
      : [];

    const existing = rows.find(c => c && c.id === deviceId);

    if (existing) {
      Object.assign(existing, {
        ...row,
        vinculado: existing.vinculado || row.vinculado,
        pin: existing.pin ?? row.pin,
        st: existing.st !== false,
        co: existing.st !== false,
        on: existing.st !== false
      });
    } else {
      rows.push(row);
    }

    vendeur.conexiones = rows;
    vendeur.conexion = row.last;
    vendeur.markModified("conexiones");
     await vendeur.save();
  },
  savedPassword
);
}

    if (!Array.isArray(vendeur.conexiones)) vendeur.conexiones = [];

    const connRow = buildConnectionRow(req, vendeur);

    const activeConn = vendeur.conexiones.find(c => c && c.st === true);

    if (activeConn) {
          const sameDevice =
 (
  String(activeConn.deviceKey || "") &&
  String(activeConn.deviceKey || "") === String(connRow.deviceKey || "")
) ||
  (
    String(activeConn.userAgent || "") === String(connRow.userAgent || "") &&
    String(activeConn.modelo || "") === String(connRow.modelo || "")
  );

      if (sameDevice) {
        activeConn.last = connRow.last;
        activeConn.vinculado = activeConn.vinculado || connRow.vinculado;
        activeConn.ip = connRow.ip;
        activeConn.userAgent = connRow.userAgent;
        activeConn.app = connRow.app;
        activeConn.co = true;
        activeConn.on = true;
        activeConn.st = true;

        vendeur.conexion = activeConn.last;
        if (!vendeur.app) vendeur.app = "2.9.32";

        vendeur.markModified("conexiones");
        await vendeur.save();

        return res.redirect("/dashboard?id=" + encodeURIComponent(id));
      }

      return res.send(loginErrorPage("ID sa konekte deja ✖"));
    }

    vendeur.conexiones.push(connRow);
    vendeur.conexion = connRow.last;
    if (!vendeur.app) vendeur.app = "2.9.32";

    vendeur.markModified("conexiones");
    await vendeur.save();

    return res.redirect("/dashboard?id=" + encodeURIComponent(id));

  } catch (err) {
    console.error("LOGIN ERROR:", err.message);
    return res.send(loginErrorPage("Erreur login ✖"));
  }
});

app.get("/logout", async (req, res, next) => {
  const sellerId = String(req.query.id || "").trim().toUpperCase();

if (nblDevice.managed(sellerId)) {
  try {
    return await nblDevice.logout(req, res, sellerId);
  } catch (err) {
    return next(err);
  }
}

  if (sellerId) {
    const vendeurs = loadVendeursForLogin();
    const vendeur = vendeurs[sellerId];
    if (vendeur && Array.isArray(vendeur.conexiones)) {
      vendeur.conexiones = vendeur.conexiones.map((c) => ({
        ...c,
        co: false,
        on: false,
        st: false,
        last: formatDateTimeFR(new Date())
      }));
      vendeur.conexion = "";
      saveVendeursForLogin(vendeurs);
    }
  }
  res.redirect("/");
});

function clean(v){
  return String(v || "").trim().replace(/\s+/g, "");
}

function pad2(v){
  const s = clean(v);
  if (/^\d$/.test(s)) return "0" + s;
  return s;
}

function payout(config, key, def = 0){
  const val = key.split(".").reduce((o, k) => o && o[k], config);
  const n = Number(val);
  return isNaN(n) ? def : n;
}

// NBL_PATCH_VENDOR_RULES_20261229
function nblSpecialNumber(type, value){
  const s = String(value ?? '').trim();
  if(type === 'MAR'){
    const p = s.split(/[*xX×-]/).map(x=>x.trim());
    return p.length===2 && p.every(x=>/^\d{1,2}$/.test(x)) ? p.map(x=>x.padStart(2,'0')).sort().join('*') : null;
  }
  const len = type==='BOR'?2:type==='L3'?3:/^L4[123]$/.test(type)?4:/^L5[123]$/.test(type)?5:0;
  return len && /^\d+$/.test(s) && (s.length===len || (type==='BOR' && s.length===1)) ? s.padStart(len,'0') : null;
}
function nblSpecialPayout(j, config, key, normal){
  const p = config && config.premios;
  if(!p || p.habilitar===false || !Array.isArray(p.premiosPorNumero)) return normal;
  const type = String(j.type||'').toUpperCase();
  const num = nblSpecialNumber(type,j.numero);
  const rule = num && p.premiosPorNumero.find(x=>x.type===type && nblSpecialNumber(type,x.numero)===num);
  const field = type==='BOR' ? ({'premios.borlette1':'monto1','premios.borlette2':'monto2','premios.borlette3':'monto3'}[key]) : 'monto';
  const rate = rule && Number(rule[field]);
  return rule && Number.isFinite(rate) && rate>0 ? rate : normal;
}
function getGain(j, tirage, config){
  if (!tirage) return 0;

  const type = clean(j.type).toUpperCase();
  const num = clean(j.numero);
  const montant = Number(j.montant || 0);

  const r1 = clean(tirage.r1);
  const r2 = pad2(tirage.r2);
  const r3 = pad2(tirage.r3);
  const r4 = pad2(tirage.r4);

  let pay = 0;

  // =========================
  // BORLETTE
  // =========================
  if(type === "BOR"){
  const played = pad2(num);

  if(played === r2){
    pay += nblSpecialPayout(j, config, "premios.borlette1", payout(config, "premios.borlette1", 70));
  }

  if(played === r3){
    pay += nblSpecialPayout(j, config, "premios.borlette2", payout(config, "premios.borlette2", 15));
  }

  if(played === r4){
    pay += nblSpecialPayout(j, config, "premios.borlette3", payout(config, "premios.borlette3", 10));
  }
}

  // =========================
  // MARIAGE
  // =========================
 else if(type === "MAR"){
  const combos = [
    r2 + "*" + r3, r3 + "*" + r2,
    r2 + "*" + r4, r4 + "*" + r2,
    r3 + "*" + r4, r4 + "*" + r3
  ];

    if(combos.includes(num)){
      pay = nblSpecialPayout(j, config, "premios.mariage", payout(config, "premios.mariage", 1000));
    }
  }

  // =========================
  // LOTO 3
  // =========================
  else if(type === "L3"){
    const l3 = r1 + r2;

    if(num === l3){
      pay = nblSpecialPayout(j, config, "premios.loto3", payout(config, "premios.loto3", 700));
    }
  }

  // =========================
  // LOTO 4
  // =========================
  else if(type === "L41"){
    const l41 = r3 + r4;

    if(num === l41){
      pay = nblSpecialPayout(j, config, "premios.l41", payout(config, "premios.l41", 4000));
    }
  }

  else if(type === "L42"){
    const l42 = r2 + r4;

    if(num === l42){
      pay = nblSpecialPayout(j, config, "premios.l42", payout(config, "premios.l42", 0));
    }
  }

  else if(type === "L43"){
    const l43 = r2 + r3;

    if(num === l43){
      pay = nblSpecialPayout(j, config, "premios.l43", payout(config, "premios.l43", 0));
    }
  }

  // =========================
  // LOTO 5
  // =========================
  else if(type === "L51"){
    const l51 = r1 + r2 + r3;

    if(num === l51){
      pay = nblSpecialPayout(j, config, "premios.l51", payout(config, "premios.l51", 0));
    }
  }

  else if(type === "L52"){
    const l52 = r1 + r2 + r4;

    if(num === l52){
      pay = nblSpecialPayout(j, config, "premios.l52", payout(config, "premios.l52", 0));
    }
  }

  else if(type === "L53"){
    const lastR2 = r2.slice(-1);
    const l53 = lastR2 + r3 + r4;

    if(num === l53){
      pay = nblSpecialPayout(j, config, "premios.l53", payout(config, "premios.l53", 0));
    }
  }

  return montant * pay;
}

function money(v){
  return Number(v || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

// NBL_GROUP_LIMITS_V1
const groupLimitStore = () => Grupo.db.collection("nbl_group_limits_v1");
async function effectiveGroupLimits(vendor) {
  const name = vendor && (vendor.zona || vendor.groupe);
  if (name) {
    const group = await Grupo.findOne({nombre:name}).lean();
    if (group) {
      const saved = await groupLimitStore().findOne({_id:String(group._id)});
      if (saved) return saved.limites;
    }
  }
  return (await Limites.findOne().lean()) || limitesAjustes || {};
}
app.get("/api/group-limits-v1/:id", async (req,res) => {
  try {
    const id = req.params.id;
    if (!/^[a-f0-9]{24}$/i.test(id) || !await Grupo.findById(id).lean()) return res.status(404).json({ok:false,message:"Grupo pa jwenn"});
    const saved = await groupLimitStore().findOne({_id:id});
    const limites = saved ? saved.limites : ((await Limites.findOne().lean()) || limitesAjustes || {});
    res.json({ok:true,limites});
  } catch(e) { res.status(500).json({ok:false,message:"Erreur limites"}); }
});
app.post("/api/group-limits-v1/:id", async (req,res) => {
  try {
    const id = req.params.id;
    if (!/^[a-f0-9]{24}$/i.test(id) || !await Grupo.findById(id).lean()) return res.status(404).json({ok:false,message:"Grupo pa jwenn"});
    const limites = {};
    for (const k of ["borlette","mariage","loto3","loto4","loto5"]) {
      const n = Number(req.body[k] || 0);
      if (!Number.isFinite(n) || n < 0) return res.status(400).json({ok:false,message:"Limit pa valid"});
      limites[k] = n;
    }
    for (const k of ["limitesPorLoteria","limiteNumeros","bloqueoNumeros"]) {
      if (!Array.isArray(req.body[k])) return res.status(400).json({ok:false,message:"Limit pa valid"});
      limites[k] = req.body[k];
    }
    await groupLimitStore().updateOne({_id:id},{$set:{limites}},{upsert:true});
    res.json({ok:true});
  } catch(e) { res.status(500).json({ok:false,message:"Erreur limites"}); }
});
// NBL_GROUP_LIMITS_V2
async function groupQuotaContext(vendor) {
  const general = (await Limites.findOne().lean()) || limitesAjustes || {};
  const name = vendor && (vendor.zona || vendor.groupe);
  const group = name && await Grupo.findOne({nombre:name}).lean();
  const saved = group && await groupLimitStore().findOne({_id:String(group._id)});
  if (!saved) return {general, ids:null};
  const members = await Vendor.find({$or:[{zona:name},{groupe:name}]}).select("id zona groupe").lean();
  return {general, ids:new Set(members.filter(v => (v.zona || v.groupe) === name).map(v => String(v.id).toUpperCase()))};
}
function groupQuotaGeneral(limits, lot, type, num, matchType) {
  const field = type === "BOR" ? "borlette" : type === "MAR" ? "mariage" : type === "L3" ? "loto3" : type.startsWith("L4") ? "loto4" : type.startsWith("L5") ? "loto5" : "";
  const special = (limits.limiteNumeros || []).find(x => matchType(x.type,type) && String(x.numero || "").trim() === num);
  return special ? Number(special.monto || special.montant || special.limit || special.limite || 0) : limitForLoterie(limits,lot,type,Number(limits[field] || 0));
}
function groupQuotaRemaining(general, group, total, own) {
  const ceiling = general > 0 && group > 0 ? Math.max(general,group) : Infinity;
  return Math.min(ceiling-total, group > 0 ? group-own : Infinity);
}
function limitForLoterie(limites, loterie, type, globalLimit){
  const rows = Array.isArray(limites.limitesPorLoteria)
    ? limites.limitesPorLoteria : [];

  const row = rows.find(x =>
    String(x.loterie || "").trim().toUpperCase() ===
    String(loterie || "").trim().toUpperCase()
  );

  const campo =
    type === "BOR" ? "borlette" :
    type === "MAR" ? "mariage" :
    type === "L3" ? "loto3" :
    String(type).startsWith("L4") ? "loto4" :
    String(type).startsWith("L5") ? "loto5" : "";

  if(!row || !campo ||
     !Object.prototype.hasOwnProperty.call(row, campo)){
    return globalLimit;
  }

  return Number(row[campo]);
}


app.post("/api/check-limit-game", nblDevice.guard(req => req.body.sellerId), async (req, res) => {
  try {
    const sellerId = String(req.body.sellerId || "").trim().toUpperCase();
    const type = normGameType(req.body.type);
    const numero = String(req.body.numero || "").trim();
    const loterie = String(req.body.loterie || "").trim().toUpperCase();
    const montant = Number(req.body.montant || 0);

    const vendor = await Vendor.findOne({ id: sellerId }).lean();
    if (!vendor) return res.json({ ok:false, message:"Vandè pa jwenn" });

    const credit = Number(vendor?.config?.credito || vendor?.credito || 0);

if (credit <= 0) {
  return res.json({
    ok:false,
    message:"OU BLOKE POU BALANS TANPRI RANPLI KONSISYON OU!"
  });
}

    const limites = await effectiveGroupLimits(vendor);
    const quota = await groupQuotaContext(vendor);

    const bloques = Array.isArray(limites.bloqueoNumeros) ? limites.bloqueoNumeros : [];

    const blocked = bloques.some(b => {
      if (typeof b === "string") return b.trim() === numero;
      return String(b.numero || "").trim() === numero &&
        (!b.type || String(b.type).toUpperCase() === type);
    });

    if (blocked) {
      return res.json({ ok:false, message:
  "❌ " + loterie + "\n" +
  type + " " + numero + "\n\n" +
  "Nimewo sa bloke.\n" +
  "Ou pa ka vann jwèt sa."});
    }

    let limit = 0;

    if (type === "BOR") limit = Number(limites.borlette || 0);
    else if (type === "MAR") limit = Number(limites.mariage || 0);
    else if (type === "L3") limit = Number(limites.loto3 || 0);
   else if (type === "L41" || type === "L42" || type === "L43") limit = Number(limites.loto4 || 0);
else if (type === "L51" || type === "L52" || type === "L53") limit = Number(limites.loto5 || 0);

limit = limitForLoterie(limites, loterie, type, limit);

const special = (limites.limiteNumeros || []).find(x =>
  normGameType(x.type) === type &&
  String(x.numero || "").trim() === numero
);

if (special) {
  limit = Number(special.monto || special.montant || special.limit || special.limite || 0);
}

    if (limit <= 0) {
      return res.json({ ok:true });
    }

    const today = nblServerNY().dmy;

const tickets = await Ticket.find({
  status: { $ne:"ANILE" }, dateLabel: today
}).lean();

    let dejaVendu = 0, ownSold = 0;

    tickets.forEach(t => {
      (t.jeux || []).forEach(j => {
        if (
          String(j.type || "").toUpperCase() === type &&
          String(j.numero || "").trim() === numero &&
          String(j.loterie || "").trim().toUpperCase() === loterie
        ) {
          dejaVendu += Number(j.montant || 0);
          if (quota.ids && quota.ids.has(String(t.vendeur).toUpperCase())) ownSold += Number(j.montant || 0);
        }
      });
    });

    const reste = quota.ids ? groupQuotaRemaining(groupQuotaGeneral(quota.general,loterie,type,numero,(a,b)=>normGameType(a)===b),limit,dejaVendu,ownSold) : limit-dejaVendu;

  if (reste <= 0) {
      return res.json({ ok:false, message:
  "❌ " + loterie + "\n" +
  type + " " + numero + "\n\n" +
  "Limit: " + limit.toFixed(2) + "\n" +
  "Deja vann: " + dejaVendu.toFixed(2) + "\n" +
  "Rès disponib: 0.00\n\n" +
  "Limit nimewo sa fini."});
    }
if (montant > reste) {
      return res.json({
        ok:false,
        message:
  "❌ " + loterie + "\n" +
  type + " " + numero + "\n\n" +
  "Limit: " + limit.toFixed(2) + "\n" +
  "Deja vann: " + dejaVendu.toFixed(2) + "\n" +
  "Rès disponib: " + reste.toFixed(2) + "\n\n" +
  "Ou te mande: " + montant.toFixed(2) + "\n" +
  "Ou ka vann sèlman: " + reste.toFixed(2)
      });
    }

    res.json({ ok:true });

  } catch (err) {
    console.error("CHECK LIMIT ERROR:", err);
    res.json({ ok:false, message:"Erreur limit" });
  }
});

let limitesAjustes = {
  borlette: 0,
  mariage: 0,
  loto3: 0,
  loto4: 0,
  loto5: 0,
  limitesPorLoteria: [],
  limiteNumeros: [],
  bloqueoNumeros: []
};

async function loadLimites(){
  try{

    const saved = await Limites.findOne().lean();

    if(saved){
      limitesAjustes = {
        borlette: Number(saved.borlette || 0),
        mariage: Number(saved.mariage || 0),
        loto3: Number(saved.loto3 || 0),
        loto4: Number(saved.loto4 || 0),
        loto5: Number(saved.loto5 || 0),

                limitesPorLoteria: Array.isArray(saved.limitesPorLoteria)
          ? saved.limitesPorLoteria : [],

        limiteNumeros: Array.isArray(saved.limiteNumeros)
          ? saved.limiteNumeros
          : [],

        bloqueoNumeros: Array.isArray(saved.bloqueoNumeros)
          ? saved.bloqueoNumeros
          : []
      };
    }

  }catch(err){
    console.error("LOAD LIMITES ERROR:", err);
  }
}

app.post("/api/limites-ajustes", async (req,res)=>{
  try{

  limitesAjustes = {
  borlette: Number(req.body.borlette || 0),
  mariage: Number(req.body.mariage || 0),
  loto3: Number(req.body.loto3 || 0),
  loto4: Number(req.body.loto4 || 0),
  loto5: Number(req.body.loto5 || 0),

    limitesPorLoteria: Array.isArray(req.body.limitesPorLoteria)
    ? req.body.limitesPorLoteria : [],

  limiteNumeros: Array.isArray(req.body.limiteNumeros)
    ? req.body.limiteNumeros
    : [],

  bloqueoNumeros: Array.isArray(req.body.bloqueoNumeros)
    ? req.body.bloqueoNumeros
    : []
};

await Limites.findOneAndUpdate(
  {},
  limitesAjustes,
  {
    upsert:true,
    new:true
  }
);


    res.json({
      ok:true
    });

  }catch(err){

    console.error("LIMITES ERROR:", err);

    res.json({
      ok:false,
      message:"Erreur serveur"
    });

  }
});

app.get("/api/limites-ajustes", async (req,res)=>{
  try{
    let data = await Limites.findOne().lean();

    if(!data){
      data = {
        borlette:0,
        mariage:0,
        loto3:0,
        loto4:0,
        loto5:0,
        limitesPorLoteria: [],
        limiteNumeros:[],
        bloqueoNumeros:[]
      };
    }

    limitesAjustes = data;
    res.json({ ok:true, limites:data });

  }catch(err){
    res.json({ ok:false, message:"Erreur load limites" });
  }
});

// GET tickets pa vendeur
app.get("/api/vendor/:id/tickets", nblDevice.guard(req => req.params.id), async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");

    const sellerId = String(req.params.id || "").trim().toUpperCase();
    const selectedDate = String(req.query.date || "").trim();

    function isoToDMY(v){
      const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if(m) return m[3] + "/" + m[2] + "/" + m[1];
      return v;
    }

    const q = { vendeur: sellerId };

    if(selectedDate){
      q.dateLabel = isoToDMY(selectedDate);
    } else {
      q.dateLabel = nblServerNY().dmy;
    }

    const tickets = await Ticket.aggregate([
      { $match: q },
      { $sort: { _id: -1 } },
      {
        $project: {
          id: 1,
          ticketId: 1,
          serial: 1,
          vendeur: 1,
          vendeurNom: 1,
          createdAt: 1,
          createdAtLabel: 1,
          dateLabel: 1,
          timeLabel: 1,
          status: 1,
          premio: 1,
          total: 1,
          jeux: 1
        }
      }
    ]);

    const vendor = await Vendor.findOne({ id: sellerId }).lean();
    for (const ticket of tickets) {
      const rates = nblCommissionAt(vendor, ticket.createdAt);
      ticket.nblCommissionRate = Number(rates?.comision?.general || 0);
    }
    res.json(tickets);
  } catch (err) {
    console.error("GET TICKETS ERROR:", err);
    res.status(500).json([]);
  }
});


app.get("/api/vendor/:id/rapport", nblDevice.guard(req => req.params.id), async (req, res) => {
  try {
    const sellerId = String(req.params.id || "").trim().toUpperCase();
    const start = String(req.query.start || "").trim();
    const end = String(req.query.end || start || "").trim();

    function isoToKey(v){
      if(/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
      return nblServerNY().iso;
    }

    const startKey = isoToKey(start);
    const endKey = isoToKey(end);

    const vendor = await Vendor.findOne({ id: sellerId }).lean();
    const rateOf = v => Number(v?.comision?.general || 0);
    const rate = rateOf(vendor);
    const ticketRate = nblCommissionMongo(vendor, rateOf);

    const rows = await Ticket.aggregate([
      { $match: { vendeur: sellerId } },
      {
        $addFields: {
          dayKey: {
            $concat: [
              { $substr: ["$dateLabel", 6, 4] }, "-",
              { $substr: ["$dateLabel", 3, 2] }, "-",
              { $substr: ["$dateLabel", 0, 2] }
            ]
          },
          st: { $toUpper: "$status" }
        }
      },
      { $match: { dayKey: { $gte: startKey, $lte: endKey } } },
      {
        $facet: {
          total: [
            {
              $group: {
                _id: null,
                commission: {
                  $sum: { $cond: [{ $ne: ["$st", "ANILE"] },
                    { $divide: [{ $multiply: ["$total", ticketRate] }, 100] }, 0] }
                },
                vente: { $sum: { $cond: [{ $ne: ["$st", "ANILE"] }, "$total", 0] } },
                prime: { $sum: { $cond: [{ $eq: ["$st", "GANYE"] }, "$premio", 0] } }
              }
            }
          ],
          byDay: [
            {
              $group: {
                _id: "$dateLabel",
                dayKey: { $first: "$dayKey" },
                vente: { $sum: { $cond: [{ $ne: ["$st", "ANILE"] }, "$total", 0] } },
                prime: { $sum: { $cond: [{ $eq: ["$st", "GANYE"] }, "$premio", 0] } }
              }
            },
            { $sort: { dayKey: 1 } }
          ],
          byLoterie: [
            { $unwind: "$jeux" },
            {
              $group: {
                _id: "$jeux.loterie",
                vente: { $sum: { $cond: [{ $ne: ["$st", "ANILE"] }, "$jeux.montant", 0] } },
                prime: { $sum: { $cond: [{ $eq: ["$st", "GANYE"] }, { $ifNull: ["$jeux.gain", 0] }, 0] } }
              }
            },
            { $sort: { _id: 1 } }
          ]
        }
      }
    ]);

    const total = rows[0]?.total?.[0] || {};
    const vente = Number(total.vente || 0);
    const prime = Number(total.prime || 0);
    const commission = Number(total.commission || 0);
    const resultat = vente - prime - commission;

    res.json({
      vente,
      prime,
      commission,
      resultat,
      rate,
      byDay: rows[0]?.byDay || [],
      byLoterie: rows[0]?.byLoterie || []
    });

  } catch (err) {
    console.error("VENDOR RAPPORT ERROR:", err);
    res.status(500).json({ vente:0, prime:0, commission:0, resultat:0, byDay:[], byLoterie:[] });
  }
});


app.get("/check-tickets", async (req, res) => {
  try {
    const tickets = await Ticket.find({
      status: { $ne: "ANILE" }
    });

    let checked = 0;

    for (let ticket of tickets) {
      let hasResult = false;
      let isWinner = false;
      let totalPremio = 0;

      for (let jeu of ticket.jeux || []) {
        jeu.gain = 0;

        const lot = String(jeu.loterie || "").trim().toUpperCase();
        const date = String(ticket.dateLabel || "").trim();

        const tirage = await Sorteo.findOne({
          date: date,
          loteria: {
            $regex: "^" + lot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$",
            $options: "i"
          }
        }).lean();

        if (!tirage) continue;

        const r1 = String(tirage.r1 || "").trim();
        const r2 = String(tirage.r2 || "").trim();
        const r3 = String(tirage.r3 || "").trim();
        const r4 = String(tirage.r4 || "").trim();

        if (!r1 && !r2 && !r3 && !r4) continue;

        hasResult = true;

        const won = isWinningGame(jeu, tirage);

        if (won) {
          isWinner = true;
          const gain = Number(jeu.montant || 0);
          jeu.gain = gain;
          totalPremio += gain;
        }
      }

ticket.jeux = (ticket.jeux || []).map(j => ({ ...j, gain: 0 }));

for (let jeu of ticket.jeux || []) {
  if (isWinningGame(jeu, tirage)) {
    const gain = Number(jeu.montant || 0);

    jeu.gain = gain;
    isWinner = true;
    totalPremio += gain;
  }
}

ticket.markModified("jeux");

      ticket.status = !hasResult ? "ANATAN" : (isWinner ? "GANYE" : "PEDI");
      ticket.premio = isWinner ? totalPremio : 0;
      ticket.updatedAt = new Date();

      ticket.markModified("jeux");
      await ticket.save();
      checked++;
    }

    res.json({
      ok: true,
      message: "Tickets vérifiés",
      checked
    });

  } catch (err) {
    console.error("CHECK TICKETS ERROR:", err);
    res.status(500).json({
      ok: false,
      message: "Erreur check tickets",
      error: err.message
    });
  }
});


function pad2(v){
  const s = String(v || "").trim();
  if (/^\d$/.test(s)) return "0" + s;
  return s;
}

function isWinningGame(j, result){
  const type = String(j.type || "").trim().toUpperCase();
  const played = String(j.numero || "").trim();

  const r1 = String(result.r1 || "").trim();
  const r2 = pad2(result.r2);
  const r3 = pad2(result.r3);
  const r4 = pad2(result.r4);

  // BOR
  if(type === "BOR"){
    return [r2, r3, r4].includes(pad2(played));
  }

  // L3
  if(type === "L3"){
    return played === (r1 + r2 + r3);
  }

  // MAR
  if(type === "MAR"){
  return [
    r2 + "*" + r3, r3 + "*" + r2,
    r2 + "*" + r4, r4 + "*" + r2,
    r3 + "*" + r4, r4 + "*" + r3
  ].includes(played);
}

  return false;
}

function normGameType(v){
  const s = String(v || "").trim().toUpperCase();

  if (s === "BORLETTE" || s === "BOR") return "BOR";
  if (s === "MARIAGE" || s === "MAR") return "MAR";

  if (s === "LOTO 3" || s === "L3") return "L3";

  if (s === "L41") return "L41";
  if (s === "L42") return "L42";
  if (s === "L43") return "L43";

  if (s === "L51") return "L51";
  if (s === "L52") return "L52";
  if (s === "L53") return "L53";

  if (s === "LOTO 4" || s === "L4") return "L41";
  if (s === "LOTO 5" || s === "L5") return "L51";

  return s;
}

function sameLimitGameType(ruleType, gameType) {
  const rule = normGameType(ruleType);
  const game = normGameType(gameType);

  // Tout opsyon Loto 4 konsidere ansanm
  if (
    String(rule).startsWith("L4") &&
    String(game).startsWith("L4")
  ) {
    return true;
  }

  // Tout opsyon Loto 5 konsidere ansanm
  if (
    String(rule).startsWith("L5") &&
    String(game).startsWith("L5")
  ) {
    return true;
  }

  // BOR, MAR, L3 ak lòt yo rete egzakteman menm jan
  return rule === game;
}

function getFreeMariageCount(total){
  total = Number(total || 0);

  if(total < 50) return 0;

  return Math.min(
    5,
    Math.floor(total / 50)
  );
}

function randomFreeMariage(){
  const a = String(Math.floor(Math.random() * 100)).padStart(2, "0");

  let b = String(Math.floor(Math.random() * 100)).padStart(2, "0");

  while(b === a){
    b = String(Math.floor(Math.random() * 100)).padStart(2, "0");
  }

  return a + "x" + b;
}

function buildFreeMariagesForTicket(tirages, jeux, appConfig, vendor){

  const mg = appConfig.mariageGratis || {};
  const cfg = vendor?.config || {};

  const vendorBonus =
    vendor &&
    (
      vendor.bono === true ||
      vendor.bonus === true ||
      vendor.activarBono === true ||
      String(vendor.bono) === "true" ||
      String(vendor.bonus) === "true" ||
      String(vendor.activarBono) === "true" ||
      cfg.activarBono === true ||
      String(cfg.activarBono) === "true"
    );

  if(!mg.enabled || !vendorBonus){
    return [];
  }

  const totalsByLoterie = {};

  (jeux || []).forEach(j => {
    if(j.gratis === true || j.free === true) return;

    const loterieName =
      String(j.loterie || j.loteria || "")
        .trim()
        .toUpperCase();

    if(!loterieName) return;

    totalsByLoterie[loterieName] =
      (totalsByLoterie[loterieName] || 0) +
      Number(j.montant || 0);
  });

  const gratuits = [];

  // Yon mariage gratis pou chak tranch konplè, pa tiraj
  const offer = appConfig.mariageGratisOffer;
  const stepped = offer && Number.isSafeInteger(offer.step) && offer.step >= 1 &&
    Number.isSafeInteger(offer.limit) && offer.limit === offer.step * offer.count;
  const legacyFixed = offer && Number.isSafeInteger(offer.threshold) && offer.threshold >= 1;
  if ((stepped || legacyFixed) &&
      Number.isSafeInteger(offer.count) && offer.count >= 1 && offer.count <= 1000) {
    const paidByDraw = new Map();
    for (const j of (jeux || [])) {
      if (j.gratis === true || j.free === true) continue;
      const name = String(j.loterie || "").trim().toUpperCase();
      const montant = Number(j.montant || 0);
      if (!name || !normGameType(j.type) || !String(j.numero || "").trim() ||
          !Number.isFinite(montant) || montant <= 0) continue;
      paidByDraw.set(name, (paidByDraw.get(name) || 0) + montant);
    }

    for (const [name, paid] of paidByDraw) {
      if (!Number.isFinite(paid)) continue;
      const count = stepped
        ? Math.min(offer.count, Math.floor(paid / offer.step))
        : (paid >= offer.threshold ? offer.count : 0);
      for (let i = 0; i < count; i++) {
        addFreeMariage(name);
      }
    }
    return gratuits;
  }

  function addFreeMariage(loterieName) {
    gratuits.push({
      type: "MAR",
      numero: randomFreeMariage(),
      montant: 0,
      gratis: true,
      free: true,
      payoutGratis: Number(mg.payout || 1000),
      loterie: loterieName,
      loteria: loterieName
    });
  }

  Object.keys(totalsByLoterie).forEach(loterieName => {

    const count =
      getFreeMariageCount(totalsByLoterie[loterieName]);

    for(let i = 0; i < count; i++){

      addFreeMariage(loterieName);

    }

  });

  return gratuits;
}


app.post("/api/tickets", nblDevice.guard(req => req.body.sellerId), async (req, res) => {
  try {
    const sellerId = String(req.body.sellerId || "").trim().toUpperCase();
    const sellerName = String(req.body.sellerName || sellerId || "VENDEUR");

    const jeux = Array.isArray(req.body.jeux) ? req.body.jeux : [];
    const channel = String(req.body.channel || "MANUEL").trim().toUpperCase();

const clientCreatedAt = String(req.body.clientCreatedAt || "");

/*
  Dat ak lè kliyan an pa dwe sèvi pou anrejistre tikè.
  Se server la sèlman ki kontwole dat ak lè tikè yo.
*/

    const clientRequestId = String(req.body.clientRequestId || "").trim();

if (clientRequestId) {
  const oldTicket = await Ticket.findOne({
    clientRequestId: clientRequestId,
    vendeur: sellerId
  }).lean();

  if (oldTicket) {
    return res.json({
      ok: true,
      duplicate: true,
      ticket: oldTicket
    });
  }
}

    if (!sellerId) {
      return res.status(400).json({ ok: false, message: "sellerId obligatoire" });
    }

    if (!jeux.length) {
      return res.status(400).json({ ok: false, message: "Pa gen jwèt" });
    }

    const globalConfig =
  await AppConfig.findOne({ key: "main" })
    .select("ventasGlobalEnabled")
    .lean();

if (
  globalConfig &&
  globalConfig.ventasGlobalEnabled === false
) {
  return res.status(403).json({
    ok: false,
    message: "SISTÈM VANT LAN DEZAKTIVE"
  });
}

  const safeJeux = jeux.map(j => ({
  type: normGameType(j.type),
  numero: String(j.numero || "").trim(),
  loterie: String(j.loterie || "").trim().toUpperCase(),
  montant: Number(j.montant || 0)
})).filter(j => j.type && j.numero && j.loterie && j.montant > 0);

    if (!safeJeux.length) {
      return res.status(400).json({ ok: false, message: "Jwèt yo pa valid" });
    }

const quotaVendor = await Vendor.findOne({id:sellerId}).lean();
const limites = await effectiveGroupLimits(quotaVendor);
const quota = await groupQuotaContext(quotaVendor);
const bloques = Array.isArray(limites.bloqueoNumeros)
  ? limites.bloqueoNumeros
  : [];

const now = new Date();

const todayLabel = now.toLocaleDateString("fr-FR", {
  timeZone: "America/New_York"
});

const lotNamesLimit = [...new Set(
  safeJeux.map(j => String(j.loterie || "").trim().toUpperCase())
)];

const numNamesLimit = [...new Set(
  safeJeux.map(j => String(j.numero || "").trim())
)];

const oldTicketsLimit = await Ticket.find({
  status: { $ne: "ANILE" },
  dateLabel: todayLabel,
  "jeux.loterie": { $in: lotNamesLimit },
  "jeux.numero": { $in: numNamesLimit }
}).select("jeux vendeur").lean();

const dejaMap = {}, ownMap = {};

oldTicketsLimit.forEach(t => {
  (t.jeux || []).forEach(old => {
    const typeOld = normGameType(old.type);
    const numOld = String(old.numero || "").trim();
    const lotOld = String(old.loterie || "").trim().toUpperCase();

    const key = typeOld + "|" + numOld + "|" + lotOld;

    dejaMap[key] = (dejaMap[key] || 0) + Number(old.montant || 0);
    if (quota.ids && quota.ids.has(String(t.vendeur).toUpperCase())) ownMap[key] = (ownMap[key] || 0) + Number(old.montant || 0);
  });
});

const currentMap = {};

for (const j of safeJeux) {
  const type = normGameType(j.type);
  const num = String(j.numero || "").trim();
  const lot = String(j.loterie || "").trim().toUpperCase();

  const blocked = bloques.some(b => {
    if (typeof b === "string") return b.trim() === num;

    return String(b.numero || "").trim() === num &&
      (!b.type || sameLimitGameType(b.type, type));
  });

  if (blocked) {
    return res.status(403).json({
      ok:false,
      message:
        "❌ " + lot + "\n" +
        type + " " + num + "\n\n" +
        "Nimewo sa bloke.\n" +
        "Ou pa ka vann jwèt sa."
    });
  }

  let limit = 0;

  if (type === "BOR") limit = Number(limites.borlette || 0);
  else if (type === "MAR") limit = Number(limites.mariage || 0);
  else if (type === "L3") limit = Number(limites.loto3 || 0);
  else if (type === "L41" || type === "L42" || type === "L43") limit = Number(limites.loto4 || 0);
  else if (type === "L51" || type === "L52" || type === "L53") limit = Number(limites.loto5 || 0);

  limit = limitForLoterie(limites, lot, type, limit);

  const special = (limites.limiteNumeros || []).find(x =>
    sameLimitGameType(x.type, type) &&
    String(x.numero || "").trim() === num
  );

  if (special) {
    limit = Number(special.monto || special.montant || special.limit || special.limite || 0);
  }

  if (limit > 0) {
    const key = type + "|" + num + "|" + lot;

    currentMap[key] = (currentMap[key] || 0) + Number(j.montant || 0);

    const dejaVendu = Number(dejaMap[key] || 0);
    const reste = quota.ids ? groupQuotaRemaining(groupQuotaGeneral(quota.general,lot,type,num,sameLimitGameType),limit,dejaVendu,Number(ownMap[key] || 0)) : limit-dejaVendu;

    if (reste <= 0) {
      return res.json({
        ok:false,
        message:
          "❌ " + lot + "\n" +
          type + " " + num + "\n\n" +
          "Limit: " + limit.toFixed(2) + "\n" +
          "Deja vann: " + dejaVendu.toFixed(2) + "\n" +
          "Rès disponib: 0.00\n\n" +
          "Limit nimewo sa fini."
      });
    }

    if (currentMap[key] > reste) {
      return res.json({
        ok:false,
        message:
          "❌ " + lot + "\n" +
          type + " " + num + "\n\n" +
          "Limit: " + limit.toFixed(2) + "\n" +
          "Deja vann: " + dejaVendu.toFixed(2) + "\n" +
          "Rès disponib: " + reste.toFixed(2) + "\n\n" +
          "Ou te mande: " + currentMap[key].toFixed(2) + "\n" +
          "Ou ka vann sèlman: " + reste.toFixed(2)
      });
    }
  }
}
    const vendor = await Vendor.findOne({ id: sellerId }).lean();

if (!vendor) {
  return res.status(404).json({ ok:false, message:"Vandè pa jwenn" });
}

if (String(vendor.estatus || "").trim().toLowerCase() === "bloqueado") {
  return res.status(403).json({
    ok: false,
    message: "Vandè sa bloke"
  });
}

const conns = Array.isArray(vendor.conexiones) ? vendor.conexiones : [];
const hasBlockedConnection = conns.some(c => c && c.st === false);

if (hasBlockedConnection) {
  return res.status(403).json({
    ok: false,
    message: "Vandè sa bloke"
  });
}


const credit = Number(vendor?.config?.credito || vendor?.credito || 0);

if (credit <= 0) {
  return res.status(403).json({
    ok:false,
    message:"OU BLOKE POU BALANS TANPRI RANPLI KONSISYON OU!"
  });
}

const totalTicket = safeJeux.reduce(
  (s, j) => s + Number(j.montant || 0),
  0
);

function gameKey(j){
  return [
    normGameType(j.type),
    String(j.numero || "").trim(),
    String(j.loterie || "").trim().toUpperCase(),
    Number(j.montant || 0)
  ].join("|");
}

const newSignature = safeJeux
  .map(gameKey)
  .sort()
  .join("||");

const recentTickets = await Ticket.find({
  vendeur: sellerId,
  dateLabel: todayLabel,
  total: totalTicket,
  status: { $ne: "ANILE" },
  createdAt: { $gte: new Date(Date.now() - 3 * 60 * 1000) }
})
.select("id ticketId serial vendeur vendeurNom createdAt createdAtLabel dateLabel timeLabel status premio total jeux")
.lean();

const sameRecentTicket = recentTickets.find(function(t){
  const oldSignature = (t.jeux || [])
    .filter(function(j){ return Number(j.montant || 0) > 0; })
    .map(gameKey)
    .sort()
    .join("||");

  return oldSignature === newSignature;
});

if (!clientRequestId && sameRecentTicket) {
  return res.json({
    ok: true,
    duplicate: true,
    ticket: sameRecentTicket
  });
}

function parseMoney(v){
  const n = Number(String(v || 0).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

function todayISO(){
  return nblServerNY().iso;
}

const selectedDateCredit = todayISO();

const ticketAggCredit = await Ticket.aggregate([
  {
    $project: {
      vendeur: 1,
      status: 1,
      total: 1,
      premio: 1,
      createdAt: 1,
      isoDate: {
        $concat: [
          { $substr: ["$dateLabel", 6, 4] },
          "-",
          { $substr: ["$dateLabel", 3, 2] },
          "-",
          { $substr: ["$dateLabel", 0, 2] }
        ]
      }
    }
  },
  {
    $match: {
      vendeur: sellerId,
      isoDate: { $lte: selectedDateCredit },
      status: { $ne: "ANILE" }
    }
  },
  {
    $group: {
      _id: null,
      balanceTickets: {
        $sum: {
          $subtract: [
            {
              $subtract: [
                { $toDouble: "$total" },
                {
                  $multiply: [
                    { $toDouble: "$total" },
                    nblCommissionMongo(vendor, v => Number(v?.comision?.general || v?.comisionGeneral || 0) / 100)
                  ]
                }
              ]
            },
            {
              $cond: [
                { $eq: [{ $toUpper: "$status" }, "GANYE"] },
                { $toDouble: "$premio" },
                0
              ]
            }
          ]
        }
      }
    }
  }
]);

const currentBalance =
  parseMoney(vendor.balance) +
  Number(ticketAggCredit[0]?.balanceTickets || 0);

if (credit > 0 && (currentBalance + totalTicket) > credit) {
  return res.status(403).json({
    ok:false,
    message:"OU PA GEN KREDI"
  });
}

const grupo = await Grupo.findOne({
  nombre: vendor.zona || vendor.groupe
}).lean();

if (grupo && grupo.estatus === "Bloqueado") {
  return res.status(403).json({
    ok:false,
    message:"Grupo sa bloke. Ou pa ka fè tikè."
  });
}


function getLimit(limites, type){
  if (type === "BOR") return Number(limites.borlette || limites.bor || limites.BOR || 0);

  if (type === "MAR") return Number(limites.mariage || limites.mar || limites.MAR || 0);

  if (type === "L3") return Number(limites.loto3 || limites.l3 || limites.L3 || 0);

  if (type === "L41" || type === "L42" || type === "L43") {
    return Number(limites.loto4 || limites.l4 || limites.L4 || 0);
  }

  if (type === "L51" || type === "L52" || type === "L53") {
    return Number(limites.loto5 || limites.l5 || limites.L5 || 0);
  }

  return 0;
}

const vendorLimites =
  vendor.limites ||
  vendor.limits ||
  {};

  const vendorSpecialNumberLimits =
  Array.isArray(vendorLimites.limitarNumeros)
    ? vendorLimites.limitarNumeros
    : [];

const vendorBlockedNumbers =
  Array.isArray(vendorLimites.bloqueoNumeros)
    ? vendorLimites.bloqueoNumeros
    : [];

function normalizeLimitNumber(value, type) {
  let numero = String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");

  /*
    Pou Mariage:
    23*25 ak 25*23 dwe konsidere kòm menm mariage la.
  */
  if (normGameType(type) === "MAR") {
    const parts = numero
      .replace(/[X×]/g, "*")
      .split("*")
      .filter(Boolean);

    if (parts.length === 2) {
      const a = parts[0].padStart(2, "0");
      const b = parts[1].padStart(2, "0");

      return [a, b]
        .sort(function(x, y) {
          return Number(x) - Number(y);
        })
        .join("*");
    }
  }

  return numero;
}

/*
  Kalkile kantite vandè a deja vann jodi a,
  separe pa LOTRI + TIP JWÈT + NIMEWO.
*/
const oldTotals = await Ticket.aggregate([
  {
    $match: {
      vendeur: sellerId,
      dateLabel: todayLabel,
      status: { $ne: "ANILE" }
    }
  },
  {
    $unwind: "$jeux"
  },
  {
    $project: {
      type: {
        $toUpper: {
          $trim: {
            input: {
              $ifNull: ["$jeux.type", ""]
            }
          }
        }
      },

      loterie: {
        $toUpper: {
          $trim: {
            input: {
              $ifNull: ["$jeux.loterie", ""]
            }
          }
        }
      },

      numero: {
        $toUpper: {
          $trim: {
            input: {
              $ifNull: ["$jeux.numero", ""]
            }
          }
        }
      },

      montant: {
        $convert: {
          input: "$jeux.montant",
          to: "double",
          onError: 0,
          onNull: 0
        }
      }
    }
  },
  {
    $group: {
      _id: {
        type: "$type",
        loterie: "$loterie",
        numero: "$numero"
      },

      total: {
        $sum: "$montant"
      }
    }
  }
]);

const dejaVannPaJeu = {};

oldTotals.forEach(function(row) {
  const type = normGameType(
    row &&
    row._id &&
    row._id.type
  );

  const loterie = String(
    row &&
    row._id &&
    row._id.loterie ||
    ""
  )
    .trim()
    .toUpperCase();

 const numero = normalizeLimitNumber(
  row &&
  row._id &&
  row._id.numero,
  type
);

  const key =
    loterie + "|" +
    type + "|" +
    numero;

  dejaVannPaJeu[key] =
    Number(dejaVannPaJeu[key] || 0) +
    Number(row.total || 0);
});

/*
  Kalkile kantite chak nimewo ki nan nouvo tikè a.
*/
const nouvoMontanPaJeu = {};

safeJeux.forEach(function(game) {
  const type =
    normGameType(game.type);

  const loterie =
    String(game.loterie || "")
      .trim()
      .toUpperCase();

  const numero =
  normalizeLimitNumber(game.numero, type);

  const key =
    loterie + "|" +
    type + "|" +
    numero;

  if (!nouvoMontanPaJeu[key]) {
    nouvoMontanPaJeu[key] = {
      type: type,
      loterie: loterie,
      numero: numero,
      montant: 0
    };
  }

  nouvoMontanPaJeu[key].montant +=
    Number(game.montant || 0);
});

/*
  Verifye limit la separeman pou chak:
  LOTRI + TIP JWÈT + NIMEWO.
*/
for (const key of Object.keys(nouvoMontanPaJeu)) {
  const row =
    nouvoMontanPaJeu[key];

  let vendorLimit = limitForLoterie(vendorLimites, row.loterie, row.type, getLimit(vendorLimites, row.type));

    const normalizedNumero =
  normalizeLimitNumber(row.numero, row.type);

/* Blokaj nimewo pou vandè sa sèlman */
const isBlockedForVendor =
  vendorBlockedNumbers.some(function(item){

    if(typeof item === "string"){
      return normalizeLimitNumber(item, row.type) ===
        normalizedNumero;
    }

    return (
      sameLimitGameType(item.type, row.type) &&
      normalizeLimitNumber(
        item.numero,
        item.type || row.type
      ) === normalizedNumero
    );
  });

if(isBlockedForVendor){
  return res.status(403).json({
    ok: false,
    message:
      "❌ " + row.loterie + "\n" +
      row.type + " " + normalizedNumero + "\n\n" +
      "Nimewo sa bloke pou vandè sa."
  });
}

/* Limit nòmal vandè a */

  getLimit(vendorLimites, row.type);

/* Limit espesyal nimewo sa pou vandè sa */
const specialRule =
  vendorSpecialNumberLimits.find(function(item){

    return (
      sameLimitGameType(item.type, row.type) &&
      normalizeLimitNumber(
        item.numero,
        item.type || row.type
      ) === normalizedNumero
    );
  });

if(specialRule){
  vendorLimit = Number(
    specialRule.monto ||
    specialRule.montant ||
    specialRule.limit ||
    specialRule.limite ||
    0
  );
}

  if (vendorLimit <= 0) {
    continue;
  }

  const dejaVann =
    Number(dejaVannPaJeu[key] || 0);

  const nouvoMontan =
    Number(row.montant || 0);

  const totalApreTikè =
    dejaVann + nouvoMontan;

  const reste =
    vendorLimit - dejaVann;

  if (totalApreTikè > vendorLimit) {
    return res.status(403).json({
      ok: false,

      message:
        row.loterie + "\n" +
        row.type + " " + row.numero + "\n" +
        "Limit vandè a se " +
        vendorLimit.toFixed(2) + "\n" +

        "Deja vann: " +
        dejaVann.toFixed(2) + "\n" +

        "Rès disponib: " +
        Math.max(0, reste).toFixed(2) + "\n" +

        "Nouvo montan: " +
        nouvoMontan.toFixed(2)
    });
  }
}

/* =========================================================
   EGZIJE BOR POU MAR / L3 / L4 / L5

   Règ:
   - Dwe gen omwen yon BOR nan menm lotri a.
   - Chak MAR oswa Loto separeman pa ka depase
     pi gwo montan BOR ki nan menm lotri a.
========================================================= */

const controleBorPaLoterie = {};

safeJeux.forEach(function(game){

  const type = normGameType(game.type);

  const loterie = String(
    game.loterie ||
    game.loteria ||
    game.lottery ||
    game.tirage ||
    game.sorteo ||
    ""
  )
  .trim()
  .toUpperCase();

  const montant = Number(game.montant || 0);

  if(!controleBorPaLoterie[loterie]){
    controleBorPaLoterie[loterie] = {
      plusGwoBor: 0,
      jeuxSpeciaux: []
    };
  }

  /*
    Kenbe pi gwo montan BOR la
    pou lotri sa a.
  */
  if(type === "BOR"){

    if(montant > controleBorPaLoterie[loterie].plusGwoBor){
      controleBorPaLoterie[loterie].plusGwoBor = montant;
    }

    return;
  }

  /*
    Mete chak Mariage/Loto apa nan lis la.
    Nou pap ajoute montan yo ansanm.
  */
  if(
    type === "MAR" ||
    type === "L3" ||
    String(type).startsWith("L4") ||
    String(type).startsWith("L5")
  ){
    controleBorPaLoterie[loterie].jeuxSpeciaux.push({
      type: type,
      numero: String(game.numero || ""),
      montant: montant
    });
  }
});


for(const loterie of Object.keys(controleBorPaLoterie)){

  const data = controleBorPaLoterie[loterie];

  const plusGwoBor =
    Number(data.plusGwoBor || 0);

  const jeuxSpeciaux =
    Array.isArray(data.jeuxSpeciaux)
      ? data.jeuxSpeciaux
      : [];

  /*
    Gen Mariage/Loto, men pa gen okenn BOR.
  */
  if(jeuxSpeciaux.length > 0 && plusGwoBor <= 0){

    return res.status(403).json({
      ok: false,
      message:
        "❌ " + (loterie || "LOTERIA") + "\n\n" +
        "Ou pa ka vann Mariage oswa Loto san Borlette " +
        "nan menm lotri a."
    });
  }

  /*
    Verifye chak Mariage/Loto separeman.
  */
  for(const jeu of jeuxSpeciaux){

    const montantJeu =
      Number(jeu.montant || 0);

    if(montantJeu > plusGwoBor){

      return res.status(403).json({
        ok: false,
        message:
          "❌ " + (loterie || "LOTERIA") + "\n\n" +

          jeu.type + " " +
          jeu.numero + ": " +
          montantJeu.toFixed(2) + "\n" +

          "Pi gwo Borlette: " +
          plusGwoBor.toFixed(2) + "\n\n" +

          "Montan Mariage oswa Loto a pa ka depase " +
          "pi gwo montan Borlette la."
      });
    }
  }
}

const lotNames = [...new Set(safeJeux.map(j => String(j.loterie || "").trim().toUpperCase()))];

const lotRows = await Loteria.find({
  name: { $in: lotNames }
}).lean();

const lotMap = {};
lotRows.forEach(l => {
  lotMap[String(l.name || "").trim().toUpperCase()] = l;
});

function minutesFromTimeServer(t){
  const p = String(t || "00:00").split(":");
  return (Number(p[0] || 0) * 60) + Number(p[1] || 0);
}

function isLoteriaOpenServer(l){
  if(!l) return true;

  if(String(l.estatus || "Activo").toLowerCase() !== "activo"){
    return false;
  }

  const clock = nblServerNY();
  const closeTime = (l.closeDays && l.closeDays[clock.day]) || l.closeTime;
  const nowM = clock.minutes;
  const openM = minutesFromTimeServer(l.openTime || "00:00");
  const closeM = minutesFromTimeServer(closeTime || "23:59");

  if(openM <= closeM){
    return nowM >= openM && nowM < closeM;
  }

  return nowM >= openM || nowM < closeM;
}

for(const j of safeJeux){
  const lotKey = String(j.loterie || "").trim().toUpperCase();
  const lot = lotMap[lotKey];

  if(!isLoteriaOpenServer(lot)){
    return res.status(403).json({
      ok:false,
      message:"Lotri sa fèmen: " + lotKey
    });
  }
}

    

    const total = safeJeux.reduce((sum, j) => sum + Number(j.montant || 0), 0);
    const tirages = [...new Set(
      safeJeux.map(j => String(j.loterie || "").trim().toUpperCase())
    )];

    const ticketId =
      "T" + Date.now().toString() +
      Math.random().toString(36).substring(2, 8).toUpperCase();

      const appConfig =
  await AppConfig.findOne({ key:"main" }).lean()
  || {};

const freeMariages =
  buildFreeMariagesForTicket(
  tirages,
  jeux,
  appConfig,
  vendor
)

const finalJeux = jeux
  .filter(j =>
    !(j.gratis === true || j.free === true)
  )

    const ticket = await Ticket.create({
      id: ticketId,
      ticketId: ticketId,
      serial: ticketId,

      clientRequestId: clientRequestId || undefined,

      vendeur: sellerId,
      vendeurNom: sellerName,
      vendeurConfig: vendor.config || {},

     createdAt: now,

createdAtLabel: now.toLocaleString("fr-FR", {
  timeZone: "America/New_York"
}),

dateLabel: now.toLocaleDateString("fr-FR", {
  timeZone: "America/New_York"
}),

timeLabel: now.toLocaleTimeString("fr-FR", {
  timeZone: "America/New_York",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit"
}),

      // ✅ Tikè toujou ANATAN lè li fèt
      status: "ANATAN",
      premio: 0,

      channel,
      total,
      tirages,
      jeux: finalJeux
    });

    const obj = ticket.toObject();

    return res.json({
      ok: true,
      ticket: {
        ...obj,
        id: ticketId,
        ticketId: ticketId,
        serial: ticketId
      }
    });

  } catch (err) {
    console.error("❌ SAVE TICKET ERROR:", err);

    return res.status(500).json({
      ok: false,
      message: "Erreur serveur",
      error: err.message
    });
  }
});

app.get("/api/vendor/sorteos", async (req, res) => {
  try {
    function toFRDate(value) {
      if (!value) return "";
      const s = String(value).trim();

      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const p = s.split("-");
        return p[2] + "/" + p[1] + "/" + p[0];
      }

      return s;
    }

    const date = toFRDate(String(req.query.date || "").trim());

    const rows = await Sorteo.find(date ? { date } : {}).lean();

    const obj = {};

    rows.forEach(r => {
      obj[String(r.loteria || "").trim().toUpperCase()] = {
        r1: r.r1 || "",
        r2: r.r2 || "",
        r3: r.r3 || "",
        r4: r.r4 || ""
      };
    });

    res.json(obj);
  } catch (err) {
    console.error("Erreur vendor sorteos:", err);
    res.status(500).json({});
  }
});

function timeToMinutes(t){
  var p = String(t || "").split(":");
  if(p.length < 2) return null;
  var h = Number(p[0]);
  var m = Number(p[1]);
  if(!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

function getDayKey(d){
  return ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"][d.getDay()];
}

function isLoteriaOpenServer(lot){
  if(!lot) return true;

  if(String(lot.estatus || "").toUpperCase() !== "ACTIVO"){
    return false;
  }

  var localNow = new Date(new Date().toLocaleString("en-US", {
    timeZone: "America/New_York"
  }));

  var dayKey = getDayKey(localNow);

  var closeTime =
    lot.closeDays && lot.closeDays[dayKey]
      ? lot.closeDays[dayKey]
      : lot.closeTime;

  var closeMin = timeToMinutes(closeTime);
  if(closeMin === null) return true;

  var nowMin = localNow.getHours() * 60 + localNow.getMinutes();

  return nowMin < closeMin;
}

app.post("/api/ticket-status", async (req, res) => {
  try {
    const ticketId = String(req.body.id || "").trim();
    const status = normalizeStatus(req.body.status);
    const premio = Number(req.body.premio || 0);

    const ticket = await Ticket.findOne({
      $or: [
        { id: ticketId },
        { ticketId: ticketId },
        { serial: ticketId }
      ]
    });

    if (!ticket) {
      return res.status(404).json({ ok: false, message: "Ticket introuvable" });
    }

     if (nblDevice.managed(ticket.vendeur) &&
    !(await nblDevice.activeFor(req, ticket.vendeur))) {
  return res.status(401).json({
    ok: false,
    message: "Konekte sou aparèy otorize a."
  });
}

    const currentStatus = normalizeStatus(ticket.status);

    if (status === "ANILE") {

const allLoterias = await Loteria.find().lean();
const lotMap = {};
allLoterias.forEach(l => {
  lotMap[String(l.name || "").trim().toUpperCase()] = l;
});

for (const j of (ticket.jeux || [])) {
  const lotKey = String(j.loterie || "").trim().toUpperCase();
  const lot = lotMap[lotKey];

  if (!isLoteriaOpenServer(lot)) {
    return res.json({
      ok: false,
      message: "Ou pa ka anile ticket sa. Lotri sa fèmen: " + lotKey
    });
  }
}

      const createdAt = new Date(ticket.createdAt || Date.now()).getTime();
      const diffMinutes = (Date.now() - createdAt) / 60000;

      if (diffMinutes > 10) {
        return res.json({
          ok: false,
          message: "Ou pa ka anile ticket sa ankò. 10 minit yo pase."
        });
      }

      if (currentStatus === "GANYE" || currentStatus === "PEDI") {
        return res.json({
          ok: false,
          message: "Ticket sa deja trete."
        });
      }
    }

    ticket.status = status;
    ticket.updatedAt = new Date();

    if (status === "GANYE") {
      ticket.premio = premio > 0 ? premio : Number(ticket.premio || 0);
    } else {
      ticket.premio = 0;
    }

    await ticket.save();

    res.json({ ok: true, ticket });

  } catch (err) {
    console.error("UPDATE TICKET STATUS ERROR:", err);
    res.status(500).json({ ok: false, message: "Erreur update ticket" });
  }
});


app.get("/api/master/ventas-summary", async (req, res, next) => {
  try { res.json(await computeSummaries()); } catch (err) { next(err); }
});

app.get("/api/master/balance-summary", async (req, res, next) => {
  try {
    const summaries = (await computeSummaries()).map((x) => ({
    vendeur: x.vendeur,
    nombre: x.nombre,
    balanceAnterior: x.balanceAnterior,
    resultado: x.resultado,
    balanceFinal: x.balanceFinal
  }));
    res.json(summaries);
  } catch (err) { next(err); }
});

app.get("/api/vendor/loterias", async (req, res) => {
  try {
    const rows = await Loteria.find().sort({ closeTime: 1 }).lean();

    const epoch = Date.now();
    const dayKey = nblServerNY(epoch).day;
    res.set("Cache-Control", "no-store");
    res.set("X-NBL-Server-Time", String(epoch));

res.json(rows.map(l => {
  const todayClose = (l.closeDays && l.closeDays[dayKey])
    ? l.closeDays[dayKey]
    : l.closeTime;

  return {
    name: l.name,
    sub: "",
    openTime: l.openTime || "00:00",
    closeTime: todayClose || "23:59",
    time: todayClose || "23:59",
    baseCloseTime: l.closeTime || "23:59",
    closeDays: l.closeDays || {},
    estatus: l.estatus || "Activo"
  };
}));
  } catch (err) {
    console.error("VENDOR LOTERIAS ERROR:", err);
    res.status(500).json([]);
  }
});




app.get("/api/vendor/config", async (req, res) => {
  try {
    let cfg = await AppConfig.findOne({ key: "main" }).lean();

    if (!cfg) {
      cfg = await AppConfig.create({ key: "main" });
      cfg = cfg.toObject();
    }

    res.json({
      ok: true,
      ticketLogo: cfg.ticketLogo || "",
      ticketMessage: cfg.ticketMessage || "",
      mariageGratis: cfg.mariageGratis || {
        enabled: false,
        max: 5,
        stepAmount: 50
      }
    });
  } catch (err) {
    console.error("VENDOR CONFIG ERROR:", err);
    res.status(500).json({
      ok: false,
      ticketLogo: "",
      ticketMessage: "",
      mariageGratis: {
        enabled: false,
        max: 5,
        stepAmount: 50
      }
    });
  }
});

app.post("/api/upload-logo", upload.single("logo"), (req, res) => {
  if(!req.file){
    return res.json({ ok:false });
  }

  res.json({
    ok:true,
    url: "/uploads/" + req.file.filename,
    path: "/uploads/" + req.file.filename
  });
});

app.post("/upload-logo", upload.single("logo"), (req, res) => {
  if(!req.file){
    return res.json({ ok:false });
  }

  res.json({
    ok:true,
    url: "/uploads/" + req.file.filename,
    path: "/uploads/" + req.file.filename
  });
});

app.get("/api/vendor-block-status", async (req, res) => {
  try {
    const id = String(req.query.id || "").trim().toUpperCase();
    const vendor = await Vendor.findOne({ id }).lean();

    if (!vendor) {
      return res.json({ ok:false, bloqueVente:false });
    }

    res.json({
      ok:true,
      bloqueVente: vendor.bloqueVente === true
    });

  } catch (err) {
    res.json({ ok:false, bloqueVente:false });
  }
});



app.get("/dashboard", nblDevice.guard(req => req.query.id, true), async (req, res) => {
  const sellerId = String(req.query.id || "").trim().toUpperCase();

  const vendeur = await Vendor.findOne({ id: sellerId }).lean();
if (!vendeur) return res.redirect(303, "/?relogin=1");

  res.set("Cache-Control", "no-store");
  const nblVendorPageEpoch = Date.now();
  const serverTodayISO = nblServerNY(nblVendorPageEpoch).iso;

  const sellerName = String(
    vendeur.nom || vendeur.nombre || sellerId || "VENDEUR"
  );

  res.send(`
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>Vendeur</title>
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}
html,body{
margin:0;
padding:0;
width:100%;
height:100%;
overflow-y:auto;
font-family:Arial,sans-serif;
background:#efeff4;
}
body{color:#111;}
.app{
  height:100vh;
  height:100dvh;
  box-sizing:border-box;
  padding-top:env(safe-area-inset-top, 0px);
  padding-bottom:env(safe-area-inset-bottom, 0px);
  display:flex;
  flex-direction:column;
}
.topbar{
height:56px;
min-height:56px;
background:#3452aa;
color:#fff;
display:grid;
grid-template-columns:48px minmax(0,1fr) 128px;
align-items:center;
overflow:hidden;
}

.top-left,.top-right{
min-width:0;
}

.top-right{
justify-content:flex-end;
padding-right:8px;
gap:6px;
}
.top-left,.top-right{
display:flex;
align-items:center;
justify-content:center;
gap:12px;
font-size:24px;
user-select:none;
}

.top-title{
text-align:center;
font-size:24px;
font-weight:800;
white-space:nowrap;
overflow:hidden;
text-overflow:ellipsis;
padding:0 6px;
}
.icon-btn{cursor:pointer;}
.main{
flex:1;
min-height:0;
display:flex;
flex-direction:column;
overflow:hidden;
}
.page{
flex:1;
min-height:0;
display:none;
flex-direction:column;
}
.page.active{display:flex;}
.tickets-area{
flex:1;
min-height:60px;
overflow:auto;
background:#efeff4;
}
.empty-zone{
height:100%;
display:flex;
align-items:center;
justify-content:center;
color:#a9a9a9;
font-size:26px;
font-weight:700;
}
.group-title{
font-size:14px;
font-weight:700;
padding:6px 8px;
background:#e6e6f0;
line-height:1.1;
}
.ticket-row{
display:grid;
grid-template-columns:60px 1fr 80px;
align-items:center;
padding:6px 10px;
font-size:14px;
background:#fff;
border-bottom:1px solid #ececec;
}
.ticket-row div{text-align:center;}
.ticket-row div:first-child{
font-weight:700;
text-align:left;
}
.ticket-row div:last-child{
text-align:right;
}
.summary-bar{
height:42px;
min-height:42px;
background:#dfe3fb;
display:grid;
grid-template-columns:1fr 1fr 1fr;
align-items:center;
font-size:22px;
font-weight:800;
padding:0 12px;
}
.summary-bar .count{
grid-column:2;
display:flex;
align-items:center;
justify-content:center;
text-align:center;
}
.summary-bar .total{
grid-column:3;
display:flex;
align-items:center;
justify-content:flex-end;
text-align:right;
}
.selected-loteries-line{
min-height:40px;
height:40px;
background:#f3f3f3;
border-top:1px solid #ddd;
border-bottom:1px solid #ddd;
display:flex;
align-items:center;
padding:0 12px;
font-size:18px;
color:#444;
overflow:hidden;
white-space:nowrap;
text-overflow:ellipsis;
}
.choice-panel{
display:none;
padding:8px 12px;
background:#efeff4;
}
.choice-grid{
display:grid;
grid-template-columns:repeat(3,1fr);
gap:8px;
}
.choice-chip{
height:56px;
border-radius:12px;
background:#fff;
border:2px solid #d7d7d7;
display:flex;
align-items:center;
justify-content:center;
font-size:24px;
font-weight:800;
cursor:pointer;
user-select:none;
}
.choice-chip.active{
background:#dfe3fb;
border-color:#5b6ff2;
}
.fields{
height:50px;
min-height:50px;
background:#f8f8f8;
display:grid;
grid-template-columns:1fr 1fr 1fr;
position:relative;
border-bottom:1px solid #d0d0d0;
}
.field{
position:relative;
display:flex;
align-items:flex-end;
justify-content:center;
padding:0 8px 8px 8px;
font-size:18px;
color:#979797;
font-weight:500;
user-select:none;
cursor:pointer;
overflow:hidden;
white-space:nowrap;
text-overflow:ellipsis;
}
.field.active{
color:#111;
font-weight:800;
}
.active-line{
position:absolute;
bottom:0;
left:1%;
width:31%;
height:3px;
background:#5b6ff2;
transition:left .18s ease;
}
.active-caret{
position:absolute;
bottom:6px;
width:2px;
height:28px;
background:#ff5d93;
border-radius:3px;
transition:left .18s ease;
left:16%;
animation:blinkCaret 1s steps(1) infinite;
}
@keyframes blinkCaret{
0%,50%{opacity:1;}
50.01%,100%{opacity:0;}
}
.keypad{
height:240px;
min-height:240px;
display:grid;
grid-template-columns:repeat(4,1fr);
grid-template-rows:repeat(4,1fr);
border-top:1px solid #cacaca;
margin-top:4px;
flex-shrink:0;
}
.key{
border:1px solid #cacaca;
background:#f7f7f7;
display:flex;
align-items:center;
justify-content:center;
font-size:24px;
color:#000;
user-select:none;
touch-action:manipulation;
cursor:pointer;
}
.key:active{background:#e3e3e3;}
.key.enter{
background:#f7f7f7;
color:#000;
font-size:22px;
font-weight:700;
}
.bottom-nav{
height:54px;
min-height:54px;
background:#f3f1ff;
border-top:1px solid #d8d8d8;
display:grid;
grid-template-columns:repeat(5,1fr);
align-items:center;
text-align:center;
font-size:15px;
}

padding-bottom:4px;
position:relative;
z-index:20000;
}

.nav-item{
cursor:pointer;
padding:4px 2px;
}

.bottom-nav *{
pointer-events:auto !important;
}

.keypad{
z-index:1 !important;
}

.nav-item.active{
color:#7a6bf2;
font-weight:700;
}
.overlay{
position:fixed;
inset:0;
background:rgba(0,0,0,.22);
z-index:3000;
display:none;
}
.overlay.show{display:block;}
.drawer{
position:fixed;
top:0;
left:-290px;
width:280px;
height:100%;
background:#fff;
z-index:3100;
transition:left .22s ease;
box-shadow:3px 0 16px rgba(0,0,0,.18);
overflow:auto;
}
.drawer.open{left:0;}
.drawer-head{
background:#3452aa;
color:#fff;
padding:22px 18px;
font-size:24px;
font-weight:800;
}
.drawer-item{
padding:17px 18px;
border-bottom:1px solid #eee;
font-size:20px;
cursor:pointer;
}
.options-sheet{
position:fixed;
left:0;
right:0;
bottom:-420px;
background:#fff;
z-index:3200;
transition:bottom .22s ease;
box-shadow:0 -3px 16px rgba(0,0,0,.18);
}
.options-sheet.open{bottom:0;}
.sheet-item{
padding:18px;
border-bottom:1px solid #eee;
font-size:20px;
cursor:pointer;
}
.loterie-modal{
position:fixed;
inset:0;
background:rgba(0,0,0,.35);
z-index:4000;
display:none;
align-items:center;
justify-content:center;
}
.loterie-modal.show{display:flex;}
.loterie-box{
width:92%;
max-width:460px;
max-height:84vh;
background:#fff;
border-radius:12px;
overflow:hidden;
display:flex;
flex-direction:column;
}
.loterie-list{
overflow:auto;
max-height:72vh;
}
.loterie-item{
display:grid;
grid-template-columns:56px 1fr auto;
gap:10px;
align-items:center;
min-height:78px;
padding:8px 12px;
border-bottom:1px solid #ddd;
cursor:pointer;
}
.loterie-check{
width:44px;
height:44px;
border-radius:50%;
background:#d8d8d8;
color:#fff;
display:flex;
align-items:center;
justify-content:center;
font-size:28px;
font-weight:700;
}
.loterie-item.selected .loterie-check{background:#355af2;}
.loterie-name{
font-size:20px;
font-weight:800;
color:#222;
}
.loterie-sub{
margin-top:4px;
font-size:14px;
color:#666;
}
.loterie-time{
color:#76c5ff;
font-size:18px;
font-weight:800;
white-space:nowrap;
}
.modal-actions{
height:74px;
min-height:74px;
background:#f5f5f5;
display:grid;
grid-template-columns:1fr 1fr 1fr;
align-items:center;
justify-items:center;
}
.circle-btn{
width:56px;
height:56px;
border-radius:50%;
display:flex;
align-items:center;
justify-content:center;
font-size:30px;
color:#fff;
user-select:none;
cursor:pointer;
}
.btn-clear{background:#5f628b;}
.btn-ok{background:#1fc7dd;}
.btn-close{background:#c9c9c9;}
.hidden-print-form{display:none;}

.billets-wrap{
flex:1;
overflow:auto;
padding:10px;
}
.billet-card{
background:#fff;
border-radius:14px;
padding:12px;
margin-bottom:10px;
box-shadow:0 4px 12px rgba(0,0,0,.05);
}
.billet-head{
display:flex;
justify-content:space-between;
gap:10px;
align-items:flex-start;
margin-bottom:8px;
}
.billet-code{
font-size:17px;
font-weight:800;
color:#222;
}
.billet-meta{
font-size:13px;
color:#666;
line-height:1.4;
}
.status-badge{
padding:6px 10px;
border-radius:999px;
font-size:12px;
font-weight:800;
white-space:nowrap;
}
.st-anatan{background:#fff3cd;color:#8a6d00;}
.st-ganye{background:#d1f7de;color:#157347;}
.st-pedi{background:#ffe0e0;color:#b42318;}
.st-anile{background:#ececec;color:#555;}
.billet-game{
display:grid;
grid-template-columns:70px 1fr 70px;
gap:6px;
font-size:14px;
padding:4px 0;
border-bottom:1px dashed #eee;
}
.billet-game:last-child{border-bottom:none;}
.billet-actions{
display:grid;
grid-template-columns:repeat(4,1fr);
gap:8px;
margin-top:10px;
}
.small-btn{
border:none;
border-radius:10px;
padding:10px 6px;
font-size:13px;
font-weight:800;
cursor:pointer;
}
.btn-yellow{background:#fff3cd;color:#8a6d00;}
.btn-green{background:#d1f7de;color:#157347;}
.btn-red{background:#ffe0e0;color:#b42318;}
.btn-gray{background:#ececec;color:#555;}
.total-line{
margin-top:8px;
text-align:right;
font-size:15px;
font-weight:800;
}
.copy-wrap{
padding:14px;
display:flex;
flex-direction:column;
gap:12px;
}
.copy-input{
height:52px;
border:1px solid #d6d6d6;
border-radius:12px;
padding:0 14px;
font-size:18px;
background:#fff;
}
.copy-btn{
height:52px;
border:none;
border-radius:12px;
background:#3452aa;
color:#fff;
font-size:18px;
font-weight:800;
cursor:pointer;
}
.copy-note{
font-size:14px;
color:#666;
line-height:1.5;
}
@media (min-width:900px){
body{background:#dfe3ea;}
.app{
max-width:500px;
margin:0 auto;
background:#efeff4;
border-left:1px solid #ddd;
border-right:1px solid #ddd;
}
}

.overlay{
  display:none;
  position:fixed;
  top:0;
  left:0;
  width:100%;
  height:100%;
  background:rgba(0,0,0,.35);
  z-index:10;
}

.overlay.show{
  display:block;
}

#drawer{
  z-index:20;
}

</style>
</head>
<body>
<div class="app">
<div id="overlay" class="overlay" onclick="closeDrawer()"></div>

<div class="topbar">
<div class="top-left">
<span class="icon-btn" onclick="toggleDrawer()">☰</span>
</div>
<div class="top-title">${sellerName}</div>
<div class="top-right">

<span class="icon-btn" onclick="submitPrint()">
<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"
viewBox="0 0 24 24" fill="none" stroke="currentColor"
stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
<polyline points="6 9 6 2 18 2 18 9"></polyline>
<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
<rect x="6" y="14" width="12" height="8"></rect>
</svg>
</span>

<span class="icon-btn" onclick="shareWhatsApp()">
<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"
viewBox="0 0 32 32" fill="none" stroke="currentColor"
stroke-width="2.2">
<path d="M16 3C8.82 3 3 8.82 3 16c0 2.54.74 4.91 2 6.91L3 29l6.28-1.95A12.94 12.94 0 0 0 16 29c7.18 0 13-5.82 13-13S23.18 3 16 3z"/>
<path d="M11.5 10.5c-.4-.9-.8-.9-1.1-.9h-.9c-.3 0-.8.1-1.2.5-.4.4-1.5 1.5-1.5 3.6s1.5 4.2 1.7 4.5c.2.3 2.9 4.6 7.2 6.2 3.5 1.4 4.3 1.1 5.1 1 .8-.1 2.5-1 2.8-2 .4-1 .4-1.8.3-2-.1-.2-.4-.3-.9-.6-.5-.2-2.6-1.3-3-1.4-.4-.2-.7-.2-1 .2-.3.4-1.1 1.4-1.4 1.7-.3.3-.5.3-.9.1-.5-.2-1.9-.7-3.5-2.1-1.3-1.2-2.2-2.6-2.4-3-.3-.5 0-.7.2-1 .2-.2.5-.5.7-.8.2-.3.3-.5.5-.8.2-.3.1-.6 0-.8-.1-.2-.9-2.3-1.3-3.2z"/>
</svg>
</span>

<span class="icon-btn" onclick="openOptions()">⋮</span>

</div>
</div>

<div class="main">

<div id="salePage" class="page active">
<div id="ticketsArea" class="tickets-area">
<div class="empty-zone">Pas de jeux</div>
</div>

<div class="summary-bar">
<div id="ticketCount" class="count">0</div>
<div id="ticketTotal" class="total">0.00</div>
</div>

<div id="selectedLoteriesLine" class="selected-loteries-line"></div>

<div id="choicePanel" class="choice-panel">
 <div id="choiceList" class="choice-grid"></div>
</div>

<div class="fields">
<div id="numeroLine" class="field active" onclick="tapField(event,'numero')">Numero</div>
<div id="loterieLine" class="field" onclick="setField('loterie')">Loterie</div>
<div id="montantLine" class="field" onclick="tapField(event,'montant')">Montant</div>
<div id="activeLine" class="active-line"></div>
<div id="activeCaret" class="active-caret"></div>
</div>

<div class="keypad">
<div class="key" onclick="press('+')" ontouchstart="press('+'); return false;">+</div>
<div class="key" onclick="press('1')" ontouchstart="press('1'); return false;">1</div>
<div class="key" onclick="press('2')" ontouchstart="press('2'); return false;">2</div>
<div class="key" onclick="press('3')" ontouchstart="press('3'); return false;">3</div>

<div class="key" onclick="press('-')" ontouchstart="press('-'); return false;">-</div>
<div class="key" onclick="press('4')" ontouchstart="press('4'); return false;">4</div>
<div class="key" onclick="press('5')" ontouchstart="press('5'); return false;">5</div>
<div class="key" onclick="press('6')" ontouchstart="press('6'); return false;">6</div>

<div class="key" onclick="press('/')" ontouchstart="press('/'); return false;">/</div>
<div class="key" onclick="press('7')" ontouchstart="press('7'); return false;">7</div>
<div class="key" onclick="press('8')" ontouchstart="press('8'); return false;">8</div>
<div class="key" onclick="press('9')" ontouchstart="press('9'); return false;">9</div>

<div class="key" onclick="press('.')" ontouchstart="press('.'); return false;">.</div>
<div class="key" onclick="backspaceKey()" ontouchstart="backspaceKey(); return false;">⌫</div>
<div class="key" onclick="press('0')" ontouchstart="press('0'); return false;">0</div>
<div class="key enter" onclick="handleEnter()" ontouchstart="handleEnter(); return false;">ENTER</div>
</div>
</div>

<div id="billetsPage" class="page">
<div id="billetsWrap" class="billets-wrap">
<div class="empty-zone">Pa gen billet</div>
</div>
</div>

<div id="copierPage" class="page">
  <div class="copy-wrap">
    <input id="copyTicketId" class="copy-input" placeholder="Mete nimewo seri ticket la">
    <button class="copy-btn" onclick="handleCopyButton()">Copie exacte</button>

    <div class="copy-note">
      Mete nimewo seri ticket la. Si ticket la egziste, jwèt yo ap remonte nan ekran an.
    </div>
  </div>
</div>


<div id="payerPage" class="page">
<div class="empty-zone">Payer ap vini</div>
</div>

<div id="rapportsPage" class="page">
<div class="empty-zone">Rapports ap vini</div>
</div>

<div id="tiragesPage" class="page">
<div id="tiragesWrap" class="billets-wrap"></div>
</div>

<div id="balancePage" class="page">
<div id="balanceWrap" class="billets-wrap"></div>
</div>

<div id="parametrePage" class="page">
<div id="parametreWrap" class="billets-wrap"></div>
</div>

<div id="imprimantePage" class="page">
<div id="imprimanteWrap" class="billets-wrap"></div>
</div>


<div id="drawer" class="drawer">
<div class="drawer-head" style="display:flex;align-items:center;gap:12px;">
<span style="font-size:22px;">NUMBER ONE LOTO 2</span>
</div>
<div class="drawer-item" onclick="openDrawerTirages()">Tirages</div>
<div class="drawer-item" onclick="openDrawerBalance()">Balance</div>
<div class="drawer-item" onclick="openDrawerParametre()">Paramètre</div>
<div class="drawer-item" onclick="openDrawerImprimante()">Imprimante</div>
<div class="drawer-item" onclick="openDrawerUpdate()">Update</div>
<div class="drawer-item" onclick="localStorage.setItem('manual_logout','1'); window.location='/logout?id=${encodeURIComponent(sellerId)}'">Sortir</div>
</div>

<div id="optionsSheet" class="options-sheet">
<div class="sheet-item" onclick="deleteAllGames()">Supprimer</div>
<div class="sheet-item" onclick="autoMarriage()">Maryaj otomatik</div>
<div class="sheet-item" onclick="autoLoto4()">Loto4 otomatik</div>
</div>

<div id="loterieModal" class="loterie-modal">
<div class="loterie-box">
<div id="loterieList" class="loterie-list"></div>
<div class="modal-actions">
<div class="circle-btn btn-clear" onclick="clearLoteries()">🚫</div>
<div class="circle-btn btn-ok" onclick="validateLoteries()">✓</div>
<div class="circle-btn btn-close" onclick="closeLoterieModal()">✕</div>
</div>
</div>
</div>

<form id="printForm" class="hidden-print-form" method="POST" action="/print" target="_blank">
<input type="hidden" name="ticketId" id="printTicketId">
<input type="hidden" name="sellerId" value="${sellerId}">
</form>

<div class="bottom-nav">
<div id="nav-billets" class="nav-item active" onclick="switchPage('billetsPage', this)">Billets</div>
<div id="nav-copier" class="nav-item" onclick="switchPage('copierPage', this)">Copier</div>
<div id="nav-payer" class="nav-item" onclick="switchPage('payerPage', this)">Payer</div>
<div id="nav-rapports" class="nav-item" onclick="switchPage('rapportsPage', this)">Rapports</div>
<div id="nav-menu" class="nav-item" onclick="toggleDrawer()">Menu</div>
</div>
</div>

<script>

var SERVER_TODAY_ISO = "${serverTodayISO}";
${nblNYParts.toString()}
${nblNYFormatter.toString()}
var nblVendorNYFormatter = nblNYFormatter();
var nblClockEpoch = ${nblVendorPageEpoch};
var nblClockTick = performance.now();
var nblBilletsSelectedDate = "";

function nblVendorNowEpoch() {
  return nblClockEpoch + Math.max(0, performance.now() - nblClockTick);
}

function nblVendorNY() {
  return nblNYParts(nblVendorNYFormatter, nblVendorNowEpoch());
}

function nblSyncVendorClock(response) {
  var epoch = Number(response.headers.get("X-NBL-Server-Time"));
  if (Number.isSafeInteger(epoch) && epoch > 0) {
    nblClockEpoch = epoch;
    nblClockTick = performance.now();
  }
}

function nblTicketDateKey(ticket) {
  var p = String(ticket.dateLabel || "").match(/^([0-9]{1,2})[/]([0-9]{1,2})[/]([0-9]{4})$/);
  if (p) return p[3] + "-" + p[2].padStart(2, "0") + "-" + p[1].padStart(2, "0");
  if (!ticket.createdAt) return "";
  var epoch = new Date(ticket.createdAt).getTime();
  return Number.isFinite(epoch) ? nblNYParts(nblVendorNYFormatter, epoch).iso : "";
}

var sellerId = ${JSON.stringify(sellerId)};
var sellerName = ${JSON.stringify(sellerName)};
var sellerConfig = ${JSON.stringify(vendeur?.config || {})};
var bloqueVente = ${JSON.stringify(vendeur.bloqueVente === true)};

function refreshBloqueVente(){
  fetch("/api/vendor-block-status?id=" + encodeURIComponent(sellerId), {credentials: "same-origin"})
    .then(r => r.json())
    .then(data => {
      if(data && data.ok){
        bloqueVente = data.bloqueVente === true;
      }
    })
    .catch(()=>{});
}

refreshBloqueVente();
setInterval(refreshBloqueVente, 3000);

var activeField = "numero";
var numero = "";
var montant = "";
var jeux = [];
var selectedLoteries = [];
try {
  var saved = JSON.parse(
    localStorage.getItem("selectedLoteries_" + sellerId) || "[]"
  );
  if (Array.isArray(saved)) selectedLoteries = saved;
} catch (e) {}
var cursorNumero = 0;
var cursorMontant = 0;
var pendingChoiceNumber = "";
var tempChoices = [];
var savedTickets = [];
var currentPageName = "salePage";

var loteries = [];
function advanceSelectedLoteries() {
  if (!loteries.length || !selectedLoteries.length) return;

  var kantite = selectedLoteries.length;

  var ouvè = loteries
    .filter(function(l) { return getLoteriaState(l).open; })
    .sort(function(a, b) {
      return getLoteriaState(a).minutesLeft -
             getLoteriaState(b).minutesLeft;
    });

  var chwa = selectedLoteries.filter(function(name) {
    return ouvè.some(function(l) { return l.name === name; });
  });

  ouvè.forEach(function(l) {
    if (chwa.length < kantite && chwa.indexOf(l.name) < 0) {
      chwa.push(l.name);
    }
  });

  selectedLoteries = chwa;
  localStorage.setItem(
    "selectedLoteries_" + sellerId,
    JSON.stringify(selectedLoteries)
  );
  updateFields();
}

function getSelectedLoteriesText(){
 return selectedLoteries.length ? selectedLoteries.join(", ") : "";
}

function measureTextWidth(text, el){
 const canvas = measureTextWidth.canvas || (measureTextWidth.canvas = document.createElement("canvas"));
 const ctx = canvas.getContext("2d");
 const style = window.getComputedStyle(el);
 ctx.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
 return ctx.measureText(text).width;
}

function getFieldValue(field){
 return field === "numero" ? numero : montant;
}

function getCursorValue(field){
 return field === "numero" ? cursorNumero : cursorMontant;
}

function setCursorValue(field, value){
 if(field === "numero") cursorNumero = value;
 else cursorMontant = value;
}

function tapField(event, field){
 activeField = field;
 var el = document.getElementById(field === "numero" ? "numeroLine" : "montantLine");
 var value = getFieldValue(field);
 var rect = el.getBoundingClientRect();
 var clickX = event.clientX;

 if(!value.length){
   setCursorValue(field, 0);
   updateFields();
   return;
 }

 var textWidth = measureTextWidth(value, el);
 var startX = rect.left + ((rect.width - textWidth) / 2);

 var bestIndex = 0;
 var bestDistance = Infinity;

 for(var i = 0; i <= value.length; i++){
   var part = value.slice(0, i);
   var x = startX + measureTextWidth(part, el);
   var dist = Math.abs(clickX - x);

   if(dist < bestDistance){
     bestDistance = dist;
     bestIndex = i;
   }
 }

 setCursorValue(field, bestIndex);
 updateFields();
}

function moveCaret(){
 var caret = document.getElementById("activeCaret");
 var fieldsWrap = document.querySelector(".fields");

 if(activeField === "loterie"){
   caret.style.display = "none";
   return;
 }

 var fieldEl = document.getElementById(activeField === "numero" ? "numeroLine" : "montantLine");
 var value = getFieldValue(activeField);
 var cursorPos = getCursorValue(activeField);

 var wrapRect = fieldsWrap.getBoundingClientRect();
 var fieldRect = fieldEl.getBoundingClientRect();

 var shownText = value || (activeField === "numero" ? "Numero" : "Montant");
 var fullWidth = measureTextWidth(shownText, fieldEl);
 var textStart = fieldRect.left + ((fieldRect.width - fullWidth) / 2);

 var realText = value || "";
 var beforeCursor = realText.slice(0, cursorPos);
 var beforeWidth = measureTextWidth(beforeCursor, fieldEl);

 var caretX = textStart + beforeWidth;

 caret.style.display = "block";
 caret.style.left = (caretX - wrapRect.left) + "px";
}

function updateFields(){
 var numeroLine = document.getElementById("numeroLine");
 var loterieLine = document.getElementById("loterieLine");
 var montantLine = document.getElementById("montantLine");
 var selectedLine = document.getElementById("selectedLoteriesLine");
 var activeLine = document.getElementById("activeLine");

 numeroLine.textContent = numero || "Numero";
 loterieLine.textContent = "Loterie";
 montantLine.textContent = montant || "Montant";
 selectedLine.textContent = getSelectedLoteriesText();

 numeroLine.classList.remove("active");
 loterieLine.classList.remove("active");
 montantLine.classList.remove("active");

 var lineLeft = "1%";

 if(activeField === "numero"){
   numeroLine.classList.add("active");
   lineLeft = "1%";
 }

 if(activeField === "loterie"){
   loterieLine.classList.add("active");
   lineLeft = "34.5%";
 }

 if(activeField === "montant"){
   montantLine.classList.add("active");
   lineLeft = "68%";
 }

 activeLine.style.left = lineLeft;
 moveCaret();
}

function setField(field){
 activeField = field;

 if(field === "numero") cursorNumero = numero.length;
 if(field === "montant") cursorMontant = montant.length;

 updateFields();

 if(field === "loterie"){
   openLoterieModal();
 }
}

function showChoicePanel(options){
 var panel = document.getElementById("choicePanel");
 var list = document.getElementById("choiceList");
 tempChoices = [];
 list.innerHTML = "";

 options.forEach(function(opt){
   var div = document.createElement("div");
   div.className = "choice-chip";
   div.textContent = opt;
   div.onclick = function(){
     if(tempChoices.indexOf(opt) >= 0){
       tempChoices = tempChoices.filter(function(x){ return x !== opt; });
       div.classList.remove("active");
     }else{
       tempChoices.push(opt);
       div.classList.add("active");
     }
   };
   list.appendChild(div);
 });

 panel.style.display = "block";
}

function hideChoicePanel(){
 document.getElementById("choicePanel").style.display = "none";
 document.getElementById("choiceList").innerHTML = "";
 tempChoices = [];
}

function press(val){
 val = String(val);

 if(activeField === "numero"){
   if(val === "+"){
    if(numero.length === 4){
  numero += "+";
  activeField = "montant";
  updateFields();
  return;
}

     if(numero.length === 5){
       pendingChoiceNumber = numero;
       showChoicePanel(["L1","L2","L3"]);
       return;
     }

     return;
   }

   if(val === "/"){
     if(/^\\d{2}$/.test(numero) || /^\\d{4}$/.test(numero)){
       numero = numero + "/";
       cursorNumero = numero.length;
       activeField = "montant";
       cursorMontant = montant.length;
       updateFields();
       return;
     }
     return;
   }

   if(!/[0-9]/.test(val)) return;
   if(numero.indexOf("/") >= 0) return;
   if(numero.length >= 5) return;

   numero = numero.slice(0, cursorNumero) + val + numero.slice(cursorNumero);
   cursorNumero += val.length;
  }else if(activeField === "montant"){
  if(!/[0-9.]/.test(val)) return;

  var montantKey = numero + "|" + selectedLoteries.join(",") + "|" + jeux.length;

  if(montant.length > 0 && cursorMontant === montant.length && press._montantKey !== montantKey){
    montant = "";
    cursorMontant = 0;

  }

  press._montantKey = montantKey;

  montant = montant.slice(0, cursorMontant) + val + montant.slice(cursorMontant);
  cursorMontant += val.length;
}

 updateFields();
}

function backspaceKey(){
 if(activeField === "numero"){
   if(cursorNumero > 0){
     numero = numero.slice(0, cursorNumero - 1) + numero.slice(cursorNumero);
     cursorNumero--;
   }
 }else if(activeField === "montant"){
   if(cursorMontant > 0){
     montant = montant.slice(0, cursorMontant - 1) + montant.slice(cursorMontant);
     cursorMontant--;
   }
 }

 updateFields();
}

function handleEnter(){
 if(document.getElementById("choicePanel").style.display === "block"){
   if(tempChoices.length === 0){
     alert("Chwazi omwen youn");
     return;
   }

   numero = pendingChoiceNumber + "+" + tempChoices.join(",");
   cursorNumero = numero.length;
   hideChoicePanel();

   activeField = "montant";
   cursorMontant = montant.length;
   updateFields();
   return;
 }

 if(activeField === "numero"){
   if(!numero.trim()) return;

   if(selectedLoteries.length > 0){
     activeField = "montant";
     cursorMontant = montant.length;
     updateFields();
     return;
   }

   activeField = "loterie";
   updateFields();
   openLoterieModal();
   return;
 }

 if(activeField === "loterie"){
   validateLoteries();
   return;
 }

 if(activeField === "montant"){
   if(!montant.trim()) return;
   addGame();
   return;
 }
}

function openLoterieModal(){
 document.getElementById("loterieModal").classList.add("show");
 document.getElementById("overlay").classList.add("show");
 renderLoterieList();
}

function closeLoterieModal(){
 document.getElementById("loterieModal").classList.remove("show");
 document.getElementById("overlay").classList.remove("show");
 activeField = "numero";
 updateFields();
}

function clearLoteries(){
 selectedLoteries = [];
 renderLoterieList();
 updateFields();
}

function validateLoteries(){
 document.getElementById("loterieModal").classList.remove("show");
 document.getElementById("overlay").classList.remove("show");

 if(selectedLoteries.length === 0){
   activeField = "loterie";
   updateFields();
   openLoterieModal();
   return;
 }

 activeField = "montant";
 cursorMontant = montant.length;
 updateFields();
}

function toggleLoterie(name){
 var idx = selectedLoteries.indexOf(name);

 if(idx >= 0) selectedLoteries.splice(idx, 1);
 else selectedLoteries.push(name);

 renderLoterieList();
 updateFields();
}

function renderLoterieList(){
  var list = document.getElementById("loterieList");
  list.innerHTML = "";

  var visibleLoteries = loteries.filter(function(item){
    return getLoteriaState(item).open;
  });

  if(!visibleLoteries.length){
    list.innerHTML =
      '<div style="padding:30px;text-align:center;font-size:20px;font-weight:800;color:#888;">' +
        'Pa gen lotri ouvè pou kounya' +
      '</div>';
    return;
  }

  visibleLoteries.forEach(function(item){
    var state = getLoteriaState(item);

    var row = document.createElement("div");
    row.className = "loterie-item" + (selectedLoteries.indexOf(item.name) >= 0 ? " selected" : "");

    row.onclick = function(){
      toggleLoterie(item.name);
    };

    var left = document.createElement("div");
    left.className = "loterie-check";
    left.textContent = selectedLoteries.indexOf(item.name) >= 0 ? "✓" : "";

    var center = document.createElement("div");
    center.innerHTML =
      '<div class="loterie-name">' + item.name + '</div>' +
      '<div class="loterie-sub" style="font-weight:800;color:' + state.color + ';">' +
        state.label +
      '</div>';

    var right = document.createElement("div");
    right.className = "loterie-time";
    right.textContent = item.time || item.closeTime || "";

    row.appendChild(left);
    row.appendChild(center);
    row.appendChild(right);
    list.appendChild(row);
  });
}


function reverse2(s){
 return s.charAt(1) + s.charAt(0);
}

function uniqueStrings(arr){
 var out = [];
 var seen = {};
 arr.forEach(function(x){
   if(!seen[x]){
     seen[x] = true;
     out.push(x);
   }
 });
 return out;
}

function buildSlashMarriageEntries(num){
 var raw = num.slice(0, -1);

 if(/^\\d{2}$/.test(raw)){
   var a2 = raw;
   var ar2 = reverse2(a2);

   return uniqueStrings([a2, ar2]).map(function(x){
     return { type: "BOR", numero: x };
   });
 }

 if(/^\\d{4}$/.test(raw)){
   var a = raw.slice(0,2);
   var b = raw.slice(2,4);
   var ar = reverse2(a);
   var br = reverse2(b);

   return uniqueStrings([
     a + "*" + b,
     a + "*" + br,
     ar + "*" + b,
     ar + "*" + br
   ]).map(function(x){
     var parts = x.split("*");
     if(parts[0] === parts[1]) return null;
     if(parts[0] === reverse2(parts[1])) return null;
     return { type: "MAR", numero: x };
   }).filter(Boolean);
 }

 return null;
}

function buildGameEntries(num){
 num = num.trim();

 if(/^\\d{2}$/.test(num)){
   return [{ type: "BOR", numero: num }];
 }

 if(/^\\d{2}\\/$/.test(num)){
   return buildSlashMarriageEntries(num);
 }

 if(/^\\d{3}$/.test(num)){
   return [{ type: "L3", numero: num }];
 }

 if(/^\\d{4}$/.test(num)){
   return [{ type: "MAR", numero: num.slice(0,2) + "*" + num.slice(2,4) }];
 }

 if(/^\\d{4}\\/$/.test(num)){
   return buildSlashMarriageEntries(num);
 }

if(/^\\d{4}\\+$/.test(num)){
  return [{
    type: "L41",
    numero: num.replace("+", "")
  }];
}

 if(/^\\d{4}\\+(L1|L2|L3)(,(L1|L2|L3))*$/.test(num)){
   var raw4 = num.split("+")[0];
   var types4 = uniqueStrings(num.split("+")[1].split(","));
   return types4.map(function(t){
     return { type: t === "L1" ? "L41" : t === "L2" ? "L42" : "L43", numero: raw4 };
   });
 }

 if(/^\\d{5}\\+(L1|L2|L3)(,(L1|L2|L3))*$/.test(num)){
   var raw5 = num.split("+")[0];
   var types5 = uniqueStrings(num.split("+")[1].split(","));
   return types5.map(function(t){
     return { type: t === "L1" ? "L51" : t === "L2" ? "L52" : "L53", numero: raw5 };
   });
 }

 return null;
}


function mergeOrPushGame(entry){
 if(bloqueVente === true){
   alert("OU BLOKE");
   return;
 }

 var found = jeux.find(function(j){
   return j.type === entry.type && j.numero === entry.numero && j.loterie === entry.loterie;
 });

 if(found){
   found.montant = Number(found.montant) + Number(entry.montant);
 }else{
   jeux.push(entry);
 }
}


function getAutoSourceBalls(){
 var counts = {};

 jeux.forEach(function(j){
   if(j.type === "BOR" && /^\\d{2}$/.test(j.numero)){
     counts[j.numero] = (counts[j.numero] || 0) + 1;
   }
 });

 return counts;
}

function autoMarriage(){
 var counts = getAutoSourceBalls();
 var nums = Object.keys(counts);

 if(nums.length < 2){
   alert("Fòk ou mete omwen 2 boul");
   return;
 }

 if(selectedLoteries.length === 0){
   alert("Chwazi omwen yon loterie");
   return;
 }

 window.autoMarriageMode = true;

closeOptions();
document.getElementById("overlay").classList.remove("show");

activeField = "montant";
cursorMontant = montant.length;
updateFields();

return;

 // 🔥 1. Fè gwoup (12/21, 34/43, etc)
 var groups = [];
 var used = {};

 nums.forEach(function(n){
   if(used[n]) return;

   var r = reverse2(n);

   if(nums.includes(r) && r !== n){
     groups.push([n, r]);
     used[n] = true;
     used[r] = true;
   } else {
     groups.push([n]);
     used[n] = true;
   }
 });

 var results = [];

 // 🔥 2. Travèse gwoup yo nan lòd
 for(var i=0;i<groups.length;i++){
   for(var j=i+1;j<groups.length;j++){

     var g1 = groups[i];
     var g2 = groups[j];

     g1.forEach(function(a){
       g2.forEach(function(b){

         if(a === b) return;
         if(a === reverse2(b)) return;

         results.push(a + "*" + b);
       });
     });
   }
 }

 // 🔥 3. Mete nan jwèt
 results.forEach(function(numeroAuto){
   selectedLoteries.forEach(function(lot){
     mergeOrPushGame({
       type: "MAR",
       numero: numeroAuto,
       loterie: lot,
       montant: parseFloat(montant) || 0
     });
   });
 });

 closeOptions();
 document.getElementById("overlay").classList.remove("show");
 renderJeux();
 updateFields();
}

function autoLoto4(){
 var counts = getAutoSourceBalls();
 var nums = Object.keys(counts);

 if(nums.length < 2){
   alert("Fòk ou mete omwen 2 boul pou L1 otomatik");
   return;
 }

 if(selectedLoteries.length === 0){
   alert("Chwazi omwen yon loterie");
   return;
 }

 window.autoLoto4Mode = true;

closeOptions();
document.getElementById("overlay").classList.remove("show");

activeField = "montant";
cursorMontant = montant.length;
updateFields();

return;

 var results = {};

 for(var i=0;i<nums.length;i++){
   for(var j=i+1;j<nums.length;j++){
     var a = nums[i];
     var b = nums[j];

     if(a === b) continue;
     if(a === reverse2(b)) continue;

     results[a + b] = true;
     results[b + a] = true;
   }
 }

 Object.keys(results).forEach(function(numeroAuto){
   selectedLoteries.forEach(function(lot){
     mergeOrPushGame({
       type: "L41",
       numero: numeroAuto,
       loterie: lot,
       montant: parseFloat(montant) || 0
     });
   });
 });

 closeOptions();
 document.getElementById("overlay").classList.remove("show");
 renderJeux();
 updateFields();
}

function finishAutoMarriage(){
 var counts = getAutoSourceBalls();
 var nums = Object.keys(counts);

 var groups = [];
 var used = {};

 nums.forEach(function(n){
   if(used[n]) return;
   var r = reverse2(n);

   if(nums.includes(r) && r !== n){
     groups.push([n, r]);
     used[n] = true;
     used[r] = true;
   } else {
     groups.push([n]);
     used[n] = true;
   }
 });

 var results = [];

 for(var i=0;i<groups.length;i++){
   for(var j=i+1;j<groups.length;j++){
     groups[i].forEach(function(a){
       groups[j].forEach(function(b){
         if(a === b) return;
         if(a === reverse2(b)) return;
         results.push(a + "*" + b);
       });
     });
   }
 }

 results.forEach(function(numeroAuto){
   selectedLoteries.forEach(function(lot){
     mergeOrPushGame({
       type: "MAR",
       numero: numeroAuto,
       loterie: lot,
       montant: parseFloat(montant) || 0
     });
   });
 });

 montant = "";
 cursorMontant = 0;
 activeField = "numero";

 renderJeux();
 updateFields();
}

function finishAutoLoto4(){
 var counts = getAutoSourceBalls();
 var nums = Object.keys(counts);

 var results = {};

 for(var i=0;i<nums.length;i++){
   for(var j=i+1;j<nums.length;j++){
     var a = nums[i];
     var b = nums[j];

     if(a === b) continue;
     if(a === reverse2(b)) continue;

     results[a + b] = true;
     results[b + a] = true;
   }
 }

 Object.keys(results).forEach(function(numeroAuto){
   selectedLoteries.forEach(function(lot){
     mergeOrPushGame({
       type: "L41",
       numero: numeroAuto,
       loterie: lot,
       montant: parseFloat(montant) || 0
     });
   });
 });

 montant = "";
 cursorMontant = 0;
 activeField = "numero";

 renderJeux();
 updateFields();
}

async function addGame(){
  if(!numero.trim()) return;
  if(!montant.trim()) return;
  if(selectedLoteries.length === 0) return;

  var entries = buildGameEntries(numero);

  if(!entries){
    alert("Jeu pa valid");
    return;
  }

  selectedLoteries.forEach(function(lot){
    entries.forEach(function(entry){
      mergeOrPushGame({
        type: entry.type,
        numero: entry.numero,
        loterie: lot,
        montant: parseFloat(montant) || 0
      });
    });
  });

  numero = "";
  cursorNumero = 0;
  activeField = "numero";

  renderJeux();
  updateFields();
}

function goBackToJeuxFromMenu(){
  var drawer = document.getElementById("drawer");
  var overlay = document.getElementById("overlay");
  var sheet = document.getElementById("optionsSheet");
  var loterieModal = document.getElementById("loterieModal");

  if(drawer) drawer.classList.remove("open");
  if(sheet) sheet.classList.remove("open");
  if(loterieModal) loterieModal.classList.remove("show");
  if(overlay) overlay.classList.remove("show");

  switchPage("salePage", document.getElementById("nav-billets"));
}

function toggleDrawer(){
  closeOptions();

  var drawer = document.getElementById("drawer");
  var overlay = document.getElementById("overlay");

  if(!drawer || !overlay) return;

  drawer.classList.toggle("open");

  if(drawer.classList.contains("open")){
    overlay.classList.add("show");
  }else{
    overlay.classList.remove("show");
    switchPage("salePage", document.getElementById("nav-billets"));
  }
}

function closeDrawer(){
  goBackToJeuxFromMenu();
}

function renderJeux(){
 var area = document.getElementById("ticketsArea");

 if(jeux.length === 0){
   area.innerHTML = '<div class="empty-zone">Pas de jeux</div>';
   document.getElementById("ticketCount").textContent = "0";
   document.getElementById("ticketTotal").textContent = "0.00";
   return;
 }

 var grouped = {};
 var total = 0;

 jeux.forEach(function(j){
   if(!grouped[j.loterie]) grouped[j.loterie] = [];
   grouped[j.loterie].push(j);
   total += Number(j.montant) || 0;
 });

 area.innerHTML = "";

 Object.keys(grouped).forEach(function(name){
   var title = document.createElement("div");
   title.className = "group-title";
   title.textContent = name;

title.onclick = function(){
  openGroupMenu(name);
};

   area.appendChild(title);

   grouped[name].forEach(function(j){
     var row = document.createElement("div");
     row.className = "ticket-row";
     row.innerHTML =
       '<div>' + (j.type === "L41" ? "Loto4" : j.type) + '</div>' +
       '<div>' + j.numero + '</div>' +
       '<div>' + Number(j.montant).toFixed(2) + '</div>';

     row.onclick = function(){
  openJeuMenu(j);
};

     area.appendChild(row);
   });
 });

 document.getElementById("ticketCount").textContent = String(jeux.length);
 document.getElementById("ticketTotal").textContent = total.toFixed(2);
}


function openJeuMenu(j){
  var old = document.getElementById("jeuMenuOverlay");
  if(old) old.remove();

  var overlay = document.createElement("div");
  overlay.id = "jeuMenuOverlay";
  overlay.style.position = "fixed";
  overlay.style.left = "0";
  overlay.style.top = "0";
  overlay.style.right = "0";
  overlay.style.bottom = "0";
  overlay.style.background = "rgba(0,0,0,0.35)";
  overlay.style.zIndex = "999999";
  overlay.onclick = function(){ overlay.remove(); };

  var box = document.createElement("div");
  box.style.position = "absolute";
  box.style.left = "50%";
  box.style.top = "45%";
  box.style.transform = "translate(-50%,-50%)";
  box.style.background = "#fff";
  box.style.borderRadius = "8px";
  box.style.width = "330px";
  box.style.boxShadow = "0 4px 15px rgba(0,0,0,.3)";
  box.style.overflow = "hidden";
  box.style.zIndex = "1000000";
  box.onclick = function(e){ e.stopPropagation(); };

  function item(txt, fn){
    var d = document.createElement("div");
    d.innerHTML = txt;
    d.style.padding = "16px";
    d.style.fontSize = "18px";
    d.style.borderBottom = "1px solid #ddd";
    d.onclick = fn;
    box.appendChild(d);
  }

  item("✕ Supprimer le numéro", function(){
    overlay.remove();
    if(confirm("Supprimer ?")){
      var idx = jeux.indexOf(j);
      if(idx >= 0){
        jeux.splice(idx, 1);
        renderJeux();
        updateFields();
      }
    }
  });

  item("💲 Modifier le montant", function(){
    overlay.remove();
    var m = prompt("Montant", j.montant);
    if(m === null || m.trim() === "") return;
    j.montant = parseFloat(m) || 0;
    renderJeux();
    updateFields();
  });

  item("# Modifier le numéro", function(){
    overlay.remove();
    var n = prompt("Numéro", j.numero);
    if(n === null || n.trim() === "") return;
    j.numero = n.trim();
    renderJeux();
    updateFields();
  });

  var d = document.createElement("div");
  d.innerHTML = "🎚 Modifier la loterie";
  d.style.padding = "16px";
  d.style.fontSize = "18px";
  d.onclick = function(){
    overlay.remove();
    modifierLoterieJeu(j);
  };
  box.appendChild(d);

  overlay.appendChild(box);
  document.body.appendChild(overlay);
}

function modifierLoterieJeu(j){
  var oldValidateLoteries = validateLoteries;
  var oldGame = Object.assign({}, j);

  selectedLoteries = [j.loterie];
  activeField = "loterie";
  updateFields();

  validateLoteries = function(){
    document.getElementById("loterieModal").classList.remove("show");
    document.getElementById("overlay").classList.remove("show");

    if(selectedLoteries.length === 0){
      activeField = "loterie";
      updateFields();
      openLoterieModal();
      return;
    }

    var idx = jeux.indexOf(j);
    if(idx >= 0){
      jeux.splice(idx, 1);
    }

    selectedLoteries.forEach(function(newLot){
      var copie = Object.assign({}, oldGame);
      copie.loterie = newLot;
      mergeOrPushGame(copie);
    });

    validateLoteries = oldValidateLoteries;

    renderJeux();
    updateFields();
  };

  openLoterieModal();
}


function openGroupMenu(loterieName){
  var old = document.getElementById("groupMenuOverlay");
  if(old) old.remove();

  var overlay = document.createElement("div");
  overlay.id = "groupMenuOverlay";
  overlay.style.position = "fixed";
  overlay.style.left = "0";
  overlay.style.top = "0";
  overlay.style.right = "0";
  overlay.style.bottom = "0";
  overlay.style.background = "rgba(0,0,0,0.35)";
  overlay.style.zIndex = "999999";
  overlay.onclick = function(){
    overlay.remove();
  };

  var box = document.createElement("div");
  box.style.position = "absolute";
  box.style.left = "50%";
  box.style.top = "45%";
  box.style.transform = "translate(-50%,-50%)";
  box.style.background = "#fff";
  box.style.borderRadius = "8px";
  box.style.width = "300px";
  box.style.boxShadow = "0 4px 15px rgba(0,0,0,.3)";
  box.style.overflow = "hidden";
  box.onclick = function(e){ e.stopPropagation(); };

  box.innerHTML =
    '<div onclick="modifierMontantsLoterie(\\''+loterieName+'\\')" style="padding:16px;font-size:18px;border-bottom:1px solid #ddd;">💲 Modifier les montants</div>' +
    '<div onclick="modifierLoterieGroup(\\''+loterieName+'\\')" style="padding:16px;font-size:18px;border-bottom:1px solid #ddd;">🎚 Modifier la loterie</div>' +
    '<div onclick="supprimerLoterieGroup(\\''+loterieName+'\\')" style="padding:16px;font-size:18px;">✕ Supprimer la loterie</div>';

  overlay.appendChild(box);
  document.body.appendChild(overlay);
}

function closeGroupMenu(){
  var old = document.getElementById("groupMenuOverlay");
  if(old) old.remove();
}

function modifierMontantsLoterie(loterieName){
  closeGroupMenu();

  var newAmount = prompt("Montant");
  if(newAmount === null || newAmount.trim() === "") return;

  jeux.forEach(function(j){
    if(j.loterie === loterieName){
      j.montant = parseFloat(newAmount) || 0;
    }
  });

  renderJeux();
  updateFields();
}

function modifierLoterieGroup(loterieName){
  closeGroupMenu();

  var oldValidateLoteries = validateLoteries;
  var anciensJeux = jeux.filter(function(j){
    return j.loterie === loterieName;
  });

  selectedLoteries = [loterieName];
  activeField = "loterie";

  validateLoteries = function(){
    oldValidateLoteries();

    if(selectedLoteries.length > 0 && anciensJeux.length > 0){
      jeux = jeux.filter(function(j){
        return j.loterie !== loterieName;
      });

      anciensJeux.forEach(function(oldGame){
        selectedLoteries.forEach(function(newLot){
          mergeOrPushGame({
            type: oldGame.type,
            numero: oldGame.numero,
            loterie: newLot,
            montant: oldGame.montant
          });
        });
      });

      renderJeux();
      updateFields();
    }

    validateLoteries = oldValidateLoteries;
  };

  openLoterieModal();
}

function supprimerLoterieGroup(loterieName){
  closeGroupMenu();

  if(confirm("Éliminer les jeux de cette loterie ?")){
    jeux = jeux.filter(function(j){
      return j.loterie !== loterieName;
    });

    renderJeux();
    updateFields();
  }
}


function buildPayloadGames(){
 return jeux.map(function(j){
   return {
     type: j.type,
     numero: j.numero,
     loterie: j.loterie,
     montant: Number(j.montant || 0)
   };
 });
}

function buildPrintableTextFromTicket(ticket){
  if(!ticket || !Array.isArray(ticket.jeux)) return "";

  function fit(v, n){
    v = String(v || "");

    while(v.length < n){
      v += " ";
    }

    return v;
  }

  function formatType(typeRaw){
  typeRaw = String(typeRaw || "").toUpperCase();

  if(typeRaw === "BOR") return "Borlette";
  if(typeRaw === "MAR") return "Mariage";
  if(typeRaw === "L41") return "Loto4";

  return typeRaw;
}

  var sellerConfig =
(
  ticket &&
  ticket.vendeurConfig
)
? ticket.vendeurConfig
: {};

  var lines = [];
  var groups = {};
  var order = [];

  lines.push("NUMBER ONE LOTO 2");
  lines.push("SELLER " + String(ticket.vendeurNom || ticket.vendeur || ""));
  lines.push("TICKET");
  lines.push(String(ticket.id || ticket.ticketId || ticket.serial || ""));
  lines.push(
    "DATE " +
    String(
      ticket.createdAtLabel ||
      ((ticket.dateLabel || "") + " " + (ticket.timeLabel || ""))
    ).trim()
  );

  lines.push("");

  // NBL_WA_DRAW_GROUPS_V1
  const paid = new Map(), free = new Map();
  ticket.jeux.forEach(function(j){
    const lot = String(j.loterie || j.loteria || "").trim().toUpperCase() || "SANS TIRAGE";
    const type = formatType(j.type);
    const numero = String(j.numero == null ? "" : j.numero).trim();
    if(j.gratis === true || j.free === true){
      if(!free.has(lot)) free.set(lot, []);
      free.get(lot).push({type,numero,gratis:true});
      return;
    }
    if(!paid.has(lot)) paid.set(lot,new Map());
    const rows = paid.get(lot), key = JSON.stringify([type,numero]);
    if(!rows.has(key)) rows.set(key,{type,numero,montant:0});
    rows.get(key).montant += Number(j.montant || 0);
  });
  function showRows(names,rows){
    names.forEach(function(name){lines.push(name);});
    lines.push("");
    rows.forEach(function(g){
      lines.push(fit(g.type,10)+" "+fit(g.numero,8)+" "+(g.gratis?"Gratis":g.montant.toFixed(2)));
    });
    lines.push("");
  }
  const names = Array.from(paid.keys()), first = paid.get(names[0]);
  const together = names.length>1 && names.every(function(name){
    const rows=paid.get(name);
    return rows.size===first.size && Array.from(first.keys()).every(function(key){
      return rows.has(key) && rows.get(key).montant===first.get(key).montant;
    });
  });
  if(together) showRows(names,first);
  else paid.forEach(function(rows,name){showRows([name],rows);});
  free.forEach(function(rows,name){showRows([name],rows);});

  lines.push(
    "TOTAL: " +
    Number(ticket.total || 0).toFixed(2) +
    " "
  );

 var footerMessage =
(
  sellerConfig &&
  sellerConfig.usarMensajeTicket &&
  sellerConfig.mensajeTicket
)
? sellerConfig.mensajeTicket
: "";

if(footerMessage){
  lines.push("");
  lines.push(String(footerMessage));
}

 var code = String.fromCharCode(96) + String.fromCharCode(96) + String.fromCharCode(96);
return code + "\\n" + lines.join("\\n") + "\\n" + code;

}


const pendingTicketKey = "pendingTicket_" + sellerId;

function resetAfterSend(){
  localStorage.removeItem(pendingTicketKey);
  localStorage.setItem(
    "selectedLoteries_" + sellerId,
    JSON.stringify(selectedLoteries)
  );

  jeux = [];
  numero = "";
  montant = "";
  cursorNumero = 0;
  cursorMontant = 0;
  activeField = "numero";

  renderJeux();
  updateFields();
}

async function saveCurrentTicket(channel){
  let demande;

  try {
    const saved = localStorage.getItem(pendingTicketKey);

    if (saved) {
  demande = JSON.parse(saved);
} else {
      if (!jeux.length) {
        alert("Pa gen jwèt pou voye.");
        return null;
      }

      demande = {
        sellerId: sellerId,
        sellerName: sellerName,
        jeux: buildPayloadGames(),
        channel: channel || "MANUEL",
        clientRequestId:
          sellerId + "-" + Date.now() + "-" + Math.random().toString(36).slice(2)
      };

      localStorage.setItem(pendingTicketKey, JSON.stringify(demande));
    }
  } catch (err) {
    alert("Machin nan pa ka sove oswa reli vant lan.");
    return null;
  }

  try {
    const response = await fetch("/api/tickets", {
      credentials: "same-origin",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(demande)
    });

    const data = await response.json();

    if (response.ok && data.ok && data.ticket && data.ticket.id) {
      return data.ticket;
    }

    if (response.status < 500 && data.ok === false) {
      localStorage.removeItem(pendingTicketKey);
      alert(data.message || "Sèvè a refize tikè a.");
      return null;
    }
  } catch (err) {
    // Sèvè a ka deja anrejistre tikè a menm si repons lan pèdi.
  }

  alert("Vant lan poko konfime. Peze ankò pou reprann menm tikè a.");
  return null;
}

/* NBL_DESKTOP_PRINT_V12: dedicated desktop HTML receipt; Android unchanged. */
function nblDesktopPrint(text){
  if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    alert("Printer Android pa disponible");
    return Promise.resolve(false);
  }
  return new Promise(function(resolve,reject){
    var frame=document.createElement('iframe');
    frame.style.cssText='position:fixed;left:-10000px;top:0;width:80mm;height:200mm;border:0';
    document.body.appendChild(frame);
    var win=frame.contentWindow,doc=frame.contentDocument;
    function cleanup(){frame.remove();}
    async function render(){
      doc.open();
      doc.write('<!doctype html><html><head><meta charset="UTF-8"><title>Ticket</title><style>@page{margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;background:white;color:black}body{width:72mm;margin:0 auto;padding:1mm 1mm 4mm;font-family:Arial,Helvetica,sans-serif;font-size:10pt;font-weight:400;line-height:1.25}.logo{display:block;max-width:46mm;max-height:26mm;margin:0 auto 1mm;filter:grayscale(1) brightness(0.85) contrast(1.15)}.brand{text-align:left;font-size:10pt;font-weight:400;margin-bottom:0}.line{overflow-wrap:anywhere;white-space:pre-wrap}.id{font-size:9pt}.rule{border-top:1px dashed black;margin:1.3mm 0}.draw{text-align:center;font-size:12pt;font-weight:700}.pairs{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:5mm;row-gap:0.7mm}.pair{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:1mm;font-family:Arial Narrow,Helvetica Neue,Arial,sans-serif;font-size:12pt;font-weight:400;align-items:baseline;break-inside:avoid}.pair span{overflow-wrap:anywhere}.pair span:last-child{text-align:right}.head{font-family:Arial,Helvetica,sans-serif;font-size:8pt}.total{text-align:right;font-size:17pt;font-weight:700}.footer{text-align:center;white-space:pre-wrap;overflow-wrap:anywhere}.blank{height:1mm}</style></head><body></body></html>');
      doc.close();
      try{
        var r=await fetch('/api/vendor/config', {credentials: 'same-origin'});var cfg=await r.json();
        if(cfg.ticketLogo){
          var url=new URL(cfg.ticketLogo,window.location.origin);
          if(url.origin===window.location.origin || url.protocol==='https:'){
            await new Promise(function(done){var im=doc.createElement('img');im.className='logo';var timer=setTimeout(function(){im.remove();done();},3000);im.onload=function(){clearTimeout(timer);done();};im.onerror=function(){clearTimeout(timer);im.remove();done();};doc.body.appendChild(im);im.src=url.href;});
          }
        }
      }catch(e){}
      var lines=String(text).split(String.fromCharCode(92)+'r').join('').split(String.fromCharCode(92)+'n').join(String.fromCharCode(10)).split(String.fromCharCode(13)).join('').split(String.fromCharCode(10));
      function add(cls,value){var el=doc.createElement('div');el.className=cls;el.textContent=value;doc.body.appendChild(el);return el;}
      var groups=[], names=[], rows=[], footer=[], totalLine=null, started=false, ended=false;
      function flush(){if(rows.length){groups.push({names:names.slice(),rows:rows.slice()});names=[];rows=[];}}
      lines.forEach(function(raw,i){
        var line=raw.trim();
        if(i===0){add('brand',line);return;}
        if(ended){if(line)footer.push(line);return;}
        if(line.indexOf('TOTAL:')===0){flush();totalLine=line.split('$').join('');ended=true;return;}
        if(/^[-]{5,}$/.test(line)){started=true;return;}
        if(!line)return;
        if(!started){add('line',line);return;}
        var parts=line.split(/ {2,}/);
        if(parts.length===3 && /^[0-9]+([.][0-9]+)?$|^Gratis$/i.test(parts[2])){
          var type=parts[0].toUpperCase(), num=parts[1];
          if(type==='MARIAGE'||type==='MAR')num=num.split('*').join('-');
          else if(type==='L3'||type==='LOTO3'||type==='LOTO4'||type==='L41') {if(!num.endsWith('S'))num+='S';}
          else if(type!=='BORLETTE'&&type!=='BOR')num+=' '+parts[0];
          rows.push([num,parts[2]]);return;
        }
        if(rows.length)flush();
        names.push(line);
      });
      flush();
      if(!totalLine || !groups.length || groups.some(function(g){return !g.names.length;}))throw new Error('Ticket format invalid');
      var calculated=groups.reduce(function(sum,g){return sum+g.names.length*g.rows.reduce(function(n,r){return n+(Number(r[1])||0);},0);},0);
      if(Math.abs(calculated-parseFloat(totalLine.slice(6)))>0.005 || !Number.isFinite(parseFloat(totalLine.slice(6))))throw new Error('Ticket total mismatch');
      function cell(parent,number,amount,head){var el=doc.createElement('div');el.className='pair'+(head?' head':'');[number,amount].forEach(function(v){var s=doc.createElement('span');s.textContent=v;el.appendChild(s);});parent.appendChild(el);}
      // NBL_DESKTOP_GROUP_IDENTICAL
      var displayGroups=[], signatures=new Map();
      groups.forEach(function(g){
        var key=JSON.stringify(g.rows.map(function(r){return JSON.stringify([r[0],r[1].toLowerCase()==='gratis'?'Gratis':Number(r[1])]);}).sort());
        var existing=signatures.get(key);
        if(existing){existing.names=existing.names.concat(g.names);}
        else {var entry={names:g.names.slice(),rows:g.rows};signatures.set(key,entry);displayGroups.push(entry);}
      });
      displayGroups.forEach(function(g){
        var subtotal=g.rows.reduce(function(sum,r){return sum+(Number(r[1])||0);},0);
        add('rule','');
        g.names.forEach(function(name){add('draw',name+' ('+subtotal.toFixed(2)+')');});
        add('rule','');
        var grid=add('pairs','');cell(grid,'Number','Amount',true);cell(grid,'Number','Amount',true);
        g.rows.forEach(function(r){cell(grid,r[0],r[1],false);});
      });
      add('rule','');add('total',totalLine);add('rule','');
      footer.forEach(function(line){add('footer',line);});
      win.addEventListener('afterprint',function(){setTimeout(cleanup,1000);},{once:true});
      await new Promise(function(done){setTimeout(done,200);});
      win.focus();win.print();resolve(true);setTimeout(cleanup,300000);
    }
    render().catch(function(err){cleanup();reject(err);});
  });
}

let submittingPrint = false;

/* NBL_WEBVIEW_COMPLETE_V2 */
function submitPrint(){

  if(submittingPrint) return;

  if(jeux.length === 0){
    alert("Pa gen jwèt pou enprime.");
    return;
  }

  submittingPrint = true;
showTicketLoading();

  saveCurrentTicket("PRINT").then(function(ticket){
    if(!ticket || !ticket.id){
      submittingPrint = false;
      hideTicketLoading();
      


      if(ticket && ticket.message){
        alert(ticket.message);
      }

      return;
    }

    var printUrl =
      "/print?ticketId=" + encodeURIComponent(ticket.id) +
      "&sellerId=" + encodeURIComponent(sellerId);

    fetch(printUrl, { credentials: "same-origin" })
      .then(function(r){
        if(!r.ok) throw new Error("HTTP " + r.status);
        return r.text();
      })
      .then(function(html){
        var doc = new DOMParser().parseFromString(html, "text/html");
        var text = doc.body.innerText.trim();

        if(window.AndroidPrinter && typeof AndroidPrinter.printTicket === "function"){
          AndroidPrinter.printTicket(text);
        }else{
          return nblDesktopPrint(text).then(function(){
            loadBillets();
            resetAfterSend();
          }).catch(function(err){
            loadBillets();
            resetAfterSend();
            console.error(err);
            alert("Tikè a anrejistre. Ale nan Billets pou re-enprime li.");
          });
        }

        loadBillets();
        resetAfterSend();
      })
      .then(function(){
        setTimeout(function(){ submittingPrint = false; hideTicketLoading(); }, 1500);
      }, function(err){
        submittingPrint = false;
        hideTicketLoading();
        console.error(err);
        alert("Tikè a anrejistre. Ale nan Billets pou re-enprime li.");
      });

  }).catch(function(err){
    submittingPrint = false;
    hideTicketLoading();
    console.error(err);
    alert("Erreur impression");
  });
}

let submittingWhatsApp = false;

/* NBL: imaj resi WhatsApp */
function makeWhatsAppReceiptCanvas(text){
  const lines = String(text).replace(/\\r\\n?/g, "\\n").split("\\n");
  const fence = String.fromCharCode(96).repeat(3);
  if(lines[0] === fence) lines.shift();
  if(lines[lines.length - 1] === fence) lines.pop();

  const width = 720, pad = 32, bodyWidth = width - pad * 2;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if(!ctx || !lines.some(line => line.trim())) throw new Error("Tikè vid.");
  const jobs = [];
  let y = 31;

  function write(value, size, weight, align, x, max, height){
    const str = String(value).trim();
    if(!str) { y += height; return; }
    const font = weight + " " + size + "px Arial, sans-serif";
    ctx.font = font;
    const wrapped = [];
    let line = "";
    for(const word of str.split(/\\s+/)){
      const joined = line ? line + " " + word : word;
      if(ctx.measureText(joined).width <= max) { line = joined; continue; }
      if(line) wrapped.push(line);
      line = "";
      for(const ch of word){
        if(line && ctx.measureText(line + ch).width > max) { wrapped.push(line); line = ""; }
        line += ch;
      }
    }
    if(line) wrapped.push(line);
    for(const part of wrapped){
      jobs.push({ str: part, font, align, x, y, max });
      y += height;
    }
  }

  function rule(){
    jobs.push({ rule: true, y: y + 7 });
    y += 27;
  }

  const totalIndex = lines.findIndex(line => /^TOTAL\\s*:/i.test(line));
  const ticketLabelIndex = lines.findIndex(line => line.trim() === "TICKET");
  const dateIndex = lines.findIndex(line => /^DATE\\s/i.test(line));
  const headerEnd = dateIndex >= 0 ? dateIndex + 1 : Math.max(1, ticketLabelIndex + 2);
  const ticketCode = ticketLabelIndex >= 0 ? (lines[ticketLabelIndex + 1] || "").trim() : "";
  for(let i = 0; i < headerEnd; i++){
    if(i === ticketLabelIndex && ticketCode) continue;
    const value = lines[i];
    if(value == null) continue;
    const ticketId = i === ticketLabelIndex + 1 && ticketCode;
    write(value, i === 0 ? 39 : ticketId ? 32 : 27, i === 0 || ticketId ? 700 : 400, "center", width/2, bodyWidth, i === 0 ? 52 : 38);
  }
  rule();
  const bodyEnd = totalIndex < 0 ? lines.length : totalIndex;
  // NBL_WA_TWO_COLUMNS_V2
  const groups = [];
  let names = [], rows = [];
  function flush(){
    if(rows.length){ groups.push({names:names.slice(),rows:rows.slice()}); names=[]; rows=[]; }
  }
  for(let i=headerEnd;i<bodyEnd;i++){
    const line=lines[i].trim();
    if(!line || /^[-]{5,}$/.test(line)) continue;
    const row=/^(.+?)\\s+(\\S+)\\s+(Gratis|[+-]?\\d[\\d,.]*)$/i.exec(line);
    if(!row){ if(rows.length) flush(); names.push(line); continue; }
    const type=row[1].toUpperCase();
    let num=row[2];
    if(type==='MARIAGE'||type==='MAR') num=num.split('*').join('-').split('x').join('-');
    else if(['L3','LOTO3','LOTO4','L41'].includes(type)){if(!num.endsWith('S'))num+='S';}
    else if(type!=='BORLETTE'&&type!=='BOR')num+=' '+row[1];
    rows.push([num,row[3]]);
  }
  flush();
  const mid=width/2, gap=12, half=mid-pad-gap;
  function pair(row,x,head){
    const top=y;
    write(row[0],head?23:29,400,'left',x,half-112,head?34:35);
    const bottom=y; y=top;
    write(row[1],head?23:29,400,'right',x+half-(x===pad?16:0),106,head?34:35); // NBL_WA_AMOUNT_GAP_V1
    y=Math.max(y,bottom);
  }
  groups.forEach(function(g){
    const subtotal=g.rows.reduce((n,r)=>n+(Number(r[1].split(',').join(''))||0),0);
    g.names.forEach(name=>write(name+' ('+subtotal.toFixed(2)+')',29,700,'center',mid,bodyWidth,40));
    rule();
    let top=y; pair(['Number','Amount'],pad,true); let bottom=y; y=top;
    pair(['Number','Amount'],mid+gap,true); y=Math.max(y,bottom);
    for(let i=0;i<g.rows.length;i+=2){
      top=y; pair(g.rows[i],pad,false); bottom=y;
      if(g.rows[i+1]){y=top;pair(g.rows[i+1],mid+gap,false);}
      y=Math.max(y,bottom);
    }
    if(g!==groups[groups.length-1]) rule();
  });
  if(totalIndex >= 0){
    rule();
    const total = lines[totalIndex].trim().match(/^(TOTAL\\s*:)(.*)$/i);
    const start = y;
    write(total[1], 35, 700, "left", pad, 230, 46);
    y = start;
    write(total[2], 35, 700, "right", width-pad, bodyWidth - 235, 46);
    y += 17;
    for(const line of lines.slice(totalIndex + 1)){
      if(line.trim()) write(line, 26, 400, "center", width/2, bodyWidth, 33);
      else if(y > start + 63) y += 13;
    }
  }

  // Code 128-B: checksum and bar widths from the standard symbol table.
  if(/^[\\x20-\\x7e]{1,48}$/.test(ticketCode)){
    const patterns = "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112".split(" ");
    const values = Array.from(ticketCode, ch => ch.charCodeAt(0) - 32);
    const check = (104 + values.reduce((sum, code, i) => sum + code * (i + 1), 0)) % 103;
    const bars = [104].concat(values, [check, 106]).map(code => patterns[code]).join("");
    const modules = Array.from(bars).reduce((sum, n) => sum + Number(n), 0);
    const unit = Math.floor((bodyWidth - 30) / (modules + 20));
    if(unit >= 1){
      jobs.push({ bars, unit, x: Math.floor((width - modules*unit) / 2), y: y+20 });
      y += 94;
    }
  }

  const height = y + 32;
  const scale = Math.min(1.5, 8000 / height);
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = "top";
  for(const item of jobs){
    if(item.rule){
      ctx.beginPath(); ctx.strokeStyle = "#333"; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
      ctx.moveTo(pad, item.y); ctx.lineTo(width-pad, item.y); ctx.stroke(); ctx.setLineDash([]);
    }else if(item.bars){
      ctx.fillStyle = "#111";
      let x = item.x;
      Array.from(item.bars).forEach(function(n, i){
        const w = Number(n) * item.unit;
        if(i % 2 === 0) ctx.fillRect(x, item.y, w, 62);
        x += w;
      });
    }else{
      ctx.fillStyle = "#141414"; ctx.textAlign = item.align; ctx.font = item.font;
      ctx.fillText(item.str, item.x, item.y, item.max);
    }
  }
  return canvas;
}

function openWhatsAppReceiptImage(text, ticketId){
  const canvas = makeWhatsAppReceiptCanvas(text);
  const existing = document.getElementById("nblWhatsAppReceipt");
  if(existing) existing.remove();
  const dialog = document.createElement("dialog");
  dialog.id = "nblWhatsAppReceipt";
  dialog.setAttribute("aria-label", "Tikè WhatsApp");
  dialog.style.cssText = "width:min(94vw,560px);max-width:94vw;max-height:90vh;padding:14px;border:0;border-radius:12px;background:#1f2338;color:#fff;box-sizing:border-box;";
  const controls = document.createElement("div");
  controls.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px;";
  function control(label){
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.style.cssText = "padding:9px;border-radius:7px;cursor:pointer;";
    controls.append(button);
    return button;
  }
  const share = control("Pataje imaj");
  const save = control("Sove PNG");
  const close = control("Fèmen");
  share.disabled = save.disabled = true;
  const message = document.createElement("div");
  message.setAttribute("role", "status");
  message.style.cssText = "margin:8px 0;font:14px Arial,sans-serif;";
  const img = document.createElement("img");
  img.alt = "Imaj tikè a";
  img.style.cssText = "display:block;width:100%;height:auto;background:white;";
  dialog.append(controls, message, img);
  document.body.append(dialog);
  let imageUrl = "", file = null;
  const filename = "tike-" + (String(ticketId || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 64) || "whatsapp") + ".png";
  close.onclick = function(){ dialog.close(); };
  dialog.addEventListener("close", function(){
    if(imageUrl) URL.revokeObjectURL(imageUrl);
    dialog.remove();
  }, { once: true });
  save.onclick = function(){
    if(!imageUrl) return;
    const link = document.createElement("a");
    link.href = imageUrl;
    link.download = filename;
    document.body.append(link); link.click(); link.remove();
  };
  share.onclick = async function(){
    if(!file) return;
    try{
      await navigator.share({ files: [file] });
    }catch(err){
      if(err.name !== "AbortError") message.textContent = "Peze Sove PNG, epi ajoute imaj la nan WhatsApp.";
    }
  };
  dialog.showModal();
  message.textContent = "Imaj la ap prepare…";
  canvas.toBlob(function(blob){
    if(!dialog.isConnected) return;
    if(!blob){
      message.textContent = "Pa ka prepare imaj la. Tikè a deja anrejistre.";
      return;
    }
    imageUrl = URL.createObjectURL(blob);
    img.src = imageUrl;
    save.disabled = false;
    try{
      file = new File([blob], filename, { type: "image/png" });
      share.disabled = !navigator.canShare || !navigator.share || !navigator.canShare({ files: [file] });
    }catch(err){ share.disabled = true; }
    message.textContent = share.disabled
      ? "Peze Sove PNG, epi ajoute imaj la nan WhatsApp."
      : "Peze Pataje imaj, epi chwazi WhatsApp.";
  }, "image/png");
}

/* NBL_WHATSAPP_NATIVE_SHARE */
function sendWhatsAppReceipt(text, ticketId){
  const bridge = window.NblWhatsAppImage;
  if(!bridge || typeof bridge.postMessage !== "function"){
    openWhatsAppReceiptImage(text, ticketId);
    return;
  }
  const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  const png = makeWhatsAppReceiptCanvas(text).toDataURL("image/png");
  if(png.length > 5500000){
    openWhatsAppReceiptImage(text, ticketId);
    return;
  }
  bridge.onmessage = function(event){
    if(event.data === id + ":ok"){
      bridge.onmessage = null;
    }else if(event.data === id + ":fallback"){
      bridge.onmessage = null;
      openWhatsAppReceiptImage(text, ticketId);
    }
  };
  try{
    bridge.postMessage(JSON.stringify({ id: id, png: png }));
  }catch(err){
    bridge.onmessage = null;
    openWhatsAppReceiptImage(text, ticketId);
  }
}

function shareWhatsApp(){

  if(submittingWhatsApp) return;

  if(jeux.length === 0){
    alert("Pa gen jwèt pou voye.");
    return;
  }

  submittingWhatsApp = true;

  saveCurrentTicket("WHATSAPP").then(function(ticket){

    if(!ticket){
      submittingWhatsApp = false;
      return;
    }

    ticket.vendeurConfig = {
      usarMensajeTicket: true,
      mensajeTicket:
        (sellerConfig && sellerConfig.mensajeTicket)
        ? sellerConfig.mensajeTicket
        : ""
    };

    var text = buildPrintableTextFromTicket(ticket);

    localStorage.setItem("selectedLoteries_" + sellerId, JSON.stringify(selectedLoteries));

    loadBillets();
    resetAfterSend();

    try{
      sendWhatsAppReceipt(text, ticket.id || ticket.ticketId || ticket.serial);
    }catch(error){
      console.error(error);
      alert("Pa ka prepare imaj la. Tikè a deja anrejistre.");
    }

    setTimeout(function(){
      submittingWhatsApp = false;
    }, 1500);

  }).catch(function(err){
    submittingWhatsApp = false;
    alert("Erreur WhatsApp");
  });
}

function filterTransactions(list, vendor, start, end){
  return list.filter(t => {
    const okVendor = !vendor || t.vendorId === vendor;

    const d = new Date(t.fecha);
    const okDate =
      (!start || d >= new Date(start)) &&
      (!end || d <= new Date(end));

    return okVendor && okDate;
  });
}

function openOptions(){
 document.getElementById("drawer").classList.remove("open");
 document.getElementById("optionsSheet").classList.add("open");
 document.getElementById("overlay").classList.add("show");
}

function closeOptions(){
 var sheet = document.getElementById("optionsSheet");
 var overlay = document.getElementById("overlay");

 if(sheet) sheet.classList.remove("open");

 var drawerOpen = document.getElementById("drawer") && document.getElementById("drawer").classList.contains("open");
 var modalOpen = document.getElementById("loterieModal") && document.getElementById("loterieModal").classList.contains("show");

 if(!drawerOpen && !modalOpen && overlay){
   overlay.classList.remove("show");
 }
}

function deleteAllGames(){
 jeux = [];
 closeOptions();
 document.getElementById("overlay").classList.remove("show");
 renderJeux();
 updateFields();
}

function switchPage(pageId, el){
  if(pageId === "billetsPage" && currentPageName === "billetsPage"){
    pageId = "salePage";
  }

  currentPageName = pageId;

  document.querySelectorAll(".page").forEach(function(p){
    p.classList.remove("active");
  });

  document.getElementById(pageId).classList.add("active");

  document.querySelectorAll(".nav-item").forEach(function(n){
    n.classList.remove("active");
  });

  if(el) el.classList.add("active");

    if(pageId === "billetsPage"){
    loadBillets();
  }
if(pageId === "rapportsPage"){
  renderRapports();
}
}

function statusClass(status){
 var s = String(status || "").toUpperCase();
 if(s === "GANYE") return "st-ganye";
 if(s === "PEDI") return "st-pedi";
 if(s === "ANILE") return "st-anile";
 return "st-anatan";
}

function statusLabel(status){
 var s = String(status || "").toUpperCase();
 if(s === "GANYE") return "GANYE";
 if(s === "PEDI") return "PEDI";
 if(s === "ANILE") return "ANILE";
 return "AN ATAN";
}

function loadBillets(){
 var dateParam = "&date=" + encodeURIComponent(nblBilletsSelectedDate || nblVendorNY().iso);

 fetch("/api/vendor/" + encodeURIComponent(sellerId) + "/tickets?ts=" + Date.now() + dateParam, {
  credentials: "same-origin",
  cache: "no-store"
})
 .then(function(res){ return res.json(); })
 .then(function(rows){
  savedTickets = Array.isArray(rows) ? rows : [];
  renderBillets();
  renderRapports();
 })
 .catch(function(){
  savedTickets = [];
  renderBillets();
  renderRapports();
 });
}

var selectedTicketToCopy = null;
var copyMode = false;

function feedbackTouch(){
  if(navigator.vibrate){
    navigator.vibrate(40);
  }
}

function rePrintTicket(ticketId){
  if(!ticketId){
    alert("Ticket ID pa valid");
    return;
  }

  var printUrl =
    "/print?ticketId=" + encodeURIComponent(ticketId) +
    "&sellerId=" + encodeURIComponent(sellerId);

  fetch(printUrl, { credentials: "same-origin" })
    .then(function(r){
      if(!r.ok) throw new Error("HTTP " + r.status);
        return r.text();
    })
    .then(function(html){
      var doc = new DOMParser().parseFromString(html, "text/html");
      var text = doc.body.innerText.trim();

      if(window.AndroidPrinter && typeof AndroidPrinter.printTicket === "function"){
        AndroidPrinter.printTicket(text);
      }else{
        return nblDesktopPrint(text);
      }
    })
    .catch(function(err){
      console.error(err);
      alert("Erreur impression");
    });
}


function renderBillets(){
  var wrap = document.getElementById("billetsWrap");

  function fmt(v){
  return Number(v || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}


  if(!savedTickets.length){
    wrap.innerHTML = '<div class="empty-zone">Pa gen billet</div>';
    return;
  }

  wrap.innerHTML = "";

  savedTickets.forEach(function(t){
    var card = document.createElement("div");
    card.className = "billet-card";

    var premioTotal = Number(t.premio || 0);
      var premioTxt = premioTotal > 0 && t.status !== "ANILE"
  ? '<div class="billet-meta" style="font-weight:800;color:#157347;">Gain total: ' + fmt(premioTotal) + '</div>'
  : '';

   card.innerHTML =
  '<div class="billet-head">' +
    '<div>' +
      '<div class="billet-code">#' + t.id + '</div>' +
      '<div class="billet-meta">' +
        (
          t.createdAtLabel ||
          (
            new Date(t.createdAt || Date.now()).toLocaleDateString("fr-FR") +
            " " +
            new Date(t.createdAt || Date.now()).toLocaleTimeString("fr-FR", {
              hour:"2-digit",
              minute:"2-digit",
              second:"2-digit"
            })
          )
        ) +
      '</div>' +
      '<div class="billet-meta">Total: ' + fmt(t.total) + '</div>' +
      premioTxt +
    '</div>' +
    '<div class="status-badge ' + statusClass(t.status) + '">' + statusLabel(t.status) + '</div>' +
  '</div>';

    if(Array.isArray(t.jeux)){
t.jeux.forEach(function(j){

      var statusTxt = String(t.status || "").toUpperCase().trim();
  var isAnile = statusTxt === "ANILE" || statusTxt === "ANULE" || statusTxt === "ANULADO";

  var gain = Number(j.gain || 0);

  var row = document.createElement("div");
        row.className = "billet-game";

        row.innerHTML =
          '<div>' + (j.type === "L41" ? "Loto4" : j.type) + '</div>' +
          '<div>' +
            j.numero + ' - ' + j.loterie +
            (!isAnile && gain > 0
              ? ' <span style="background:#d1f7de;color:#157347;font-size:12px;font-weight:900;padding:2px 6px;border-radius:8px;margin-left:6px;">+' + fmt(gain) + '</span>'
              : '') +
          '</div>' +
          '<div style="text-align:right">' + fmt(j.montant) + '</div>';

        card.appendChild(row);
      });
    }

    var actions = document.createElement("div");
    actions.className = "billet-actions";
actions.style.gridTemplateColumns = "1fr 1fr 1fr 1.25fr 1fr";
actions.innerHTML =
  '<button class="small-btn btn-green">COPIE</button>' +
  '<button class="small-btn btn-yellow">LOTERIE</button>' +
  '<button class="small-btn btn-yellow">MONTANT</button>' +
  '<button class="small-btn btn-gray">PRINT</button>' +
  '<button class="small-btn btn-gray">ANILE</button>';

    var btns = actions.querySelectorAll("button");

    btns[0].onclick = function(e){
      e.stopPropagation();
      feedbackTouch();
      copyFromTicket(t);
    };

    btns[1].onclick = function(e){
      e.stopPropagation();
      feedbackTouch();
      selectedTicketToCopy = t;
      copyMode = true;
      selectedLoteries = [];
      activeField = "loterie";
      updateFields();
      openLoterieModal();
    };

    btns[2].onclick = function(e){
      e.stopPropagation();
      feedbackTouch();

      var newMontant = prompt("Mete nouvo montant lan:");
      if(newMontant === null) return;

      newMontant = Number(newMontant || 0);
      if(newMontant <= 0){
        alert("Montant pa valid");
        return;
      }

      copyFromTicketWithMontant(t, newMontant);
    };

  btns[3].onclick = function(e){
  e.preventDefault();
  e.stopPropagation();
  feedbackTouch();

  setTimeout(function(){
    rePrintTicket(t.id || t.ticketId || t.serial);
  }, 80);
};

btns[4].onclick = function(e){
  e.stopPropagation();
  feedbackTouch();

  if(confirm("Ou sèten ou vle anile ticket sa?")){
    updateTicketStatus(t.id, "ANILE");
  }
};

    card.appendChild(actions);
    wrap.appendChild(card);
  });
}


function copyFromTicket(ticket){
  if(!ticket || !Array.isArray(ticket.jeux)){
    alert("Ticket pa valid");
    return;
  }

  jeux = [];
  selectedLoteries = [];
  numero = "";
  montant = "";
  cursorNumero = 0;
  cursorMontant = 0;
  activeField = "numero";

 (ticket.jeux || [])
.filter(j => Number(j.montant || 0) > 0)
.forEach(function(j){
    jeux.push({
      type: j.type,
      numero: j.numero,
      loterie: j.loterie,
      montant: Number(j.montant || 0)
    });

    if(selectedLoteries.indexOf(j.loterie) < 0){
      selectedLoteries.push(j.loterie);
    }
  });

  renderJeux();
  updateFields();
  switchPage("salePage", document.getElementById("nav-billets"));
}

function copyFromTicketWithMontant(ticket, newMontant){
  if(!ticket || !Array.isArray(ticket.jeux)){
    alert("Ticket pa valid");
    return;
  }

  jeux = [];
  selectedLoteries = [];
  numero = "";
  montant = "";
  cursorNumero = 0;
  cursorMontant = 0;
  activeField = "numero";

 (ticket.jeux || [])
.filter(j => Number(j.montant || 0) > 0)
.forEach(function(j){
    jeux.push({
      type: j.type,
      numero: j.numero,
      loterie: j.loterie,
      montant: Number(newMontant || 0)
    });

    if(selectedLoteries.indexOf(j.loterie) < 0){
      selectedLoteries.push(j.loterie);
    }
  });

  renderJeux();
  updateFields();
  switchPage("salePage", document.getElementById("nav-billets"));
}

function validateLoteries(){
  document.getElementById("loterieModal").classList.remove("show");
  document.getElementById("overlay").classList.remove("show");

  if(selectedLoteries.length === 0){
    activeField = "loterie";
    updateFields();
    openLoterieModal();
    return;
  }

  if(copyMode && selectedTicketToCopy){
    jeux = [];
    numero = "";
    montant = "";
    cursorNumero = 0;
    cursorMontant = 0;
    activeField = "numero";

var deja = {};

(selectedTicketToCopy.jeux || [])
.filter(function(j){
  return Number(j.montant || 0) > 0;
})
.forEach(function(j){

  var keySource =
    String(j.type || "").trim().toUpperCase() + "|" +
    String(j.numero || "").trim() + "|" +
    Number(j.montant || 0);

  if(deja[keySource]) return;
  deja[keySource] = true;

  selectedLoteries.forEach(function(lot){
    jeux.push({
      type: j.type,
      numero: j.numero,
      loterie: lot,
      montant: Number(j.montant || 0)
    });
  });

});

    copyMode = false;
    selectedTicketToCopy = null;

    renderJeux();
    updateFields();
    switchPage("salePage", document.getElementById("nav-billets"));
    return;
  }

  activeField = "montant";
  cursorMontant = montant.length;
  updateFields();
}

function cleanTicketId(v){
  return String(v || "")
    .trim()
    .replace(/^#/, "")
    .replace(/\s+/g, "");
}

function handleCopyButton(){
  var val = document.getElementById("copyTicketId").value.trim();

  if(!val){
    alert("Mete nimewo ticket la");
    return;
  }

  var cleanInput = cleanTicketId(val);

  fetch("/api/vendor/" + encodeURIComponent(sellerId) + "/tickets?reload=" + Date.now(), {credentials: "same-origin"})
  .then(function(res){ return res.json(); })
  .then(function(rows){
    if(!Array.isArray(rows)) rows = [];

    var found = rows.find(function(t){
      var id1 = cleanTicketId(t.id);
      var id2 = cleanTicketId(t.serial);
      var id3 = cleanTicketId(t.ticketId);

      return id1 === cleanInput || id2 === cleanInput || id3 === cleanInput;
    });

    if(!found){
      alert("Ticket pa jwenn");
      return;
    }

    if(!Array.isArray(found.jeux)){
      alert("Ticket sa pa gen jwèt ladanl");
      return;
    }

    jeux = [];
    selectedLoteries = [];
    numero = "";
    montant = "";
    cursorNumero = 0;
    cursorMontant = 0;
    activeField = "numero";

    (found.jeux || [])
.filter(j => Number(j.montant || 0) > 0)
.forEach(function(j){
      jeux.push({
        type: j.type,
        numero: j.numero,
        loterie: j.loterie,
        montant: Number(j.montant || 0)
      });

      if(selectedLoteries.indexOf(j.loterie) < 0){
        selectedLoteries.push(j.loterie);
      }
    });

    renderJeux();
    updateFields();

    switchPage("salePage", document.getElementById("nav-billets"));
  })
  .catch(function(){
    alert("Erreur lecture ticket");
  });
}

function renderRapports(){
  var box = document.getElementById("rapportsPage");
  if(!box) return;

 function todayISO(){
  return nblVendorNY().iso;
}

  function fr(iso){
    var p = String(iso || "").split("-");
    return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : iso;
  }

  function fm(v){
    return Number(v || 0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
  }

  var oldStart = document.getElementById("rapportDateStart");
  var oldEnd = document.getElementById("rapportDateEnd");

  var startValue = oldStart ? oldStart.value : todayISO();
var endValue = oldEnd ? oldEnd.value : todayISO();

  fetch("/api/vendor/" + encodeURIComponent(sellerId) + "/rapport?start=" + encodeURIComponent(startValue) + "&end=" + encodeURIComponent(endValue) + "&ts=" + Date.now(), {
    credentials: "same-origin",
    cache:"no-store"
  })
  .then(function(r){ return r.json(); })
  .then(function(data){
    var vente = Number(data.vente || 0);
    var prime = Number(data.prime || 0);
    var commission = Number(data.commission || 0);
    var resultat = Number(data.resultat || 0);
    var rate = Number(data.rate || 0);

    var daysHtml = "";
    (data.byDay || []).forEach(function(d){
      var v = Number(d.vente || 0);
      var p = Number(d.prime || 0);
      var c = v * rate / 100;
      var b = v - p - c;

      daysHtml +=
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;text-align:center;font-size:18px;margin-bottom:18px;">' +
          '<div>' + fm(v) + '<div style="font-size:15px;color:#666;margin-top:4px;">' + fm(c) + '</div></div>' +
          '<div>' + fm(p) + '</div>' +
          '<div>' + fm(b) + '<div style="font-size:15px;color:#666;margin-top:4px;">' + d._id + '</div></div>' +
        '</div>';
    });

    var loterieHtml = "";
    (data.byLoterie || []).forEach(function(l){
      var v = Number(l.vente || 0);
      var p = Number(l.prime || 0);
      var b = v - p;

      loterieHtml +=
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;text-align:center;font-size:18px;margin-bottom:18px;">' +
          '<div>' + fm(v) + '</div>' +
          '<div>' + fm(p) + '</div>' +
          '<div>' + fm(b) + '<div style="font-size:15px;color:#666;margin-top:4px;">' + (l._id || "") + '</div></div>' +
        '</div>';
    });

    box.innerHTML =
      '<div style="height:100%;display:flex;flex-direction:column;background:#f5f5f5;">' +
        '<div style="height:58px;min-height:58px;background:#2f49d1;color:#fff;display:flex;align-items:center;justify-content:space-between;padding:0 14px;">' +
          '<button id="rapportBackBtn" type="button" style="background:none;border:none;color:#fff;font-size:24px;cursor:pointer;">←</button>' +
          '<div style="font-size:22px;font-weight:700;">Rapports</div>' +
          '<div style="display:flex;gap:18px;align-items:center;">' +
            '<button id="rapportPrintBtn" type="button" style="background:none;border:none;color:#fff;font-size:20px;cursor:pointer;">🖨️</button>' +
            '<button id="rapportRefreshBtn" type="button" style="background:none;border:none;color:#fff;font-size:22px;cursor:pointer;">↻</button>' +
          '</div>' +
        '</div>' +

        '<div style="padding:14px;overflow:auto;flex:1;">' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:18px;">' +
            '<input id="rapportDateStart" type="date" value="' + startValue + '" style="width:100%;border:none;border-bottom:1px solid #999;background:transparent;padding:10px 0;font-size:18px;outline:none;">' +
            '<input id="rapportDateEnd" type="date" value="' + endValue + '" style="width:100%;border:none;border-bottom:1px solid #999;background:transparent;padding:10px 0;font-size:18px;outline:none;">' +
          '</div>' +

          '<div style="background:#fff;padding:18px 16px;margin-bottom:18px;">' +
            '<div style="display:grid;grid-template-columns:1fr 1fr;row-gap:8px;font-size:18px;line-height:1.5;">' +
              '<div style="text-align:center;font-weight:700;">Ventes</div><div style="text-align:center;font-weight:700;">' + fm(vente) + '</div>' +
              '<div style="text-align:center;font-weight:700;">Prix</div><div style="text-align:center;font-weight:700;">' + fm(prime) + '</div>' +
              '<div style="text-align:center;font-weight:700;">Commission</div><div style="text-align:center;font-weight:700;">' + fm(commission) + '</div>' +
              '<div style="text-align:center;font-weight:700;">Résultat</div><div style="text-align:center;font-weight:700;">' + fm(resultat) + '</div>' +
            '</div>' +
          '</div>' +

          '<div style="background:#fff;padding:18px 16px;margin-bottom:18px;text-align:center;">' +
            '<div style="font-size:22px;font-weight:700;margin-bottom:18px;">RESUMEN POR DÍA</div>' +
            '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;text-align:center;font-size:18px;margin-bottom:14px;">' +
              '<div>VENTE</div><div>PRIME</div><div>BALANCE</div>' +
            '</div>' +
            daysHtml +
          '</div>' +

          '<div style="background:#fff;padding:18px 16px;text-align:center;">' +
            '<div style="font-size:22px;font-weight:700;margin-bottom:18px;">RESUMEN POR LOTERÍA</div>' +
            '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;text-align:center;font-size:18px;margin-bottom:14px;">' +
              '<div>VENTE</div><div>PRIME</div><div>BALANCE</div>' +
            '</div>' +
            loterieHtml +
          '</div>' +
        '</div>' +
      '</div>';

    document.getElementById("rapportBackBtn").onclick = function(){
      switchPage("billetsPage", document.getElementById("nav-billets"));
    };

    document.getElementById("rapportRefreshBtn").onclick = renderRapports;
    document.getElementById("rapportDateStart").onchange = renderRapports;
    document.getElementById("rapportDateEnd").onchange = renderRapports;

    document.getElementById("rapportPrintBtn").onclick = function(){
      var now = new Date();
      var NL = "\\n";

      function row(label, value){
        var left = "| " + String(label || "").padEnd(12, " ");
        var right = String(value || "").padStart(12, " ") + " |";
        return left + right;
      }

      var text = "";
      text += "       NUMBER ONE LOTO 2" + NL;
      text += "            RAPPORT" + NL;
      text += "            " + sellerName + NL;
      text += "   " + fr(startValue) + " / " + fr(endValue) + NL;
      text += "     [ " + now.toLocaleDateString("fr-FR") + " " + now.toLocaleTimeString("fr-FR", {
        hour: "2-digit",
        minute: "2-digit"
      }) + " ]" + NL;
      text += "------------------------------" + NL;
      text += row("Ventes", fm(vente)) + NL;
      text += row("Prix", fm(prime)) + NL;
      text += row("Commission", fm(commission)) + NL;
      text += row("Resultat", fm(resultat)) + NL;
      text += "------------------------------" + NL;

      if(window.AndroidPrinter && typeof AndroidPrinter.printTicket === "function"){
        AndroidPrinter.printTicket(text);
      }else{
        alert(text);
      }
    };
  });
}

function updateTicketStatus(id, status, premio){
 fetch("/api/ticket-status", {
 credentials: "same-origin",
 method: "POST",
 headers: { "Content-Type": "application/json" },
 body: JSON.stringify({
   id: id,
   status: status,
   premio: premio || 0
 })
 }).then(function(res){
  return res.json();
}).then(function(data){
  if(data && data.ok === false){
    alert(data.message || "Erreur");
    return;
  }

  fetch("/api/vendor/" + encodeURIComponent(sellerId) + "/tickets", {credentials: "same-origin"})
   .then(function(res){ return res.json(); })
   .then(function(rows){
     savedTickets = Array.isArray(rows) ? rows : [];
     renderBillets();
     renderRapports();

     if(currentPageName === "balancePage"){
       renderBalancePage();
     }
   });
 }).catch(function(){
 alert("Erreur mise à jour status");
 });
}


function copyTicketById(){
 var id = document.getElementById("copyTicketId").value.trim();
 if(!id){
 alert("Mete nimewo seri a");
 return;
 }

 fetch("/api/ticket/" + encodeURIComponent(id), {credentials: "same-origin"})
 .then(function(res){ return res.json(); })
 .then(function(ticket){
 if(!ticket || !ticket.id){
   alert("Ticket pa jwenn");
   return;
 }

 jeux = [];
 selectedLoteries = [];
 numero = "";
 cursorNumero = 0;
 activeField = "numero";

 if(Array.isArray(ticket.jeux)){
   ticket.jeux.forEach(function(j){
     jeux.push({
       type: j.type,
       numero: j.numero,
       loterie: j.loterie,
       montant: Number(j.montant || 0)
     });

     if(selectedLoteries.indexOf(j.loterie) < 0){
       selectedLoteries.push(j.loterie);
     }
   });
 }

 renderJeux();
 updateFields();
 switchPage("salePage", document.getElementById("nav-billets"));
 })
 .catch(function(){
 alert("Erreur lecture ticket");
 });
}

 (function(){
  var autoBoulPeMode = false;

  var overlay = document.getElementById("overlay");
  var sheet = document.getElementById("optionsSheet");

  if(overlay){
    overlay.onclick = function(){
      closeDrawer();
      closeOptions();
      overlay.classList.remove("show");
    };
  }

  if(sheet && !document.getElementById("boulPeOption")){
    var items = sheet.querySelectorAll(".sheet-item");
    var boulPe = document.createElement("div");
    boulPe.id = "boulPeOption";
    boulPe.className = "sheet-item";
    boulPe.textContent = "Boul pè";
    boulPe.onclick = function(){
      autoBoulPeMode = true;
      closeOptions();
      document.getElementById("overlay").classList.remove("show");

      activeField = "montant";
      cursorMontant = montant.length;
      updateFields();
    };

     items.forEach(function(item){
     if(item.textContent.trim() === "Loto4 otomatik"){
        item.parentNode.insertBefore(boulPe, item.nextSibling);
      }
    });
  }

  var oldHandleEnter = handleEnter;

  handleEnter = function(){
    if(document.getElementById("choicePanel").style.display === "block"){
      if(tempChoices.length === 0){
        alert("Chwazi omwen youn");
        return;
      }

      numero = pendingChoiceNumber + "+" + tempChoices.join(",");
      cursorNumero = numero.length;
      hideChoicePanel();

      activeField = "montant";
      cursorMontant = montant.length;
      updateFields();
      return;
    }

    if(activeField === "numero"){
      if(!numero.trim()) return;

      if(selectedLoteries.length > 0){
        activeField = "montant";
        cursorMontant = montant.length;
        updateFields();
        return;
      }

      activeField = "loterie";
      updateFields();
      openLoterieModal();
      return;
    }

    if(activeField === "loterie"){
      validateLoteries();
      return;
    }

   
   if(activeField === "montant"){

if(window.autoMarriageMode){
  if(!montant.trim()){
    alert("Mete montan an");
    return;
  }

  window.autoMarriageMode = false;
  finishAutoMarriage();
  return;
}

if(window.autoLoto4Mode){
  if(!montant.trim()){
    alert("Mete montan an");
    return;
  }

  window.autoLoto4Mode = false;
  finishAutoLoto4();
  return;
}

      if(!montant.trim()) return;

      if(autoBoulPeMode){
        if(selectedLoteries.length === 0){
          activeField = "loterie";
          updateFields();
          openLoterieModal();
          return;
        }

        ["00","11","22","33","44","55","66","77","88","99"].forEach(function(num){
          selectedLoteries.forEach(function(lot){
            mergeOrPushGame({
              type: "BOR",
              numero: num,
              loterie: lot,
              montant: parseFloat(montant) || 0
            });
          });
        });

        autoBoulPeMode = false;
        montant = "";
        cursorMontant = 0;
        activeField = "numero";

        renderJeux();
        updateFields();
        return;
      }

      addGame();
      return;
    }

    oldHandleEnter();
  };
})();

/* ================= LANGUE APP COMPLETE ================= */

var APP_LANG = localStorage.getItem("APP_LANG") || "fr";

var TR = {
  fr: {
    billets:"Billets", copier:"Copier", payer:"Payer", rapports:"Rapports", menu:"Menu",
    tirages:"Tirages", balance:"Balance", parametre:"Paramètre", imprimante:"Imprimante",
    update:"Update", sortir:"Sortir",
    choisirLangue:"CHOISIR LA LANGUE",
    idioma:"Idioma del Equipo",
    heure:"Hora del Sistema",
    version:"Versión de App",
    papier:"Papel",
    charset:"CharSet",
    ventes:"VENTES",
    whatsapp:"WhatsApp",
    guardarUsuario:"Guardar Usuario",
    guardarClave:"Guardar Clave",
    entrerAuto:"Entrar Automático",
    empreinte:"Usar Huella Digital",
    numero:"Numero",
    loterie:"Loterie",
    montant:"Montant",
    pasJeux:"Pas de jeux",
    ok:"OK"
  },

  ht: {
    billets:"Biyè", copier:"Kopye", payer:"Peye", rapports:"Rapò", menu:"Meni",
    tirages:"Tiraj", balance:"Balans", parametre:"Paramèt", imprimante:"Enprimant",
    update:"Mizajou", sortir:"Sòti",
    choisirLangue:"CHWAZI LANG",
    idioma:"Lang aparèy la",
    heure:"Lè sistèm nan",
    version:"Vèsyon app la",
    papier:"Papye",
    charset:"CharSet",
    ventes:"VANT",
    whatsapp:"WhatsApp",
    guardarUsuario:"Sove itilizatè",
    guardarClave:"Sove modpas",
    entrerAuto:"Antre otomatik",
    empreinte:"Sèvi ak anprent",
    numero:"Nimewo",
    loterie:"Lotri",
    montant:"Montan",
    pasJeux:"Pa gen jwèt",
    ok:"OK"
  },

  es: {
    billets:"Boletos", copier:"Copiar", payer:"Pagar", rapports:"Reportes", menu:"Menú",
    tirages:"Sorteos", balance:"Balance", parametre:"Parámetros", imprimante:"Impresora",
    update:"Actualizar", sortir:"Salir",
    choisirLangue:"ELEGIR IDIOMA",
    idioma:"Idioma del Equipo",
    heure:"Hora del Sistema",
    version:"Versión de App",
    papier:"Papel",
    charset:"CharSet",
    ventes:"VENTAS",
    whatsapp:"WhatsApp",
    guardarUsuario:"Guardar Usuario",
    guardarClave:"Guardar Clave",
    entrerAuto:"Entrar Automático",
    empreinte:"Usar Huella Digital",
    numero:"Número",
    loterie:"Lotería",
    montant:"Monto",
    pasJeux:"Sin jugadas",
    ok:"OK"
  }
};

function T(k){
  return (TR[APP_LANG] && TR[APP_LANG][k]) || TR.fr[k] || k;
}

function langSelectHtml(){
  return '' +
    '<div style="display:flex;align-items:center;gap:8px;justify-content:flex-end;">' +
      '<select id="langSelectTemp" style="font-size:18px;font-weight:800;padding:5px;">' +
        '<option value="fr" ' + (APP_LANG === "fr" ? "selected" : "") + '>français</option>' +
        '<option value="ht" ' + (APP_LANG === "ht" ? "selected" : "") + '>kreyòl</option>' +
        '<option value="es" ' + (APP_LANG === "es" ? "selected" : "") + '>español</option>' +
      '</select>' +
      '<button onclick="saveLanguageChoice()" style="background:#2f49d1;color:white;border:none;border-radius:8px;padding:6px 12px;font-weight:800;">' + T("ok") + '</button>' +
    '</div>';
}

function saveLanguageChoice(){
  var sel = document.getElementById("langSelectTemp");
  if(!sel) return;

  APP_LANG = sel.value;
  localStorage.setItem("APP_LANG", APP_LANG);

  location.reload();
}

function applyAppLang(){
  var e;

  e = document.getElementById("nav-billets"); if(e) e.textContent = T("billets");
  e = document.getElementById("nav-copier"); if(e) e.textContent = T("copier");
  e = document.getElementById("nav-payer"); if(e) e.textContent = T("payer");
  e = document.getElementById("nav-rapports"); if(e) e.textContent = T("rapports");
  e = document.getElementById("nav-menu"); if(e) e.textContent = T("menu");

  e = document.getElementById("numeroLine"); if(e && !numero) e.textContent = T("numero");
  e = document.getElementById("loterieLine"); if(e) e.textContent = T("loterie");
  e = document.getElementById("montantLine"); if(e && !montant) e.textContent = T("montant");

  var drawerItems = document.querySelectorAll("#drawer .drawer-item");
  if(drawerItems.length >= 6){
    drawerItems[0].textContent = T("tirages");
    drawerItems[1].textContent = T("balance");
    drawerItems[2].textContent = T("parametre");
    drawerItems[3].textContent = T("imprimante");
    drawerItems[4].textContent = T("update");
    drawerItems[5].textContent = T("sortir");
  }
}

setTimeout(function(){
  applyAppLang();
}, 300);

try {
  const saved = localStorage.getItem(pendingTicketKey);

  if (saved) {
    const demande = JSON.parse(saved);

    if (demande.sellerId === sellerId && Array.isArray(demande.jeux)) {
      jeux = demande.jeux;
      alert("Gen yon vant ki poko konfime. Peze ankò pou reprann li.");
    }
  }
} catch (err) {
  alert("Machin nan pa ka reli vant ki annatant lan.");
}

loadVendorLoteries().then(function(){
  renderJeux();
  updateFields();
  loadBillets();
});

setInterval(function(){
  loadVendorLoteries().then(function(){
    if(document.getElementById("loterieModal").classList.contains("show")){
      renderLoterieList();
    }
  });
}, 30000);

(function(){
  var oldRenderBillets = renderBillets;
  var oldValidateLoteries = validateLoteries;

  var montantCopyTicket = null;
  var montantCopyValue = 0;

  renderBillets = function(){
    oldRenderBillets();
    fixMontantButtons();
  };

  setInterval(function(){
  if(currentPageName === "billetsPage" || currentPageName === "balancePage" || currentPageName === "rapportsPage"){
    loadBillets();
  }
}, 10000);

window.addEventListener("focus", function(){
  loadVendorLoteries().then(loadBillets);
});

  function fixMontantButtons(){
    var cards = document.querySelectorAll(".billet-card");

    cards.forEach(function(card, index){
      var actions = card.querySelector(".billet-actions");
      if(!actions) return;

      var ticket = savedTickets[index];
      if(!ticket) return;

      var buttons = actions.querySelectorAll("button");
      var montantBtns = [];

      buttons.forEach(function(btn){
        if(btn.textContent.trim().toUpperCase() === "MONTANT"){
          montantBtns.push(btn);
        }
      });

      while(montantBtns.length > 1){
        montantBtns.pop().remove();
      }

      var btn = montantBtns[0];
      if(!btn){
        btn = document.createElement("button");
        btn.type = "button";
        btn.className = "small-btn btn-yellow";
        btn.textContent = "MONTANT";
        actions.insertBefore(btn, actions.lastElementChild);
      }

      btn.onclick = function(e){
        e.preventDefault();
        e.stopPropagation();

        var m = prompt("Mete nouvo montant lan:");
        if(m === null) return;

        m = Number(m || 0);
        if(m <= 0){
          alert("Montant pa valid");
          return;
        }

        montantCopyTicket = ticket;
        montantCopyValue = m;

        selectedLoteries = [];
        activeField = "loterie";
        updateFields();
        openLoterieModal();
      };
    });
  }

  validateLoteries = function(){
    if(montantCopyTicket){
      document.getElementById("loterieModal").classList.remove("show");
      document.getElementById("overlay").classList.remove("show");

      if(selectedLoteries.length === 0){
        activeField = "loterie";
        updateFields();
        openLoterieModal();
        return;
      }

      jeux = [];
      numero = "";
      montant = "";
      cursorNumero = 0;
      cursorMontant = 0;
      activeField = "numero";

      montantCopyTicket.jeux.forEach(function(j){
        selectedLoteries.forEach(function(lot){
          jeux.push({
            type: j.type,
            numero: j.numero,
            loterie: lot,
            montant: Number(montantCopyValue || 0)
          });
        });
      });

      montantCopyTicket = null;
      montantCopyValue = 0;

      renderJeux();
      updateFields();
      switchPage("salePage", document.getElementById("nav-billets"));
      return;
    }

    oldValidateLoteries();
  };
})();

var sellerCredit = Number(${JSON.stringify(vendeur?.config?.credito || 0)});

function backToJeux(){
  var drawer = document.getElementById("drawer");
  var overlay = document.getElementById("overlay");
  var sheet = document.getElementById("optionsSheet");
  var loterieModal = document.getElementById("loterieModal");

  if(drawer) drawer.classList.remove("open");
  if(sheet) sheet.classList.remove("open");
  if(loterieModal) loterieModal.classList.remove("show");
  if(overlay) overlay.classList.remove("show");

  switchPage("salePage", document.getElementById("nav-billets"));
}

function closeMenuOnly(){
  var drawer = document.getElementById("drawer");
  var overlay = document.getElementById("overlay");
  var sheet = document.getElementById("optionsSheet");

  if(drawer) drawer.classList.remove("open");
  if(sheet) sheet.classList.remove("open");
  if(overlay) overlay.classList.remove("show");
}

function openDrawerTirages(){
  closeMenuOnly();
  renderTiragesPage();
  switchPage("tiragesPage", null);
}

function openDrawerBalance(){
  closeMenuOnly();

  renderBalancePage(); // pa fetch la ankò isit

  switchPage("balancePage", null);
}

function openDrawerParametre(){
  closeMenuOnly();
  renderParametrePage();
  switchPage("parametrePage", null);
}

function openDrawerImprimante(){
  closeMenuOnly();
  renderImprimantePage();
  switchPage("imprimantePage", null);
}

function openDrawerUpdate(){
  location.reload();
}

function todayISO(){
  return nblVendorNY().iso;
}

var currentBalanceDate = todayISO();
var currentTirageDate = todayISO();

function moneyFmt(v){
  return Number(v || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function renderTiragesPage(){
  var box = document.getElementById("tiragesWrap");
  if(!box) return;

  var html = "";

  html += '<div style="height:58px;background:#2f49d1;color:#fff;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;">Tirages</div>';
  html += '<div style="background:#fff;text-align:center;padding:10px 0;border-bottom:1px solid #aaa;">';
  html += '<div style="font-size:16px;color:#777;">Date</div>';
  html += '<input type="date" value="' + currentTirageDate + '" onchange="currentTirageDate=this.value;renderTiragesPage();" style="border:none;background:transparent;text-align:center;font-size:24px;font-weight:700;width:190px;outline:none;">';
  html += '</div>';

  html += '<div style="background:#fff;">';

  loteries.forEach(function(l){
    html +=
      '<div data-loteria="' + l.name + '" style="display:grid;grid-template-columns:80px 1fr;align-items:center;min-height:92px;border-bottom:1px solid #ddd;padding:8px 10px;">' +
        '<div style="font-size:12px;font-weight:800;color:#2f49d1;text-align:center;">LOGO</div>' +
        '<div>' +
          '<div style="font-size:21px;font-weight:800;color:#64b5e8;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + l.name + '</div>' +
          '<div style="display:flex;gap:9px;margin-top:8px;">' +
            '<div class="ball" style="width:50px;height:50px;border-radius:50%;background:#8ccc5a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:800;">--</div>' +
            '<div class="ball" style="width:50px;height:50px;border-radius:50%;background:#8ccc5a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:800;">--</div>' +
            '<div class="ball" style="width:50px;height:50px;border-radius:50%;background:#8ccc5a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:800;">--</div>' +
            '<div class="ball" style="width:50px;height:50px;border-radius:50%;background:#8ccc5a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:800;">--</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  });

  html += '</div>';
  box.innerHTML = html;

  loadSorteosVendor();
}

async function loadSorteosVendor() {
  try {
    const date = currentTirageDate || todayISO();
    const res = await fetch("/api/vendor/sorteos?date=" + encodeURIComponent(date), {credentials: "same-origin"});
    const data = await res.json();

    document.querySelectorAll("[data-loteria]").forEach(row => {
      const loteria = row.getAttribute("data-loteria");
      const r = data[loteria] || {};

      const nums = [r.r1, r.r2, r.r3, r.r4].filter(x => String(x || "").trim() !== "");
      const balls = row.querySelectorAll(".ball");

      balls.forEach((b, i) => {
        b.textContent = nums[i] || "--";
      });
    });
  } catch (err) {
    console.error("Erreur load sorteos vendor:", err);
  }
}

function renderParametrePage(){
  var box = document.getElementById("parametreWrap");
  if(!box) return;

  box.innerHTML =
    '<div style="padding:14px;background:#f3f3f7;min-height:100%;">' +
      '<div style="color:#888;font-size:16px;margin-bottom:12px;">CHOISIR LA LANGUE</div>' +
      '<div style="background:#fff;border-radius:14px;padding:12px;margin-bottom:18px;font-size:18px;">' +
        '<div style="display:grid;grid-template-columns:1fr auto;align-items:center;padding:12px 0;border-bottom:1px solid #eee;">' +
          '<div>🌐 Idioma del Equipo</div>' +
          '<select style="font-size:18px;border:none;background:transparent;font-weight:800;outline:none;">' +
            '<option>français</option>' +
            '<option>kreyòl</option>' +
            '<option>español</option>' +
          '</select>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr auto;align-items:center;padding:12px 0;border-bottom:1px solid #eee;">' +
          '<div>🕒 Hora del Sistema</div><b>' + new Date().toLocaleTimeString("fr-FR") + '</b>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr auto;align-items:center;padding:12px 0;">' +
          '<div>✅ Versión de App</div><b>2.9.32</b>' +
        '</div>' +
      '</div>' +
'<div style="display:flex;justify-content:space-between;padding:14px;border-bottom:1px solid #eee;">' +
  '<span>🌐 ' + T("idioma") + '</span>' +
  langSelectHtml() +
'</div>' +
      '<div style="color:#888;font-size:16px;margin-bottom:12px;">IMPRIMANTE</div>' +
      '<div style="background:#fff;border-radius:14px;padding:12px;margin-bottom:18px;font-size:18px;">' +
        '<div style="padding:12px 0;border-bottom:1px solid #eee;">🖨️ -- <b style="float:right;">✎</b></div>' +
        '<div style="padding:12px 0;border-bottom:1px solid #eee;">🧾 Papel <b style="float:right;">58mm ○ 80mm</b></div>' +
        '<div style="padding:12px 0;">Tt CharSet <b style="float:right;">UTF-8</b></div>' +
      '</div>' +

      '<div style="color:#888;font-size:16px;margin-bottom:12px;">VENTES</div>' +
      '<div style="background:#fff;border-radius:14px;padding:12px;margin-bottom:18px;font-size:18px;">' +
        '<div style="padding:12px 0;border-bottom:1px solid #eee;">Loteries <b style="float:right;">Material</b></div>' +
        '<div style="padding:12px 0;">WhatsApp <b style="float:right;">IMG ○ PDF ○ ?</b></div>' +
      '</div>' +

      '<div style="color:#888;font-size:16px;margin-bottom:12px;">CLAVIER</div>' +
      '<div style="background:#fff;border-radius:14px;padding:12px;font-size:18px;">' +
        '<div style="padding:12px 0;border-bottom:1px solid #eee;">🔒 Guardar Usuario <b style="float:right;">ON</b></div>' +
        '<div style="padding:12px 0;border-bottom:1px solid #eee;">🔑 Guardar Clave <b style="float:right;">OFF</b></div>' +
        '<div style="padding:12px 0;border-bottom:1px solid #eee;">↪ Entrar Automático <b style="float:right;">OFF</b></div>' +
        '<div style="padding:12px 0;">🖐 Usar Huella Digital <b style="float:right;">ON</b></div>' +
      '</div>' +
    '</div>';
}

function renderImprimantePage(){

  var box = document.getElementById("imprimanteWrap");
  if(!box) return;

  box.innerHTML =
    '<div style="height:58px;background:#2f49d1;color:#fff;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;">Imprimante</div>' +
    '<div style="padding:14px;">' +
      '<div style="background:#fff;border-radius:14px;padding:14px;font-size:18px;">' +
        '<div style="font-size:20px;font-weight:800;margin-bottom:12px;">Printer disponibles</div>' +
        '<div id="printerList" style="min-height:120px;color:#555;font-size:17px;">Peze bouton rechèch la...</div>' +
        '<button onclick="checkPrinter()" style="width:100%;height:50px;border:none;border-radius:12px;background:#3452aa;color:#fff;font-size:18px;font-weight:800;margin-top:16px;">Chèche imprimante</button>' +
        '<button onclick="testPrinter()" style="width:100%;height:50px;border:none;border-radius:12px;background:#111;color:#fff;font-size:18px;font-weight:800;margin-top:10px;">Tester impression</button>' +
      '</div>' +
    '</div>';
}

function searchPrinters(){

  var list = document.getElementById("printerList");
  if(!list) return;

  list.innerHTML = "Recherche...";

  if(typeof AndroidPrinter === "undefined"){
    list.innerHTML = "AndroidPrinter pa konekte nan APK la.";
    return;
  }

  var data = "[]";

  if(AndroidPrinter.getPairedPrinters){
    data = AndroidPrinter.getPairedPrinters();
  }else if(AndroidPrinter.getPrinters){
    data = AndroidPrinter.getPrinters();
  }else{
    list.innerHTML = "Fonksyon rechèch printer la pa nan APK la.";
    return;
  }

  var printers = [];

  try{
    printers = JSON.parse(data || "[]");
  }catch(e){
    printers = [];
  }

  if(!printers.length){
    list.innerHTML = "Pa gen imprimante jwenn.";
    return;
  }

  list.innerHTML = "";

  printers.forEach(function(p){

    var item = document.createElement("div");

    item.style.padding = "14px";
    item.style.borderBottom = "1px solid #eee";
    item.style.fontSize = "17px";

    item.innerHTML =
      '<b>' + (p.name || "Printer") + '</b><br>' +
      '<span style="font-size:14px;color:#777;">' + (p.address || "") + '</span>';

    item.onclick = function(){
      connectPrinter(p.address, p.name);
    };

    list.appendChild(item);
  });
}

function checkPrinter(){

  var list = document.getElementById("printerList");

  if(!list){
    return;
  }

  list.innerHTML = "Recherche imprimante...";

  try{

    var printers = [];

    if(typeof AndroidPrinter !== "undefined" && AndroidPrinter.getPrinters){

      var data = AndroidPrinter.getPrinters();

      try{
        printers = JSON.parse(data || "[]");
      }catch(e){
        printers = [];
      }

    }else{

      list.innerHTML = "AndroidPrinter pa disponib.";
      return;
    }

    if(!Array.isArray(printers)){
      printers = [];
    }

    if(printers.length <= 0){
      list.innerHTML = "Pa gen imprimante jwenn.";
      return;
    }

    list.innerHTML = "";

    printers.forEach(function(p){

      var item = document.createElement("div");

      item.style.padding = "14px";
      item.style.borderBottom = "1px solid #eee";
      item.style.fontSize = "17px";
      item.style.cursor = "pointer";

      item.innerHTML =
  "<b>" + (p.name || "Printer") + "</b><br>" +
  "<span style='font-size:14px;color:#777;'>" + (p.address || "") + "</span>";

      item.onclick = function(){
        connectPrinter(p.address, p.name);
      };

      list.appendChild(item);

    });

  }catch(err){

    console.log(err);
    list.innerHTML = "Erreur recherche imprimante.";

  }
}

function connectPrinter(address,name){

  localStorage.setItem(
    "NBL_PRINTER_ADDRESS",
    address
  );

  localStorage.setItem(
    "NBL_PRINTER_NAME",
    name
  );

  if(typeof AndroidPrinter !== "undefined" &&
     AndroidPrinter.connectPrinter){

    AndroidPrinter.connectPrinter(address);

  }

  alert("Imprimante connectée : " + name);

}

function testPrinter(){

  var text = "";

  text += "NUMBER ONE LOTO 2\\n";
  text += "TEST IMPRESSION\\n";
  text += "----------------------\\n";
  text += "Printer OK\\n\\n\\n";

  if(typeof AndroidPrinter !== "undefined" && AndroidPrinter.printTicket){

    AndroidPrinter.printTicket(text);

  }else{

    alert("AndroidPrinter pa konekte.");
  }
}

/* ===== AJOUTE KALANDRIYE SOU LIS BIYÈ YO SAN CHANJE renderBillets() ===== */
(function(){
  var oldRenderBilletsDate = renderBillets;
  renderBillets = function(){
    var billetsDateFilter = nblBilletsSelectedDate || nblVendorNY().iso;

    var allTickets = savedTickets.slice();

    savedTickets = allTickets.filter(function(t){
      return nblTicketDateKey(t) === billetsDateFilter;
    });

    oldRenderBilletsDate();

    savedTickets = allTickets;

    var wrap = document.getElementById("billetsWrap");
    if(!wrap) return;

    var bar = document.createElement("div");
    bar.style.cssText = "position:sticky;top:0;z-index:1;background:#efeff4;padding:8px 4px 10px;";
    bar.innerHTML =
      '<input type="date" id="billetsDateInput" value="' + billetsDateFilter + '" ' +
      'style="width:100%;height:42px;border:1px solid #ddd;border-radius:12px;text-align:center;font-size:18px;font-weight:800;background:#fff;">';

    wrap.insertBefore(bar, wrap.firstChild);

    document.getElementById("billetsDateInput").onchange = function(){
      nblBilletsSelectedDate = this.value;
      loadBillets();
    };
  };
})();


/* ===== FILTRE BIYÈ PA STATUS: GANYAN / PÈDI / AN ATAN ===== */
(function(){
  var oldRenderBilletsStatus = renderBillets;
  var billetsStatusFilter = "";

  function ticketMatchStatus(t){
    var s = String(t.status || "").toUpperCase().trim();

    if(!billetsStatusFilter) return true;

    if(billetsStatusFilter === "GANYE"){
      return s === "GANYE";
    }

    if(billetsStatusFilter === "PEDI"){
      return s === "PEDI";
    }

    if(billetsStatusFilter === "ANATAN"){
      return s !== "GANYE" && s !== "PEDI" && s !== "ANILE";
    }

    return true;
  }

  renderBillets = function(){
    var allTickets = savedTickets.slice();

    savedTickets = allTickets.filter(function(t){
      return ticketMatchStatus(t);
    });

    oldRenderBilletsStatus();

    savedTickets = allTickets;

    var wrap = document.getElementById("billetsWrap");
    if(!wrap) return;

    var bar = document.createElement("div");
    bar.style.cssText = "background:#efeff4;padding:0 4px 8px;";

    var label = "TOUT BIYÈ";
    if(billetsStatusFilter === "GANYE") label = "BIYÈ GANYAN";
    if(billetsStatusFilter === "PEDI") label = "BIYÈ PÈDI";
    if(billetsStatusFilter === "ANATAN") label = "BIYÈ AN ATAN";

    bar.innerHTML =
      '<button id="billetsStatusBtn" style="width:100%;height:42px;border:1px solid #ddd;border-radius:12px;background:#fff;font-size:17px;font-weight:900;">' +
      label +
      '</button>';

    wrap.insertBefore(bar, wrap.firstChild);

    document.getElementById("billetsStatusBtn").onclick = function(){
      openBilletsStatusMenu();
    };
  };

 window.openBilletsStatusMenu = function(){
  var old = document.getElementById("billetsStatusOverlay");
  if(old) old.remove();

  var overlay = document.createElement("div");
  overlay.id = "billetsStatusOverlay";
  overlay.style.position = "fixed";
  overlay.style.left = "0";
  overlay.style.top = "0";
  overlay.style.right = "0";
  overlay.style.bottom = "0";
  overlay.style.background = "rgba(0,0,0,0.35)";
  overlay.style.zIndex = "999999";
  overlay.onclick = function(){
    overlay.remove();
  };

  var box = document.createElement("div");
  box.style.position = "absolute";
  box.style.left = "50%";
  box.style.top = "42%";
  box.style.transform = "translate(-50%,-50%)";
  box.style.background = "#fff";
  box.style.borderRadius = "8px";
  box.style.width = "310px";
  box.style.boxShadow = "0 4px 15px rgba(0,0,0,.3)";
  box.style.overflow = "hidden";
  box.onclick = function(e){ e.stopPropagation(); };

  box.innerHTML =
    '<div onclick="setBilletsStatusFilter(\\'GANYE\\')" style="padding:16px;font-size:18px;border-bottom:1px solid #ddd;">🏆 BIYÈ GANYAN</div>' +
    '<div onclick="setBilletsStatusFilter(\\'PEDI\\')" style="padding:16px;font-size:18px;border-bottom:1px solid #ddd;">❌ BIYÈ PÈDI</div>' +
    '<div onclick="setBilletsStatusFilter(\\'ANATAN\\')" style="padding:16px;font-size:18px;border-bottom:1px solid #ddd;">⏳ BIYÈ AN ATAN</div>' +
    '<div onclick="setBilletsStatusFilter(\\'\\')" style="padding:16px;font-size:18px;">📋 TOUT BIYÈ</div>';

  overlay.appendChild(box);
  document.body.appendChild(overlay);
};

window.setBilletsStatusFilter = function(status){
  billetsStatusFilter = status;

  var old = document.getElementById("billetsStatusOverlay");
  if(old) old.remove();

  renderBillets();
};
})();

/* ===== PATCH APA: 4724 + "-" = AUTO 8 L1 ===== */
(function(){
  var oldPressAutoL1 = press;
  var oldHandleEnterAutoL1 = handleEnter;

  window.autoL1Mode = false;

  press = function(val){
    val = String(val);

    if(activeField === "numero" && val === "-" && /^\\d{4}$/.test(numero)){
      window.autoL1Mode = true;
      activeField = "montant";
      cursorMontant = montant.length;
      updateFields();
      return;
    }

    oldPressAutoL1(val);
  };

  handleEnter = function(){
    if(activeField === "montant" && window.autoL1Mode){
      if(!montant.trim()){
        alert("Mete montan an");
        return;
      }

      if(selectedLoteries.length === 0){
        activeField = "loterie";
        updateFields();
        openLoterieModal();
        return;
      }

      var a = numero.slice(0, 2);
      var b = numero.slice(2, 4);
      var ar = reverse2(a);
      var br = reverse2(b);

      var combos = [
        a + b,
        b + a,
        a + br,
        br + a,
        ar + b,
        b + ar,
        ar + br,
        br + ar
      ];

      uniqueStrings(combos).forEach(function(num){
        selectedLoteries.forEach(function(lot){
          mergeOrPushGame({
            type: "L41",
            numero: num,
            loterie: lot,
            montant: parseFloat(montant) || 0
          });
        });
      });

      window.autoL1Mode = false;
      numero = "";
      montant = "";
      cursorNumero = 0;
      cursorMontant = 0;
      activeField = "numero";

      renderJeux();
      updateFields();
      return;
    }

    oldHandleEnterAutoL1();
  };
})();

/* ===== PATCH APA: OPTION GRAP ===== */
(function(){
  var oldHandleEnterGrap = handleEnter;
  var autoGrapMode = false;

  var sheet = document.getElementById("optionsSheet");

  if(sheet && !document.getElementById("grapOption")){
    var items = sheet.querySelectorAll(".sheet-item");
    var grap = document.createElement("div");
    grap.id = "grapOption";
    grap.className = "sheet-item";
    grap.textContent = "Grap";

    grap.onclick = function(){
      autoGrapMode = true;

      closeOptions();
      document.getElementById("overlay").classList.remove("show");

      activeField = "montant";
      cursorMontant = montant.length;
      updateFields();
    };

    items.forEach(function(item){
      if(item.textContent.trim() === "Boul pè"){
        item.parentNode.insertBefore(grap, item.nextSibling);
      }
    });
  }

  handleEnter = function(){
    if(activeField === "montant" && autoGrapMode){
      if(!montant.trim()){
        alert("Mete montan an");
        return;
      }

      if(selectedLoteries.length === 0){
        activeField = "loterie";
        updateFields();
        openLoterieModal();
        return;
      }

      [
        "000","111","222","333","444",
        "555","666","777","888","999"
      ].forEach(function(num){
        selectedLoteries.forEach(function(lot){
          mergeOrPushGame({
            type: "L3",
            numero: num,
            loterie: lot,
            montant: parseFloat(montant) || 0
          });
        });
      });

      autoGrapMode = false;
      montant = "";
      cursorMontant = 0;
      activeField = "numero";

      renderJeux();
      updateFields();
      return;
    }

    oldHandleEnterGrap();
  };
})();

/* ===== PATCH APA: GRAP OPSYON ===== */
(function(){
  var oldHandleEnterGrapOption = handleEnter;
  var autoGrapOptionMode = false;
  var grapBase = "";

  var sheet = document.getElementById("optionsSheet");

  if(sheet && !document.getElementById("grapOption2")){
    var items = sheet.querySelectorAll(".sheet-item");
    var grapOpt = document.createElement("div");

    grapOpt.id = "grapOption2";
    grapOpt.className = "sheet-item";
    grapOpt.textContent = "Grap Opsyon";

    grapOpt.onclick = function(){
      var val = prompt("Mete 2 boul (egzanp: 23)");

      if(!val) return;

      val = String(val).trim();

      if(!/^\\d{2}$/.test(val)){
        alert("Fòk se 2 chif egzak");
        return;
      }

      grapBase = val;
      autoGrapOptionMode = true;

      closeOptions();
      document.getElementById("overlay").classList.remove("show");

      activeField = "montant";
      cursorMontant = montant.length;
      updateFields();
    };

    items.forEach(function(item){
      if(item.textContent.trim() === "Grap"){
        item.parentNode.insertBefore(grapOpt, item.nextSibling);
      }
    });
  }

  handleEnter = function(){

    if(activeField === "montant" && autoGrapOptionMode){

      if(!montant.trim()){
        alert("Mete montan an");
        return;
      }

      if(selectedLoteries.length === 0){
        activeField = "loterie";
        updateFields();
        openLoterieModal();
        return;
      }

      // 🔥 0 jiska 9 devan 2 boul la
      for(var i=0;i<=9;i++){
        var numeroAuto = i + grapBase;

        selectedLoteries.forEach(function(lot){
          mergeOrPushGame({
            type: "L3",
            numero: numeroAuto,
            loterie: lot,
            montant: parseFloat(montant) || 0
          });
        });
      }

      autoGrapOptionMode = false;
      grapBase = "";

      montant = "";
      cursorMontant = 0;
      activeField = "numero";

      renderJeux();
      updateFields();
      return;
    }

    oldHandleEnterGrapOption();
  };
})();

function renderBalancePage(){
  Promise.all([
    fetch("/api/vendor/" + encodeURIComponent(sellerId) + "/tickets?date=" + encodeURIComponent(currentBalanceDate) + "&reload=" + Date.now(), {credentials: "same-origin"}).then(function(res){ return res.json(); }),
    fetch("/api/reportes/balance?date=" + encodeURIComponent(currentBalanceDate), {credentials: "same-origin"}).then(function(res){ return res.json(); })
  ])
  .then(function(data){
    savedTickets = Array.isArray(data[0]) ? data[0] : [];
    var balanceRows = Array.isArray(data[1]) ? data[1] : [];

    var box = document.getElementById("balanceWrap");
    if(!box) return;

    var vente = 0;
    var commission = 0;
    var prix = 0;

    function ticketDateKey(t){
      if(t.dateLabel){
        var p = String(t.dateLabel).split("/");
        if(p.length === 3){
          return p[2] + "-" + p[1].padStart(2,"0") + "-" + p[0].padStart(2,"0");
        }
      }

      var d = new Date(t.createdAt || Date.now());
      return d.getFullYear() + "-" +
        String(d.getMonth() + 1).padStart(2,"0") + "-" +
        String(d.getDate()).padStart(2,"0");
    }

    savedTickets.forEach(function(t){
      var st = String(t.status || "").toUpperCase();
      if(st === "ANILE") return;

      var ticketDay = ticketDateKey(t);
      if(currentBalanceDate && ticketDay > currentBalanceDate) return;

      var ticketTotal = Number(t.total || 0);
      vente += ticketTotal;
      commission += ticketTotal * Number(t.nblCommissionRate || 0) / 100;

      if(st === "GANYE"){
        prix += Number(t.premio || 0);
      }
    });

    var resultat = vente - commission - prix;

    var initial = 0;
    var paiementRecu = 0;
    var collectionsLivrees = 0;
    var details = "";

    var rowBalance = balanceRows.find(function(r){
      return String(r.id || "").toUpperCase() === String(sellerId || "").toUpperCase();
    });

    if(rowBalance && Array.isArray(rowBalance.collectionsLivrees)){
      rowBalance.collectionsLivrees.forEach(function(m){
        collectionsLivrees += Number(m.monto || 0);

        details +=
          '<div style="display:flex;justify-content:space-between;padding:6px 12px;font-size:14px;color:#666;border-top:1px solid #eee;">' +
            '<span>' + (m.fecha || "") + '</span>' +
            '<span>' + moneyFmt(m.monto) + '</span>' +
          '</div>';
      });
    }

    var balance = rowBalance && rowBalance.balance !== undefined
      ? Number(rowBalance.balance || 0)
      : resultat;

    var sousTotal = balance + collectionsLivrees;

    var credit = Number(sellerCredit || 0);
    var disponible = credit - balance;

    function row(label, value, bold, green){
      return '<div style="display:grid;grid-template-columns:1fr auto;align-items:center;padding:13px 16px;border-bottom:1px solid #eee;font-size:20px;">' +
        '<div style="' + (bold ? 'font-weight:800;' : '') + '">' + label + '</div>' +
        '<div style="' + (bold ? 'font-weight:800;' : '') + (green ? 'color:#22a447;' : '') + '">' + moneyFmt(value) + '</div>' +
      '</div>';
    }

    var collectionsBlock =
      '<details style="background:#fff;border:1px solid #ddd;margin-bottom:10px;">' +
        '<summary style="display:grid;grid-template-columns:1fr auto;align-items:center;padding:13px 16px;font-size:20px;cursor:pointer;">' +
          '<span>Collections livrées</span>' +
          '<span>' + moneyFmt(collectionsLivrees) + '</span>' +
        '</summary>' +
        details +
      '</details>';

    box.innerHTML =
      '<div style="height:58px;background:#2f49d1;color:#fff;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;">USD ' + moneyFmt(balance) + '</div>' +
      '<div style="padding:18px;background:#f3f3f7;min-height:100%;">' +

        '<div style="text-align:center;margin-bottom:14px;">' +
          '<input type="date" value="' + currentBalanceDate + '" onchange="currentBalanceDate=this.value;renderBalancePage();" style="border:none;border-bottom:1px solid #555;background:transparent;text-align:center;font-size:26px;font-weight:700;width:210px;outline:none;">' +
        '</div>' +

        '<div style="background:#fff;border:1px solid #ddd;margin-bottom:10px;">' +
          row("Ventes", vente, false, false) +
          row("Prix", prix, false, false) +
          row("Commission", commission, false, false) +
          row("RÉSULTAT", resultat, true, false) +
        '</div>' +

        '<div style="background:#fff;border:1px solid #ddd;margin-bottom:10px;">' +
          row("Initial", initial, false, false) +
          row("Paiement reçu", paiementRecu, false, false) +
          row("SOUS-TOTAL", sousTotal, true, false) +
        '</div>' +

        collectionsBlock +

        '<div style="background:#fff;border:1px solid #ddd;margin-bottom:10px;">' +
          row("BALANCE", balance, true, false) +
        '</div>' +

        '<div style="background:#eef1f5;border:1px solid #ddd;">' +
          row("CRÉDIT", credit, true, false) +
          row("DISPONIBLE", disponible, true, true) +
        '</div>' +
      '</div>';
  });
}


function timeToMinutes(t){
  t = String(t || "00:00").trim();

  var p = t.split(":");
  if(p.length < 2) return 0;

  var h = Number(p[0] || 0);
  var m = Number(p[1] || 0);

  return (h * 60) + m;
}

function getLoteriaState(l){
  var clock = nblVendorNY();
  var now = clock.minutes;
  var open = timeToMinutes(l.openTime || "00:00");
  var dayKey = clock.day;
var closeTime = (l.closeDays && l.closeDays[dayKey]) ? l.closeDays[dayKey] : l.closeTime;
var close = timeToMinutes(closeTime || "23:59");

  var active = String(l.estatus || "Activo").toLowerCase() === "activo";

  if(!active){
    return { open:false, minutesLeft:0, label:"Bloqueado", color:"#999" };
  }

  var isOpen = false;
  var minutesLeft = 0;

  if(open <= close){
    isOpen = now >= open && now < close;
    minutesLeft = close - now;
  }else{
    isOpen = now >= open || now < close;

    if(now >= open){
      minutesLeft = (1440 - now) + close;
    }else{
      minutesLeft = close - now;
    }
  }

  if(!isOpen){
    return { open:false, minutesLeft:0, label:"Fèmen", color:"#999" };
  }

  var h = Math.floor(minutesLeft / 60);
  var m = minutesLeft % 60;

  var label = "";
  if(h > 0){
    label = h + " heure " + m + " minutes";
  }else{
    label = m + " minutes";
  }

  var color = "#666";
  if(minutesLeft <= 5){
    color = "#e00000";
  }else if(minutesLeft <= 30){
    color = "#d99a00";
  }

  return {
    open:true,
    minutesLeft:minutesLeft,
    label:label,
    color:color
  };
}

async function loadVendorLoteries(){
  try{
    const res = await fetch("/api/vendor/loterias", {credentials: "same-origin", cache:"no-store"});
    if (!res.ok) return;
    nblSyncVendorClock(res);
    const data = await res.json();

    if(Array.isArray(data)){
      loteries = data.map(function(l){
        return {
          name: l.name,
          sub: "",
          openTime: l.openTime || "00:00",
          closeTime: l.baseCloseTime || l.closeTime || "23:59",
          closeDays: l.closeDays || {},
          time: l.closeTime || "23:59",
          estatus: l.estatus || "Activo"
        };
      });
      advanceSelectedLoteries();
    }
  }catch(err){
    console.error("Erreur load loteries:", err);
  }
}

function openVendorDrawer(){
  document.getElementById("sideMenu").classList.add("open");
  document.getElementById("drawerOverlay").classList.add("show");
}

function closeVendorDrawer(){
  document.getElementById("sideMenu").classList.remove("open");
  document.getElementById("drawerOverlay").classList.remove("show");
}

// BLOKE FLECH ANDROID SOU DASHBOARD
(function(){
  try {
    history.replaceState({page:"dashboard"}, "", location.href);
    history.pushState({page:"dashboard-lock"}, "", location.href);

    window.addEventListener("popstate", function(){
      history.pushState({page:"dashboard-lock"}, "", location.href);

      if (typeof closeDrawer === "function") {
        closeDrawer();
      }

      if (typeof document.getElementById === "function") {
        var overlay = document.getElementById("drawerOverlay");
        if (overlay) overlay.classList.remove("show");
      }
    });
  } catch(e) {}
})();

function showTicketLoading(){
  var box = document.getElementById("loadingTicket");
  if(box) box.style.display = "flex";
}

function hideTicketLoading(){
  var box = document.getElementById("loadingTicket");
  if(box) box.style.display = "none";
}

function cancelTicketLoading(){
  hideTicketLoading();

  submittingPrint = false;

  if(typeof sendingTicket !== "undefined"){
    sendingTicket = false;
  }

  if(typeof ticketBusy !== "undefined"){
    ticketBusy = false;
  }

  alert("Verifye nan Billets avan ou peze ankò.");
}


/* NBL_PHYSICAL_KEYBOARD_V1 */
(function(){
  document.addEventListener("keydown", function(e){
    if (typeof window.AndroidPrinter !== "undefined" || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) return;
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    var page = document.getElementById("salePage");
    if (!page || !page.classList.contains("active")) return;
    if (e.target && e.target.closest && e.target.closest("input,textarea,select,button,[contenteditable]:not([contenteditable=false])")) return;
    function visible(id){
      var el = document.getElementById(id);
      return el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    }
    if (["loadingTicket","jeuMenuOverlay","groupMenuOverlay","billetsStatusOverlay","nblWhatsAppReceipt","drawerOverlay"].some(visible)) return;
    var modal = document.getElementById("loterieModal");
    var choosing = modal && modal.classList.contains("show");
    var overlay = document.getElementById("overlay");
    if (overlay && overlay.classList.contains("show") && !choosing) return;
    var k = e.key;
    if (e.code === "NumpadMultiply") k = "*";
    if (e.code === "NumpadDecimal" && k === ",") k = ".";
    if (choosing && k !== "Enter") return;
    if (visible("choicePanel") && k !== "Enter") return;
    if (k === "*" || k === "Enter" || k === "Backspace" || "0123456789+-/.".indexOf(k) >= 0 && k.length === 1){
      e.preventDefault();
      if (e.repeat && (k === "*" || k === "Enter")) return;
      if (k === "*") submitPrint();
      else if (k === "Enter") handleEnter();
      else if (k === "Backspace") backspaceKey();
      else press(k);
    }
  });
})();
</script>

<div id="loadingTicket" style="
  display:none;
  position:fixed;
  top:0; left:0;
  width:100%; height:100%;
  background:rgba(0,0,0,0.55);
  z-index:99999;
  align-items:center;
  justify-content:center;
  font-size:34px;
  font-weight:bold;
  color:white;
  text-align:center;
">

  TANPRI TANN...<br>
  TIKÈ A AP FÈT

  <br><br>

  <button onclick="cancelTicketLoading()" style="
    font-size:22px;
    font-weight:bold;
    padding:10px 25px;
    border:none;
    border-radius:8px;
    background:#ff9800;
    color:white;
    box-shadow:0 2px 6px rgba(0,0,0,0.3);
  ">
    FÈMEN
  </button>

</div>

</body>
</html>
`);
});

app.get("/print", async (req, res) => {
  try {
    const ticketId = String(req.query.ticketId || "").trim();
    const sellerId = String(req.query.sellerId || "").trim().toUpperCase();
    const NL = String.fromCharCode(10);

    const ticket = await Ticket.findOne({
      $or: [
        { id: ticketId },
        { ticketId: ticketId },
        { serial: ticketId }
      ]
    }).lean();

    if (!ticket) return res.status(404).send("Ticket introuvable");

    if (nblDevice.managed(ticket.vendeur) &&
    !(await nblDevice.activeFor(req, ticket.vendeur))) {
  return res.status(401).send("Konekte sou aparèy otorize a.");
}

    let vendeur = null;
    if (sellerId) vendeur = await Vendor.findOne({ id: sellerId }).lean();

    const sellerName = String(
      (vendeur && (vendeur.nom || vendeur.nombre)) ||
      ticket.vendeurNom ||
      ticket.vendeur ||
      sellerId ||
      "VENDEUR"
    );

    const total = Number(ticket.total || 0);
    const dateStr = ticket.dateLabel || formatDateFR(new Date(ticket.createdAt || Date.now()));
    const timeStr = ticket.timeLabel || formatTimeFR(new Date(ticket.createdAt || Date.now()));

    const APP_CONFIG = await AppConfig.findOne({ key:"main" }).lean() || {};
    const sellerConfig = (vendeur && vendeur.config) ? vendeur.config : {};

    const footerMessage =
      (sellerConfig.usarMensajeTicket && sellerConfig.mensajeTicket)
      ? sellerConfig.mensajeTicket
      : (APP_CONFIG.ticketMessage || "");

    function clean(v){
      return String(v || "").replace(/</g, "").replace(/>/g, "").replace(/&/g, "and");
    }

    function money(n){
      return Number(n || 0).toFixed(2);
    }

  
    function lineGame(type, numero, montant){
      var left = String(type || "").padEnd(11, " ");
      var mid = String(numero || "").padStart(8, " ");
      var right = String(montant || "").padStart(10, " ");
      return left + mid + right;
}

  const paidRows = [];

(ticket.jeux || []).forEach(function(j){
  if (j.gratis === true || j.free === true) return;

  let typeRaw = String(j.type || "").toUpperCase();
  let numero = String(j.numero || "").trim();
  let montant = Number(j.montant || 0);
  let loterie = String(j.loterie || j.loteria || "").trim().toUpperCase() || "SANS TIRAGE";

  let type = typeRaw;
  if (typeRaw === "BOR") type = "Borlette";
  else if (typeRaw === "MAR") type = "Mariage";
  else if (typeRaw === "L41") type = "Loto4";

  const deja = paidRows.find(function(g){
  return g.loterie === loterie && g.type === type && g.numero === numero;
});

if (deja) {
  deja.montant += montant;
} else {
  paidRows.push({ loterie, type, numero, montant });
}
});

const loteriesOrder = [];
paidRows.forEach(function(g){
  if (!loteriesOrder.includes(g.loterie)) loteriesOrder.push(g.loterie);
});

let isTogether = false;

if (loteriesOrder.length > 1) {
  const map = {};

  paidRows.forEach(function(g){
    if (!map[g.loterie]) map[g.loterie] = [];
    map[g.loterie].push(g.type + "|" + g.numero + "|" + g.montant);
  });

  const first = map[loteriesOrder[0]] || [];

  isTogether = loteriesOrder.every(function(lot){
    const arr = map[lot] || [];

    if (arr.length !== first.length) return false;

    return first.every(function(key){
      return arr.indexOf(key) >= 0;
    });
  });
}

let loteriesText = "";
let gamesText = "";

if (isTogether) {
  loteriesOrder.forEach(function(lot){
    loteriesText += clean(lot) + NL;
  });

  const gameMap = {};

  paidRows.forEach(function(g){
    let key = g.type + "|" + g.numero + "|" + g.montant;

    if (!gameMap[key]) {
      gameMap[key] = {
        type: g.type,
        numero: g.numero,
        montant: g.montant
      };
    }
  });

  Object.values(gameMap).forEach(function(g){
    gamesText += lineGame(
      g.type,
      g.numero,
      money(g.montant)
    ) + NL;
  });

} else {
  const lotMap = {};

  paidRows.forEach(function(g){
    if (!lotMap[g.loterie]) lotMap[g.loterie] = [];
    lotMap[g.loterie].push(g);
  });

  Object.keys(lotMap).forEach(function(lot, index){
    if (index > 0) {
      gamesText += "------------------------------" + NL;
    }

    gamesText += clean(lot) + NL;
    gamesText += "------------------------------" + NL;

    const gameMap = {};

    lotMap[lot].forEach(function(g){
      let key = g.type + "|" + g.numero + "|" + g.montant;

      if (!gameMap[key]) {
        gameMap[key] = {
          type: g.type,
          numero: g.numero,
          montant: g.montant,
          count: 0
        };
      }

      gameMap[key].count++;
    });

    Object.values(gameMap).forEach(function(g){
      gamesText += lineGame(
        g.type,
        g.numero,
        money(g.montant * g.count)
      ) + NL;
    });
  });
}

const freeGames = (ticket.jeux || []).filter(function(j){
  return j.gratis === true || j.free === true;
});

let freeText = "";

if (freeGames.length > 0) {
  const freeMap = {};

  freeGames.forEach(function(j){
    let loterie = String(j.loterie || j.loteria || "").trim().toUpperCase() || "SANS TIRAGE";

    if (!freeMap[loterie]) freeMap[loterie] = [];

    let typeRaw = String(j.type || "").toUpperCase();

    let type = typeRaw;
    if (typeRaw === "BOR") type = "Borlette";
    else if (typeRaw === "MAR") type = "Mariage";
    else if (typeRaw === "L41") type = "Loto4";

    freeMap[loterie].push({
      type: type,
      numero: String(j.numero || "").trim()
    });
  });

  Object.keys(freeMap).forEach(function(lot){
    freeText += "------------------------------" + NL;
    freeText += clean(lot) + NL;
    freeText += "------------------------------" + NL;

    freeMap[lot].forEach(function(g){
      freeText += lineGame(
        g.type,
        g.numero,
        "Gratis"
      ) + NL;
    });
  });
}

let text = "";

text += "       NUMBER ONE LOTO 2" + NL;
text += "SELLER " + clean(sellerName) + NL;
text += "TICKET " + clean(ticket.id || ticket.ticketId || ticket.serial || ticketId) + NL;
text += "DATE " + clean(dateStr) + " " + clean(timeStr) + NL;
text += "------------------------------" + NL;

if (isTogether) {
  text += loteriesText;
  text += "------------------------------" + NL;
}

text += gamesText;

if (freeText) {
  text += freeText;
}


text += "------------------------------" + NL;
text += "TOTAL: " + money(total) + " " + NL;


    if (footerMessage) {
      text += NL;
      text += clean(footerMessage) + NL;
    }

    res.set("Content-Type", "text/html; charset=utf-8");

    res.send(
      '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Print</title>' +
      '<style>@page{size:58mm auto;margin:0;}body{width:48mm;margin:0 auto;padding:3px;font-family:monospace;font-size:12px;color:#000;}pre{white-space:pre-wrap;margin:0;font-family:monospace;font-size:12px;}</style>' +
      '</head><body><pre>' + clean(text) + '</pre></body></html>'
    );

  } catch (err) {
    console.error("PRINT ERROR:", err);
    res.status(500).send("Erreur impression");
  }
});

app.get("/print-report", nblDevice.guard(req => req.query.sellerId), async (req, res) => {
  try {
    const sellerId = String(req.query.sellerId || "").trim().toUpperCase();
    const start = String(req.query.start || "").trim();
    const end = String(req.query.end || "").trim();
    const printDate = String(req.query.date || "").trim();
    const printTime = String(req.query.time || "").trim();
    const NL = String.fromCharCode(10);

    function money(v) {
      if (v === null || v === undefined) return 0;
      const n = Number(String(v).replace(/,/g, "").trim());
      return Number.isFinite(n) ? n : 0;
    }

    function formatMoney(v) {
      return Number(v || 0).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      });
    }

    function formatFRDateInput(iso) {
      if (!iso) return "";
      const p = String(iso).split("-");
      if (p.length !== 3) return iso;
      return p[2] + "/" + p[1] + "/" + p[0];
    }

    function ticketDay(t) {
      if (t.dateLabel) {
        const p = String(t.dateLabel).split("/");
        if (p.length === 3) {
          return p[2] + "-" + p[1].padStart(2, "0") + "-" + p[0].padStart(2, "0");
        }
      }

      const d = new Date(t.createdAt || Date.now());
      return d.getFullYear() + "-" +
        String(d.getMonth() + 1).padStart(2, "0") + "-" +
        String(d.getDate()).padStart(2, "0");
    }

    function clean(v) {
      return String(v || "")
        .replace(/</g, "")
        .replace(/>/g, "")
        .replace(/&/g, "and");
    }

    function row(label, value) {
      var left = "| " + String(label || "").padEnd(12, " ");
      var right = String(value || "").padStart(12, " ") + " |";
      return left + right;
    }

    const vendeur = await Vendor.findOne({ id: sellerId }).lean();

    const sellerName = String(
      vendeur?.nom || vendeur?.nombre || sellerId || "SELLER"
    );

    const tickets = await Ticket.find({ vendeur: sellerId }).lean();

    let vente = 0;
    let commission = 0;
    let prix = 0;

    tickets.forEach(t => {
      const d = ticketDay(t);
      if (start && d < start) return;
      if (end && d > end) return;

      const st = normalizeStatus(t.status);
      if (st === "ANILE") return;

      const total = money(t.total);
      const rates = nblCommissionAt(vendeur, t.createdAt);
      vente += total;
      commission += total * money(rates.comision?.general ?? rates.comisionGeneral ?? rates.com_general ?? 0) / 100;

      if (st === "GANYE") {
        prix += money(t.premio);
      }
    });

    const resultat = vente - prix - commission;

    let text = "";

    text += "       NUMBER ONE LOTO 2" + NL;
    text += "            RAPPORT" + NL;
    text += "            " + clean(sellerName) + NL;
    text += "   " + formatFRDateInput(start) + " / " + formatFRDateInput(end) + NL;
    text += "     [ " + clean(printDate) + " " + clean(printTime) + " ]" + NL;
    text += "------------------------------" + NL;
    text += row("Ventes", formatMoney(vente)) + NL;
    text += row("Prix", formatMoney(prix)) + NL;
    text += row("Commission", formatMoney(commission)) + NL;
    text += row("Résultat", formatMoney(resultat)) + NL;
    text += "------------------------------" + NL;

if (String(req.query.raw || "") === "1") {
  res.set("Content-Type", "text/plain; charset=utf-8");
  return res.send(text);
}

res.set("Content-Type", "text/html; charset=utf-8");

res.send(
  '<!DOCTYPE html>' +
  '<html>' +
  '<head>' +
  '<meta charset="UTF-8">' +
  '<title>Rapport</title>' +
  '<style>' +
  '@page{size:58mm auto;margin:0;}' +
  'body{width:48mm;margin:0 auto;padding:3px;font-family:monospace;font-size:12px;color:#000;}' +
  'pre{white-space:pre-wrap;margin:0;font-family:monospace;font-size:12px;}' +
  '</style>' +
  '</head>' +
  '<body>' +
  '<pre>' + clean(text) + '</pre>' +
  '</body>' +
  '</html>'
);

  } catch (err) {
    console.error("Erreur print-report:", err);
    res.status(500).send("Erreur rapport");
  }
});


app.get("/api/reportes/tickets", async (req, res) => {
  try {
    const date = String(req.query.date || "").trim();

    function isoToDMY(v){
      const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if(m) return m[3] + "/" + m[2] + "/" + m[1];
      return v;
    }

    const q = {};
    if(date){
      q.dateLabel = isoToDMY(date);
    }

    const tickets = await Ticket.aggregate([
      { $match: q },
      { $sort: { _id: -1 } },
      { $limit: 5000 },
      {
        $project: {
          id: 1,
          ticketId: 1,
          serial: 1,
          vendeur: 1,
          vendeurNom: 1,
          createdAt: 1,
          createdAtLabel: 1,
          dateLabel: 1,
          timeLabel: 1,
          status: 1,
          premio: 1,
          total: 1,
           jeux: 1,
          jugs: { $size: { $ifNull: ["$jeux", []] } }
        }
      }
    ]);

    res.json(tickets);
  } catch (err) {
    console.error("Erreur /api/reportes/tickets:", err);
    res.status(500).json([]);
  }
});




// NBL: admin-vandè ak istwa komisyon v1
const adminRoutes = require("./admin");
const { nblCommissionAt, nblCommissionMongo } = adminRoutes;
app.use(adminRoutes);

app.get("/test-vendors", async (req, res) => {
  try {
    const vendors = await Vendor.find();
    res.json(vendors);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/test-tickets", async (req, res) => {
  const tickets = await Ticket.find();
  res.json(tickets);
});

app.get("/api/grupos", async (req, res) => {

  const grupos = await Grupo.find().sort({ nombre: 1 });

  res.json(grupos);

});

app.post("/api/grupos", async (req, res) => {

  const nombre = String(req.body.nombre || "").trim();

  if(!nombre){
    return res.status(400).json({
      ok:false
    });
  }

  const existe = await Grupo.findOne({ nombre });

  if(existe){
    return res.json({
      ok:true
    });
  }

  const grupo = await Grupo.create({
  nombre,
  estatus:"Activo",
  comisionGrupo: Number(req.body.comisionGrupo || 0)
});

  res.json({
    ok:true,
    grupo
  });

});

app.put("/api/grupos/:id", async (req, res) => {
  try {

    const nombre = String(req.body.nombre || "").trim();

    if (!nombre) {
      return res.status(400).json({
        ok: false,
        message: "Nom groupe obligatoire"
      });
    }

    const grupo = await Grupo.findOneAndUpdate(
      { nombre: req.params.id },
      { nombre },
      { new: true }
    );

    if (!grupo) {
      return res.status(404).json({
        ok: false,
        message: "Grupo pa jwenn"
      });
    }

    res.json({
      ok: true,
      grupo
    });

  } catch (err) {

    console.error("Erreur modification grupo:", err);

    res.status(500).json({
      ok: false
    });

  }
});

app.put("/api/grupos/block/:nombre", async (req, res) => {
  try{
    const nombre = decodeURIComponent(req.params.nombre || "").trim();

    await Grupo.updateOne(
      { nombre },
      { $set:{ estatus:"Bloqueado" } }
    );

    await Vendor.updateMany(
      { $or:[ { zona:nombre }, { groupe:nombre } ] },
      { $set:{ grupoBloqueado:true } }
    );

    res.json({ ok:true });
  }catch(err){
    console.error(err);
    res.status(500).json({ ok:false });
  }
});

app.put("/api/grupos/unblock/:nombre", async (req, res) => {
  try{
    const nombre = decodeURIComponent(req.params.nombre || "").trim();

    await Grupo.updateOne(
      { nombre },
      { $set:{ estatus:"Activo" } }
    );

    await Vendor.updateMany(
      { $or:[ { zona:nombre }, { groupe:nombre } ] },
      { $set:{ grupoBloqueado:false } }
    );

    res.json({ ok:true });
  }catch(err){
    console.error(err);
    res.status(500).json({ ok:false });
  }
});

app.delete("/api/grupos/:nombre", async (req, res) => {
  try{
    const nombre = decodeURIComponent(req.params.nombre || "").trim();

    await Grupo.deleteOne({ nombre });

    await Vendor.updateMany(
      { $or:[ { zona:nombre }, { groupe:nombre } ] },
      { $set:{ zona:"", groupe:"", grupoBloqueado:false } }
    );

    res.json({ ok:true });
  }catch(err){
    console.error(err);
    res.status(500).json({ ok:false });
  }
});
 
app.listen(3001, "0.0.0.0", () => {
  console.log("Server ap mache sou rezo a");
});