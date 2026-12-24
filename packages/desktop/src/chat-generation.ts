/**
 * REQ-017 聊天操作代际：清空聊天、重新孵化或恢复存档后，作废旧大脑回答的交付资格。
 * 本模块不终止底层 LLM 进程，只在副作用边界拒绝迟到结果，避免误取消新代际问答。
 * @author Claude
 * @date 2026-11-18
 */
export class ChatOperationGeneration {
  /** 当前聊天操作代际；清空或恢复时递增，旧票据永久失效。 */
  private current = 0;

  /**
   * 捕获一次聊天操作所属代际。
   * @returns 当前代际票据；回答交付时必须原样带回
   */
  capture(): number {
    return this.current;
  }

  /**
   * 推进代际，使此前捕获的全部票据失效；已启动的大脑调用可自然结束但不得交付。
   * @returns 无返回值
   */
  invalidate(): void {
    this.current += 1;
  }

  /**
   * 判断票据是否仍属于当前代际。
   * @param ticket 聊天操作启动时捕获的票据
   * @returns true=仍允许思考态、失败提示或答案交付等副作用
   */
  isCurrent(ticket: number): boolean {
    return ticket === this.current;
  }

  /**
   * 仅在票据仍有效时执行交付闭包。
   * @param ticket 聊天操作启动时捕获的票据
   * @param deliver 更新聊天上下文、写日志和通知记录窗等完整交付动作
   * @returns true=已交付；false=旧代际，闭包未执行
   */
  deliver(ticket: number, deliver: () => void): boolean {
    if (!this.isCurrent(ticket)) return false;
    deliver();
    return true;
  }
}
