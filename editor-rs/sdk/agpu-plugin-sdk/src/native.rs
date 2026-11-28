//! The native transport, plugin side: the plugin runs in its own process (the editor's `agpu-plugin-runner` loads
//! the plugin's dynamic library and calls `agpu_plugin_main`) and answers the editor's requests on a pipe.
use crate::Plugin;
use crate::wire::{self, Reader, Writer};
use std::fs::File;
use std::io::BufReader;
use std::os::fd::FromRawFd;
use std::sync::Mutex;

struct Pipe {
    from_editor: BufReader<File>,
    to_editor: File,
}

static PIPE: Mutex<Option<Pipe>> = Mutex::new(None);

/// A call into the editor from plugin code: one frame out, and when `wants_reply`, one frame back.
pub(crate) fn host_call(request: Writer, wants_reply: bool) -> Vec<u8> {
    let mut guard = PIPE.lock().unwrap();
    let pipe = guard.as_mut().expect("host calls work while the plugin runs under the editor");
    wire::write_frame(&mut pipe.to_editor, &request.0).expect("the editor's pipe");
    if !wants_reply {
        return Vec::new();
    }
    let frame = wire::read_frame(&mut pipe.from_editor).expect("the editor's pipe");
    assert_eq!(frame.first(), Some(&wire::HOST_REPLY), "the editor answers a host call with a reply");
    frame[1..].to_vec()
}

/// The plugin's main loop. Returns when the editor closes the pipe.
pub fn run<P: Plugin>(in_fd: i32, out_fd: i32) -> i32 {
    // started by the editor's hub: the bus instead of the pipe
    if let Ok(socket) = std::env::var("AGPU_BUS") {
        return crate::bus::run::<P>(&socket);
    }
    // SAFETY: the runner hands over two descriptors it owns and never uses again
    let (input, output) = unsafe { (File::from_raw_fd(in_fd), File::from_raw_fd(out_fd)) };
    *PIPE.lock().unwrap() = Some(Pipe { from_editor: BufReader::new(input), to_editor: output });
    let mut plugin = P::default();
    loop {
        // the pipe is not held while the plugin runs: its host calls take it
        let frame = {
            let mut guard = PIPE.lock().unwrap();
            match wire::read_frame(&mut guard.as_mut().unwrap().from_editor) {
                Ok(frame) => frame,
                Err(_) => return 0, // the editor is gone
            }
        };
        let mut request = Reader::new(&frame);
        let mut done = Writer::tag(wire::DONE);
        match request.u8() {
            Ok(wire::INIT) => plugin.init(),
            Ok(wire::RENDER) => {
                done.tree(&plugin.render());
            }
            Ok(wire::ON_EVENT) => plugin.on_event(&request.str().unwrap_or_default()),
            Ok(wire::SAVE_STATE) => {
                done.bytes(&plugin.save_state());
            }
            Ok(wire::RESTORE_STATE) => plugin.restore_state(request.bytes().unwrap_or_default()),
            _ => return 3,
        }
        let mut guard = PIPE.lock().unwrap();
        if wire::write_frame(&mut guard.as_mut().unwrap().to_editor, &done.0).is_err() {
            return 0;
        }
    }
}
