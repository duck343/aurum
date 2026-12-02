use std::ffi::OsStr;
use std::io;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use windows::core::{Interface, BOOL, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, MAX_PATH, PROPERTYKEY, WPARAM};
use windows::Win32::Globalization::GetUserDefaultUILanguage;
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR};
use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PROPVARIANT};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemAlloc, CoTaskMemFree, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
use windows::Win32::System::Variant::VT_LPWSTR;
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, TerminateProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE};
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use windows::Win32::UI::Shell::{FOLDERID_Desktop, FOLDERID_Programs, IShellLinkW, SHChangeNotify, SHGetKnownFolderPath, ShellLink, KF_FLAG_DEFAULT, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, PostMessageW, WM_CLOSE};
use winreg::enums::{HKEY_CURRENT_USER, KEY_ALL_ACCESS};
use winreg::RegKey;

pub const APP_EXE: &str = "Aurum.exe";
pub const UNINSTALLER: &str = "Uninstall Aurum.exe";
pub const APP_ID: &str = "local.aurum.browser";
pub const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\b87f858e-5beb-5002-b44e-26193b07a785";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const CLIENT: &str = r"Software\Clients\StartMenuInternet\Aurum";
const URL_CLASS: &str = r"Software\Classes\AurumURL";
const HTML_CLASS: &str = r"Software\Classes\AurumHTML";
const REGISTERED: &str = r"Software\RegisteredApplications";
const OLD_REGISTERED: &str = "Bolt";
const OLD_KEYS: [&str; 3] = [r"Software\Clients\StartMenuInternet\Bolt", r"Software\Classes\BoltURL", r"Software\Classes\BoltHTML"];
const HOMEPAGE: &str = "https://duck343.github.io/aurum/";
const PKEY_APP_USER_MODEL_ID: PROPERTYKEY = PROPERTYKEY { fmtid: windows::core::GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3), pid: 5 };

fn wide(value: &OsStr) -> Vec<u16> {
    value.encode_wide().chain(std::iter::once(0)).collect()
}

pub fn german() -> bool {
    (unsafe { GetUserDefaultUILanguage() } & 0x3ff) == 0x07
}

pub fn local_app_data() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Users\Public"))
}

pub fn default_dir() -> PathBuf {
    local_app_data().join("Programs").join("Aurum")
}

pub fn legacy_dir() -> PathBuf {
    local_app_data().join("Programs").join("bolt-browser")
}

fn known_folder(id: &windows::core::GUID) -> Option<PathBuf> {
    unsafe {
        let raw: PWSTR = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
        let path = raw.to_string().ok().map(PathBuf::from);
        CoTaskMemFree(Some(raw.0 as *const _));
        path
    }
}

pub fn shortcut_paths() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(programs) = known_folder(&FOLDERID_Programs) {
        out.push(programs.join("Aurum.lnk"));
    }
    if let Some(desktop) = known_folder(&FOLDERID_Desktop) {
        out.push(desktop.join("Aurum.lnk"));
    }
    out
}

pub fn hide_border(hwnd: isize) {
    let none: u32 = 0xFFFF_FFFE;
    unsafe {
        let _ = DwmSetWindowAttribute(HWND(hwnd as *mut _), DWMWA_BORDER_COLOR, &none as *const u32 as *const _, 4);
    }
}

pub fn init_com() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    }
}

