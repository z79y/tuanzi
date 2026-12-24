/**
 * MCP server 冒烟:initialize 握手 + tools/list 含团子工具 + tuanzi_wake 调用兜底
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DIST = join(__dirname, '..', 'dist');

let home: string;
beforeEach(async () => {
  // TUANZI_HOME + HOME 双隔离:唤醒逻辑缺省读 $HOME/.claude/...,不能碰真实环境
  home = await mkdtemp(join(tmpdir(), 'tuanzi-mcp-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** 与 MCP stdio server 做一轮 ndjson JSON-RPC 对话 */
function rpc(lines: object[]): Promise<object[]> {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [join(DIST, 'mcp-server.mjs')], {
      env: { ...process.env, TUANZI_HOME: home, HOME: home },
    });
    let buf = '';
    const out: object[] = [];
    child.stdout.on('data', (c: Buffer) => {
      buf += c.toString();
      const parts = buf.split('\n');
      buf = parts.pop()!;
      for (const p of parts) if (p.trim()) out.push(JSON.parse(p));
      if (out.length >= lines.length) { child.kill(); resolve(out); }
    });
    child.on('error', reject);
    setTimeout(() => { child.kill(); reject(new Error('mcp timeout')); }, 10_000);
    child.stdin.write(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  });
}

const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {
  protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } } };

describe('dist/mcp-server.mjs(需先 npm run build)', () => {
  it('initialize + tools/list → tuanzi_feed/play/status/wake', async () => {
    const res = await rpc([INIT, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }]);
    const tools = (res[1] as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    expect(tools).toContain('tuanzi_feed');
    expect(tools).toContain('tuanzi_play');
    expect(tools).toContain('tuanzi_status');
    expect(tools).toContain('tuanzi_wake');
  }, 15_000);

  it('tools/call tuanzi_wake:隔离环境下仓库发现不到 → 回复找不到窝,不 throw', async () => {
    const res = await rpc([INIT, { jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'tuanzi_wake', arguments: {} } }]);
    const text = (res[1] as { result: { content: { text: string }[] } }).result.content[0]!.text;
    expect(text).toContain('找不到');
  }, 15_000);

  it('REQ-013:首次 already 返回三条 CLI 引导，同一状态目录再次唤醒不重复', async () => {
    await writeFile(join(home, 'desktop.json'), JSON.stringify({ pid: 1, startedAt: Date.now() }), 'utf8');
    const res = await rpc([
      INIT,
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'tuanzi_wake', arguments: {} } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'tuanzi_wake', arguments: {} } },
    ]);
    const texts = res.slice(1).map((r) =>
      (r as { result: { content: { text: string }[] } }).result.content[0]!.text);
    expect(texts[0]).toContain('首次引导');
    expect(texts[0]).toContain('ready：是');
    expect(texts[0]).toContain('activated：否');
    expect(texts[1]).not.toContain('首次引导');
  }, 15_000);

  it('REQ-013:tuanzi_status 区分桌面离线且编码事件已收到，不假报 activated', async () => {
    await writeFile(join(home, 'desktop.json'), JSON.stringify({ pid: 1, startedAt: Date.now() - 1_000 }), 'utf8');
    await rpc([INIT, { jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'tuanzi_wake', arguments: {} } }]);
    await writeFile(join(home, 'desktop.json'), JSON.stringify({ pid: 99_999_999, startedAt: Date.now() - 1_000 }), 'utf8');
    await writeFile(join(home, 'events.jsonl'), `${JSON.stringify({
      type: 'code_written', ts: Date.now(), meta: { lines: 8 },
    })}\n`, 'utf8');

    const res = await rpc([INIT, { jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'tuanzi_status', arguments: {} } }]);
    const text = (res[1] as { result: { content: { text: string }[] } }).result.content[0]!.text;
    expect(text).toContain('已收到编码事件');
    expect(text).toContain('桌面未运行');
    expect(text).toContain('activated：否');
  }, 15_000);
});
