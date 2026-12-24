/**
 * 团子文案库——全部台词的唯一来源(红线:文案只进 core 文案库)
 * 结构:场景 → 状态分档 → 候选台词;TemplateBrain 按 conditionOf 分档抽取
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { EvolutionStage, Reaction, BEAST_MIN_LEVEL } from './types';
import { PetActionId } from './actions';
import type { CompanionRewardId, CompanionUnlock } from './companion';
import { ConditionTier } from './brain';
import { ShortcutAction } from './shortcuts';
import { ToolResult } from './agent';
import type { SharedMemory, SharedMemoryKind, WeeklySummary } from './memories';
import type { Memo } from './memos';
import type { DataManagementAction, DataManagementScope, DataManagementStats } from './data-management';

type TierLines = Record<ConditionTier, string[]>;

/** 饿扁趴下那句台词(单点定义;REACTION_LINES.leave 三档与 settle 穿越播报共用) */
export const LEAVE_LINE = '(瘪)我饿扁了……戳我喂口饭吧';

/** REQ-001 R5 阈值播报:饱食下行穿越 60(提醒档,受说话预算约束) */
export const SATIETY_WARN_LINE = '肚子有点饿了……(戳菜单喂我?)';

/** REQ-001 R5 阈值播报:饱食下行穿越 10(告警档,豁免预算) */
export const SATIETY_SOS_LINE = '救命……快饿扁了……喂我……';

/** REQ-001 R5:喂食喂到 100 喊饱(覆盖普通进食台词,告诉用户可以停手了) */
export const SATIETY_FULL_LINE = '好饱好饱!吃不下了……';

/** REQ-008:被捏晕的吐槽(10s 捏 10 次触发;平铺不分档——晕就是晕,不看状态) */
export const SQUISH_DIZZY_LINES: string[] = [
  '主、主人,轻点啦…(晕)',
  '呜哇——我要被捏扁了!',
  '(>_<) 救命, jelly 也是有尊严的!',
  '晕乎乎的…你解压了,我升天了…',
];

/** REQ-009:双击/预览旋转的吐槽(60s 冷却;冷却内只演动作,不重复冒气泡) */
export const SPIN_LINES: string[] = [
  '哇——晕晕晕!',
  '天旋地转……但是好玩!',
  '呼——看我转一圈!',
];

/** REQ-018 动作库显示名；设置窗与后续动作预览共用，ID 顺序由 actions.ts 定义。 */
export const ACTION_LABELS: Record<PetActionId, string> = {
  spin: '原地旋转',
  backflip: '后空翻',
  happy: '开心连跳',
  sad: '垂头丧气',
  wiggle: '果冻摇摆',
  bow: '鞠躬致谢',
  dance: '跳舞',
  shy: '害羞脸红',
  sneeze: '打喷嚏',
  bubble: '吐泡泡',
};

/** REQ-018 设置窗动作页文案。 */
export const ACTION_SETTINGS_LINES = {
  tab: '动作',
  title: '动作游乐场',
  mode: '双击动作',
  sequence: '顺序轮换',
  random: '随机（不连续重复）',
  order: '动作顺序',
  testSuccess: '测试成功动作',
  testFailure: '测试失败动作',
  hint: '单击动作项立即表演；拖动左侧拖柄调整顺序，立即生效。',
} as const;

/**
 * 动作排序按钮的无障碍名称。
 * @param action 动作显示名
 * @param direction -1 上移，1 下移
 * @returns 屏幕阅读器可读的完整操作名称
 */
export function actionMoveAriaLabel(action: string, direction: -1 | 1): string {
  return `${direction === -1 ? '上移' : '下移'}${action}`;
}

/**
 * REQ-010:聊天窗快捷语录(一期内置;二期自定义走 config.json)。
 * NOTE: 前 4 条措辞与直通 matcher(F3 专注/F4 日报/F5 备忘录/F2 终端计数)锁定,
 * 改动必须同步 quick-phrases contract 测试——落不进直通就少了一半快感。
 */
export const QUICK_PHRASES: string[] = [
  '陪我专注 25 分钟',
  '今天干了啥',
  '我该干嘛来着',
  '几个终端在干活',
  '夸我一句',
  '讲个冷笑话',
];

/**
 * F2 直通回答:活跃终端计数(数据来自 sessions 目录心跳,离线/模板脑也诚实)。
 * @param n 活跃会话数(countActive 口径)
 */
export function sessionCountLine(n: number): string {
  if (n <= 0) return '现在没有终端在干活……就我们俩?';
  if (n === 1) return '现在只有 1 个终端在陪我干活。';
  return `我数了数,现在有 ${n} 个终端在陪我干活!`;
}

