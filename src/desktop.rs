use crate::{Store, request};
use anyhow::Result;
use serde_json::{Value as V, json};
use tao::{
    dpi::LogicalSize,
    event::{Event, StartCause, WindowEvent},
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
#[derive(Clone, Copy)]
enum TrayAction {
    Show,
    Projects,
    Mcp,
    Hide,
    Quit,
}
impl TrayAction {
    fn menu_id(self) -> &'static str {
        match self {
            Self::Show => "tray.show",
            Self::Projects => "tray.projects",
            Self::Mcp => "tray.mcp",
            Self::Hide => "tray.hide",
            Self::Quit => "tray.quit",
        }
    }

    fn from_menu_id(id: &str) -> Option<Self> {
        [
            Self::Show,
            Self::Projects,
            Self::Mcp,
            Self::Hide,
            Self::Quit,
        ]
        .into_iter()
        .find(|action| action.menu_id() == id)
    }
}
fn tray_icon(name: &str) -> Result<tray_icon::TrayIcon> {
    use muda::{Menu, MenuItem, PredefinedMenuItem};
    use resvg::{tiny_skia, usvg};
    use tray_icon::{Icon, TrayIconBuilder};

    let menu = Menu::new();
    for (action, label) in [
        (TrayAction::Show, "Показать окно"),
        (TrayAction::Projects, "Все проекты"),
        (TrayAction::Mcp, "Подключение MCP"),
        (TrayAction::Hide, "Скрыть окно"),
        (TrayAction::Quit, "Завершить Forma"),
    ] {
        if matches!(action, TrayAction::Hide) {
            menu.append(&PredefinedMenuItem::separator())?;
        }
        menu.append(&MenuItem::with_id(action.menu_id(), label, true, None))?;
    }

    let size = if cfg!(target_os = "macos") { 18 } else { 32 };
    let tree = usvg::Tree::from_str(
        include_str!("../ui/forma.svg"),
        &usvg::Options::default(),
        &usvg::Resolvers::default(),
    )?;
    let scale = size as f32 / tree.size().width();
    let mut image = tiny_skia::Pixmap::new(size, size).expect("fixed tray icon size");
    resvg::render(
        &tree,
        tiny_skia::Transform::from_scale(scale, scale),
        &mut image.as_mut(),
    );
    let rgba = image
        .pixels()
        .iter()
        .flat_map(|pixel| {
            let color = pixel.demultiply();
            [color.red(), color.green(), color.blue(), color.alpha()]
        })
        .collect();
    let icon = Icon::from_rgba(rgba, size, size)?;
    let builder = TrayIconBuilder::new()
        .with_tooltip(name)
        .with_menu(Box::new(menu));
    #[cfg(target_os = "macos")]
    let builder = builder.with_icon_templated(icon);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.with_icon(icon);
    Ok(builder.build()?)
}
enum EventMsg {
    Request(String),
    Reply(u64, String),
    Refresh(String),
    Tray(TrayAction),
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
        )
        .replace(
            "/*ANIMATION*/",
            &asset("animation.js", include_str!("../ui/animation.js")),
        )
        .replace(
            "/*ANIMATIONCSS*/",
            &asset("animation.css", include_str!("../ui/animation.css")),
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
                    "animation.js",
                    "animation.css",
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
    let name = if dev { "Forma Dev" } else { "Forma" };
    let builder = WindowBuilder::new()
        .with_title(name)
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
    let tray_events = events.create_proxy();
    muda::MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |event: muda::MenuEvent| {
        if let Some(action) = TrayAction::from_menu_id(event.id().as_ref()) {
            let _ = tray_events.send_event(EventMsg::Tray(action));
        }
    })));
    let mut tray = None;
    const SAVE_AND_QUIT: &str = "window.prepareClose ? window.prepareClose() : window.ipc.postMessage(JSON.stringify({action:'shutdown'}))";
    events.run(move |e, _, flow| {
        *flow = ControlFlow::Wait;
        let show_window = || {
            win.set_visible(true);
            win.set_minimized(false);
            win.set_focus();
        };
        match e {
            Event::NewEvents(StartCause::Init) if tray.is_none() => {
                match tray_icon(name) {
                    Ok(icon) => tray = Some(icon),
                    Err(error) => eprintln!("Forma tray: {error:#}"),
                }
            }
            Event::Reopen { has_visible_windows: false, .. } => show_window(),
            Event::UserEvent(EventMsg::Tray(action)) => match action {
                TrayAction::Show => show_window(),
                TrayAction::Projects | TrayAction::Mcp => {
                    show_window();
                    let command = if matches!(action, TrayAction::Projects) { "allProjects" } else { "mcp" };
                    let _ = web.evaluate_script(&format!("if (typeof runCommand === 'function') runCommand({});", json!(command)));
                }
                TrayAction::Hide => win.set_visible(false),
                TrayAction::Quit => { let _ = web.evaluate_script(SAVE_AND_QUIT); }
            },
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                let _ = web.evaluate_script(SAVE_AND_QUIT);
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
                if q["action"] == "mcp_check" {
                    let sender = replies.clone();
                    std::thread::spawn(move || {
                        let seq = q["seq"].as_u64().unwrap_or_default();
                        let reply = match crate::mcp::check(q["file"].as_str()) {
                            Ok(data) => json!({"data":data}),
                            Err(error) => json!({"error":format!("{error:#}")}),
                        };
                        let _ = sender.send_event(EventMsg::Reply(seq, reply.to_string()));
                    });
                    return;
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
