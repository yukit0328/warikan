// 割り勘（index.html）の動作テスト。お試しモード（firebaseConfig を null）で開き、使い方（❓）と一覧の動きを確かめる。
// 使い方: npm i playwright && npx playwright install chromium && node tests/warikan.js
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const PAGE = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/const firebaseConfig = \{[\s\S]*?\};/, 'const firebaseConfig = null;');
const BASE = 'https://example.test/warikan/';
const K = 'test000000000000000000aa', now = Date.now();
const DATA = { meta: { name: '旅行', status: 'active', createdAt: now, updatedAt: now },
  members: { y: { name: 'ゆうき', order: 1, createdAt: now }, a: { name: 'A', order: 2, createdAt: now } },
  expenses: { e1: { title: '昼食', amount: 2000, payer: 'y', participants: ['__all__'], date: '2026-11-08', createdAt: now, updatedAt: now } } };

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const ok = (v, m) => { if (!v) throw new Error(m); };
const visible = (p, sel) => p.locator(sel).isVisible();

async function open(b, hash, ls = {}) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 } });
  const p = await ctx.newPage(); p.errs = []; p.dialogs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('dialog', d => { p.dialogs.push(d.message()); d.accept(); });
  await ctx.route(/^https:\/\/example\.test\/warikan\/(#.*)?$/, r => r.fulfill({ contentType: 'text/html', body: PAGE }));
  await ctx.route(/example\.test\/warikan\/img\//, r => r.fulfill({ status: 404, body: '' }));
  await ctx.route(/cdnjs|gstatic|googleapis|jsdelivr/, r => r.abort());
  // 最初の1回だけ localStorage に入れる（開き直したときは入れ直さない）
  await ctx.addInitScript(ls => { if (sessionStorage.getItem('t-init')) return; sessionStorage.setItem('t-init', '1'); for (const [k, v] of Object.entries(ls)) localStorage.setItem(k, v); }, ls);
  await p.goto(BASE + hash); await p.waitForTimeout(700);
  return p;
}

test('割り勘ページを初めて開くと、「あなたは誰？」のあとに使い方が出る。2回目は出ない', async b => {
  const p = await open(b, '#k=' + K, { ['warikan-demo-' + K]: JSON.stringify(DATA) });
  ok(await visible(p, '#whoModal'), '最初は「あなたは誰？」');
  ok(!(await visible(p, '#guideModal')), '名前を選ぶ前は使い方を出さない');
  await p.click('#whoHelpBtn'); ok(await visible(p, '#whoHelp'), '❓で名前の説明が出る');
  await p.click('#whoChips [data-me="y"]'); await p.waitForTimeout(400);
  ok(await visible(p, '#guideModal'), '名前を選んだら使い方が出る');
  const t = await p.locator('#guideBody').innerText();
  ok(t.includes('払ったら記録する') && t.includes('最後に精算する') && t.includes('次に開くとき'), '3ステップ');
  ok(!(await p.locator('#guideBody details').getAttribute('open')), '「くわしく」は閉じている');
  await p.click('#guideOk'); ok(!(await visible(p, '#guideModal')), '閉じる');
  await p.reload(); await p.waitForTimeout(700);
  ok(!(await visible(p, '#guideModal')), '2回目は自動で出ない');
  await p.click('#helpBtn'); ok(await visible(p, '#guideModal'), '❓で開く');
  ok(await visible(p, '#backLink'), '「‹ 割り勘の一覧」がある');
  ok((await p.locator('#backLink').getAttribute('href')) === './', '一覧へのリンク先');
  return p;
});

test('トップページの❓は「送られてきた割り勘を開く」が先頭。自動では出さない', async b => {
  const p = await open(b, '', {});
  ok(!(await visible(p, '#guideModal')), 'トップでは自動で出さない');
  ok(!(await visible(p, '#backLink')), 'トップには戻るリンクなし');
  await p.click('#helpBtn');
  const first = await p.locator('#guideBody .guide-step b').first().innerText();
  ok(first === '送られてきた割り勘を開く', '先頭: ' + first);
  return p;
});

test('自分のスマホで作成した割り勘は精算完了まで外せない。開いただけのものは外せる', async b => {
  const hist = [{ k: 'mine00000000000000000000', name: '作った旅行', status: 'active', mine: true, at: now },
    { k: 'mine00000000000000000001', name: '作って精算済み', status: 'settled', mine: true, at: now },
    { k: 'open00000000000000000000', name: '開いた旅行', status: 'active', at: now }];
  const p = await open(b, '', { 'warikan-history': JSON.stringify(hist) });
  ok(await p.locator('#histBody [data-mine]').count() === 1, 'グレーのボタンは作った・精算中の1件だけ');
  await p.click('#histBody [data-mine]', { force: true });   // 見た目はグレーだが押せる（押すとお知らせ） await p.waitForTimeout(100);
  ok((await p.locator('#toast').innerText()).includes('精算完了後に外せます'), '押すとお知らせ');
  ok(await p.locator('#histBody .hist').count() === 3, '外れていない');
  await p.locator('#histBody [data-unhist]').first().click(); await p.waitForTimeout(100);
  ok(await p.locator('#histBody .hist').count() === 2, '精算済み・開いただけのものは外せる');
  ok(p.dialogs.length === 0, 'ダイアログを出さない');
  return p;
});

test('「作る」で作った割り勘は、自分のスマホで作成した印が付く', async b => {
  const p = await open(b, '', {});
  await p.fill('#newName', '新しい旅行'); await p.click('#newKeyBtn'); await p.waitForTimeout(800);
  const h = await p.evaluate(() => JSON.parse(localStorage.getItem('warikan-history')));
  ok(h.length === 1 && h[0].mine === true && h[0].name === '新しい旅行', JSON.stringify(h));
  return p;
});

test('「写真だけで入力する」は最初からオン。外したらそのスマホではオフのまま', async b => {
  const p = await open(b, '#k=' + K, { ['warikan-demo-' + K]: JSON.stringify(DATA), ['warikan-me-' + K]: 'y', 'warikan-guide-seen': '1' });
  await p.click('#fab'); await p.waitForTimeout(300);
  ok(await p.locator('#laterMode').isChecked(), '最初はオン');
  await p.click('#laterMode'); await p.click('#sheetClose'); await p.reload(); await p.waitForTimeout(700);
  await p.click('#fab'); await p.waitForTimeout(300);
  ok(!(await p.locator('#laterMode').isChecked()), '外したらオフのまま');
  return p;
});

test('「共有する」は共有メニューにURLを渡す。共有メニューがなければコピーになる', async b => {
  const ls = { ['warikan-demo-' + K]: JSON.stringify(DATA), ['warikan-me-' + K]: 'y', 'warikan-guide-seen': '1' };
  const p = await open(b, '#k=' + K, ls);
  ok((await p.locator('#shareSec .banner').innerText()).includes('メンバーにだけ送って'), '注意書き');
  await p.evaluate(() => { window.__shared = null; navigator.share = async d => { window.__shared = d; }; });
  await p.click('#shareBtn'); await p.waitForTimeout(100);
  const d = await p.evaluate(() => window.__shared);
  ok(d && d.url.includes('#k=') && d.text.includes('旅行'), JSON.stringify(d));
  await p.evaluate(() => { delete navigator.share; Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); window.__copied = null; navigator.clipboard.writeText = async v => { window.__copied = v; }; });
  await p.click('#shareBtn'); await p.waitForTimeout(100);
  ok((await p.evaluate(() => window.__copied) || '').includes('#k='), 'コピーになる');
  return p;
});

test('自分が払う円の行にだけ「PayPayで送る」。押すと金額をコピーしてPayPayを開く', async b => {
  const d = JSON.parse(JSON.stringify(DATA));   // ゆうきが2000円を全員で割る → A がゆうきに1000円
  const p = await open(b, '#k=' + K, { ['warikan-demo-' + K]: JSON.stringify(d), ['warikan-me-' + K]: 'a', 'warikan-guide-seen': '1' });
  ok(await p.locator('#resultBody [data-paypay]').count() === 1, 'A の精算に1つ');
  ok(await p.locator('#resultBody [data-paypay]').getAttribute('data-paypay') === '1000', '金額');
  await p.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async v => { window.__copied = v; }; });
  const req = p.waitForRequest(r => r.url().startsWith('paypay:'), { timeout: 2000 }).catch(() => null);
  await p.click('#resultBody [data-paypay]'); await p.waitForTimeout(200);
  ok(await p.evaluate(() => window.__copied) === '1000', 'コピー');
  ok((await p.locator('#toast').innerText()).includes('1,000円'), 'お知らせ');
  await req;
  return p;
});

