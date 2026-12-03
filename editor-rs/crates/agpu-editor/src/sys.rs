//! The few process-level calls that differ between macOS (libc) and Windows (Win32): CPU time, peak memory, child
//! processes, a time stamp for file names, the LAN address.

/// Seconds of CPU this process has used (user + system).
pub fn cpu_seconds() -> f64 {
    #[cfg(unix)]
    {
        let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
        unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
        let t = |tv: libc::timeval| tv.tv_sec as f64 + tv.tv_usec as f64 / 1e6;
        t(usage.ru_utime) + t(usage.ru_stime)
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::FILETIME;
        use windows_sys::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};
        let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
        let (mut created, mut exited, mut kernel, mut user) = (zero, zero, zero, zero);
        // SAFETY: the current process's pseudo handle and four FILETIMEs to fill
        if unsafe { GetProcessTimes(GetCurrentProcess(), &mut created, &mut exited, &mut kernel, &mut user) } == 0 {
            return 0.0;
        }
        let s = |t: FILETIME| ((t.dwHighDateTime as u64) << 32 | t.dwLowDateTime as u64) as f64 / 1e7;
        s(kernel) + s(user)
    }
}

/// The process's peak resident memory, in MiB.
pub fn peak_memory_mb() -> f64 {
    #[cfg(target_os = "macos")]
    {
        let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
        unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
        usage.ru_maxrss as f64 / (1 << 20) as f64
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
        unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
        usage.ru_maxrss as f64 / 1024.0
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
        use windows_sys::Win32::System::Threading::GetCurrentProcess;
        let mut counters: PROCESS_MEMORY_COUNTERS = unsafe { std::mem::zeroed() };
        counters.cb = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
        // SAFETY: the current process and a counters struct of the size it says
        if unsafe { GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, counters.cb) } == 0 {
            return 0.0;
        }
        counters.PeakWorkingSetSize as f64 / (1 << 20) as f64
    }
}

/// Asks a process to end (SIGTERM; on Windows TerminateProcess, there is no polite signal for a console-less child).
pub fn terminate(pid: u32) {
    #[cfg(unix)]
    // SAFETY: plain kill(2)
    unsafe {
        libc::kill(pid as i32, libc::SIGTERM);
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_TERMINATE, TerminateProcess};
        // SAFETY: a handle we open, use and close
        unsafe {
            let process = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if !process.is_null() {
                TerminateProcess(process, 1);
                CloseHandle(process);
            }
        }
    }
}

/// The processes this one started that are still running.
pub fn child_processes() -> Vec<u32> {
    #[cfg(unix)]
    {
        let out = std::process::Command::new("pgrep").args(["-P", &std::process::id().to_string()]).output();
        let mut pids: Vec<u32> = out.map(|o| String::from_utf8_lossy(&o.stdout).lines().filter_map(|l| l.trim().parse().ok()).collect()).unwrap_or_default();
        // pgrep itself was a child while it ran
        pids.retain(|pid| unsafe { libc::kill(*pid as i32, 0) } == 0);
        pids
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS};
        let me = std::process::id();
        let mut pids = Vec::new();
        // SAFETY: a process snapshot walked with an entry of the size it says, then closed
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE {
                return pids;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
            let mut more = Process32FirstW(snapshot, &mut entry) != 0;
            while more {
                if entry.th32ParentProcessID == me {
                    pids.push(entry.th32ProcessID);
                }
                more = Process32NextW(snapshot, &mut entry) != 0;
            }
            CloseHandle(snapshot);
        }
        pids
    }
}

/// The local time as `2026-12-03_14-05-09` (for file names).
pub fn local_stamp() -> String {
    #[cfg(unix)]
    {
        let mut now: libc::time_t = 0;
        let mut parts: libc::tm = unsafe { std::mem::zeroed() };
        let mut stamp = [0u8; 32];
        // SAFETY: plain libc time calls with buffers of the right size
        let n = unsafe {
            libc::time(&mut now);
            libc::localtime_r(&now, &mut parts);
            libc::strftime(stamp.as_mut_ptr().cast(), stamp.len(), c"%Y-%m-%d_%H-%M-%S".as_ptr(), &parts)
        };
        String::from_utf8_lossy(&stamp[..n]).into_owned()
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::SystemInformation::GetLocalTime;
        // SAFETY: fills a SYSTEMTIME
        let t = unsafe {
            let mut t = std::mem::zeroed();
            GetLocalTime(&mut t);
            t
        };
        format!("{:04}-{:02}-{:02}_{:02}-{:02}-{:02}", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond)
    }
}

/// An entry point of the engine library looked up at run time (null when this build of the library has none), so the
/// editor runs against an older library too.
pub fn engine_symbol(name: &std::ffi::CStr) -> *mut std::ffi::c_void {
    #[cfg(unix)]
    {
        unsafe extern "C" {
            fn dlsym(handle: *mut std::ffi::c_void, symbol: *const std::ffi::c_char) -> *mut std::ffi::c_void;
        }
        /// RTLD_DEFAULT on macOS: every image loaded into the process (libsgpu.dylib is linked).
        const RTLD_DEFAULT: *mut std::ffi::c_void = -2isize as *mut std::ffi::c_void;
        // SAFETY: dlsym with a nul-terminated name
        unsafe { dlsym(RTLD_DEFAULT, name.as_ptr()) }
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
        let module: Vec<u16> = "sgpu.dll\0".encode_utf16().collect();
        // SAFETY: sgpu.dll is linked (loaded with the exe); a nul-terminated name
        unsafe {
            let library = GetModuleHandleW(module.as_ptr());
            if library.is_null() {
                return std::ptr::null_mut();
            }
            GetProcAddress(library, name.as_ptr().cast()).map_or(std::ptr::null_mut(), |f| f as *mut std::ffi::c_void)
        }
    }
}

/// A canonical path without Windows' verbatim prefix (`\\?\C:\...`), which C code joining `/` paths cannot use.
pub fn plain(path: std::path::PathBuf) -> std::path::PathBuf {
    match path.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
        Some(rest) if !rest.starts_with("UNC\\") => std::path::PathBuf::from(rest),
        _ => path,
    }
}

/// Windows has no HOME: the rest of the editor (and the tools it starts) read it, so it is set from USERPROFILE. The
/// runtime finds the GPU# compiler beside sgpu.dll, which here is a copy in target/: SGPU_GSC points it at the
/// checkout's build/gsharp. Call first thing in main, before any thread exists.
pub fn prepare_env() {
    #[cfg(windows)]
    {
        if std::env::var_os("HOME").is_none() {
            if let Some(profile) = std::env::var_os("USERPROFILE") {
                // SAFETY: main, before any other thread
                unsafe { std::env::set_var("HOME", profile) };
            }
        }
        if std::env::var_os("SGPU_GSC").is_none() {
            let gsc = crate::project::repo().join("build").join("gsharp").join("gsc.exe");
            if gsc.exists() {
                // SAFETY: as above
                unsafe { std::env::set_var("SGPU_GSC", gsc) };
            }
        }
    }
}
