//! `agpu`: the project command line for agents and scripts. Libraries today; every command prints text, or JSON with
//! `--json`. Exit codes: 0 = done, 1 = it failed (the reason on stderr), 2 = bad usage.

use agpu_project::{Options, ops, resolve_with};
use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str = "usage: agpu <command> [--project <folder>] [--json] [--offline] [--cache <folder>]

  library add <path:folder | git:url[#tag|branch|commit]>   add a library to agpu.json, resolve, write agpu.lock
  library remove <name>                                     remove it, resolve
  library update [name]                                     look up git revisions again and pin the newest
  library list                                              every resolved library and what it brings
  resolve                                                   resolve agpu.json: fetch what is missing, write agpu.lock
                                                            and .sgpu/libraries.json
  resolve --watch                                           then stay up and follow the game code of path: libraries:
                                                            an edit under a library's Code/ rewrites the project's
                                                            Code/_libraries.gs, which a running game hot-reloads

  --project  the project folder (default: the current folder); `path:` is relative to it
  --offline   never run git: a git library missing from the cache is an error
  --cache     where git libraries are kept (default: AGPU_LIBRARIES_DIR, else the per-user folder)";

fn main() -> ExitCode {
    let mut words: Vec<String> = Vec::new();
    let (mut project, mut json, mut watch, mut options) = (PathBuf::from("."), false, false, Options::default());
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => json = true,
            "--watch" => watch = true,
            "--offline" => options.offline = true,
            "--project" | "--cache" => {
                let Some(value) = args.next() else {
                    eprintln!("{arg} needs a folder\n\n{USAGE}");
                    return ExitCode::from(2);
                };
                if arg == "--project" { project = PathBuf::from(value) } else { options.cache_dir = PathBuf::from(value) }
            }
            "-h" | "--help" | "help" => {
                println!("{USAGE}");
                return ExitCode::SUCCESS;
            }
            other if other.starts_with("--") => {
                eprintln!("unknown option {other}\n\n{USAGE}");
                return ExitCode::from(2);
            }
            _ => words.push(arg),
        }
    }
    if !project.is_dir() {
        eprintln!("error: the project folder {} does not exist", project.display());
        return ExitCode::from(1);
    }
    let words: Vec<&str> = words.iter().map(String::as_str).collect();
    let (command, rest): (String, &[&str]) = match words.as_slice() {
        ["library", verb, rest @ ..] => (format!("library.{verb}"), rest),
        ["resolve", rest @ ..] => ("library.resolve".to_string(), rest),
        _ => {
            eprintln!("{USAGE}");
            return ExitCode::from(2);
        }
    };
    if !ops::COMMANDS.iter().any(|(id, _)| *id == command) {
        eprintln!("unknown command `{}`\n\n{USAGE}", words.join(" "));
        return ExitCode::from(2);
    }
    if json {
        // the operation first (its text is dropped), then the state after it
        let done = match command.as_str() {
            "library.list" | "library.resolve" => Ok(String::new()),
            _ => ops::run_command(&project, &command, rest, &options),
        };
        let listing = match command.as_str() {
            "library.list" | "library.resolve" => ops::listing_of(&resolve_with(&project, &options)),
            _ => ops::list(&project, &Options { offline: true, ..options.clone() }),
        };
        let mut out = ops::listing_json(&listing);
        out["ok"] = (done.is_ok() && listing.errors.is_empty()).into();
        if let Err(e) = &done {
            out["error"] = e.clone().into();
        }
        println!("{}", serde_json::to_string_pretty(&out).unwrap());
        return if out["ok"] == true { ExitCode::SUCCESS } else { ExitCode::from(1) };
    }
    match ops::run_command(&project, &command, rest, &options) {
        Ok(text) => {
            println!("{text}");
            if watch && command == "library.resolve" {
                println!("watching the Code/ of path: libraries (Ctrl-C to stop)");
                let watcher = agpu_project::CodeWatch::start(&project, &options, std::time::Duration::from_millis(250));
                loop {
                    match watcher.wait(std::time::Duration::from_secs(3600)) {
                        Some(agpu_project::WatchEvent::CodeChanged) => println!("library code changed: Code/_libraries.gs rewritten"),
                        Some(agpu_project::WatchEvent::Resolved(errors)) if errors.is_empty() => println!("agpu.json changed: resolved again"),
                        Some(agpu_project::WatchEvent::Resolved(errors)) => println!("agpu.json changed: {}", errors.join("; ")),
                        None => {}
                    }
                }
            }
            // `list` and `remove` print resolve errors inside their text: they still fail the command
            if text.lines().any(|l| l.starts_with("error: ")) { ExitCode::from(1) } else { ExitCode::SUCCESS }
        }
        Err(e) if e.starts_with("usage:") => {
            eprintln!("{e}");
            ExitCode::from(2)
        }
        Err(e) => {
            eprintln!("error: {e}");
            ExitCode::from(1)
        }
    }
}
