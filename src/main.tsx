import React from "react";
import ReactDOM from "react-dom/client";
import "./fonts.css";
import "./ui/tokens.css";
import "./ui/base.css";
import "./ui/controls.css";
import "./ui/window.css";
import App from "./app/App";
import { designTask } from "./app/design";
import { drawings } from "./app/drawings";
import { library } from "./app/library";

// What the browser tests look at.
if (import.meta.env.DEV)
  Object.assign(globalThis, { bookloom: { library, designTask, drawings } });

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
