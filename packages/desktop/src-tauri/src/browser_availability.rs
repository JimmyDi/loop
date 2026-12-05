#[cfg(target_os = "macos")]
pub fn screen_locked() -> bool {
    use std::ffi::{c_char, c_void};

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGSessionCopyCurrentDictionary() -> *const c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: *const c_void;
        fn CFStringCreateWithCString(
            allocator: *const c_void,
            chars: *const c_char,
            encoding: u32,
        ) -> *const c_void;
        fn CFDictionaryGetValue(dictionary: *const c_void, key: *const c_void) -> *const c_void;
        fn CFGetTypeID(value: *const c_void) -> usize;
        fn CFNumberGetTypeID() -> usize;
        fn CFNumberGetValue(number: *const c_void, kind: isize, output: *mut c_void) -> u8;
        fn CFRelease(value: *const c_void);
    }

    // The session dictionary is available even when the application window is occluded.
    unsafe {
        let session = CGSessionCopyCurrentDictionary();
        if session.is_null() {
            return false;
        }
        let key = CFStringCreateWithCString(
            std::ptr::null(),
            c"CGSSessionScreenIsLocked".as_ptr(),
            0x0800_0100,
        );
        let value = if key.is_null() {
            std::ptr::null()
        } else {
            CFDictionaryGetValue(session, key)
        };
        const CF_NUMBER_INT: isize = 9;
        let mut numeric: i32 = 0;
        let locked = value == kCFBooleanTrue
            || (!value.is_null()
                && CFGetTypeID(value) == CFNumberGetTypeID()
                && CFNumberGetValue(value, CF_NUMBER_INT, (&mut numeric as *mut i32).cast()) != 0
                && numeric != 0);
        if !key.is_null() {
            CFRelease(key);
        }
        CFRelease(session);
        locked
    }
}

#[cfg(target_os = "windows")]
pub fn screen_locked() -> bool {
    use std::ffi::c_void;

    #[link(name = "user32")]
    extern "system" {
        fn OpenInputDesktop(flags: u32, inherit: i32, access: u32) -> *mut c_void;
        fn GetUserObjectInformationW(
            object: *mut c_void,
            index: i32,
            buffer: *mut c_void,
            length: u32,
            needed: *mut u32,
        ) -> i32;
        fn CloseDesktop(desktop: *mut c_void) -> i32;
    }

    // The interactive input desktop is unavailable to Loop on the lock screen.
    unsafe {
        let desktop = OpenInputDesktop(0, 0, 1);
        if desktop.is_null() {
            return true;
        }
        let mut name = [0u16; 128];
        let mut needed = 0;
        let result = GetUserObjectInformationW(
            desktop,
            2,
            name.as_mut_ptr().cast(),
            std::mem::size_of_val(&name) as u32,
            &mut needed,
        );
        CloseDesktop(desktop);
        if result == 0 {
            return false;
        }
        let len = name
            .iter()
            .position(|&item| item == 0)
            .unwrap_or(name.len());
        !String::from_utf16_lossy(&name[..len]).eq_ignore_ascii_case("default")
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn screen_locked() -> bool {
    false
}

pub async fn window_hidden(app: &tauri::AppHandle) -> bool {
    use tauri::Manager;

    let Some(window) = app.get_window("main") else {
        return true;
    };
    if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(true) {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        let native = window.clone();
        if window
            .run_on_main_thread(move || {
                let off_space = native.ns_window().is_ok_and(|pointer| {
                    let native = unsafe { &*pointer.cast::<objc2_app_kit::NSWindow>() };
                    !native.isOnActiveSpace()
                });
                let _ = send.send(off_space);
            })
            .is_ok()
        {
            return tokio::time::timeout(std::time::Duration::from_millis(250), receive)
                .await
                .is_ok_and(|result| result.unwrap_or(false));
        }
    }
    false
}
