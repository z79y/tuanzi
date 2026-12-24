/**
 * 全量验收器报告生成测试：摘要、失败详情、转义与人工验收边界。
 *
 * @author Claude
 * @date 2026-11-19
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { acceptanceSteps, formatDuration, renderMarkdownReport, runStep, summarizeSteps } from './acceptance.mjs';

let tempDir;
beforeEach(async () => { tempDir = await mkdtemp(join(tmpdir(), 'tuanzi-acceptance-')); });
afterEach(async () => { await rm(tempDir, { recursive: true, force: true }); });

/** 构造报告步骤，避免每个用例重复完整字段。 */
function step(patch = {}) {
  return {
    id: 'unit', title: '全仓测试', command: 'npm test', status: 'passed',
    exitCode: 0, signal: null, durationMs: 1_250, log: 'artifacts/acceptance/unit.log',
    ...patch,
  };
}

describe('本地与 CI 验收边界', () => {
  it('本地必跑格式、Clippy 与 npm 全依赖审计，不把 cargo audit 变成本机安装前提', () => {
    const commands = acceptanceSteps().map((step) => [step.command, ...step.args].join(' '));
    assert.ok(commands.includes('cargo fmt --manifest-path packages/desktop/src-tauri/Cargo.toml -- --check'));
    assert.ok(commands.includes('cargo clippy --manifest-path packages/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings'));
    assert.ok(commands.includes('npm audit --audit-level=high'));
    assert.equal(commands.some((command) => command.startsWith('cargo audit')), false);
  });
});

describe('验收步骤摘要', () => {
  it('只有全部步骤通过才成功，失败数与耗时保留', () => {
    const steps = [step(), step({ id: 'rust', status: 'failed', exitCode: 101, durationMs: 2_000 })];
    assert.deepEqual(summarizeSteps(steps), { passed: 1, failed: 1, success: false, durationMs: 3_250 });
  });

  it('命令不存在或信号终止同样算失败', () => {
    const steps = [step({ status: 'failed', exitCode: null, signal: 'SIGTERM' })];
    assert.equal(summarizeSteps(steps).success, false);
  });
});

describe('Markdown 验收报告', () => {
  it('输出通过结果、命令、日志和人工验收项', () => {
    const markdown = renderMarkdownReport({
      version: 1,
      startedAt: '2026-11-19T00:00:00.000Z',
      finishedAt: '2026-11-19T00:00:01.250Z',
      success: true,
      steps: [step()],
      manualChecks: ['真实 Tauri 动画与鼠标手测'],
    });
    assert.match(markdown, /全量自动验收报告/);
    assert.match(markdown, /PASS/);
    assert.match(markdown, /npm test/);
    assert.match(markdown, /unit\.log/);
    assert.match(markdown, /真实 Tauri 动画与鼠标手测/);
  });

  it('失败报告显示退出码和信号，表格内容不会破坏 Markdown', () => {
    const markdown = renderMarkdownReport({
      version: 1,
      startedAt: '2026-11-19T00:00:00.000Z',
      finishedAt: '2026-11-19T00:00:02.000Z',
      success: false,
      steps: [step({ title: '插件 | 严格校验', status: 'failed', exitCode: null, signal: 'SIGTERM' })],
      manualChecks: [],
    });
    assert.match(markdown, /FAIL/);
    assert.match(markdown, /插件 \\| 严格校验/);
    assert.match(markdown, /SIGTERM/);
    assert.match(markdown, /未生成退出码/);
  });
});

describe('耗时格式', () => {
  it('毫秒与秒使用稳定可读格式', () => {
    assert.equal(formatDuration(999), '999ms');
    assert.equal(formatDuration(1_250), '1.25s');
  });
});

describe('真实命令执行', () => {
  it('非零退出码记录为失败并保留完整日志', async () => {
    const logPath = join(tempDir, 'failure.log');
    const result = await runStep({
      id: 'failure', title: '主动失败', command: process.execPath,
      args: ['-e', 'console.error("expected failure"); process.exit(7)'],
    }, logPath);
    assert.equal(result.status, 'failed');
    assert.equal(result.exitCode, 7);
    assert.match(await readFile(logPath, 'utf8'), /expected failure/);
  });

  it('命令不存在返回失败结果而不是让验收器异常退出', async () => {
    const result = await runStep({
      id: 'missing', title: '不存在命令', command: 'tuanzi-command-that-does-not-exist', args: [],
    }, join(tempDir, 'missing.log'));
    assert.equal(result.status, 'failed');
    assert.equal(result.exitCode, null);
  });
});
