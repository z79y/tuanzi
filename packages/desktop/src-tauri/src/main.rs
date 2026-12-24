//! 团子桌面端入口:透明悬浮窗 + fs 插件 + Claude Code CLI 执行层
//! @author ZHANGYU1507
//! @date 2026-09-18

// 预编译期禁止 windows 控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod github;

use backup::{read_backup_file, write_backup_file};
use github::{
    github_delete_token, github_has_token, github_oauth_client_id, github_open_device_page,
    github_request, github_store_token,
};

/// 读环境变量(config.json 的 apiKeyRef: "env:NAME" 用;前端没有 process.env,
/// API key 真值只经此命令进内存,绝不落盘)。
/// 收窄(R7):只放行 TUANZI_ 前缀——webview 里任何 JS 都能 invoke 本命令,
/// 不给它枚举全量环境变量(AWS/SSH/Token 等)的能力;非白名单前缀一律返回空。
#[tauri::command]
fn read_env(name: &str) -> Option<String> {
    if !name.starts_with("TUANZI_") {
        return None;
    }
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

/// 经本机 Claude Code 官方 CLI 跑一段提示(ClaudeCodeBrain 的桌面执行层;
/// webview 没有 child_process,spawn 只能过 Rust)。
/// async 命令:tauri 运行时调度,不再同步冻结主线程(审查 Important);
/// tokio process 的 wait_with_output 并发读 stdout/stderr,顺带消灭 >64KB 管道
/// 缓冲区死锁窗口;kill_on_drop 保证超时路径收尸不留孤儿。
/// 参数形态与 core 的 CLAUDE_CODE_ARGS 保持一致(由 test/rust-args-contract.test.ts 锁死);prompt 经 stdin(不拼参数,防注入)。
/// 凭证由官方 CLI 自理,本命令不读不碰。
/// timeout_ms:超时 kill 上限;0 = 不限时(用户裁决:聊天完全按大模型返回节奏显示,
/// 由 CLI 自身网络超时兜底返回非零——不会真无限挂;非零退出/空输出一律 Err)。
#[tauri::command]
async fn run_claude_code(prompt: String, timeout_ms: u64) -> Result<String, String> {
    use std::process::Stdio;
    use std::time::Duration;
    use tokio::io::AsyncWriteExt;
    use tokio::process::Command;

    let mut child = Command::new("claude")
        .arg("-p")
        .arg("--output-format")
        .arg("json")
        .arg("--disallowedTools")
        .arg("Bash,Edit,Write,NotebookEdit")
        // 给嵌套会话打「自己人」标记:团子插件 hooks 凭此不写事件,
        // 否则大脑的每次说话都会回流成新事件,自激循环越说越起劲
        .env("TUANZI_BRAIN_CALL", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true) // 超时/异常路径 drop 即杀,不留孤儿进程
        .spawn()
        .map_err(|e| format!("spawn claude failed: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(prompt.as_bytes())
            .await
            .map_err(|e| format!("claude stdin write failed: {e}"))?;
        // stdin 落出作用域即关闭 → claude 读到 EOF 开始处理
    }
    let out = if timeout_ms == 0 {
        // 不限时:kill_on_drop 仍在(future 被弃/进程退出时收尸),只是不再主动 kill
        child
            .wait_with_output()
            .await
            .map_err(|e| format!("claude wait failed: {e}"))?
    } else {
        match tokio::time::timeout(Duration::from_millis(timeout_ms), child.wait_with_output())
            .await
        {
            Ok(res) => res.map_err(|e| format!("claude wait failed: {e}"))?,
            Err(_) => return Err("claude timeout".to_string()), // future 被弃 → kill_on_drop 收尸
        }
    };
    if !out.status.success() {
        return Err(format!("claude exit: {}", out.status));
    }
    let text = String::from_utf8_lossy(&out.stdout);
    if text.trim().is_empty() {
        return Err("claude empty output".to_string());
    }
    Ok(text.into_owned())
}

/// CLI 嗅探(REQ-004 自动上岗):与 run_claude_code 同一 PATH 上下文——
/// 探测与执行若各找各的,会出现「探到了跑不了/能跑却探不到」(nvm 下 GUI PATH 幽灵)。
/// 逐个跑 `--version`(5s 上限,探不到/超时/非零退出都算没有),返回 JSON:
/// {"claude":{"version":"x.y.z"}|null,"codex":{...}|null}。
/// codex 是一期占位:探测位保留,core 解析层暂不消费(执行层未实装)。
#[tauri::command]
async fn detect_clis() -> Result<String, String> {
    let claude = probe_cli("claude").await;
    let codex = probe_cli("codex").await;
    Ok(serde_json::json!({ "claude": claude, "codex": codex }).to_string())
}

/// 跑 `<name> --version` 取版本号;进程起不来/超时/非零退出/解析不到版本一律 None
async fn probe_cli(name: &str) -> Option<serde_json::Value> {
    use std::time::Duration;
    use tokio::process::Command;

    let out = tokio::time::timeout(
        Duration::from_secs(5),
        Command::new(name)
            .arg("--version")
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    if !out.status.success() {
        return None;
    }
    let version = parse_version(&String::from_utf8_lossy(&out.stdout))?;
    Some(serde_json::json!({ "version": version }))
}

/// 从 `--version` 输出里挑第一个「数字开头含小数点」的 token 当版本号:
/// claude 输出形如 `2.1.228 (Claude Code)`,codex 形如 `codex-cli 0.147.0`——位置不一,按形态找
fn parse_version(text: &str) -> Option<String> {
    text.split_whitespace()
        .find(|tok| tok.chars().next().is_some_and(|c| c.is_ascii_digit()) && tok.contains('.'))
        .map(|s| s.to_string())
}

/**
 * F6 快捷指令执行层:action 白名单枚举,webview 只能「点菜」不能自由发挥
 * (与 read_env 只放行 TUANZI_ 前缀同一收窄思路)。
 * 全部走参数数组(无 shell 拼接 → 无注入面);open_app 的目标虽来自 config 白名单,
 * Rust 侧仍做字符/长度卫生检查(纵深防御:config 也是文本文件)。
 * 仅 macOS 实现;其他平台明确报错,不静默装成功。
 */
#[cfg(target_os = "macos")]
#[tauri::command]
async fn run_shortcut(action: String, target: Option<String>) -> Result<String, String> {
    use tokio::process::Command;

    let (prog, args): (&str, Vec<String>) = match action.as_str() {
        // 锁屏:CGSession 已在 macOS 26 移除(实测 Darwin 25.6 无此文件)——
        // 降级为 pmset displaysleepnow(显示器睡眠;唤醒需密码 = 事实锁屏,系统设置里开着「唤醒需密码」的话)
        "lock_screen" => ("pmset", vec!["displaysleepnow".to_string()]),
        "open_system_settings" => (
            "open",
            vec!["-a".to_string(), "System Settings".to_string()],
        ),
        // 哄电脑睡觉(可恢复,电源键/点任意键唤醒);真关机/重启已下架:
        // macOS 协作式关机会被挂起的 App 卡死(病例 003),宠物没有干净的无 sudo 关机 API
        "sleep" => ("pmset", vec!["sleepnow".to_string()]),
        "open_app" => {
            let name = target
                .filter(|t| !t.trim().is_empty())
                .ok_or("open_app needs target")?;
            // 卫生检查:限长 + 禁控制字符(参数数组无注入面,防的是诡异名字污染日志/脚本)
            if name.chars().count() > 64 || name.chars().any(|c| c.is_control()) {
                return Err("bad app name".to_string());
            }
            ("open", vec!["-a".to_string(), name])
        }
        _ => return Err(format!("unknown shortcut: {action}")),
    };
    let out = Command::new(prog)
        .args(&args)
        .output()
        .await
        .map_err(|e| format!("spawn {prog} failed: {e}"))?;
    if !out.status.success() {
        return Err(format!("{prog} exit: {}", out.status));
    }
    Ok(String::new())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
async fn run_shortcut(action: String, target: Option<String>) -> Result<String, String> {
    let _ = (action, target);
    Err("shortcuts currently only on macOS".to_string())
}

/// 团子 shell(聊天窗跑腿):sh -c 执行用户确认过/豁免的命令。
/// 信任闸在 core(条条确认 / shellTrust 豁免 / 灭世黑名单),本层只做纵深:
/// 空命令与超长命令拒收;30s 超时强杀(病例 003:外部命令必须有上限);
/// stdout/stderr 各截 64KB 防超大输出打爆 IPC;返回 JSON {code, stdout, stderr}。
/// 灭世黑名单在 core(两端无法共享正则,webview 入口已拦;这里不再重复实现,防漂移)。
#[cfg(target_os = "macos")]
#[tauri::command]
async fn run_shell(command: String) -> Result<String, String> {
    use std::process::Stdio;
    use std::time::Duration;
    use tokio::process::Command;

    if command.trim().is_empty() || command.chars().count() > 500 {
        return Err("bad command".to_string());
    }
    let child = Command::new("sh")
        .arg("-c")
        .arg(&command)
        .current_dir(std::env::var("HOME").unwrap_or_else(|_| ".".to_string())) // 工作目录钉 $HOME
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true) // 超时路径 drop 即杀,不留孤儿
        .spawn()
        .map_err(|e| format!("spawn sh failed: {e}"))?;
    let out = match tokio::time::timeout(Duration::from_secs(30), child.wait_with_output()).await {
        Ok(res) => res.map_err(|e| format!("sh wait failed: {e}"))?,
        Err(_) => return Err("shell timeout (30s)".to_string()), // kill_on_drop 收尸
    };
    let code = out.status.code().unwrap_or(-1);
    Ok(serde_json::json!({
        "code": code,
        "stdout": clip_bytes(&out.stdout),
        "stderr": clip_bytes(&out.stderr),
    })
    .to_string())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
async fn run_shell(command: String) -> Result<String, String> {
    let _ = command;
    Err("shell currently only on macOS".to_string())
}

/** 本机 App 条目:name 用于 open -a / 展示,path 用于面板提示与去重排查 */
#[derive(Debug, Clone, serde::Serialize, PartialEq, Eq)]
struct InstalledApp {
    name: String,
    path: String,
}

/// 从给定目录收集顶层 `.app` 包(只读;坏目录/单项读不到都跳过,不挡面板)
fn collect_apps_from_dirs(dirs: &[std::path::PathBuf]) -> Vec<InstalledApp> {
    let mut apps = Vec::new();
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() || path.extension().is_none_or(|ext| ext != "app") {
                continue;
            }
            let Some(name) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            apps.push(InstalledApp {
                name: name.to_string(),
                path: path.display().to_string(),
            });
        }
    }
    apps.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then(a.path.cmp(&b.path))
    });
    apps
}