pub fn create_shortcut(link: &Path, target: &Path) -> io::Result<()> {
    let fail = |error: windows::core::Error| io::Error::other(error.message());
    unsafe {
        let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).map_err(fail)?;
        let target_w = wide(target.as_os_str());
        shell.SetPath(PCWSTR(target_w.as_ptr())).map_err(fail)?;
        if let Some(dir) = target.parent() {
            let dir_w = wide(dir.as_os_str());
            shell.SetWorkingDirectory(PCWSTR(dir_w.as_ptr())).map_err(fail)?;
        }
        shell.SetIconLocation(PCWSTR(target_w.as_ptr()), 0).map_err(fail)?;
        let description = wide(OsStr::new("Aurum"));
        shell.SetDescription(PCWSTR(description.as_ptr())).map_err(fail)?;
        let store: IPropertyStore = shell.cast().map_err(fail)?;
        let id = wide(OsStr::new(APP_ID));
        let memory = CoTaskMemAlloc(id.len() * 2) as *mut u16;
        if memory.is_null() {
            return Err(io::Error::other("out of memory"));
        }
        std::ptr::copy_nonoverlapping(id.as_ptr(), memory, id.len());
        let mut value: PROPVARIANT = std::mem::zeroed();
        {
            let inner = &mut *value.Anonymous.Anonymous;
            inner.vt = VT_LPWSTR;
            inner.Anonymous.pwszVal = PWSTR(memory);
        }
        store.SetValue(&PKEY_APP_USER_MODEL_ID, &value).map_err(fail)?;
        store.Commit().map_err(fail)?;
        let _ = PropVariantClear(&mut value);
        if let Some(parent) = link.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let file: IPersistFile = shell.cast().map_err(fail)?;
        let link_w = wide(link.as_os_str());
        file.Save(PCWSTR(link_w.as_ptr()), true).map_err(fail)?;
    }
    Ok(())
}

fn set(root: &RegKey, path: &str, name: &str, value: &str) -> io::Result<()> {
    let (key, _) = root.create_subkey(path)?;
    key.set_value(name, &value)
}

pub fn register(dir: &Path, size_kb: u32) -> io::Result<()> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    drop_old(&hkcu);
    let exe = dir.join(APP_EXE);
    let exe_s = exe.to_string_lossy().to_string();
    let icon = format!("{exe_s},0");
    let open = format!("\"{exe_s}\" -- \"%1\"");
    set(&hkcu, URL_CLASS, "", "Aurum URL")?;
    set(&hkcu, URL_CLASS, "URL Protocol", "")?;
    set(&hkcu, &format!(r"{URL_CLASS}\DefaultIcon"), "", &icon)?;
    set(&hkcu, &format!(r"{URL_CLASS}\shell\open\command"), "", &open)?;
    set(&hkcu, HTML_CLASS, "", "Aurum HTML-Dokument")?;
    set(&hkcu, &format!(r"{HTML_CLASS}\DefaultIcon"), "", &icon)?;
    set(&hkcu, &format!(r"{HTML_CLASS}\shell\open\command"), "", &open)?;
    set(&hkcu, CLIENT, "", "Aurum")?;
    set(&hkcu, &format!(r"{CLIENT}\DefaultIcon"), "", &icon)?;
    set(&hkcu, &format!(r"{CLIENT}\shell\open\command"), "", &format!("\"{exe_s}\""))?;
    let caps = format!(r"{CLIENT}\Capabilities");
    set(&hkcu, &caps, "ApplicationName", "Aurum")?;
    set(&hkcu, &caps, "ApplicationDescription", "Der Browser ohne Ballast")?;
    set(&hkcu, &caps, "ApplicationIcon", &icon)?;
    for scheme in ["http", "https"] {
        set(&hkcu, &format!(r"{caps}\URLAssociations"), scheme, "AurumURL")?;
    }
    for ext in [".htm", ".html", ".pdf", ".svg"] {
        set(&hkcu, &format!(r"{caps}\FileAssociations"), ext, "AurumHTML")?;
    }
    set(&hkcu, &format!(r"{caps}\StartMenu"), "StartMenuInternet", "Aurum")?;
    set(&hkcu, REGISTERED, "Aurum", &caps)?;
    let (uninstall, _) = hkcu.create_subkey(UNINSTALL_KEY)?;
    let uninstaller = dir.join(UNINSTALLER).to_string_lossy().to_string();
    uninstall.set_value("DisplayName", &"Aurum")?;
    uninstall.set_value("DisplayVersion", &VERSION)?;
    uninstall.set_value("DisplayIcon", &icon)?;
    uninstall.set_value("Publisher", &"Aurum")?;
    uninstall.set_value("URLInfoAbout", &HOMEPAGE)?;
    uninstall.set_value("InstallLocation", &dir.to_string_lossy().to_string())?;
    uninstall.set_value("UninstallString", &format!("\"{uninstaller}\""))?;
    uninstall.set_value("QuietUninstallString", &format!("\"{uninstaller}\" /S"))?;
    uninstall.set_value("EstimatedSize", &size_kb)?;
    uninstall.set_value("NoModify", &1u32)?;
    uninstall.set_value("NoRepair", &1u32)?;
    notify();
    Ok(())
}

