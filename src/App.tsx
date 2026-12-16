import { useState } from "react";
import {
  ConsolePanel,
  initialTabs,
  showBuildTab,
} from "./console/ConsolePanel";
import { ProjectBar } from "./project/ProjectBar";
import { useBuild } from "./project/useBuild";
import { useProject } from "./project/useProject";

function App() {
  const projectState = useProject();
  const build = useBuild(projectState.project);
  const [tabs, setTabs] = useState(initialTabs);

  const start = (thenFlash: boolean) => {
    setTabs(showBuildTab);
    build.start(thenFlash);
  };

  return (
    <main className="flex h-screen flex-col">
      <ProjectBar projectState={projectState} build={build} onStart={start} />
      <div className="min-h-0 flex-1">
        <ConsolePanel state={tabs} setState={setTabs} build={build.console} />
      </div>
    </main>
  );
}

export default App;
