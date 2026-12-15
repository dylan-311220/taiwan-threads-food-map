import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { stripImageLinks, threadUrl, timestamp } from "../src/model";
import type { RawMention, RawPost } from "./posts";
import { accountName } from "./special-accounts";

type Row = Record<string, unknown>;
const object = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const string = (v: unknown) => typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";

function field(row: Row, ...keys: string[]) {
  for (const key of keys) {
    const value = string(row[key]);
    if (value) return value;
  }
  return "";
}

function date(value: string) {
  try {
    if (/^\d{10}(?:\d{3})?$/.test(value))
      return new Date(Number(value) * (value.length === 10 ? 1000 : 1)).toISOString();
    return new Date(timestamp(value.replace(" ", "T"))).toISOString();
  } catch {
    return ""; // 交給 prep 列入待確認，不能用掃描時間代替。
  }
}

function firstDate(row: Row, ...keys: string[]) {
  for (const key of keys) {
    const value = string(row[key]);
    if (!value) continue;
    const parsed = date(value);
    if (parsed) return parsed;
  }
  return "";
}

function postFields(row: Row, mention: RawMention): RawPost {
  const user = row.user ?? row.author ?? row.owner;
  const handle = field(row, "username", "user_name", "handle", "author_username", "authorUsername")
    || (object(user) ? field(user, "username", "user_name", "handle", "name") : string(user));
  const author = handle ? "@" + accountName(handle) : "";
  const code = field(row, "shortcode", "short_code", "code");
  const link = threadUrl(field(row, "url", "permalink", "permaLink", "link", "post_url", "postUrl", "thread_url", "threadUrl", "comment_url", "commentUrl"))
    ?? (code && author ? threadUrl(`https://www.threads.com/${author}/post/${code}`) : null);
  const rawLikes = field(row, "likes", "like_count", "likeCount", "likes_count", "likesCount")
    || (object(row.likes) ? field(row.likes, "count") : "");
  const likes = /^\d+(?:,\d{3})*$/.test(rawLikes) ? Number(rawLikes.replaceAll(",", "")) : undefined;
  return {
    ...mention, url: link?.url ?? "", author: author || link?.author || "",
    // scan 會用明示的 0 覆蓋既有讚數，缺值須留空。
    likes: Number.isSafeInteger(likes) ? likes : undefined,
  };
}

function parentId(row: Row) {
  const ref = row.root_post ?? row.rootPost ?? row.replied_to ?? row.repliedTo ?? row.reply_to ?? row.parent;
  return field(row, "root_post_id", "rootPostId", "parent_post_id", "parentPostId",
    "parent_id", "parentId", "parent_thread_id", "parentThreadId",
    "reply_to_id", "replyToId", "in_reply_to_id", "inReplyToId",
    "replied_to_id", "repliedToId") || (object(ref) ? field(ref, "id", "pk") : string(ref));
}

type Comment = RawMention & { parent: string };

