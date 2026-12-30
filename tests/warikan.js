// 割り勘（index.html）の動作テスト。お試しモード（firebaseConfig を null）で開き、使い方（？）・3つの段階・支払い・相談・一覧の動きを確かめる。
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
const text = (p, sel) => p.locator(sel).innerText();
const copy = x => JSON.parse(JSON.stringify(x));
const tab = (p, t) => p.click(`#nav [data-tab=${t}]`);
const stored = async p => JSON.parse(await p.evaluate(k => localStorage.getItem('warikan-demo-' + k), K));
// 小窓のボタンを名前で押す
const press = async (p, name) => { await p.locator('#popA button', { hasText: name }).first().click(); await p.waitForTimeout(150); };
const ls = (d, me, x = {}) => ({ ['warikan-demo-' + K]: JSON.stringify(d), 'warikan-guide-seen': '1', ...(me ? { ['warikan-me-' + K]: me } : {}), ...x });
// 3人で割る。B と C が A に払う
const TRIO = (status = 'active', paid = {}) => ({ meta: { name: '旅行', status, paid, createdAt: now, updatedAt: now },
  members: { a: { name: 'あや', order: 1 }, b: { name: 'ぶん', order: 2 }, c: { name: 'ちか', order: 3 } },
  expenses: { e1: { title: '宿', amount: 9000, payer: 'a', participants: ['__all__'], date: '2026-11-08', createdAt: now, updatedAt: now } } });
const BA = 'b>a>JPY>3000', CA = 'c>a>JPY>3000';

