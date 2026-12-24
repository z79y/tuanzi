//! GitHub 云存档桌面桥：固定主机与路由、OAuth Client ID、系统钥匙串令牌与设备授权页。
//!
//! @author Claude
//! @date 2026-11-17

use keyring::Entry;
use reqwest::{Client, Method};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::time::Duration;

const KEYCHAIN_SERVICE: &str = "com.tuanzi.app";
const KEYCHAIN_ACCOUNT: &str = "github-oauth";
const GITHUB_OAUTH_ORIGIN: &str = "https://github.com";
const GITHUB_API_ORIGIN: &str = "https://api.github.com";
const GITHUB_DEVICE_PAGE: &str = "https://github.com/login/device";
/// 团子 OAuth App 的公开 Client ID，可安全内嵌；它只标识应用，不代表任何用户授权。
const DEFAULT_GITHUB_OAUTH_CLIENT_ID: &str = "Ov23li5QtfuJyTtGEPKr";
const ARCHIVE_API_SUFFIX: &str = "contents/tuanzi-save.json";
/// GitHub JSON 响应最大 8 MiB；Contents API 的 Base64 存档也不能借此无界占用内存。
const MAX_GITHUB_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
const MAX_GITHUB_PATH_BYTES: usize = 512;
const MAX_TOKEN_BYTES: usize = 4096;

/// 前端 GitHub 客户端的结构化请求；URL 与令牌不能由 WebView 直接提供。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubRequest {
    service: String,
    method: String,
    path: String,
    body: Option<Map<String, Value>>,
    authenticated: bool,
}

/// 返回原始状态码供纯 TypeScript 客户端识别 pending / 404 等业务分支。
#[derive(Debug, Serialize)]
pub struct GitHubResponse {
    status: u16,
    body: Value,
}

/// 原生桥支持的完整端点集；新增 GitHub 能力必须显式增加枚举与方法规则。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Endpoint {
    /// 创建 Device Flow 设备码与用户码。
    DeviceCode,
    /// 轮询设备授权结果并换取访问令牌。
    DeviceToken,
    /// 读取当前授权账号。
    CurrentUser,
    /// 创建默认私有仓库。
    CreateRepository,
    /// 读取高级选项指定的既有仓库。
    Repository,
    /// 读取或覆盖唯一的 `tuanzi-save.json` 云存档。
    Archive,
}

/// 已通过原生路由检查的不可变请求计划。
#[derive(Debug)]
struct AuthorizedRequest {
    method: Method,
    url: String,
    authenticated: bool,
    body: BodyKind,
}

/// 请求正文编码由端点固定，调用方不能切换。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BodyKind {
    /// GET 请求禁止正文。
    None,
    /// OAuth 端点只发送字符串表单。
    OAuthForm,
    /// 仓库与 Contents API 发送 JSON 对象。
    Json,
}

/// owner/repo 只允许 GitHub 名称字符；百分号统一拒收，避免解码前后出现两套路由语义。
fn valid_repository_segment(segment: &str) -> bool {
    !segment.is_empty()
        && segment.len() <= 100
        && segment != "."
        && segment != ".."
        && segment.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '_' | '-' | '.')
        })
}

/// 只识别 `owner/repo` 或固定的 `owner/repo/contents/tuanzi-save.json`。
fn endpoint(service: &str, path: &str) -> Option<Endpoint> {
    if path.len() > MAX_GITHUB_PATH_BYTES
        || !path.starts_with('/')
        || path.contains(['?', '#', '\\', '%'])
        || path.chars().any(char::is_control)
        || path.split('/').any(|segment| segment == "..")
    {
        return None;
    }
    match (service, path) {
        ("oauth", "/login/device/code") => return Some(Endpoint::DeviceCode),
        ("oauth", "/login/oauth/access_token") => return Some(Endpoint::DeviceToken),
        ("api", "/user") => return Some(Endpoint::CurrentUser),
        ("api", "/user/repos") => return Some(Endpoint::CreateRepository),
        _ => {}
    }
    if service != "api" {
        return None;
    }
    let segments: Vec<&str> = path.strip_prefix("/repos/")?.split('/').collect();
    match segments.as_slice() {
        [owner, repository]
            if valid_repository_segment(owner) && valid_repository_segment(repository) =>
        {
            Some(Endpoint::Repository)
        }
        [owner, repository, suffix @ ..]
            if valid_repository_segment(owner)
                && valid_repository_segment(repository)
                && suffix.join("/") == ARCHIVE_API_SUFFIX =>
        {
            Some(Endpoint::Archive)
        }
        _ => None,
    }
}

