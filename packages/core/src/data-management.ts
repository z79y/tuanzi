/**
 * REQ-017 本地数据管理的跨层契约：动作、可报告写入范围与界面计数。
 * @author Claude
 * @date 2026-11-18
 */

/** 设置窗可发起的本地破坏性动作；GitHub 断开走钥匙串专用控制器，不混入文件编排。 */
export type DataManagementAction = 'clear-chat' | 'clear-memos' | 'clear-memories' | 'rehatch';

/** 实际已经落盘的范围；部分失败时供界面逐项说明，不能笼统显示成功。 */
export type DataManagementScope = 'chat' | 'memos' | 'memories' | 'state';

/** 设置窗确认前展示的真实本地数据量；条数均为主窗内存与落盘队列同步后的快照。 */
export interface DataManagementStats {
  /** chat-log.jsonl 中聊天与气泡记录总条数。 */
  chatEntries: number;
  /** memos.json 当前备忘条数。 */
  memoEntries: number;
  /** 当前个体共同回忆条数，不含匿名周账。 */
  memoryEntries: number;
  /** 当前同行图鉴已解锁奖励数。 */
  companionUnlocks: number;
}