test('受け取る側には「PayPayで送る」を出さない', async b => {
  const p = await open(b, '#k=' + K, { ['warikan-demo-' + K]: JSON.stringify(DATA), ['warikan-me-' + K]: 'y', 'warikan-guide-seen': '1' });
  ok(await p.locator('#resultBody [data-paypay]').count() === 0, 'なし');
  return p;
});

test('「全員の分」がある割り勘に新しい人が名前を入れて加わっても、聞かずに「全員」のまま（新しい人も含めて割る）', async b => {
  const p = await open(b, '#k=' + K, { ['warikan-demo-' + K]: JSON.stringify(DATA), 'warikan-guide-seen': '1' });
  ok(await visible(p, '#whoModal'), '「あなたは誰？」');
  await p.fill('#whoName', 'いくお'); await p.click('#whoForm button[type=submit]'); await p.waitForTimeout(500);
  ok(!(await p.locator('#askAdd').count()), '含めるかを聞く画面はない');
  const d = JSON.parse(await p.evaluate(k => localStorage.getItem('warikan-demo-' + k), K));
  ok(JSON.stringify(d.expenses.e1.participants) === '["__all__"]', '全員のまま: ' + JSON.stringify(d.expenses.e1.participants));
  ok(Object.values(d.members).some(m => m.name === 'いくお'), 'いくおが追加された');
  await p.fill('#mName', 'B'); await p.click('#memberForm button[type=submit]'); await p.waitForTimeout(400);
  ok((await p.locator('#toast').innerText()).includes('「全員の分」1件にも入ります'), 'お知らせ');
  const d2 = JSON.parse(await p.evaluate(k => localStorage.getItem('warikan-demo-' + k), K));
  ok(JSON.stringify(d2.expenses.e1.participants) === '["__all__"]', 'メンバー欄から追加しても全員のまま');
  ok((await p.locator('#resultBody').innerText()).includes('500円'), '4人で割る（2000円→1人500円）');
  return p;
});

