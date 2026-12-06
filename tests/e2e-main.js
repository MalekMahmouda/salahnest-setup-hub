'use strict';
// Launches the real app (real runtime, real GitHub data) and saves a screenshot. Linux: nothing is "installed".
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
process.env.LOCALAPPDATA = process.env.HUB_TEST_HOME;
require('../main/main.js');
app.whenReady().then(() => setTimeout(async () => {
  const win = BrowserWindow.getAllWindows()[0];
  win.show();
  const js = `JSON.stringify({cards:[...document.querySelectorAll('.card')].map(c=>({name:c.querySelector('h2').textContent,pill:c.querySelector('.pill').textContent,facts:[...c.querySelectorAll('.fact')].map(f=>f.textContent),actions:[...c.querySelectorAll('.card-actions button')].map(b=>b.textContent)})),summary:document.getElementById('summaryTitle').textContent,status:document.getElementById('globalStatus').textContent})`;
  console.log('DOM', await win.webContents.executeJavaScript(js));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(process.env.HUB_SHOT, img.toPNG());
  app.exit(0);
}, 7000));
