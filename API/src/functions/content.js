const { app } = require("@azure/functions");
const { table, isAdmin, err } = require("../lib");

const CATS = ["web", "enterprise", "mobile", "ar"];
const str = (v, n) => String(v ?? "").slice(0, n);

async function read(key, fallback) {
  const t = await table("content");
  try { return JSON.parse((await t.getEntity("content", key)).json); }
  catch (e) { if (e.statusCode === 404) return fallback; throw e; }
}
async function write(key, value) {
  const json = JSON.stringify(value);
  if (json.length > 30000) return false; // one Table property holds max ~32k characters
  await (await table("content")).upsertEntity({ partitionKey: "content", rowKey: key, json }, "Replace");
  return true;
}

// Tells the page whether the logged-in visitor is an admin
app.http("session", { methods: ["GET"], authLevel: "anonymous", route: "session",
  handler: async (req) => ({ jsonBody: { isAdmin: isAdmin(req) } }) });

app.http("references", { methods: ["GET", "POST"], authLevel: "anonymous", route: "references",
  handler: async (req) => {
    if (req.method === "GET") return { jsonBody: await read("references", []) };
    if (!isAdmin(req)) return err(403, "Nemáte oprávnění.");
    const b = await req.json().catch(() => null);
    if (!Array.isArray(b) || b.length > 100) return err(400, "Neplatná data.");
    const clean = b.map((r) => ({
      title: str(r?.title, 200),
      category: CATS.includes(r?.category) ? r.category : "web",
      description: str(r?.description, 1500),
      tech: (Array.isArray(r?.tech) ? r.tech : []).slice(0, 20).map((t) => str(t, 60))
    }));
    return (await write("references", clean)) ? { jsonBody: { ok: true } } : err(413, "Data jsou příliš velká.");
  } });

app.http("showcase", { methods: ["GET", "POST"], authLevel: "anonymous", route: "showcase",
  handler: async (req) => {
    if (req.method === "GET") return { jsonBody: await read("showcase", {}) };
    if (!isAdmin(req)) return err(403, "Nemáte oprávnění.");
    const b = await req.json().catch(() => null);
    if (!b || !Array.isArray(b.items) || b.items.length > 20) return err(400, "Neplatná data.");
    return (await write("showcase", b)) ? { jsonBody: { ok: true } } : err(413, "Data jsou příliš velká.");
  } });
