/**
 * REQ-011 在途 shell 执行计数器：恢复前等待命令结果与审计处理全部结束。
 *
 * @author Claude
 * @date 2026-11-17
 */
export class ShellExecutionTracker {
  private active = 0;
  private readonly idleWaiters = new Set<() => void>();

  /**
   * 登记一个真实命令执行；调用方必须在结果处理后配对 end。
   *
   * @returns 无返回值
   */
  begin(): void {
    this.active += 1;
  }

  /**
   * 完成一个命令的结果处理与审计入队，并在全部结束时唤醒恢复等待方。
   *
   * @returns 无返回值
   */
  end(): void {
    this.active = Math.max(0, this.active - 1);
    if (this.active !== 0) return;
    for (const resolve of this.idleWaiters) resolve();
    this.idleWaiters.clear();
  }

  /**
   * 等待当前所有命令完成；零在途时立即完成。
   *
   * @returns 在途计数归零后 resolve
   */
  waitForIdle(): Promise<void> {
    if (this.active === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.add(resolve));
  }
}
