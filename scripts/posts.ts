import { stripImageLinks, threadUrl, timestamp } from "../src/model";
import { accountName } from "./special-accounts";

export interface RawMention {
  id: string;
  text: string;
  timestamp: string;
  shopNames?: string[];
}
export interface RawPost extends RawMention {
  url: string;
  author: string;
  likes?: number;
  comments?: RawMention[];
}

function mention(item: RawMention): RawMention {
  if (!item || typeof item.id !== "string" || !item.id.trim() || typeof item.text !== "string" ||
      (item.shopNames !== undefined && (!Array.isArray(item.shopNames) ||
        item.shopNames.some(s => typeof s !== "string"))))
    throw new Error("貼文或留言格式錯誤，請檢查 id、text 與 shopNames。");
  return {
    id: item.id, text: stripImageLinks(item.text),
    timestamp: new Date(timestamp(item.timestamp)).toISOString(),
    shopNames: item.shopNames?.slice().sort(),
  };
}

export function parsePost(post: RawPost): RawPost {
  const root = mention(post);
  const link = threadUrl(post.url);
  if (!link || typeof post.author !== "string" || "@" + accountName(post.author) !== link.author)
    throw new Error("Threads 貼文網址無效或與作者不符。");
  if ((post.likes !== undefined && (!Number.isSafeInteger(post.likes) || post.likes < 0)) ||
      (post.comments !== undefined && !Array.isArray(post.comments)))
    throw new Error("貼文讚數或留言格式錯誤。");
  const comments = (post.comments ?? []).map(mention).sort((a, b) =>
    a.id.localeCompare(b.id) || JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return { ...root, url: link.url, author: link.author, likes: post.likes, comments };
}
