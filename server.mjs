import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classify } from "./mock-ai.mjs";
import { createHttpServer } from "./src/http/app.mjs";
import {
  createTriageService,
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_HOST,
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_PORT,
} from "./src/triage/index.mjs";

const ASSET_MANIFEST = Object.freeze([
  { route: "/", filePath: "./index.html", contentType: "text/html; charset=utf-8" },
  { route: "/assets/styles.css", filePath: "./public/styles.css", contentType: "text/css; charset=utf-8" },
  {
    route: "/assets/triage-state.mjs",
    filePath: "./public/triage-state.mjs",
    contentType: "text/javascript; charset=utf-8",
  },
  {
    route: "/assets/app.mjs",
    filePath: "./public/app.mjs",
    contentType: "text/javascript; charset=utf-8",
  },
]);

export async function loadStaticAssets() {
  const entries = await Promise.all(
    ASSET_MANIFEST.map(async ({ route, filePath, contentType }) => {
      const content = await readFile(new URL(filePath, import.meta.url));
      return [route, { content, contentType }];
    }),
  );
  return new Map(entries);
}

export async function createTriageServer({
  classifier = classify,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
} = {}) {
  const staticAssets = await loadStaticAssets();
  const triageService = createTriageService({ classifier, timeoutMs });
  return createHttpServer({ triageService, staticAssets, maxBodyBytes });
}

function resolvePort(envPort) {
  if (envPort === undefined || envPort === "") {
    return DEFAULT_PORT;
  }
  const parsed = Number(envPort);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new RangeError(`Invalid PORT value: "${envPort}"`);
  }
  return parsed;
}

const isEntryPoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  const port = resolvePort(process.env.PORT);
  const server = await createTriageServer();

  server.listen(port, DEFAULT_HOST, () => {
    const address = server.address();
    const actualPort = typeof address === "object" && address ? address.port : port;
    console.log(`Server listening on http://${DEFAULT_HOST}:${actualPort}`);
  });

  const shutdown = () => {
    server.closeIdleConnections?.();
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
