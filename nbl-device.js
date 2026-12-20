"use strict";

const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Vendor = require("./models/vendor");

const DEVICE = "__Host-nbl_device";
const SESSION = "__Host-nbl_vendor";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const ids = (name) => new Set((process.env[name] || "").split(",").map(normalize).filter(Boolean));
function normalize(value) { return String(value || "").trim().toUpperCase(); }
const browsers = ids("NBL_BROWSER_TEST_IDS");
function managed(id) {
  return Boolean(normalize(id)) && process.env.NBL_DEVICE_ENFORCE === "1";
}
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const random = () => crypto.randomBytes(32).toString("hex");
function equal(a, b) {
  return crypto.timingSafeEqual(Buffer.from(hash(String(a))), Buffer.from(hash(String(b))));
}
function cookie(req, name) {
  return (req.headers.cookie || "").split(";").map(s => s.trim())
    .find(s => s.startsWith(name + "="))?.slice(name.length + 1) || "";
}
function deviceId(req) {
  const secret = cookie(req, DEVICE);
  return /^[a-f0-9]{64}$/.test(secret) ? hash(secret).slice(0, 32).toUpperCase() : "";
}
const options = { path: "/", httpOnly: true, secure: true, sameSite: "strict" };
const bindings = () => mongoose.connection.collection("nbl_vendor_devices");
let ready;
async function init() {
  if (!ready) ready = bindings().createIndex({ deviceId: 1 }, { unique: true, sparse: true })
    .catch(err => { ready = null; throw err; });
  await ready;
}
function bad(res, status, message) { return res.status(status).json({ ok: false, message }); }

async function verified(req, seller) {
  const id = normalize(seller);
  const session = cookie(req, SESSION);
  if (!/^[a-f0-9]{64}$/.test(session)) return false;
  const row = await bindings().findOne({ _id: id, sessionHash: hash(session), expiresAt: { $gt: new Date() } });
  if (!row) return false;
  return (browsers.has(id) || row.masterBrowserAccess === true) ? row.browser === true : !!row.deviceId && row.deviceId === deviceId(req);
}
function guard(getId, page = false) {
  return async (req, res, next) => {
    const id = normalize(getId(req));
    try {
      if (!managed(id) || await verified(req, id)) return next();
      return page ? res.redirect(303, "/?relogin=1") : bad(res, 401, "Konekte ankò sou aparèy otorize a.");
    } catch (err) { return next(err); }
  };
}

const REMEMBER = "__Host-nbl_remember";
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;

function rememberProof(token, password) {
  return crypto.createHmac("sha256", token).update(password).digest("hex");
}

async function rememberedId(req) {
  const token = cookie(req, REMEMBER);
  if (!/^[a-f0-9]{64}$/.test(token)) return "";

  const scopes = [{ browser: true, _id: { $in: [...browsers] } }, { browser: true, masterBrowserAccess: true }];
  const current = deviceId(req);
  if (current) scopes.push({ browser: false, deviceId: current });

  const row = await bindings().findOne({
    rememberHash: hash(token),
    rememberUntil: { $gt: new Date() },
    $or: scopes
  });

  return row?._id || "";
}

