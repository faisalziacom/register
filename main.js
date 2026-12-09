'use strict';
/**
 * College Timetable — Electron main process.
 * Offline-first: all data lives in a local JSON file under app.getPath('userData').
 * Firebase is optional: only used when firebase-config.json holds a real Project ID.
 * No Firebase Project ID, API key or credential is invented anywhere in this project.
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const DATA_FILE = 'timetable-data.json';
const CONFIG_FILE = 'firebase-config.json';

let mainWindow = null;

function userDataPath(name) {
  return path.join(app.getPath('userData'), name);
}

function appRootPath(name) {
  return path.join(__dirname, name);
}

function readJson(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) { console.error('readJson failed:', filePath, e.message); }
  return fallback;
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

/** Local data: userData copy wins; first run seeds from src/seed-data.json (BSCS 7 Dec 2026 Excel). */
function loadLocalData() {
  const local = userDataPath(DATA_FILE);
  if (fs.existsSync(local)) return readJson(local, null);
  const seed = readJson(appRootPath(path.join('src', 'seed-data.json')), null);
  const initial = seed ? {
    version: 1,
    updatedAt: new Date().toISOString(),
    classes: seed.classes,
    cells: seed.cells,
    teachers: seed.teachers,
    subjects: seed.subjects,
    minorSubjects: seed.minorSubjects || [],
    timings: seed.timings,
    workloadBS: seed.workloadBS || 1.5,
    workloadOther: seed.workloadOther || 1,
    teacherSheetSlots: [],   // {id, teacher, block:'Mon-Wed'|'Thu-Sat', periodIndex, kind:'1st Year'|'2nd Year'|'DIT', subject, section}
    mergedGroups: [],        // {id, cells:[{classKey, day, periodIndex}]}
    versions: [],            // {id, classKey, versionNo, kind:'published'|'draft', name, createdAt, createdBy, effectiveFrom, cells}
    publishCountByDate: {},  // '2026-12-09' -> count, for vNN-d.m.yy numbering
    teacherOrder: [],
    signatures: { incharge: '', hod: '' },
  } : { version: 1, updatedAt: new Date().toISOString(), classes: [], cells: [], teachers: [], subjects: [], minorSubjects: [], timings: null, workloadBS: 1.5, workloadOther: 1, teacherSheetSlots: [], mergedGroups: [], versions: [], publishCountByDate: {}, teacherOrder: [], signatures: { incharge: '', hod: '' } };
  writeJson(local, initial);
  return initial;
}

