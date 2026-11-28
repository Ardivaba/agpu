//! What an A&GPU editor plugin is written against. One trait, two ways to run it:
//!
//! - as a WebAssembly component (`cargo build --target wasm32-wasip2`): sandboxed, the editor grants capabilities;
//! - as a native process (`cargo build`): the whole Rust ecosystem, the user's rights, isolated by the process boundary.
//!
//! The plugin's code is the same for both:
//!
//! ```ignore
//! use agpu_plugin_sdk::{Plugin, Tree, Ui, plugin};
//! #[derive(Default)]
//! struct Hello { count: u64 }
//! impl Plugin for Hello {
//!     fn render(&mut self) -> Tree { let mut ui = Ui::column(); ui.label("hi"); ui.finish() }
//!     fn on_event(&mut self, id: &str) { self.count += 1; }
//! }
//! plugin!(Hello);
//! ```
//! with `crate-type = ["cdylib"]` in Cargo.toml.
pub mod wire;

#[cfg(not(target_family = "wasm"))]
pub mod bus;
#[cfg(not(target_family = "wasm"))]
pub mod native;

#[cfg(target_family = "wasm")]
pub mod bindings {
    wit_bindgen::generate!({
        path: "../../wit",
        world: "tool",
        pub_export_macro: true,
        default_bindings_module: "agpu_plugin_sdk::bindings",
    });
}

#[cfg(target_family = "wasm")]
pub use bindings::agpu::editor::ui::{Button, Node, Widget};
#[cfg(not(target_family = "wasm"))]
pub use wire::{Button, Node, Widget};

/// A panel: a flat list of nodes, node 0 the root (see `wit/agpu-editor.wit`). Built with [`Ui`].
pub type Tree = Vec<Node>;

/// An editor plugin. One value lives as long as the build it came from; a hot reload makes a new one with `default()`
/// and hands it what the old one returned from `save_state`.
pub trait Plugin: Default + 'static {
    fn init(&mut self) {}
    /// The plugin's panel, asked for whenever the editor draws it.
    fn render(&mut self) -> Tree;
    /// The user used the widget with this id.
    fn on_event(&mut self, id: &str);
    /// What to keep across a hot reload, in the plugin's own format.
    fn save_state(&self) -> Vec<u8> {
        Vec::new()
    }
    fn restore_state(&mut self, _state: &[u8]) {}
}

/// A line in the editor's console.
pub fn log(message: &str) {
    #[cfg(target_family = "wasm")]
    bindings::log(message);
    #[cfg(not(target_family = "wasm"))]
    {
        if bus::connected() {
            return bus::notify("editor.log", serde_json::json!({ "message": message }));
        }
        let mut call = wire::Writer::tag(wire::LOG);
        call.str(message);
        native::host_call(call, false);
    }
}

/// The loaded scene (capabilities `scene.read`, `scene.write`).
pub mod scene {
    pub fn entity_names() -> Result<Vec<String>, String> {
        #[cfg(target_family = "wasm")]
        return crate::bindings::agpu::editor::scene::entity_names();
        #[cfg(not(target_family = "wasm"))]
        {
            if crate::bus::connected() {
                let names = crate::bus::request("scene.entityNames", serde_json::Value::Null)?;
                return Ok(names.as_array().map(|a| a.iter().filter_map(|n| n.as_str().map(String::from)).collect()).unwrap_or_default());
            }
            use crate::wire::{Reader, SCENE_NAMES, Writer};
            let reply = crate::native::host_call(Writer::tag(SCENE_NAMES), true);
            Reader::new(&reply)
                .result(|r| {
                    let n = r.u32()?;
                    (0..n).map(|_| r.str()).collect()
                })
                .unwrap_or_else(|e| Err(e.to_string()))
        }
    }

    pub fn rename_entity(index: u32, name: &str) -> Result<(), String> {
        #[cfg(target_family = "wasm")]
        return crate::bindings::agpu::editor::scene::rename_entity(index, name);
        #[cfg(not(target_family = "wasm"))]
        {
            if crate::bus::connected() {
                return crate::bus::request("scene.renameEntity", serde_json::json!({ "index": index, "name": name })).map(|_| ());
            }
            use crate::wire::{Reader, SCENE_RENAME, Writer};
            let mut call = Writer::tag(SCENE_RENAME);
            call.u32(index).str(name);
            let reply = crate::native::host_call(call, true);
            Reader::new(&reply).result(|_| Ok(())).unwrap_or_else(|e| Err(e.to_string()))
        }
    }
}