async function open(b, hash, ls = {}) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(4000); p.errs = []; p.dialogs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('dialog', d => { p.dialogs.push(d.message()); d.accept(); });
  await ctx.route(/^https:\/\/example\.test\/warikan\/(#.*)?$/, r => r.fulfill({ contentType: 'text/html', body: PAGE }));
  await ctx.route(/example\.test\/warikan\/img\//, r => r.fulfill({ status: 404, body: '' }));
  await ctx.route(/cdnjs|gstatic|googleapis|jsdelivr/, r => r.abort());
  // 最初の1回だけ localStorage に入れる（開き直したときは入れ直さない）
  await ctx.addInitScript(ls => { if (sessionStorage.getItem('t-init')) return; sessionStorage.setItem('t-init', '1'); for (const [k, v] of Object.entries(ls)) localStorage.setItem(k, v); }, ls);
  await p.goto(BASE + hash); await p.waitForTimeout(350);
  return p;
}

test('初めて開くと「あなたは誰？」のあとに使い方が出る。2回目は出ない', async b => {
  const p = await open(b, '#k=' + K, { ['warikan-demo-' + K]: JSON.stringify(DATA) });
  ok(await visible(p, '#whoModal'), '最初は「あなたは誰？」');
  ok(!(await visible(p, '#guideModal')), '名前を選ぶ前は使い方を出さない');
  await p.click('#whoChips [data-me="y"]'); await p.waitForTimeout(200);
  const t = await text(p, '#guideBody');
  ok(t.includes('記録中') && t.includes('「送った」') && t.includes('自動で完了'), '3つの段階: ' + t);
  await p.click('#guideMore'); ok(await p.locator('#guideBody details').count() === 9, 'くわしく');
  await p.click('#guideOk'); ok(!(await visible(p, '#guideModal')), '閉じる');
  await p.reload(); await p.waitForTimeout(350);
  ok(!(await visible(p, '#guideModal')), '2回目は自動で出ない');
  await p.click('#helpBtn'); ok(await visible(p, '#guideModal'), '？で開く');
  ok((await p.locator('#backLink').getAttribute('href')) === './', '一覧へのリンク先');
  return p;
});

test('一覧の？は「送られてきた割り勘を開く」が先頭。自動では出さない', async b => {
  const p = await open(b, '', {});
  ok(!(await visible(p, '#guideModal')) && !(await visible(p, '#app')), '自動で出さない');
  await p.click('#topHelpBtn');
  ok((await text(p, '#guideBody')).startsWith('送られてきた割り勘を開く'), '先頭');
  return p;
});

test('自分で作った割り勘は完了まで一覧から外せない。3つの段階が出る', async b => {
  const hist = [{ k: 'mine00000000000000000000', name: '作った旅行', status: 'paying', mine: true, at: now },
    { k: 'mine00000000000000000001', name: '作って完了', status: 'settled', mine: true, at: now },
    { k: 'open00000000000000000000', name: '開いた旅行', status: 'active', at: now }];
  const p = await open(b, '', { 'warikan-history': JSON.stringify(hist) });
  const t = await text(p, '#histBody');
  ok(['精算中', '完了', '記録中'].every(x => t.includes(x)), t);
  await p.click('#histBody [data-mine]'); ok((await text(p, '#popT')) === 'まだ外せません', '理由');
  await press(p, 'わかった');
  ok(await p.locator('#histBody .hist').count() === 3, '外れていない');
  await p.locator('#histBody [data-unhist]').first().click();
  ok(await p.locator('#histBody .hist').count() === 2, '完了・開いただけのものは外せる');
  return p;
});

test('「作る」で作った割り勘は、自分のスマホで作成した印が付く', async b => {
  const p = await open(b, '', {});
  await p.fill('#newName', '新しい旅行'); await p.click('#newKeyBtn'); await p.waitForTimeout(700);
  const h = await p.evaluate(() => JSON.parse(localStorage.getItem('warikan-history')));
  ok(h.length === 1 && h[0].mine === true && h[0].name === '新しい旅行', JSON.stringify(h));
  ok((await text(p, '#tripTitle')) === '新しい旅行', '名前');
  await p.click('#whoAdd'); await p.fill('#aName', 'あや'); await p.click('#addForm [type=submit]'); await p.waitForTimeout(200);
  ok((await text(p, '#meBtn')).includes('あや'), '最初の人が自分になる');
  return p;
});

test('精算をはじめる → 送った・受け取った → 全員済んだら自動で完了', async b => {
  const p = await open(b, '#k=' + K, ls(TRIO(), 'b'));
  ok((await text(p, '#hero')).includes('いまのところ、払う') && (await text(p, '#hero')).includes('3,000'), '記録中の金額');
  ok((await p.locator('#steps').getAttribute('aria-label')) === 'いまは記録中', '記録中');
  await p.click('#startBtn'); ok((await text(p, '#popB')).includes('1件、合計9,000円'), await text(p, '#popB'));
  await press(p, 'まだ'); ok((await stored(p)).meta.status === 'active', 'まだ なら始まらない');
  await p.click('#startBtn'); await press(p, 'はじめる');
  let s = await stored(p); ok(s.meta.status === 'paying', '精算中');
  ok((await text(p, '#hero')).includes('あやに払う'), 'だれに払うか');
  ok((await text(p, '#pHome')).includes('あと2人'), 'あと2人');
  ok(await p.locator('#hero [data-paypay="3000"]').count() === 1, 'PayPay');
  await p.click('#hero [data-mark]'); await p.waitForTimeout(150);
  s = await stored(p); ok(s.meta.paid[BA].by === 'b' && s.meta.status === 'paying', JSON.stringify(s.meta));
  ok((await text(p, '#pHome')).includes('あと1人') && await p.locator('[data-undo]').count() === 1, '自分の分だけ取り消せる');
  await p.click('#meBtn'); await p.click('#whoChips [data-me="a"]'); await p.waitForTimeout(150);
  ok((await text(p, '#hero')).includes('3,000円は受け取り済み'), '受け取り済み');
  await p.locator('#pHome [data-mark]', { hasText: '受け取った' }).click(); await p.waitForTimeout(150);
  s = await stored(p); ok(s.meta.status === 'settled' && s.meta.paid[CA].by === 'a', '自動で完了');
  ok((await text(p, '#pHome')).includes('全員おわり！') && (await text(p, '#hero')).includes('旅行の合計'), '完了の画面');
  await p.locator('[data-undo]').first().click(); await p.waitForTimeout(150);
  ok((await stored(p)).meta.status === 'paying', '取り消すと精算中にもどる');
  return p;
});

test('ステータスを戻す：記録中は無反応。済みがあると理由が出て戻せない。なければ戻せる', async b => {
  const p = await open(b, '#k=' + K, ls(TRIO(), 'b'));
  await p.click('#backBtn', { force: true }); ok(!(await visible(p, '#pop')), '記録中は何も出ない');
  await p.click('#startBtn'); await press(p, 'はじめる');
  await p.click('#hero [data-mark]'); await p.waitForTimeout(150);
  await p.click('#backBtn'); ok((await text(p, '#popT')) === 'まだ戻せません' && (await text(p, '#popB')).includes('ぶん'), 'だれが済みか');
  await press(p, '閉じる'); await p.click('[data-undo]'); await p.waitForTimeout(150);
  await p.click('#backBtn'); await press(p, '戻す');
  const s = await stored(p); ok(s.meta.status === 'active' && !Object.keys(s.meta.paid).length, JSON.stringify(s.meta));
  ok(await visible(p, '#startBtn'), '記録中の画面');
  return p;
});

test('前からある完了の割り勘（印なし）は「済み」と出て、記録中に戻せる', async b => {
  const d = TRIO('settled'); delete d.meta.paid;
  const p = await open(b, '#k=' + K, ls(d, 'b'));
  ok((await text(p, '#pHome')).includes('全員おわり！') && await p.locator('[data-undo]').count() === 0, '済み');
  await p.click('#backBtn'); await press(p, '戻す');
  ok((await stored(p)).meta.status === 'active', '戻せる');
  return p;
});

test('金額確認中があると精算をはじめられない。お金のやりとりがなければ、そのまま完了', async b => {
  const d = TRIO(); d.expenses.e2 = { ...d.expenses.e1, title: 'レシート', amount: 0, pending: true };
  let p = await open(b, '#k=' + K, ls(d, 'b'));
  ok(!(await text(p, '#pHome')).includes('金額確認中'), 'ふだんは出さない');
  await p.click('#startBtn'); ok((await text(p, '#popT')) === 'まだ精算をはじめられません', '止まる');
  await press(p, 'その支払いを見る'); ok(await visible(p, '#exp-e2'), '支払いへ');
  ok((await stored(p)).meta.status === 'active', '記録中のまま');
  await p.context().close();
  const z = TRIO(); z.expenses.e1.participants = ['a'];
  p = await open(b, '#k=' + K, ls(z, 'a'));
  await p.click('#startBtn'); await press(p, 'はじめる');
  ok((await stored(p)).meta.status === 'settled', 'そのまま完了');
  return p;
});

test('外貨は通貨ごとに精算する。2件以上払うときは行ごとに「送った」', async b => {
  const d = TRIO(); d.expenses.e2 = { ...d.expenses.e1, title: 'Lunch', amount: 3000, currency: 'USD' };
  const p = await open(b, '#k=' + K, ls(d, 'b'));
  ok((await text(p, '#hero')).includes('ほかに $10.00 払う'), await text(p, '#hero'));
  await p.click('#startBtn'); await press(p, 'はじめる');
  ok(await p.locator('#hero [data-mark]').count() === 0 && await p.locator('#pHome [data-mark]').count() === 2, '行に2つ');
  ok(await p.locator('#pHome [data-paypay]').count() === 1, 'PayPayは円だけ');
  await p.click('[data-mark="b>a>USD>1000"]'); await p.waitForTimeout(150);
  ok((await stored(p)).meta.paid['b>a>USD>1000'].by === 'b', '外貨の印');
  ok(await p.locator('#hero [data-mark]').count() === 1, '残りが円の1件なら上に大きく');
  return p;
});

test('精算中は追加・修正・削除・メンバー追加を押すと理由が出る。名前の変更はできる', async b => {
  const p = await open(b, '#k=' + K, ls(TRIO('paying'), 'b'));
  await p.click('#addMem'); ok((await text(p, '#popT')) === 'いまは追加できません', 'メンバー'); await press(p, '閉じる');
  await tab(p, 'list');
  for (const sel of ['#addBtn', '[data-edit=e1]', '[data-delx=e1]']) { await p.click(sel); ok((await text(p, '#popT')) === 'いまは変えられません', sel); await press(p, '閉じる'); }
  await p.click('[data-edit=e1]'); await press(p, 'この支払いを相談する');
  ok(await visible(p, '#boardFocus') && (await p.locator('#bExp').inputValue()) === 'e1', '相談へ');
  await tab(p, 'home'); await p.click('#meBtn'); await p.click('#whoRen');
  await p.fill('#rName', 'ちか'); await p.click('#renForm [type=submit]'); ok((await text(p, '#renErr')).includes('同じ名前'), '同じ名前は断る');
  await p.fill('#rName', 'ぶんた'); await p.click('#renForm [type=submit]'); await p.waitForTimeout(150);
  const s = await stored(p); ok(s.members.b.name === 'ぶんた' && s.members.b.order === 2, '名前だけ変わる');
  ok((await text(p, '#meBtn')).includes('ぶんた'), '画面も変わる');
  return p;
});

test('支払いを追加・修正・削除して、履歴から元に戻せる', async b => {
  const p = await open(b, '#k=' + K, ls(TRIO(), 'b', { 'warikan-latermode': '0' }));
  await p.click('#homeAdd'); await p.fill('#fAmount', '1200'); await p.fill('#fTitle', '昼');
  await p.click('#detailBtn'); await p.locator('#fParts label', { hasText: 'ちか' }).click();
  ok(!(await p.locator('#fAll').isChecked()) && await p.locator('#fParts input:checked').count() === 2, '1人押すと全員が外れて、その人だけ抜ける');
  ok((await text(p, '#perHead')).includes('2人で割って、1人あたり約600円'), await text(p, '#perHead'));
  await p.click('#saveBtn'); await p.waitForTimeout(150);
  let s = await stored(p); const id = Object.keys(s.expenses).find(k => k !== 'e1');
  ok(s.expenses[id].amount === 1200 && s.expenses[id].participants.join() === 'a,b' && s.expenses[id].createdBy === 'b', JSON.stringify(s.expenses[id]));
  await tab(p, 'list'); await p.click(`[data-edit="${id}"]`); await p.fill('#fAmount', '1500'); await p.click('#saveBtn'); await p.waitForTimeout(150);
  ok((await text(p, '#exp-' + id)).includes('1,500円'), '修正');
  await p.click(`[data-delx="${id}"]`); await press(p, '削除する'); ok(!(await p.locator('#exp-' + id).count()), '削除');
  await p.click('#histAllBtn'); const t = await text(p, '#logBody'); ok(t.includes('昼を追加') && t.includes('昼を直した') && t.includes('昼を消した'), t);
  await p.click('[data-restore]'); await press(p, '元に戻す'); await p.waitForTimeout(450);
  ok(await visible(p, '#exp-' + id), '元に戻る');
  return p;
});

test('ほかの人が変えた支払いのお知らせ。「確認した」で消える', async b => {
  const d = TRIO(); d.expenses.e1.createdBy = 'a';
  const seen = { at: 1, items: { e1: { sig: 'x', title: '宿', amount: 6000 }, zz: { sig: 'x', title: 'お茶', amount: 600 } } };
  const p = await open(b, '#k=' + K, ls(d, 'b', { ['warikan-seen-' + K]: JSON.stringify(seen) }));
  ok((await text(p, '#chgBtn')).includes('2件変えました'), 'お知らせ'); await p.click('#chgBtn');
  const t = await text(p, '#pList'); ok(t.includes('6,000円から9,000円に') && t.includes('お茶 600円'), t);
  await p.click('#changesOk'); await tab(p, 'home'); ok(!(await p.locator('#chgBtn').count()), '消える');
  return p;
});

test('メンバー管理：支払いに入っている人は消せない。「全員」だけの人は確認して消せる', async b => {
  const p = await open(b, '#k=' + K, ls(TRIO(), 'b'));
  await p.click('#menuBtn'); await p.click('#memBtn');
  await p.click('#memberList [data-del=a]'); ok((await text(p, '#popT')).includes('削除できません'), '払った人'); await press(p, 'わかった');
  const color = () => p.locator('#memberList .row', { hasText: 'ちか' }).locator('.av').evaluate(e => e.style.background);
  const c0 = await color();
  await p.click('#memberList [data-del=b]'); await press(p, '削除する');
  ok(!(await stored(p)).members.b, '消える'); ok(await color() === c0, 'ほかの人の色は変わらない');
  return p;
});

test('同じ字で始まる人は2文字のアイコン', async b => {
  const d = TRIO(); d.members = { a: { name: 'はると', order: 1 }, b: { name: 'はるか', order: 2 }, c: { name: 'みお', order: 3 } };
  const p = await open(b, '#k=' + K, ls(d, 'b'));
  const t = await p.locator('#pHome .row .av').allInnerTexts(); ok(['はと', 'はか', 'み'].every(x => t.includes(x)), t.join());
  return p;
});

test('名前や内容に入れた記号は、そのまま文字として出る', async b => {
  const d = TRIO('paying', { [BA]: { by: 'b', at: now } }), x = '<img src=x onerror="window.__x=1">'; d.members.b.name = '<b>x</b>'; d.expenses.e1.title = x; d.meta.name = x;
  d.messages = { m: { text: x + '@<b>x</b>', by: 'a', expenseId: 'e1', createdAt: now } };
  const p = await open(b, '#k=' + K, ls(d, 'b'));
  await p.click('#backBtn'); await press(p, '閉じる'); await tab(p, 'list'); await tab(p, 'chat'); await tab(p, 'home'); await p.click('#meBtn');
  ok(!(await p.evaluate(() => window.__x)) && !(await p.locator('#app img').count()), '埋めこまれない');
  return p;
});

test('「写真だけで入力する」は最初からオン。外したらそのスマホではオフのまま', async b => {
  const p = await open(b, '#k=' + K, ls(DATA, 'y'));
  await p.click('#homeAdd');
  ok(await p.locator('#laterMode').isChecked() && !(await visible(p, '#fAmount')) && !(await visible(p, '#fDate')), '最初はオン');
  await p.click('#saveBtn'); ok((await text(p, '#popT')).includes('先に写真'), '写真がないと保存しない'); await press(p, '閉じる');
  await p.click('#laterMode'); await p.click('#sheetClose'); await p.reload(); await p.waitForTimeout(350);
  await p.click('#homeAdd');
  ok(!(await p.locator('#laterMode').isChecked()), '外したらオフのまま');
  return p;
});

test('共有はURLを渡す。共有メニューがなければコピーになる', async b => {
  const p = await open(b, '#k=' + K, ls(DATA, 'y'));
  await p.click('#shareOpen');
  ok((await text(p, '#shareModal .caution')).includes('共有するときの注意'), '注意書き');
  await p.evaluate(() => { window.__shared = null; navigator.share = async d => { window.__shared = d; }; });
  await p.click('#shareBtn'); await p.waitForTimeout(100);
  const d = await p.evaluate(() => window.__shared);
  ok(d && d.url.includes('#k=') && d.text.includes('旅行'), JSON.stringify(d));
  await p.evaluate(() => { delete navigator.share; Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); window.__copied = null; navigator.clipboard.writeText = async v => { window.__copied = v; }; });
  await p.click('#shareBtn'); await p.waitForTimeout(100);
  ok((await p.evaluate(() => window.__copied) || '').includes('#k='), 'コピーになる');
  return p;
});

test('「PayPayで送る」は精算中の払う人だけ。押すと金額をコピーしてPayPayを開く', async b => {
  let p = await open(b, '#k=' + K, ls(TRIO('paying'), 'a'));
  ok(await p.locator('[data-paypay]').count() === 0, '受け取る側には出さない'); await p.context().close();
  p = await open(b, '#k=' + K, ls(TRIO('paying'), 'b'));
  await p.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async v => { window.__copied = v; }; });
  const req = p.waitForRequest(r => r.url().startsWith('paypay:'), { timeout: 1000 }).catch(() => null);
  await p.click('#hero [data-paypay]'); await p.waitForTimeout(200);
  ok(await p.evaluate(() => window.__copied) === '3000', 'コピー');
  ok((await text(p, '#toast')).includes('3,000円'), 'お知らせ');
  await req;
  return p;
});

