import { startLive } from "./live";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "@fontsource-variable/instrument-sans/index.css";
import "./styles.css";
import { MotionConfig } from "motion/react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <MotionConfig reducedMotion="user" transition={{ type: "spring", stiffness: 300, damping: 36 }}>
    <App />
  </MotionConfig>,
);
startLive();
