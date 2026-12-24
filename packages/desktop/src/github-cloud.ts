/**
 * GitHub 云存档纯客户端：通过注入通道访问设备授权、仓库与 Contents API，不直接依赖网络或 Tauri。
 *
 * @author Claude
 * @date 2026-11-17
 */

/** 受限 GitHub 请求；service 决定桌面桥接层允许的固定主机。 */
export interface GitHubTransportRequest {
  service: 'oauth' | 'api';
  method: 'GET' | 'POST' | 'PUT';
  path: string;
  body?: Record<string, unknown>;
  authenticated: boolean;
}

/** 桌面桥接层返回的 HTTP 响应，令牌等敏感内容不得写入日志。 */
export interface GitHubTransportResponse {
  status: number;
  body: unknown;
}

/** 可替换的传输函数，生产环境接 Rust，测试使用内存响应。 */
export type GitHubTransport = (request: GitHubTransportRequest) => Promise<GitHubTransportResponse>;

/** 轮询等待函数，参数单位为秒。 */
export type SleepSeconds = (seconds: number) => Promise<void>;

/** GitHub 设备授权待确认信息。 */
export interface GitHubDeviceAuthorization {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresInSeconds: number;
  intervalSeconds: number;
}

/** OAuth 访问令牌，只在授权完成时短暂经过内存。 */
export interface GitHubAccessToken {
  accessToken: string;
  tokenType: string;
  scope: string;
}

/** 已确认的 GitHub 仓库。 */
export interface GitHubRepository {
  fullName: string;
  isPrivate: boolean;
  htmlUrl: string;
}

/** 稳定错误码供设置窗映射本地文案，避免直接展示 GitHub 原始响应。 */
export type GitHubCloudErrorCode =
  | 'INVALID_REPOSITORY'
  | 'INVALID_RESPONSE'
  | 'HTTP_ERROR'
  | 'ACCESS_DENIED'
  | 'DEVICE_EXPIRED'
  | 'AUTHORIZATION_FAILED'
  | 'ARCHIVE_NOT_FOUND'
  | 'ARCHIVE_TOO_LARGE';

/** 带机器可读错误码的云存档异常。 */
export class GitHubCloudError extends Error {
  /**
   * @param code 稳定错误码
   * @param status HTTP 状态码；非 HTTP 错误不传
   */
  constructor(public readonly code: GitHubCloudErrorCode, public readonly status?: number) {
    super(status === undefined ? code : `${code}:${status}`);
    this.name = 'GitHubCloudError';
  }
}

const DEFAULT_REPOSITORY_NAME = 'tuanzi-backup';
const ARCHIVE_PATH = 'tuanzi-save.json';
/** Contents API 超过约 1 MiB 后不再内联 Base64；云端限制 900 KiB，较大完整记录走本地文件。 */
export const MAX_GITHUB_ARCHIVE_BYTES = 900 * 1024;
const REPOSITORY_SEGMENT = /^[A-Za-z0-9_.-]+$/;

/**
 * 把 owner/repo 或 GitHub 仓库首页地址归一化为 owner/repo。
 *
 * @param input 用户填写的仓库名称或地址
 * @returns 可直接用于 API 的仓库全名
 * @throws GitHubCloudError 地址不是 GitHub 仓库首页或包含额外路径时抛出
 */
export function parseGitHubRepositoryInput(input: string): string {
  const value = input.trim();
  let owner = '';
  let repository = '';

  if (value.includes('://')) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new GitHubCloudError('INVALID_REPOSITORY');
    }
    const segments = url.pathname.split('/').filter(Boolean);
    if (url.protocol !== 'https:' || !['github.com', 'www.github.com'].includes(url.hostname) || segments.length !== 2) {
      throw new GitHubCloudError('INVALID_REPOSITORY');
    }
    owner = segments[0] ?? '';
    repository = segments[1] ?? '';
  } else {
    const segments = value.split('/');
    if (segments.length !== 2) throw new GitHubCloudError('INVALID_REPOSITORY');
    owner = segments[0] ?? '';
    repository = segments[1] ?? '';
  }

  repository = repository.replace(/\.git$/, '');
  if (!REPOSITORY_SEGMENT.test(owner) || !REPOSITORY_SEGMENT.test(repository)) {
    throw new GitHubCloudError('INVALID_REPOSITORY');
  }
  return `${owner}/${repository}`;
}

