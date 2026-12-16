import "./polyfills";
import { render } from "preact";
import "./ui/styles.css";
import { App } from "./ui/App";
import { createXtermView } from "./ui/xterm-view";
import type { Services } from "./ui/services";

async function boot(): Promise<Services> {
  // Demo mode: an in-browser fake herdr-core instead of SSH (loaded only when asked for).
  if (new URLSearchParams(location.search).has("demo") || import.meta.env.VITE_DEMO === "1") {
    const { createDemoServices } = await import("./demo");
    return createDemoServices();
  }
  const { createRealServices } = await import("./ui/real");
  return createRealServices();
}

void boot().then((services) => {
  render(<App services={services} createView={createXtermView} />, document.getElementById("app")!);
});