/// 将方法与认证方式绑定到具体端点，而不是放行整个 `/repos/` 子树。
fn authorize_request(request: &GitHubRequest) -> Result<AuthorizedRequest, String> {
    let endpoint = endpoint(&request.service, &request.path).ok_or("GITHUB_INVALID_PATH")?;
    let (expected_method, origin, authenticated, body) = match endpoint {
        Endpoint::DeviceCode | Endpoint::DeviceToken => (
            Method::POST,
            GITHUB_OAUTH_ORIGIN,
            false,
            BodyKind::OAuthForm,
        ),
        Endpoint::CurrentUser | Endpoint::Repository => {
            (Method::GET, GITHUB_API_ORIGIN, true, BodyKind::None)
        }
        Endpoint::CreateRepository => (Method::POST, GITHUB_API_ORIGIN, true, BodyKind::Json),
        Endpoint::Archive if request.method == "PUT" => {
            (Method::PUT, GITHUB_API_ORIGIN, true, BodyKind::Json)
        }
        Endpoint::Archive => (Method::GET, GITHUB_API_ORIGIN, true, BodyKind::None),
    };
    let method = match request.method.as_str() {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "PUT" => Method::PUT,
        _ => return Err("GITHUB_INVALID_METHOD".into()),
    };
    if method != expected_method {
        return Err("GITHUB_INVALID_METHOD".into());
    }
    if request.authenticated != authenticated {
        return Err("GITHUB_AUTH_NOT_ALLOWED".into());
    }
    if body == BodyKind::None && request.body.is_some() {
        return Err("GITHUB_BODY_NOT_ALLOWED".into());
    }
    Ok(AuthorizedRequest {
        method,
        url: format!("{origin}{}", request.path),
        authenticated,
        body,
    })
}

/// OAuth 端点使用表单编码；仅接受字符串参数，避免误传嵌套数据。
fn oauth_form(body: Option<Map<String, Value>>) -> Result<BTreeMap<String, String>, String> {
    let mut form = BTreeMap::new();
    for (key, value) in body.unwrap_or_default() {
        let value = value.as_str().ok_or("GITHUB_INVALID_FORM")?;
        form.insert(key, value.to_owned());
    }
    Ok(form)
}

/// 打开当前平台的 GitHub 钥匙串条目；错误细节不跨 IPC，避免泄露系统账户信息。
fn github_credential() -> Result<Entry, String> {
    Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT).map_err(|_| "GITHUB_KEYCHAIN_UNAVAILABLE".into())
}

/// 只有完整、非空且长度合理的钥匙串令牌才可附到固定 API 请求上。
fn read_token() -> Result<String, String> {
    let token = github_credential()?
        .get_password()
        .map_err(|_| "GITHUB_NOT_CONNECTED".to_owned())?;
    if token.trim().is_empty() || token.len() > MAX_TOKEN_BYTES {
        return Err("GITHUB_NOT_CONNECTED".into());
    }
    Ok(token)
}