/// F6 本机 App 枚举:只扫标准应用目录,不需要额外权限;其他平台明确报错
#[cfg(target_os = "macos")]
#[tauri::command]
fn list_installed_apps() -> Result<Vec<InstalledApp>, String> {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    Ok(collect_apps_from_dirs(&[
        std::path::PathBuf::from("/Applications"),
        std::path::PathBuf::from("/System/Applications"),
        std::path::PathBuf::from(home).join("Applications"),
    ]))
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn list_installed_apps() -> Result<Vec<InstalledApp>, String> {
    Err("app list currently only on macOS".to_string())
}

/// 截断到 max 字节(保 UTF-8 边界,避免截出半个汉字),尾部加省略号
#[cfg(target_os = "macos")]
fn clip_bytes(bytes: &[u8]) -> String {
    const MAX: usize = 64 * 1024;
    let s = String::from_utf8_lossy(bytes);
    if s.len() <= MAX {
        return s.into_owned();
    }
    let mut end = MAX;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…(截断)", &s[..end])
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_env,
            run_claude_code,
            run_shortcut,
            run_shell,
            detect_clis,
            list_installed_apps,
            github_request,
            github_oauth_client_id,
            github_store_token,
            github_has_token,
            github_delete_token,
            github_open_device_page,
            read_backup_file,
            write_backup_file
        ])
        .setup(|app| {
            // macOS 后台代理形态:不收 Dock 图标、不进 ⌘Tab 切换器,桌面只留团子本体;
            // 退出入口不受影响——走团子右键菜单(前端 interactions.ts 的 quit 项)
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            // ActivationPolicy 仅 macOS 可用,其余平台显式吞掉未使用告警
            #[cfg(not(target_os = "macos"))]
            let _ = app;
            // 桌面端心跳:插件侧(hook/MCP)凭 desktop.json、PID 与进程身份探测「团子是否在桌上」
            let now_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            // 心跳写不进不挡启动(唤醒探测退化为「没在跑」,下次会话拉起自愈)
            let _ = write_heartbeat(&tuanzi_dir(), std::process::id(), now_ms);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tuanzi")
        // 主窗承载全部状态与事件循环:它消失后即使隐藏子窗还在,也必须退出整个应用,
        // 否则插件只看 PID 会把孤儿进程误判为「团子仍在桌上」。正常 Exit 统一删心跳。
        .run(|app, event| match event {
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::CloseRequested { api, .. },
                ..
            } if label == "main" => {
                // 阻止默认销毁再走 Tauri 正常退出,避免 CloseRequested/Destroyed 重复请求退出。
                api.prevent_close();
                app.exit(0);
            }
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::Destroyed,
                ..
            } if label == "main" => {
                app.exit(0);
            }
            tauri::RunEvent::Exit => {
                remove_heartbeat(&tuanzi_dir());
            }
            _ => {}
        });
}

