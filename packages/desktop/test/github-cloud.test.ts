/**
 * GitHub 云存档客户端契约测试。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { describe, expect, it } from 'vitest';
import {
  GitHubCloudClient,
  GitHubCloudError,
  MAX_GITHUB_ARCHIVE_BYTES,
  parseGitHubRepositoryInput,
  type GitHubTransport,
  type GitHubTransportResponse,
} from '../src/github-cloud';

/** 构造不访问网络的排队响应通道。 */
function fakeTransport(...responses: GitHubTransportResponse[]) {
  const requests: Parameters<GitHubTransport>[0][] = [];
  const transport: GitHubTransport = async (request) => {
    requests.push(request);
    const response = responses.shift();
    if (!response) throw new Error('unexpected request');
    return response;
  };
  return { requests, transport };
}

/** 构造 JSON 响应。 */
function response(status: number, body: unknown): GitHubTransportResponse {
  return { status, body };
}

describe('parseGitHubRepositoryInput', () => {
  it('接受 owner/repo 与 GitHub 仓库地址', () => {
    expect(parseGitHubRepositoryInput('alice/tuanzi-save')).toBe('alice/tuanzi-save');
    expect(parseGitHubRepositoryInput('https://github.com/alice/tuanzi-save.git')).toBe('alice/tuanzi-save');
  });

  it('拒绝非仓库地址与额外路径', () => {
    expect(() => parseGitHubRepositoryInput('https://example.com/alice/save')).toThrow(GitHubCloudError);
    expect(() => parseGitHubRepositoryInput('https://github.com/alice/save/issues')).toThrow(GitHubCloudError);
  });
});

describe('GitHubCloudClient 设备授权', () => {
  it('请求私有仓库权限并返回标准化设备码', async () => {
    const { requests, transport } = fakeTransport(response(200, {
      device_code: 'device', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device',
      expires_in: 900, interval: 5,
    }));
    const client = new GitHubCloudClient(transport);

    const device = await client.startDeviceAuthorization('client-id');

    expect(device).toEqual({
      deviceCode: 'device', userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device',
      expiresInSeconds: 900, intervalSeconds: 5,
    });
    expect(requests[0]).toMatchObject({
      service: 'oauth', method: 'POST', path: '/login/device/code',
      body: { client_id: 'client-id', scope: 'repo' }, authenticated: false,
    });
  });

  it('按间隔轮询，pending 后保存成功令牌', async () => {
    const { transport } = fakeTransport(
      response(200, { error: 'authorization_pending' }),
      response(200, { access_token: 'secret', token_type: 'bearer', scope: 'repo' }),
    );
    const sleeps: number[] = [];
    const client = new GitHubCloudClient(transport, async (seconds) => { sleeps.push(seconds); });
    const device = {
      deviceCode: 'device', userCode: 'ABCD', verificationUri: 'https://github.com/login/device',
      expiresInSeconds: 60, intervalSeconds: 5,
    };

    const token = await client.waitForDeviceAuthorization('client-id', device);

    expect(token.accessToken).toBe('secret');
    expect(sleeps).toEqual([5, 5]);
  });

  it('slow_down 后增加五秒轮询间隔', async () => {
    const { transport } = fakeTransport(
      response(200, { error: 'slow_down' }),
      response(200, { access_token: 'secret', token_type: 'bearer', scope: 'repo' }),
    );
    const sleeps: number[] = [];
    const client = new GitHubCloudClient(transport, async (seconds) => { sleeps.push(seconds); });

    await client.waitForDeviceAuthorization('client-id', {
      deviceCode: 'device', userCode: 'ABCD', verificationUri: 'https://github.com/login/device',
      expiresInSeconds: 60, intervalSeconds: 5,
    });

    expect(sleeps).toEqual([5, 10]);
  });

  it('拒绝授权时给出稳定错误码', async () => {
    const { transport } = fakeTransport(response(200, { error: 'access_denied' }));
    const client = new GitHubCloudClient(transport, async () => {});

    await expect(client.waitForDeviceAuthorization('client-id', {
      deviceCode: 'device', userCode: 'ABCD', verificationUri: 'https://github.com/login/device',
      expiresInSeconds: 60, intervalSeconds: 5,
    })).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
  });
});