test('「全員の分」がある割り勘に新しい人が加わっても、聞かずに「全員」のまま（新しい人も含めて割る）', async b => {
  const p = await open(b, '#k=' + K, ls(DATA));
  await p.click('#whoAdd'); await p.fill('#aName', 'いくお'); await p.click('#addForm [type=submit]'); await p.waitForTimeout(200);
  let d = await stored(p);
  ok(JSON.stringify(d.expenses.e1.participants) === '["__all__"]' && Object.values(d.members).some(m => m.name === 'いくお'), '追加');
  ok((await text(p, '#meBtn')).includes('いくお'), '自分になる');
  await p.click('#addMem'); await p.fill('#aName', 'いくお'); await p.click('#addForm [type=submit]'); ok((await text(p, '#addErr')).includes('同じ名前'), '同じ名前は断る');
  await p.fill('#aName', 'B'); await p.click('#addForm [type=submit]'); await p.waitForTimeout(150);
  ok((await text(p, '#toast')).includes('「全員」の支払い1件にも入ります'), 'お知らせ');
  d = await stored(p); ok(JSON.stringify(d.expenses.e1.participants) === '["__all__"]', '全員のまま');
  ok((await text(p, '#hero')).includes('500'), '4人で割る（2000円→1人500円）');
  return p;
});

