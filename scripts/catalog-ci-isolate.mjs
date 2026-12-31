// Playwright catalog shards restart Next dev in the same disposable CI worktree.
// Discard the previous dev compilation cache, not the production build.
import { lstat, rm } from "node:fs/promises";
import { createConnection } from "node:net";

if (process.env.GITHUB_ACTIONS === "true" && process.env.CI === "true") {
  const portInUse = await new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port: 3101 });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", (error) => {
      if (error.code === "ECONNREFUSED") resolve(false);
      else reject(error);
    });
    socket.setTimeout(3_000, () => { socket.destroy(); reject(new Error("Catalog server shutdown could not be verified")); });
  });
  if (portInUse) throw new Error("Refusing to remove Next dev cache while catalog server is listening");
  const root = await lstat(".next").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (root?.isSymbolicLink()) throw new Error("Refusing to clean a linked build directory");
  const dev = await lstat(".next/dev").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (dev?.isSymbolicLink()) throw new Error("Refusing to clean a linked dev directory");
  await rm(".next/dev", { recursive: true, force: true });
  console.log("Catalog CI: started with fresh Next dev cache; production build retained.");
}
