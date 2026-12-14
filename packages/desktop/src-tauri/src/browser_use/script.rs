const BROWSER_SCRIPT: &str = include_str!(concat!(env!("OUT_DIR"), "/browser_use.js"));
const DOM_QUERY_SCRIPT: &str = include_str!(concat!(env!("OUT_DIR"), "/browser_dom_query.js"));

pub(super) fn browser_script(operation: &str) -> Result<std::borrow::Cow<'static, str>, String> {
    let query = operation == "query";
    #[cfg(debug_assertions)]
    if std::env::var_os("LOOP_DESKTOP_DEV_NODE").is_some() {
        let directory = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../.tools/browser-scripts");
        let filename = if query { "browser_dom_query.js" } else { "browser_use.js" };
        return std::fs::read_to_string(directory.join(filename))
            .map(std::borrow::Cow::Owned)
            .map_err(|error| format!("Unable to read the development browser script: {error}"));
    }
    Ok(std::borrow::Cow::Borrowed(if query {
        DOM_QUERY_SCRIPT
    } else {
        BROWSER_SCRIPT
    }))
}
