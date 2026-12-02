const { TableClient } = require("@azure/data-tables");
const cache = {};

// Table handle (table is created on first use)
exports.table = (name) => cache[name] ||= (async () => {
  const c = TableClient.fromConnectionString(process.env.STORAGE_CONNECTION_STRING, name);
  await c.createTable();
  return c;
})().catch((e) => { delete cache[name]; throw e; });

// Only GitHub usernames listed in ADMIN_USERS (comma separated) are admins.
exports.isAdmin = (req) => {
  try {
    const p = JSON.parse(Buffer.from(req.headers.get("x-ms-client-principal") || "", "base64").toString());
    const admins = (process.env.ADMIN_USERS || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
    return p.identityProvider === "github" && admins.includes(String(p.userDetails).toLowerCase());
  } catch { return false; }
};

exports.err = (status, error) => ({ status, jsonBody: { error } });
