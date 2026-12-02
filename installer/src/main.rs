#![windows_subsystem = "windows"]

mod install;
mod payload;
mod render;
mod system;

use std::num::NonZeroU32;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::rc::Rc;

use install::Options;
use payload::Payload;
use render::{Assets, View};
use tiny_skia::Pixmap;
use winit::application::ApplicationHandler;
use winit::dpi::{LogicalSize, PhysicalPosition};
use winit::event::{ElementState, MouseButton, WindowEvent};
use winit::event_loop::{ActiveEventLoop, EventLoop, EventLoopProxy};
use winit::keyboard::{Key, NamedKey};
use winit::platform::windows::{CornerPreference, WindowAttributesExtWindows};
use winit::raw_window_handle::{HasWindowHandle, RawWindowHandle};
use winit::window::{CursorIcon, Icon, Window, WindowId};

const DETACHED: u32 = 0x0000_0008;
const NO_WINDOW: u32 = 0x0800_0000;

struct Strings {
    tagline: &'static str,
    install: &'static str,
    update: &'static str,
    close_install: &'static str,
    app_open: &'static str,
    installing: &'static str,
    installed: &'static str,
    start: &'static str,
    failed: &'static str,
    retry: &'static str,
    remove_question: &'static str,
    remove: &'static str,
    keep_data: &'static str,
    removing: &'static str,
    removed: &'static str,
    farewell: &'static str,
    close: &'static str,
}

const DE: Strings = Strings {
    tagline: "Der Browser ohne Ballast.",
    install: "Installieren",
    update: "Aktualisieren",
    close_install: "Schließen und installieren",
    app_open: "Aurum ist geöffnet und wird dafür kurz geschlossen.",
    installing: "Wird installiert",
    installed: "Aurum ist installiert.",
    start: "Aurum starten",
    failed: "Installation fehlgeschlagen",
    retry: "Erneut versuchen",
    remove_question: "Aurum von diesem Computer entfernen?",
    remove: "Entfernen",
    keep_data: "Lesezeichen, Passwörter und Einstellungen bleiben erhalten.",
    removing: "Wird entfernt",
    removed: "Aurum wurde entfernt.",
    farewell: "Bis bald.",
    close: "Schließen",
};

const EN: Strings = Strings {
    tagline: "The browser without the clutter.",
    install: "Install",
    update: "Update",
    close_install: "Close and install",
    app_open: "Aurum is open and will be closed for a moment.",
    installing: "Installing",
    installed: "Aurum is installed.",
    start: "Start Aurum",
    failed: "Installation failed",
    retry: "Try again",
    remove_question: "Remove Aurum from this computer?",
    remove: "Remove",
    keep_data: "Bookmarks, passwords and settings are kept.",
    removing: "Removing",
    removed: "Aurum has been removed.",
    farewell: "See you soon.",
    close: "Close",
};

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Install,
    Uninstall,
}

enum Phase {
    Ready,
    Open,
    Working(f32),
    Done,
    Failed(String),
}

enum Event {
    Progress(f32),
    Finished(Result<(), String>),
}

struct App {
    mode: Mode,
    phase: Phase,
    exe: PathBuf,
    payload: Option<Payload>,
    dir: PathBuf,
    system: bool,
    updating: bool,
    strings: &'static Strings,
    assets: Assets,
    proxy: EventLoopProxy<Event>,
    window: Option<Rc<Window>>,
    surface: Option<softbuffer::Surface<Rc<Window>, Rc<Window>>>,
    base: Option<(f32, &'static str, Pixmap)>,
    cursor: (f32, f32),
    hover_button: bool,
    hover_close: bool,
    shown: bool,
    temp_copy: bool,
}

impl App {
    fn scale(&self) -> f32 {
        self.window.as_ref().map(|w| w.scale_factor() as f32).unwrap_or(1.0)
    }

    fn label(&self) -> Option<&'static str> {
        let s = self.strings;
        match (&self.phase, self.mode) {
            (Phase::Working(_), _) => None,
            (Phase::Ready, Mode::Install) => Some(if self.updating { s.update } else { s.install }),
            (Phase::Open, Mode::Install) => Some(s.close_install),
            (Phase::Done, Mode::Install) => Some(s.start),
            (Phase::Ready | Phase::Open, Mode::Uninstall) => Some(s.remove),
            (Phase::Done, Mode::Uninstall) => Some(s.close),
            (Phase::Failed(_), _) => Some(s.retry),
        }
    }