function loadFirebaseConfig() {
  // User-filled file next to the installed app resources, else the bundled placeholder.
  const candidates = [userDataPath(CONFIG_FILE), appRootPath(CONFIG_FILE)];
  for (const p of candidates) {
    const cfg = readJson(p, null);
    if (cfg && cfg.projectId && String(cfg.projectId).trim() && !String(cfg.projectId).includes('YOUR-')) return { ...cfg, _path: p };
  }
  return null;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'College Timetable — Govt. S.E. College, Bahawalpur',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

const menuTemplate = [
  {
    label: 'File',
    submenu: [
      { label: 'Import timetable from Excel…', accelerator: 'Ctrl+I', click: () => mainWindow && mainWindow.webContents.send('menu:import-excel') },
      { label: 'Print…', accelerator: 'Ctrl+P', click: () => mainWindow && mainWindow.webContents.print() },
      { type: 'separator' },
      { label: 'Export backup (.json)…', click: async () => {
        const { filePath } = await dialog.showSaveDialog(mainWindow, { defaultPath: 'timetable-backup.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
        if (filePath) { fs.copyFileSync(userDataPath(DATA_FILE), filePath); }
      }},
      { label: 'Import backup (.json)…', click: async () => {
        const { filePaths } = await dialog.showOpenDialog(mainWindow, { filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] });
        if (filePaths && filePaths[0]) {
          const data = readJson(filePaths[0], null);
          if (data && Array.isArray(data.classes)) { writeJson(userDataPath(DATA_FILE), data); mainWindow.webContents.send('menu:reload'); }
          else dialog.showErrorBox('Import backup', 'That file does not look like a timetable backup.');
        }
      }},
      { type: 'separator' },
      { role: 'quit' },
    ],
  },
  {
    label: 'View',
    submenu: [
      { label: 'Class board', click: () => mainWindow && mainWindow.webContents.send('menu:view', 'board') },
      { label: 'Teacher board', click: () => mainWindow && mainWindow.webContents.send('menu:view', 'teacher-board') },
      { label: 'Teacher sheet', click: () => mainWindow && mainWindow.webContents.send('menu:view', 'teacher-sheet') },
      { label: 'Versions & History', click: () => mainWindow && mainWindow.webContents.send('menu:view', 'versions') },
      { type: 'separator' },
      { role: 'reload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  },
  {
    label: 'Help',
    submenu: [
      { label: 'How to add Firebase', click: () => shell.openExternal('https://firebase.google.com/docs/web/setup') },
      { label: 'About', click: () => dialog.showMessageBox(mainWindow, { type: 'info', title: 'College Timetable', message: 'College Timetable 1.0.0\nGovt. S.E. College, Bahawalpur — Dept. of Computer Science & IT\n\nTimetable module only. Offline-first; Firebase sync is optional and needs your own Project ID in firebase-config.json.' }) },
    ],
  },
];

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ---- IPC: local store (renderer talks only through preload) ----
ipcMain.handle('store:load', () => loadLocalData());
ipcMain.handle('store:save', (_e, data) => {
  const stamped = { ...data, updatedAt: new Date().toISOString() };
  writeJson(userDataPath(DATA_FILE), stamped);
  return { ok: true, updatedAt: stamped.updatedAt };
});
ipcMain.handle('store:path', () => userDataPath(DATA_FILE));
ipcMain.handle('firebase:config', () => {
  const cfg = loadFirebaseConfig();
  return cfg ? { configured: true, projectId: cfg.projectId, apiKey: cfg.apiKey || '', authDomain: cfg.authDomain || '', appId: cfg.appId || '' } : { configured: false };
});
ipcMain.handle('firebase:save-config', (_e, cfg) => {
  if (!cfg || !cfg.projectId) return { ok: false, error: 'Project ID is required.' };
  writeJson(userDataPath(CONFIG_FILE), cfg);
  return { ok: true };
});

// ---- IPC: Excel import parsing (SheetJS runs in main, file never leaves the PC) ----
ipcMain.handle('excel:parse', async (_e) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Import timetable from Excel',
    filters: [{ name: 'Excel / CSV', extensions: ['xlsx', 'xls', 'csv'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths || !filePaths[0]) return { canceled: true };
  try {
    const XLSX = require('xlsx');
    const wb = XLSX.readFile(filePaths[0], { type: 'file' });
    return { canceled: false, fileName: path.basename(filePaths[0]), sheets: parseWorkbook(wb) };
  } catch (err) {
    return { canceled: false, error: String(err && err.message || err) };
  }
});

/**
 * Parse a college timetable workbook into classes/cells.
 * Layout (as in BSCS_Mor_07-12-26.xlsx): header rows, lecture numbers 1-6,
 * times row, then per class a label "BSCS - 1st  Session (2026-30)" in col A
 * and Mon..Sat rows in col B; Mon row covers Mon-Wed, Thu row covers Thu-Sat.
 * Cell text: subject on first line, teacher on second line; subject-only cells
 * are kept with teacher '' and reported as no-teacher warnings.
 */
function parseWorkbook(wb) {
  const out = { classes: [], cells: [], warnings: [], issues: [] };
  const DAY_ALIASES = { Mon: 'Mon', Tue: 'Tue', Tues: 'Tue', Wed: 'Wed', Thu: 'Thu', Thurs: 'Thu', Fri: 'Fri', Sat: 'Sat' };
  const BLOCKS = { Mon: ['Mon', 'Tue', 'Wed'], Thu: ['Thu', 'Fri', 'Sat'] };
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rows = require('xlsx').utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
    if (!rows.length) continue;
    let current = null;
    let fileDate = '';
    rows.forEach((row) => {
      const text = row.map((c) => String(c || '').trim()).join(' ');
      const dateMatch = text.match(/(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/i);
      if (dateMatch && !fileDate) fileDate = dateMatch[0];
      const label = String(row[0] || '').trim();
      const classMatch = label.match(/^(BS\s*(?:CS|IT))\s*-\s*(\d+)(?:st|nd|rd|th)?\b.*Session\s*\(([^)]+)\)/i);
      if (classMatch) {
        const dept = /IT/i.test(classMatch[1]) ? 'IT' : 'CS';
        current = {
          classKey: `BS ${dept} ${classMatch[2]}${/1/.test(classMatch[2]) ? 'st' : /2/.test(classMatch[2]) ? 'nd' : /3/.test(classMatch[2]) ? 'rd' : 'th'} Morning`,
          department: dept, session: classMatch[3], shift: 'Morning',
          classStatus: 'Active', status: 'draft', effectiveFrom: '', liveVersionId: null, publishedVersionNo: null,
        };
        // Normalise the semester suffix properly (1st/2nd/3rd/4th/5th/6th/7th/8th).
        const n = parseInt(classMatch[2], 10);
        const suf = n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
        current.classKey = `BS ${dept} ${n}${suf} Morning`;
        out.classes.push(current);
        // Do NOT return: this same row also holds the Mon lectures (col B
        // is 'Mon' and the lectures are in cols C..H), so fall through and
        // process it as a day row below.
      }
      const dayKey = String(row[1] || '').trim();
      const day = DAY_ALIASES[dayKey];
      if (!current || !day || !(day in BLOCKS)) {
        if (current && dayKey && !DAY_ALIASES[dayKey]) out.issues.push(`Sheet "${sheetName}": day "${dayKey}" not understood.`);
        return;
      }
      for (let p = 1; p <= 6; p++) {
        const raw = String(row[1 + p] || '').trim(); // lectures in cols C..H (1-6)
        if (!raw) continue;
        const lines = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        const subject = lines[0] || '';
        const teacher = lines[1] || '';
        if (!subject) { out.issues.push(`${current.classKey} ${day} Lecture ${p}: cell has no subject.`); continue; }
        if (!teacher) out.warnings.push(`${current.classKey} — ${subject} (${day} block, Lecture ${p}): no teacher in the Excel cell.`);
        for (const d of BLOCKS[day]) {
          out.cells.push({ classKey: current.classKey, day: d, periodIndex: p, subject, teacher, level: 'BS' });
        }
      }
    });
    if (fileDate) out.fileDate = fileDate;
  }
  return out;
}

module.exports = { parseWorkbook };
