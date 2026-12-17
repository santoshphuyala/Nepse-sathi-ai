'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('NepseDesktop',Object.freeze({
 chooseBackupFolder:()=>ipcRenderer.invoke('backup:choose'),
 clearBackupFolder:()=>ipcRenderer.invoke('backup:clear'),
 writeAutomaticBackup:(name,data)=>ipcRenderer.invoke('backup:write',name,data)
}));
