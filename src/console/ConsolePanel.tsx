import { useState } from "react";
import { SquareTerminal, Usb, X } from "lucide-react";
import { SerialTab } from "./SerialTab";
import { openShell } from "./session";
import { TerminalView } from "./TerminalView";

type TabKind = "shell" | "serial";

interface Tab {
  id: number;
  kind: TabKind;
  title: string;
}

interface State {
  tabs: Tab[];
  activeId: number | null;
  nextId: number;
}

const KINDS = {
  shell: { label: "シェル", Icon: SquareTerminal },
  serial: { label: "シリアル", Icon: Usb },
};

function addTab({ tabs, nextId }: State, kind: TabKind): State {
  const label = KINDS[kind].label;
  const titles = tabs.map((tab) => tab.title);
  let number = 1;
  while (titles.includes(`${label} ${number}`)) number++;
  return {
    tabs: [...tabs, { id: nextId, kind, title: `${label} ${number}` }],
    activeId: nextId,
    nextId: nextId + 1,
  };
}

function closeTab(state: State, id: number): State {
  const index = state.tabs.findIndex((tab) => tab.id === id);
  const tabs = state.tabs.filter((tab) => tab.id !== id);
  const neighbor = tabs[Math.min(index, tabs.length - 1)];
  return {
    ...state,
    tabs,
    activeId: state.activeId === id ? (neighbor?.id ?? null) : state.activeId,
  };
}

const initialState = addTab({ tabs: [], activeId: null, nextId: 1 }, "shell");

export function ConsolePanel() {
  const [state, setState] = useState(initialState);
  const { tabs, activeId } = state;

  return (
    <section className="flex h-full flex-col" aria-label="コンソール">
      <div className="flex items-stretch border-b border-neutral-800 bg-neutral-950">
        <div role="tablist" className="flex min-w-0 overflow-x-auto">
          {tabs.map(({ id, kind, title }) => {
            const { Icon } = KINDS[kind];
            const active = id === activeId;
            return (
              <div
                key={id}
                className={`flex shrink-0 items-center border-r border-neutral-800 ${
                  active ? "bg-neutral-900" : "text-neutral-400"
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className="flex items-center gap-1.5 py-2 pl-3"
                  onClick={() => setState((s) => ({ ...s, activeId: id }))}
                >
                  <Icon size={14} />
                  {title}
                </button>
                <button
                  type="button"
                  aria-label={`${title}を閉じる`}
                  className="mx-1.5 rounded p-0.5 hover:bg-neutral-700"
                  onClick={() => setState((s) => closeTab(s, id))}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
        {(["shell", "serial"] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            className="shrink-0 px-3 py-2 text-neutral-400 hover:text-neutral-100"
            onClick={() => setState((s) => addTab(s, kind))}
          >
            ＋ {KINDS[kind].label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {tabs.map(({ id, kind }) => {
          const active = id === activeId;
          return (
            <div
              key={id}
              role="tabpanel"
              className={active ? "h-full" : "hidden"}
            >
              {kind === "serial" ? (
                <SerialTab active={active} />
              ) : (
                <div className="h-full p-1">
                  <TerminalView active={active} open={openShell} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
