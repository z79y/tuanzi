#!/usr/bin/env node
/**
 * 团子一键全量自动验收：统一运行前端/核心/插件测试、构建、Rust 与发布校验。
 * 所有步骤失败后仍继续执行，报告只证明自动化覆盖范围，不冒充真机或外部服务验收。
 *
 * @author Claude
 * @date 2026-11-19
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const STEP_TIMEOUT_MS = 15 * 60_000;
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

/** 自动报告必须保留的人工边界，防止“测试全绿”被误读成所有真实体验均已验收。 */
export const MANUAL_CHECKS = [
  '干净物理机上的 rustup、npm 安装、Rust 编译与首次唤醒',
  '真实 Tauri 窗口、3D 动画、鼠标手势、跨重启与闲置退出',
  '具备屏幕录制与辅助功能权限的 macOS 真实视觉 E2E（不纳入无头 CI）',
  '真实 Claude Code 会话及独立/本地模型的回答与降级',
  'macOS 钥匙串、GitHub Device Flow、私有仓库备份与恢复',
  '外部开发者的首次激活漏斗和长时间陪伴体验',
];

/**
 * 汇总步骤结果。
 *
 * @param {Array<{status:string,durationMs:number}>} steps 已执行步骤
 * @returns {{passed:number,failed:number,success:boolean,durationMs:number}} 数量、总成功状态和累计耗时
 */
export function summarizeSteps(steps) {
  const passed = steps.filter((step) => step.status === 'passed').length;
  const failed = steps.length - passed;
  return {
    passed,
    failed,
    success: steps.length > 0 && failed === 0,
    durationMs: steps.reduce((total, step) => total + step.durationMs, 0),
  };
}

/**
 * 格式化步骤耗时。
 *
 * @param {number} durationMs 毫秒耗时
 * @returns {string} 小于一秒显示毫秒，其余保留两位秒数
 */
export function formatDuration(durationMs) {
  return durationMs < 1_000 ? `${durationMs}ms` : `${(durationMs / 1_000).toFixed(2)}s`;
}

/** 转义 Markdown 表格单元格，命令或标题里的竖线不会破坏报告结构。 */
function mdCell(value) {
  return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
}

/**
 * 渲染人可读的 Markdown 验收报告。
 *
 * @param {{version:number,startedAt:string,finishedAt:string,success:boolean,steps:Array<object>,manualChecks:string[]}} report 验收快照
 * @returns {string} 完整 Markdown 文本
 */
export function renderMarkdownReport(report) {
  const summary = summarizeSteps(report.steps);
  const lines = [
    '# 团子全量自动验收报告',
    '',
    `- 结果：**${report.success ? 'PASS' : 'FAIL'}**`,
    `- 开始：${report.startedAt}`,
    `- 结束：${report.finishedAt}`,
    `- 步骤耗时：${formatDuration(summary.durationMs)}`,
    `- 通过 / 失败：${summary.passed} / ${summary.failed}`,
    '',
    '| 检查 | 结果 | 耗时 | 命令 | 日志 |',
    '|------|------|------|------|------|',
  ];
  for (const step of report.steps) {
    const outcome = step.status === 'passed'
      ? 'PASS'
      : `FAIL（${step.exitCode === null ? '未生成退出码' : `退出码 ${step.exitCode}`}${step.signal ? `，${step.signal}` : ''}）`;
    lines.push(`| ${mdCell(step.title)} | ${mdCell(outcome)} | ${formatDuration(step.durationMs)} | \`${mdCell(step.command)}\` | \`${mdCell(step.log)}\` |`);
  }
  lines.push(
    '',
    '## 自动化覆盖说明',
    '',
    '本报告覆盖仓库现有单元、集成、契约与打包冒烟测试，以及类型检查、桌面前端生产构建、Rust 格式 / Clippy / 测试、npm 生产依赖审计和插件严格校验。任一失败步骤都会在上方保留退出码或终止信号，完整输出见对应日志。',
    '',
    '## 仍需人工验收',
    '',
  );
  if (report.manualChecks.length === 0) lines.push('- 无');
  else for (const item of report.manualChecks) lines.push(`- ${item}`);
  lines.push('', '> 自动测试全绿不等于上述真实环境项目已经完成。', '');
  return lines.join('\n');
}

/**
 * 执行一个外部命令并透传/收集输出；spawn 失败与超时信号都会进入结果而非中断后续步骤。
 *
 * @param {{id:string,title:string,command:string,args:string[]}} step 待执行命令
 * @param {string} logPath 完整日志写入路径
 * @returns {Promise<object>} 包含退出码、信号、状态、耗时和相对日志路径的结果
 * @throws 日志目录或文件不可写时抛出
 */
