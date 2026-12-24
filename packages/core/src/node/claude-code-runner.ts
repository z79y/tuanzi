/**
 * ClaudeCodeBrain 的 node 执行层(@tuanzi/core/node/claude-code 子路径):
 * execFile(无 shell,防注入)spawn 官方 `claude -p --output-format json`,
 * prompt 经 stdin 喂入(不拼进参数);--disallowedTools 禁掉写类工具(只读聊天);
 * timeout 到点由 execFile 自带超时 kill(SIGTERM),非零退出/超时 reject。
 * @author ZHANGYU1507
 * @date 2026-09-21
 */
import { execFile } from 'node:child_process';
import { ClaudeCodeRunner } from '../claude-code-brain';

/** execFile 回调形态(promisify 版不回传 child,这里手动包才能喂 stdin) */
export type ExecFileLike = (
  file: string,
  args: string[],
  options: { timeout: number },
  callback: (error: Error | null, stdout: string, stderr: string) => void,
) => { stdin?: { end: (chunk: string) => void } };

/** claude CLI 调用形态(唯一事实源;桌面 Rust 命令的参数与此保持一致) */
// NOTE(契约护栏):Rust 无法 import TS 常量——两端一致性由 desktop 的
// test/rust-args-contract.test.ts 锁死,改动本数组会触发该测试红灯。
export const CLAUDE_CODE_ARGS = [
  '-p',
  '--output-format',
  'json',
  '--disallowedTools',
  'Bash,Edit,Write,NotebookEdit',
] as const;

/**
 * 组装 node 执行层。
 * @param execFileFn 注入点:测试给替身,生产默认 node execFile
 * @returns ClaudeCodeRunner:prompt 经 stdin 喂 claude,resolve stdout 原文;超时/非零/ENOENT reject
 */
export function makeClaudeCodeRunner(execFileFn: ExecFileLike = execFile as unknown as ExecFileLike): ClaudeCodeRunner {
  return (prompt, timeoutMs) =>
    new Promise<string>((resolve, reject) => {
      const child = execFileFn(
        'claude',
        [...CLAUDE_CODE_ARGS],
        // execFile 自带 timeout:到点 SIGTERM kill,回调 error.killed=true —— 即「超时 30s kill」
        { timeout: timeoutMs },
        (error, stdout) => {
          if (error) return reject(error); // 非零退出/超时/启动失败(ENOENT 缺 claude)统一在此
          resolve(stdout);
        },
      );
      child.stdin?.end(prompt); // 提示经 stdin 传入并关闭(EOF 后 claude 开始处理)
    });
}
