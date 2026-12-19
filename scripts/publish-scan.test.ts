import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import pending from "../data/pending-shops.json";
import seed from "../data/shops.json";
import { parseShopData } from "../src/model";
import { waitForDeployment } from "./publish-scan";

const before = { updatedAt: seed.updatedAt, shops: [seed.shops[0]] };
const after = { updatedAt: seed.updatedAt, shops: [{ ...seed.shops[0], note: "更新" }, seed.shops[1]] };

test("隔離的 publish CLI：測試失敗立即退出、無異動與預覽皆不提交、僅提交地圖及候補資料", () => {
  const dir = mkdtempSync(join(tmpdir(), "publish-scan-"));
  const file = (name: string) => join(dir, name);
  try {
    for (const sub of ["scripts", "src", "data", "bin"]) mkdirSync(file(sub));
    for (const name of ["scripts/publish-scan.ts", "scripts/shop-store.ts", "src/model.ts", "src/townships.ts"])
      copyFileSync(resolve(import.meta.dir, "..", name), file(name));
    writeFileSync(file("package.json"), JSON.stringify({ scripts: {
      publish: "bun scripts/publish-scan.ts", build: "echo build", "test:ui": "echo ui",
    } }));
    writeFileSync(file("check.test.ts"), `
      import { test, expect } from "bun:test";
      test("check", () => { console.log("test log"); expect(process.env.MODE).not.toBe("fail"); });
    `);
    writeFileSync(file("head.json"), JSON.stringify(before));
    // 只記錄參數，模擬 push 失敗，完全不連線或使用真實 git。
    writeFileSync(file("bin/git"), `#!/bin/sh
echo "$*" >> calls
case "$1" in
  status) if [ "$MODE" = pending ]; then echo ' M data/pending-shops.json'; elif [ "$MODE" != same ]; then echo ' M data/shops.json'; fi ;;
  show) cat head.json ;;
  branch) echo main ;;
  commit) echo committed ;;
  push) exit 9 ;;
  *) exit 10 ;;
esac
`, { mode: 0o755 });
    writeFileSync(file("data/pending-shops.json"), JSON.stringify({ updatedAt: seed.updatedAt, shops: [] }));
    const run = (mode: string) => {
      writeFileSync(file("data/shops.json"), JSON.stringify(mode === "same" || mode === "pending" ? before : after));
      writeFileSync(file("calls"), "");
      const result = Bun.spawnSync([process.execPath, "run", "publish", ...(mode === "dry" ? ["--", "--dry-run"] : [])], {
        cwd: dir, env: { ...process.env, PATH: file("bin") + ":" + process.env.PATH, MODE: mode },
      });
      const stdout = result.stdout.toString().trim();
      expect(stdout.split("\n")).toHaveLength(1);
      return {
        exit: result.exitCode, summary: JSON.parse(stdout), log: result.stderr.toString(),
        calls: readFileSync(file("calls"), "utf8"),
      };
    };
    const failed = run("fail");
    expect(failed.exit).not.toBe(0);
    expect(failed.summary).toMatchObject({ changed: null, before: null, after: null, deployed: false });
    expect(failed.log).toContain("test 失敗");
    expect(failed.calls).toBe("");
    const same = run("same");
    expect(same.exit).toBe(0);
    expect(same.summary).toEqual({
      changed: false, pending: 0, before: 1, after: 1, added: [], updated: [], deployed: false, localServer: false,
    });
    expect(same.calls).not.toContain("commit");
    const dry = run("dry");
    expect(dry.exit).toBe(0);
    expect(dry.summary).toEqual({
      changed: true, pending: 0, before: 1, after: 2,
      added: [{ name: seed.shops[1].name, county: seed.shops[1].county, township: seed.shops[1].township }],
      updated: [{ name: seed.shops[0].name, county: seed.shops[0].county }],
      deployed: false, localServer: false,
    });
    expect(dry.calls).not.toContain("commit");
    const push = run("push");
    expect(push.exit).not.toBe(0);
    expect(push.calls.trim().split("\n")).toEqual([
      "status --porcelain -- data/shops.json data/pending-shops.json", "show HEAD:data/shops.json", "branch --show-current",
      "commit --only -m Update shop data from Threads (daily scan) -- data/shops.json data/pending-shops.json", "push origin main",
    ]);
    expect(push.log).toContain("git push origin main 失敗");
    expect(push.summary).toEqual(dry.summary);
    writeFileSync(file("data/pending-shops.json"), JSON.stringify(pending));
    const waiting = run("pending");
    expect(waiting.summary).toMatchObject({
      changed: true, pending: pending.shops.length, before: 1, after: 1, added: [], updated: [],
    });
    expect(waiting.calls).toContain("push origin main");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Pages：筆數相同但內容過舊繼續等，只有確認新版才成功，逾時會報錯", async () => {
  const data = parseShopData(structuredClone(before));
  let requests = 0;
  const server = Bun.serve({
    port: 0,
    fetch: () => {
      requests++;
      if (requests === 1) return new Response("wait", { status: 503 });
      return Response.json(requests === 3 ? data : { ...data, updatedAt: "2020-01-01T00:00:00Z" });
    },
  });
  try {
    await waitForDeployment(data, server.url.href, 2000, 5);
    expect(requests).toBe(3);
    await expect(waitForDeployment(data, server.url.href, 50, 50)).rejects.toThrow("部署逾時");
  } finally {
    server.stop(true);
  }
});
