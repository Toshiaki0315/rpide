import type { Dispatch, SetStateAction } from "react";
import { Hammer, SquareTerminal, Usb, X } from "lucide-react";
import { SerialTab } from "./SerialTab";
import { openShell, type OpenSession, type SessionEnd } from "./session";
import { TerminalView } from "./TerminalView";

type TabKind = "build" | "shell" | "serial";

interface Tab {
  id: number;
  kind: TabKind;
  title: string;
}

export interface ConsoleTabs {
  tabs: Tab[];
  activeId: number;
  nextId: number;
}

interface Props {
  state: ConsoleTabs;
  setState: Dispatch<SetStateAction<ConsoleTabs>>;
  build: {
    open: OpenSession | null;
    onClosed: (end: SessionEnd) => void;
  };
}

const KINDS = {
  build: { label: "ビルド", Icon: Hammer },
  shell: { label: "シェル", Icon: SquareTerminal },
  serial: { label: "シリアル", Icon: Usb },
};

function addTab({ tabs, nextId }: ConsoleTabs, kind: TabKind): ConsoleTabs {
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

function closeTab(state: ConsoleTabs, id: number): ConsoleTabs {
  const index = state.tabs.findIndex((tab) => tab.id === id);
  const tabs = state.tabs.filter((tab) => tab.id !== id);
  const neighbor = tabs[Math.min(index, tabs.length - 1)];
  return {
    ...state,
    tabs,
    activeId: state.activeId === id ? neighbor.id : state.activeId,
  };
}

/** There is always exactly one build tab, which cannot be closed. */
const BUILD_TAB: Tab = { id: 0, kind: "build", title: KINDS.build.label };

export const initialTabs = addTab(
  { tabs: [BUILD_TAB], activeId: BUILD_TAB.id, nextId: 1 },
  "shell",
);

export const showBuildTab = (state: ConsoleTabs): ConsoleTabs => ({
  ...state,
  activeId: BUILD_TAB.id,
});

export function ConsolePanel({ state, setState, build }: Props) {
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
                  className="flex items-center gap-1.5 px-3 py-2"
                  onClick={() => setState((s) => ({ ...s, activeId: id }))}
                >
                  <Icon size={14} />
                  {title}
                </button>
                {kind !== "build" && (
                  <button
                    type="button"
                    aria-label={`${title}を閉じる`}
                    className="-ml-1.5 mr-1.5 rounded p-0.5 hover:bg-neutral-700"
                    onClick={() => setState((s) => closeTab(s, id))}
                  >
                    <X size={12} />
                  </button>
                )}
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
                  {kind === "build" ? (
                    <TerminalView active={active} {...build} />
                  ) : (
                    <TerminalView active={active} open={openShell} />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
