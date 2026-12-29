import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/plus-jakarta-sans";
import { App } from "./App";
import "./index.css";
import { aplicarTema, temaSalvo } from "./lib/tema";

aplicarTema(temaSalvo());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