fn drop_old(hkcu: &RegKey) {
    if let Ok(key) = hkcu.open_subkey_with_flags(REGISTERED, KEY_ALL_ACCESS) {
        let _ = key.delete_value(OLD_REGISTERED);
    }
    for path in OLD_KEYS {
        let _ = hkcu.delete_subkey_all(path);
    }
}

pub fn unregister() {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    drop_old(&hkcu);
    if let Ok(key) = hkcu.open_subkey_with_flags(REGISTERED, KEY_ALL_ACCESS) {
        let _ = key.delete_value("Aurum");
    }
    for path in [CLIENT, URL_CLASS, HTML_CLASS, UNINSTALL_KEY] {
        let _ = hkcu.delete_subkey_all(path);
    }
    notify();
}

fn notify() {
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
}

pub fn installed_dir() -> Option<PathBuf> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu.open_subkey(UNINSTALL_KEY).ok()?;
    let value: String = key.get_value("InstallLocation").ok()?;
    let path = PathBuf::from(value);
    path.join(APP_EXE).exists().then_some(path)
}

fn process_path(pid: u32) -> Option<PathBuf> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buffer = [0u16; MAX_PATH as usize * 4];
        let mut len = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut len).is_ok();
        let _ = CloseHandle(handle);
        ok.then(|| PathBuf::from(String::from_utf16_lossy(&buffer[..len as usize])))
    }
}

pub fn running_in(dirs: &[PathBuf]) -> Vec<u32> {
    let mut found = Vec::new();
    let lower: Vec<String> = dirs.iter().map(|dir| dir.to_string_lossy().to_lowercase()).collect();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return found;
        };
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
        while more {
            let len = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
            let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
            if name.eq_ignore_ascii_case(APP_EXE) {
                if let Some(path) = process_path(entry.th32ProcessID) {
                    let path = path.to_string_lossy().to_lowercase();
                    if lower.iter().any(|dir| path.starts_with(&format!("{dir}\\"))) {
                        found.push(entry.th32ProcessID);
                    }
                }
            }
            more = Process32NextW(snapshot, &mut entry).is_ok();
        }
        let _ = CloseHandle(snapshot);
    }
    found
}

unsafe extern "system" fn close_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let pids = &*(lparam.0 as *const Vec<u32>);
    let mut pid = 0u32;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pids.contains(&pid) {
        let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
    }
    BOOL(1)
}

pub fn close_app(dirs: &[PathBuf]) -> bool {
    let pids = running_in(dirs);
    if pids.is_empty() {
        return true;
    }
    unsafe {
        let _ = EnumWindows(Some(close_window), LPARAM(&pids as *const Vec<u32> as isize));
    }
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        if running_in(dirs).is_empty() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    for pid in running_in(dirs) {
        unsafe {
            if let Ok(handle) = OpenProcess(PROCESS_TERMINATE, false, pid) {
                let _ = TerminateProcess(handle, 0);
                let _ = CloseHandle(handle);
            }
        }
    }
    std::thread::sleep(Duration::from_millis(600));
    running_in(dirs).is_empty()
}
