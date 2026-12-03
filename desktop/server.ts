import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { createApplication } from "../server/index.js";

async function main() {
  const [databasePath, staticRoot] = process.argv.slice(2);
  const key = Buffer.from(process.env.WAREHOUSE_DESKTOP_KEY || "");
  if (!databasePath || !staticRoot || key.length !== 64 || !process.parentPort)
    throw new Error("Start the local server through Warehouse Twin.");
  const parent = process.parentPort;
  const workspace = createApplication(databasePath, undefined, staticRoot, { localProfiles: true });
  await workspace.ready;

  let host = "";
  const listener = createServer((request, response) => {
    const value = request.headers["x-warehouse-desktop"];
    const token = Buffer.from(typeof value === "string" ? value : "");
    if (request.headers.host !== host || token.length !== key.length || !timingSafeEqual(key, token)) {
      response.writeHead(403).end();
      return;
    }
    void workspace.handler(request, response);
  });
  listener.requestTimeout = workspace.server.requestTimeout;
  listener.headersTimeout = workspace.server.headersTimeout;
  listener.listen(0, "127.0.0.1", () => {
    const address = listener.address();
    if (!address || typeof address === "string") throw new Error("Could not bind the workspace server.");
    host = address.address + ":" + address.port;
    parent.postMessage({ port: address.port });
  });
  process.once("SIGTERM", () => {
    listener.closeAllConnections();
    listener.close(() => void workspace.close());
  });
}
void main().catch((error) => {
  console.error(error);
  process.parentPort?.postMessage({ started: false });
  process.exitCode = 1;
});
