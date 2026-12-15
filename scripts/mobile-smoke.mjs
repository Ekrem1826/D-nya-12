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
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(450);
  await page.screenshot({animations:'disabled',type:'jpeg',quality:78,path:'mobile/screens/'+name+'.jpg'});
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
  const cta = page.locator('.ff-play > .ff-main');
  await cta.waitFor();
  const visible = await cta.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
  });
  assert.ok(visible, 'Tournament button must be unobstructed');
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
  await tap(/7 Kişi/);
  await tap(/5 dk/);
  await tap('Zor');
  await tap('Özel diziliş');
  const forward = button(/^7 Forvet/);
  const pitch = forward.locator('..');
  await pitch.scrollIntoViewIfNeeded();
  assert.ok(await button(/^1 Kaleci/).isDisabled());
  const rect = await pitch.boundingBox();
  const player = await forward.boundingBox();
  await page.mouse.move(player.x + player.width / 2, player.y + player.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * .22, rect.y + rect.height * .37, {steps: 8});
  await page.mouse.up();
  await snap('formation');
  await tap(/Turnuvayı Başlat/);
  await tap('Ana menü');
  await button('Turnuvaya devam et').waitFor();
  const before = await save();
  const cup = JSON.parse(before);
  assert.equal(cup.myTeamId,16);
  assert.equal(cup.difficulty,2);
  assert.equal(cup.matchDurationMinutes,5);
  assert.equal(cup.customPositions.length,7);
  assert.ok(Math.abs(cup.customPositions[6][0]-101) < 3);
  assert.ok(Math.abs(cup.customPositions[6][1]-289) < 3);
  console.log('Offline boot, responsive menu, settings, native back and tournament creation passed');
  await tap(/İki kişilik/);
  const localDialog = page.getByRole('dialog');
  await localDialog.getByRole('searchbox').fill('suudi');
  await localDialog.getByRole('button', {name:/Suudi Arabistan/}).tap();
  await localDialog.getByRole('searchbox').fill('hirva');
  await localDialog.getByRole('button', {name:/Hırvatistan/}).tap();
  assert.ok(await localDialog.locator('button[aria-pressed]').evaluateAll(cards =>
    cards.length === 2 && cards.every(c => c.scrollWidth <= c.clientWidth+1)));
  await snap('local');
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
  const board = await page.locator('.ff-match canvas').boundingBox();
  const x = board.x + .5 * board.width, y = board.y + .52 * board.height;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x+6, y+52, { steps:3 });
  await page.locator('.ff-power').waitFor();
  assert.ok(await page.locator('meter').evaluate(el => el.value > 0));
  await page.mouse.up();
  await page.locator('.ff-power').waitFor({state:'hidden'});
  await tap('Kamera açısını değiştir');
  await page.evaluate(() => window.dispatchEvent(new Event('fiske-suspend')));
  await quit();
  assert.equal(await save(), before);
  console.log('Quick match, WebGL, camera change, suspend and tournament isolation passed');
  await tap('Ayarlar');
  await tap('Gece');
  await page.getByRole('group',{name:'Grafik kalitesi'}).getByRole('button',{name:'Orta'}).tap();
  await back();
  await tap(/İki kişilik/);
  await tap('Maçı Başlat');
  await page.locator('.ff-match canvas').waitFor();
  await snap('night');
  await back();
  await quit();
  assert.equal(await save(),before);
  await tap(/Frikik/);
  await page.locator('.ff-match canvas').waitFor();
  await page.getByText(/Sol Falso/).tap();
  await snap('training');
  await back();
  await quit();
  assert.equal(await save(),before);
  await page.reload();
  await tap('Turnuvaya devam et');
  await button('Ana menü').waitFor();
  assert.equal(JSON.parse(await save()).myTeamId,16);
  assert.deepEqual(JSON.parse(await save()).customPositions, cup.customPositions);
  assert.equal(await button('Zor').count(),0);
  await snap('cup');
  await tap(/MAÇA ÇIK/);
  await page.locator('.ff-match canvas').waitFor();
  await tap('Menü ve Duraklat');
  await snap('pause');
  const options = page.getByText('Görüntü, ses ve oyun ayarları');
  await options.tap();
  assert.equal(await button('Zor').count(),0);
  assert.equal(await button('5 dk').count(),0);
  await tap('Düşük (Akıcı)');
  await options.tap();
  await tap('MAÇA DEVAM ET');
  await back();
  await tap('Turnuva Menüsü');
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
