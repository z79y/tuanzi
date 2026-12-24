/**
 * MCP server(stdio,spec §3.3):让 Claude 在会话里真能照顾团子。
 * 工具本质 = 追加事件(feed/pet_click)+ 只读状态;绝不写 state.json。
 * NOTE: 工具 handler 抛出的异常由 SDK 捕获并以 isError 内容返回客户端,进程不崩。
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
// zod 随 MCP SDK 硬依赖提升在根 node_modules;esbuild 打包内联,产物仍自包含
import { z } from 'zod';
import { formatStatusDetail, NOT_BORN_HINT } from '@tuanzi/core';
import { appendEventLine, TUANZI_DIR } from './hook-kit';
import { readPetState } from './state-read';
import { readPluginConfig } from './config-read';
import { wakeDesktop } from './wake';
import { bootstrapLockActive, readBootstrapStatus } from './bootstrap-status';
import { observeActivation } from './activation';
import { formatActivationStatus, formatWakeReport } from './wake-report';
// 版本号唯一来源 = package.json(esbuild 打包时内联,产物仍自包含);
// .claude-plugin/plugin.json 的版本一致性由 test/version-sync.test.ts 锁
import { version } from '../package.json';

async function statusText(): Promise<string> {
  const s = await readPetState(Date.now());
  return s ? formatStatusDetail(s) : NOT_BORN_HINT;
}

const server = new McpServer({ name: 'tuanzi', version });

server.registerTool(
  'tuanzi_feed',
  { description: '给桌面团子喂食 🍙(每天前 3 次有效)' },
  async () => {
    await appendEventLine({ type: 'feed', ts: Date.now(), meta: { source: 'mcp' } });
    return { content: [{ type: 'text', text: `已投喂(几秒内桌面结算)。${await statusText()}` }] };
  },
);

server.registerTool(
  'tuanzi_play',
  { description: '陪桌面团子玩 / 摸摸它(每分钟限一次有效)' },
  async () => {
    await appendEventLine({ type: 'pet_click', ts: Date.now(), meta: { source: 'mcp' } });
    return { content: [{ type: 'text', text: `摸了摸团子。${await statusText()}` }] };
  },
);

server.registerTool(
  'tuanzi_status',
  { description: '查看桌面团子当前状态(饱食/心情/健康/等级/XP)及首次编码激活观察' },
  async () => {
    const observation = await observeActivation({ tuanziDir: TUANZI_DIR, showGuide: false });
    return { content: [{ type: 'text', text: `${await statusText()}\n${formatActivationStatus(observation)}` }] };
  },
);

server.registerTool(
  'tuanzi_wake',
  {
    // REQ-007 双模式:默认幂等(已在跑不动);restart=true 杀旧进程树起新(代码更新后换新版团子)
    description: '唤醒桌面端团子:首次自动检查环境、补齐 Rust/npm 依赖并后台编译启动;已在跑则不重复拉起;restart=true 时杀掉老的桌面进程树再拉起',
    inputSchema: { restart: z.boolean().optional().describe('true = 杀旧进程树重启;缺省 false = 幂等,已在跑不动') },
  },
  async ({ restart }) => {
    const config = await readPluginConfig();
    const result = await wakeDesktop(config.repoPath, {}, restart ? 'restart' : 'ensure');
    const [status, observation] = await Promise.all([
      readBootstrapStatus(TUANZI_DIR),
      observeActivation({ tuanziDir: TUANZI_DIR, showGuide: true }),
    ]);
    const text = formatWakeReport({
      result, status, observation,
      lockActive: bootstrapLockActive(TUANZI_DIR), tuanziDir: TUANZI_DIR,
    });
    return { content: [{ type: 'text', text }] };
  },
);

await server.connect(new StdioServerTransport());