test('相談：書く・支払いとの行き来・未読・自分あて', async b => {
  const d = TRIO(); d.messages = { m1: { text: '@ぶん これ誰の分？', by: 'a', expenseId: 'e1', createdAt: now }, m2: { text: 'おつかれ', by: 'c', expenseId: '', createdAt: now } };
  const p = await open(b, '#k=' + K, ls(d, 'b'));
  ok((await text(p, '#navBoard')).trim() === '@2', '未読: ' + await text(p, '#navBoard'));
  await p.waitForTimeout(1600); ok((await text(p, '#navBoard')).trim() === '@2', '開くまでは未読のまま');
  await tab(p, 'list'); await p.click('[data-talk=e1]');
  ok(await p.locator('.msg.focus').count() === 1 && await p.locator('.msg.dim').count() === 1 && await p.locator('.msg.tome').count() === 1, '目立たせる');
  await p.fill('#bText', '全員だよ'); await p.click('#bSend'); await p.waitForTimeout(150);
  ok(Object.values((await stored(p)).messages).some(m => m.text === '全員だよ' && m.by === 'b' && m.expenseId === 'e1'), '保存');
  await p.waitForTimeout(1700); ok((await text(p, '#navBoard')).trim() === '', '読んだら消える');
  await p.locator('[data-jump=e1]').first().click(); ok(await p.locator('#exp-e1.flash').count() === 1, '支払いへ戻る');
  return p;
});

