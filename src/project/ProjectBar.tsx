import { Download, FolderOpen, Hammer, Square } from "lucide-react";
import { controlClass } from "../ui";
import { BOARDS, type Board } from "./api";
import type { Build } from "./useBuild";
import type { useProject } from "./useProject";

interface Props {
  projectState: ReturnType<typeof useProject>;
  build: Build;
  onStart: (thenFlash: boolean) => void;
}

export function ProjectBar({ projectState, build, onStart }: Props) {
  const { project, error, choose, setBoard } = projectState;
  const { running, files, file } = build;
  const canBuild = project?.hasCmakeLists && !running;

  const status =
    error ??
    (project && !project.hasCmakeLists
      ? "CMakeLists.txtがありません。今はC/C++のプロジェクトだけに対応しています"
      : build.message);

  return (
    <header className="flex flex-wrap items-center gap-2 border-b border-neutral-800 bg-neutral-950 px-2 py-1.5">
      <button
        type="button"
        className={controlClass}
        disabled={running}
        title={project?.path}
        onClick={() => void choose()}
      >
        <FolderOpen size={14} />
        {project?.name ?? "プロジェクトを開く"}
      </button>
      <select
        aria-label="ボード"
        className={controlClass}
        disabled={!project || running}
        value={project?.board ?? BOARDS[0].id}
        onChange={(e) => void setBoard(e.target.value as Board)}
      >
        {BOARDS.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
      {running ? (
        <button type="button" className={controlClass} onClick={build.cancel}>
          <Square size={14} />
          中止
        </button>
      ) : (
        <>
          <button
            type="button"
            className={controlClass}
            disabled={!canBuild}
            onClick={() => onStart(false)}
          >
            <Hammer size={14} />
            ビルド
          </button>
          <button
            type="button"
            className={controlClass}
            disabled={!canBuild}
            onClick={() => onStart(true)}
          >
            <Download size={14} />
            ビルドして書き込む
          </button>
        </>
      )}
      {files.length > 1 && (
        <select
          aria-label="書き込むUF2"
          className={controlClass}
          disabled={running}
          value={file ?? ""}
          onChange={(e) => build.selectFile(e.target.value)}
        >
          <option value="" disabled>
            書き込むUF2を選択
          </option>
          {files.map((name) => (
            <option key={name} value={name}>
              {name.split("/").slice(1).join("/")}
            </option>
          ))}
        </select>
      )}
      <span role="status" className="text-neutral-400">
        {status}
      </span>
    </header>
  );
}
