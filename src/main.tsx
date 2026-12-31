import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { validateEnv } from "@/lib/env";

validateEnv();

// Recover automatically if a lazy Vite chunk goes stale across dev/deploy restarts.
if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    const key = "taskflow.preloadReloadAt";
    const last = Number(sessionStorage.getItem(key) || "0");
    if (Date.now() - last > 5000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  });
}

// Defer analytics until the browser is idle so it never blocks first paint.
const scheduleAnalytics = () => {
  const run = () => {
    void import("@/integrations/firebase/client")
      .then((m) => m.initFirebaseAnalytics())
      .catch(() => {});
  };
  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(run, { timeout: 4000 });
  } else {
    setTimeout(run, 2000);
  }
};
scheduleAnalytics();

createRoot(document.getElementById("root")!).render(<App />);