/** 事件反应台词(气泡) */
export const REACTION_LINES: Record<Reaction, TierLines> = {
  greet: {
    great: ['嗷呜!今天也元气满满!', '你来啦!我蹦!'],
    ok: ['你来啦,今天写得动吗?', '嗨——我在这儿呢。'],
    bad: ['呜……你来了就好。', '(蔫)……能摸摸我吗?'],
  },
  happy: {
    great: ['咕噜咕噜~太棒了!', '开心到弹起来!'],
    ok: ['咕噜咕噜~', '嘿嘿,不错嘛。'],
    bad: ['(努力挤出一个笑)咕噜……', '有好事?那、那我也开心一下……'],
  },
  sad: {
    // REQ-001:失败是唯一工作流告警,口吻带「看看报错再试」的行动暗示;bad 档蔫到没力气建议(档位笑点保留)
    great: ['欸?怎么挂了……不哭不哭。', '没事没事,下次一定绿!', '挂啦!要不再跑一遍试试?'],
    ok: ['呜,失败了……我陪你。', '别灰心,我在这儿。', '挂了……看看报错,再试一次?'],
    bad: ['(蔫成一团)……都会好的。', '呜……我也想哭。'],
  },
  eat: {
    great: ['唔姆唔姆……好次!', '吧唧吧唧,饱了饱了!'],
    ok: ['唔姆唔姆…好吃!', '谢谢投喂!'],
    bad: ['(狼吞虎咽)……活过来了。', '终于……有饭吃了……'],
  },
  sleep: {
    great: ['(满足)ZZZ……', '吃饱睡,睡饱吃~'],
    ok: ['呼……眯一会儿。', 'ZZZ……'],
    bad: ['(虚弱地)睡一下……就好。', '……晚安。'],
  },
  sick: {
    great: ['(打了个喷嚏)……欸?', '好像……有点不舒服?'],
    ok: ['头晕晕的……', '(发烫)呜……'],
    bad: ['(病倒了)……救……', '好难受……别走……'],
  },
  levelup: {
    great: ['升级!我变强了!', 'Lv up!闪闪发亮!'],
    ok: ['升级了!继续努力!', '我长大了一点!'],
    bad: ['(虚弱地)升……升级了……', '升级了……想要庆祝的饭……'],
  },
  evolve: {
    great: ['进化!!!!看我的新形态!', '我——变——身——啦!'],
    ok: ['进化了!感觉身体不一样了!', '新形态,登场!'],
    bad: ['(拼尽全力)进……化……!', '进化了……快给我好吃的庆祝……'],
  },
  leave: {
    // 饿扁趴下的那一刻,台词与档位无关(单点定义见 LEAVE_LINE)
    great: [LEAVE_LINE],
    ok: [LEAVE_LINE],
    bad: [LEAVE_LINE],
  },
  revive: {
    great: ['我回来啦!想我没!', '嘿嘿,还是家里好!'],
    ok: ['我回来啦!', '回来啦回来啦~'],
    bad: ['(虚弱)我……回来了……', '回来了……再也不乱跑了……'],
  },
  commemorate: {
    great: ['这是我们共同的里程碑!', '鞠个躬,谢谢你一直同行!'],
    ok: ['记住今天,我们继续并肩前行!', '这一跳,庆祝我们的里程碑!'],
    bad: ['(认真鞠个躬)……谢谢你还在。', '慢慢走,也是一起向前。'],
  },
};

/** F1 久坐喊话台词(它的需求,不是用户的任务:元气喊你走走;蔫档想躺) */
export const BORED_LINES: TierLines = {
  great: ['我坐麻了……陪我起来走走嘛!', '(蹦)起来起来!活动一下嘛~'],
  ok: ['(伸懒腰)坐好久了……起来动一动?', '我无聊得打滚了……你还好吗?'],
  bad: ['(蔫)我也……想躺……你起来一下……', '(趴着)你好累的样子……歇一会儿吧……'],
};

// ── F6 快捷指令台词:应答 / 高危确认 / 失败 / CLI 拒办 / 不认识 App ──

/**
 * 快捷指令应答(先应一声再动手)。
 * @param action 白名单指令 id
 * @param target open_app 的应用名
 */
export function shortcutAckLine(action: ShortcutAction, target?: string): string {
  switch (action) {
    case 'lock_screen': return '好嘞,锁屏啦!';
    case 'open_settings': return '来啦,设置打开~';
    case 'open_history': return '足迹在这儿~';
    case 'open_system_settings': return '系统设置,开!';
    case 'open_app': return `去开${target ?? '它'}啦!`;
    case 'sleep': return '哄电脑睡觉啦……晚安!';
  }
}

/** 快捷指令执行失败(降级透明:不装成功) */
export const SHORTCUT_FAIL_LINE = '呜……够不着,没办成。';

/** 不认识的 App(引导用户去 config.json 配白名单) */
export function shortcutUnknownAppLine(target: string): string {
  return `我不认识「${target}」……在 config.json 教我吧。`;
}

// ── F3 陪我专注(番茄钟)台词 ──

/** 专注开始应答(它趴下陪你,不是你被计时器管) */
export function focusStartLine(minutes: number): string {
  return `好,陪你专注 ${minutes} 分钟!我趴下啦。`;
}

/** 专注到点(它憋不住,不是闹钟响) */
export const FOCUS_END_LINE = '我憋不住啦!起来活动一下~';

/** 提前退出专注 */
export const FOCUS_EXIT_LINE = '好嘞,我起来啦!';

// ── F5 备忘录台词 ──