/// Files of the project (capability `assets.read`).
pub mod assets {
    pub fn read(path: &str) -> Result<Vec<u8>, String> {
        #[cfg(target_family = "wasm")]
        return crate::bindings::agpu::editor::assets::read(path);
        #[cfg(not(target_family = "wasm"))]
        {
            if crate::bus::connected() {
                // the plan: bulk data does not travel in bus messages (a blob handle instead); not built in the spike
                return Err(format!("{path}: assets are not on the bus yet"));
            }
            use crate::wire::{ASSET_READ, Reader, Writer};
            let mut call = Writer::tag(ASSET_READ);
            call.str(path);
            let reply = crate::native::host_call(call, true);
            Reader::new(&reply).result(|r| Ok(r.bytes()?.to_vec())).unwrap_or_else(|e| Err(e.to_string()))
        }
    }
}

/// Calls a service another plugin provides, in whatever language it is written (`"text-tools.shout"`), through the
/// editor. Parameters and the result are JSON text. Only the bus transport has services; the plugin's agpu.toml
/// lists the services it uses.
pub fn call_service(method: &str, params_json: &str) -> Result<String, String> {
    #[cfg(not(target_family = "wasm"))]
    if bus::connected() {
        let params = serde_json::from_str(params_json).map_err(|e| e.to_string())?;
        return bus::request(method, params).map(|v| v.to_string());
    }
    let _ = params_json;
    Err(format!("{method}: services need the bus transport"))
}

/// Exports a [`Plugin`] type as this crate's plugin: the component exports on WebAssembly, `agpu_plugin_main` natively.
#[macro_export]
macro_rules! plugin {
    ($plugin:ty) => {
        #[cfg(target_family = "wasm")]
        const _: () = {
            use ::std::sync::Mutex;
            static INSTANCE: Mutex<Option<$plugin>> = Mutex::new(None);
            fn with<R>(f: impl FnOnce(&mut $plugin) -> R) -> R {
                f(INSTANCE.lock().unwrap().get_or_insert_with(<$plugin as ::std::default::Default>::default))
            }
            struct Shim;
            impl $crate::bindings::Guest for Shim {
                fn init() {
                    with(|p| $crate::Plugin::init(p))
                }
                fn render() -> $crate::Tree {
                    with(|p| $crate::Plugin::render(p))
                }
                fn on_event(id: ::std::string::String) {
                    with(|p| $crate::Plugin::on_event(p, &id))
                }
                fn save_state() -> ::std::vec::Vec<u8> {
                    with(|p| $crate::Plugin::save_state(p))
                }
                fn restore_state(state: ::std::vec::Vec<u8>) {
                    with(|p| $crate::Plugin::restore_state(p, &state))
                }
            }
            $crate::bindings::export!(Shim with_types_in $crate::bindings);
        };

        #[cfg(not(target_family = "wasm"))]
        #[unsafe(no_mangle)]
        pub extern "C" fn agpu_plugin_main(in_fd: i32, out_fd: i32) -> i32 {
            $crate::native::run::<$plugin>(in_fd, out_fd)
        }
    };
}

/// Builds the flat tree the interface wants from nested calls.
pub struct Ui {
    nodes: Tree,
    stack: Vec<u32>,
}

impl Ui {
    /// A tree whose root is a column.
    pub fn column() -> Ui {
        Ui { nodes: vec![Node { widget: Widget::Column, children: Vec::new() }], stack: vec![0] }
    }

    fn push(&mut self, widget: Widget) -> u32 {
        let index = self.nodes.len() as u32;
        self.nodes.push(Node { widget, children: Vec::new() });
        let parent = *self.stack.last().expect("the root is always open") as usize;
        self.nodes[parent].children.push(index);
        index
    }

    pub fn label(&mut self, text: impl Into<String>) -> &mut Ui {
        self.push(Widget::Label(text.into()));
        self
    }

    pub fn button(&mut self, id: impl Into<String>, text: impl Into<String>) -> &mut Ui {
        self.push(Widget::Button(Button { id: id.into(), text: text.into() }));
        self
    }

    pub fn row(&mut self, content: impl FnOnce(&mut Ui)) -> &mut Ui {
        self.container(Widget::Row, content)
    }

    pub fn col(&mut self, content: impl FnOnce(&mut Ui)) -> &mut Ui {
        self.container(Widget::Column, content)
    }

    fn container(&mut self, widget: Widget, content: impl FnOnce(&mut Ui)) -> &mut Ui {
        let index = self.push(widget);
        self.stack.push(index);
        content(self);
        self.stack.pop();
        self
    }

    pub fn finish(self) -> Tree {
        self.nodes
    }
}
