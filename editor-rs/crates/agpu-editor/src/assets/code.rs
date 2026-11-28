//! Colours for the read-only source preview of the details pane: GPU# (C#-like), GLSL and JSON. A small hand-written
//! scanner, line by line: comments, strings, attributes, preprocessor lines, keywords, types, numbers. Enough to read
//! a component at a glance; it is not a parser.
use std::ops::Range;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Language {
    CSharp,
    Glsl,
    Json,
    Plain,
}

impl Language {
    pub fn of(file_name: &str) -> Language {
        match file_name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).as_deref() {
            Some("gs" | "gsx" | "cs" | "java" | "kt" | "ts" | "js" | "mjs" | "go" | "rs" | "cpp" | "hpp" | "c" | "h") => Language::CSharp,
            Some("glsl" | "frag" | "vert" | "comp" | "hlsl" | "shader") => Language::Glsl,
            Some("json") => Language::Json,
            _ => Language::Plain,
        }
    }
}

pub const COMMENT: u32 = 0x6a9955;
pub const STRING: u32 = 0xce9178;
pub const KEYWORD: u32 = 0x569cd6;
pub const TYPE: u32 = 0x4ec9b0;
pub const NUMBER: u32 = 0xb5cea8;
pub const ATTRIBUTE: u32 = 0xdcdcaa;
pub const KEY: u32 = 0x9cdcfe;
pub const PREPROCESSOR: u32 = 0xc586c0;

/// One line of the preview: its text (tabs as spaces) and the coloured byte ranges, in order, not overlapping.
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub text: String,
    pub spans: Vec<(Range<usize>, u32)>,
}

const CS_KEYWORDS: &[&str] = &[
    "public", "private", "protected", "internal", "static", "sealed", "abstract", "override", "virtual", "readonly", "const", "class", "struct", "enum", "interface", "namespace", "using", "new", "return", "if", "else", "for", "foreach", "while", "do", "switch", "case",
    "default", "break", "continue", "in", "out", "ref", "this", "base", "null", "true", "false", "get", "set", "var", "void", "with", "is", "as", "partial", "record", "import", "export", "function", "let", "fn", "func", "package", "impl", "pub", "use", "mut", "type",
];
const CS_TYPES: &[&str] = &["float", "int", "uint", "bool", "double", "string", "long", "byte", "short", "char", "object", "Vector2", "Vector3", "Vector4", "Rotation", "Color", "Angles", "Texture", "GameObject", "Entity", "GpuComponent", "CpuComponent", "MixedComponent", "Component", "Surface", "MathF", "Time"];
const GLSL_KEYWORDS: &[&str] = &[
    "if", "else", "for", "while", "do", "return", "break", "continue", "discard", "switch", "case", "default", "struct", "const", "uniform", "in", "out", "inout", "layout", "precision", "highp", "mediump", "lowp", "true", "false", "buffer", "readonly", "writeonly", "flat", "smooth",
    "varying", "attribute",
];
const GLSL_TYPES: &[&str] = &[
    "void", "float", "int", "uint", "bool", "vec2", "vec3", "vec4", "ivec2", "ivec3", "ivec4", "uvec2", "uvec3", "uvec4", "bvec2", "bvec3", "bvec4", "mat2", "mat3", "mat4", "sampler2D", "sampler3D", "samplerCube", "sampler2DArray", "image2D", "uimage2D", "double",
];

