// A console executable makes cmd and PowerShell wait for the GUI binary and inherit its streams.
use std::{env, io, process::Command};

fn main() -> io::Result<()> {
    let exe = env::current_exe()?;
    let app = exe
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("liteexplorer.exe");
    let mut command = Command::new(app);
    if env::args_os().len() == 1 {
        command.arg("--help");
    } else {
        command.args(env::args_os().skip(1));
    }
    std::process::exit(command.status()?.code().unwrap_or(1));
}
