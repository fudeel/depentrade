import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const port = Number(process.env.DEPENTRADE_CONSOLE_PORT || 8788);
const upstream = new URL(
  process.env.DEPENTRADE_ML_URL || "http://127.0.0.1:8787",
);
const assets = new Map([
  ["/", ["index.html", "text/html"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/style.css", ["style.css", "text/css"]],
]);
const hosts = new Set(["127.0.0.1:" + port, "localhost:" + port]);
const reads = [
  /^\/v1\/companies\/[a-z0-9]+(-[a-z0-9]+)*\/forecast(\/path)?$/,
  /^\/v1\/workspace(\/job|\/evaluation|\/sentiment|\/sentiment\/template)?$/,
  /^\/v1\/workspace\/(datasets|models)\/[a-f0-9]{64}$/,
];
// POST routes: content type and body limit.
const writes = new Map([
  ["/v1/workspace/job", ["application/json", 4096]],
  ["/v1/workspace/sentiment/upload", ["text/csv", 2 * 1024 * 1024]],
]);

function fail(res, status, error) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ error }));
}

createServer(async (req, res) => {
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("cache-control", "no-store");
  res.setHeader(
    "content-security-policy",
    "default-src 'self'; style-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  if (!hosts.has(req.headers.host)) return fail(res, 403, "unknown_host");
  try {
    const url = new URL(req.url, "http://localhost");
    const asset = assets.get(url.pathname);
    if (asset && req.method === "GET") {
      const body = await readFile(
        new URL("./public/" + asset[0], import.meta.url),
      );
      res.writeHead(200, { "content-type": asset[1] + "; charset=utf-8" });
      return res.end(body);
    }
    const path = url.pathname;
    const read = reads.some((pattern) => pattern.test(path));
    const write = req.method === "POST" ? writes.get(path) : undefined;
    if (!write && !(req.method === "GET" && read))
      return fail(res, 404, "unknown_route");
    let body;
    const headers = {};
    if (write) {
      const [type, limit] = write;
      if (
        req.headers.origin !== "http://" + req.headers.host ||
        !String(req.headers["content-type"] || "").startsWith(type)
      )
        return fail(res, 403, "same_origin_" + type.split("/")[1] + "_required");
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > limit) return fail(res, 413, "body_too_large");
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
      headers["content-type"] = type;
    }
    if (process.env.DEPENTRADE_ML_TOKEN)
      headers.authorization = "Bearer " + process.env.DEPENTRADE_ML_TOKEN;
    const response = await fetch(new URL(path + url.search, upstream), {
      method: req.method,
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(60000),
    });
    const data = await response.text();
    res.writeHead(response.status, { "content-type": "application/json" });
    res.end(data);
  } catch (error) {
    console.error(error.message);
    fail(res, 502, "rust_api_unreachable");
  }
}).listen(port, "127.0.0.1", () =>
  console.log("ML console listening on http://127.0.0.1:" + port),
);
