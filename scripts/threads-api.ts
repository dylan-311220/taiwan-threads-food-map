import { parsePost, type RawPost, type RawMention } from "./posts";
import { timestamp } from "../src/model";
import { accountName } from "./special-accounts";

interface Media {
  id: string;
  text?: string;
  timestamp: string;
  username: string;
  permalink: string;
  has_replies?: boolean;
}
interface Page<T> {
  data: T[];
  paging?: { next?: string; cursors?: { after?: string } };
}
interface Insight {
  name: string;
  values?: { value: number }[];
  total_value?: { value: number };
}
interface ScanWindow {
  since: number;
  until: number;
}

const origin = "https://graph.threads.net";
const fields = "id,text,timestamp,username,permalink,has_replies";

function windowParams(window?: ScanWindow): Record<string, string> {
  return window ? { since: String(window.since), until: String(window.until) } : {};
}

function inWindow(media: Media, window?: ScanWindow) {
  const time = timestamp(media.timestamp) / 1000;
  return !window || (time >= window.since && time <= window.until);
}

function retryDelay(header: string | null, attempt: number) {
  let delay = 1000 * 2 ** attempt;
  if (header) {
    const wait = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
    if (Number.isFinite(wait)) delay = Math.max(delay, wait);
  }
  return delay;
}

export class ThreadsClient {
  private warned = new Set<string>();

  constructor(
    private token: string,
    private request: (url: URL, init: RequestInit) => Promise<Response> = fetch,
    private sleep: (ms: number) => Promise<void> = Bun.sleep,
  ) {}

  private async readPage<T>(url: URL, optional?: string): Promise<Page<T> | undefined> {
    for (let attempt = 0; ; attempt++) {
      const response = await this.request(url, {
        headers: { Authorization: "Bearer " + this.token },
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
      if (response.ok) {
        const page: Page<T> = await response.json();
        if (!Array.isArray(page?.data)) throw new Error("Threads API 回傳格式不符。");
        return page;
      }
      const body = await response.json().catch(() => null);
      const code = body?.error?.code;
      const limited = response.status === 429 || [4, 17, 32, 613, 80006].includes(code);
      if (attempt < 4 && (limited || response.status >= 500)) {
        await this.sleep(retryDelay(response.headers.get("Retry-After"), attempt));
        continue;
      }
      if (optional && [10, 100, 200].includes(code) && [400, 403].includes(response.status)) {
        if (!this.warned.has(optional)) console.warn("部分貼文無權讀取" + optional + "，僅合併可讀取的資料。");
        this.warned.add(optional);
        return;
      }
      throw new Error(`Threads API ${url.pathname} 回傳 HTTP ${response.status}（代碼 ${code ?? "未知"}）。`);
    }
  }

  private async *pages<T>(path: string, params: Record<string, string>, optional?: string) {
    const first = new URL("/v1.0/" + path, origin);
    first.search = new URLSearchParams(params).toString();
    let url = first;
    const visited = new Set<string>();
    while (true) {
      visited.add(url.searchParams.get("after") ?? url.href);
      const page = await this.readPage<T>(url, optional);
      if (!page) return;

      let next: URL | undefined;
      if (page.paging?.next) {
        next = new URL(page.paging.next);
        if (next.origin !== origin || next.pathname !== first.pathname)
          throw new Error("Threads API 分頁連結無效。");
        next.searchParams.delete("access_token");
        // 每一頁只要求原查詢指定的欄位，不沿用分頁網址夾帶的媒體欄位。
        if (params.fields) next.searchParams.set("fields", params.fields);
        else next.searchParams.delete("fields");
      } else if (page.data.length && page.paging?.cursors?.after) {
        // Threads 也會只提供游標，這時持續讀到空頁或沒有下一個游標。
        next = new URL(first);
        next.searchParams.set("after", page.paging.cursors.after);
      }
      if (next && visited.has(next.searchParams.get("after") ?? next.href))
        throw new Error("Threads API 分頁連結重複。");
      yield { items: page.data, next };
      if (!next) return;
      url = next;
    }
  }

  private async post(media: Media): Promise<RawPost> {
    const id = encodeURIComponent(media.id);
    const comments: RawMention[] = [];
    if (media.has_replies !== false) {
      for await (const page of this.pages<RawMention>(
        id + "/conversation", { fields: "id,text,timestamp" },
      )) {
        for (const reply of page.items) {
          comments.push({ id: reply.id, text: reply.text ?? "", timestamp: reply.timestamp });
        }
      }
    }
    let likes: number | undefined;
    for await (const page of this.pages<Insight>(id + "/insights", { metric: "likes" }, "讚數")) {
      const insight = page.items.find((m) => m.name === "likes");
      likes = insight?.values?.[0]?.value ?? insight?.total_value?.value;
      if (likes !== undefined) break;
    }
    return {
      id: media.id,
      text: media.text ?? "",
      url: media.permalink,
      author: media.username,
      timestamp: media.timestamp,
      likes,
      comments,
    };
  }

  async *postPages(source: { username: string } | { q: string },
      { after, window, seen = new Set<string>() }: { after?: string; window?: ScanWindow; seen?: Set<string> }) {
    const account = "username" in source;
    const path = account ? "profile_posts" : "keyword_search";
    const params = { ...(account ? source : { q: source.q, search_type: "RECENT" }),
      fields, ...windowParams(window), ...(after && { after }) };
    for await (const page of this.pages<Media>(path, params)) {
      const posts: RawPost[] = [];
      const failures: string[] = [];
      for (const media of page.items) {
        try {
          if (account && accountName(media.username) !== source.username) continue;
          if (seen.has(media.id) || !inWindow(media, window)) continue;
          posts.push(parsePost(await this.post(media)));
          seen.add(media.id);
        } catch (error) {
          failures.push(`貼文 ${media?.id ?? "未知"}：${error instanceof Error ? error.message : error}`);
        }
      }
      const nextCursor = page.next?.searchParams.get("after") ?? null;
      if (account && page.next && !nextCursor) failures.push("帳號分頁缺少 after 游標。");
      yield { posts, nextCursor, failures };
    }
  }
}
