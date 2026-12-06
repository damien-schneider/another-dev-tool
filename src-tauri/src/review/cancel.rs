use std::os::unix::process::CommandExt as _;
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use crate::error::{AppError, AppResult};

/// Stops a preparation: the running `git`/`gh` child and everything it spawned.
#[derive(Debug, Clone, Default)]
pub struct Cancel(Arc<Inner>);

#[derive(Debug, Default)]
struct Inner {
    cancelled: AtomicBool,
    group: Mutex<Option<i32>>,
}

impl Cancel {
    pub fn cancel(&self) {
        self.0.cancelled.store(true, Ordering::SeqCst);
        if let Ok(group) = self.0.group.lock() {
            if let Some(pid) = *group {
                kill_group(pid);
            }
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.cancelled.load(Ordering::SeqCst)
    }

    pub fn check(&self) -> AppResult<()> {
        if self.is_cancelled() {
            return Err(AppError::internal("Cancelled"));
        }
        Ok(())
    }

    /// Runs the command in its own process group so `gh` takes its `git` children down with it.
    pub fn output(&self, command: &mut Command) -> AppResult<Output> {
        self.check()?;
        let child = command
            .process_group(0)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        if let Ok(mut group) = self.0.group.lock() {
            let pid = i32::try_from(child.id()).ok();
            if let (Some(pid), true) = (pid, self.is_cancelled()) {
                kill_group(pid);
            }
            *group = pid;
        }
        let output = child.wait_with_output();
        if let Ok(mut group) = self.0.group.lock() {
            *group = None;
        }
        self.check()?;
        Ok(output?)
    }
}

fn kill_group(pid: i32) {
    // SAFETY: signals the process group this token spawned; no memory is shared.
    unsafe {
        libc::kill(-pid, libc::SIGTERM);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancelling_stops_a_running_child() {
        let cancel = Cancel::default();
        let stopper = cancel.clone();
        let started = std::time::Instant::now();

        let canceller = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(100));
            stopper.cancel();
        });
        let result = cancel.output(Command::new("sleep").arg("10"));
        canceller.join().unwrap();

        assert!(result.is_err());
        assert!(started.elapsed() < std::time::Duration::from_secs(5));
    }
}
