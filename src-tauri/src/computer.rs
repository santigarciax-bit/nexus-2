//! Windows only: the screen, the mouse and keyboard, the system's yes/no box, the Recycle Bin and the folder picker.
use std::path::Path;
use std::ptr::{null, null_mut};
use std::time::Duration;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::System::Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
use windows_sys::Win32::UI::Shell::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

/// The screen is sent no wider than this.
const MAX_WIDTH: usize = 1280;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

// ---------- the screen ----------

pub struct Shot {
    pub png: Vec<u8>,
    pub width: u32,
    pub height: u32,
    /// Screen pixels for each picture pixel.
    pub scale: f64,
}

/// The main screen's pixels, as red-green-blue.
fn grab() -> Result<(Vec<u8>, usize, usize), String> {
    let failed = || "The screen could not be read.".to_string();
    // SAFETY: every handle made here is released before returning, and the buffer is exactly width*height*4.
    unsafe {
        let (w, h) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
        if w <= 0 || h <= 0 {
            return Err(failed());
        }
        let screen = GetDC(null_mut());
        if screen.is_null() {
            return Err(failed());
        }
        let memory = CreateCompatibleDC(screen);
        let bitmap = CreateCompatibleBitmap(screen, w, h);
        let before = SelectObject(memory, bitmap);
        let copied = BitBlt(memory, 0, 0, w, h, screen, 0, 0, SRCCOPY | CAPTUREBLT);
        SelectObject(memory, before);
        let mut info: BITMAPINFO = std::mem::zeroed();
        info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = w;
        info.bmiHeader.biHeight = -h; // top row first
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB;
        let mut bgra = vec![0u8; w as usize * h as usize * 4];
        let lines = GetDIBits(memory, bitmap, 0, h as u32, bgra.as_mut_ptr().cast(), &mut info, DIB_RGB_COLORS);
        DeleteObject(bitmap);
        DeleteDC(memory);
        ReleaseDC(null_mut(), screen);
        if copied == 0 || lines == 0 {
            return Err(failed());
        }
        let rgb = bgra.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0]]).collect();
        Ok((rgb, w as usize, h as usize))
    }
}

/// Averages each block of screen pixels into one, so small text stays readable.
fn shrink(rgb: &[u8], w: usize, h: usize, to_w: usize, to_h: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(to_w * to_h * 3);
    for y in 0..to_h {
        let (y0, y1) = (y * h / to_h, ((y + 1) * h / to_h).max(y * h / to_h + 1));
        for x in 0..to_w {
            let (x0, x1) = (x * w / to_w, ((x + 1) * w / to_w).max(x * w / to_w + 1));
            let mut sum = [0u32; 3];
            for sy in y0..y1 {
                for sx in x0..x1 {
                    for c in 0..3 {
                        sum[c] += rgb[(sy * w + sx) * 3 + c] as u32;
                    }
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as u32;
            out.extend(sum.map(|s| (s / n) as u8));
        }
    }
    out
}

pub fn screenshot() -> Result<Shot, String> {
    let (rgb, w, h) = grab()?;
    let to_w = w.min(MAX_WIDTH);
    let to_h = h * to_w / w;
    let small = if to_w == w { rgb } else { shrink(&rgb, w, h, to_w, to_h) };
    let mut png = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png, to_w as u32, to_h as u32);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(&small).map_err(|e| e.to_string())?;
    }
    Ok(Shot { png, width: to_w as u32, height: to_h as u32, scale: w as f64 / to_w as f64 })
}

// ---------- mouse and keyboard ----------

fn send(inputs: &[INPUT]) -> Result<(), String> {
    // SAFETY: the slice is valid for its length.
    let sent = unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    if sent as usize != inputs.len() {
        return Err("Windows did not accept that. A window running as administrator can't be controlled.".into());
    }
    Ok(())
}

fn mouse(dx: i32, dy: i32, data: i32, flags: MOUSE_EVENT_FLAGS) -> INPUT {
    INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx, dy, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
}

fn key(vk: u16, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
}

/// A move of the pointer to a point on the main screen.
fn move_to(x: i32, y: i32) -> Result<INPUT, String> {
    // SAFETY: reads two numbers from the system.
    let (w, h) = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
    if x < 0 || y < 0 || x >= w || y >= h {
        return Err("That point is not on the screen.".into());
    }
    let at = |v: i32, size: i32| (v as i64 * 65535 / (size as i64 - 1).max(1)) as i32;
    Ok(mouse(at(x, w), at(y, h), 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE))
}

/// Puts the pointer somewhere without pressing anything.
pub fn point(x: i32, y: i32) -> Result<(), String> {
    send(&[move_to(x, y)?])
}

pub fn click(x: i32, y: i32, right: bool, double: bool) -> Result<(), String> {
    let (down, up) = if right { (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP) } else { (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP) };
    send(&[move_to(x, y)?])?;
    for _ in 0..if double { 2 } else { 1 } {
        std::thread::sleep(Duration::from_millis(40));
        send(&[mouse(0, 0, 0, down), mouse(0, 0, 0, up)])?;
    }
    Ok(())
}

pub fn scroll(x: i32, y: i32, amount: i32) -> Result<(), String> {
    send(&[move_to(x, y)?])?;
    send(&[mouse(0, 0, -amount.clamp(-20, 20) * 120, MOUSEEVENTF_WHEEL)])
}

pub fn type_text(text: &str) -> Result<(), String> {
    for unit in text.replace("\r\n", "\n").encode_utf16() {
        let pair = if unit == '\n' as u16 {
            [key(VK_RETURN, 0, 0), key(VK_RETURN, 0, KEYEVENTF_KEYUP)]
        } else {
            [key(0, unit, KEYEVENTF_UNICODE), key(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)]
        };
        send(&pair)?;
        std::thread::sleep(Duration::from_millis(2));
    }
    Ok(())
}

