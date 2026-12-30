import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('nexus', {
  store: {
    get: (key: string) => ipcRenderer.invoke('store:get', key),
    set: (key: string, value: unknown) => ipcRenderer.invoke('store:set', key, value),
    getAll: () => ipcRenderer.invoke('store:getAll'),
  },
  app: {
    version: () => ipcRenderer.invoke('app:version'),
    platform: process.platform,
  },
  plugins: {
    discover: (roots?: string[]) => ipcRenderer.invoke('plugins:discover', roots),
    listInstalled: () => ipcRenderer.invoke('plugins:listInstalled'),
    load: (srcPath: string) => ipcRenderer.invoke('plugins:load', srcPath),
    install: (srcPath: string) => ipcRenderer.invoke('plugins:install', srcPath),
    remove: (id: string) => ipcRenderer.invoke('plugins:remove', id),
    updateFrom: (srcPath: string) => ipcRenderer.invoke('plugins:updateFrom', srcPath),
    pickFolder: () => ipcRenderer.invoke('plugins:pickFolder'),
    openUserFolder: () => ipcRenderer.invoke('plugins:openUserFolder'),
    installFromManifestUrl: (url: string, expectedId?: string, allowReplace?: boolean) => ipcRenderer.invoke('plugins:installFromManifestUrl', url, expectedId, allowReplace),
    installBundledExample: (name: string, allowReplace?: boolean) => ipcRenderer.invoke('plugins:installBundledExample', name, allowReplace),
    runChatMessageHooks: (ids: string[], text: string) => ipcRenderer.invoke('plugins:runChatMessageHooks', ids, text),
    fetchCatalogIndex: (url: string) => ipcRenderer.invoke('plugins:fetchCatalogIndex', url),
    openExternal: (url: string) => ipcRenderer.invoke('plugins:openExternal', url),
  },
  phone: {
    getStatus: () => ipcRenderer.invoke('phone:getStatus'),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('phone:setEnabled', enabled),
    setInterval: (hours: number) => ipcRenderer.invoke('phone:setInterval', hours),
    rotateCode: () => ipcRenderer.invoke('phone:rotateCode'),
    revokeDevice: (id: string) => ipcRenderer.invoke('phone:revokeDevice', id),
    revokeAll: () => ipcRenderer.invoke('phone:revokeAll'),
    onChanged: (cb: () => void) => {
      const listener = () => cb();
      ipcRenderer.on('phone:changed', listener);
      return () => ipcRenderer.removeListener('phone:changed', listener);
    },
  },
  update: {
    check: (opts?: { allowPrerelease?: boolean }) => ipcRenderer.invoke('update:check', opts),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    runDevScript: () => ipcRenderer.invoke('update:runDevScript'),
    getState: () => ipcRenderer.invoke('update:getState'),
    onState: (cb: (state: any) => void) => {
      const listener = (_e: any, payload: any) => cb(payload);
      ipcRenderer.on('update:state', listener);
      return () => ipcRenderer.removeListener('update:state', listener);
    },
  },
  fs: {
    openDefaultProject: () => ipcRenderer.invoke('fs:openDefaultProject'),
    pickProject: () => ipcRenderer.invoke('fs:pickProject'),
    listProject: () => ipcRenderer.invoke('fs:listProject'),
    readFile: (rel: string) => ipcRenderer.invoke('fs:readFile', rel),
    writeFile: (rel: string, content: string, opts?: { backup?: boolean }) => ipcRenderer.invoke('fs:writeFile', rel, content, opts),
    runFile: (rel: string, input: string) => ipcRenderer.invoke('fs:runFile', rel, input),
    compileSource: (rel: string, content: string) => ipcRenderer.invoke('fs:compileSource', rel, content),
    compileFiles: (files: { path: string; content: string }[], primaryRel: string) => ipcRenderer.invoke('fs:compileFiles', files, primaryRel),
    runSource: (rel: string, content: string, input: string) => ipcRenderer.invoke('fs:runSource', rel, content, input),
    rollback: (rel: string, backupRel: string) => ipcRenderer.invoke('fs:rollback', rel, backupRel),
    runTests: () => ipcRenderer.invoke('fs:runTests'),
    gitStatus: () => ipcRenderer.invoke('fs:gitStatus'),
    gitBranch: () => ipcRenderer.invoke('fs:gitBranch'),
    gitDiff: (rel?: string) => ipcRenderer.invoke('fs:gitDiff', rel),
    gitCommit: (message: string) => ipcRenderer.invoke('fs:gitCommit', message),
    searchProject: (query: string) => ipcRenderer.invoke('fs:searchProject', query),
  },
});

