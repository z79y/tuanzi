/**
 * REQ-013 CLI 唤醒报告：阶段/运行状态/失败恢复与 ready、activated 文案契约。
 *
 * @author Claude
 * @date 2026-11-18
 */
import { describe, expect, it } from 'vitest';
import type { ActivationObservation } from '../src/activation';
import type { BootstrapPhase, BootstrapStatus, BootstrapWorkPhase } from '../src/bootstrap-status';
import { formatActivationStatus, formatWakeReport } from '../src/wake-report';

const DIR = '/tmp/tuanzi-report-test';

/** 构造准备进度快照，测试只关心阶段与消息，其余字段使用合法占位值。 */
function status(phase: BootstrapPhase, message: string, failedPhase?: BootstrapWorkPhase): BootstrapStatus {
  return {
    version: 1, pid: 123, repoRoot: '/repo', phase, message,
    startedAt: 1_000, updatedAt: 2_000, ...(failedPhase ? { failedPhase } : {}),
  };
}

/** 构造激活观察；默认在线、未激活、无待消费事件且不重复引导。 */
function observation(patch: Partial<ActivationObservation> = {}): ActivationObservation {
  return { ready: true, activated: false, eventPending: false, guide: false, ...patch };
}

describe('首次准备进度与失败恢复', () => {
  it('准备 Rust 时显示当前阶段、后台存活、日志与幂等说明', () => {
    const text = formatWakeReport({
      result: 'preparing', status: status('installing-rust', '正在安装 Rust'), lockActive: true,
      observation: observation({ ready: false }), tuanziDir: DIR,
    });
    expect(text).toContain('准备 Rust');
    expect(text).toContain('后台运行中');
    expect(text).toContain('不会启动第二份');
    expect(text).toContain('bootstrap.log');
    expect(text).not.toContain('activated：是');
  });

  it('npm 失败时显示失败阶段、原因、日志和可安全重试动作', () => {
    const text = formatWakeReport({
      result: 'failed', status: status('failed', 'npm install 失败(exit 17)', 'installing-deps'),
      lockActive: false, observation: observation({ ready: false }), tuanziDir: DIR,
    });
    expect(text).toContain('安装 npm 依赖');
    expect(text).toContain('npm install 失败(exit 17)');
    expect(text).toContain('再次执行 /tuanzi');
    expect(text).toContain('已成功阶段会自动跳过');
  });

  it('编译与等待心跳是两个可观察阶段，重试时保留上次失败原因', () => {
    const waiting = formatWakeReport({
      result: 'preparing', status: status('waiting-desktop', '等待心跳'), lockActive: true,
      observation: observation({ ready: false }), tuanziDir: DIR,
    });
    expect(waiting).toContain('等待桌面心跳');

    const retry = formatWakeReport({
      result: 'preparing', status: status('failed', 'npm run dev 提前退出', 'compiling'), lockActive: true,
      observation: observation({ ready: false }), tuanziDir: DIR,
    });
    expect(retry).toContain('上次失败');
    expect(retry).toContain('编译桌面端');
    expect(retry).toContain('重新检查环境');
  });
});

describe('首次引导与激活状态文案', () => {
  it('首次 ready 输出三条轻量引导，并明确 ready 不等于 activated', () => {
    const text = formatWakeReport({
      result: 'already', status: status('ready', '团子已经上桌'), lockActive: false,
      observation: observation({ guide: true }), tuanziDir: DIR,
    });
    expect(text).toContain('首次引导');
    expect(text).toContain('右键查看状态或喂食');
    expect(text).toContain('回到终端继续写代码');
    expect(text).toContain('以「团子」开头');
    expect(text).toContain('ready：是');
    expect(text).toContain('activated：否');
  });

  it('后续唤醒不重复引导；真实反馈激活后才报告 activated', () => {
    const waiting = formatWakeReport({
      result: 'already', status: null, lockActive: false, observation: observation(), tuanziDir: DIR,
    });
    expect(waiting).not.toContain('首次引导');
    expect(waiting).toContain('当前未观察到待消费事件');

    const activated = formatActivationStatus(observation({ activated: true }));
    expect(activated).toContain('ready：是');
    expect(activated).toContain('activated：是');
  });

  it('桌面未运行与未收到事件分别表达；已入队事件不会丢成未收到', () => {
    expect(formatActivationStatus(observation({ ready: false }))).toContain('当前未观察到待消费事件');
    const pending = formatActivationStatus(observation({ ready: false, eventPending: true }));
    expect(pending).toContain('已收到编码事件');
    expect(pending).toContain('桌面未运行');
    expect(pending).toContain('activated：否');

    const onlinePending = formatActivationStatus(observation({ eventPending: true }));
    expect(onlinePending).toContain('等待桌面消费');
  });

  it('wake 返回 preparing 后 bootstrap 已完成，以最新 ready 事实而非旧动作报告', () => {
    const text = formatWakeReport({
      result: 'preparing', status: status('ready', '团子已经上桌'), lockActive: false,
      observation: observation({ ready: true }), tuanziDir: DIR,
    });
    expect(text).toContain('团子已经在桌上啦');
    expect(text).toContain('ready：是');
    expect(text).not.toContain('正在后台自动安装');
    expect(text).not.toContain('当前阶段：检查环境');
    expect(text).not.toContain('后台运行中');
  });

  it('不可见排干间隙使用不确定口径，不断言事件从未收到', () => {
    const text = formatActivationStatus(observation({ ready: true }));
    expect(text).toContain('可能正在结算');
    expect(text).not.toContain('尚未收到有效编码事件');
  });

  it('bootstrap ready 后心跳消失且任务退出，不再谎称检查环境或后台运行', () => {
    const text = formatWakeReport({
      result: 'preparing', status: status('ready', '桌面心跳已确认'), lockActive: false,
      observation: observation({ ready: false }), tuanziDir: DIR,
    });
    expect(text).toContain('准备任务已结束');
    expect(text).toContain('心跳');
    expect(text).not.toContain('当前阶段：检查环境');
    expect(text).not.toContain('后台运行中');
    expect(text).not.toContain('正在后台自动安装');
  });
});
