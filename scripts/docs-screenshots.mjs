#!/usr/bin/env node
/**
 * Regenerates the README screenshots in docs/images from a running Depentrade app.
 *
 *   npm run build && npm start              # production build: no dev-only overlays
 *   npm run ml:serve                         # the forecast panel needs an issued forecast
 *   npm run docs:screenshots -- --url http://localhost:3000
 *
 * Options:
 *   --url     App origin (default http://localhost:3000)
 *   --out     Output directory (default docs/images)
 *   --scheme  light | dark (default light); dark files get a "-dark" suffix
 *
 * Drives headless Chrome or Edge over the DevTools protocol, with no extra dependencies.
 * Set CHROME_PATH to use a specific browser binary.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:3000" },
    out: { type: "string", default: "docs/images" },
    scheme: { type: "string", default: "light" },
  },
});
if (!["light", "dark"].includes(args.scheme)) fail(`--scheme must be light or dark, not "${args.scheme}"`);

const BASE = args.url.replace(/\/$/, "");
const OUT = resolve(args.out);
const SUFFIX = args.scheme === "dark" ? "-dark" : "";
const WIDTH = 1440;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(message) {
  console.error(`docs:screenshots: ${message}`);
  process.exit(1);
}

function findBrowser() {
  const env = process.env;
  const candidates = [
    env.CHROME_PATH,
    ...(process.platform === "win32"
      ? [
          join(env.PROGRAMFILES ?? "", "Google/Chrome/Application/chrome.exe"),
          join(env["PROGRAMFILES(X86)"] ?? "", "Google/Chrome/Application/chrome.exe"),
          join(env.LOCALAPPDATA ?? "", "Google/Chrome/Application/chrome.exe"),
          join(env["PROGRAMFILES(X86)"] ?? "", "Microsoft/Edge/Application/msedge.exe"),
          join(env.PROGRAMFILES ?? "", "Microsoft/Edge/Application/msedge.exe"),
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
          ]
        : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/usr/bin/microsoft-edge"]),
  ];
  return candidates.find((path) => path && existsSync(path)) ?? fail("no Chrome or Edge found; set CHROME_PATH");
}

/** A Chrome DevTools Protocol session on the browser's first page. */
async function connect(profile) {
  // Port 0 lets Chrome pick a free port and write it to DevToolsActivePort.
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) fail("the browser did not start");
  const port = (await readFile(portFile, "utf8")).split("\n")[0].trim();
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === "page") ?? fail("the browser has no page");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    const call = pending.get(message.id);
    if (call) {
      pending.delete(message.id);
      if (message.error) call.reject(new Error(message.error.message));
      else call.resolve(message.result);
    } else if (message.method) {
      for (const listener of listeners.get(message.method) ?? []) listener(message.params);
      listeners.delete(message.method);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const once = (method) => new Promise((resolve) => listeners.set(method, [...(listeners.get(method) ?? []), resolve]));
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return { send, once, evaluate, close: () => ws.close() };
}

async function capture({ send, once, evaluate }) {
  async function until(expression, label, timeout = 15000) {
    for (const start = Date.now(); Date.now() - start < timeout; await sleep(150)) {
      if (await evaluate(expression)) return;
    }
    throw new Error(`timed out waiting for ${label}`);
  }

  async function open(path, height) {
    await send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height, deviceScaleFactor: 2, mobile: false });
    const loaded = once("Page.loadEventFired");
    const { errorText } = await send("Page.navigate", { url: BASE + path });
    if (errorText) throw new Error(`cannot open ${BASE + path} (${errorText}); is the app running?`);
    await loaded;
    await evaluate("document.fonts.ready.then(() => true)");
    // Suspense fallbacks pulse until their streamed content arrives.
    await until("!document.querySelector('.animate-pulse')", `streamed content on ${path}`);
    await sleep(500);
  }

  /** Page-coordinate box of an element, optionally reshaped by `adjust` (which may reassign `r`), padded by `pad`. */
  const box = (element, pad, adjust = "") =>
    evaluate(`(() => {
      const el = ${element};
      if (!el) return null;
      let r = el.getBoundingClientRect();
      ${adjust}
      return { x: Math.max(0, r.left - ${pad}), y: Math.max(0, r.top + scrollY - ${pad}), width: r.width + ${pad} * 2, height: r.height + ${pad} * 2 };
    })()`);

  async function shoot(name, clip) {
    if (!clip) throw new Error(`nothing to capture for ${name}`);
    const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale: 1 } });
    const file = join(OUT, `${name}${SUFFIX}.png`);
    await writeFile(file, Buffer.from(data, "base64"));
    console.log(`${file}  ${Math.round(clip.width)}×${Math.round(clip.height)}`);
  }

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: args.scheme }] });

  // Company page: header, forecast panel and the top of the chain map.
  await open("/companies/nvidia", 1000);
  const panel = "document.getElementById('forecast-title')?.closest('section')";
  await until(`!!${panel}`, "the forecast panel (is DEPENTRADE_ML_URL reachable from the app?)");
  if (!(await evaluate(`${panel}.textContent.includes('Largest supplier effects')`))) {
    const says = await evaluate(`${panel}.querySelector('p.text-sm')?.textContent ?? 'no estimate'`);
    throw new Error(`the forecast panel shows no estimate ("${says}"). Start the forecast service and wait for today's forecast to be issued`);
  }
  await shoot("company-page", { x: 0, y: 0, width: WIDTH, height: 1000 });
  await shoot("price-forecast", await box(panel, 16));

  // Shock simulation: a tier-2 supplier, so the shock ripples through several companies.
  await evaluate(`document.querySelector('button[aria-label="ASML"]').click(), true`);
  await until(`!!document.querySelector('[aria-label="Inspector"] h2')`, "the inspector");
  await sleep(700);
  const workspace = `document.querySelector('[aria-label="Inspector"]').parentElement`;
  await shoot(
    "shock-simulation",
    await box(
      workspace,
      16,
      `const map = el.firstElementChild.firstElementChild.getBoundingClientRect();
       const inspector = document.querySelector('[aria-label="Inspector"]').getBoundingClientRect();
       r = { left: r.left, top: r.top, width: r.width, height: Math.max(map.bottom, inspector.bottom) - r.top };`,
    ),
  );

  // Movers and insights below the map, with the selection cleared.
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })), true`);
  await sleep(400);
  await shoot(
    "movers-insights",
    await box(
      `${workspace}.firstElementChild`,
      16,
      `const rows = [...el.children].slice(1);
       const top = rows[0].getBoundingClientRect().top;
       r = { left: r.left, top, width: r.width, height: Math.max(...rows.map((row) => row.getBoundingClientRect().bottom)) - top };`,
    ),
  );

  // Guide: the price forecast section.
  await open("/guide", 900);
  await shoot("guide-forecast", await box("document.getElementById('forecast')", 24));
}

const browser = findBrowser();
const profile = await mkdtemp(join(tmpdir(), "depentrade-screenshots-"));
await mkdir(OUT, { recursive: true });
const chrome = spawn(
  browser,
  [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--hide-scrollbars",
    "--force-color-profile=srgb",
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ],
  { stdio: "ignore" },
);

let exitCode = 0;
try {
  const session = await connect(profile);
  try {
    await capture(session);
  } finally {
    session.close();
  }
} catch (error) {
  console.error(`docs:screenshots: ${error.message}`);
  exitCode = 1;
} finally {
  const exited = new Promise((resolve) => chrome.once("exit", resolve));
  chrome.kill();
  await Promise.race([exited, sleep(3000)]);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
}
process.exit(exitCode);
