//! The native transport's messages: the calls of `wit/agpu-editor.wit` as length-prefixed frames on a pipe.
//! Shared by the plugin side (this SDK) and the editor's host.
//!
//! A frame is a little-endian u32 length and that many bytes; the first byte is the tag. The editor sends a request
//! and reads frames until DONE; in between the plugin may send host calls, each answered with one HOST_REPLY.
use std::io::{self, Read, Write};

// editor -> plugin
pub const INIT: u8 = 1;
pub const RENDER: u8 = 2;
pub const ON_EVENT: u8 = 3;
pub const SAVE_STATE: u8 = 4;
pub const RESTORE_STATE: u8 = 5;
pub const HOST_REPLY: u8 = 20;
// plugin -> editor
pub const DONE: u8 = 10;
pub const LOG: u8 = 11;
pub const SCENE_NAMES: u8 = 12;
pub const SCENE_RENAME: u8 = 13;
pub const ASSET_READ: u8 = 14;

/// The UI tree's types in plain Rust (the WebAssembly build uses the ones generated from the WIT: the same shape).
#[derive(Debug, Clone, PartialEq)]
pub enum Widget {
    Column,
    Row,
    Label(String),
    Button(Button),
}
#[derive(Debug, Clone, PartialEq)]
pub struct Button {
    pub id: String,
    pub text: String,
}
#[derive(Debug, Clone, PartialEq)]
pub struct Node {
    pub widget: Widget,
    pub children: Vec<u32>,
}

#[derive(Default)]
pub struct Writer(pub Vec<u8>);

impl Writer {
    pub fn tag(tag: u8) -> Writer {
        Writer(vec![tag])
    }
    pub fn u8(&mut self, v: u8) -> &mut Self {
        self.0.push(v);
        self
    }
    pub fn u32(&mut self, v: u32) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    pub fn bytes(&mut self, v: &[u8]) -> &mut Self {
        self.u32(v.len() as u32);
        self.0.extend_from_slice(v);
        self
    }
    pub fn str(&mut self, v: &str) -> &mut Self {
        self.bytes(v.as_bytes())
    }
    pub fn tree(&mut self, nodes: &[Node]) -> &mut Self {
        self.u32(nodes.len() as u32);
        for node in nodes {
            match &node.widget {
                Widget::Column => {
                    self.u8(0);
                }
                Widget::Row => {
                    self.u8(1);
                }
                Widget::Label(text) => {
                    self.u8(2).str(text);
                }
                Widget::Button(b) => {
                    self.u8(3).str(&b.id).str(&b.text);
                }
            }
            self.u32(node.children.len() as u32);
            for &child in &node.children {
                self.u32(child);
            }
        }
        self
    }
}

pub struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

type Decoded<T> = Result<T, &'static str>;

impl<'a> Reader<'a> {
    pub fn new(bytes: &'a [u8]) -> Reader<'a> {
        Reader { bytes, at: 0 }
    }
    fn take(&mut self, n: usize) -> Decoded<&'a [u8]> {
        let end = self.at.checked_add(n).filter(|&e| e <= self.bytes.len()).ok_or("the message is cut short")?;
        let slice = &self.bytes[self.at..end];
        self.at = end;
        Ok(slice)
    }
    pub fn u8(&mut self) -> Decoded<u8> {
        Ok(self.take(1)?[0])
    }
    pub fn u32(&mut self) -> Decoded<u32> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    pub fn bytes(&mut self) -> Decoded<&'a [u8]> {
        let n = self.u32()? as usize;
        self.take(n)
    }
    pub fn str(&mut self) -> Decoded<String> {
        String::from_utf8(self.bytes()?.to_vec()).map_err(|_| "a string is not UTF-8")
    }
    pub fn tree(&mut self) -> Decoded<Vec<Node>> {
        let count = self.u32()? as usize;
        let mut nodes = Vec::with_capacity(count.min(1 << 16));
        for _ in 0..count {
            let widget = match self.u8()? {
                0 => Widget::Column,
                1 => Widget::Row,
                2 => Widget::Label(self.str()?),
                3 => Widget::Button(Button { id: self.str()?, text: self.str()? }),
                _ => return Err("an unknown widget"),
            };
            let n = self.u32()? as usize;
            let mut children = Vec::with_capacity(n.min(1 << 16));
            for _ in 0..n {
                children.push(self.u32()?);
            }
            nodes.push(Node { widget, children });
        }
        Ok(nodes)
    }
    /// `result<T, string>`: a 0 byte then the value, or a 1 byte then the error.
    pub fn result<T>(&mut self, ok: impl FnOnce(&mut Self) -> Decoded<T>) -> Decoded<Result<T, String>> {
        Ok(if self.u8()? == 0 { Ok(ok(self)?) } else { Err(self.str()?) })
    }
}

pub fn write_frame(to: &mut impl Write, payload: &[u8]) -> io::Result<()> {
    to.write_all(&(payload.len() as u32).to_le_bytes())?;
    to.write_all(payload)?;
    to.flush()
}

pub fn read_frame(from: &mut impl Read) -> io::Result<Vec<u8>> {
    let mut len = [0u8; 4];
    from.read_exact(&mut len)?;
    let mut payload = vec![0u8; u32::from_le_bytes(len) as usize];
    from.read_exact(&mut payload)?;
    Ok(payload)
}
