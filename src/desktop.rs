use crate::{Store, request};
use anyhow::Result;
use serde_json::{Value as V, json};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
use wry::WebViewBuilder;

#[cfg(target_os = "macos")]
fn menu() -> Result<muda::Menu> {
    use muda::{Menu, PredefinedMenuItem as Item, Submenu};
    let menu = Menu::new();
    menu.append(&Submenu::with_items(
        "Forma",
        true,
        &[
            &Item::about(Some("О программе Forma"), None),
            &Item::separator(),
            &Item::hide(Some("Скрыть Forma")),
            &Item::quit(Some("Завершить Forma")),
        ],
    )?)?;
    menu.append(&Submenu::with_items(
        "Правка",
        true,
        &[
            &Item::cut(Some("Вырезать")),
            &Item::copy(Some("Скопировать")),
            &Item::paste(Some("Вставить")),
            &Item::select_all(Some("Выбрать всё")),
        ],
    )?)?;
    menu.append(&Submenu::with_items(
        "Окно",
        true,
        &[&Item::minimize(Some("Свернуть"))],
    )?)?;
    menu.init_for_nsapp();
    Ok(menu)
}
enum EventMsg {
    Request(String),
    Reply(u64, String),
    Refresh(String),
    Shutdown,
}
fn page_html(dev: bool, live_assets: bool) -> String {
    let asset = |file: &str, embedded: &str| {
        if live_assets {
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("ui")
                .join(file);
            if let Ok(v) = std::fs::read_to_string(path) {
                return v;
            }
        }
        embedded.to_string()
    };
    let html = asset("index.html", include_str!("../ui/index.html"))
        .replace(
            "/*FONTS*/",
            &asset("fonts.css", include_str!("../ui/fonts.css")),
        )
        .replace(
            "/*STYLES*/",
            &asset("style.css", include_str!("../ui/style.css")),
        )
        .replace(
            "/*LIBCSS*/",
            &asset("library.css", include_str!("../ui/library.css")),
        )
        .replace(
            "<!--ICONS-->",
            &asset("icons.svg", include_str!("../ui/icons.svg")),
        )
        .replace(
            "/*EDITOR*/",
            &asset("editor.js", include_str!("../ui/editor.js")),
        )
        .replace(
            "/*LIBRARY*/",
            &asset("library.js", include_str!("../ui/library.js")),
        );
    if dev {
        html.replace("<body>", "<body class=\"dev\">")
    } else {
        html
    }
}
pub fn start(mut db: Store) -> Result<()> {
    let events = EventLoopBuilder::<EventMsg>::with_user_event().build();
    let proxy = events.create_proxy();
    let replies = events.create_proxy();
    let (requests, receiver) = std::sync::mpsc::channel::<V>();
    let worker_replies = replies.clone();
    std::thread::spawn(move || {
        let mut last_backup = std::time::Instant::now();
        loop {
            let incoming = receiver.recv_timeout(std::time::Duration::from_secs(60));
            match incoming {
                Ok(q) => {
                    if q["action"] == "shutdown" {
                        let _ = worker_replies.send_event(EventMsg::Shutdown);
                        break;
                    }
                    let seq = q["seq"].as_u64().unwrap_or_default();
                    let reply = match request(&mut db, &q) {
                        Ok(data) => json!({"data":data}),
                        Err(error) => json!({"error":error.to_string()}),
                    };
                    if worker_replies
                        .send_event(EventMsg::Reply(seq, reply.to_string()))
                        .is_err()
                    {
                        break;
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            }
            if last_backup.elapsed() >= std::time::Duration::from_secs(3600) {
                if let Err(error) = crate::backup::create(&db.0, true) {
                    eprintln!("Forma backup: {error:#}");
                }
                last_backup = std::time::Instant::now();
            }
        }
    });
    let dev = cfg!(feature = "live")
        && (std::env::args().any(|a| a == "--dev")
            || std::env::current_exe()
                .ok()
                .and_then(|p| p.file_stem().map(|s| s == "forma-dev"))
                .unwrap_or_default());
    let html = page_html(dev, false);
    let mut pending_html = None;
    if dev {
        let embedded = html.clone();
        let watch = events.create_proxy();
        std::thread::spawn(move || {
            let last = || {
                [
                    "index.html",
                    "style.css",
                    "library.css",
                    "editor.js",
                    "icons.svg",
                    "library.js",
                    "fonts.css",
                ]
                .map(|file| {
                    std::fs::metadata(
                        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                            .join("ui")
                            .join(file),
                    )
                    .and_then(|m| m.modified())
                    .ok()
                })
            };
            let mut stamp = last();
            // The first read may wait for OS file access. Never block WebKit startup.
            std::thread::sleep(std::time::Duration::from_millis(650));
            let current = page_html(true, true);
            if current != embedded && watch.send_event(EventMsg::Refresh(current)).is_err() {
                return;
            }
            loop {
                std::thread::sleep(std::time::Duration::from_millis(450));
                let next = last();
                if next != stamp {
                    std::thread::sleep(std::time::Duration::from_millis(220));
                    stamp = last();
                    if watch
                        .send_event(EventMsg::Refresh(page_html(true, true)))
                        .is_err()
                    {
                        break;
                    }
                }
            }
        });
    }
    let builder = WindowBuilder::new()
        .with_title(if dev { "Forma Dev" } else { "Forma" })
        .with_inner_size(LogicalSize::new(1360., 844.))
        .with_min_inner_size(LogicalSize::new(930., 600.));
    #[cfg(target_os = "macos")]
    let builder = {
        use tao::platform::macos::WindowBuilderExtMacOS;
        builder
            .with_titlebar_transparent(true)
            .with_title_hidden(true)
            .with_fullsize_content_view(true)
            .with_traffic_light_inset(tao::dpi::LogicalPosition::new(16., 21.))
    };
    let win = builder.build(&events)?;
    #[cfg(target_os = "macos")]
    let _menu = menu()?;
    let builder = WebViewBuilder::new()
        .with_html(html)
        .with_navigation_handler(|url| url == "about:blank" || url.starts_with("data:text/html;"))
        .with_ipc_handler(move |req| {
            let _ = proxy.send_event(EventMsg::Request(req.into_body()));
        });
    #[cfg(not(target_os = "linux"))]
    let web = builder.build(&win)?;
    #[cfg(target_os = "linux")]
    let web = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        builder.build_gtk(win.default_vbox().unwrap())?
    };
    events.run(move |e, _, flow| {
        *flow = ControlFlow::Wait;
        match e {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                let _ = web.evaluate_script("window.prepareClose ? window.prepareClose() : window.ipc.postMessage(JSON.stringify({action:'shutdown'}))");
            },
            Event::UserEvent(EventMsg::Shutdown) => *flow = ControlFlow::Exit,
            Event::WindowEvent {event: WindowEvent::ThemeChanged(theme), ..} => {
                let dark=theme==tao::window::Theme::Dark;
                let _=web.evaluate_script(&format!("window.systemAppearanceChanged?.({dark})"));
            },
            Event::UserEvent(EventMsg::Refresh(next)) => {
                pending_html=Some(next);
                let _=web.evaluate_script("window.devRefresh ? window.devRefresh() : window.ipc.postMessage(JSON.stringify({action:'refresh'}))");
            },
            Event::UserEvent(EventMsg::Reply(seq,reply))=>{
                let _=web.evaluate_script(&format!("window.receive({seq},JSON.parse({}))",json!(reply)));
            },
            Event::UserEvent(EventMsg::Request(body)) => {
                let Ok(q) = serde_json::from_str::<V>(&body) else {
                    return;
                };
                if q["action"]=="appearance" {
                    use tao::window::Theme;
                    let theme=match q["theme"].as_str() {Some("dark")=>Some(Theme::Dark),Some("light")=>Some(Theme::Light),_=>None};
                    win.set_theme(theme);
                    let seq=q["seq"].as_u64().unwrap_or_default();
                    let dark=win.theme()==Theme::Dark;
                    let _=web.evaluate_script(&format!("window.receive({seq},{{data:{{dark:{dark}}}}})"));
                    return;
                }
                if dev && q["action"]=="refresh"{
                    if let Some(next)=pending_html.take(){
                        let _=web.load_html(&next.replace(r#"<body class="dev">"#,r#"<body class="dev" data-reloaded>"#));
                    }
                    return
                }
                if q["action"]=="convert"{
                    let sender=replies.clone();
                    std::thread::spawn(move||{
                        let seq=q["seq"].as_u64().unwrap_or_default();
                        let result=std::panic::catch_unwind(||crate::convert_preview(&q));
                        let reply=match result{
                            Ok(Ok(v))=>json!({"data":v}),
                            Ok(Err(e))=>json!({"error":format!("{e:#}")}),
                            Err(_)=>json!({"error":"Файл повреждён или его версия пока не поддерживается"})
                        };
                        let _=sender.send_event(EventMsg::Reply(seq,reply.to_string()));
                    });
                    return
                }
                if q["action"] == "drag" {
                    let _ = win.drag_window();
                    return;
                }
                if q["action"] == "maximize" {
                    win.set_maximized(!win.is_maximized());
                    return;
                }
                let _ = requests.send(q);
            }
            _ => {}
        }
    })
}
