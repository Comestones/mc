#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    Manager,
};

fn main() {
    tauri::Builder::default()
        .menu(|app| {
            let new_page = MenuItemBuilder::with_id("new-page", "新建页面")
                .accelerator("Ctrl+N")
                .build(app)?;
            let search = MenuItemBuilder::with_id("find-page", "快速查找")
                .accelerator("Ctrl+P")
                .build(app)?;
            let workspace = SubmenuBuilder::new(app, "工作区")
                .item(&new_page)
                .item(&search)
                .build()?;
            MenuBuilder::new(app).item(&workspace).build()
        })
        .on_menu_event(|app, event| {
            let script = match event.id().as_ref() {
                "new-page" => "window.dispatchEvent(new Event('mc-desktop-new-page'))",
                "find-page" => "window.dispatchEvent(new Event('mc-desktop-find-page'))",
                _ => return,
            };
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.eval(script);
            }
        })
        .run(tauri::generate_context!())
        .expect("could not start mc desktop");
}
