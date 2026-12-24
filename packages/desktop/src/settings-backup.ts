/**
 * REQ-011 设置窗存档页：本地文件与 GitHub 云存档共用快照、预览和主窗恢复通路。
 * 所有业务写入由主窗执行；本模块只处理用户操作、受限原生命令和窗间请求。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  BACKUP_LINES,
  BackupArchive,
  BackupArchiveError,
  TuanziConfig,
  backupConnectionLine,
  backupErrorLine,
  backupPreviewLine,
  backupRepositoryLine,
  backupSuccessLine,
  parseBackupArchive,
  serializeBackupArchive,
} from '@tuanzi/core';
import {
  EV_BACKUP_RESTORE_REQUEST,
  EV_BACKUP_RESTORE_RESULT,
  EV_BACKUP_SNAPSHOT_REQUEST,
  EV_BACKUP_SNAPSHOT_RESULT,
  EV_FEATURE_COMMAND,
  BackupRestoreRequest,
  BackupRestoreResult,
  BackupSnapshotRequest,
  BackupSnapshotResult,
} from './window-bus';
import { backupFileName } from './backup-model';
import {
  GitHubCloudClient,
  GitHubCloudError,
  GitHubDeviceAuthorization,
  GitHubTransport,
  GitHubTransportResponse,
} from './github-cloud';

/** 设置窗存档控制器；onOpen 由既有设置窗配置快照驱动。 */
export interface BackupSettingsController {
  /**
   * 打开设置窗时回填非敏感云存档偏好并刷新连接状态。
   *
   * @param config 主窗发来的最新完整配置
   * @returns 无返回值；网络刷新在后台完成
   */
  onOpen(config: TuanziConfig): void;
}

/** 等待窗间响应的通用槽位；timer 用于防止主窗异常时按钮永久等待。 */
interface PendingRequest<T> {
  resolve(result: T): void;
  /** 快照可超时；恢复等待明确结果时为 undefined，避免迟到结果被误丢。 */
  timer?: ReturnType<typeof setTimeout>;
}

/** 按 id 取本窗元素；布局缺 id 时在后续操作中显式失败。 */
function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

/** 从桥接异常提取稳定错误码，不把原始响应正文或令牌带到界面。 */
function errorCode(error: unknown): { code: string; status?: number } {
  if (error instanceof GitHubCloudError) return { code: error.code, status: error.status };
  if (error instanceof BackupArchiveError) return { code: error.code };
  if (typeof error === 'string') return { code: error };
  if (error instanceof Error) return { code: error.message };
  return { code: 'BACKUP_UNKNOWN_ERROR' };
}

/**
 * 绑定存档页交互并返回打开设置窗时的刷新入口。
 *
 * @returns 设置窗控制器；本函数不直接读写业务文件
 */
