/**
 * 状态存储接口:core 不碰 IO,实现由运行环境提供(node / tauri)
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { PetState } from '../types';

/**
 * 契约:
 * - loadState 返回 null 表示「没有可用状态」(不存在或已损坏,损坏时已备份),
 *   调用方此时应 newPet 重新孵化(剧情化:转世)
 * - saveState 必须原子写(临时文件 + rename),读者永不读到半个文件
 */
export interface StateStore {
  loadState(): Promise<PetState | null>;
  saveState(state: PetState): Promise<void>;
}