/// 选择 OAuth Client ID：运行环境优先，其次编译时注入，默认使用内嵌的团子公开应用标识。
fn select_oauth_client_id(runtime: Option<String>, compiled: Option<&str>) -> Option<String> {
    runtime
        .or_else(|| compiled.map(str::to_owned))
        .or_else(|| Some(DEFAULT_GITHUB_OAUTH_CLIENT_ID.to_owned()))
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

/// 读取 OAuth Client ID；普通启动直接使用内嵌值，开发调试可通过环境变量覆盖。
fn oauth_client_id() -> Option<String> {
    select_oauth_client_id(
        std::env::var("TUANZI_GITHUB_CLIENT_ID").ok(),
        option_env!("TUANZI_GITHUB_CLIENT_ID"),
    )
}

/// 执行受限 GitHub 请求；禁止重定向，确保授权头不会因跳转离开固定主机。
///
/// @param request 固定服务、方法、路径与可选 JSON 对象
/// @returns HTTP 状态码与 JSON 响应正文
/// @throws 路由越界、网络失败、未连接、响应过大或非 JSON 时返回稳定错误码
#[tauri::command]
pub async fn github_request(request: GitHubRequest) -> Result<GitHubResponse, String> {
    let authorized = authorize_request(&request)?;
    let client = Client::builder()
        .user_agent("tuanzi-desktop")
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "GITHUB_CLIENT_INIT_FAILED".to_owned())?;
    let accept = if authorized.body == BodyKind::OAuthForm {
        "application/json"
    } else {
        "application/vnd.github+json"
    };
    let mut call = client
        .request(authorized.method, authorized.url)
        .header("Accept", accept)
        .header("X-GitHub-Api-Version", "2022-11-28");

    if authorized.authenticated {
        call = call.bearer_auth(read_token()?);
    }
    match authorized.body {
        BodyKind::None => {}
        BodyKind::OAuthForm => call = call.form(&oauth_form(request.body)?),
        BodyKind::Json => {
            if let Some(body) = request.body {
                call = call.json(&body);
            }
        }
    }

    let mut response = call
        .send()
        .await
        .map_err(|_| "GITHUB_NETWORK_ERROR".to_owned())?;
    let status = response.status().as_u16();
    if response
        .content_length()
        .is_some_and(|length| length > MAX_GITHUB_RESPONSE_BYTES as u64)
    {
        return Err("GITHUB_RESPONSE_TOO_LARGE".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "GITHUB_NETWORK_ERROR".to_owned())?
    {
        if chunk.len() > MAX_GITHUB_RESPONSE_BYTES.saturating_sub(bytes.len()) {
            return Err("GITHUB_RESPONSE_TOO_LARGE".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).map_err(|_| "GITHUB_INVALID_RESPONSE".to_owned())?
    };
    Ok(GitHubResponse { status, body })
}

/// 获取设备授权所需的公开 OAuth Client ID。
///
/// @returns 公开 Client ID；未配置或仅含空白时返回 null
#[tauri::command]
pub fn github_oauth_client_id() -> Option<String> {
    oauth_client_id()
}

/// 将 OAuth 令牌写入系统钥匙串，绝不写入状态、配置或存档文件。
///
/// @param token 设备授权刚刚返回的访问令牌，最大 4096 字节
/// @returns 写入成功后无返回值
/// @throws 令牌为空、超长或钥匙串不可用时返回稳定错误码
#[tauri::command]
pub fn github_store_token(token: String) -> Result<(), String> {
    if token.trim().is_empty() || token.len() > MAX_TOKEN_BYTES {
        return Err("GITHUB_INVALID_TOKEN".into());
    }
    github_credential()?
        .set_password(&token)
        .map_err(|_| "GITHUB_KEYCHAIN_WRITE_FAILED".into())
}

/// 查询本机是否已有可用 GitHub 授权，不访问网络，也不向前端返回令牌。
///
/// @returns 是否存在可读且非空的令牌
#[tauri::command]
pub fn github_has_token() -> bool {
    read_token().is_ok()
}

/// 删除本机 GitHub 授权，不影响云端仓库与存档。
///
/// @returns 删除完成或本就不存在时无返回值
/// @throws 钥匙串不可用或删除失败时返回稳定错误码
#[tauri::command]
pub fn github_delete_token() -> Result<(), String> {
    match github_credential()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("GITHUB_KEYCHAIN_DELETE_FAILED".into()),
    }
}

/// 在系统浏览器打开 GitHub 固定设备授权页，服务端返回值不能改成其他目标。
///
/// @param url 必须逐字等于 GitHub 官方设备授权地址
/// @returns 浏览器接管后无返回值
/// @throws 地址不符或系统无法打开浏览器时返回稳定错误码
#[tauri::command]
pub fn github_open_device_page(url: String) -> Result<(), String> {
    if url != GITHUB_DEVICE_PAGE {
        return Err("GITHUB_INVALID_VERIFICATION_URL".into());
    }
    open::that(GITHUB_DEVICE_PAGE).map_err(|_| "GITHUB_BROWSER_OPEN_FAILED".into())
}

#[cfg(test)]
mod tests {
    use super::{
        authorize_request, endpoint, select_oauth_client_id, Endpoint, GitHubRequest,
        DEFAULT_GITHUB_OAUTH_CLIENT_ID,
    };
    use reqwest::Method;
    use serde_json::Map;

    /// 构造无正文请求，路由测试不依赖网络或钥匙串。
    fn request(service: &str, method: &str, path: &str, authenticated: bool) -> GitHubRequest {
        GitHubRequest {
            service: service.into(),
            method: method.into(),
            path: path.into(),
            body: None,
            authenticated,
        }
    }

    #[test]
    fn client_id_默认内嵌且允许开发环境覆盖() {
        assert_eq!(
            select_oauth_client_id(None, None).as_deref(),
            Some(DEFAULT_GITHUB_OAUTH_CLIENT_ID)
        );
        assert_eq!(
            select_oauth_client_id(None, Some(" compiled-id ")).as_deref(),
            Some("compiled-id")
        );
        assert_eq!(
            select_oauth_client_id(Some(" runtime-id ".into()), Some("compiled-id")).as_deref(),
            Some("runtime-id")
        );
        assert_eq!(select_oauth_client_id(Some(" ".into()), None), None);
    }

    #[test]
    fn oauth_只接受两个post端点且绝不携带钥匙串令牌() {
        for path in ["/login/device/code", "/login/oauth/access_token"] {
            let allowed = authorize_request(&request("oauth", "POST", path, false)).unwrap();
            assert_eq!(allowed.method, Method::POST);
            assert_eq!(allowed.url, format!("https://github.com{path}"));
            assert!(!allowed.authenticated);
        }
        assert_eq!(
            authorize_request(&request("oauth", "GET", "/login/device/code", false)).unwrap_err(),
            "GITHUB_INVALID_METHOD"
        );
        assert_eq!(
            authorize_request(&request("oauth", "POST", "/login/device/code", true)).unwrap_err(),
            "GITHUB_AUTH_NOT_ALLOWED"
        );
        assert!(authorize_request(&request("oauth", "POST", "/user", false)).is_err());
    }

    #[test]
    fn api_逐个绑定方法与仓库存档路径() {
        let cases = [
            ("GET", "/user", Method::GET),
            ("POST", "/user/repos", Method::POST),
            ("GET", "/repos/alice/save", Method::GET),
            (
                "GET",
                "/repos/alice/save/contents/tuanzi-save.json",
                Method::GET,
            ),
            (
                "PUT",
                "/repos/alice/save/contents/tuanzi-save.json",
                Method::PUT,
            ),
        ];
        for (method, path, expected) in cases {
            let allowed = authorize_request(&request("api", method, path, true)).unwrap();
            assert_eq!(allowed.method, expected);
            assert_eq!(allowed.url, format!("https://api.github.com{path}"));
            assert!(allowed.authenticated);
        }
    }

    #[test]
    fn api_拒绝同路径的其他方法和未认证请求() {
        for (method, path) in [
            ("POST", "/user"),
            ("GET", "/user/repos"),
            ("PUT", "/repos/alice/save"),
            ("POST", "/repos/alice/save/contents/tuanzi-save.json"),
            ("DELETE", "/repos/alice/save/contents/tuanzi-save.json"),
        ] {
            assert_eq!(
                authorize_request(&request("api", method, path, true)).unwrap_err(),
                "GITHUB_INVALID_METHOD"
            );
        }
        assert_eq!(
            authorize_request(&request("api", "GET", "/user", false)).unwrap_err(),
            "GITHUB_AUTH_NOT_ALLOWED"
        );
    }

    #[test]
    fn api_不是通用repos代理() {
        for path in [
            "/repos/alice/save/issues",
            "/repos/alice/save/contents/other.json",
            "/repos/alice/save/contents/tuanzi-save.json/extra",
            "/repos/alice/../user",
            "/repos/alice//save",
            "/repos/alice/%2e%2e/user",
            "/repos/alice/save?ref=main",
            "/repos/alice/save#fragment",
            "/repos/alice\\save",
        ] {
            assert!(endpoint("api", path).is_none(), "应拒绝 {path}");
        }
        assert_eq!(
            endpoint("api", "/repos/alice/save"),
            Some(Endpoint::Repository)
        );
        assert_eq!(endpoint("other", "/user"), None);
    }

    #[test]
    fn get_不允许通过正文走私另一层请求语义() {
        let mut call = request("api", "GET", "/user", true);
        call.body = Some(Map::new());
        assert_eq!(
            authorize_request(&call).unwrap_err(),
            "GITHUB_BODY_NOT_ALLOWED"
        );
    }
}
