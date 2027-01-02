// Retakes the pictures in docs/screenshots/ and the preview picture for shared links. Run: npm run build && npm run shots
import { writeFileSync } from 'node:fs';
import { openSite } from './chrome.ts';

const site = await openSite();
const save = async (path: string) => writeFileSync(path, Buffer.from((await site.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
try {
  for (const [name, width, height, scheme, page] of [['desktop-light', 1440, 900, 'light', ''], ['desktop-dark', 1440, 900, 'dark', ''], ['phone', 390, 844, 'light', ''], ['phone-recorder', 390, 844, 'dark', ''], ['docs', 1440, 900, 'light', 'docs/']] as const) {
    await site.size(width, height, width < 600 ? 2 : 1.5);
    await site.scheme(scheme);
    await site.open(page);
    if (name === 'phone-recorder') await site.run("document.getElementById('recorder').scrollIntoView()");
    await save(`docs/screenshots/${name}.png`);
  }
  // The preview: the recorder on its own, under the name.
  await site.size(1200, 630);
  await site.scheme('light');
  await site.open();
  await site.run(`
    const keep = document.getElementById('recorder');
    document.querySelector('.case nav').remove(); document.querySelector('.theme').remove();
    const main = document.querySelector('main');
    const h = document.querySelector('h1'); h.textContent = 'Paste kubectl output. See why the pod fails.';
    main.replaceChildren(h, keep);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('body{overflow:hidden} .case>div{padding:14px 48px} .brand{font-size:40px;min-height:56px} .brand img{width:52px;height:52px} main{padding:0 48px} h1{font-size:46px;margin:26px 0 22px} .readout .line{font-size:38px} .readout .kind,.readout .at{font-size:18px} .lamp{min-height:50px;font-size:20px} .lamp small{font-size:14px} .tape h3{display:none} .tape{padding-top:10px} .tape button{font-size:17px}');
    document.adoptedStyleSheets = [sheet];`);
  await save('src/web/preview.png');
} finally { await site.close(); }
