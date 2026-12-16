import { invoke } from "@tauri-apps/api/core";
import { openSession, type OpenSession } from "../console/session";

/** Values of `PICO_BOARD` in the Pico SDK. */
export type Board = "pico" | "pico_w" | "pico2" | "pico2_w";

export const BOARDS: { id: Board; label: string }[] = [
  { id: "pico", label: "Pico" },
  { id: "pico_w", label: "Pico W" },
  { id: "pico2", label: "Pico 2" },
  { id: "pico2_w", label: "Pico 2 W" },
];

export interface Project {
  path: string;
  name: string;
  board: Board;
  hasCmakeLists: boolean;
}

export const openProject = (path: string) =>
  invoke<Project>("project_open", { path });

export const saveBoard = (path: string, board: Board) =>
  invoke<void>("project_set_board", { path, board });

/** UF2 files relative to the project, newest first. */
export const listFirmware = ({ path, board }: Project) =>
  invoke<string[]>("firmware_list", { path, board });

export const openBuild =
  ({ path, board }: Project): OpenSession =>
  (size, events) =>
    openSession("build_open", { path, board, ...size }, events);

export const openFlash =
  ({ path }: Project, firmware: string): OpenSession =>
  (size, events) =>
    openSession("flash_open", { path, firmware, ...size }, events);
