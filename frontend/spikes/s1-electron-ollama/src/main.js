const path = require("node:path");
const { app, BrowserWindow, ipcMain } = require("electron");
const { listModels, planGoal } = require("./ollama-client");

// Creates the app window with the hardening rules from ADR 0001.
function createWindow() {
  const win = new BrowserWindow({
    width: 900,
    height: 700,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadFile(path.join(__dirname, "index.html"));
}

ipcMain.handle("ollama:list-models", () => listModels());

ipcMain.handle("ollama:plan-goal", (_event, { model, goalText }) => {
  if (typeof model !== "string" || typeof goalText !== "string" || goalText.length > 2000) {
    return { ok: false, stage: "input", errors: ["invalid input"] };
  }
  return planGoal({ model, goalText });
});

app.whenReady().then(createWindow);

app.on("window-all-closed", () => app.quit());