export type OnixAPI = {
  store: {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<boolean>;
    getAll: () => Promise<Record<string, unknown>>;
  };
  app: {
    version: () => Promise<string>;
    platform: string;
  };
  plugins: {
    discover: (roots?: string[]) => Promise<any[]>;
    listInstalled: () => Promise<any[]>;
    load: (srcPath: string) => Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }>;
    install: (srcPath: string) => Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }>;
    remove: (id: string) => Promise<{ ok: boolean; error?: string }>;
    updateFrom: (srcPath: string) => Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }>;
    pickFolder: () => Promise<string | null>;
    openUserFolder: () => Promise<boolean>;
    installFromManifestUrl: (url: string, expectedId?: string, allowReplace?: boolean) => Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }>;
    installBundledExample: (name: string, allowReplace?: boolean) => Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }>;
    fetchCatalogIndex: (url: string) => Promise<{ ok: boolean; entries?: unknown[]; error?: string }>;
    openExternal: (url: string) => Promise<boolean>;
  };
  phone: {
    getStatus: () => Promise<any>;
    setEnabled: (enabled: boolean) => Promise<any>;
    setInterval: (hours: number) => Promise<any>;
    rotateCode: () => Promise<any>;
    revokeDevice: (id: string) => Promise<any>;
    revokeAll: () => Promise<any>;
    onChanged: (cb: () => void) => () => void;
  };
  update: {
    check: (opts?: { allowPrerelease?: boolean }) => Promise<any>;
    download: () => Promise<any>;
    install: () => Promise<boolean>;
    runDevScript: () => Promise<boolean>;
    getState: () => Promise<any>;
    onState: (cb: (state: any) => void) => () => void;
  };
  fs: {
    openDefaultProject: () => Promise<{ root: string; files: any[] } | any>;
    pickProject: () => Promise<{ root: string; files: any[] } | null>;
    listProject: () => Promise<{ root: string; files: any[] } | null>;
    readFile: (rel: string) => Promise<{ ok: boolean; path?: string; content?: string; error?: string }>;
    writeFile: (rel: string, content: string, opts?: { backup?: boolean }) => Promise<{ ok: boolean; path?: string; backupPath?: string; error?: string }>;
    runFile: (rel: string, input: string) => Promise<{ ok: boolean; output: string; error?: string }>;
    compileSource: (rel: string, content: string) => Promise<{ ok: boolean; skipped?: boolean; output: string; error?: string }>;
    compileFiles: (files: { path: string; content: string }[], primaryRel: string) => Promise<{ ok: boolean; skipped?: boolean; output: string; error?: string }>;
    runSource: (rel: string, content: string, input: string) => Promise<{ ok: boolean; output: string; error?: string }>;
    rollback: (rel: string, backupRel: string) => Promise<{ ok: boolean; error?: string }>;
    runTests: () => Promise<any>;
    gitStatus: () => Promise<any>;
    gitBranch: () => Promise<{ branch: string | null }>;
    gitDiff: (rel?: string) => Promise<any>;
    gitCommit: (message: string) => Promise<any>;
    searchProject: (query: string) => Promise<any>;
  };
};
