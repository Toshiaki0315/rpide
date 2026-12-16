//! Pico SDK projects and the board each one is built for.

use std::{
    fs, io,
    path::{Path, PathBuf},
    time::SystemTime,
};

use serde::{Deserialize, Serialize};

const SETTINGS_FILE: &str = ".rpide.json";

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub enum Board {
    #[default]
    #[serde(rename = "pico")]
    Pico,
    #[serde(rename = "pico_w")]
    PicoW,
    #[serde(rename = "pico2")]
    Pico2,
    #[serde(rename = "pico2_w")]
    Pico2W,
}

impl Board {
    const ALL: [Board; 4] = [Board::Pico, Board::PicoW, Board::Pico2, Board::Pico2W];

    /// The value of `PICO_BOARD` in the Pico SDK.
    pub fn sdk_name(self) -> &'static str {
        match self {
            Board::Pico => "pico",
            Board::PicoW => "pico_w",
            Board::Pico2 => "pico2",
            Board::Pico2W => "pico2_w",
        }
    }

    /// Each board has its own directory, so switching does not rebuild everything.
    pub fn build_dir(self, project: &Path) -> PathBuf {
        project.join(format!("build_{}", self.sdk_name()))
    }
}

#[derive(Serialize, Deserialize)]
struct Settings {
    board: Board,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    path: PathBuf,
    name: String,
    board: Board,
    has_cmake_lists: bool,
}

#[tauri::command(async)]
pub fn project_open(path: PathBuf) -> Result<Project, String> {
    open(path).map_err(|e| e.to_string())
}

fn open(path: PathBuf) -> anyhow::Result<Project> {
    fs::read_dir(&path)?;
    let cmake_lists = read_optional(&path.join("CMakeLists.txt"))?;
    let board = match read_optional(&path.join(SETTINGS_FILE))? {
        Some(settings) => {
            serde_json::from_str::<Settings>(&settings)
                .map_err(|e| anyhow::anyhow!("{SETTINGS_FILE}: {e}"))?
                .board
        }
        None => cmake_lists
            .as_deref()
            .and_then(board_from_cmake)
            .unwrap_or_default(),
    };
    Ok(Project {
        name: path
            .file_name()
            .unwrap_or(path.as_os_str())
            .to_string_lossy()
            .into_owned(),
        board,
        has_cmake_lists: cmake_lists.is_some(),
        path,
    })
}

fn read_optional(path: &Path) -> io::Result<Option<String>> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Reads `set(PICO_BOARD <name> ...)`, as written by the Pico VS Code extension.
fn board_from_cmake(text: &str) -> Option<Board> {
    text.lines().find_map(|line| {
        let arguments = line.trim().strip_prefix("set(")?;
        let mut words = arguments.split([' ', ')']).filter(|w| !w.is_empty());
        if words.next()? != "PICO_BOARD" {
            return None;
        }
        let name = words.next()?.trim_matches('"');
        Board::ALL.into_iter().find(|b| b.sdk_name() == name)
    })
}

#[tauri::command(async)]
pub fn project_set_board(path: PathBuf, board: Board) -> Result<(), String> {
    let json = serde_json::to_string_pretty(&Settings { board }).map_err(|e| e.to_string())?;
    fs::write(path.join(SETTINGS_FILE), json + "\n").map_err(|e| e.to_string())
}

/// Lists the UF2 files built for a board, newest first, relative to the project.
#[tauri::command(async)]
pub fn firmware_list(path: PathBuf, board: Board) -> Result<Vec<PathBuf>, String> {
    let mut found = Vec::new();
    find_firmware(&board.build_dir(&path), &mut found).map_err(|e| e.to_string())?;
    found.sort_by(|a, b| b.cmp(a));
    Ok(found
        .into_iter()
        .filter_map(|(_, file)| Some(file.strip_prefix(&path).ok()?.to_owned()))
        .collect())
}

fn find_firmware(dir: &Path, found: &mut Vec<(SystemTime, PathBuf)>) -> io::Result<()> {
    let entries = match fs::read_dir(dir) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        entries => entries?,
    };
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            // Neither holds firmware of the project, and both can be large.
            if !path.ends_with("CMakeFiles") && !path.ends_with("_deps") {
                find_firmware(&path, found)?;
            }
        } else if path.extension().is_some_and(|e| e == "uf2") {
            found.push((entry.metadata()?.modified()?, path));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn remembers_the_board() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_owned();
        let project = open(path.clone()).unwrap();
        assert_eq!(project.board, Board::Pico);
        assert!(!project.has_cmake_lists);

        let cmake = "# set(PICO_BOARD pico_w)\nset(PICO_BOARD pico2 CACHE STRING \"Board type\")\n";
        fs::write(path.join("CMakeLists.txt"), cmake).unwrap();
        let project = open(path.clone()).unwrap();
        assert_eq!(project.board, Board::Pico2);
        assert!(project.has_cmake_lists);

        project_set_board(path.clone(), Board::Pico2W).unwrap();
        assert_eq!(open(path.clone()).unwrap().board, Board::Pico2W);

        fs::write(path.join(SETTINGS_FILE), r#"{"board":"unknown"}"#).unwrap();
        assert!(open(path).unwrap_err().to_string().contains(SETTINGS_FILE));
    }

    #[test]
    fn board_names_match_the_sdk() {
        for board in Board::ALL {
            let json = serde_json::to_string(&board).unwrap();
            assert_eq!(json, format!("{:?}", board.sdk_name()));
        }
    }

    #[test]
    fn lists_firmware_of_the_selected_board() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path();
        assert!(firmware_list(path.into(), Board::Pico).unwrap().is_empty());

        let add = |name: &str, age: u64| {
            let file = path.join(name);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            let modified = SystemTime::now() - Duration::from_secs(age);
            fs::File::create(file)
                .unwrap()
                .set_modified(modified)
                .unwrap();
        };
        add("build_pico/old.uf2", 20);
        add("build_pico/apps/new.uf2", 10);
        add("build_pico/app.elf", 0);
        add("build_pico/_deps/picotool/test.uf2", 0);
        add("build_pico2/other.uf2", 0);
        assert_eq!(
            firmware_list(path.into(), Board::Pico).unwrap(),
            ["build_pico/apps/new.uf2", "build_pico/old.uf2"].map(PathBuf::from)
        );
    }
}
