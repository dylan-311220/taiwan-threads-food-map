import { cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import { mapEligible } from "./shop-store";
import { parseShopData } from "../src/model";

export async function build(root = join(import.meta.dir, "..")) {
  const json = await readFile(join(root, "data/shops.json"), "utf8");
  const data = parseShopData(JSON.parse(json));
  if (!data.shops.every(mapEligible)) throw new Error("地圖只收錄提及至少 2 次的店家。");
  const staging = await mkdtemp(join(root, ".build-"));
  const outdir = join(staging, "next");
  const dist = join(root, "dist");
  const previous = join(staging, "previous");
  try {
    await mkdir(join(outdir, "data"), { recursive: true });
    const result = await Bun.build({
      entrypoints: [join(root, "src/main.ts"), join(root, "src/style.css")],
      outdir: join(outdir, "assets"), target: "browser", minify: true,
      naming: { entry: "[name].[ext]", asset: "[name]-[hash].[ext]" }
    });
    if (!result.success) throw new AggregateError(result.logs, "前端編譯失敗");
    await cp(join(root, "public"), outdir, {
      recursive: true,
      async filter(path) {
        if ((await lstat(path)).isSymbolicLink()) throw new Error("公開目錄不接受符號連結：" + path);
        return path !== join(root, "public/data") && path !== join(root, "public/assets/food") &&
          !/\.(?:sqlite\d*|db)(?:-.*)?$|\.json$/i.test(path);
      },
    });
    await writeFile(join(outdir, "data/shops.json"), JSON.stringify(data, null, 2) + "\n");

    // 完成所有非同步工作才切換目錄，與開發伺服器的讀檔不交錯。
    if (existsSync(dist)) renameSync(dist, previous);
    try {
      renameSync(outdir, dist);
    } catch (error) {
      if (existsSync(previous)) renameSync(previous, dist);
      throw error;
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  await build();
  console.log("已建立 dist/（前端、地圖資產與店家資料）。");
}