describe('GitHubCloudClient 仓库与存档', () => {
  it('默认仓库不存在时自动创建私有仓库', async () => {
    const { requests, transport } = fakeTransport(
      response(200, { login: 'alice' }),
      response(404, { message: 'Not Found' }),
      response(201, { full_name: 'alice/tuanzi-backup', private: true, html_url: 'https://github.com/alice/tuanzi-backup' }),
    );
    const client = new GitHubCloudClient(transport);

    const repo = await client.resolveRepository();

    expect(repo).toEqual({ fullName: 'alice/tuanzi-backup', isPrivate: true, htmlUrl: 'https://github.com/alice/tuanzi-backup' });
    expect(requests[2]).toMatchObject({
      method: 'POST', path: '/user/repos', body: { name: 'tuanzi-backup', private: true },
    });
  });

  it('已有仓库只读取不创建', async () => {
    const { requests, transport } = fakeTransport(response(200, {
      full_name: 'alice/custom', private: false, html_url: 'https://github.com/alice/custom',
    }));
    const client = new GitHubCloudClient(transport);

    const repo = await client.resolveRepository('https://github.com/alice/custom');

    expect(repo.fullName).toBe('alice/custom');
    expect(repo.isPrivate).toBe(false);
    expect(requests).toHaveLength(1);
  });

  it('恢复时默认仓库不存在则直接报无存档，不自动创建空仓库', async () => {
    const { requests, transport } = fakeTransport(
      response(200, { login: 'alice' }),
      response(404, { message: 'Not Found' }),
    );
    const client = new GitHubCloudClient(transport);

    await expect(client.resolveRepository(undefined, false)).rejects.toMatchObject({ code: 'ARCHIVE_NOT_FOUND' });
    expect(requests).toHaveLength(2);
  });

  it('上传新存档使用 UTF-8 Base64，覆盖时携带远端 sha', async () => {
    const { requests, transport } = fakeTransport(
      response(404, { message: 'Not Found' }),
      response(201, { content: { path: 'tuanzi-save.json' } }),
      response(200, { sha: 'old-sha' }),
      response(200, { content: { path: 'tuanzi-save.json' } }),
    );
    const client = new GitHubCloudClient(transport);
    const archive = '{"exportedAt":"今天","state":{"name":"团子"}}';

    await client.uploadArchive('alice/save', archive);
    await client.uploadArchive('alice/save', archive);

    expect(requests[1]?.body).not.toHaveProperty('sha');
    expect(requests[3]?.body).toMatchObject({ sha: 'old-sha' });
    expect(String(requests[1]?.body?.content)).toBe(Buffer.from(archive, 'utf8').toString('base64'));
  });

  it('上传超过 Contents API 稳定下载上限时，在发请求前拒绝', async () => {
    const { requests, transport } = fakeTransport();
    const client = new GitHubCloudClient(transport);

    await expect(client.uploadArchive('alice/save', ' '.repeat(MAX_GITHUB_ARCHIVE_BYTES + 1)))
      .rejects.toMatchObject({ code: 'ARCHIVE_TOO_LARGE' });
    expect(requests).toHaveLength(0);
  });

  it('下载并解码中文存档，缺失时返回专用错误', async () => {
    const archive = '{"state":{"name":"团子"}}';
    const { transport } = fakeTransport(response(200, {
      type: 'file', encoding: 'base64', content: `${Buffer.from(archive, 'utf8').toString('base64')}\n`,
    }));
    const client = new GitHubCloudClient(transport);

    await expect(client.downloadArchive('alice/save')).resolves.toBe(archive);

    const missing = new GitHubCloudClient(fakeTransport(response(404, {})).transport);
    await expect(missing.downloadArchive('alice/save')).rejects.toMatchObject({ code: 'ARCHIVE_NOT_FOUND' });
  });
});
