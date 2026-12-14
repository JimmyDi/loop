use core_graphics::display::CGDisplay;
use core_graphics::event::{CGEvent, CGEventTapLocation, CGEventType, CGMouseButton, EventField};
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use core_graphics::geometry::CGPoint;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSApplication, NSView, NSWindow};
use serde::Deserialize;
use std::time::Duration;
use tauri::Webview;
use tokio::sync::oneshot;

#[derive(Deserialize)]
pub struct PointerPoint {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightPostEventAccess() -> bool;
}

pub async fn focus_pointer(view: &Webview) -> Result<(), String> {
    let (send, receive) = oneshot::channel();
    view.with_webview(move |platform| {
        if send.is_closed() {
            return;
        }
        let native = unsafe { &*platform.inner().cast::<NSView>() };
        let result = (|| {
            let mtm = MainThreadMarker::new().ok_or("Browser view is unavailable")?;
            let window = native.window().ok_or("Browser window is unavailable")?;
            if native.isHiddenOrHasHiddenAncestor()
                || !window.isVisible()
                || window.isMiniaturized()
            {
                return Err("The active Loop browser is hidden");
            }
            let application = NSApplication::sharedApplication(mtm);
            if !application.isActive() || !window.isKeyWindow() {
                application.activate();
                window.makeKeyAndOrderFront(None);
            }
            Ok(())
        })();
        let _ = send.send(result);
    })
    .map_err(|_| "Unable to access the browser view")?;
    tokio::time::timeout(Duration::from_secs(1), receive)
        .await
        .map_err(|_| "Browser window activation timed out")?
        .map_err(|_| "Browser window activation was interrupted")??;
    let window = view.window();
    for _ in 0..10 {
        if window.is_focused().map_err(|error| error.to_string())? {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
    Err("Loop could not activate the browser window".into())
}

pub async fn pointer(view: &Webview, point: PointerPoint, click: bool) -> Result<(), String> {
    if !(0.0..point.width).contains(&point.x) || !(0.0..point.height).contains(&point.y) {
        return Err("Invalid browser pointer position".into());
    }
    let (send, receive) = oneshot::channel();
    view.with_webview(move |platform| {
        if send.is_closed() {
            return;
        }
        // Tauri supplies the WKWebView pointer on the AppKit main thread.
        let native = unsafe { &*platform.inner().cast::<NSView>() };
        let _ = send.send(dispatch_pointer(native, point, click));
    })
    .map_err(|_| "Unable to access the browser view")?;
    tokio::time::timeout(Duration::from_secs(1), receive)
        .await
        .map_err(|_| "Browser pointer action timed out")?
        .map_err(|_| "Browser pointer action was interrupted")?
}

fn dispatch_pointer(view: &NSView, point: PointerPoint, click: bool) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("Browser view is unavailable")?;
    let window = view.window().ok_or("Browser window is unavailable")?;
    if !window.isKeyWindow() || view.isHiddenOrHasHiddenAncestor() {
        return Err(if click {
            "Keep the active Loop browser window in front to click"
        } else {
            "Keep the active Loop browser window in front to hover"
        }
        .into());
    }
    let bounds = view.bounds();
    let mut local = bounds.origin;
    local.x += bounds.size.width * point.x / point.width;
    let y = bounds.size.height * point.y / point.height;
    local.y += if view.isFlipped() {
        y
    } else {
        bounds.size.height - y
    };
    let screen = window.convertPointToScreen(view.convertPoint_toView(local, None));
    if NSWindow::windowNumberAtPoint_belowWindowWithWindowNumber(screen, 0, mtm)
        != window.windowNumber()
    {
        return Err("The Loop browser window is covered".into());
    }
    if !unsafe { CGPreflightPostEventAccess() } {
        return Err("macOS Accessibility access is required for Loop to move the pointer".into());
    }
    let position = CGPoint::new(screen.x, CGDisplay::main().bounds().size.height - screen.y);
    let source = CGEventSource::new(CGEventSourceStateID::Private)
        .map_err(|_| "Unable to create a browser pointer event")?;
    let event = |kind| {
        CGEvent::new_mouse_event(source.clone(), kind, position, CGMouseButton::Left)
            .map_err(|_| "Unable to create a browser pointer event")
    };
    if click {
        // Prepare both events before posting so a failed allocation cannot leave the button held.
        let down = event(CGEventType::LeftMouseDown)?;
        let up = event(CGEventType::LeftMouseUp)?;
        for event in [down, up] {
            event.set_integer_value_field(EventField::MOUSE_EVENT_CLICK_STATE, 1);
            event.post(CGEventTapLocation::HID);
        }
    } else {
        event(CGEventType::MouseMoved)?.post(CGEventTapLocation::HID);
    }
    Ok(())
}
