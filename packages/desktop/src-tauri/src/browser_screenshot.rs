use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
use objc2_foundation::{NSDataBase64EncodingOptions, NSDictionary, NSError, NSNumber};
use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
use serde_json::{json, Value};
use std::{cell::RefCell, time::Duration};

use crate::browser_screenshot_color::{inspect, VisualColor};
use tauri::Webview;
use tokio::sync::oneshot;

pub async fn screenshot(
    view: &Webview,
    budget: Duration,
    color: Option<VisualColor>,
    point: Option<(f64, f64)>,
) -> Result<Value, String> {
    let (send, receive) = oneshot::channel();
    view.with_webview(move |platform| {
        if send.is_closed() {
            return;
        }
        // Tauri supplies the WKWebView pointer on the AppKit main thread.
        let native = unsafe { &*platform.inner().cast::<WKWebView>() };
        let Some(mtm) = MainThreadMarker::new() else {
            let _ = send.send(Err("Browser view is unavailable".into()));
            return;
        };
        if native.isHiddenOrHasHiddenAncestor() {
            let _ = send.send(Err("Open the browser tab before capturing it".into()));
            return;
        }
        let bounds = native.bounds().size;
        let Some(window) = native.window() else {
            let _ = send.send(Err("Browser window is unavailable".into()));
            return;
        };
        if bounds.width <= 0.0 || bounds.height <= 0.0 {
            let _ = send.send(Err("Browser viewport is empty".into()));
            return;
        }
        let width = bounds.width
            * (1280.0 / bounds.width.max(bounds.height) / window.backingScaleFactor()).min(1.0);
        let config = unsafe { WKSnapshotConfiguration::new(mtm) };
        unsafe { config.setSnapshotWidth(Some(&NSNumber::new_f64(width))) };
        let send = RefCell::new(Some((send, color)));
        let callback = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
            if let Some((send, color)) = send.take().filter(|(send, _)| !send.is_closed()) {
                // WebKit lends the image through this callback.
                let image = unsafe { image.as_ref() };
                let result = image
                    .ok_or_else(|| "Browser screenshot failed".into())
                    .and_then(|image| jpeg(image, color, point));
                let _ = send.send(result);
            }
        });
        unsafe { native.takeSnapshotWithConfiguration_completionHandler(Some(&config), &callback) };
    })
    .map_err(|_| "Unable to access the browser view")?;
    tokio::time::timeout(budget, receive)
        .await
        .map_err(|_| "Browser screenshot timed out")?
        .map_err(|_| "Browser screenshot was interrupted")?
}

fn jpeg(
    image: &NSImage,
    color: Option<VisualColor>,
    point: Option<(f64, f64)>,
) -> Result<Value, String> {
    let tiff = image
        .TIFFRepresentation()
        .ok_or("Browser screenshot is empty")?;
    let rep =
        NSBitmapImageRep::imageRepWithData(&tiff).ok_or("Unable to decode browser screenshot")?;
    let data = unsafe {
        rep.representationUsingType_properties(NSBitmapImageFileType::JPEG, &NSDictionary::new())
    }
    .ok_or("Unable to encode browser screenshot")?;
    if data.len() > 2 * 1024 * 1024 {
        return Err("Browser screenshot is too large".into());
    }
    let mut result = json!({
        "data": data.base64EncodedStringWithOptions(NSDataBase64EncodingOptions::empty()).to_string(),
    });
    if let Some(color) = color {
        let captured = NSBitmapImageRep::imageRepWithData(&data)
            .ok_or("Unable to sample browser screenshot")?;
        result["visual"] = inspect(&captured, &rep, color, point);
    }
    Ok(result)
}