/// The first `max_lines` lines of a source text, coloured.
pub fn highlight(text: &str, language: Language, max_lines: usize) -> Vec<Line> {
    let mut out = Vec::new();
    let mut in_block = false;
    for raw in text.lines().take(max_lines) {
        let line = raw.replace('\t', "    ");
        let mut spans: Vec<(Range<usize>, u32)> = Vec::new();
        let bytes = line.as_bytes();
        let first = line.find(|c: char| !c.is_whitespace()).unwrap_or(line.len());
        let c_like = matches!(language, Language::CSharp | Language::Glsl);
        let mut i = 0;
        if !in_block && language == Language::Glsl && bytes.get(first) == Some(&b'#') {
            spans.push((first..line.len(), PREPROCESSOR));
            i = line.len();
        }
        if !in_block && language == Language::CSharp && bytes.get(first) == Some(&b'[') {
            // an attribute line: [Property, Range( 0, 400 )] ... up to the bracket that closes it
            let mut depth = 0;
            for (at, b) in bytes.iter().enumerate().skip(first) {
                match b {
                    b'[' => depth += 1,
                    b']' => {
                        depth -= 1;
                        if depth == 0 {
                            spans.push((first..at + 1, ATTRIBUTE));
                            i = at + 1;
                            break;
                        }
                    }
                    _ => {}
                }
            }
        }
        while i < bytes.len() {
            let b = bytes[i];
            if in_block {
                let end = line[i..].find("*/").map(|e| i + e + 2);
                spans.push((i..end.unwrap_or(line.len()), COMMENT));
                in_block = end.is_none();
                i = end.unwrap_or(line.len());
            } else if c_like && line[i..].starts_with("//") {
                spans.push((i..line.len(), COMMENT));
                break;
            } else if language == Language::Plain && b == b'#' && i == first {
                spans.push((i..line.len(), COMMENT));
                break;
            } else if c_like && line[i..].starts_with("/*") {
                in_block = true;
            } else if b == b'"' {
                let mut end = i + 1;
                while end < bytes.len() && bytes[end] != b'"' {
                    end += if bytes[end] == b'\\' { 2 } else { 1 };
                }
                let end = (end + 1).min(line.len());
                // a JSON string before a colon is a key
                let key = language == Language::Json && line[end..].trim_start().starts_with(':');
                if line.is_char_boundary(end) {
                    spans.push((i..end, if key { KEY } else { STRING }));
                }
                i = end;
            } else if b.is_ascii_digit() && (i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_')) {
                let mut end = i;
                while end < bytes.len() && (bytes[end].is_ascii_alphanumeric() || bytes[end] == b'.') {
                    end += 1;
                }
                spans.push((i..end, NUMBER));
                i = end;
            } else if b.is_ascii_alphabetic() || b == b'_' {
                let mut end = i;
                while end < bytes.len() && (bytes[end].is_ascii_alphanumeric() || bytes[end] == b'_') {
                    end += 1;
                }
                let word = &line[i..end];
                let color = match language {
                    Language::CSharp if CS_KEYWORDS.contains(&word) => Some(KEYWORD),
                    Language::CSharp if CS_TYPES.contains(&word) => Some(TYPE),
                    Language::Glsl if GLSL_KEYWORDS.contains(&word) => Some(KEYWORD),
                    Language::Glsl if GLSL_TYPES.contains(&word) => Some(TYPE),
                    Language::Json if matches!(word, "true" | "false" | "null") => Some(KEYWORD),
                    _ => None,
                };
                if let Some(color) = color {
                    spans.push((i..end, color));
                }
                i = end;
            } else {
                // one character (of any width)
                i += line[i..].chars().next().map(char::len_utf8).unwrap_or(1);
            }
        }
        out.push(Line { text: line, spans });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn colours(line: &Line) -> Vec<(&str, u32)> {
        line.spans.iter().map(|(r, c)| (&line.text[r.clone()], *c)).collect()
    }

    #[test]
    fn gpu_sharp() {
        let lines = highlight("/// <summary>Turns.</summary>\n[Title( \"Spinner\" )]\npublic sealed class Spinner : CpuComponent\n{\n\t[Property, Range( 0, 720 )] public float Speed { get; set; } = 90;   // degrees\n\t/* a\n\t b */ int x;\n}", Language::CSharp, 100);
        assert_eq!(colours(&lines[0]), [("/// <summary>Turns.</summary>", COMMENT)]);
        assert_eq!(colours(&lines[1]), [("[Title( \"Spinner\" )]", ATTRIBUTE)]);
        assert_eq!(colours(&lines[2]), [("public", KEYWORD), ("sealed", KEYWORD), ("class", KEYWORD), ("CpuComponent", TYPE)]);
        assert_eq!(colours(&lines[4])[0], ("[Property, Range( 0, 720 )]", ATTRIBUTE));
        assert!(colours(&lines[4]).contains(&("float", TYPE)) && colours(&lines[4]).contains(&("90", NUMBER)) && colours(&lines[4]).contains(&("// degrees", COMMENT)));
        assert_eq!(colours(&lines[5]), [("/* a", COMMENT)]);
        assert_eq!(colours(&lines[6]), [("     b */", COMMENT), ("int", TYPE)]);
    }

    #[test]
    fn glsl_and_json() {
        let lines = highlight("#version 450\nvec3 c = vec3( 1.0 ); // red", Language::Glsl, 10);
        assert_eq!(colours(&lines[0]), [("#version 450", PREPROCESSOR)]);
        assert_eq!(colours(&lines[1]), [("vec3", TYPE), ("vec3", TYPE), ("1.0", NUMBER), ("// red", COMMENT)]);
        let lines = highlight("{ \"name\": \"é floor\", \"on\": true, \"n\": 2 }", Language::Json, 10);
        assert_eq!(colours(&lines[0]), [("\"name\"", KEY), ("\"é floor\"", STRING), ("\"on\"", KEY), ("true", KEYWORD), ("\"n\"", KEY), ("2", NUMBER)]);
    }
}