test('おてつだいAIの日付の質問に「日付を直す」「このままでいい」ボタン。押すと押した人の名前で記録され、ボタンは消える', async b => {
  const d = JSON.parse(JSON.stringify(DATA)), t0 = now - 60000;
  d.messages = {
    q1: { text: '@ゆうき レシートの日付は 2026/11/07 でした。下のボタンで選んでください。', by: 'auto', expenseId: 'e1', dateAsk: '2026-11-07', createdAt: t0 },
    q2: { text: '@ゆうき レシートの日付は 2026/11/7 でした。今はご自身が入力した日付の 11/8 で入っています。', by: 'auto', expenseId: 'e2', createdAt: t0 } };
  d.expenses.e2 = { ...d.expenses.e1, title: '夕食' };
  const p = await open(b, '#k=' + K, { ['warikan-demo-' + K]: JSON.stringify(d), ['warikan-me-' + K]: 'a', 'warikan-guide-seen': '1' });
  ok(await p.locator('#boardBody [data-dans]').count() === 4, '2件の質問にボタン2つずつ（古い質問も本文から）');
  ok((await p.locator('#boardBody [data-dans="fix"]').first().innerText()).includes('11/7'), 'レシートの日付を出す');
  await p.click('#boardBody [data-dans="fix"][data-eid="e1"]'); await p.waitForTimeout(300);
  await p.click('#boardBody [data-dans="keep"][data-eid="e2"]'); await p.waitForTimeout(300);
  const st = JSON.parse(await p.evaluate(k => localStorage.getItem('warikan-demo-' + k), K));
  const ans = Object.values(st.messages).filter(m => m.dateAns);
  ok(ans.length === 2, '2件記録: ' + ans.length);
  ok(ans.some(m => m.expenseId === 'e1' && m.dateAns === 'fix' && m.by === 'a') && ans.some(m => m.expenseId === 'e2' && m.dateAns === 'keep' && m.by === 'a'), JSON.stringify(ans));
  ok(st.expenses.e1.date === '2026-11-08', 'アプリは日付を変えない（おてつだいAIが直す）');
  ok(await p.locator('#boardBody [data-dans]').count() === 0, 'ボタンは消える');
  ok((await p.locator('#boardBody').innerText()).includes('A さんが「日付を直す」を選びました'), '誰が選んだか出る');
  return p;
});