export async function runStep(step, logPath) {
  const startedAt = Date.now();
  const command = [step.command, ...step.args].join(' ');
  let output = `$ ${command}\n\n`;
  console.log(`\n\x1b[36m[验收] ${step.title}\x1b[0m\n$ ${command}`);
  const result = await new Promise((finish) => {
    let spawnError;
    let settled = false;
    const env = { ...process.env, CI: '1' };
    // NOTE: 验收器自测会嵌套 spawn；Node 测试上下文只属当前进程，泄漏给子命令会干扰退出与覆盖写盘。
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_TEST_ID;
    const child = spawn(step.command, step.args, {
      cwd: ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      timeout: STEP_TIMEOUT_MS,
      killSignal: 'SIGTERM',
    });
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
      process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      output += chunk.toString();
      process.stderr.write(chunk);
    });
    child.once('error', (error) => { spawnError = error; });
    child.once('close', (exitCode, signal) => {
      if (settled) return;
      settled = true;
      finish({ exitCode, signal, error: spawnError });
    });
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      finish({ exitCode: null, signal: null, error });
    });
  });
  if (result.error) output += `\nspawn error: ${result.error.message}\n`;
  await mkdir(dirname(logPath), { recursive: true });
  await writeFile(logPath, output, 'utf8');
  const failed = result.error !== undefined || result.exitCode !== 0;
  const status = failed ? 'failed' : 'passed';
  console.log(`\x1b[${failed ? '31' : '32'}m[${failed ? '失败' : '通过'}] ${step.title}\x1b[0m`);
  return {
    ...step,
    command,
    status,
    exitCode: result.exitCode,
    signal: result.signal,
    durationMs: Date.now() - startedAt,
    log: relative(ROOT, logPath),
  };
}

/**
 * 返回完整本地验收步骤；顺序先快后慢，失败不短路以保证报告覆盖全部检查。
 * cargo audit 由 CI 显式安装并执行，不在本地默认步骤中猜测或跳过。
 *
 * @returns {Array<{id:string,title:string,command:string,args:string[]}>} 无静默跳过的本地检查命令
 */
export function acceptanceSteps() {
  return [
    // NOTE: Node runner 在子进程用例后可能保留覆盖写请求；断言完成后按官方选项退出，不影响失败判定。
    { id: 'runner-self-test', title: '验收器自测', command: process.execPath, args: ['--test', '--test-force-exit', 'scripts/acceptance.test.mjs'] },
    { id: 'typecheck', title: '三包 TypeScript 类型检查', command: NPM, args: ['run', 'typecheck'] },
    { id: 'vitest', title: '全仓 Vitest / 集成 / 契约 / 打包冒烟', command: NPM, args: ['test'] },
    { id: 'desktop-build', title: '桌面前端生产构建', command: NPM, args: ['run', 'build', '-w', '@tuanzi/desktop'] },
    { id: 'rust-fmt', title: 'Rust 格式检查', command: 'cargo', args: ['fmt', '--manifest-path', 'packages/desktop/src-tauri/Cargo.toml', '--', '--check'] },
    { id: 'rust-clippy', title: 'Rust Clippy 零警告检查', command: 'cargo', args: ['clippy', '--manifest-path', 'packages/desktop/src-tauri/Cargo.toml', '--all-targets', '--', '-D', 'warnings'] },
    { id: 'rust', title: 'Rust 原生层测试', command: 'cargo', args: ['test', '--manifest-path', 'packages/desktop/src-tauri/Cargo.toml'] },
    { id: 'npm-audit', title: 'npm 全依赖高危漏洞审计', command: NPM, args: ['audit', '--audit-level=high'] },
    { id: 'plugin-validate', title: 'Claude 插件严格校验', command: 'claude', args: ['plugin', 'validate', '--strict', '.'] },
  ];
}

/**
 * 执行全部验收并写入 JSON / Markdown 报告。
 *
 * @returns {Promise<void>} 报告写完后返回；有失败步骤时设置非零退出码
 * @throws 报告目录或文件不可写时抛出，由入口捕获并设置失败退出码
 */
export async function main() {
  const startedAt = new Date().toISOString();
  const reportDir = process.env.TUANZI_ACCEPTANCE_DIR
    ? resolve(ROOT, process.env.TUANZI_ACCEPTANCE_DIR)
    : resolve(ROOT, 'artifacts/acceptance');
  await mkdir(reportDir, { recursive: true });
  const steps = [];
  for (const step of acceptanceSteps()) {
    // 每步独立执行：即使前置类型检查失败，也继续收集其他功能的真实结果。
    steps.push(await runStep(step, resolve(reportDir, `${step.id}.log`)));
  }
  const summary = summarizeSteps(steps);
  const report = {
    version: 1,
    startedAt,
    finishedAt: new Date().toISOString(),
    success: summary.success,
    steps,
    manualChecks: MANUAL_CHECKS,
  };
  const jsonPath = resolve(reportDir, 'report.json');
  const markdownPath = resolve(reportDir, 'report.md');
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(markdownPath, renderMarkdownReport(report), 'utf8');
  console.log(`\n验收结果：${summary.success ? 'PASS' : 'FAIL'}（通过 ${summary.passed}，失败 ${summary.failed}）`);
  console.log(`JSON 报告：${jsonPath}`);
  console.log(`Markdown 报告：${markdownPath}`);
  if (!summary.success) process.exitCode = 1;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('[验收器失败]', error);
    process.exitCode = 1;
  });
}
