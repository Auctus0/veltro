import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ToastProvider } from "@veltro/ui";
import "@veltro/ui/styles";
import "./styles/grid.css";
import App from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>
);