export function bindBackupSettings(): BackupSettingsController {
  const includeMemos = el<HTMLInputElement>('backup-include-memos');
  const includeChat = el<HTMLInputElement>('backup-include-chat');
  const includeMemories = el<HTMLInputElement>('backup-include-memories');
  const repositoryInput = el<HTMLInputElement>('backup-repo');
  const connection = el<HTMLElement>('backup-connection');
  const repositoryStatus = el<HTMLElement>('backup-repository-status');
  const status = el<HTMLElement>('backup-status');
  const connectButton = el<HTMLButtonElement>('backup-connect');
  const exportButton = el<HTMLButtonElement>('backup-export');
  const importButton = el<HTMLButtonElement>('backup-import');
  const disconnectButton = el<HTMLButtonElement>('backup-disconnect');
  const disconnectConfirmBox = el<HTMLElement>('backup-disconnect-confirm');
  const disconnectConfirmButton = el<HTMLButtonElement>('backup-confirm-disconnect');
  const disconnectCancelButton = el<HTMLButtonElement>('backup-cancel-disconnect');
  const uploadButton = el<HTMLButtonElement>('backup-github-upload');
  const downloadButton = el<HTMLButtonElement>('backup-github-download');
  const deviceBox = el<HTMLElement>('backup-device');
  const deviceCode = el<HTMLElement>('backup-device-code');
  const confirmBox = el<HTMLElement>('backup-confirm');
  const confirmButton = el<HTMLButtonElement>('backup-confirm-restore');
  const cancelButton = el<HTMLButtonElement>('backup-cancel-restore');

  const transport: GitHubTransport = (request) =>
    invoke<GitHubTransportResponse>('github_request', { request });
  const github = new GitHubCloudClient(transport);
  const pendingSnapshots = new Map<string, PendingRequest<BackupSnapshotResult>>();
  const pendingRestores = new Map<string, PendingRequest<BackupRestoreResult>>();
  let requestSequence = 0;
  let busy = false;
  let login: string | null = null;
  /** null=钥匙串读取失败，不能伪装成未连接；true 即使账号查询失败也允许断开。 */
  let hasLocalAuthorization: boolean | null = null;
  let lastBackupAt: number | undefined;
  let pendingArchive: BackupArchive | null = null;
  let currentDevice: GitHubDeviceAuthorization | null = null;

  // 固定文案全部来自 core；HTML 只提供结构，避免双源漂移。
  const fixedCopy: Record<string, string> = {
    'tab-btn-backup': BACKUP_LINES.tab,
    'backup-local-title': BACKUP_LINES.localTitle,
    'backup-local-hint': BACKUP_LINES.localHint,
    'backup-include-memos-label': BACKUP_LINES.includeMemos,
    'backup-include-chat-label': BACKUP_LINES.includeChat,
    'backup-include-memories-label': BACKUP_LINES.includeMemories,
    'backup-privacy-hint': BACKUP_LINES.privacyHint,
    'backup-export': BACKUP_LINES.exportLocal,
    'backup-import': BACKUP_LINES.importLocal,
    'backup-github-title': BACKUP_LINES.githubTitle,
    'backup-github-hint': BACKUP_LINES.githubHint,
    'backup-connect': BACKUP_LINES.connect,
    'backup-disconnect': BACKUP_LINES.disconnect,
    'backup-device-prompt': BACKUP_LINES.devicePrompt,
    'backup-open-device': BACKUP_LINES.openDevice,
    'backup-repository-label': BACKUP_LINES.repositoryLabel,
    'backup-github-upload': BACKUP_LINES.backupGithub,
    'backup-github-download': BACKUP_LINES.restoreGithub,
    'backup-confirm-title': BACKUP_LINES.confirmTitle,
    'backup-confirm-restore': BACKUP_LINES.confirmRestore,
    'backup-cancel-restore': BACKUP_LINES.cancelRestore,
    'backup-disconnect-confirm-title': BACKUP_LINES.disconnectConfirmTitle,
    'backup-disconnect-confirm-copy': BACKUP_LINES.disconnectConfirmCopy,
    'backup-confirm-disconnect': BACKUP_LINES.confirmDisconnect,
    'backup-cancel-disconnect': BACKUP_LINES.cancelDisconnect,
  };
  for (const [id, text] of Object.entries(fixedCopy)) el<HTMLElement>(id).textContent = text;
  repositoryInput.placeholder = BACKUP_LINES.repositoryPlaceholder;

  /** 刷新按钮可用状态；连接、恢复和文件操作不能并发。 */
  function updateButtons(): void {
    exportButton.disabled = busy;
    importButton.disabled = busy;
    connectButton.disabled = busy || hasLocalAuthorization !== false;
    disconnectButton.disabled = busy || hasLocalAuthorization !== true;
    disconnectConfirmButton.disabled = busy || hasLocalAuthorization !== true;
    disconnectCancelButton.disabled = busy;
    uploadButton.disabled = busy || login === null;
    downloadButton.disabled = busy || login === null;
    confirmButton.disabled = busy || pendingArchive === null;
    cancelButton.disabled = busy;
  }

  /** 设置操作忙碌状态与共享状态条。 */
  function setBusy(value: boolean, message = ''): void {
    busy = value;
    status.textContent = message;
    updateButtons();
  }

  /** 把任意异常映射为本地安全文案。 */
  function showError(error: unknown): void {
    const { code, status: httpStatus } = errorCode(error);
    status.textContent = backupErrorLine(code, httpStatus);
  }

  /** 生成一次性请求 ID，并注册超时清理。 */
  function requestId(): string {
    requestSequence += 1;
    return `${Date.now()}-${requestSequence}`;
  }

  /** 等待指定 pending 表；timeoutMs=0 表示等待明确结果，不把迟到成功当失败。 */
  function waitFor<T>(table: Map<string, PendingRequest<T>>, id: string, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve) => {
      const timer = timeoutMs > 0 ? setTimeout(() => {
        table.delete(id);
        resolve({ error: 'BACKUP_TIMEOUT' } as T);
      }, timeoutMs) : undefined;
      table.set(id, { resolve, ...(timer === undefined ? {} : { timer }) });
    });
  }

  /** 发送失败时撤销等待，防止无超时的恢复请求泄漏。 */
  function cancelRequest<T>(table: Map<string, PendingRequest<T>>, id: string): void {
    const pending = table.get(id);
    if (pending?.timer !== undefined) clearTimeout(pending.timer);
    table.delete(id);
  }

  /** 清理已完成的窗间请求。 */
  function finishRequest<T>(table: Map<string, PendingRequest<T>>, id: string, result: T): void {
    const pending = table.get(id);
    if (!pending) return;
    if (pending.timer !== undefined) clearTimeout(pending.timer);
    table.delete(id);
    pending.resolve(result);
  }

  void listen<BackupSnapshotResult>(EV_BACKUP_SNAPSHOT_RESULT, (event) => {
    finishRequest(pendingSnapshots, event.payload.requestId, event.payload);
  }).catch(() => {});
  void listen<BackupRestoreResult>(EV_BACKUP_RESTORE_RESULT, (event) => {
    finishRequest(pendingRestores, event.payload.requestId, event.payload);
  }).catch(() => {});

  /** 请求主窗生成当前实时存档，不直接读取可能过期的 state.json。 */
  async function snapshot(): Promise<BackupArchive> {
    const id = requestId();
    const payload: BackupSnapshotRequest = {
      requestId: id,
      includeMemos: includeMemos.checked,
      includeChat: includeChat.checked,
      includeMemories: includeMemories.checked,
    };
    const waiting = waitFor(pendingSnapshots, id, 15_000);
    try {
      await emit<BackupSnapshotRequest>(EV_BACKUP_SNAPSHOT_REQUEST, payload);
    } catch (error) {
      cancelRequest(pendingSnapshots, id);
      throw error;
    }
    const result = await waiting;
    if (!result.archive) throw new Error(result.error ?? 'BACKUP_SNAPSHOT_FAILED');
    return result.archive;
  }

  /** 把已确认的存档交给主窗唯一恢复通路。 */
  async function restore(archive: BackupArchive): Promise<BackupRestoreResult> {
    const id = requestId();
    const payload: BackupRestoreRequest = { requestId: id, archive };
    const waiting = waitFor(pendingRestores, id, 0);
    try {
      await emit<BackupRestoreRequest>(EV_BACKUP_RESTORE_REQUEST, payload);
    } catch (error) {
      cancelRequest(pendingRestores, id);
      throw error;
    }
    const result = await waiting;
    if (!result.ok) throw new Error(result.error ?? 'BACKUP_RESTORE_FAILED');
    return result;
  }

  /** 解析并展示恢复预览；此时尚未触碰本机状态。 */
  function preview(text: string): void {
    const archive = parseBackupArchive(text);
    pendingArchive = archive;
    el<HTMLElement>('backup-preview').textContent = backupPreviewLine({
      exportedAt: archive.exportedAt,
      level: archive.state.level,
      memoCount: archive.memos?.length,
      chatCount: archive.chatLog?.length,
      memoryCount: archive.memoryJournal?.memories.length,
    });
    confirmBox.classList.add('on');
    status.textContent = '';
    updateButtons();
  }

  /** 清除预览与待恢复数据。 */
  function clearPreview(): void {
    pendingArchive = null;
    confirmBox.classList.remove('on');
    updateButtons();
  }

  /** 保存仓库偏好；真正写 config.json 的仍是主窗。 */
  async function saveRepositoryPreference(): Promise<void> {
    await emit(EV_FEATURE_COMMAND, {
      kind: 'config-patch',
      patch: { backup: { githubRepository: repositoryInput.value.trim() } },
    });
  }

  /** 刷新连接账号和按钮；钥匙串状态与账号查询分开，查询失败不等于本机授权已消失。 */
  async function refreshConnection(): Promise<void> {
    try {
      const hasToken = await invoke<boolean>('github_has_token');
      hasLocalAuthorization = hasToken;
      login = hasToken ? await github.getAuthenticatedUser() : null;
      connection.textContent = backupConnectionLine(login, lastBackupAt);
    } catch (error) {
      login = null;
      connection.textContent = hasLocalAuthorization === true
        ? BACKUP_LINES.authorizationUnknown
        : hasLocalAuthorization === null
          ? BACKUP_LINES.authorizationStatusUnknown
          : backupConnectionLine(null, lastBackupAt);
      showError(error);
    } finally {
      updateButtons();
    }
  }

  // 本地导出：主窗实时快照 → 统一序列化 → 用户选路径 → 原生命令原子写。
  el<HTMLButtonElement>('backup-export').addEventListener('click', () => void (async () => {
    setBusy(true, BACKUP_LINES.working);
    try {
      const archive = await snapshot();
      const path = await save({
        defaultPath: backupFileName(archive.exportedAt),
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (path === null) {
        status.textContent = '';
        return;
      }
      await invoke('write_backup_file', { path, contents: serializeBackupArchive(archive) });
      status.textContent = backupSuccessLine('local', path);
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false, status.textContent ?? '');
    }
  })());

  // 本地导入：只读和预览；确认按钮才发恢复请求。
  el<HTMLButtonElement>('backup-import').addEventListener('click', () => void (async () => {
    setBusy(true, BACKUP_LINES.working);
    try {
      const path = await open({ multiple: false, directory: false, filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (typeof path !== 'string') {
        status.textContent = '';
        return;
      }
      preview(await invoke<string>('read_backup_file', { path }));
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false, status.textContent ?? '');
    }
  })());

  // Device Flow：授权码先上屏并自动开浏览器；令牌只交钥匙串，不进配置或事件。
  connectButton.addEventListener('click', () => void (async () => {
    setBusy(true, BACKUP_LINES.working);
    try {
      const clientId = await invoke<string | null>('github_oauth_client_id');
      if (!clientId) throw new Error('GITHUB_CLIENT_ID_MISSING');
      currentDevice = await github.startDeviceAuthorization(clientId);
      deviceCode.textContent = currentDevice.userCode;
      deviceBox.classList.add('on');
      await invoke('github_open_device_page', { url: currentDevice.verificationUri }).catch(showError);
      const token = await github.waitForDeviceAuthorization(clientId, currentDevice);
      await invoke('github_store_token', { token: token.accessToken });
      hasLocalAuthorization = true;
      login = await github.getAuthenticatedUser();
      connection.textContent = backupConnectionLine(login, lastBackupAt);
      deviceBox.classList.remove('on');
      currentDevice = null;
      status.textContent = backupConnectionLine(login, lastBackupAt);
    } catch (error) {
      deviceBox.classList.remove('on');
      currentDevice = null;
      showError(error);
    } finally {
      setBusy(false, status.textContent ?? '');
    }
  })());

  el<HTMLButtonElement>('backup-open-device').addEventListener('click', () => {
    if (currentDevice) void invoke('github_open_device_page', { url: currentDevice.verificationUri }).catch(showError);
  });

  // 断开第一段只展开准确范围，不调用钥匙串；取消也不会产生任何原生命令。
  disconnectButton.addEventListener('click', () => {
    if (busy || hasLocalAuthorization !== true) return;
    disconnectConfirmBox.classList.add('on');
    status.textContent = '';
    updateButtons();
  });
  disconnectCancelButton.addEventListener('click', () => {
    if (busy) return;
    disconnectConfirmBox.classList.remove('on');
    updateButtons();
  });

  // 第二段只删除本机钥匙串材料；失败保留真实授权状态并允许在原确认区重试。
  disconnectConfirmButton.addEventListener('click', () => void (async () => {
    if (busy || hasLocalAuthorization !== true) return;
    setBusy(true, BACKUP_LINES.working);
    try {
      await invoke('github_delete_token');
      hasLocalAuthorization = false;
      login = null;
      repositoryStatus.textContent = '';
      connection.textContent = backupConnectionLine(null, lastBackupAt);
      disconnectConfirmBox.classList.remove('on');
      status.textContent = BACKUP_LINES.disconnected;
    } catch (error) {
      console.warn('[tuanzi] GitHub disconnect failed', error);
      status.textContent = BACKUP_LINES.disconnectFailed;
    } finally {
      setBusy(false, status.textContent ?? '');
    }
  })());

  repositoryInput.addEventListener('change', () => {
    void saveRepositoryPreference().catch(showError);
  });

  // 云备份：先确定仓库，再从主窗取实时快照；成功后仅保存非敏感元数据。
  uploadButton.addEventListener('click', () => void (async () => {
    setBusy(true, BACKUP_LINES.working);
    try {
      const repo = await github.resolveRepository(repositoryInput.value);
      repositoryStatus.textContent = backupRepositoryLine(repo.fullName, repo.isPrivate);
      const archive = await snapshot();
      await github.uploadArchive(repo.fullName, serializeBackupArchive(archive));
      repositoryInput.value = repo.fullName;
      lastBackupAt = archive.exportedAt;
      connection.textContent = backupConnectionLine(login, lastBackupAt);
      await emit(EV_FEATURE_COMMAND, {
        kind: 'config-patch',
        patch: { backup: { githubRepository: repo.fullName, lastGitHubBackupAt: lastBackupAt } },
      }).catch((error: unknown) => console.warn('[tuanzi] backup metadata persist failed', error));
      status.textContent = backupSuccessLine('cloud', repo.fullName);
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false, status.textContent ?? '');
    }
  })());

  // 云恢复与本地导入汇合到同一预览，用户确认前不写本机。
  downloadButton.addEventListener('click', () => void (async () => {
    setBusy(true, BACKUP_LINES.working);
    try {
      const repo = await github.resolveRepository(repositoryInput.value, false);
      repositoryStatus.textContent = backupRepositoryLine(repo.fullName, repo.isPrivate);
      preview(await github.downloadArchive(repo.fullName));
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false, status.textContent ?? '');
    }
  })());

  confirmButton.addEventListener('click', () => void (async () => {
    if (!pendingArchive) return;
    setBusy(true, BACKUP_LINES.restoring);
    try {
      const result = await restore(pendingArchive);
      status.textContent = backupSuccessLine('restore', result.safetyBackupPath ?? '.tuanzi/backups');
      clearPreview();
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false, status.textContent ?? '');
    }
  })());
  cancelButton.addEventListener('click', clearPreview);

  updateButtons();
  connection.textContent = backupConnectionLine(null);

  return {
    onOpen(config: TuanziConfig): void {
      repositoryInput.value = config.backup?.githubRepository ?? '';
      lastBackupAt = config.backup?.lastGitHubBackupAt;
      connection.textContent = backupConnectionLine(login, lastBackupAt);
      void refreshConnection();
    },
  };
}
