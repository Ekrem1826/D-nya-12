import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--enable-webgl'],
});
const page = await browser.newPage({
  viewport: {width:390,height:844}, hasTouch:true, isMobile:true,
  deviceScaleFactor:1, locale:'tr-TR', offline:true,
});
const errors = [];
page.setDefaultTimeout(25000);
page.on('pageerror', e => { errors.push(e.message); console.error(e.stack); });
page.on('console', msg => {
  if (msg.type() === 'error' && !msg.text().includes('favicon')) {
    errors.push(msg.text()); console.error(msg.text().slice(0,500));
  }
});
const saveKey = 'fiske_futbol_2026_save_v5';
const save = () => page.evaluate(key => localStorage.getItem(key), saveKey);
const button = name => page.getByRole('button',{name,exact:typeof name === 'string'});
const tap = name => button(name).tap();
const snap = async name => {
  const image = await page.screenshot({type:'jpeg',quality:78,path:'mobile/screens/'+name+'.jpg'});
  if (process.env.REVIEW_THUMBNAILS === '1') {
    for (const chunk of image.toString('base64').match(/.{1,3000}/g)) console.log('FRAME_'+name+' '+chunk);
  }
};
const fits = async selector => {
  const bounds = await page.locator(selector).first().boundingBox();
  assert.ok(bounds && bounds.width > 0 && bounds.x >= -1 && bounds.x+ bounds.width <= page.viewportSize().width+1,selector+' must fit the viewport');
};
const back = async () => page.evaluate(() => window.dispatchEvent(new Event('fiske-back',{cancelable:true})));
const quit = async () => {
  await page.getByRole('dialog',{name:'Oyun Duraklatıldı'}).waitFor();
  await tap('Ana menü');
  await page.locator('.ff-home').waitFor();
};
mkdirSync('mobile/screens',{recursive:true});
try {
  await page.goto(pathToFileURL('mobile/index.html').href);
  await page.locator('.ff-home').waitFor();
  await snap('menu');
  for (const [width,height] of [[320,568],[360,740],[412,915],[1024,768]]) {
    await page.setViewportSize({width,height});
    await fits('.ff-modes');
    const overlap = await page.evaluate(() => {
      const rect = s => document.querySelector(s).getBoundingClientRect();
      return rect('.ff-copy h1').right - rect('.ff-cup').left;
    });
    console.log('Menu width, title and illustration overlap',width, Math.round(overlap));
    assert.ok(overlap < width*.09);
  }
  await page.setViewportSize({width:360,height:740});
  await tap('Ayarlar');
  await tap('Akşam');
  await tap('Düşük');
  await back();
  await page.locator('.ff-home[data-time="dusk"]').waitFor();
  await tap('Nasıl oynanır?');
  await tap('Anladım');
  await tap('Turnuvaya başla');
  await page.getByRole('searchbox').fill('turkiye');
  await tap(/Güç.*Türkiye/);
  await tap(/Turnuvayı Başlat/);
  await tap('Ana menü');
  await button('Turnuvaya devam et').waitFor();
  const before = await save();
  assert.equal(JSON.parse(before).myTeamId,16);
  console.log('Offline boot, responsive menu, settings, native back and tournament creation passed');
  await tap(/İki kişilik/);
  await page.getByText(/Kamera Davranışı/).waitFor();
  await back();
  await tap(/Hızlı maç/);
  await tap('Maçı Başlat');
  await page.locator('.ff-match canvas').waitFor();
  await tap(/ANLADIM/);
  await fits('.ff-tools');
  await fits('.ff-scoreline');
  assert.ok((await page.locator('.ff-match canvas').boundingBox()).height > 350);
  await snap('match');
  await tap('Kamera açısını değiştir');
  await page.evaluate(() => window.dispatchEvent(new Event('fiske-suspend')));
  await quit();
  assert.equal(await save(), before);
  console.log('Quick match, WebGL, camera change, suspend and tournament isolation passed');
  await tap(/Frikik/);
  await page.locator('.ff-match canvas').waitFor();
  await page.getByText(/Sol Falso/).tap();
  await back();
  await quit();
  assert.equal(await save(),before);
  await page.reload();
  await tap('Turnuvaya devam et');
  await button('Ana menü').waitFor();
  assert.equal(JSON.parse(await save()).myTeamId,16);
  assert.deepEqual(errors,[]);
  console.log('Free kick, reload and cup resume passed without page errors');
} catch(error) {
  console.error((await page.locator('body').innerText()).slice(0,1100));
  await snap('failure').catch(()=>{});
  throw error;
} finally {
  await browser.close();
}
