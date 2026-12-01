const { contextBridge, ipcRenderer } = require("electron");

// The only API the web page can call. No Node access is exposed.
contextBridge.exposeInMainWorld("goalflow", {
  listModels: () => ipcRenderer.invoke("ollama:list-models"),
  planGoal: (model, goalText) => ipcRenderer.invoke("ollama:plan-goal", { model, goalText }),
});
