// Server locale di sviluppo/test: serve /public e instrada /api/* alla funzione,
// usando un archivio Blobs locale su disco (nessun account necessario).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { BlobsServer } from "@netlify/blobs/server";
import { setEnvironmentContext } from "@netlify/blobs";

export async function start({ port = 8888, dir = ".netlify/local-blobs" } = {}) {
  process.env.ADMIN_PASSWORD ||= "admin-test";
  const blobs = new BlobsServer({ directory: dir, token: "local" });
  const { port: bport } = await blobs.start();
  const u = `http://localhost:${bport}`;
  setEnvironmentContext({ edgeURL: u, uncachedEdgeURL: u, siteID: "local-site", token: "local" });
  const { default: handler } = await import("../netlify/functions/api.mjs");
  const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webp": "image/webp" };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (url.pathname.startsWith("/api/")) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const r = await handler(new Request(url, { method: req.method, headers: req.headers, body: ["GET","HEAD"].includes(req.method) ? undefined : body }));
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let p = path.join("public", decodeURIComponent(url.pathname));
    if (p.endsWith("/")) p += "index.html";
    if (!fs.existsSync(p)) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => server.listen(port, r));
  return { server, blobs, handler, base: `http://localhost:${port}` };
}

if (process.argv[1].endsWith("dev-server.mjs")) {
  const { base } = await start({ port: Number(process.env.PORT) || 8888 });
  console.log("Portale in locale su " + base + "  (password gestione: " + process.env.ADMIN_PASSWORD + ")");
}
