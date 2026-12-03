const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.disableHardwareAcceleration();

app
  .whenReady()
  .then(async () => {
    const root = path.resolve(__dirname, '..');
    const svg = fs.readFileSync(path.join(root, 'build', 'icon.svg'), 'utf8');

    const win = new BrowserWindow({
      width: 1024,
      height: 1024,
      useContentSize: true,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      webPreferences: {
        offscreen: true,
        backgroundThrottling: false,
      },
    });

    win.webContents.setZoomFactor(1);
    await win.loadURL('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'));
    await new Promise((resolve) => setTimeout(resolve, 600));

    let image = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
    if (image.isEmpty()) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      image = await win.webContents.capturePage();
    }

    const png = image.toPNG();
    if (!png.length) throw new Error('Rendered image is empty.');
    fs.writeFileSync(path.join(root, 'build', 'icon.png'), png);
    console.log('rendered', JSON.stringify(image.getSize()), png.length, 'bytes');

    win.destroy();
    app.quit();
  })
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