    fn meta(&self) -> (String, bool) {
        let s = self.strings;
        match (&self.phase, self.mode) {
            (Phase::Ready, Mode::Install) => (format!("Version {}", system::VERSION), false),
            (Phase::Open, _) => (s.app_open.to_string(), true),
            (Phase::Working(p), Mode::Install) => (format!("{} {} %", s.installing, (p * 100.0).round() as u32), false),
            (Phase::Working(p), Mode::Uninstall) => (format!("{} {} %", s.removing, (p * 100.0).round() as u32), false),
            (Phase::Done, Mode::Install) => (s.installed.to_string(), false),
            (Phase::Ready, Mode::Uninstall) => (s.keep_data.to_string(), false),
            (Phase::Done, Mode::Uninstall) => (s.removed.to_string(), false),
            (Phase::Failed(error), _) => (format!("{}: {}", s.failed, error), true),
        }
    }

    fn tagline(&self) -> &'static str {
        match (self.mode, &self.phase) {
            (Mode::Install, _) => self.strings.tagline,
            (Mode::Uninstall, Phase::Done) => self.strings.farewell,
            (Mode::Uninstall, _) => self.strings.remove_question,
        }
    }

    fn busy(&self) -> bool {
        matches!(self.phase, Phase::Working(_))
    }

    fn inside(&self, rect: (f32, f32, f32, f32)) -> bool {
        let (x, y) = self.cursor;
        x >= rect.0 && x <= rect.0 + rect.2 && y >= rect.1 && y <= rect.1 + rect.3
    }

    fn refresh_hover(&mut self) {
        let button = self.label().map(|label| render::button_rect(&self.assets, label));
        let hover_button = button.is_some_and(|rect| self.inside(rect));
        let hover_close = !self.busy() && self.inside(render::close_rect());
        if hover_button != self.hover_button || hover_close != self.hover_close {
            self.hover_button = hover_button;
            self.hover_close = hover_close;
            if let Some(window) = &self.window {
                window.set_cursor(if hover_button || hover_close { CursorIcon::Pointer } else { CursorIcon::Default });
                window.request_redraw();
            }
        }
    }

    fn start_work(&mut self) {
        self.phase = Phase::Working(0.0);
        let proxy = self.proxy.clone();
        let mode = self.mode;
        let exe = self.exe.clone();
        let dir = self.dir.clone();
        let system = self.system;
        let payload = self.payload.as_ref().map(|p| Payload { stub_len: p.stub_len, payload_len: p.payload_len, total: p.total });
        std::thread::spawn(move || {
            let result = work(mode, &exe, payload.as_ref(), &dir, system, |value| {
                let _ = proxy.send_event(Event::Progress(value));
            });
            let _ = proxy.send_event(Event::Finished(result));
        });
        if let Some(window) = &self.window {
            window.request_redraw();
        }
    }

    fn act(&mut self, event_loop: &ActiveEventLoop) {
        match self.phase {
            Phase::Working(_) => {}
            Phase::Done => {
                if self.mode == Mode::Install {
                    let _ = Command::new(self.dir.join(system::APP_EXE)).current_dir(&self.dir).creation_flags(DETACHED).spawn();
                }
                event_loop.exit();
            }
            _ => self.start_work(),
        }
        self.refresh_hover();
    }

    fn draw(&mut self) {
        let Some(window) = self.window.clone() else { return };
        let scale = self.scale();
        let tagline = self.tagline();
        if self.base.as_ref().map(|(s, t, _)| (*s, *t)) != Some((scale, tagline)) {
            self.base = Some((scale, tagline, render::base(&self.assets, scale, tagline)));
        }
        let (meta, warn) = self.meta();
        let progress = if let Phase::Working(p) = self.phase { Some(p) } else { None };
        let view = View {
            button: self.label(),
            button_hover: self.hover_button,
            progress,
            meta: &meta,
            meta_warn: warn,
            close_hover: self.hover_close,
            close_enabled: !self.busy(),
        };
        let Some((_, _, base)) = &self.base else { return };
        let frame = render::frame(base, &self.assets, scale, &view);
        let Some(surface) = self.surface.as_mut() else { return };
        let size = window.inner_size();
        let (Some(w), Some(h)) = (NonZeroU32::new(size.width), NonZeroU32::new(size.height)) else { return };
        if surface.resize(w, h).is_err() {
            return;
        }
        let Ok(mut buffer) = surface.buffer_mut() else { return };
        let fw = frame.width() as usize;
        let fh = frame.height() as usize;
        let data = frame.data();
        for y in 0..size.height as usize {
            let sy = y.min(fh - 1);
            for x in 0..size.width as usize {
                let sx = x.min(fw - 1);
                let i = (sy * fw + sx) * 4;
                buffer[y * size.width as usize + x] = (data[i] as u32) << 16 | (data[i + 1] as u32) << 8 | data[i + 2] as u32;
            }
        }
        let _ = buffer.present();
        if !self.shown {
            self.shown = true;
            window.set_visible(true);
            window.focus_window();
        }
    }
}

