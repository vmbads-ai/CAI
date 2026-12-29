// WS928: vo app CAI tach khoi trinh duyet (Tauri 2, Linux truoc).
// Vo nay chi lam 4 viec: mo cua so rieng, giu bieu tuong khay, dam bao
// monitor CAI tren chinh may nay dang chay (chua chay thi khoi dong,
// da chay thi dung lai, khong chay trung), va cap quyen micro hep cho
// dung trang CAI tren may nay. Loi CAI hien tai van la runtime duy
// nhat; giao dien tai tu monitor 127.0.0.1, khong trang ngoai nao
// duoc nap vao cua so, khong IPC cho trang web (capabilities rong).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const DEFAULT_PORT: u16 = 49380;

fn monitor_port() -> u16 {
    std::env::var("CAI_MONITOR_PORT")
        .ok()
        .and_then(|v| v.parse::<u16>().ok())
        .filter(|p| *p > 0)
        .unwrap_or(DEFAULT_PORT)
}

fn is_loopback_http(url: &tauri::Url) -> bool {
    url.scheme() == "http"
        && matches!(url.host_str(), Some("127.0.0.1") | Some("localhost") | Some("[::1]"))
}

// Dia chi mo mac dinh la trang bat dau cua monitor tren may nay.
// CAI_SHELL_URL chi de kiem thu, va chi nhan dia chi tren may nay.
fn start_url(port: u16) -> tauri::Url {
    if let Ok(raw) = std::env::var("CAI_SHELL_URL") {
        if let Ok(url) = raw.parse::<tauri::Url>() {
            if is_loopback_http(&url) {
                return url;
            }
        }
    }
    format!("http://127.0.0.1:{port}/bat-dau")
        .parse()
        .expect("monitor url hop le")
}

fn has_monitor_boot(dir: &Path) -> bool {
    dir.join("tools/cai-monitor/cai-monitor-boot.mjs").is_file()
}

