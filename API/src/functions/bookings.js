const { app } = require("@azure/functions");
const crypto = require("crypto");
const { table, isAdmin, err } = require("../lib");

const ID = /^[0-9a-f-]{36}$/;
const pub = (e) => ({ id: e.rowKey, start: e.start, end: e.end });
const taken = "Termín je již obsazený. Vyberte prosím jiný.";

async function all(filter) {
  const t = await table("slots");
  const out = [];
  for await (const e of t.listEntities({ queryOptions: filter ? { filter } : {} })) out.push(e);
  return out.sort((a, b) => (a.start < b.start ? -1 : 1));
}

// ---------- public ----------
app.http("slots", { methods: ["GET"], authLevel: "anonymous", route: "slots",
  handler: async () => {
    const now = new Date().toISOString();
    return { jsonBody: (await all("status eq 'free'")).filter((e) => e.start > now).map(pub) };
  } });

app.http("book", { methods: ["POST"], authLevel: "anonymous", route: "book",
  handler: async (req) => {
    const b = (await req.json().catch(() => null)) || {};
    const name = String(b.name || "").trim().slice(0, 100);
    const email = String(b.email || "").trim().slice(0, 150);
    if (!ID.test(b.slotId || "") || name.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || b.consent !== true)
      return err(400, "Vyplňte prosím jméno, platný e-mail a souhlas se zpracováním údajů.");
    const t = await table("slots");
    let e;
    try { e = await t.getEntity("slot", b.slotId); } catch { return err(404, "Termín nebyl nalezen."); }
    if (e.status !== "free" || e.start <= new Date().toISOString()) return err(409, taken);
    try {
      // etag => two people can never book the same slot
      await t.updateEntity({
        partitionKey: "slot", rowKey: b.slotId, status: "booked", clientName: name, clientEmail: email,
        clientPhone: String(b.phone || "").slice(0, 40), note: String(b.note || "").slice(0, 500),
        bookedAt: new Date().toISOString()
      }, "Merge", { etag: e.etag });
    } catch (x) { if (x.statusCode === 412) return err(409, taken); throw x; }
    return { jsonBody: { ok: true } };
  } });

// ---------- admin (GitHub login + ADMIN_USERS) ----------
const guard = (req) => (isAdmin(req) ? null : err(403, "Nemáte oprávnění."));

app.http("adminSlots", { methods: ["GET", "POST"], authLevel: "anonymous", route: "admin/slots",
  handler: async (req) => {
    const g = guard(req); if (g) return g;
    if (req.method === "GET") {
      const since = new Date(Date.now() - 7 * 864e5).toISOString();
      return { jsonBody: (await all()).filter((e) => e.end > since).map((e) => ({
        ...pub(e), status: e.status, clientName: e.clientName || "", clientEmail: e.clientEmail || "",
        clientPhone: e.clientPhone || "", note: e.note || "" })) };
    }
    const b = await req.json().catch(() => null);
    const list = Array.isArray(b?.slots) ? b.slots.slice(0, 100) : [];
    if (!list.length) return err(400, "Žádné termíny.");
    for (const s of list) {
      const st = new Date(s.start), en = new Date(s.end);
      if (isNaN(st) || isNaN(en) || en <= st || en - st > 8 * 36e5 || st < Date.now())
        return err(400, "Neplatný nebo minulý časový rozsah.");
    }
    const t = await table("slots");
    for (const s of list) await t.createEntity({ partitionKey: "slot", rowKey: crypto.randomUUID(),
      start: new Date(s.start).toISOString(), end: new Date(s.end).toISOString(), status: "free" });
    return { jsonBody: { ok: true, created: list.length } };
  } });

// DELETE = remove slot, POST = cancel booking (slot becomes free again)
app.http("adminSlot", { methods: ["DELETE", "POST"], authLevel: "anonymous", route: "admin/slots/{id}",
  handler: async (req) => {
    const g = guard(req); if (g) return g;
    const id = req.params.id;
    if (!ID.test(id)) return err(400, "Neplatné ID.");
    const t = await table("slots");
    if (req.method === "DELETE") await t.deleteEntity("slot", id);
    else await t.updateEntity({ partitionKey: "slot", rowKey: id, status: "free",
      clientName: "", clientEmail: "", clientPhone: "", note: "" }, "Merge");
    return { jsonBody: { ok: true } };
  } });
