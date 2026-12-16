import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openProject, saveBoard, type Board, type Project } from "./api";

const LAST_PROJECT_KEY = "rpide.lastProject";

export function useProject() {
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async (path: string) => {
    try {
      setProject(await openProject(path));
      setError(null);
      localStorage.setItem(LAST_PROJECT_KEY, path);
    } catch (e) {
      setError(`プロジェクトを開けませんでした: ${e}`);
    }
  };

  useEffect(() => {
    const path = localStorage.getItem(LAST_PROJECT_KEY);
    if (path) void load(path);
  }, []);

  const choose = async () => {
    const path = await openDialog({
      directory: true,
      defaultPath: project?.path,
    });
    if (path) await load(path);
  };

  const setBoard = async (board: Board) => {
    if (!project) return;
    try {
      await saveBoard(project.path, board);
      setProject({ ...project, board });
      setError(null);
    } catch (e) {
      setError(`ボードの設定を保存できませんでした: ${e}`);
    }
  };

  return { project, error, choose, setBoard };
}