/** 读取对象响应，拒绝数组与 null。 */
function bodyObject(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new GitHubCloudError('INVALID_RESPONSE');
  }
  return body as Record<string, unknown>;
}

/** 读取非空字符串字段。 */
function requiredString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== 'string' || value.length === 0) throw new GitHubCloudError('INVALID_RESPONSE');
  return value;
}

/** 读取有限数值字段。 */
function requiredNumber(body: Record<string, unknown>, key: string): number {
  const value = body[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new GitHubCloudError('INVALID_RESPONSE');
  return value;
}

/** 将非 2xx 响应统一转换为不泄露响应正文的异常。 */
function successBody(response: GitHubTransportResponse): Record<string, unknown> {
  if (response.status < 200 || response.status >= 300) {
    throw new GitHubCloudError('HTTP_ERROR', response.status);
  }
  return bodyObject(response.body);
}

/** 归一化仓库响应。 */
function repositoryFromResponse(response: GitHubTransportResponse): GitHubRepository {
  const body = successBody(response);
  if (typeof body.private !== 'boolean') throw new GitHubCloudError('INVALID_RESPONSE');
  return {
    fullName: requiredString(body, 'full_name'),
    isPrivate: body.private,
    htmlUrl: requiredString(body, 'html_url'),
  };
}

/** 使用 TextEncoder 将 UTF-8 文本安全编码为 Base64。 */
function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/** 解码 GitHub Contents API 的 Base64 文本并保留 UTF-8 字符。 */
function decodeBase64(content: string): string {
  const binary = atob(content.replace(/\s/g, ''));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** 默认等待实现。 */
async function defaultSleep(seconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
}

/**
 * GitHub 云存档用例集合，所有网络与等待均可替换。
 */
export class GitHubCloudClient {
  /**
   * @param transport 受限 GitHub 请求通道
   * @param sleep 轮询等待实现，测试可注入零等待函数
   */
  constructor(
    private readonly transport: GitHubTransport,
    private readonly sleep: SleepSeconds = defaultSleep,
  ) {}

  /**
   * 发起 Device Flow，请求创建与读取私有仓库所需的 repo 权限。
   *
   * @param clientId GitHub OAuth App 的公开 Client ID
   * @returns 待用户确认的设备码
   * @throws GitHubCloudError GitHub 拒绝请求或响应结构不完整时抛出
   */
  async startDeviceAuthorization(clientId: string): Promise<GitHubDeviceAuthorization> {
    const response = await this.transport({
      service: 'oauth', method: 'POST', path: '/login/device/code',
      body: { client_id: clientId, scope: 'repo' }, authenticated: false,
    });
    const body = successBody(response);
    return {
      deviceCode: requiredString(body, 'device_code'),
      userCode: requiredString(body, 'user_code'),
      verificationUri: requiredString(body, 'verification_uri'),
      expiresInSeconds: requiredNumber(body, 'expires_in'),
      intervalSeconds: requiredNumber(body, 'interval'),
    };
  }

  /**
   * 按 GitHub 指定间隔轮询设备授权结果。
   *
   * @param clientId GitHub OAuth App 的公开 Client ID
   * @param device 待确认设备码
   * @returns 授权令牌；调用方应立即交给安全存储，不得落进存档
   * @throws GitHubCloudError 用户拒绝、设备码过期或授权失败时抛出
   */
  async waitForDeviceAuthorization(
    clientId: string,
    device: GitHubDeviceAuthorization,
  ): Promise<GitHubAccessToken> {
    let elapsed = 0;
    let interval = Math.max(1, device.intervalSeconds);

    while (elapsed < device.expiresInSeconds) {
      await this.sleep(interval);
      elapsed += interval;
      const response = await this.transport({
        service: 'oauth', method: 'POST', path: '/login/oauth/access_token',
        body: {
          client_id: clientId,
          device_code: device.deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        },
        authenticated: false,
      });
      const body = successBody(response);
      if (typeof body.access_token === 'string' && body.access_token.length > 0) {
        return {
          accessToken: body.access_token,
          tokenType: requiredString(body, 'token_type'),
          scope: typeof body.scope === 'string' ? body.scope : '',
        };
      }

      const error = body.error;
      if (error === 'authorization_pending') continue;
      if (error === 'slow_down') {
        interval += 5;
        continue;
      }
      if (error === 'access_denied') throw new GitHubCloudError('ACCESS_DENIED');
      if (error === 'expired_token') throw new GitHubCloudError('DEVICE_EXPIRED');
      throw new GitHubCloudError('AUTHORIZATION_FAILED');
    }
    throw new GitHubCloudError('DEVICE_EXPIRED');
  }

  /**
   * 读取当前授权账号。
   *
   * @returns GitHub 登录名
   * @throws GitHubCloudError 未授权、令牌失效或响应异常时抛出
   */
  async getAuthenticatedUser(): Promise<string> {
    const response = await this.transport({
      service: 'api', method: 'GET', path: '/user', authenticated: true,
    });
    return requiredString(successBody(response), 'login');
  }

  /**
   * 确认目标仓库；未指定时使用当前账号下的默认仓库，不存在则创建私有仓库。
   *
   * @param repositoryInput 可选已有仓库名称或地址
   * @param createMissing 默认仓库不存在时是否创建；备份传 true，恢复传 false
   * @returns 目标仓库信息
   * @throws GitHubCloudError 仓库无权限、无存档或创建失败时抛出
   */
  async resolveRepository(repositoryInput?: string, createMissing = true): Promise<GitHubRepository> {
    if (repositoryInput?.trim()) {
      const fullName = parseGitHubRepositoryInput(repositoryInput);
      return repositoryFromResponse(await this.transport({
        service: 'api', method: 'GET', path: `/repos/${fullName}`, authenticated: true,
      }));
    }

    const login = await this.getAuthenticatedUser();
    const fullName = `${login}/${DEFAULT_REPOSITORY_NAME}`;
    const existing = await this.transport({
      service: 'api', method: 'GET', path: `/repos/${fullName}`, authenticated: true,
    });
    if (existing.status === 200) return repositoryFromResponse(existing);
    if (existing.status !== 404) throw new GitHubCloudError('HTTP_ERROR', existing.status);
    if (!createMissing) throw new GitHubCloudError('ARCHIVE_NOT_FOUND');

    return repositoryFromResponse(await this.transport({
      service: 'api', method: 'POST', path: '/user/repos',
      body: { name: DEFAULT_REPOSITORY_NAME, private: true }, authenticated: true,
    }));
  }

  /**
   * 上传单个 JSON 存档；已有文件时通过 sha 更新，避免无条件盲写。
   *
   * @param repositoryInput 目标仓库名称或地址
   * @param archiveJson 已通过存档校验的 JSON 文本
   * @returns 上传完成后无返回值
   * @throws GitHubCloudError 仓库不可写或 GitHub 响应异常时抛出
   */
  async uploadArchive(repositoryInput: string, archiveJson: string): Promise<void> {
    if (new TextEncoder().encode(archiveJson).length > MAX_GITHUB_ARCHIVE_BYTES) {
      throw new GitHubCloudError('ARCHIVE_TOO_LARGE');
    }
    const fullName = parseGitHubRepositoryInput(repositoryInput);
    const path = `/repos/${fullName}/contents/${ARCHIVE_PATH}`;
    const existing = await this.transport({ service: 'api', method: 'GET', path, authenticated: true });
    if (existing.status !== 200 && existing.status !== 404) {
      throw new GitHubCloudError('HTTP_ERROR', existing.status);
    }
    const sha = existing.status === 200 ? requiredString(bodyObject(existing.body), 'sha') : undefined;
    const body: Record<string, unknown> = {
      message: 'Update tuanzi backup',
      content: encodeBase64(archiveJson),
    };
    if (sha !== undefined) body.sha = sha;
    successBody(await this.transport({ service: 'api', method: 'PUT', path, body, authenticated: true }));
  }

  /**
   * 下载并解码云端 JSON 存档。
   *
   * @param repositoryInput 目标仓库名称或地址
   * @returns 存档 JSON 文本，格式校验由 core 存档模块负责
   * @throws GitHubCloudError 云端无存档、读取失败或响应异常时抛出
   */
  async downloadArchive(repositoryInput: string): Promise<string> {
    const fullName = parseGitHubRepositoryInput(repositoryInput);
    const response = await this.transport({
      service: 'api', method: 'GET', path: `/repos/${fullName}/contents/${ARCHIVE_PATH}`, authenticated: true,
    });
    if (response.status === 404) throw new GitHubCloudError('ARCHIVE_NOT_FOUND');
    const body = successBody(response);
    if (body.type !== 'file' || body.encoding !== 'base64') throw new GitHubCloudError('INVALID_RESPONSE');
    return decodeBase64(requiredString(body, 'content'));
  }
}