async function login(req, res, id, reject, afterLogin, savedPassword) {
  await init();
  const legacyBrowser = browsers.has(id);
  const browser = legacyBrowser || Boolean(await bindings().findOne(
    { _id: id, masterBrowserAccess: true }, { projection: { _id: 1 } }
  ));
  const browserLoginFilter = legacyBrowser ? { _id: id } : { _id: id, masterBrowserAccess: true };
  const current = deviceId(req);
  if (!browser && !current) {
  return reject("Sèvi ak vèsyon ki pi resan aplikasyon an.");
}
  const token = random();
  const next = { sessionHash: hash(token), expiresAt: new Date(Date.now() + SESSION_MS), browser };
   const remember = req.body.rememberLogin === "1";
  const resume = remember && !String(req.body.password || "").trim();
  const filter = browser ? browserLoginFilter : { _id: id, deviceId: current, masterBrowserAccess: { $ne: true } };

  if (resume) {
    const old = cookie(req, REMEMBER);
    if (!savedPassword || !/^[a-f0-9]{64}$/.test(old)) {
      return reject("Antre modpas ou ankò.");
    }
    filter.browser = browser;
    filter.rememberHash = hash(old);
    filter.rememberProof = rememberProof(old, savedPassword);
    filter.rememberUntil = { $gt: new Date() };
  }

  const key = remember && savedPassword ? random() : "";
  const update = { $set: next };
  if (key) {
    next.rememberHash = hash(key);
    next.rememberProof = rememberProof(key, savedPassword);
    next.rememberUntil = new Date(Date.now() + REMEMBER_MS);
  } else {
    update.$unset = { rememberHash: "", rememberProof: "", rememberUntil: "" };
  }

  const result = await bindings().updateOne(filter, update, {
    upsert: legacyBrowser && !resume
  });

  if (!result.matchedCount && !result.upsertedCount) {
    if (resume) {
      res.clearCookie(REMEMBER, options);
      return reject("Koneksyon an pa anrejistre ankò. Antre modpas ou.");
    }
    return reject("Aparèy sa pa otorize pou NOC sa. Voye Device ID a bay Master la.");
  }

  if (key) res.cookie(REMEMBER, key, { ...options, maxAge: REMEMBER_MS });
  else res.clearCookie(REMEMBER, options);
  if (!browser && afterLogin) {
  await afterLogin(current);
}
  res.cookie(SESSION, token, { ...options, maxAge: SESSION_MS });
  return res.redirect(303, "/dashboard?id=" + encodeURIComponent(id));
}

async function logout(req, res, seller) {
  const session = cookie(req, SESSION);
  if (/^[a-f0-9]{64}$/.test(session) && await verified(req, seller)) {
    await bindings().updateOne({ _id: normalize(seller), sessionHash: hash(session) },
      { $unset: { sessionHash: "", expiresAt: "" } });
  }
  res.clearCookie(SESSION, options);
  return res.redirect(303, "/");
}

function requireManager(req, res, next) {
  const secret = process.env.NBL_DEVICE_ADMIN_SECRET || "";
  if (secret.length < 32) return bad(res, 503, "Kontwòl aparèy la poko konfigire sou Render.");
  const attempted = req.get("X-NBL-Device-Admin") || "";
  if (!equal(attempted, secret)) return bad(res, 403, "Kòd jesyon aparèy la pa bon.");
  return next();
}

const deviceAliases = () => mongoose.connection.collection("nbl_device_aliases");
let aliasesReady;