// Tim thu muc chuong trinh CAI: bien moi truong, roi di nguoc tu file
// chay (ban trong repo / AppImage giai nen), roi thu muc quen thuoc.
fn cai_root() -> Option<PathBuf> {
    if let Ok(raw) = std::env::var("CAI_ROOT") {
        let dir = PathBuf::from(raw);
        if has_monitor_boot(&dir) {
            return Some(dir);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent().map(Path::to_path_buf);
        for _ in 0..8 {
            match dir {
                Some(ref d) if has_monitor_boot(d) => return Some(d.clone()),
                Some(d) => dir = d.parent().map(Path::to_path_buf),
                None => break,
            }
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        for name in ["linux-setup", "cai-system", "CAI"] {
            let dir = PathBuf::from(&home).join(name);
            if has_monitor_boot(&dir) {
                return Some(dir);
            }
        }
    }
    None
}

fn monitor_up(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

// Monitor chua chay thi khoi dong nen roi cho san sang; da chay thi
// dung lai. Khong bao gio chay trung, khong dung du lieu nguoi dung.
fn ensure_monitor(port: u16) -> bool {
    if monitor_up(port) {
        return true;
    }
    let Some(root) = cai_root() else {
        return false;
    };
    let boot = root.join("tools/cai-monitor/cai-monitor-boot.mjs");
    let node = std::env::var("CAI_NODE").unwrap_or_else(|_| "node".to_string());
    let mut cmd = Command::new(node);
    cmd.args(["--jitless", "--expose-gc", "--max-old-space-size=64", "--max-semi-space-size=2", "--optimize-for-size"]).arg(&boot)
        .env("CAI_ROOT", &root)
        .env("CAI_MONITOR_PORT", port.to_string())
        .env("MALLOC_ARENA_MAX", std::env::var("MALLOC_ARENA_MAX").unwrap_or_else(|_| "1".to_string()))
        .env("MALLOC_TRIM_THRESHOLD_", std::env::var("MALLOC_TRIM_THRESHOLD_").unwrap_or_else(|_| "65536".to_string()))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    if cmd.spawn().is_err() {
        return false;
    }
    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        if monitor_up(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    false
}

fn show_main(app: &tauri::AppHandle) {
    ensure_monitor(monitor_port());
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

// Quyen micro hep: chi trang CAI tren may nay, chi tieng (khong
// camera, khong chia se man hinh). WebKitGTK hoi qua tin hieu
// permission-request; khong tra loi thi getUserMedia bi tu choi.
#[cfg(target_os = "linux")]
fn wire_linux_media(window: &tauri::WebviewWindow) {
    use webkit2gtk::glib::object::Cast;
    use webkit2gtk::{
        PermissionRequestExt, SettingsExt, UserMediaPermissionRequest,
        UserMediaPermissionRequestExt, WebViewExt,
    };
    let _ = window.with_webview(|platform| {
        let webview = platform.inner();
        if let Some(settings) = webview.settings() {
            settings.set_enable_media_stream(true);
            settings.set_enable_mediasource(true);
        }
        webview.connect_permission_request(|webview, request| {
            let uri = webview.uri().unwrap_or_default();
            let loopback = uri.starts_with("http://127.0.0.1:")
                || uri.starts_with("http://localhost:")
                || uri.starts_with("http://[::1]:");
            let audio_only = request
                .downcast_ref::<UserMediaPermissionRequest>()
                .map(|media| {
                    media.is_for_audio_device()
                        && !media.is_for_video_device()
                })
                .unwrap_or(false);
            if loopback && audio_only {
                request.allow();
            } else {
                request.deny();
            }
            true
        });
    });
}

// Khay he thong qua StatusNotifierItem (ksni, D-Bus thuan): khong can
// thu vien appindicator cua he thong (may Owner khong co, ban khay cua
// Tauri se sap o do). Loi khay khong bao gio lam sap cua so CAI.
#[cfg(target_os = "linux")]
struct CaiTray {
    app: tauri::AppHandle,
}

#[cfg(target_os = "linux")]
impl ksni::Tray for CaiTray {
    fn id(&self) -> String {
        "cai".into()
    }
    fn title(&self) -> String {
        "CAI".into()
    }
    fn icon_name(&self) -> String {
        "cai".into()
    }
    fn icon_pixmap(&self) -> Vec<ksni::Icon> {
        use image::GenericImageView;
        static ICON: std::sync::OnceLock<Option<ksni::Icon>> = std::sync::OnceLock::new();
        let icon = ICON.get_or_init(|| {
            let img = image::load_from_memory_with_format(
                include_bytes!("../icons/icon.png"),
                image::ImageFormat::Png,
            )
            .ok()?;
            let (width, height) = img.dimensions();
            let mut data = img.into_rgba8().into_vec();
            for pixel in data.chunks_exact_mut(4) {
                pixel.rotate_right(1); // rgba -> argb
            }
            Some(ksni::Icon {
                width: width as i32,
                height: height as i32,
                data,
            })
        });
        icon.clone().into_iter().collect()
    }
    fn activate(&mut self, _x: i32, _y: i32, _token: Option<String>) {
        show_main(&self.app);
    }
    fn menu(&self) -> Vec<ksni::MenuItem<Self>> {
        use ksni::menu::*;
        vec![
            StandardItem {
                label: "Mở CAI".into(),
                activate: Box::new(|tray: &mut Self, _| show_main(&tray.app)),
                ..Default::default()
            }
            .into(),
            MenuItem::Separator,
            StandardItem {
                label: "Thoát hẳn CAI".into(),
                icon_name: "application-exit".into(),
                activate: Box::new(|tray: &mut Self, _| tray.app.exit(0)),
                ..Default::default()
            }
            .into(),
        ]
    }
}

fn main() {
    let port = monitor_port();
    tauri::Builder::default()
        // Bam bieu tuong lan hai thi hien lai cua so cu, khong mo trung.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            show_main(app);
        }))
        .setup(move |app| {
            ensure_monitor(port);
            let url = start_url(port);
            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("CAI");
            // Logo CAI gan thang vao cua so de dock/thanh tac vu thay dung
            // bieu tuong, khong phu thuoc cache icon cua he thong.
            if let Ok(icon) = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png")) {
                builder = builder.icon(icon).expect("logo CAI nhung trong app hop le");
            }
            let window = builder
                .inner_size(1180.0, 820.0)
                .min_inner_size(720.0, 520.0)
                .on_navigation(|url| {
                    if is_loopback_http(url) || url.scheme() == "about" {
                        true
                    } else {
                        // Lien ket ngoai mo bang trinh duyet mac dinh,
                        // khong nap vao cua so CAI.
                        if matches!(url.scheme(), "http" | "https") {
                            let _ = Command::new("xdg-open")
                                .arg(url.as_str())
                                .stdin(Stdio::null())
                                .stdout(Stdio::null())
                                .stderr(Stdio::null())
                                .spawn();
                        }
                        false
                    }
                })
                .build()?;
            #[cfg(target_os = "linux")]
            wire_linux_media(&window);

            // Khay he thong: mo lai / thoat han, doan duoc nhu Sunny chot.
            // Loi khay chi ghi log, cua so CAI van mo binh thuong.
            #[cfg(target_os = "linux")]
            {
                use ksni::blocking::TrayMethods;
                let tray = CaiTray { app: app.handle().clone() };
                match tray.spawn() {
                    Ok(handle) => {
                        // Giu khay song suot doi app.
                        std::mem::forget(handle);
                    }
                    Err(err) => eprintln!("CAI: khay chua hien duoc ({err}), van dung cua so CAI binh thuong."),
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Dong cua so la thu xuong khay, CAI van chay nen.
            // Thoat han bang muc Thoat trong khay.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("CAI shell khong khoi dong duoc");
}
