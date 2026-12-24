/**
 * 团子 shell 意图解析与黑名单(信任开关=免确认;灭世命令永不放行)。
 * @author ZHANGYU1507
 * @date 2026-10-08
 */
import { describe, it, expect } from 'vitest';
import {
  matchShellCommand, isShellBlacklisted, isConfirmText, clipShellOutput,
} from '../src/shell';

describe('matchShellCommand(动词前缀/反引号才提取命令,拿不准当聊天)', () => {
  it('动词各形态', () => {
    expect(matchShellCommand('跑 npm test')).toBe('npm test');
    expect(matchShellCommand('帮我执行一下 ls -la')).toBe('ls -la');
    expect(matchShellCommand('团子,运行 npm run build')).toBe('npm run build');
    expect(matchShellCommand('跑下 pwd')).toBe('pwd');
  });
  it('反引号包裹 = 明确命令(可裸给)', () => {
    expect(matchShellCommand('跑一下 `npm test`')).toBe('npm test');
    expect(matchShellCommand('`git status`')).toBe('git status');
  });
  it('闲聊/技术讨论不命中', () => {
    expect(matchShellCommand('这个命令怎么跑')).toBeNull();
    expect(matchShellCommand('今天跑得动吗')).toBeNull();
    expect(matchShellCommand('')).toBeNull();
    expect(matchShellCommand('跑')).toBeNull();
  });
});

describe('isShellBlacklisted(灭世命令:确认也没用,永不放行)', () => {
  it('黑名单全拦', () => {
    expect(isShellBlacklisted('sudo rm -rf /')).toBe(true);
    expect(isShellBlacklisted('  sudo apt purge')).toBe(true);
    expect(isShellBlacklisted('rm -rf /')).toBe(true);
    expect(isShellBlacklisted('rm -rf ~/Documents')).toBe(true);
    expect(isShellBlacklisted('rm -rf $HOME')).toBe(true);
    expect(isShellBlacklisted('mkfs.ext4 /dev/sda')).toBe(true);
    expect(isShellBlacklisted('dd if=/dev/zero of=/dev/sda')).toBe(true);
    expect(isShellBlacklisted(':(){ :|:& };:')).toBe(true);
  });
  it('既有 sudo -i 与 rm -rf ~/ 拦截保持有效', () => {
    expect(isShellBlacklisted('sudo -i')).toBe(true);
    expect(isShellBlacklisted('rm -rf ~/')).toBe(true);
    expect(isShellBlacklisted('rm -rf $HOME/Documents')).toBe(true);
  });
  it.each([
    'rm -rf "$HOME"',
    "rm -rf '$HOME'",
    'rm -rf ${HOME}',
    'rm -rf "$HOME/"',
    "rm -rf '$HOME'/Documents",
    'rm -rf "$HOME"/Documents',
    'rm -rf ${HOME}/',
    'rm -rf "${HOME}/Documents"',
  ])('拦截等价家目录变体: %s', (command) => {
    expect(isShellBlacklisted(command)).toBe(true);
  });
  it('正常命令放行(含 rm 单文件/rf 但非根路径)', () => {
    expect(isShellBlacklisted('npm test')).toBe(false);
    expect(isShellBlacklisted('rm -rf node_modules')).toBe(false); // 项目内常用,走确认闸
    expect(isShellBlacklisted('rm -rf ./dist')).toBe(false);
    expect(isShellBlacklisted('ls -la ~')).toBe(false);
    expect(isShellBlacklisted('git log --oneline')).toBe(false);
  });
});

describe('isConfirmText(确认词;回归自快捷指令拆除时的同款)', () => {
  it('确定/确认/嗯/是的/对/好 算;别的都不算', () => {
    for (const t of ['确定', '确认', '嗯', '嗯嗯', '是的', '对', '好', '好的', '确定。']) {
      expect(isConfirmText(t), t).toBe(true);
    }
    for (const t of ['确定吗', '不', '算了', '确定一下吧', '']) {
      expect(isConfirmText(t), t).toBe(false);
    }
  });
});

describe('clipShellOutput(单行 <4KB 契约护卫)', () => {
  it('短输出原样;超长截断加省略号', () => {
    expect(clipShellOutput('ok')).toBe('ok');
    const long = 'x'.repeat(3000);
    const clipped = clipShellOutput(long);
    expect(clipped.length).toBe(2000);
    expect(clipped.endsWith('…')).toBe(true);
  });
});

describe('shell 台词(长命令完整展示;审计输出仍走 clipShellOutput 上限)', () => {
  it('确认/豁免/拒跑/完成/失败齐全', async () => {
    const { shellConfirmLine, shellRunLine, shellDoneLine, SHELL_DENIED_LINE, SHELL_FAIL_LINE } = await import('../src/lines');
    const longCommand = `echo ${'x'.repeat(60)}`;
    expect(shellConfirmLine('npm test')).toContain('npm test');
    expect(shellConfirmLine(longCommand)).toContain(longCommand);
    expect(shellRunLine('npm test')).toContain('npm test');
    expect(shellRunLine(longCommand)).toContain(longCommand);
    expect(shellDoneLine(0)).toContain('顺利');
    expect(shellDoneLine(2)).toContain('2');
    expect(SHELL_DENIED_LINE).toContain('危险');
    expect(SHELL_FAIL_LINE).toContain('没跑成');
  });
});
