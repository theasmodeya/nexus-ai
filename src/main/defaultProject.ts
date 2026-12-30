import { app, dialog, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { setCurrentProjectRoot, getCurrentProjectRoot, scanProjectTree } from './projectRunner';

export const ONIX_PROJECTS_FOLDER_NAME = 'Проекты Onix';

export function getDefaultOnixProjectsRoot(): string {
  return path.join(app.getPath('documents'), ONIX_PROJECTS_FOLDER_NAME);
}

export function ensureOnixProjectsRoot(): string {
  const root = getDefaultOnixProjectsRoot();
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function openDefaultOnixProjectsRoot(): { root: string; files: ReturnType<typeof scanProjectTree> } {
  const root = ensureOnixProjectsRoot();
  setCurrentProjectRoot(root);
  return { root, files: scanProjectTree(root) };
}

export async function pickProjectFolder(): Promise<{ root: string; files: ReturnType<typeof scanProjectTree> } | null> {
  const res = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths.length) return null;
  const root = path.resolve(res.filePaths[0]);
  setCurrentProjectRoot(root);
  return { root, files: scanProjectTree(root) };
}

export function getCurrentRoot(): string | null {
  return getCurrentProjectRoot();
}

export async function openFolderInExplorer(folderPath: string): Promise<boolean> {
  try {
    await shell.openPath(folderPath);
    return true;
  } catch {
    return false;
  }
}