test('おてつだいAIの日付の質問に「日付を直す」「このままでいい」ボタン。押すと押した人の名前で記録され、ボタンは消える', async b => {
  const d = JSON.parse(JSON.stringify(DATA)), t0 = now - 60000;
  d.messages = {
    q1: { text: '@ゆうき レシートの日付は 2026/11/07 でした。下のボタンで選んでください。', by: 'auto', expenseId: 'e1', dateAsk: '2026-11-07', createdAt: t0 },
    q2: { text: '@ゆうき レシートの日付は 2026/11/7 でした。今はご自身が入力した日付の 11/8 で入っています。', by: 'auto', expenseId: 'e2', createdAt: t0 } };
  d.expenses.e2 = { ...d.expenses.e1, title: '夕食' };
  const p = await open(b, '#k=' + K, { ['warikan-demo-' + K]: JSON.stringify(d), ['warikan-me-' + K]: 'a', 'warikan-guide-seen': '1' });
  await tab(p, 'chat');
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
  ok(L[1] === '旅行,2026-11-08,昼食,JPY,2000,自分,3,667,2000,確定,記録中', L[1]);   // 3人で割ると端数1円はメンバー順で先の自分
  ok(L[2] === '旅行,2026-11-09,そば,JPY,1000,ほかの人,3,334,0,確定,記録中', L[2]);
  ok(L[3] === '旅行,2026-11-09,"おみやげ, 箱",JPY,1500,自分,1,1500,1500,確定,記録中', L[3]);
  ok(L[4] === '旅行,2026-11-10,レシート,JPY,,ほかの人,3,,,金額確認中,記録中', L[4]);
  ok(!csv.includes('Cさん') && !csv.includes(',A,'), 'ほかの人の名前は出さない');
  return p;
});

(async () => {
  const b = await chromium.launch();
  let fail = 0;
  const only = process.argv[2], queue = tests.filter(t => !only || t.name.includes(only));
  // 4つずつ並べて動かす
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let t; (t = queue.shift());) {
      try { const p = await t.fn(b); if (p?.errs?.length) throw new Error('ページのエラー: ' + p.errs.join(' / ')); if (p?.dialogs?.length) throw new Error('端末の小窓が出た: ' + p.dialogs.join(' / ')); console.log('ok  ', t.name); await p.context().close(); }
      catch (e) { fail++; console.log('FAIL', t.name, '\n     ', e.message.split('\n').slice(0, 6).join('\n      ')); }
    }
  }));
  await b.close();
  console.log(fail ? `${fail}件 失敗` : 'すべて成功');
  process.exit(fail ? 1 : 0);
})();
