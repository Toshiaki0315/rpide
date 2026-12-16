import { useEffect, useRef, useState } from "react";
import {
  listSerialPorts,
  resetToBootsel,
  type OpenSession,
  type SessionEnd,
} from "../console/session";
import { listFirmware, openBuild, openFlash, type Project } from "./api";

interface Job {
  step: "build" | "reset" | "flash";
  thenFlash: boolean;
  /** The command shown in the build tab. */
  open: OpenSession | null;
}

const STEP_MESSAGES: Record<Job["step"], string> = {
  build: "ビルドしています…",
  reset: "Picoを書き込みモードにしています…",
  flash: "書き込んでいます…",
};

/** Runs builds, and optionally writes the result to the connected board. */
export function useBuild(project: Project | null) {
  const [job, setJob] = useState<Job | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  /** Changes when a job is started or cancelled, to drop outdated results. */
  const run = useRef(0);

  // With several programs in a project, the user has to pick one.
  const pickFirmware = (files: string[]) =>
    files.length === 1
      ? files[0]
      : (files.find((file) => file === selected) ?? null);

  useEffect(() => {
    setFiles([]);
    setMessage(null);
    if (!project) return;
    let outdated = false;
    listFirmware(project).then(
      (found) => {
        if (!outdated) setFiles(found);
      },
      () => {
        // Not worth a message, because building reports the same problem.
      },
    );
    return () => {
      outdated = true;
    };
  }, [project]);

  const stop = (message: string) => {
    run.current++;
    setJob(null);
    setMessage(message);
  };

  const start = (thenFlash: boolean) => {
    if (!project) return;
    run.current++;
    setMessage(null);
    setJob({ step: "build", thenFlash, open: openBuild(project) });
  };

  const flash = async (project: Project, file: string) => {
    const current = run.current;
    setJob({ step: "reset", thenFlash: true, open: null });
    try {
      const picos = (await listSerialPorts()).filter((port) => port.isPico);
      if (current !== run.current) return;
      if (picos.length > 1) {
        stop("Picoが複数つながっています。書き込む1台だけにしてください");
        return;
      }
      // Without a port, the board is in BOOTSEL mode already or has no USB
      // serial. The flash command waits for the user in the second case.
      if (picos.length === 1) await resetToBootsel(picos[0].path);
    } catch (error) {
      if (current === run.current) {
        stop(`書き込みモードにできませんでした: ${error}`);
      }
      return;
    }
    if (current !== run.current) return;
    setJob({ step: "flash", thenFlash: true, open: openFlash(project, file) });
  };

  const onClosed = async ({ exitCode }: SessionEnd) => {
    if (!project || !job) return;
    if (exitCode !== 0) {
      stop(
        job.step === "flash"
          ? "書き込みに失敗しました"
          : "ビルドに失敗しました",
      );
      return;
    }
    if (job.step === "flash") {
      stop("書き込みました");
      return;
    }

    const current = run.current;
    let found: string[];
    try {
      found = await listFirmware(project);
    } catch (error) {
      if (current === run.current) stop(`UF2を探せませんでした: ${error}`);
      return;
    }
    if (current !== run.current) return;
    setFiles(found);
    if (!job.thenFlash) {
      stop("ビルドしました");
    } else if (found.length === 0) {
      stop("UF2がありません。pico_add_extra_outputsを確認してください");
    } else {
      const file = pickFirmware(found);
      if (file) await flash(project, file);
      else stop("書き込むUF2を選んで、もう一度実行してください");
    }
  };

  return {
    running: job !== null,
    message: job ? STEP_MESSAGES[job.step] : message,
    files,
    file: pickFirmware(files),
    selectFile: setSelected,
    start,
    cancel: () => stop("中止しました"),
    console: { open: job?.open ?? null, onClosed },
  };
}

export type Build = ReturnType<typeof useBuild>;
