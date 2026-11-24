import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/shell.css";
import { AppShell } from "./shell/AppShell";

createRoot(document.getElementById("root")!).render(<AppShell />);