async function deviceCode(req) {
  const fullId = deviceId(req);
  if (!fullId) return "";

  if (!aliasesReady) {
    aliasesReady = deviceAliases().createIndex({ deviceId: 1 }, { unique: true })
      .catch(err => { aliasesReady = null; throw err; });
  }
  await aliasesReady;

  const aliases = deviceAliases();
  for (let i = 0; i < 32; i++) {
    const existing = await aliases.findOne({ deviceId: fullId });
    if (existing) return existing._id;

    const code = String(crypto.randomInt(10000)).padStart(4, "0");
    try {
      await aliases.insertOne({ _id: code, deviceId: fullId });
      return code;
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  throw new Error("Pa jwenn yon Device ID lib.");
}


function mount(app) {
  // NBL_MASTER_BROWSER_ACCESS
  app.post("/api/nbl-device/browser-access", requireManager, async (req, res) => {
    try {
      const id = typeof req.body?.id === "string" ? normalize(req.body.id) : "";
      const enabled = req.body?.enabled;
      if (!id || id.length > 128 || typeof enabled !== "boolean") {
        return bad(res, 400, "Chwazi yon vandè ak yon aksyon ki valab.");
      }
      if (!managed(id)) return bad(res, 409, "Jesyon aparèy poko aktive sou sistèm sa a.");
      if (browsers.has(id)) {
        return enabled
          ? res.json({ ok: true, message: id + " deja otorize sou Render." })
          : bad(res, 409, "NOC sa nan lis Render la. Chanje lis Render la sèlman si w vle retire aksè sa a.");
      }
      if (!await Vendor.exists({ id })) return bad(res, 404, "Vandè sa pa egziste.");
      await init();
      if (enabled) {
        try {
          await bindings().updateOne(
            { _id: id, deviceId: { $exists: false } },
            { $set: { masterBrowserAccess: true } },
            { upsert: true }
          );
        } catch (err) {
          if (err.code !== 11000) throw err;
          const existing = await bindings().findOne({ _id: id }, { projection: { masterBrowserAccess: 1, deviceId: 1 } });
          if (existing?.masterBrowserAccess !== true || existing.deviceId) {
            return bad(res, 409, "NOC sa deja mare ak yon POS. Sèvi ak yon lòt NOC pou navigatè.");
          }
        }
        return res.json({ ok: true, message: id + " ka konekte sou Safari ak Chrome." });
      }
      await bindings().updateOne(
        { _id: id, masterBrowserAccess: true, deviceId: { $exists: false } },
        { $unset: {
          masterBrowserAccess: "", browser: "", sessionHash: "", expiresAt: "",
          rememberHash: "", rememberProof: "", rememberUntil: ""
        } }
      );
      return res.json({ ok: true, message: "Aksè navigatè nan Master retire pou " + id + "." });
    } catch (err) {
      console.error("NBL browser access error:", err.message);
      return bad(res, 500, "Pa ka chanje aksè navigatè a.");
    }
  });


  app.post("/api/nbl-device/assign", requireManager, async (req, res) => {
    try {
      const id = normalize(req.body.id);
         let requested = normalize(req.body.deviceId);
      if (!id || browsers.has(id)) return bad(res, 400, "Chwazi yon NOC vandè pou otorize aparèy la.");
      if (requested) {
        if (!/^[0-9]{4}$/.test(requested)) return bad(res, 400, "Device ID a dwe gen 4 chif.");
        const alias = await deviceAliases().findOne({ _id: requested });
        if (!alias) return bad(res, 404, "Device ID sa pa egziste.");
        requested = alias.deviceId;
      }
      if (!await Vendor.exists({ id })) return bad(res, 404, "Vandè sa pa egziste.");
      await init();
      if (!requested) {
        const removed = await bindings().deleteOne({ _id: id, masterBrowserAccess: { $ne: true } });
        if (!removed.deletedCount && await bindings().findOne({ _id: id, masterBrowserAccess: true })) {
          return bad(res, 409, "Retire aksè navigatè a nan Master anvan w mare yon POS.");
        }
        return res.json({ ok: true, deviceId: "" });
      }
      if (await bindings().findOne({ _id: id, masterBrowserAccess: true })) {
        return bad(res, 409, "Retire aksè navigatè a nan Master anvan w mare yon POS.");
      }
      await bindings().updateOne({ _id: id, masterBrowserAccess: { $ne: true } }, {
        $set: { deviceId: requested, browser: false, linkedAt: new Date() },
        $unset: { sessionHash: "", expiresAt: "", rememberHash: "", rememberProof: "", rememberUntil: "" }
      }, { upsert: true });
      return res.json({ ok: true, deviceId: requested });
    } catch (err) {
      if (err.code === 11000) return bad(res, 409, "Aparèy sa deja mare ak yon lòt NOC. Retire li sou ansyen NOC la anvan.");
      return bad(res, 500, "Pa ka anrejistre aparèy la.");
    }
  });
}
async function activeFor(req, id) { return managed(id) && await verified(req, id); }

module.exports = { managed, guard, deviceId, login, logout, mount, activeFor, rememberedId, deviceCode };
