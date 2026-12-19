import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "../serve";
import { build } from "./build";
import seed from "../data/shops.json";

test("P2-13、P2-15 開發伺服器重建期間仍可讀取上一版，且僅發布公開資料", async () => {
  const project = await mkdtemp(join(tmpdir(), "static-map-"));
  const put = (path: string, content = "") => writeFile(join(project, path), content);
  try {
    for (const dir of ["src", "public", "data"]) await mkdir(join(project, dir));
    await put("src/main.ts", "console.log('ok')");
    await put("src/style.css", "body { color:red }");
    await put("public/index.html", "v1");
    await put("public/backup.db");
    await put("data/scan.sqlite");
    await put("data/pending-shops.json");
    await put("data/raw-posts.json", "[]");
    await mkdir(join(project, "public/assets/food"), { recursive: true });
    await put("public/assets/food/old.webp");
    const shop = seed.shops[0];
    await put("data/shops.json", JSON.stringify({ updatedAt: seed.updatedAt,
      shops: [{ ...shop, photo: "https://example.org/food.jpg" }] }));
    const server = await serve({ project, port: 0, dev: true });
    try {
      const get = (path: string, method = "GET") => fetch(`http://localhost:${server.port}${path}`, { method });
      const files = await readdir(join(project, "dist"), { recursive: true });
      expect(files.filter(p => /\.(sqlite|db|json)$/.test(p))).toEqual(["data/shops.json"]);
      expect(files).not.toContain("assets/food/old.webp");
      expect(await (await get("/data/shops.json")).json()).toEqual({ updatedAt: seed.updatedAt, shops: [shop] });
      expect((await get("/", "POST")).status).toBe(405);
      expect((await get("/%ff")).status).toBe(400);
      expect((await get("/..%2fdata%2fshops.json")).status).toBe(404);
      await symlink(join(project, "data/raw-posts.json"), join(project, "dist/leak"));
      expect((await get("/leak")).status).toBe(404);
      await put("public/index.html", "version2");
      const head = await get("/", "HEAD");
      expect(head.headers.get("content-length")).toBe("2");
      expect(await head.text()).toBe("");
      const builds = Promise.all([get("/"), get("/")]);
      for (let i = 0; i < 15; i++) {
        const response = await get("/assets/main.js");
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toContain("javascript");
        expect(await response.text()).toContain("ok");
      }
      for (const response of await builds) expect(await response.text()).toBe("version2");
      await put("data/shops.json", "{}");
      await expect(build(project)).rejects.toThrow("shops");
      expect(await (await get("/index.html")).text()).toBe("version2");
      expect((await get("/data/shops.json")).headers.get("content-type")).toContain("application/json");
    } finally {
      server.stop(true);
    }
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
