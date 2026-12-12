// 公開帳號的貼文與整串留言均納入掃描，不需符合搜尋關鍵字。
export const SPECIAL_ACCOUNTS = ["zeke_6973"]; // 饕餮熊

export function accountName(author: string) {
  return author.trim().replace(/^@/, "").toLowerCase();
}