/** 两位时钟分钟,状态栏与确认文案共用。 */
function memoClock(remindAt: number): string {
  const date = new Date(remindAt);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * 将提醒时间格式化为「今天15:00 / 明天15:00 / 11月27日15:00」。
 * @param remindAt 到期时间(ms epoch)
 * @param now 当前时间(ms epoch),用于计算本地日历日
 * @returns 面向用户的本地日期与时间
 */
export function formatMemoReminderTime(remindAt: number, now: number): string {
  const target = new Date(remindAt);
  const today = new Date(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const day = sameDay(target, today) ? '今天'
    : sameDay(target, tomorrow) ? '明天'
      : `${target.getMonth() + 1}月${target.getDate()}日`;
  return `${day}${memoClock(remindAt)}`;
}

/**
 * 记住了一条;带 remindAt 时明确复述提醒时间,让用户能立即发现识别偏差。
 * @param remindAt 可选到期时间(ms epoch)
 * @param now 当前时间(ms epoch)
 */
export function memoAddedLine(remindAt?: number, now: number = Date.now()): string {
  return remindAt === undefined ? '记住啦!' : `记住啦,${formatMemoReminderTime(remindAt, now)}我会提醒你!`;
}

/** 状态栏事项最多保留 12 个 Unicode 字符;播报完成前,完整文本留在 memos.json 与设置窗。 */
function memoReminderSummary(text: string): string {
  const chars = Array.from(text.trim());
  return chars.length <= 12 ? chars.join('') : `${chars.slice(0, 12).join('')}…`;
}

/**
 * 状态栏提醒:提前窗口内显示时间,到期未播报时改显示「已到期」。
 * @param memo 带 remindAt 的定时备忘
 * @param now 当前时间(ms epoch)
 * @returns 单行短提醒,长事项以省略号缩略
 */
export function memoStatusReminderLine(memo: Pick<Memo, 'text' | 'remindAt'>, now: number): string {
  const summary = memoReminderSummary(memo.text);
  if (memo.remindAt === undefined) return `⏰ ${summary}`;
  if (now >= memo.remindAt) return `⏰ 已到期 ${summary}`;
  const time = formatMemoReminderTime(memo.remindAt, now).replace(/^今天/, '');
  return `⏰ ${time} ${summary}`;
}

/**
 * 桌面到期人声提醒;同时到期的多条合并成一句,避免气泡互相覆盖。
 * @param texts 本次实际播报的事项全文
 * @returns 团子以人称呼说出的提醒
 */
export function memoSpokenReminderLine(texts: string[]): string {
  return texts.length === 1 ? `主人，你该${texts[0]!.trim()}了` : `主人，到时间啦：${texts.join('、')}`;
}

/** 备忘录是空的 */
export const MEMO_EMPTY_LINE = '你现在一身轻,什么也没记~';

/**
 * 背诵备忘录(完整文本进记录窗;气泡显示由 clampBubbleText 钳 40 字)。
 * @param texts 备忘文本列表(时间序)
 */
export function memoListLine(texts: string[]): string {
  return `你记着 ${texts.length} 件事:${texts.map((t, i) => `${i + 1}.${t}`).join(' ')}`;
}

/** 忘掉一条(成功/没找着) */
export function memoForgotLine(found: boolean, keyword: string): string {
  return found ? '好,忘掉啦!' : `我没记着「${keyword}」呀……`;
}

// ── F4 今天干了啥(日报)台词 ──

/**
 * 今日统计背诵(完整文本进记录窗;气泡由 clampBubbleText 钳 40 字)。
 * @param s 当日计数
 */
export function todayStatsLine(s: { codeLines: number; buildTestOk: number; commandFail: number; sessions: number }): string {
  if (s.codeLines + s.buildTestOk + s.commandFail + s.sessions === 0) {
    return '今天还没开工呢……我陪你一起等灵感。';
  }
  const parts: string[] = [];
  if (s.sessions > 0) parts.push(`开了 ${s.sessions} 次会话`);
  if (s.codeLines > 0) parts.push(`写了 ${s.codeLines} 行代码`);
  if (s.buildTestOk > 0) parts.push(`跑绿 ${s.buildTestOk} 次构建测试`);
  if (s.commandFail > 0) parts.push(`挂了 ${s.commandFail} 次命令`);
  return `今天${parts.join(',')}。`;
}

// ── 团子 shell(跑腿执行终端命令)台词 ──

/** 举着命令问(条条确认模式;命令原文完整展示,气泡长文滚动负责可读性;REQ-006 按钮/打字双通路保留) */
export function shellConfirmLine(command: string): string {
  return `要敲这个吗?「${command}」——点按钮或说「确定」!`;
}

/** 豁免模式:不问,先报一声就跑(命令原文完整展示) */
export function shellRunLine(command: string): string {
  return `好,我这就去敲「${command}」!`;
}

/** 灭世命令拒跑(黑名单:确认也没用) */
export const SHELL_DENIED_LINE = '这个我不敢敲……太危险了,你自己来吧。';

/** 跑完了(摘要:退出码;全文进记录窗) */
export function shellDoneLine(code: number): string {
  return code === 0 ? '跑完啦,一切顺利!' : `跑完了,但好像挂了(退出码 ${code})……`;
}

/** 执行层失败(命令起不来:超时/找不到 shell 等) */
export const SHELL_FAIL_LINE = '呜……没跑成,它半路摔了。';

/** 开场台词(greeting trigger:应用启动 / CLI 会话开始) */
export const GREETING_LINES: TierLines = {
  great: ['早上好!今天也要一起加油!', '开工啦开工啦!'],
  ok: ['你来啦,今天也请多关照。', '嗨,准备好写代码了吗?'],
  bad: ['(有气无力)你……来了……', '又见面了……能先喂喂我吗……'],
};

/** 桌面聊天兜底回复(未配置 IndependentBrain 时) */
export const CHAT_LINES: TierLines = {
  great: ['嗯嗯!我听着呢,你说~', '和你聊天最开心了!'],
  ok: ['唔唔,原来如此……', '我在听哦。'],
  bad: ['(蔫)……对不起,我现在没什么力气聊天……', '……嗯。(努力回应)'],
};

/** 团子还没出生时的提示(M2 session-start 的占位文案迁回 core,红线) */
export const NOT_BORN_HINT =
  '用户的桌面 AI 宠物「团子」还没出生(state.json 不存在)。' +
  '请提醒用户在 Claude Code 运行 /tuanzi；首次唤醒会自动检查环境、安装缺失依赖并编译启动，一句话，轻松口吻，中文。';

/** 饿扁时收到聊天:团子饿得说不出话(brain.react 直调不感知 gone,UI 层守卫) */
export const GONE_CHAT_HINT = '(瘪)团子饿扁趴着了……戳它一下喂口饭吧。';

/** 设置保存成功的气泡确认(desktop 设置面板唯一 confirmation 文案) */
export const SETTINGS_SAVED_LINE = '设置好啦!';

/** REQ-004:手动 independent 缺 baseURL/模型名——大脑部分拒绝生效(不静默回落),明说缺什么;其余字段已存 */
export const INDEPENDENT_INCOMPLETE_LINE = '缺 baseURL 和模型名,大脑没换成(其它已存)';

/**
 * REQ-005 agent 跑腿轨迹(只进记录窗 kind=bubble,不喂记忆):
 * 请求了什么命令/跑没跑成/退出码——出问题时能回放完整轨迹。reason 截 200 守 4KB 单行契约。
 */
export function agentTraceLine(result: ToolResult): string {
  const outcome =
    result.outcome.kind === 'ok' ? `exit ${result.outcome.code}`
    : result.outcome.kind === 'denied' ? '拒跑(黑名单)'
    : `失败:${result.outcome.reason.slice(0, 200)}`;
  return `🐾 $ ${result.command} → ${outcome}`;
}

/** 跑腿请求作废留痕(agent 与手动 shell 同款:点取消 / 超时 / 打字改口,只进记录窗不上屏) */
export const RUN_CANCEL_TRACE = '🐾 跑腿请求已作废,没跑哦。';

/** REQ-006 确认气泡按钮(顺序即主次:首枚渲染为主按钮);id 经事件总线回传主窗裁决 */
export const SHELL_CONFIRM_ACTIONS: readonly { id: string; label: string }[] = [
  { id: 'confirm', label: '确定' },
  { id: 'cancel', label: '取消' },
];

/** REQ-006:点按钮「确定」在记录窗/记忆里的用户侧占位文本(与打字「确定」区分,审计可辨) */
export const BUTTON_CONFIRM_TEXT = '[按钮]确定';

/** 聊天回话超 claudeCodeTimeoutMs+2s 未归时,普通气泡换这句(desktop 超时兜底) */
export const CHAT_SLOW_HINT = '团子开小差了,再戳它一下?';

/**
 * 聊天失败提示(降级透明:chat 路径不再用模板敷衍,失败明说并带原因进记录窗)。
 * 原因压缩空白后截 60 字——一条栈信息没资格塞爆气泡和记录窗。
 * @param reason 失败原因(err.message);空串兜底为无括号纯提示
 */
export function chatFailLine(reason: string): string {
  const r = reason.trim().replace(/\s+/g, ' ');
  if (!r) return '唔…团子开小差了';
  const clipped = r.length > 60 ? `${r.slice(0, 59)}…` : r;
  return `唔…团子开小差了(${clipped})`;
}

// ── REQ-014 共同回忆 / 每周小结:事实只由 core 数值与源事件生成 ──

/** 共同回忆空状态;记录窗与最近回忆问答共用同一诚实口径。 */
export const MEMORY_EMPTY_LINE = '还没有共同回忆,继续一起写代码就会留下。';

/** memories.json 损坏提示;明确不影响 state.json,损坏文件由存储层保留副本。 */
export const MEMORIES_DAMAGED_LINE = '共同回忆文件损坏,已保留损坏副本;团子状态不受影响。';

/** 读取或损坏隔离失败的保守提示;不得谎称已保留副本,并明确新空账不会覆盖原文件。 */
export const MEMORIES_READ_ONLY_LINE = '共同回忆读取或隔离失败,已暂停写入以免覆盖;团子状态不受影响。';

/** 足迹窗侧边栏与周小结标题;复用原 history 子窗,不新增窗口。 */
export const HISTORY_LINES = {
  windowTitle: '团子足迹',
  navAriaLabel: '足迹视图',
  chatTab: '聊天记录',
  memoriesTab: '共同回忆',
  codexTab: '同行图鉴',
  weeklyTitle: '本周小结',
  chatEmpty: '还没有聊天足迹,去和团子说句话吧',
} as const;

/** 进化形态的人话名称;事实文案只在 lines.ts 维护。 */
function memoryStageLabel(stage: EvolutionStage | undefined): string {
  if (stage === 'dango') return '团子';
  if (stage === 'beast') return '巨兽';
  return '水滴';
}

/** 生成回忆模板所需的最小数值事实;没有任何自由文本输入。 */
export interface MemoryContentDetails {
  /** 本次真实修改行数。 */
  lines?: number;
  /** 完整专注时长(分钟)。 */
  minutes?: number;
  /** 相伴天数。 */
  days?: number;
  /** 功能启用后累计编码会话数(次)。 */
  sessions?: number;
  /** 事件发生后的真实等级。 */
  level?: number;
  from?: EvolutionStage;
  to?: EvolutionStage;
}

/**
 * 共同回忆标题、事实摘要与短评的唯一模板来源。
 * @param kind 真实里程碑类型
 * @param details 本地事件数值;缺失值只用于兜底,不由模型补写
 * @returns 不含项目名、代码、命令与输出的三段用户可见文案
 */
export function sharedMemoryContent(
  kind: SharedMemoryKind,
  details: MemoryContentDetails,
): Pick<SharedMemory, 'title' | 'fact' | 'comment'> {
  switch (kind) {
    case 'hatch':
      return { title: '第一次孵化', fact: '团子在这天真实孵化,我们的相伴从这里开始。', comment: '第一次见面,请多关照!' };
    case 'first_code':
      return {
        title: '第一次一起写代码',
        fact: `第一次记录到一起写了 ${details.lines ?? 0} 行代码。`,
        comment: '这几行里有我们共同的开头。',
      };
    case 'first_build_test':
      return { title: '第一次跑绿构建或测试', fact: '第一次记录到构建或测试成功。', comment: '第一次一起看到绿灯,值得记住!' };
    case 'evolution':
      return {
        title: `进化成${memoryStageLabel(details.to)}`,
        fact: `等级达到 Lv.${details.level ?? 0},形态从${memoryStageLabel(details.from)}变成${memoryStageLabel(details.to)}。`,
        comment: '你陪我长大的变化,我记住啦。',
      };
    case 'first_focus':
      return {
        title: '第一次完成专注',
        fact: `第一次完整陪你结束了 ${details.minutes ?? 0} 分钟专注。`,
        comment: '安静陪着你的这段时间,也算我们的里程碑。',
      };
    case 'companion':
      return {
        title: `相伴满 ${details.days ?? 0} 天`,
        fact: `从真实孵化时间算起,我们已经相伴满 ${details.days ?? 0} 天。`,
        comment: '日子不长不短,谢谢你一直在。',
      };
    case 'coding_sessions':
      return {
        title: `共同记录 ${details.sessions ?? 0} 次编码会话`,
        fact: `共同回忆已经记录了 ${details.sessions ?? 0} 次真实编码会话。`,
        comment: '一次次打开终端,都是我们碰头的小暗号。',
      };
  }
}

/**
 * 将回忆源时间格式化为本地日期,避免 UI 各写一套日期口径。
 * @param ts 源事件发生时间(ms epoch)
 * @returns 本地 YYYY/M/D 日期
 */
export function memoryDateLabel(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/**
 * 最近共同回忆的纯本地模板回答,不调用大脑、不补写事实。
 * @param memories 已按时间倒序截取的真实回忆
 * @returns 日期、标题、事实和固定短评;空数组返回诚实空状态
 */
export function recentMemoriesLine(memories: SharedMemory[]): string {
  if (memories.length === 0) return MEMORY_EMPTY_LINE;
  const lines = memories.map((m) => `${memoryDateLabel(m.occurredAt)}「${m.title}」\n${m.fact}${m.comment}`);
  return `最近的共同回忆:\n${lines.join('\n')}`;
}

/**
 * 本周小结的纯本地模板回答;没有活动只陈述空记录,不制造绩效或愧疚文案。
 * @param summary 持久化周账与本周代表性回忆
 * @returns 匿名计数、等级形态变化和可选代表性回忆
 */
export function weeklySummaryLine(summary: WeeklySummary): string {
  const s = summary.stats;
  const activity = s.activeDays + s.codeLines + s.buildTestOk + s.commandFail + s.focusCompleted + s.levelUps + s.evolutions.length;
  const parts = [
    `真实编码活动 ${s.activeDays} 天`,
    `修改 ${s.codeLines} 行`,
    `构建/测试成功 ${s.buildTestOk} 次,失败 ${s.commandFail} 次`,
    `完成专注 ${s.focusCompleted} 次`,
  ];
  if (s.levelUps > 0) parts.push(`等级提升 ${s.levelUps} 级`);
  if (s.evolutions.length > 0) parts.push(`形态变化:${s.evolutions.map(memoryStageLabel).join('、')}`);
  const head = activity === 0 ? '这周还没有记录编码或专注活动。' : `这周${parts.join(',')}。`;
  if (!summary.representative) return head;
  const memory = summary.representative;
  return `${head}\n代表性回忆:「${memory.title}」${memory.fact}`;
}

// ── REQ-015 同行成长:奖励名称、目标、来源事实与纪念播报 ──

/** 同行图鉴固定状态文案；记录窗不另写一套产品口径。 */
export const COMPANION_LINES = {
  codexTitle: '巨兽后的同行成长',
  lockedStatus: '尚未进入同行阶段：达到巨兽阶段后开启。',
  activeStatus: '我们已经是同行伙伴啦，之后的真实编码与专注会留下新印记。',
  unlocked: '已解锁',
  locked: '未解锁',
  allUnlocked: '首批同行奖励已全部解锁，共同的里程碑都留在图鉴里。',
} as const;

/** 奖励模板所需的最小数值事实；没有自由文本输入。 */
export interface CompanionContentDetails {
  target: number;
  value: number;
  /** 触发专注奖励的真实时长(分钟)。 */
  minutes?: number;
  /** 确认巨兽身份时的真实等级。 */
  level?: number;
}

/**
 * 生成同行奖励名称、追求目标、来源事实与固定短评。
 * @param id 稳定奖励 ID
 * @param details 当前阈值与真实累计；locked 项只使用 goal，不展示伪造事实
 * @returns 图鉴与解锁记录共用的本地固定文案
 */
export function companionRewardContent(
  id: CompanionRewardId,
  details: CompanionContentDetails,
): { title: string; goal: string; fact: string; comment: string } {
  switch (id) {
    case 'companion-identity':
      return {
        title: '同行伙伴',
        goal: `达到巨兽阶段(Lv.${BEAST_MIN_LEVEL})，成为长期同行伙伴。`,
        fact: `已在 Lv.${details.level ?? 0} 确认巨兽形态，同行阶段从这条真实记录开始。`,
        comment: '形态不再急着变化，我们继续一起向前。',
      };
    case 'companion-aura':
      return {
        title: '同行光环',
        goal: `进入同行阶段后，累计 ${details.target} 个非连续也有效的编码日，解锁参数化同行光环。`,
        fact: `进入同行阶段后，已经共同记录 ${details.value} 个真实有效编码日。`,
        comment: '这些一起写代码的日子，变成我身边的光。',
      };
    case 'green-test-mark':
      return {
        title: '绿测印记',
        goal: `进入同行阶段后，累计 ${details.target} 次构建或测试成功，解锁绿色印记。`,
        fact: `进入同行阶段后，已经共同跑绿 ${details.value} 次构建或测试。`,
        comment: '一次次真实的绿灯，值得留一枚小印记。',
      };
    case 'focus-commemoration':
      return {
        title: '专注纪念动作',
        goal: `进入同行阶段后，累计完成 ${details.target} 次专注，解锁鞠躬跳起的纪念动作。`,
        fact: `进入同行阶段后，第 ${details.value} 次完整专注结束；本次真实陪伴 ${details.minutes ?? 0} 分钟。`,
        comment: '安静陪你的时光，也值得认真庆祝一次。',
      };
  }
}

/**
 * 合并同一事件新增的奖励为一句纪念播报。
 * @param rewards 本事件首次出现的唯一奖励
 * @returns 一个气泡文本；空数组返回空串，多个奖励只取第一条短评避免连珠播报
 */
export function companionUnlockLine(rewards: Array<Pick<CompanionUnlock, 'title' | 'comment'>>): string {
  if (rewards.length === 0) return '';
  const titles = rewards.map((reward) => `「${reward.title}」`).join('、');
  return `${rewards.length === 1 ? '解锁' : '一次解锁'}${titles}！${rewards[0]!.comment}`;
}

/**
 * 图鉴的下一项提示，未进入同行阶段时不展示虚构累计目标。
 * @param isCompanion 是否已获得同行身份
 * @param nextTitle 下一项奖励名称；全部解锁时为 null
 * @returns 下一项目标或首批完成状态
 */
export function companionNextLine(isCompanion: boolean, nextTitle: string | null): string {
  if (!isCompanion) return '下一项：先达到巨兽阶段，获得同行伙伴身份。';
  return nextTitle === null ? COMPANION_LINES.allUnlocked : `下一项目标：${nextTitle}`;
}

/** REQ-011 存档页全部固定文案；设置窗只按键引用，不在 HTML / 业务代码另写副本。 */
export const BACKUP_LINES = {
  tab: '存档',
  localTitle: '本地存档',
  localHint: '无需登录，导出文件可自行保管；导入后会从恢复当下继续生活。',
  includeMemos: '包含备忘录',
  includeChat: '包含聊天记录',
  includeMemories: '包含共同回忆、同行奖励与每周小结',
  privacyHint: '默认只含团子状态；共同回忆、备忘录和聊天需主动勾选；配置、API Key 和 GitHub 授权永远不会进入存档。',
  exportLocal: '导出到文件',
  importLocal: '从文件导入',
  githubTitle: 'GitHub 云存档',
  githubHint: '连接后自动使用私有仓库 tuanzi-backup；备份与恢复都由你手动触发。',
  connect: '连接 GitHub',
  disconnect: '断开连接',
  devicePrompt: '浏览器已打开 GitHub 授权页，请输入下面的授权码：',
  openDevice: '重新打开授权页',
  repositoryLabel: '高级：使用已有仓库（可选）',
  repositoryPlaceholder: 'owner/repo 或仓库首页地址；留空使用自动私有仓库',
  backupGithub: '备份到 GitHub',
  restoreGithub: '从 GitHub 恢复',
  confirmTitle: '确认恢复这份存档？',
  confirmRestore: '确认恢复',
  cancelRestore: '取消',
  working: '正在处理，请稍候…',
  disconnected: '已断开 GitHub；云端仓库和存档仍保留。',
  notConnected: '尚未连接 GitHub',
  restoring: '正在安全恢复，请勿关闭团子…',
  disconnectConfirmTitle: '确认断开 GitHub？',
  disconnectConfirmCopy: '只删除本机钥匙串中的团子授权；不删除 GitHub 仓库、远端存档或任何本地数据。GitHub 网站上的 OAuth 授权不会被自动撤销。',
  confirmDisconnect: '确认断开本机授权',
  cancelDisconnect: '取消',
  disconnectFailed: '断开失败，本机授权与连接状态保持不变；请检查系统钥匙串后重试。',
  authorizationUnknown: '本机留有 GitHub 授权，但账号状态查询失败；可断开本机授权。',
  authorizationStatusUnknown: '本机 GitHub 授权状态读取失败；现有连接未被改变。',
} as const;

/** 已连接账号与最近备份状态。 */
export function backupConnectionLine(login: string | null, lastBackupAt?: number): string {
  const account = login ? `已连接 GitHub：${login}` : BACKUP_LINES.notConnected;
  return lastBackupAt === undefined
    ? account
    : `${account} · 最近备份 ${new Date(lastBackupAt).toLocaleString('zh-CN')}`;
}

/** 恢复前只展示元数据与条目数，不回显备忘录或聊天正文。 */
export function backupPreviewLine(input: {
  exportedAt: number; level: number; memoCount?: number; chatCount?: number; memoryCount?: number;
}): string {
  const extras = [
    input.memoCount === undefined ? null : `备忘录 ${input.memoCount} 条`,
    input.chatCount === undefined ? null : `聊天记录 ${input.chatCount} 条`,
    input.memoryCount === undefined ? null : `共同回忆 ${input.memoryCount} 条`,
  ].filter((item): item is string => item !== null);
  return `备份于 ${new Date(input.exportedAt).toLocaleString('zh-CN')} · Lv.${input.level}${extras.length ? ` · ${extras.join(' · ')}` : ''}`;
}

/** 操作成功提示；路径与仓库名来自当前操作，不经 HTML 注入。 */
export function backupSuccessLine(kind: 'local' | 'cloud' | 'restore', target: string): string {
  if (kind === 'local') return `已导出到 ${target}`;
  if (kind === 'cloud') return `已备份到 ${target}`;
  return `恢复完成；恢复前的本机存档在 ${target}`;
}

/** 云仓库可见性提示，公开仓库在选择备忘录 / 聊天时尤其需要警醒。 */
export function backupRepositoryLine(fullName: string, isPrivate: boolean): string {
  return `${fullName}（${isPrivate ? '私有仓库' : '公开仓库，存档内容任何人可见'}）`;
}

/** 把稳定错误码映射为用户可读原因；不向界面回显令牌、响应正文或存档内容。 */
export function backupErrorLine(code: string, status?: number): string {
  if (code === 'BACKUP_BUSY') return '另一份存档正在恢复，请稍后再试。';
  if (code === 'ARCHIVE_NOT_FOUND') return '这个仓库里还没有团子存档。';
  if (code === 'ARCHIVE_TOO_LARGE') return '云存档超过 900 KiB，请取消聊天记录后重试，或改用本地文件。';
  if (code === 'ACCESS_DENIED') return '你取消了 GitHub 授权。';
  if (code === 'DEVICE_EXPIRED') return '授权码已过期，请重新连接。';
  if (code === 'GITHUB_CLIENT_ID_MISSING') return '当前构建未配置 GitHub Client ID，暂时无法连接。';
  if (code === 'GITHUB_NOT_CONNECTED') return '请先连接 GitHub。';
  if (code === 'INVALID_REPOSITORY') return '仓库地址不正确，请填 owner/repo 或仓库首页地址。';
  if (code.startsWith('GITHUB_KEYCHAIN')) return '无法使用系统钥匙串保存 GitHub 授权。';
  if (code === 'GITHUB_BROWSER_OPEN_FAILED') return '无法自动打开浏览器，请点“重新打开授权页”。';
  if (code === 'GITHUB_RESPONSE_TOO_LARGE') return '云端存档过大，请取消聊天记录后重试。';
  if (code === 'BACKUP_TOO_LARGE') return '存档超过 16 MiB，请取消聊天记录后重试。';
  if (code === 'BACKUP_INVALID_UTF8') return '这个文件不是有效的 UTF-8 JSON 存档。';
  if (code === 'BACKUP_READ_FAILED') return '读取存档失败，请确认文件仍存在且可访问。';
  if (code === 'BACKUP_WRITE_FAILED') return '写入存档失败，请检查保存位置和磁盘空间。';
  if (code === 'HTTP_ERROR' && status === 401) return 'GitHub 授权已失效，请重新连接。';
  if (code === 'HTTP_ERROR' && status === 403) return '当前账号没有这个仓库的读写权限。';
  if (code === 'HTTP_ERROR' && status === 404) return '仓库不存在，或当前账号无权访问。';
  if (code.startsWith('GITHUB_')) return 'GitHub 操作失败，请检查网络后重试。';
  if (['malformed-json', 'unsupported-version', 'missing-field', 'invalid-field', 'unknown-field'].includes(code)) {
    return '存档已损坏或版本不受支持，本机数据没有被修改。';
  }
  if (code === 'BACKUP_SNAPSHOT_FAILED') return '读取当前团子存档失败，请稍后重试。';
  if (code === 'BACKUP_RESTORE_FAILED') return '恢复没有完整完成，已重新读取本机数据；可从 backups 目录找回恢复前存档。';
  return '存档操作失败，请稍后重试。';
}

/** REQ-017 数据管理固定文案；设置窗 HTML 只提供结构，确认范围由动作与真实计数生成。 */
export const DATA_MANAGEMENT_LINES = {
  title: '数据管理',
  clearChat: '清空聊天记录',
  clearMemos: '清空备忘录',
  clearMemories: '清空共同回忆',
  rehatch: '重新孵化团子',
  clearChatHint: '删除本机聊天与记录窗历史，同时清空后续大脑聊天上下文。',
  clearMemosHint: '删除全部本地备忘条目，不影响其他数据。',
  clearMemoriesHint: '只清个体回忆与同行图鉴，保留匿名周统计，不让宠物转世。',
  rehatchHint: '先强制安全备份，再重置状态、当前个体回忆与同行成长。',
  confirmTitle: '确认数据操作',
  confirm: '确认执行',
  cancel: '取消',
  working: '正在执行，请勿重复点击…',
} as const;

/** 数据管理按钮旁的当前数量；确认框仍展示完整保留与删除范围。
 * @param action 当前分类动作
 * @param stats 主窗提供的真实数据量
 * @returns 按钮旁的数量与安全备份提示
 */
export function dataManagementCountLine(action: DataManagementAction, stats: DataManagementStats): string {
  if (action === 'clear-chat') return `当前 ${stats.chatEntries} 条记录`;
  if (action === 'clear-memos') return `当前 ${stats.memoEntries} 条备忘`;
  if (action === 'clear-memories') return `当前 ${stats.memoryEntries} 条回忆 · ${stats.companionUnlocks} 项图鉴`;
  return '当前状态与个体回忆将先备份';
}

/** 二次确认文案：明确实际删除数量以及不受影响的数据，取消不产生任何业务请求。
 * @param action 用户准备执行的分类动作
 * @param stats 确认时的真实数据量
 * @returns 含删除数量、保留范围及重新孵化备份规则的确认文本
 */
export function dataManagementConfirmationLine(action: DataManagementAction, stats: DataManagementStats): string {
  if (action === 'clear-chat') {
    return `将永久清空 ${stats.chatEntries} 条本地聊天与记录窗历史，并同步清空大脑聊天上下文；不影响宠物状态、备忘录、共同回忆和设置。`;
  }
  if (action === 'clear-memos') {
    return `将永久清空 ${stats.memoEntries} 条本地备忘；不影响宠物状态、聊天、共同回忆和设置。`;
  }
  if (action === 'clear-memories') {
    return `将永久清空 ${stats.memoryEntries} 条个体回忆和 ${stats.companionUnlocks} 项已解锁同行图鉴；保留匿名周统计，不影响宠物状态、聊天、备忘录和设置。`;
  }
  return '将先建立本机安全备份，再重置等级、XP、三维、进化与出走状态，并清除当前个体回忆与同行成长；保留设置、聊天记录、备忘录和 GitHub 连接。备份失败会中止，不会继续重置。';
}

/** 成功后只报告本次实际范围；重新孵化附带安全备份位置。
 * @param action 已完成的分类动作
 * @param safetyBackupPath 重新孵化成功建立的安全存档；其他动作不传
 * @returns 不夸大影响范围的成功提示
 */
export function dataManagementSuccessLine(action: DataManagementAction, safetyBackupPath?: string): string {
  if (action === 'clear-chat') return '已清空聊天记录、记录窗历史与后续大脑聊天上下文。';
  if (action === 'clear-memos') return '已清空全部本地备忘录。';
  if (action === 'clear-memories') return '已清空个体回忆与同行图鉴；匿名周统计已保留。';
  return `重新孵化完成；设置、聊天、备忘录和 GitHub 连接已保留。安全备份在 ${safetyBackupPath ?? '.tuanzi/backups'}`;
}

/** 失败与部分完成文案：备份失败明确零重置，跨文件失败列出已写入范围和安全副本。
 * @param code 主窗返回的稳定错误码
 * @param completedScopes 已确认写入的原子范围
 * @param safetyBackupPath 已建立的安全存档路径；未建立时不传
 * @returns 不掩盖部分失败的本地提示
 */
export function dataManagementFailureLine(
  code: string,
  completedScopes: DataManagementScope[] = [],
  safetyBackupPath?: string,
): string {
  if (code === 'DATA_MANAGEMENT_BUSY') return '另一项存档或数据操作正在进行，请稍后再试。';
  if (code === 'DATA_MANAGEMENT_BACKUP_FAILED') return '安全备份失败，已中止重新孵化；宠物状态与共同回忆均未重置。';
  if (code === 'DATA_MANAGEMENT_PARTIAL') {
    const labels: Record<DataManagementScope, string> = {
      chat: '聊天记录', memos: '备忘录', memories: '共同回忆', state: '宠物状态',
    };
    const completed = completedScopes.map((scope) => labels[scope]).join('、') || '无';
    return `操作未完整完成；已写入：${completed}。界面已重新读取真实数据${safetyBackupPath ? `，安全备份在 ${safetyBackupPath}` : ''}。`;
  }
  return '数据操作失败，本次目标未清空或重置；请稍后重试。';
}

/** SessionStart 上下文:桌面端首次孵化中(Rust 首次编译需数分钟),提示 Claude 给用户打预防针 */
export const WAKE_HATCHING_HINT =
  '(系统:团子桌面端正在首次孵化,插件会自动补齐环境、安装依赖并进行 Rust 编译,可能需要几分钟。请告诉用户稍等,孵化完成后团子会出现在桌面上。)';

/** SessionStart 上下文:桌面端已拉起、几秒后上桌(非首次编译) */
export const WAKE_STARTING_HINT = '(系统:团子桌面端刚刚被唤醒启动,几秒后会出现在桌面上。)';

/** SessionStart 上下文:另一个终端已在拉起桌面(REQ-019 多终端互斥),本会话不再重复拉起 */
export const WAKE_PEER_STARTING_HINT = '(系统:另一个 Claude 终端正在唤醒团子桌面端,本会话无需重复拉起;团子几秒后会出现在桌面上。)';

/** MCP tuanzi_wake 工具回复:唤醒结果的团子口吻台词(键 = 插件 wakeDesktop 的返回值) */
export const WAKE_TOOL_LINES = {
  already: '团子已经在桌上啦,正看着你写代码呢 (´ω`)',
  spawned: '去叫团子起床了……它揉着眼睛开机中,很快就会出现在桌面上!',
  starting: '已经有别的终端在叫团子起床啦……它正在开机中,稍等片刻就上桌;等太久没出现的话,可以用 /tuanzi 重启看看。',
  preparing: '第一次唤醒要先准备小窝……正在后台自动安装环境并编译,可能需要几分钟。再喊一次 /tuanzi 可以看进度;失败时看 ~/.tuanzi/bootstrap.log。',
  restarted: '把老团子轻轻送走,叫了一只新的来……它揉着眼睛开机中,很快上桌!',
  'no-repo': '找不到团子的窝……请从完整团子 Marketplace 安装插件,或在 ~/.tuanzi/config.json 配 repoPath 指向完整仓库根目录。',
  failed: '呜……叫不醒。让主人看看 ~/.tuanzi/bootstrap.log 或 wake.log 里写了什么吧。',
} as const;