// GraphQL edges/node、data、results 等包裝不限定深度。只有留言容器會繼承貼文 ID。
function walk(value: unknown, posts: RawPost[], comments: Comment[], parent = "", isComment = false) {
  if (Array.isArray(value)) {
    for (const child of value) walk(child, posts, comments, parent, isComment);
    return;
  }
  if (!object(value)) return;
  const postId = field(value, "post_id", "postId", "thread_id", "threadId");
  const commentId = field(value, "comment_id", "commentId", "reply_id", "replyId");
  const id = commentId || field(value, "id", "pk", "media_id", "mediaId") || postId;
  const caption = value.caption;
  const content = object(value.content) ? value.content.text : value.content;
  const body = value.text ?? value.comment_text ?? value.commentText ?? value.body ?? content ?? value.message
    ?? (object(caption) ? caption.text : caption);
  const record = id && typeof body === "string";
  const explicitPost = postId && postId !== id ? postId : "";
  const linked = explicitPost || parentId(value);
  const root = explicitPost || parent || (linked !== id ? linked : "");
  if (record) {
    const item = {
      id, text: stripImageLinks(body.trim()),
      timestamp: firstDate(value, "timestamp", "created_at_ts", "createdAtTs", "created_at", "createdAt",
        "taken_at", "takenAt", "published_at", "publishedAt", "created_time", "createdTime", "time", "date"),
    };
    if (root || isComment || commentId || value.type === "comment")
      comments.push({ ...item, parent: root });
    else posts.push(postFields(value, item));
  }
  for (const [key, child] of Object.entries(value)) {
    if (!child || typeof child !== "object") continue;
    if (["caption", "user", "author", "owner", "parent", "root_post", "rootPost", "replied_to", "repliedTo", "reply_to"].includes(key)) continue;
    const nested = /^(comments?|replies|reply|conversation|child_comments|childComments)$/i.test(key);
    // 帳號的 replies 若有自己的連結且沒有父貼文，仍可作為獨立貼文。
    const context = root || (nested && (record || /^comments?$/i.test(key)) ? id : !record ? postId : "");
    const comment = isComment || /^comments?$/i.test(key) || (nested && !!context);
    walk(child, posts, comments, context, comment);
  }
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export function chronological(a: RawMention, b: RawMention) {
  return compare(a.timestamp, b.timestamp) || compare(a.id, b.id);
}

function merge<T extends RawMention>(rows: T[]) {
  // 優先使用未截斷的文字。同長時依內容選取，與檔名、頁面順序無關。
  const sorted = rows.sort((a, b) => b.text.length - a.text.length || compare(JSON.stringify(a), JSON.stringify(b)));
  const result = { ...sorted[0] };
  result.timestamp = sorted.map(r => r.timestamp).filter(Boolean).sort()[0] ?? "";
  return result;
}

export function normalizeDumps(dumps: unknown[]) {
  const posts: RawPost[] = [];
  const comments: Comment[] = [];
  for (const dump of dumps) walk(dump, posts, comments);
  const byId = new Map<string, RawPost>();
  for (const [id, copies] of Map.groupBy(posts, p => p.id)) {
    const post = merge(copies);
    const source = copies.find(p => p.url && threadUrl(p.url)?.author === p.author);
    if (source) {
      post.author = source.author;
      post.url = source.url;
    }
    for (const { likes } of copies)
      if (likes !== undefined) post.likes = Math.max(post.likes ?? 0, likes);
    post.comments = [];
    byId.set(id, post);
  }
  let orphanComments = 0;
  const replies = new Map<string, Comment>();
  for (const [id, copies] of Map.groupBy(comments, c => c.id)) {
    const reply = merge(copies);
    reply.parent = copies.find(c => byId.has(c.parent))?.parent || copies.find(c => c.parent)?.parent || "";
    replies.set(id, reply);
  }
  for (const { parent, ...item } of replies.values()) {
    let target = parent;
    const seen = new Set<string>();
    while (replies.has(target) && !byId.has(target) && !seen.has(target)) {
      seen.add(target);
      target = replies.get(target)!.parent;
    }
    const post = byId.get(target);
    if (post) post.comments!.push(item);
    else orphanComments++;
  }
  for (const post of byId.values()) post.comments!.sort(chronological);
  return { posts: [...byId.values()].sort(chronological), inputPosts: posts.length, orphanComments };
}

export function readDumps(dir: string, exclude: string[]) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile() && /\.json$/i.test(f.name))
    .map(f => resolve(f.parentPath, f.name)).filter(path => !exclude.includes(path)).sort();
  if (!files.length) throw new Error("找不到 JSON 輸入檔。");
  return files.map(path => {
    const raw = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
    try {
      // Threads 常用超過 JS 安全整數範圍的 ID。保留原始十進位數字。
      return JSON.parse(raw, (_key, value, context?: { source: string }) =>
        typeof value === "number" && !Number.isSafeInteger(value) && context ? context.source : value);
    } catch {
      throw new Error("無效的 JSON：" + path);
    }
  });
}
