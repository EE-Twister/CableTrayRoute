import "./workflowStatus.js";
import "./pages/optimalRoute.js";
import "./page-scripts/optimalRouteCadButtons.js";
import { calculateVoltageDrop } from "./voltageDrop.js";

// expose for debugging or other modules
window.calculateVoltageDrop = calculateVoltageDrop;