fn work(mode: Mode, exe: &Path, payload: Option<&Payload>, dir: &Path, system: bool, progress: impl FnMut(f32)) -> Result<(), String> {
    if system {
        system::init_com();
        let dirs = [dir.to_path_buf(), system::legacy_dir()];
        if !system::close_app(&dirs) {
            return Err(if system::german() { "Aurum ließ sich nicht schließen".into() } else { "Aurum could not be closed".into() });
        }
    }
    let options = Options { dir: dir.to_path_buf(), system };
    match mode {
        Mode::Install => {
            let payload = payload.ok_or_else(|| "missing payload".to_string())?;
            install::install(exe, payload, &options, progress).map_err(|error| error.to_string())
        }
        Mode::Uninstall => install::uninstall(&options, progress).map_err(|error| error.to_string()),
    }
}

impl ApplicationHandler<Event> for App {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.window.is_some() {
            return;
        }
        let (rgba, iw, ih) = self.assets.icon();
        let mut attributes = Window::default_attributes()
            .with_title(if self.mode == Mode::Install { "Aurum Setup" } else { "Aurum entfernen" })
            .with_inner_size(LogicalSize::new(render::WIDTH as f64, render::HEIGHT as f64))
            .with_resizable(false)
            .with_decorations(false)
            .with_visible(false)
            .with_window_icon(Icon::from_rgba(rgba, iw, ih).ok())
            .with_undecorated_shadow(true)
            .with_corner_preference(CornerPreference::Round);
        if let Some(monitor) = event_loop.primary_monitor() {
            let scale = monitor.scale_factor();
            let size = monitor.size();
            let origin = monitor.position();
            let w = render::WIDTH as f64 * scale;
            let h = render::HEIGHT as f64 * scale;
            attributes = attributes.with_position(PhysicalPosition::new(origin.x + ((size.width as f64 - w) / 2.0) as i32, origin.y + ((size.height as f64 - h) / 2.2) as i32));
        }
        let window = Rc::new(event_loop.create_window(attributes).expect("window"));
        if let Ok(handle) = window.window_handle() {
            if let RawWindowHandle::Win32(raw) = handle.as_raw() {
                system::hide_border(raw.hwnd.get());
            }
        }
        let context = softbuffer::Context::new(window.clone()).expect("context");
        self.surface = Some(softbuffer::Surface::new(&context, window.clone()).expect("surface"));
        self.window = Some(window.clone());
        self.draw();
    }

    fn user_event(&mut self, _event_loop: &ActiveEventLoop, event: Event) {
        match event {
            Event::Progress(value) => {
                if let Phase::Working(current) = &mut self.phase {
                    *current = current.max(value);
                }
            }
            Event::Finished(Ok(())) => self.phase = Phase::Done,
            Event::Finished(Err(error)) => self.phase = Phase::Failed(error),
        }
        self.refresh_hover();
        if let Some(window) = &self.window {
            window.request_redraw();
        }
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, _id: WindowId, event: WindowEvent) {
        match event {
            WindowEvent::CloseRequested => {
                if !self.busy() {
                    event_loop.exit();
                }
            }
            WindowEvent::RedrawRequested => self.draw(),
            WindowEvent::ScaleFactorChanged { .. } | WindowEvent::Resized(_) => {
                if let Some(window) = &self.window {
                    window.request_redraw();
                }
            }
            WindowEvent::CursorMoved { position, .. } => {
                let scale = self.scale();
                self.cursor = (position.x as f32 / scale, position.y as f32 / scale);
                self.refresh_hover();
            }
            WindowEvent::CursorLeft { .. } => {
                self.cursor = (-1.0, -1.0);
                self.refresh_hover();
            }
            WindowEvent::MouseInput { state: ElementState::Pressed, button: MouseButton::Left, .. } => {
                if self.hover_close {
                    event_loop.exit();
                } else if self.hover_button {
                    self.act(event_loop);
                } else if let Some(window) = &self.window {
                    let _ = window.drag_window();
                }
            }
            WindowEvent::KeyboardInput { event, .. } if event.state == ElementState::Pressed && !event.repeat => match event.logical_key {
                Key::Named(NamedKey::Enter) | Key::Named(NamedKey::Space) => {
                    if self.label().is_some() {
                        self.act(event_loop);
                    }
                }
                Key::Named(NamedKey::Escape) => {
                    if !self.busy() {
                        event_loop.exit();
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }

    fn exiting(&mut self, _event_loop: &ActiveEventLoop) {
        if self.temp_copy {
            remove_self_later(&self.exe);
        }
    }
}

fn remove_self_later(exe: &Path) {
    let command = format!("ping 127.0.0.1 -n 3 > nul & del /f /q \"{}\"", exe.display());
    let _ = Command::new("cmd.exe").raw_arg(format!("/c {command}")).creation_flags(NO_WINDOW | DETACHED).spawn();
}

fn value_after(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|arg| arg == name).and_then(|i| args.get(i + 1)).cloned()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let exe = std::env::current_exe().expect("exe");
    let payload = payload::read(&exe);
    let silent = args.iter().any(|arg| arg.eq_ignore_ascii_case("/S") || arg == "--silent");
    let system = !args.iter().any(|arg| arg == "--no-system");
    let mode = if payload.is_none() || args.iter().any(|arg| arg == "--uninstall") { Mode::Uninstall } else { Mode::Install };
    let explicit = value_after(&args, "--dir").map(PathBuf::from);
    let dir = match mode {
        Mode::Install => explicit.unwrap_or_else(|| system::installed_dir().filter(|dir| *dir != system::legacy_dir()).unwrap_or_else(system::default_dir)),
        Mode::Uninstall => explicit.or_else(|| exe.parent().filter(|dir| dir.join(system::APP_EXE).exists()).map(Path::to_path_buf)).or_else(system::installed_dir).unwrap_or_else(system::default_dir),
    };
    let temp_copy = args.iter().any(|arg| arg == "--temp-copy");
    if mode == Mode::Uninstall && !temp_copy && exe.parent().is_some_and(|parent| parent == dir) {
        let copy = std::env::temp_dir().join(format!("Aurum-Uninstall-{}.exe", std::process::id()));
        if std::fs::copy(&exe, &copy).is_ok() {
            let mut forward = vec!["--uninstall".to_string(), "--temp-copy".to_string(), "--dir".to_string(), dir.to_string_lossy().to_string()];
            if silent {
                forward.push("/S".into());
            }
            if !system {
                forward.push("--no-system".into());
            }
            let _ = Command::new(&copy).args(&forward).spawn();
            return;
        }
    }
    if silent {
        let result = work(mode, &exe, payload.as_ref(), &dir, system, |_| {});
        if result.is_ok() && mode == Mode::Install && args.iter().any(|arg| arg == "--launch") {
            let _ = Command::new(dir.join(system::APP_EXE)).current_dir(&dir).creation_flags(DETACHED).spawn();
        }
        if temp_copy {
            remove_self_later(&exe);
        }
        std::process::exit(if result.is_ok() { 0 } else { 1 });
    }
    let updating = mode == Mode::Install && dir.join(system::APP_EXE).exists();
    let open = system && !system::running_in(&[dir.clone(), system::legacy_dir()]).is_empty();
    let event_loop = EventLoop::<Event>::with_user_event().build().expect("event loop");
    let proxy = event_loop.create_proxy();
    let mut app = App {
        mode,
        phase: if open { Phase::Open } else { Phase::Ready },
        exe,
        payload,
        dir,
        system,
        updating,
        strings: if system::german() { &DE } else { &EN },
        assets: Assets::load(),
        proxy,
        window: None,
        surface: None,
        base: None,
        cursor: (-1.0, -1.0),
        hover_button: false,
        hover_close: false,
        shown: false,
        temp_copy,
    };
    let _ = event_loop.run_app(&mut app);
}
