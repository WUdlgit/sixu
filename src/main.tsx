import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/shell.css";
import { applyAppearance, loadAppearance } from "./styles/appearance";
import { AppShell } from "./shell/AppShell";

applyAppearance(loadAppearance());

createRoot(document.getElementById("root")!).render(<AppShell />);