test('家計用CSV：選んだ人の1件ごとの負担と立て替えた額。ほかの人の名前は出さない。金額確認中は負担に入れない', async b => {
  const D = JSON.parse(JSON.stringify(DATA));
  D.members.c = { name: 'Cさん', order: 3, createdAt: now };
  Object.assign(D.expenses, {
    e2: { title: 'そば', amount: 1000, payer: 'a', participants: ['y', 'a', 'c'], date: '2026-11-09', createdAt: now, updatedAt: now },
    e3: { title: 'おみやげ, 箱', amount: 1500, payer: 'y', participants: ['y'], date: '2026-11-09', createdAt: now + 1, updatedAt: now },
    e4: { title: 'レシート', amount: 0, pending: true, payer: 'a', participants: ['__all__'], date: '2026-11-10', createdAt: now, updatedAt: now } });
  const p = await open(b, '#k=' + K, { ['warikan-demo-' + K]: JSON.stringify(D), ['warikan-me-' + K]: 'y', ['warikan-guide-seen']: '1' });
  const dlP = p.waitForEvent('download', { timeout: 5000 }).catch(e => { throw new Error('ダウンロードなし dialogs=' + JSON.stringify(p.dialogs) + ' errs=' + p.errs.join('/')); });
  await p.evaluate(() => document.getElementById('csvBtn').click());
  const dl = await dlP;
  ok(/^kakei_\d{4}-\d{2}-\d{2}\.csv$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(csv.charCodeAt(0) === 0xfeff, 'Excel用のBOM');
  const L = csv.slice(1).trim().split('\r\n');
  ok(L[0] === '旅行名,日付,内容,通貨,金額,払った人,何人で割ったか,自分の負担,自分が立て替えた額,状態,精算', L[0]);
  ok(L[1] === '旅行,2026-11-08,昼食,JPY,2000,自分,3,667,2000,確定,精算中', L[1]);   // 3人で割ると端数1円はメンバー順で先の自分
  ok(L[2] === '旅行,2026-11-09,そば,JPY,1000,ほかの人,3,334,0,確定,精算中', L[2]);
  ok(L[3] === '旅行,2026-11-09,"おみやげ, 箱",JPY,1500,自分,1,1500,1500,確定,精算中', L[3]);
  ok(L[4] === '旅行,2026-11-10,レシート,JPY,,ほかの人,3,,,金額確認中,精算中', L[4]);
  ok(!csv.includes('Cさん') && !csv.includes(',A,'), 'ほかの人の名前は出さない');
  return p;
});

(async () => {
  const b = await chromium.launch();
  let fail = 0;
  for (const t of tests) {
    try { const p = await t.fn(b); if (p?.errs?.length) throw new Error('ページのエラー: ' + p.errs.join(' / ')); console.log('ok  ', t.name); }
    catch (e) { fail++; console.log('FAIL', t.name, '\n     ', e.message); }
  }
  await b.close();
  console.log(fail ? `${fail}件 失敗` : 'すべて成功');
  process.exit(fail ? 1 : 0);
})();