/// 团子状态目录:TUANZI_HOME 环境变量优先(测试隔离用),否则 ~/.tuanzi
fn tuanzi_dir() -> std::path::PathBuf {
    if let Ok(dir) = std::env::var("TUANZI_HOME") {
        if !dir.is_empty() {
            return std::path::PathBuf::from(dir);
        }
    }
    std::path::PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".to_string()))
        .join(".tuanzi")
}

/// 写桌面端心跳 {pid, startedAt} 到 <dir>/desktop.json(desktop 是该文件唯一写者,红线)
fn write_heartbeat(dir: &std::path::Path, pid: u32, now_ms: u64) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let body = serde_json::json!({ "pid": pid, "startedAt": now_ms });
    std::fs::write(dir.join("desktop.json"), body.to_string())
}

/// 删桌面端心跳;文件不存在(崩溃残留已清理/重复退出)静默跳过
fn remove_heartbeat(dir: &std::path::Path) {
    let _ = std::fs::remove_file(dir.join("desktop.json"));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    /// 每个测试一个独立临时目录(进程 id + 测试名),互不干扰
    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("tuanzi-heartbeat-{}-{}", std::process::id(), tag));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn write_heartbeat_writes_pid_and_started_at() {
        let dir = temp_dir("write");
        write_heartbeat(&dir, 4242, 1_758_000_000_000).unwrap();
        let text = fs::read_to_string(dir.join("desktop.json")).unwrap();
        let v: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["pid"], 4242);
        assert_eq!(v["startedAt"], 1_758_000_000_000u64);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_heartbeat_creates_missing_dir() {
        let dir = temp_dir("mkdir").join("nested");
        write_heartbeat(&dir, 1, 0).unwrap();
        assert!(dir.join("desktop.json").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn remove_heartbeat_deletes_file_and_is_idempotent() {
        let dir = temp_dir("remove");
        write_heartbeat(&dir, 1, 0).unwrap();
        remove_heartbeat(&dir);
        assert!(!dir.join("desktop.json").exists());
        // 再删一次(崩溃残留/重复退出)不许炸
        remove_heartbeat(&dir);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn collect_apps_from_dirs_finds_apps_sorted_and_skips_junk() {
        let dir_a = temp_dir("apps-a");
        let dir_b = temp_dir("apps-b");
        fs::create_dir_all(dir_a.join("WeChat.app")).unwrap();
        fs::create_dir_all(dir_a.join("Notes.txt")).unwrap(); // 普通文件不收
        fs::create_dir_all(dir_a.join(".Hidden.app")).unwrap(); // 隐藏项不收
        fs::create_dir_all(dir_b.join("Safari.app")).unwrap();

        let apps = collect_apps_from_dirs(&[dir_a.clone(), dir_b.clone()]);
        assert_eq!(
            apps.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(),
            ["Safari", "WeChat"]
        );
        assert!(apps.iter().all(|a| a.path.ends_with(".app")));

        let _ = fs::remove_dir_all(dir_a);
        let _ = fs::remove_dir_all(dir_b);
    }

    #[test]
    fn parse_version_picks_first_numeric_dotted_token() {
        // claude 与 codex 的真实输出形态(版本号位置不一,按形态找)
        assert_eq!(parse_version("2.1.228 (Claude Code)").unwrap(), "2.1.228");
        assert_eq!(parse_version("codex-cli 0.147.0").unwrap(), "0.147.0");
        assert_eq!(parse_version("v1.2 build").unwrap_or_default(), "");
        assert!(parse_version("no version here").is_none());
        assert!(parse_version("").is_none());
    }
}
