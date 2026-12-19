import { readStore } from "./shop-store";
import { spawn } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { parseShopData, type Shop, type ShopData } from "../src/model";

const root = resolve(import.meta.dir, "..");
const file = "data/shops.json";
const targets = [file, "data/pending-shops.json"];
const pages = "https://dylan-311220.github.io/taiwan-threads-food-map/data/shops.json";

function command(args: string[], capture = false) {
  console.error("$", ...args);
  const result = Bun.spawnSync(args, { cwd: root, stdout: capture ? "pipe" : 2, stderr: "inherit" });
  if (!result.success) throw new Error(`${args.join(" ")} 失敗（exit ${result.exitCode}）。`);
  return result.stdout?.toString().trim() ?? "";
}

export function changes(before: Shop[], after: Shop[]) {
  const previous = new Map(before.map(shop => [shop.id, shop]));
  const added: Pick<Shop, "name" | "county" | "township">[] = [];
  const updated: Pick<Shop, "name" | "county">[] = [];
  for (const shop of after) {
    const old = previous.get(shop.id);
    const { name, county, township } = shop;
    if (!old) added.push({ name, county, township });
    else if (!isDeepStrictEqual(old, shop)) updated.push({ name, county });
  }
  return { before: before.length, after: after.length, added, updated };
}

export async function waitForDeployment(data: ShopData, url = pages, timeout = 300_000, interval = 5000) {
  const end = Date.now() + timeout;
  let last = "";
  while (Date.now() < end) {
    try {
      const response = await fetch(url + "?scan=" + Date.now(), {
        cache: "no-store", signal: AbortSignal.timeout(Math.max(1, Math.min(15000, end - Date.now()))),
      });
      if (response.status !== 200) throw new Error("HTTP " + response.status);
      const remote = await response.json();
      // 只有讚數或提及變化時，舊版的店家數也會相同。
      if (remote?.shops?.length === data.shops.length && isDeepStrictEqual(remote, data)) return;
      last = `線上 ${remote?.shops?.length ?? "?"} 家，本機 ${data.shops.length} 家，內容尚未同步`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    console.error("等待 GitHub Pages：", last);
    await Bun.sleep(Math.max(0, Math.min(interval, end - Date.now())));
  }
  throw new Error("GitHub Pages 部署逾時，未確認新版：" + last);
}

function listeners(port: number) {
  const result = Bun.spawnSync(["lsof", "-nP", "-t", "-iTCP:" + port, "-sTCP:LISTEN"]);
  if (result.exitCode === 1 && !result.stderr.length) return [];
  if (!result.success) throw new Error("無法用 lsof 確認本機伺服器。");
  return result.stdout.toString().trim().split(/\s+/).map(Number);
}

// 在 dylan-playground (Linux) 只停止同一專案、同一埠的 Bun serve.ts。
export async function restartServer(project = root, port = 8090) {
  const pids = listeners(port);
  for (const pid of pids) {
    const proc = "/proc/" + pid;
    const cwd = realpathSync(proc + "/cwd");
    const args = readFileSync(proc + "/cmdline", "utf8").split("\0").slice(1);
    const script = args.find(arg => arg && !arg.startsWith("-") && arg !== "run");
    if (basename(realpathSync(proc + "/exe")) !== "bun" || !script ||
        resolve(cwd, script) !== resolve(project, "serve.ts"))
      throw new Error(`埠 ${port} 由其他程序佔用（PID ${pid}），未停止。`);
  }
  for (const pid of pids) process.kill(pid, "SIGTERM");
  const deadline = Date.now() + 10000;
  while (pids.length && listeners(port).length) {
    if (Date.now() >= deadline) throw new Error("本機伺服器未能停止。");
    await Bun.sleep(100);
  }
  const child = spawn(process.execPath, ["serve.ts"], {
    cwd: project, env: { ...process.env, PORT: String(port) }, detached: true, stdio: "ignore",
  });
  let failure: Error | undefined;
  child.on("error", error => { failure = error; });
  child.unref();
  const url = `http://localhost:${port}/`;
  while (Date.now() < deadline) {
    if (failure) throw failure;
    if (child.exitCode !== null || child.signalCode) break;
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(1000) }).catch(() => null);
    await response?.body?.cancel();
    if (response?.status === 200 && listeners(port).includes(child.pid!)) return;
    await Bun.sleep(200);
  }
  throw new Error("本機重啟後未確認 HTTP 200：" + url);
}

async function publish() {
  // 測試沒通過時尚未讀取資料，不把未檢查誤報成「沒有變更」。
  let diff: ({ changed: boolean; pending: number } & ReturnType<typeof changes>) | undefined;
  let deployed = false;
  let localServer = false;
  try {
    const args = Bun.argv.slice(2);
    const { values } = parseArgs({
      args: args[0] === "--" ? args.slice(1) : args,
      options: { "dry-run": { type: "boolean" } },
    });
    command([process.execPath, "test"]);
    const status = command(["git", "status", "--porcelain", "--", ...targets], true);
    const before = parseShopData(JSON.parse(command(["git", "show", "HEAD:" + file], true)));
    const { files } = readStore(resolve(root, "data"));
    const data = files[0].data;
    diff = { changed: !!status, pending: files[1].data.shops.length, ...changes(before.shops, data.shops) };
    if (!status || values["dry-run"]) return;

    if (command(["git", "branch", "--show-current"], true) !== "main")
      throw new Error("每日發布只能在 main 執行。");
    command([process.execPath, "run", "build"]);
    command([process.execPath, "run", "test:ui"]);
    if (files.some(({ path, text }) => readFileSync(path, "utf8") !== text))
      throw new Error("測試期間店家資料有變更，請重新發布。");
    command(["git", "commit", "--only", "-m", "Update shop data from Threads (daily scan)", "--", ...targets]);
    command(["git", "push", "origin", "main"]);
    await waitForDeployment(data);
    deployed = true;
    await restartServer();
    localServer = true;
  } catch (error) {
    console.error("發布失敗：", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    const unchecked = { changed: null, pending: null, before: null, after: null, added: [], updated: [] };
    console.log(JSON.stringify({ ...(diff ?? unchecked), deployed, localServer }));
  }
}

if (import.meta.main) await publish();
