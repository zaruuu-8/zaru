import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./app/App";
import { StatusCapsule } from "./features/capsule/StatusCapsule";
import { QuickBar } from "./features/quickbar/QuickBar";
import "./styles/global.css";

const queryClient = new QueryClient();
// The always-on-top status capsule is a second window loading index.html#capsule.
const isCapsule = window.location.hash === "#capsule";
// The ⌥Space quick bar is a third window: index.html#quickbar.
const isQuickBar = window.location.hash === "#quickbar";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isCapsule ? (
      <StatusCapsule />
    ) : isQuickBar ? (
      <QuickBar />
    ) : (
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    )}
  </React.StrictMode>
);