/// "ctrl+shift+s" as the keys to hold, in order.
pub fn keys_of(spec: &str) -> Result<Vec<u16>, String> {
    spec.split('+')
        .map(|name| {
            let name = name.trim().to_ascii_lowercase();
            let vk = match name.as_str() {
                "ctrl" | "control" => VK_CONTROL,
                "shift" => VK_SHIFT,
                "alt" => VK_MENU,
                "win" | "windows" => VK_LWIN,
                "enter" | "return" => VK_RETURN,
                "tab" => VK_TAB,
                "esc" | "escape" => VK_ESCAPE,
                "backspace" => VK_BACK,
                "delete" | "del" => VK_DELETE,
                "space" => VK_SPACE,
                "up" => VK_UP,
                "down" => VK_DOWN,
                "left" => VK_LEFT,
                "right" => VK_RIGHT,
                "home" => VK_HOME,
                "end" => VK_END,
                "pageup" => VK_PRIOR,
                "pagedown" => VK_NEXT,
                _ if name.len() == 1 && name.as_bytes()[0].is_ascii_alphanumeric() => name.as_bytes()[0].to_ascii_uppercase() as u16,
                _ => match name.strip_prefix('f').and_then(|n| n.parse::<u16>().ok()) {
                    Some(n @ 1..=12) => VK_F1 + n - 1,
                    _ => return Err(format!("There is no key called \"{name}\".")),
                },
            };
            Ok(vk)
        })
        .collect()
}

pub fn press_keys(spec: &str) -> Result<(), String> {
    let keys = keys_of(spec)?;
    let extended = |vk: u16| if matches!(vk, VK_UP | VK_DOWN | VK_LEFT | VK_RIGHT | VK_HOME | VK_END | VK_PRIOR | VK_NEXT | VK_DELETE | VK_LWIN) { KEYEVENTF_EXTENDEDKEY } else { 0 };
    let mut inputs: Vec<INPUT> = keys.iter().map(|&vk| key(vk, 0, extended(vk))).collect();
    inputs.extend(keys.iter().rev().map(|&vk| key(vk, 0, extended(vk) | KEYEVENTF_KEYUP)));
    send(&inputs)
}

// ---------- asking ----------

pub enum Answer {
    Allow,
    Refuse,
    Stop,
}

/// The system's own box, on top of everything, for when the app's window is out of the way.
pub fn ask(title: &str, detail: &str) -> Answer {
    let detail: String = detail.chars().take(1500).collect();
    let text = wide(&format!("{detail}\n\nYes: allow\nNo: don't allow\nCancel: stop the whole task"));
    let title = wide(title);
    // SAFETY: both strings end in a zero and outlive the call. No is the default button.
    let pressed = unsafe { MessageBoxW(null_mut(), text.as_ptr(), title.as_ptr(), MB_YESNOCANCEL | MB_ICONQUESTION | MB_TOPMOST | MB_SETFOREGROUND | MB_DEFBUTTON2) };
    match pressed {
        IDYES => Answer::Allow,
        IDNO => Answer::Refuse,
        _ => Answer::Stop,
    }
}

// ---------- files ----------

pub fn recycle(path: &Path) -> Result<(), String> {
    let mut from = wide(&path.to_string_lossy());
    from.push(0); // the list of paths ends with a second zero
    // SAFETY: `from` is double-zero terminated and outlives the call; the rest is zeroed.
    unsafe {
        let mut op: SHFILEOPSTRUCTW = std::mem::zeroed();
        op.wFunc = FO_DELETE;
        op.pFrom = from.as_ptr();
        op.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING) as u16;
        if SHFileOperationW(&mut op) != 0 || op.fAnyOperationsAborted != 0 {
            return Err("Windows could not move it to the Recycle Bin.".into());
        }
    }
    Ok(())
}

/// Windows' "choose a folder" box. None when the person closes it.
pub fn pick_folder() -> Option<String> {
    std::thread::spawn(|| {
        let title = wide("Choose the folder Atom may work in");
        let mut path = [0u16; 260];
        // SAFETY: buffers are large enough (MAX_PATH) and the id list is freed after use.
        unsafe {
            CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32);
            let info = BROWSEINFOW {
                hwndOwner: null_mut(),
                pidlRoot: null_mut(),
                pszDisplayName: null_mut(),
                lpszTitle: title.as_ptr(),
                ulFlags: BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE,
                lpfn: None,
                lParam: 0,
                iImage: 0,
            };
            let id = SHBrowseForFolderW(&info);
            let found = !id.is_null() && SHGetPathFromIDListW(id, path.as_mut_ptr()) != 0;
            if !id.is_null() {
                CoTaskMemFree(id.cast());
            }
            CoUninitialize();
            found.then(|| String::from_utf16_lossy(&path[..path.iter().position(|&c| c == 0).unwrap_or(0)]))
        }
    })
    .join()
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_names_are_read() {
        assert_eq!(keys_of("ctrl+shift+s").unwrap(), vec![VK_CONTROL, VK_SHIFT, b'S' as u16]);
        assert_eq!(keys_of("F5").unwrap(), vec![VK_F5]);
        assert!(keys_of("ctrl+banana").is_err());
    }

    /// Reads the real screen without keeping or sending it.
    #[test]
    fn the_screen_can_be_read_no_wider_than_1280() {
        let shot = screenshot().unwrap();
        assert!(shot.width <= 1280 && shot.height > 0 && shot.scale >= 1.0);
        assert!(shot.png.starts_with(&[0x89, b'P', b'N', b'G']));
    }
}
