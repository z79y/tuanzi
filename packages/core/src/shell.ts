/**
 * 团子 shell(聊天窗跑腿)意图解析与黑名单。
 * 信任模型:设置窗「命令免确认」开关 = 信任级别——关闭时条条确认(举着命令问),
 * 打开时直接跑;灭世命令(黑名单)两种模式都不放行,确认也没用。
 * R6 同款保守:必须有「跑/执行/运行」动词或反引号包裹才命中,拿不准当聊天。
 * @author ZHANGYU1507
 * @date 2026-10-08
 */

/** 归一化:剥称呼前缀与请求语(与 shortcuts.ts 同一手感) */
function normalize(text: string): string {
  return text
    .trim()
    .replace(/^(?:@?(?:团子|团团)|@?tuanzi)[,,\s]*/iu, '')
    .replace(/^(?:帮我|给我|麻烦你?|请)/u, '')
    .trim();
}

/**
 * 「跑/执行/运行 X」或反引号 `X` → 提取命令原文。
 * @returns 命令原文(trim 后);不是 shell 意图返回 null
 */
export function matchShellCommand(text: string): string | null {
  const t = normalize(text);
  // 反引号包裹 = 明确给命令(「跑一下 `npm test`」或裸「`ls -la`」)
  const bt = /`([^`\n]{1,200})`/.exec(t);
  if (bt?.[1]?.trim()) return bt[1].trim();
  // 动词前缀:跑/执行/运行(一下|下)? + 命令
  const m = /^(?:跑|执行|运行)(?:一下|下)?\s*(.+)$/u.exec(t);
  const cmd = m?.[1]?.trim().replace(/[。!??~…\s]+$/u, '');
  return cmd ? cmd : null;
}

/**
 * 灭世命令黑名单:确认也没用,永不放行。
 * 覆盖:sudo(权限提升)、rm -rf 根/家目录、mkfs、dd 写设备、fork 炸弹。
 * NOTE: 黑名单是兜底不是防线——真正的闸是确认流/信任开关;这里只挡「没有任何场景该由它执行」的。
 */
const SHELL_BLACKLIST: readonly RegExp[] = [
  /^\s*sudo\s/i,
  /\brm\s+(-[a-z]*[rf][a-z]*\s+)+(--no-preserve-root\s+)?(\/|~|\*|["']?\$(?:HOME|\{HOME\})(?=$|[\s/"';|&]))/i,
  /\bmkfs\b/i,
  /\bdd\s+.*\bof=\/dev\//i,
  /:\(\)\s*\{\s*:\|:&\s*\}\s*;:/,
];

/**
 * @param command 待执行的 shell 原文
 * @returns true = 命中已知灭世命令,两种信任模式都拒跑;false 不代表命令绝对安全
 */
export function isShellBlacklisted(command: string): boolean {
  return SHELL_BLACKLIST.some((re) => re.test(command));
}

/** 确认词(归一后精确命中才算;「确定吗」「确定一下」不算) */
export function isConfirmText(text: string): boolean {
  return /^(?:确定|确认|嗯+|是的|对|好的?)$/u.test(
    normalize(text).replace(/[。!??~…\s]+$/u, ''),
  );
}

/** shell 输出落盘截断(字节约估:字符数 ≤2000,守 chat-log 单行 <4KB 契约) */
export function clipShellOutput(text: string, max = 2000): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
