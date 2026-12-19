// All the website can do with the computer: report its timer, and hear the
// small timer's buttons.
const { contextBridge, ipcRenderer } = require("electron");

// Blocking apps and websites. Each call is answered by the app itself, which
// accepts it only from the Studenv website.
contextBridge.exposeInMainWorld("studenvBlocking", {
  status: () => ipcRenderer.invoke("blocking:status"),
  setConfig: (config) => ipcRenderer.invoke("blocking:config", config),
  start: (minutes) => ipcRenderer.invoke("blocking:start", minutes),
  stop: () => ipcRenderer.invoke("blocking:stop"),
  focus: (running) => ipcRenderer.invoke("blocking:focus", running === true),
});

contextBridge.exposeInMainWorld("studenvDesktop", {
  sendTimer: (state) => ipcRenderer.send("timer:state", state),
  onCommand: (listener) => {
    const handle = (_event, command) => listener(command);
    ipcRenderer.on("timer:command", handle);
    return () => ipcRenderer.removeListener("timer:command", handle);
  },
});
