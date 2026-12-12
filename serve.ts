import { resolve, extname, sep } from "node:path";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { build } from "./scripts/build";

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
};

export async function serve({ project = import.meta.dir, dev = false, port = 8090 } = {}) {
  const root = resolve(project, "dist");
  let building: Promise<void> | undefined;
  if (dev) await build(project);
  return Bun.serve({
    port,
    async fetch(request) {
      const head = request.method === "HEAD";
      if (!head && request.method !== "GET")
        return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
      let path: string;
      try { path = decodeURIComponent(new URL(request.url).pathname); }
      catch { return new Response("無效路徑", { status: 400 }); }
      if (dev && !head && path === "/") {
        building ??= build(project).catch(error => {
          console.error("建置失敗，繼續使用上一版。", error);
        }).finally(() => { building = undefined; });
        await building;
      }
      const filename = resolve(root, "." + (path.endsWith("/") ? path + "index.html" : path));
      const missing = () => new Response("找不到檔案", { status: 404 });
      try {
        if (!filename.startsWith(root + sep) || !realpathSync(filename).startsWith(root + sep) ||
            !statSync(filename).isFile()) return missing();
        const file = Bun.file(filename);
        // 開發模式先讀取完整內容，避免回應串流稍後才開啟已被換版的檔案。
        const body = head ? null : dev ? readFileSync(filename) : file;
        return new Response(body, { headers: {
          "Content-Type": types[extname(filename)] ?? file.type, "Content-Length": String(file.size),
          "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff"
        } });
      } catch { return missing(); }
    }
  });
}

if (import.meta.main) {
  const server = await serve({ dev: process.argv.includes("--dev"), port: Number(process.env.PORT ?? 8090) });
  console.log(`台灣美食地圖 http://localhost:${server.port}`);
}
