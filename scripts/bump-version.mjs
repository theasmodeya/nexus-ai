// Поднять версию приложения в package.json (+ package-lock.json).
// Использование:
//   node scripts/bump-version.mjs patch   // мелкое:  0.2.1 -> 0.2.2 (3-е число)
//   node scripts/bump-version.mjs minor   // большое: 0.2.1 -> 0.3.0 (2-е число, 3-е в 0)
//   node scripts/bump-version.mjs major   // крупное: 0.9.9 -> 1.0.0 (1-е число, остальные в 0)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkgPath = path.join(root, 'package.json');
const lockPath = path.join(root, 'package-lock.json');

const kind = (process.argv[2] || 'patch').toLowerCase();
if (!['patch', 'minor', 'major'].includes(kind)) {
  console.error(`Неизвестный тип: ${kind}. Используй patch | minor | major`);
  process.exit(1);
}

const pkgText = fs.readFileSync(pkgPath, 'utf-8');
const m = pkgText.match(/"version"\s*:\s*"(\d+)\.(\d+)\.(\d+)"/);
if (!m) {
  console.error('Не нашёл поле version в package.json');
  process.exit(1);
}
const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
let next;
if (kind === 'major') next = `${major + 1}.0.0`;
else if (kind === 'minor') next = `${major}.${minor + 1}.0`;
else next = `${major}.${minor}.${patch + 1}`;

const oldVersion = `${major}.${minor}.${patch}`;
fs.writeFileSync(pkgPath, pkgText.replace(`"version": "${oldVersion}"`, `"version": "${next}"`), 'utf-8');

if (fs.existsSync(lockPath)) {
  const lockText = fs.readFileSync(lockPath, 'utf-8');
  fs.writeFileSync(lockPath, lockText.split(`"version": "${oldVersion}"`).join(`"version": "${next}"`), 'utf-8');
}

console.log(`Версия ${oldVersion} -> ${next} (${kind === 'patch' ? 'мелкое' : kind === 'minor' ? 'большое' : 'крупное'})`);
