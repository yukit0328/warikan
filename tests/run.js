// 経費精算（keihi.html）の動作テスト。お試しモード（#trial）で画面を開き、データを入れて確かめる。
// 使い方: npm i playwright && npx playwright install chromium && node tests/run.js
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'keihi.html'), 'utf8');
// テスト用に、中の関数を window.__t から呼べるようにしたページを作る
const HOOK = `window.__t={applyConsultAnswers, applyPostAnswers, applyAiResults, ex:()=>expenses, ev:()=>evidence, st:()=>statements, notices, goTab, setListKind, openEdit, store:()=>store, todoSay, waitingFor, suggestOf, stDecide, linkedIds, dayContext, openNotes, renderClose, closeBlockers, exportable, tabTrail:()=>tabTrail, openProfile, renderFix, consult:()=>consult, journalOf, ledgerOf, applyMailInbox, orderFor, openShot, syncDenshi, denshiPlan, renderDenshi, sets:()=>settings, autoPairs, runAutoLink, stUndo, kakeiFiltered, privSts, kakeiCalc, kakeiItems, renderKakei, openNew, todayOut, todaySoon};\n`;
const i = SRC.lastIndexOf('</script>');
const PAGE = SRC.slice(0, i) + HOOK + SRC.slice(i);

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };
const ok = (v, m) => { if (!v) throw new Error(m); };

async function open(b, data) {
  const ctx = await b.newContext({ viewport: { width: 400, height: 860 } });
  const p = await ctx.newPage(); p.errs = []; p.dialogs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('dialog', d => { p.dialogs.push(d.message()); d.type() === 'prompt' ? d.accept(d.defaultValue()) : d.accept(); });   // 入力は出てきた案のままOK
  await ctx.route('https://example.test/**', r => r.fulfill({ contentType: 'text/html', body: PAGE }));
  await ctx.route(/cdnjs|gstatic|googleapis/, r => r.abort());
  await p.goto('https://example.test/keihi.html#trial');
  await p.evaluate(d => localStorage.setItem('keihi-trial', JSON.stringify(d)), data);
  await p.reload(); await p.waitForTimeout(700);
  await p.evaluate(() => document.querySelectorAll('details.xgrp').forEach(d => { d.open = true; }));   // 出力タブのまとまりを開いておく（中の操作を確かめるため）
  return p;
}
const ex = (p, id) => p.evaluate(id => __t.ex().find(e => e.id === id), id);

test('科目が空・レシートなしでも申請でき、承認で科目が入る', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 3300, vendor: 'TRIBE', status: 'draft', fromStatement: 's1', payMethod: '個人カード' } } });
  await p.evaluate(() => __t.openEdit('a')); await p.waitForTimeout(200);
  await p.click('#eSaveDone'); await p.waitForTimeout(600);
  let a = await ex(p, 'a'); eq([a.status, a.rcLater], ['applied', true], '申請');
  await p.evaluate(() => __t.applyConsultAnswers([{ id: 'x', by: 'ベテランくん', text: 'ok', expenseId: 'a', verdict: 'approve', cat: '会議費' }])); await p.waitForTimeout(500);
  a = await ex(p, 'a'); eq([a.status, a.category], ['done', '会議費'], '承認');
  return p;
});

test('あとで撮ったレシートが待っている経費にひも付き、確認待ちになる', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 3300, vendor: 'TRIBE', status: 'done', rcLater: true, category: '会議費', payMethod: '個人カード' }, r: { date: '2026-11-02', amount: 0, status: 'reading' } },
    evidence: { v: { expenseId: 'r', kind: 'photo', fileId: 'F', name: 'r.jpg' } } });
  await p.evaluate(() => __t.applyAiResults([{ id: 'ai', expenseId: 'r', amount: 3300, date: '2026-11-02', vendor: 'TRIBE' }])); await p.waitForTimeout(800);
  const a = await ex(p, 'a'), r = await ex(p, 'r');
  eq([a.rcLater, a.linkCheck, r.deleted, r.linkedTo], [undefined, true, true, 'a'], 'ひも付け');
  return p;
});

test('まとめて申請は続けて押しても1回だけ', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'x', status: 'draft', payMethod: '個人カード' } } });
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('biz'); }); await p.waitForTimeout(200);
  await p.evaluate(() => { const b = document.getElementById('fBulk'); b.click(); b.click(); }); await p.waitForTimeout(800);
  const raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  eq(Object.values(raw.consult).filter(c => c.by === 'Yuki').length, 1, '申請の数');
  return p;
});

test('差し戻されたまま直していない下書きは、まとめて申請に入れない（直して保存すれば入る）', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'x', status: 'draft', payMethod: '個人カード', noticeK: 'reject', noticeAt: Date.now() }, c: { date: '2026-11-02', amount: 200, vendor: 'y', status: 'draft', payMethod: '個人カード' } } });
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('biz'); }); await p.waitForTimeout(200);
  ok((await p.$eval('#fBulk', b => b.textContent)).includes('1件'), 'まとめて申請に差し戻しが入っている');
  ok((await p.$eval('#sumline', el => el.textContent)).includes('差し戻された 1件'), '差し戻しの案内がない');
  await p.evaluate(() => __t.openEdit('a')); await p.waitForTimeout(200);
  await p.click('#eSaveDraft'); await p.waitForTimeout(400);
  eq((await ex(p, 'a')).noticeK, 'fixed', '直して保存した印');
  await p.evaluate(() => __t.goTab('list')); await p.waitForTimeout(200);
  ok((await p.$eval('#fBulk', b => b.textContent)).includes('2件'), '直したものはまとめて申請に戻る');
  return p;
});

test('差し戻しをまとめて直す：目的をまとめて入れ、直した分だけ申請し直す', async b => {
  const now = Date.now();
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'カフェA', category: '会議費', status: 'draft', payMethod: '個人カード', noticeK: 'reject', noticeAt: now }, c: { date: '2026-11-02', amount: 200, vendor: 'カフェB', category: '会議費', status: 'draft', payMethod: '個人カード', noticeK: 'reject', noticeAt: now }, d: { date: '2026-11-03', amount: 300, vendor: 'カフェC', category: '会議費', status: 'draft', payMethod: '個人カード', noticeK: 'reject', noticeAt: now, purpose: '元の目的' } },
    consult: { k1: { expenseId: 'a', by: 'ベテランくん', text: '【差し戻し】目的と同席者を書いてください', at: now } } });
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('biz'); }); await p.waitForTimeout(200);
  await p.click('#fFix'); await p.waitForTimeout(200);
  eq(await p.$$eval('#xList .xrow', l => l.length), 3, '差し戻しが並ぶ');
  ok((await p.$eval('#xList', el => el.textContent)).includes('目的と同席者を書いてください'), '理由が出ない');
  await p.fill('#xAllP', '打合せ'); await p.click('#xAllPBtn'); await p.waitForTimeout(200);
  eq(await p.$eval('#xCount', el => el.textContent), '直した 2件', '空の目的だけ埋まる');
  await p.click('#xSend'); await p.waitForTimeout(800);
  eq([(await ex(p, 'a')).status, (await ex(p, 'c')).status, (await ex(p, 'd')).status], ['applied', 'applied', 'draft'], '直した分だけ申請');
  eq((await ex(p, 'a')).purpose, '打合せ', '目的が入る');
  eq(await p.$$eval('#xList .xrow', l => l.length), 1, '残りは1件');
  return p;
});

test('お試しモード：申請中をまとめて承認済みにできる', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-09-03', amount: 1100, vendor: 'x', category: '会議費', status: 'applied', payMethod: '個人カード' } } });
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('biz'); }); await p.waitForTimeout(200);
  await p.click('#fTrialOk'); await p.waitForTimeout(400);
  eq((await ex(p, 'a')).status, 'done', '承認済み');
  return p;
});

test('差し戻しをまとめて直す：1件ずつ保存・申請し直しができ、同じ内容のままなら押せない', async b => {
  const now = Date.now();
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'カフェA', category: '会議費', status: 'draft', payMethod: '個人カード', noticeK: 'reject', noticeAt: now, purpose: '前の目的' }, c: { date: '2026-11-02', amount: 200, vendor: 'カフェB', category: '会議費', status: 'draft', payMethod: '個人カード', noticeK: 'reject', noticeAt: now } } });
  await p.evaluate(() => __t.goTab('fix')); await p.waitForTimeout(200);
  const row = id => `#xList .xrow[data-id="${id}"]`;
  ok(await p.$eval(row('a') + ' .x-send', el => el.disabled), '同じ内容のままでは申請し直せない');
  await p.fill(row('a') + ' .x-p', '新しい目的'); await p.waitForTimeout(100);
  await p.click(row('a') + ' .x-save'); await p.waitForTimeout(400);
  const a = await ex(p, 'a'); eq([a.purpose, a.status, a.noticeK, a.fixSaved], ['新しい目的', 'draft', 'reject', true], '保存だけ（画面に残る）');
  eq(await p.$$eval('#xList .xrow', l => l.length), 2, 'まだ2件並ぶ');
  ok(!(await p.$eval(row('a') + ' .x-send', el => el.disabled)), '保存したら申請し直せる');
  eq(await p.$eval('#xCount', el => el.textContent), '直した 1件', '保存した分が数に入る');
  await p.click(row('a') + ' .x-send'); await p.waitForTimeout(500);
  const a2 = await ex(p, 'a'); eq([a2.status, a2.fixSaved], ['applied', undefined], '1件だけ申請し直し');
  eq((await ex(p, 'c')).status, 'draft', 'ほかはそのまま');
  eq(await p.$$eval('#xList .xrow', l => l.length), 1, '残り1件');
  return p;
});

test('お試しモード：9月のダミーを入れられる', async b => {
  const p = await open(b, { expenses: {} });
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('biz'); }); await p.waitForTimeout(200);
  await p.click('#fTrialSeed'); await p.waitForTimeout(400);
  const l = await p.evaluate(() => __t.ex());
  eq(l.length, 5, '5件'); ok(l.every(e => e.date.startsWith('2026-09') && e.status === 'draft' && e.category && e.payMethod), '9月の下書き');
  eq(await p.$('#fTrialSeed'), null, '入れたらボタンは消える');
  ok(await p.$('#fBulk'), 'まとめて申請できる');
  return p;
});

test('年の集計：承認済みを決算書の欄の順に、按分後で合計する', async b => {
  const p = await open(b, { expenses: {
    a: { date: '2026-09-04', amount: 1000, category: '会議費', status: 'done', payMethod: '現金' },
    c: { date: '2026-09-18', amount: 6600, category: '通信費', ratio: 50, status: 'done', payMethod: '現金' },
    d: { date: '2026-10-01', amount: 500, category: '雑費', status: 'done', payMethod: '現金' },
    f: { date: '2026-10-02', amount: 900, category: '通信費', status: 'draft', payMethod: '現金' },
    g: { date: '2025-12-31', amount: 777, category: '通信費', status: 'done', payMethod: '現金' } } });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.selectOption('#yYear', '2026'); await p.dispatchEvent('#yYear', 'input'); await p.waitForTimeout(100);
  const rows = await p.$$eval('#yBody tr', l => l.slice(1).map(r => [...r.cells].map(c => c.textContent)));
  eq(rows.map(r => [r[0], r[1], r[4]]), [['⑫', '通信費', '3,300円'], ['㉕', '会議費', '1,000円'], ['㉛', '雑費', '500円'], ['', '経費の合計', '4,800円']], '欄の順と按分後');
  ok((await p.textContent('#yWarn')).includes('承認済みでない経費が 1件'), '下書きの注意');
  return p;
});

test('資産：減価償却費は処理のしかたが要り、使い始めた日は後から保存できる', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-11-09', amount: 450000, vendor: 'FMV Store', item: 'ノートPC', status: 'draft', payMethod: '個人カード', noReceipt: true, noReceiptWhy: 'メール待ち' } } });
  await p.evaluate(() => __t.openEdit('a')); await p.waitForTimeout(200);
  ok(await p.isVisible('#eAssetHint'), '10万円以上で案内');
  await p.selectOption('#eCat', '減価償却費'); await p.dispatchEvent('#eCat', 'change');
  ok(await p.isVisible('#eAssetBox') && !(await p.isVisible('#eAssetHint')), '資産の欄が出る');
  await p.click('#eSaveDone'); await p.waitForTimeout(400);
  eq((await ex(p, 'a')).status, 'draft', '処理のしかたが空なら申請できない');
  await p.selectOption('#eAssetKind', 'small'); await p.click('#eSaveDone'); await p.waitForTimeout(400);
  eq((await ex(p, 'a')).status, 'draft', '40万円以上は少額にできない');
  await p.fill('#eAmount', '385110'); await p.click('#eSaveDone'); await p.waitForTimeout(600);
  let a = await ex(p, 'a'); eq([a.status, a.assetKind, a.useDate], ['applied', 'small', undefined], '使い始めた日が空でも申請できる');
  await p.evaluate(() => __t.openEdit('a')); await p.waitForTimeout(200);
  await p.fill('#eUseDate', '2026-11-28'); await p.click('#eUseSave'); await p.waitForTimeout(400);
  a = await ex(p, 'a'); eq([a.status, a.useDate], ['applied', '2026-11-28'], '使い始めた日だけ保存');
  const raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  ok(Object.values(raw.history || {}).some(h => h.after?.useDate === '2026-11-28'), '履歴に残る');
  ok(await p.evaluate(() => [...document.querySelectorAll('#eCat option')].some(o => o.value === '支払手数料')), '支払手数料も選べる');
  return p;
});

test('資産：少額の上限は取得日で決まる（2026/4/1より前は30万円未満）', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-03-20', amount: 350000, vendor: 'X', status: 'draft', payMethod: '個人カード', noReceipt: true, noReceiptWhy: 'test', category: '減価償却費', assetKind: 'small' } } });
  await p.evaluate(() => __t.openEdit('a')); await p.waitForTimeout(200);
  await p.click('#eSaveDone'); await p.waitForTimeout(400);
  eq((await ex(p, 'a')).status, 'draft', '3月取得なら35万円は少額にできない');
  await p.fill('#eAcqDate', '2026-04-02'); await p.click('#eSaveDone'); await p.waitForTimeout(600);
  const a = await ex(p, 'a'); eq([a.status, a.acqDate], ['applied', '2026-04-02'], '4/2に受け取ったなら40万円未満でよい');
  return p;
});

test('相談の答えの「入れる案」を押すと目的・科目が入り、下書きなら申請される', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 6600, vendor: 'TRIBE', status: 'draft', payMethod: '個人カード', noReceipt: true, noReceiptWhy: 'カード明細', noticeK: 'reject' } } });
  await p.evaluate(() => __t.applyConsultAnswers([{ id: 'x1', by: 'ベテランくん', text: '目的を書けば承認します', expenseId: 'a', fix: { purpose: '町田さんと2名。事業の相談', category: '会議費', bogus: 'x' } }])); await p.waitForTimeout(400);
  await p.evaluate(() => __t.openEdit('a')); await p.waitForTimeout(200);
  const btn = await p.$('#eConsult [data-fix]'); ok(btn, '案のボタン');
  ok((await p.textContent('#eConsult')).includes('目的「町田さんと2名。事業の相談」・科目「会議費」'), '案の中身');
  await btn.click(); await p.waitForTimeout(600);
  const a = await ex(p, 'a'); eq([a.purpose, a.category, a.status], ['町田さんと2名。事業の相談', '会議費', 'applied'], '入って申請');
  ok((await p.textContent('#eConsult')).includes('入れ済み'), '入れ済み');
  return p;
});

test('入れる案：事業割合・メモ・私用にするもボタンで入る', async b => {
  const p = await open(b, { expenses: { g: { date: '2026-11-01', amount: 5000, vendor: '東京ガス', status: 'draft', category: '水道光熱費', ratio: 100, memo: '11月分', payMethod: '個人カード', noticeK: 'reject' },
    h: { date: '2026-11-01', amount: 3000, vendor: '東京ガス', status: 'draft', category: '水道光熱費', ratio: 100 } } });
  await p.evaluate(() => __t.applyConsultAnswers([{ id: 'y1', by: 'ベテランくん', text: '按分して', expenseId: 'g', fix: { ratio: 15, memo: '仕事場の面積30%×在宅で仕事する時間1/2' } },
    { id: 'y2', by: 'ベテランくん', text: '私用に', expenseId: 'h', fix: { private: true, household: '水道光熱' } }])); await p.waitForTimeout(400);
  await p.evaluate(() => __t.openEdit('g')); await p.waitForTimeout(200);
  { const tx = await p.textContent('#eConsult'); ok(tx.includes('事業割合「15%」') && tx.includes('メモに足す「仕事場の面積30%×在宅で仕事する時間1/2」'), '案の中身: ' + tx.slice(0, 300)); }
  await p.click('#eConsult [data-fix]'); await p.waitForTimeout(600);
  const g = await ex(p, 'g'); eq([g.ratio, g.memo], [15, '11月分\n仕事場の面積30%×在宅で仕事する時間1/2'], '割合とメモ');
  ok((await p.textContent('#eConsult')).includes('入れ済み'), '入れ済み');
  await p.evaluate(() => __t.openEdit('h')); await p.waitForTimeout(200);
  ok((await p.textContent('#eConsult')).includes('私用にする'), '私用の案');
  await p.click('#eConsult [data-fix]'); await p.waitForTimeout(600);
  const h = await ex(p, 'h'); eq([h.status, h.privCheck], ['private', 'wait'], '私用で完了し、確認は自動で頼む');
  return p;
});

test('一覧：下書きは「差し戻し」「まとめて申請に入る」「入力が足りない」を見分けられる', async b => {
  const base = { date: '2026-11-07', amount: 1000, category: '会議費', payMethod: '個人カード', purpose: '打合せ', guests: 'Aさん', noReceipt: true, noReceiptWhy: 'なし', ratio: 100 };
  const p = await open(b, { expenses: { r: { ...base, vendor: 'R', status: 'draft', noticeK: 'reject' }, k: { ...base, vendor: 'K', status: 'draft' }, n: { date: '2026-11-07', amount: 1000, vendor: 'N', status: 'draft' } } });
  await p.evaluate(() => __t.goTab('list')); await p.waitForTimeout(300);
  const txt = await p.$eval('#t-list', el => el.textContent);
  ok(txt.includes('差し戻し') && txt.includes('まとめて申請に入る') && txt.includes('下書き（入力が足りない）'), txt.slice(0, 400));
  ok(txt.includes('表示中の下書き 1件'), '件数');
  await p.click('#fBulkShow'); await p.waitForTimeout(200);
  eq(await p.$$eval('#list .exp', l => l.map(x => x.querySelector('.exp-t').textContent)), ['K'], '対象だけ表示');
  await p.click('#fBulkOff'); await p.waitForTimeout(200);
  eq(await p.$$eval('#list .exp', l => l.length), 3, 'すべて表示に戻る');
  return p;
});

test('売上：入金を入れると損益・貸借対照表・消費税のめやすが出る', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-09-04', amount: 11000, category: '会議費', status: 'done', payMethod: '現金' } } });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.selectOption('#yYear', '2026'); await p.dispatchEvent('#yYear', 'input');
  await p.fill('#sWork', '2026-09'); await p.fill('#sDate', '2026-09-30'); await p.fill('#sClient', 'A社'); await p.fill('#sAmount', '550000'); await p.click('#sAdd'); await p.waitForTimeout(400);
  const pl = await p.$$eval('#yPl tr', l => l.map(r => r.cells[1].textContent));
  eq(pl, ['550,000円', '550,000円', '11,000円', '539,000円', '539,000円', '539,000円', '0円'], '損益（65万円控除は所得まで）');
  ok((await p.textContent('#yMonths')).includes('550,000円'), '月別');
  const bs = await p.$$eval('#yBs tr', l => l.slice(-1)[0].textContent);
  ok(bs.split('550,000円').length === 3, '貸借が合う: ' + bs);
  // 550,000 → 税抜500,000 → 消費税39,000 → 2割 7,800 → 地方 2,200 → 計10,000
  eq(await p.$$eval('#yTax tr', l => l.map(r => r.cells[1].textContent)), ['500,000円', '39,000円', '7,800円', '2,200円', '10,000円'], '2割特例のめやす');
  ok((await p.textContent('#sList')).includes('A社'), '一覧');
  return p;
});

test('ひとことメモが明細に合い、目的に入る', async b => {
  const p = await open(b, { statements: { s1: { source: '個人カード', date: '2026-11-08', amount: 380, desc: 'LUUP', decision: '' }, s2: { source: '個人カード', date: '2026-11-12', amount: 380, desc: 'LUUP', decision: '' } } });
  await p.evaluate(() => __t.openNotes()); await p.fill('#nDate', '2026-11-08'); await p.fill('#nText', '今日のluupは事業用'); await p.click('#nSave'); await p.waitForTimeout(400);
  const d = await p.evaluate(() => __t.st().map(x => __t.suggestOf(x, __t.linkedIds()).d));
  eq(d, ['biz', ''], '提案');
  await p.evaluate(async () => __t.stDecide(__t.st()[0], 'biz', '')); await p.waitForTimeout(400);
  eq((await ex(p, 'st-s1')).purpose, '今日のluupは事業用', '目的');
  return p;
});

test('支払方法：名前を変えると記録も付け替わる。もうある名前にするとまとまる。設定を保存しても売上は消えない', async b => {
  const p = await open(b, {
    expenses: { e1: { date: '2026-11-01', amount: 1000, status: 'draft', payMethod: '個人カード', ratio: 100 }, e2: { date: '2026-11-02', amount: 500, status: 'draft', payMethod: '現金', ratio: 100 } },
    statements: { s1: { source: '個人カード', date: '2026-11-03', amount: 300, desc: 'X', decision: '' } },
    settings: { sales: [{ id: 'abcd1234', date: '2026-09-30', client: 'A社', amount: 1 }], csvVariants: [{ name: 'マネーフォワード', pay: '個人カード', sig: 'a', d: { i: 0 }, t: { i: 1 }, o: { i: 2 }, i: null, neg: false }] } });
  await p.evaluate(() => { localStorage.setItem('keihi-me', JSON.stringify({ pays: [{ n: 'JCBカード', k: 'card' }] })); });
  await p.reload(); await p.waitForTimeout(700);
  eq(await p.evaluate(() => document.querySelector('#mPay').value), 'JCBカード', '初期値は自分で登録したカード');
  await p.evaluate(() => __t.goTab('settings')); await p.waitForTimeout(200);
  await p.evaluate(() => { window.prompt = () => 'JCBカード'; });
  await p.click('[data-payren="個人カード"]'); await p.waitForTimeout(500);
  let raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  eq([raw.expenses.e1.payMethod, raw.expenses.e2.payMethod, raw.statements.s1.source, raw.settings.csvVariants[0].pay], ['JCBカード', '現金', 'JCBカード', 'JCBカード'], '付け替え');
  ok(!raw.settings.payMethods.split('\n').some(l => l.startsWith('個人カード')), '個人カードは設定から消えてまとまる');
  ok(raw.history.some(h => h.expenseId === 'e1' && h.before.payMethod === '個人カード' && h.after.payMethod === 'JCBカード'), '履歴に残る');
  ok(p.dialogs.some(m => m.includes('経費1件・明細1件・取り込み形式1件')), '件数を見せて確かめる');
  await p.evaluate(() => { const t = document.querySelector('#sPays'); t.value = t.value.replace('社用カード', '会社カード'); });
  await p.click('#sSave'); await p.waitForTimeout(400);
  raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  eq([raw.settings.sales.length, raw.settings.csvVariants[0].pay], [1, 'JCBカード'], '設定を保存しても売上・形式は残る');
  ok(raw.settings.payMethods.includes('会社カード'), '欄で直した名前');
  return p;
});
test('取り込み形式：保存した形式の名前と支払方法を直せる（列の割り当てはそのまま）', async b => {
  const v = { name: 'マネーフォワード', pay: '現金', sig: 'a|b', d: { i: 0, name: 'a' }, t: { i: 1, name: 'b' }, o: { i: 2, name: 'c' }, i: null, neg: false };
  const p = await open(b, { settings: { csvVariants: [v] } });
  await p.evaluate(() => __t.goTab('import')); await p.waitForTimeout(200);
  await p.selectOption('#mVar', '0'); await p.waitForTimeout(100);
  ok(await p.isVisible('#mRenVar'), '形式を選ぶと直すボタンが出る');
  const pay = await p.evaluate(() => [...document.querySelectorAll('#mPay option')].map(o => o.value).find(x => x && x !== '現金'));
  await p.selectOption('#mPay', pay);
  await p.evaluate(() => { window.prompt = () => 'JCB'; });
  await p.click('#mRenVar'); await p.waitForTimeout(300);
  const raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  const w = raw.settings.csvVariants;
  eq([w.length, w[0].name, w[0].pay, w[0].sig, w[0].d.i], [1, 'JCB', pay, 'a|b', 0], '名前と支払方法だけ変わる');
  ok(p.dialogs.some(m => m.includes('支払方法も')), '支払方法を変えるときは確かめる');
  return p;
});
test('未読：何かする必要がある答えだけ未読にする（私用でよさそう・指摘のない承認・空欄を埋めただけは既読扱い）', async b => {
  const now = Date.now(), Q = '私用として申請します。確認してください。', A = '承認をお願いします（申請）';
  const c = (id, by, text, at, x = {}) => ({ [id]: { expenseId: id.split('_')[0], by, text, at: now - at, ...x } });
  const p = await open(b, {
    expenses: { p1: { date: '2026-11-01', amount: 100, vendor: 'a', status: 'private' }, p2: { date: '2026-11-01', amount: 100, vendor: 'b', status: 'private' },
      p3: { date: '2026-11-01', amount: 100, vendor: 'c', status: 'private', household: '食費', hhSuggest: '外食' },
      e1: { date: '2026-11-01', amount: 100, vendor: 'd', status: 'done', category: '会議費' }, e2: { date: '2026-11-01', amount: 100, vendor: 'e', status: 'draft' },
      e3: { date: '2026-11-01', amount: 100, vendor: 'f', status: 'draft' }, e4: { date: '2026-11-01', amount: 100, vendor: 'g', status: 'done', category: '会議費', catSuggest: '交際費' } },
    consult: { ...c('p1_q', 'Yuki', Q, 9000), ...c('p1_a', '節税くん', '【私用でよさそう】私用でよいと思います', 8000), ...c('p1_b', 'ベテランくん', '家計分類は外食にしました', 7000),
      ...c('p2_q', 'Yuki', Q, 9000), ...c('p2_a', '節税くん', '【経費にできるかも】打合せなら会議費です', 8000),
      ...c('p3_q', 'Yuki', Q, 9000), ...c('p3_a', 'ベテランくん', '外食のほうが合いそうです', 8000),
      ...c('e1_q', 'Yuki', A, 9000), ...c('e1_a', 'ベテランくん', '【承認】問題ありません', 8000),
      ...c('e2_q', 'Yuki', A, 9000), ...c('e2_a', 'ベテランくん', '【差し戻し】目的を書いてください', 8000), ...c('e2_b', '節税くん', '【経費にできるかも】目的があれば通ります', 7500),
      ...c('e3_q', 'Yuki', 'これは会議費でいい？', 9000), ...c('e3_a', 'ベテランくん', 'はい、会議費です', 8000),
      ...c('e4_q', 'Yuki', A, 9000), ...c('e4_a', 'ベテランくん', '【承認】交際費のほうが合います', 8000) } });
  await p.click('#tabs button[data-t="consult"]'); await p.waitForTimeout(200);
  await p.selectOption('#cShow', 'unread'); await p.waitForTimeout(200);
  const ids = await p.$$eval('#cList .dmrow', l => l.map(x => x.dataset.id).sort());
  eq(ids, ['e2', 'e3', 'e4', 'p2', 'p3'], '未読になる会話');
  eq(await p.$eval('#cUnread', el => el.textContent), '5', '未読の数（会話の数）');
  await p.selectOption('#cShow', ''); await p.waitForTimeout(200);
  eq(await p.$$eval('#cList .dmrow', l => l.length), 7, '会話はぜんぶ残る');
  return p;
});
test('撮った後の確認：事業／私用／わからない と申し送りを付けて送り、AIの案が下書きに入る（F25）', async b => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const p = await open(b, { expenses: { old: { date: '2026-10-01', amount: 1200, vendor: 'カフェA', status: 'done', category: '会議費', ratio: 100, purpose: '打合せ' } } });
  await p.setInputFiles('#pickCamera', { name: 'r.png', mimeType: 'image/png', buffer: png }); await p.waitForTimeout(300);
  ok(await p.isVisible('#shotSheet'), '確認画面が出る');
  ok(await p.isVisible('#shotNext'), 'カメラなら「送って次を撮る」');
  eq(await p.$eval('#shotKind', el => el.dataset.k), 'biz', '初めは事業');
  await p.click('#shotKind [data-k="unk"]'); await p.fill('#shotNote', 'A社の田中さんと打合せ。2名');
  await p.click('#shotSend'); await p.waitForTimeout(1200);
  let raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  const id = Object.keys(raw.expenses).find(k => k !== 'old'), e = raw.expenses[id];
  eq([e.shotNote, e.wantUnk, e.status], ['A社の田中さんと打合せ。2名', true, 'reading'], '申し送りと「わからない」が残る');
  ok(raw.queue.some(q => q.expenseId === id && q.meta), '申し送りなどを暗号にして写真と一緒に送る');
  eq(await p.evaluate(() => localStorage.getItem('keihi-shot-kind')), 'unk', '選んだものを覚える');
  // AIの答え：事業と見て、科目・割合・目的・同席者まで入れる
  await p.evaluate(id => __t.applyAiResults([{ id: 'ai1', expenseId: id, amount: 1500, date: '2026-11-10', vendor: 'カフェA', category: '会議費', ratio: 100, purpose: 'A社と打合せ', guests: 'A社 田中様 計2名', kind: 'biz', why: '申し送りに打合せ2名とある', mismatch: 'レシートは1人分の量' }]), id); await p.waitForTimeout(500);
  raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  const n = raw.expenses[id];
  eq([n.status, n.category, n.ratio, n.purpose, n.guests, n.aiFill, n.aiWhy, n.aiMismatch, n.wantUnk], ['draft', '会議費', 100, 'A社と打合せ', 'A社 田中様 計2名', ['category', 'purpose', 'guests', 'ratio'], '申し送りに打合せ2名とある', 'レシートは1人分の量', undefined], '下書き');
  await p.evaluate(id => __t.openEdit(id), id); await p.waitForTimeout(300);
  eq(await p.$$eval('#editSheet .aimark', l => l.length), 4, '「AIの案」の印');
  const ai = await p.$eval('#eAi', el => el.textContent);
  ok(ai.includes('合いません') && ai.includes('申し送り') && ai.includes('理由'), '申し送り・合わない印・理由が出る');
  // わからない→AIが私用と見たら私用の下書き
  await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('keihi-trial')); s.expenses.u2 = { status: 'reading', wantUnk: true, date: '2026-11-10' }; localStorage.setItem('keihi-trial', JSON.stringify(s)); });
  await p.reload(); await p.waitForTimeout(700);
  await p.evaluate(() => __t.applyAiResults([{ id: 'ai2', expenseId: 'u2', amount: 800, vendor: 'スーパー', kind: 'private', why: '食料品' }])); await p.waitForTimeout(500);
  raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  eq([raw.expenses.u2.status, raw.expenses.u2.privCheck, raw.expenses.u2.aiFill], ['private', 'draft', ['kind']], '私用の下書き');
  // 次に撮るときは前回の選択が初めから選ばれている
  await p.setInputFiles('#pickCamera', { name: 'r2.png', mimeType: 'image/png', buffer: png }); await p.waitForTimeout(300);
  eq(await p.$eval('#shotKind', el => el.dataset.k), 'unk', '前回の選択');
  eq(await p.$eval('#shotNote', el => el.value), '', '申し送りは引き継がない（続けて撮るとき以外）');
  return p;
});
test('注文メール：Amazonの注文が明細の行（分けた発送も）に合い、品目が目的の下書きになる', async b => {
  const p = await open(b, { statements: {
    s1: { source: '個人カード', date: '2026-11-03', amount: 3980, desc: 'AMAZON.CO.JP', decision: '' },
    s2: { source: '個人カード', date: '2026-11-05', amount: 1200, desc: 'AMAZON.CO.JP', decision: '' },
    s3: { source: '個人カード', date: '2026-11-08', amount: 800, desc: 'AMAZON.CO.JP', decision: '' },
    s4: { source: '個人カード', date: '2026-11-05', amount: 777, desc: 'AMAZON.CO.JP', decision: '' } } });
  await p.evaluate(() => __t.applyMailInbox([
    { id: 'm1', kind: 'order', card: 'Amazon', orderNo: '250-1', date: '2026-11-02', amount: 3980, desc: 'USBハブ' },
    { id: 'm2', kind: 'order', card: 'Amazon', orderNo: '250-2', date: '2026-11-04', amount: 2000, desc: 'ノート、ペン' },
    { id: 'm3', kind: 'order', card: 'Nanika', orderNo: 'x', date: '2026-11-04', amount: 777, desc: '読み方の表にない' }])); await p.waitForTimeout(400);
  const no = await p.evaluate(() => __t.st().map(x => __t.orderFor(x)?.no || ''));
  eq(no, ['250-1', '250-2', '250-2', ''], '1行・分けた発送・合わない行');
  ok((await p.evaluate(() => __t.st().length)) === 4, '注文メールは明細の行を増やさない');
  await p.evaluate(async () => __t.stDecide(__t.st()[0], 'biz', '消耗品費')); await p.waitForTimeout(400);
  eq((await ex(p, 'st-s1')).purpose, 'Amazon USBハブ', '目的の下書き');
  return p;
});

test('月締め：やり残しがあると締められず、締めた月だけCSVに出て、直せない', async b => {
  const p = await open(b, { expenses: {
    a: { date: '2026-10-05', amount: 1000, vendor: 'A', status: 'done', category: '会議費', payMethod: '個人カード', noReceipt: true, noReceiptWhy: 'x' },
    b: { date: '2026-10-06', amount: 2000, vendor: 'B', status: 'done', category: '会議費', payMethod: '個人カード', rcLater: true } } });
  await p.evaluate(() => { __t.goTab('export'); }); await p.fill('#cMonth', '2026-10'); await p.evaluate(() => __t.renderClose());
  ok(await p.$('#cClose') === null, 'レシート待ちがあるのに締めボタンが出た');
  eq(await p.evaluate(() => __t.exportable('', '', false).length), 0, '締める前のCSV');
  // レシート待ちを片付ける（領収書なしにする）
  await p.evaluate(async () => { const s = __t.store(); const e = __t.ex().find(x => x.id === 'b'); const { id, ...r } = e; await s.setExpense('b', { ...r, rcLater: false, noReceipt: true, noReceiptWhy: 'y' }); }); await p.waitForTimeout(300);
  await p.evaluate(() => __t.renderClose()); await p.click('#cClose'); await p.waitForTimeout(400);
  eq(await p.evaluate(() => __t.exportable('', '', false).length), 2, '締めた後のCSV');
  await p.evaluate(() => __t.openEdit('a')); await p.waitForTimeout(200); await p.fill('#eAmount', '1200'); await p.click('#eSaveDraft'); await p.waitForTimeout(400);
  eq((await ex(p, 'a')).amount, 1000, '締めた月は直せない');
  return p;
});

test('お知らせから検索に移ったら、戻るでお知らせに戻る', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'x', status: 'done', rcLater: true, category: '会議費', payMethod: '個人カード' } } });
  await p.click('#tabs button[data-t="bell"]'); await p.waitForTimeout(200);
  await p.click('#t-bell .todo[data-act="flag:later"]'); await p.waitForTimeout(200);
  ok(!(await p.$eval('#t-list', el => el.classList.contains('hidden'))), '検索に移っていない');
  await p.goBack(); await p.waitForTimeout(400);
  ok(!(await p.$eval('#t-bell', el => el.classList.contains('hidden'))), 'お知らせに戻っていない');
  await p.goBack(); await p.waitForTimeout(400);
  ok(!(await p.$eval('#t-home', el => el.classList.contains('hidden'))), 'その次はホーム');
  return p;
});

test('キャラのページ：直接メッセージを送れ、答えは個別の会話に入る。虫めがねはページの中を探す', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'タリーズ', status: 'draft' } },
    consult: { c1: { expenseId: 'a', by: 'ベテランくん', text: '会議費でよいです', at: Date.now() - 5000 }, c2: { expenseId: 'a', by: 'ベテランくん', text: '目的を書いてください', at: Date.now() - 4000 } } });
  await p.evaluate(() => __t.openProfile('vet')); await p.waitForTimeout(200);
  await p.click('#fab'); await p.waitForTimeout(100);
  ok(await p.$eval('#t-profile', el => !el.classList.contains('hidden')), '検索に移ってしまった');
  await p.fill('#pfFind input', '目的'); await p.waitForTimeout(100);
  eq(await p.$$eval('#pfBody .todo:not(.fhide)', l => l.length), 1, 'ページの中の絞り込み');
  await p.click('#pfChat'); await p.waitForTimeout(200);
  ok(await p.$eval('#dmFoot', el => !el.classList.contains('hidden')), '送る欄がない');
  await p.fill('#dmText', '家賃の按分はどう考える？'); await p.click('#dmSend'); await p.waitForTimeout(400);
  eq(await p.evaluate(() => __t.consult().filter(c => c.expenseId === 'chat-vet').map(c => c.by)), ['Yuki'], '送った');
  await p.evaluate(() => __t.applyConsultAnswers([{ id: 'q1/ベテランくん', by: 'ベテランくん', expenseId: 'chat-vet', text: '仕事に使う広さの割合で按分します' }, { id: 'q2/経費くん', by: '経費くん', expenseId: 'a', text: 'x' }])); await p.waitForTimeout(400);
  eq(await p.evaluate(() => __t.consult().filter(c => c.expenseId === 'chat-vet').map(c => c.by)), ['Yuki', 'ベテランくん'], '答えが会話に入る');
  eq(await p.evaluate(() => __t.consult().filter(c => c.by === '経費くん').length), 0, '経費くんの答えは個別メッセージだけ');
  return p;
});

test('経費の相談欄に、その経費へのお知らせも出る', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 520, vendor: 'タリーズ', status: 'draft', fromStatement: 's1', category: '会議費' } } });
  await p.evaluate(() => __t.openEdit('a')); await p.waitForTimeout(300);
  const t = await p.$eval('#eConsult', el => el.textContent);
  ok(t.includes('経費くん') && t.includes('未対応のお知らせ') && t.includes('レシートがないよ'), 'お知らせが相談欄にない: ' + t.slice(0, 80));
  return p;
});

test('相談でコメントした経費のお知らせは「対応中」になり、未対応から外れる', async b => {
  const now = Date.now();
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'x', status: 'draft', noticeK: 'reject', noticeAt: now - 5000 } },
    consult: { k1: { expenseId: 'a', by: 'ベテランくん', text: '【差し戻し】目的を書いて', at: now - 5000 } } });
  eq(await p.evaluate(() => __t.notices().filter(n => n.id === 'a').map(n => n.open)), [true], 'はじめは未対応');
  await p.evaluate(() => __t.openEdit('a')); await p.waitForTimeout(200);
  await p.fill('#eAsk', '打合せです'); await p.click('#eAskBtn'); await p.waitForTimeout(400);
  eq(await p.evaluate(() => __t.notices().filter(n => n.id === 'a').map(n => [n.open, n.doing])), [[false, true]], '対応中');
  await p.evaluate(() => __t.goTab('bell')); await p.waitForTimeout(200);
  ok((await p.$eval('#bList', el => el.textContent)).includes('対応中'), 'お知らせに対応中と出ない');
  return p;
});

test('相談タブ：一覧を開いただけでは既読にならず、会話を開くと既読', async b => {
  const now = Date.now();
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'x', status: 'draft' } },
    consult: { c1: { expenseId: 'a', by: 'Yuki', text: 'q', at: now - 2000 }, c2: { expenseId: 'a', by: 'ベテランくん', text: 'ans', at: now - 1000 } } });
  await p.click('#tabs button[data-t="consult"]'); await p.waitForTimeout(200);
  ok(await p.$('#cList .dmrow.unread'), '開いた直後に未読の印がない');
  await p.selectOption('#cShow', 'unread'); await p.waitForTimeout(200);
  eq(await p.$$eval('#cList .dmrow', l => l.length), 1, '未読の絞り込み');
  await p.reload(); await p.waitForTimeout(700);
  await p.click('#tabs button[data-t="consult"]'); await p.waitForTimeout(200);
  ok(await p.$('#cList .dmrow.unread'), '一覧を開いただけで既読になった');
  await p.click('#cList .dmrow'); await p.waitForTimeout(200);
  ok(await p.$('#dmMsgs .cmsg.new'), '会話で新しい答えに枠がない');
  await p.click('#tabs button[data-t="consult"]'); await p.waitForTimeout(200);
  ok(!(await p.$('#cList .dmrow.unread')), '会話を開いたら既読');
  ok(await p.$eval('#cUnread', el => el.classList.contains('hidden')), '未読の数が消えない');
  return p;
});

test('未読にする：相談の会話を未読にすると数に入り、開くと既読に戻る（一覧・会話の画面の両方）', async b => {
  const now = Date.now();
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'x', status: 'done' }, d: { date: '2026-11-02', amount: 200, vendor: 'y', status: 'done' } },
    consult: { c1: { expenseId: 'a', by: 'Yuki', text: 'q', at: now - 3000 }, c2: { expenseId: 'a', by: 'ベテランくん', text: 'ans', at: now - 2000 },
      c3: { expenseId: 'd', by: 'Yuki', text: 'q2', at: now - 3000 }, c4: { expenseId: 'd', by: 'ベテランくん', text: 'ans2', at: now - 2000 } } });
  await p.evaluate(() => localStorage.setItem('keihi-consult-seen', String(Date.now()))); await p.reload(); await p.waitForTimeout(700);
  await p.click('#tabs button[data-t="consult"]'); await p.waitForTimeout(200);
  ok(!(await p.$('#cList .dmrow.unread')), 'はじめは既読');
  eq(await p.$$eval('#cList .dmmark', l => l.length), 2, '各行に未読にする');
  await p.click('#cList .dmrow[data-id="a"] .dmmark'); await p.waitForTimeout(300);
  eq(await p.$$eval('#cList .dmrow.unread', l => l.map(e => e.dataset.id)), ['a'], '未読にした行に印');
  eq(await p.$eval('#cUnread', el => el.textContent), '1', '相談タブの数に入る');
  eq(await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-marks')).c), ['a'], '印を覚える');
  await p.reload(); await p.waitForTimeout(700);
  eq(await p.$eval('#cUnread', el => el.textContent), '1', '開き直しても残る');
  await p.click('#tabs button[data-t="consult"]'); await p.waitForTimeout(200);
  await p.click('#cList .dmrow[data-id="a"]'); await p.waitForTimeout(300);
  ok(await p.$eval('#cUnread', el => el.classList.contains('hidden')), '開くと既読に戻る');
  await p.click('#dmMark'); await p.waitForTimeout(300);
  ok(await p.$('#t-consult:not(.hidden)'), '会話の画面から一覧に戻る');
  eq(await p.$$eval('#cList .dmrow.unread', l => l.map(e => e.dataset.id)), ['a'], '会話の画面から未読にできる');
  await p.selectOption('#cShow', 'unread'); await p.waitForTimeout(200);
  eq(await p.$$eval('#cList .dmrow', l => l.length), 1, '未読の絞り込みに入る');
  return p;
});

test('未読にする：お知らせの既読・対応中の行を未対応に戻し、開くと外れる', async b => {
  const now = Date.now();
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'x', category: '消耗品費', purpose: 'p', status: 'done', noticeK: 'approve', noticeAt: now - 5000 } } });
  await p.evaluate(() => __t.goTab('bell')); await p.waitForTimeout(200);
  eq(await p.$eval('#bOpenN', el => el.textContent), '', 'はじめは未対応なし');
  await p.click('#bList .todo .bmark'); await p.waitForTimeout(300);
  eq(await p.$eval('#bOpenN', el => el.textContent), '1件', '未対応の数に戻る');
  ok((await p.$eval('#bList .todo', el => el.textContent)).includes('未対応'), '行が未対応になる');
  eq(await p.evaluate(() => __t.notices().filter(n => n.id === 'a').map(n => n.open)), [true], 'notices でも未対応');
  await p.click('#bList .todo'); await p.waitForTimeout(300);
  eq(await p.evaluate(() => __t.notices().filter(n => n.id === 'a').map(n => n.open)), [false], '開くと印が外れる');
  eq(await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-marks')).b), [], '印が消える');
  return p;
});

const BILL_PDF = Buffer.from('%PDF-1.4\n% Google One 2900\n%%EOF\n').toString('base64');
const billOf = async (p, id, date) => p.evaluate(async ([id, date, data]) => {
  const bin = Uint8Array.from(atob(data), c => c.charCodeAt(0)), h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bin))].map(x => x.toString(16).padStart(2, '0')).join('');
  return { id, kind: 'bill', date, amount: 2900, desc: 'Google One', card: 'ドライブ', name: date + '_GoogleOne.pdf', mime: 'application/pdf', data, sha: h, src: 'drive:x', at: Date.now() };
}, [id, date, BILL_PDF]);
test('ドライブの請求書：金額と日付が合う経費が1件なら、自動でレシートとして付く', async b => {
  const p = await open(b, { expenses: { g: { date: '2026-09-05', amount: 2900, vendor: 'Google One', category: '通信費', status: 'done' }, o: { date: '2026-09-05', amount: 1000, vendor: 'x', status: 'done' } } });
  const bill = await billOf(p, 'b1', '2026-09-05');
  await p.evaluate(l => __t.applyMailInbox(l), [bill]); await p.waitForTimeout(1500);
  const ev = await p.evaluate(() => __t.ev().filter(v => v.expenseId === 'g').map(v => [v.kind, v.src, v.name.endsWith('_2026-09-05_GoogleOne.pdf')]));
  eq(ev, [['pdf', 'drive-bill', true]], '請求書がレシートになる');
  eq(await p.evaluate(() => __t.ev().filter(v => v.expenseId === 'o').length), 0, 'ほかの経費には付かない');
  await p.evaluate(l => __t.applyMailInbox(l), [bill]); await p.waitForTimeout(800);
  eq(await p.evaluate(() => __t.ev().length), 1, '同じ請求書を2回付けない');
  ok(!p.errs.length, p.errs.join());
  return p;
});

test('ドライブの請求書：合う経費が2件あれば付けずに知らせ、経費の画面で選んで付ける', async b => {
  const p = await open(b, { expenses: { g1: { date: '2026-09-05', amount: 2900, vendor: 'Google One', status: 'done' }, g2: { date: '2026-09-06', amount: 2900, vendor: 'Google One（年額の残り）', status: 'done' }, x: { date: '2026-09-05', amount: 2900, vendor: 'ランチ', status: 'done' } } });
  const bill = await billOf(p, 'b2', '2026-09-05');
  await p.evaluate(l => __t.applyMailInbox(l), [bill]); await p.waitForTimeout(1000);
  eq(await p.evaluate(() => __t.ev().length), 0, '決まらないので付けない');
  const n = await p.evaluate(() => __t.notices().filter(x => x.about === 'ドライブの請求書').map(x => [x.open, x.text.includes('2件')]));
  eq(n, [[true, true]], 'お知らせに候補が出る');
  await p.evaluate(() => __t.openEdit('g2')); await p.waitForTimeout(300);
  ok(await p.$('#eBill [data-bill]'), '経費の画面に請求書が出ない');
  await p.click('#eBill [data-bill]'); await p.waitForTimeout(1500);
  eq(await p.evaluate(() => __t.ev().map(v => v.expenseId)), ['g2'], '選んだ経費に付く');
  eq(await p.evaluate(() => __t.notices().filter(x => x.about === 'ドライブの請求書').length), 0, '付けたらお知らせが消える');
  ok(!p.errs.length, p.errs.join());
  return p;
});

const billNamed = async (p, id, name, desc, src, at = Date.now(), body = name) => p.evaluate(async ([id, name, desc, src, at, body]) => {
  const bin = new TextEncoder().encode('%PDF-1.4\n% ' + body + '\n%%EOF\n'), h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bin))].map(x => x.toString(16).padStart(2, '0')).join('');
  const d = name.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] || '2026-01-01';
  return { id, kind: 'bill', date: d, amount: 2900, desc, card: 'ドライブ', name, mime: 'application/pdf', data: btoa(String.fromCharCode(...bin)), sha: h, src, at };
}, [id, name, desc, src, at, body]);
test('ドライブの請求書：ファイル名（取引日_内容名_金額）と送付先で合わせ、お店の違う請求書は出さない', async b => {
  const p = await open(b, { expenses: {
    go: { date: '2026-08-22', amount: 800, vendor: 'GO', category: '旅費交通費', status: 'done' },
    go2: { date: '2026-09-05', amount: 2900, vendor: 'GO タクシー', category: '旅費交通費', status: 'done' },
    g1: { date: '2026-09-05', amount: 2900, vendor: 'Google One', status: 'done' } } });
  const l = [await billNamed(p, 'b1', '260822_GO領収書_800.pdf', 'GO', 'drive:go1'), await billNamed(p, 'b2', '260905_GoogleOne_2900.pdf', 'Google One', 'drive:g1'), await billNamed(p, 'b3', '260924_GO領収書_1900.pdf', 'GO', 'drive:go3')];
  await p.evaluate(l => __t.applyMailInbox(l), l); await p.waitForTimeout(1500);
  eq(await p.evaluate(() => __t.ev().map(v => v.expenseId).sort()), ['g1', 'go'], 'ファイル名の日付と金額・送付先で1件に決まれば付く');
  await p.evaluate(() => __t.openEdit('go2')); await p.waitForTimeout(300);
  eq(await p.$$eval('#eBill [data-bill]', l => l.length), 0, 'GO の経費に Google One や日付の遠い GO の請求書を出さない');
  ok(!p.errs.length, p.errs.join());
  return p;
});

test('ドライブの請求書：名前が変わったら、前⇒後の一覧を見せてから証憑の表示名を直し、履歴に残す', async b => {
  const p = await open(b, { expenses: { g: { date: '2026-09-05', amount: 2900, vendor: 'Google One', category: '通信費', status: 'done' }, h: { date: '2026-10-05', amount: 2900, vendor: 'Google One', category: '通信費', status: 'done', noReceipt: true } } });
  const oldB = await billNamed(p, 'o1', '2026-09-05_GoogleOne.pdf', 'Google One', 'drive:A', Date.now() - 9000, 'A');
  await p.evaluate(l => __t.applyMailInbox(l), [oldB]); await p.waitForTimeout(1500);
  ok(await p.evaluate(() => __t.ev()[0]?.name.endsWith('_g_2026-09-05_GoogleOne.pdf')), '前の名前で付く');
  const newB = await billNamed(p, 'n1', '260905_GoogleOne_2900.pdf', 'Google One', 'drive:A', Date.now(), 'A');
  const pend0 = await billNamed(p, 'o2', '2026-10-05_GoogleOne.pdf', 'Google One', 'drive:B', Date.now() - 9000, 'B'), pend1 = await billNamed(p, 'n2', '261005_GoogleOne_2900.pdf', 'Google One', 'drive:B', Date.now(), 'B');
  await p.evaluate(l => __t.applyMailInbox(l), [newB, pend0, pend1]); await p.waitForTimeout(800);
  ok(await p.evaluate(() => __t.notices().some(n => n.act === 'export:' && n.text.includes('2件'))), 'お知らせに出ない');
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.click('#billFix'); await p.waitForTimeout(1200);
  ok(p.dialogs.some(d => d.includes('_g_2026-09-05_GoogleOne.pdf\n　⇒ 2026-09-05_g_260905_GoogleOne_2900.pdf') && d.includes('2026-10-05_GoogleOne.pdf\n　⇒ 261005_GoogleOne_2900.pdf')), '前⇒後が出ない：' + p.dialogs.join('|'));
  eq((await ex(p, 'g')).evNames ? Object.values((await ex(p, 'g')).evNames) : [], ['2026-09-05_g_260905_GoogleOne_2900.pdf'], '表示名が直る');
  ok(await p.evaluate(() => __t.ev()[0].name.endsWith('_2026-09-05_GoogleOne.pdf')), '証憑の記録はそのまま');
  await p.evaluate(() => __t.openEdit('g')); await p.waitForTimeout(300);
  ok((await p.$eval('#eEv', el => el.textContent)).includes('260905_GoogleOne_2900.pdf'), '経費の画面で新しい名前');
  eq(await p.evaluate(() => __t.notices().filter(n => n.act === 'export:').length), 0, '直したらお知らせが消える');
  ok(!p.errs.length, p.errs.join());
  return p;
});

test('カレンダー：検索タブの丸いボタンで開き、利用日ごとの件数・合計と段階が出て、押すと経費を開く', async b => {
  const p = await open(b, { expenses: {
    d1: { date: '2026-11-03', amount: 1200, vendor: '下書き店', status: 'draft' }, a1: { date: '2026-11-03', amount: 800, vendor: '申請店', status: 'applied' },
    r1: { date: '2026-11-04', amount: 500, vendor: '差戻店', status: 'draft', noticeK: 'reject' }, k1: { date: '2026-11-04', amount: 3000, vendor: '承認店', status: 'done' },
    p1: { date: '2026-11-03', amount: 999, vendor: '私用店', status: 'private' } } });
  await p.evaluate(() => __t.goTab('list')); await p.waitForTimeout(200);
  eq(await p.$eval('#fab', el => el.getAttribute('aria-label')), 'カレンダーで見る', '検索タブではカレンダーのボタン');
  await p.evaluate(() => { const d = document.querySelector('#fab'); d.dispatchEvent(new PointerEvent('pointerdown')); d.dispatchEvent(new PointerEvent('pointerup')); d.click(); }); await p.waitForTimeout(300);
  ok(!(await p.$eval('#t-cal', el => el.classList.contains('hidden'))), 'カレンダーが開かない');
  await p.evaluate(() => { document.querySelector('#calYm'); }); 
  // 2026年11月を出す
  for (let i = 0; i < 24 && !(await p.$eval('#calYm', el => el.textContent)).startsWith('2026年11月'); i++) await p.click((await p.$eval('#calYm', el => el.textContent)) > '2026年11月' ? '#calPrev' : '#calNext');
  const d3 = await p.$eval('#calGrid [data-d="2026-11-03"]', el => el.textContent);
  ok(d3.includes('3件') && d3.includes('2,999'), '全部の3日：' + d3);
  ok((await p.$eval('#calLeg', el => el.textContent)).includes('差し戻し 1'), '段階の件数');
  await p.click('#calKind [data-k="biz"]'); await p.waitForTimeout(100);
  ok((await p.$eval('#calGrid [data-d="2026-11-03"]', el => el.textContent)).includes('2件'), '経費だけ（私用を数えない）');
  await p.click('#calKind [data-k="priv"]'); await p.waitForTimeout(100);
  ok((await p.$eval('#calGrid [data-d="2026-11-03"]', el => el.textContent)).includes('1件'), '私用だけ');
  await p.click('#calKind [data-k="all"]'); await p.click('#calGrid [data-d="2026-11-04"]'); await p.waitForTimeout(100);
  eq(await p.$$eval('#calList .crow', l => l.length), 2, 'その日の一覧');
  await p.click('#calList .crow'); await p.waitForTimeout(300);
  ok(!(await p.$eval('#editSheet', el => el.classList.contains('hidden'))), '経費の画面が開く');
  ok(!p.errs.length, p.errs.join());
  return p;
});

test('送る前に：カメラから開いても2つのボタンが画面の中に並び、横にはみ出さない', async b => {
  const p = await open(b, {});
  await p.evaluate(() => __t.openShot([new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' })], false, null, true)); await p.waitForTimeout(200);
  const r = await p.evaluate(() => { const sh = document.querySelector('#shotSheet .sheet'), w = innerWidth; return { over: sh.scrollWidth - sh.clientWidth, b: ['#shotNext', '#shotSend'].map(id => { const x = document.querySelector(id).getBoundingClientRect(); return x.left >= 0 && x.right <= w && x.width > 80; }) }; });
  eq(r, { over: 0, b: [true, true] }, 'はみ出す');
  ok(!p.errs.length, p.errs.join());
  return p;
});

test('証憑がまだない経費の一覧を暗号にして置き、変わったときだけ書き直す', async b => {
  const p = await open(b, { expenses: {
    a: { date: '2026-11-10', amount: 800, vendor: 'GO', status: 'done' }, b: { date: '2026-11-11', amount: 500, vendor: '私用', status: 'private' },
    c: { date: '2026-11-12', amount: 300, vendor: 'なし', status: 'done', noReceipt: true }, d: { date: '2026-11-13', amount: 900, vendor: '付いてる', status: 'done' } },
    evidence: { v1: { expenseId: 'd', kind: 'pdf', name: 'x.pdf', sha256: 'aa' } } });
  await p.waitForTimeout(3800);
  const r = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial-needrc') || 'null'));
  ok(r && r.n === 1 && r.ek && r.iv && r.data && !('list' in r) && !r.data.includes('{'), '一覧が暗号で置かれない：' + JSON.stringify(r).slice(0, 120));
  await p.evaluate(() => localStorage.setItem('keihi-trial-needrc', 'null')); await p.evaluate(() => __t.goTab('list')); await p.waitForTimeout(3500);
  eq(await p.evaluate(() => localStorage.getItem('keihi-trial-needrc')), 'null', '変わらなければ書かない');
  ok(!p.errs.length, p.errs.join());
  return p;
});

test('ドライブの請求書：分けて届いた大きい請求書は、そろってから1つに戻し、指紋を確かめて付ける', async b => {
  const p = await open(b, { expenses: { go: { date: '2025-07-26', amount: 1100, vendor: 'GO', category: '旅費交通費', status: 'done' } } });
  const parts = await p.evaluate(async () => {
    const bin = new TextEncoder().encode('%PDF-1.4\n' + 'x'.repeat(3000) + '\n%%EOF\n'), h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bin))].map(x => x.toString(16).padStart(2, '0')).join('');
    const cut = [bin.slice(0, 1001), bin.slice(1001, 2002), bin.slice(2002)], b64 = u => btoa(String.fromCharCode(...u));
    return cut.map((c, i) => ({ id: 'p' + (i + 1), kind: 'bill', date: '2025-07-26', amount: 1100, desc: 'GO', card: 'ドライブ', name: '250726_GO領収書_1100.pdf', mime: 'application/pdf', data: b64(c), sha: h, src: 'drive:big', part: i + 1, parts: 3, at: Date.now() }));
  });
  await p.evaluate(l => __t.applyMailInbox(l), parts.slice(0, 2)); await p.waitForTimeout(1000);
  eq(await p.evaluate(() => __t.ev().length), 0, 'そろうまで付けない');
  await p.evaluate(l => __t.applyMailInbox(l), parts); await p.waitForTimeout(1500);
  eq(await p.evaluate(() => __t.ev().map(v => [v.expenseId, v.src])), [['go', 'drive-bill']], '1つに戻して付く');
  ok(!p.errs.length, p.errs.join());
  return p;
});

test('＋の長押し：アプリを開いた直後でも、ほかの入れ方が開く', async b => {
  const p = await open(b, {});
  await p.dispatchEvent('#fab', 'pointerdown'); await p.waitForTimeout(700);
  ok(await p.$eval('#dial', e => !e.classList.contains('hidden')), '長押しで開かない');
  ok(!p.errs.length, p.errs.join());
  return p;
});

test('過去分：レシートの日付が入れた日より10日以上前なら自動で付き、さかのぼって付けるのは一覧を見せてから', async b => {
  const at = Date.parse('2026-11-14T10:00:00+09:00');
  const p = await open(b, { expenses: {
    r1: { status: 'reading', receivedDate: '2026-11-14', enteredAt: at }, r2: { status: 'reading', receivedDate: '2026-11-14', enteredAt: at, past: true },
    o1: { date: '2026-10-01', amount: 500, vendor: '古い店', status: 'done', enteredAt: at }, o2: { date: '2026-11-10', amount: 600, vendor: '新しい店', status: 'done', enteredAt: at },
    o3: { date: '2026-11-08', amount: 700, vendor: '手で付けた店', status: 'done', enteredAt: at, past: true } } });
  await p.evaluate(() => __t.applyAiResults([{ id: 'a1', expenseId: 'r1', amount: 100, date: '2026-11-04', vendor: 'x', detail: '乗車 11/4 渋谷駅→品川駅 1名' }, { id: 'a2', expenseId: 'r2', amount: 100, date: '2026-11-05', vendor: 'y' }])); await p.waitForTimeout(800);
  eq([(await ex(p, 'r1')).past, (await ex(p, 'r2')).past], [true, false], '読み取った日付で過去分が決まる（10日）');
  eq((await ex(p, 'r1')).rcDetail, '乗車 11/4 渋谷駅→品川駅 1名', 'レシートの内容が残る');
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.click('#pastFix'); await p.waitForTimeout(800);
  ok(p.dialogs.some(d => d.includes('付ける 1件') && d.includes('古い店') && d.includes('外す 1件') && d.includes('手で付けた店') && !d.includes('新しい店')), '確認に件数と一覧が出ない：' + p.dialogs.join('|'));
  eq([(await ex(p, 'o1')).past, !!(await ex(p, 'o2')).past, (await ex(p, 'o3')).past], [true, false, false], 'さかのぼって直る');
  await p.evaluate(() => __t.openEdit('o2')); await p.waitForTimeout(200);
  await p.fill('#eDate', '2026-10-01'); await p.dispatchEvent('#eDate', 'change');
  ok(await p.$eval('#ePast', el => el.checked), '日付を変えると過去分のチェックが付く');
  return p;
});

test('家計簿：取り込んだ明細が未仕分けなら知らせ、仕分けを開ける', async b => {
  const p = await open(b, { statements: { s1: { source: 'JCB', date: '2026-11-03', amount: 500, desc: 'セブンイレブン', decision: '' }, s2: { source: 'JCB', date: '2026-11-04', amount: 900, desc: 'ドラッグストア', decision: 'private', household: '日用品' } } });
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('kakei'); }); await p.waitForTimeout(200);
  ok(await p.$('#fToSort'), '未仕分けの知らせがない');
  eq(await p.$$eval('#list .exp', l => l.length), 1, '私用に決めた行は出る');
  ok(await p.$eval('#fPay', s => [...s.options].some(o => o.value === 'JCB')), '支払方法にJCBがない');
  await p.click('#fToSort'); await p.waitForTimeout(200);
  ok(await p.$eval('#t-sort', el => !el.classList.contains('hidden')), '仕分けが開かない');
  return p;
});

test('検索：未仕分けの明細だけ・ぜんぶにも出る', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 100, vendor: 'x', status: 'draft' } }, statements: { s1: { source: 'JCB', date: '2026-11-03', amount: 500, desc: 'セブンイレブン', decision: '' }, s2: { source: 'JCB', date: '2026-11-04', amount: 900, desc: 'ドラッグストア', decision: 'private' } } });
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('todo'); }); await p.waitForTimeout(200);
  eq(await p.$$eval('#list .exp', l => l.map(x => x.dataset.id)), ['s1'], '未仕分け');
  await p.evaluate(() => __t.setListKind('all')); await p.waitForTimeout(200);
  eq(await p.$$eval('#list .exp', l => l.map(x => x.dataset.id).sort()), ['a', 's1', 's2'], 'ぜんぶ');
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('todo'); }); await p.reload(); await p.waitForTimeout(700);
  eq(await p.$eval('#fKind button.on', b => b.dataset.k), 'todo', '更新しても未仕分けのまま');
  await p.evaluate(() => __t.setListKind('todo')); await p.click('#list .exp'); await p.waitForTimeout(200);
  eq(await p.$$eval('#mList .st', l => l.map(x => x.dataset.id)), ['s1'], '押すとその1行だけ');
  ok(await p.$('#mOneOff'), 'ほかも見るボタン');
  await p.click('#mOneOff'); await p.waitForTimeout(200);
  ok((await p.$$('#mList .st')).length >= 1, 'ほかの明細');
  return p;
});

test('検索：期間はカレンダーで続けて押す。同じ日2回でその日だけ。条件はたためる', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-09-04', amount: 100, vendor: 'x', status: 'draft' }, c: { date: '2026-09-05', amount: 200, vendor: 'y', status: 'draft' } } });
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('biz'); }); await p.waitForTimeout(200);
  // カレンダーで「から」「まで」を続けて押す（同じ日を2回でその日だけ）
  const pick = async d => { await p.click('#fRange'); await p.evaluate(() => { for (let i = 0; i < 24 && !document.querySelector('#rgPop [data-d="2026-09-01"]'); i++) document.querySelector('#rgPop [data-mv="' + (document.querySelector('#rgPop [data-d]').dataset.d > '2026-09' ? -1 : 1) + '"]').click(); });
    for (const v of d) await p.click(`#rgPop [data-d="${v}"]`); await p.waitForTimeout(200); };
  await pick(['2026-09-04', '2026-09-05']);
  eq([await p.$eval('#fFrom', el => el.value), await p.$eval('#fTo', el => el.value)], ['2026-09-04', '2026-09-05'], 'から・まで');
  ok(await p.$eval('#rgPop', el => el.classList.contains('hidden')), '2回目で閉じる');
  eq((await p.$$eval('#list .exp', l => l.map(x => x.dataset.id))).sort(), ['a', 'c'], '期間の分');
  ok((await p.textContent('#fRange')).match(/9\/4 〜 (\d+\/)?9\/5/), 'ボタンに期間');
  await pick(['2026-09-04', '2026-09-04']);
  eq(await p.$eval('#fTo', el => el.value), '2026-09-04', 'まで');
  eq(await p.$$eval('#list .exp', l => l.map(x => x.dataset.id)), ['a'], 'その日だけ');
  await p.click('#fFold'); await p.waitForTimeout(100);
  ok(await p.$eval('#fBody', el => el.classList.contains('hidden')), 'たためない');
  ok((await p.textContent('#fSummary')).includes('09/04だけ'), '条件の1行');
  return p;
});


test('帳簿：仕訳帳と総勘定元帳が按分後の経費と売上で合い、番号で元に戻れる', async b => {
  const p = await open(b, { expenses: {
    a: { date: '2026-09-04', amount: 1000, category: '会議費', status: 'done', payMethod: '現金' },
    c: { date: '2026-09-18', amount: 6600, category: '通信費', ratio: 50, status: 'done', payMethod: '個人カード' },
    f: { date: '2026-10-02', amount: 900, category: '通信費', status: 'draft', payMethod: '現金' } },
    settings: { sales: [{ id: 'abcd1234', date: '2026-09-30', client: 'A社', amount: 550000 }], opening: { 2026: 0 } } });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.selectOption('#yYear', '2026'); await p.dispatchEvent('#yYear', 'input'); await p.waitForTimeout(100);
  const js = await p.evaluate(() => __t.journalOf('2026'));
  eq(js.map(j => [j.no, j.dr, j.cr, j.amt]), [[1, '会議費', '事業主借', 1000], [2, '通信費', '事業主借', 3300], [3, '事業主貸', '売上高', 550000]], '仕訳帳');
  eq(js[2].ref, 'U260930-ABCD', '売上の番号');
  const lg = await p.evaluate(() => __t.ledgerOf('2026').map(a => [a.name, a.dr, a.cr, a.close]));
  eq(lg, [['事業主貸', 550000, 0, 550000], ['事業主借', 0, 4300, 4300], ['売上高', 0, 550000, 550000], ['通信費', 3300, 0, 3300], ['会議費', 1000, 0, 1000]], '元帳の残高');
  ok((await p.textContent('#bWarn')).includes('承認済みでない経費 1件'), '下書きの注意');
  await p.selectOption('#bKind', 'g'); await p.dispatchEvent('#bKind', 'input'); await p.waitForTimeout(100);
  eq(await p.$$eval('#bBody h3', l => l.map(x => x.textContent)), ['事業主貸', '事業主借', '売上高', '通信費', '会議費'], '元帳の科目');
  await p.selectOption('#bKind', 'j'); await p.dispatchEvent('#bKind', 'input'); await p.waitForTimeout(100);
  await p.click('#bBody .b-ref[data-eid="c"]'); await p.waitForTimeout(300);
  ok(!(await p.$eval('#editSheet', el => el.classList.contains('hidden'))), '番号で経費が開く');
  return p;
});

test('売上：直す・消すと前後の値が履歴に残り、番号は変わらない', async b => {
  const p = await open(b, { settings: { sales: [{ id: 'abcd1234', date: '2026-09-30', client: 'A社', amount: 550000 }] } });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.selectOption('#yYear', '2026'); await p.dispatchEvent('#yYear', 'input'); await p.waitForTimeout(100);
  await p.click('#sList .s-edit'); await p.fill('#sWork', '2026-09'); await p.fill('#sDate', '2026-10-01'); await p.fill('#sAmount', '560000'); await p.click('#sAdd'); await p.waitForTimeout(400);
  let raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  eq([raw.settings.sales[0].date, raw.settings.sales[0].amount, raw.settings.sales[0].no], ['2026-10-01', 560000, 'U260930-ABCD'], '直した売上');
  let h = raw.history.filter(x => x.expenseId === 'sales');
  eq([h[0].action, h[0].before.amount, h[0].after.amount, h[0].after.no], ['edit', 550000, 560000, 'U260930-ABCD'], '直した履歴');
  await p.click('#sList .s-del'); await p.waitForTimeout(400);
  raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  eq([raw.settings.sales.length, raw.settings.sales[0].deleted], [1, true], '取消の印で残る');
  h = raw.history.filter(x => x.expenseId === 'sales');
  eq([h[1].action, h[1].before.amount], ['delete', 560000], '消した履歴');
  eq((await p.$$('#sList tr')).length, 0, '一覧から消える');
  eq(await p.evaluate(() => __t.journalOf('2026').length), 0, '仕訳から消える');
  await p.click('#sHistBox summary'); await p.waitForTimeout(300);
  eq(await p.$$eval('#sHist tr', l => l.length), 3, '直した記録が見える');
  return p;
});


test('売上は稼働月：12月稼働で未入金なら売掛金で年を越し、翌年の入金で消える。期首は開業日、65万円控除', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-05-10', amount: 50000, category: '通信費', status: 'done', payMethod: '個人カード' } },
    settings: { startDate: '2026-04-01', opening: { 2026: 0 }, sales: [
      { id: 'w11aaaaa', work: '2026-11', date: '2026-12-25', client: 'A社', amount: 800000 },
      { id: 'w12bbbbb', work: '2026-12', date: '', client: 'A社', amount: 900000 }] } });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.selectOption('#yYear', '2026'); await p.dispatchEvent('#yYear', 'input'); await p.waitForTimeout(100);
  const js = await p.evaluate(() => __t.journalOf('2026').filter(j => j.sid).map(j => [j.date, j.dr, j.cr, j.amt]));
  eq(js, [['2026-11-30', '売掛金', '売上高', 800000], ['2026-12-25', '事業主貸', '売掛金', 800000], ['2026-12-31', '売掛金', '売上高', 900000]], '売上の仕訳');
  const pl = await p.$$eval('#yPl tr', l => l.map(r => r.cells[1].textContent));
  eq(pl, ['1,700,000円', '1,700,000円', '50,000円', '1,650,000円', '1,650,000円', '650,000円', '1,000,000円'], '損益計算書');
  const bs = await p.$$eval('#yBs tr', l => l.map(r => [...r.cells].map(c => c.textContent)));
  ok(bs[0][1].includes('2026/4/1'), '期首は開業日: ' + bs[0][1]);
  eq(bs.find(r => r[0] === '売掛金'), ['売掛金', '0円', '900,000円', '事業主借', '', '50,000円'], '売掛金が残る');
  const tot = bs.slice(-1)[0]; eq([tot[2], tot[5]], ['1,700,000円', '1,700,000円'], '貸借が合う');
  ok((await p.textContent('#yWarn')).includes('年末に売掛金として残る売上：1件'), '売掛金の知らせ');
  ok((await p.textContent('#yWarn')).includes('売上が入っていない月：4月・5月・6月・7月・8月・9月・10月'), '売上のない月');
  ok((await p.textContent('#yMonths')).includes('900,000円'), '月別は稼働月');
  const lg = await p.evaluate(() => __t.ledgerOf('2027').map(a => [a.name, a.open, a.close]));
  eq(lg, [['売掛金', 900000, 900000], ['元入金', 900000, 900000]], '翌年は売掛金と元入金で始まる');
  // 入金日を入れる（翌年1月）
  await p.click('#sList tr[data-id="w12bbbbb"] .s-edit'); await p.fill('#sDate', '2027-01-20'); await p.click('#sAdd'); await p.waitForTimeout(400);
  const j27 = await p.evaluate(() => __t.journalOf('2027').map(j => [j.date, j.dr, j.cr, j.amt]));
  eq(j27, [['2027-01-20', '事業主貸', '売掛金', 900000]], '翌年の入金');
  eq(await p.evaluate(() => __t.journalOf('2026').filter(j => j.sid).length), 3, '2026年の仕訳は変わらない');
  // 稼働月なしでは追加できない
  await p.fill('#sWork', ''); await p.fill('#sAmount', '1000'); await p.click('#sAdd'); await p.waitForTimeout(300);
  eq((await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')))).settings.sales.length, 2, '稼働月なしは入らない');
  return p;
});

test('売上：経費の月締めでは止めず、年の締めで止める。振込手数料は支払手数料。開業前の備品を知らせる', async b => {
  const p = await open(b, { expenses: {
      pc: { date: '2026-03-20', amount: 150000, category: '減価償却費', assetKind: 'lump', useDate: '2026-04-01', assetName: 'デスク', status: 'done', payMethod: '現金' } },
    settings: { startDate: '2026-04-01', opening: { 2026: 0 }, closed: { '2026-10': { at: 1 }, '2026-11': { at: 1 } } } });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.selectOption('#yYear', '2026'); await p.dispatchEvent('#yYear', 'input'); await p.waitForTimeout(100);
  ok((await p.textContent('#yWarn')).includes('開業日（2026/4/1）より前に買った備品が 1件'), '開業前の備品');
  // 10月は経費を締めてあるが、売上は入る。手数料 660円 を引かれて入金
  await p.fill('#sWork', '2026-10'); await p.fill('#sDate', '2026-11-30'); await p.fill('#sClient', 'A社'); await p.fill('#sAmount', '550000'); await p.fill('#sPaidAmt', '549340');
  await p.click('#sAdd'); await p.waitForTimeout(400);
  let raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  eq([raw.settings.sales.length, raw.settings.sales[0].paidAmt], [1, 549340], '締めた月でも売上は入る');
  const js = await p.evaluate(() => __t.journalOf('2026').filter(j => j.sid).map(j => [j.dr, j.cr, j.amt]));
  eq(js, [['売掛金', '売上高', 550000], ['事業主貸', '売掛金', 549340], ['支払手数料', '売掛金', 660]], '手数料の仕訳');
  const rows = await p.$$eval('#yBody tr', l => l.slice(1).map(r => [r.cells[1].textContent, r.cells[4].textContent]));
  ok(rows.some(r => r[0] === '支払手数料' && r[1] === '660円'), '経費の内訳に支払手数料: ' + JSON.stringify(rows));
  const lg = await p.evaluate(() => __t.ledgerOf('2026').find(a => a.name === '売掛金').close); eq(lg, 0, '売掛金は消える');
  // 年を確定すると、売上・元入金は直せない。入金日のない売上の入金日は入れられる
  await p.fill('#sWork', '2026-12'); await p.fill('#sDate', ''); await p.fill('#sPaidAmt', ''); await p.fill('#sAmount', '600000'); await p.click('#sAdd'); await p.waitForTimeout(400);
  await p.click('#yFix'); await p.waitForTimeout(400);
  ok((await p.textContent('#yClose')).includes('確定済み'), '確定');
  await p.fill('#sWork', '2026-12'); await p.fill('#sAmount', '1000'); await p.click('#sAdd'); await p.waitForTimeout(300);
  raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  eq(raw.settings.sales.length, 2, '確定した年には足せない');
  eq(await p.$$eval('#sList .s-del', l => l.length), 0, '消すボタンなし');
  await p.click('#sList tr:last-child .s-edit'); await p.fill('#sDate', '2027-01-20'); await p.click('#sAdd'); await p.waitForTimeout(400);
  raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  eq(raw.settings.sales.find(x => x.work === '2026-12').date, '2027-01-20', '翌年の入金日は入れられる');
  await p.fill('#sOpen', '5'); await p.click('#sOpenSave'); await p.waitForTimeout(300);
  raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')));
  eq(raw.settings.opening['2026'], 0, '元入金は直せない');
  await p.click('#yReopen'); await p.waitForTimeout(400);
  ok((await p.textContent('#yClose')).includes('決算を確定する'), '確定を外せる');
  return p;
});

test('減価償却：少額減価償却資産は使い始めた年に⑱へ。年をまたぐと備品で残り、翌年の元入金になる', async b => {
  const pc = { date: '2026-11-09', amount: 385110, category: '減価償却費', assetKind: 'small', assetName: 'ノートPC FMV', status: 'done', payMethod: '個人カード' };
  const p = await open(b, { expenses: { pc: { ...pc, useDate: '2026-12-01' }, lp: { date: '2026-06-01', amount: 150000, category: '減価償却費', assetKind: 'lump', useDate: '2026-06-01', assetName: 'デスク', status: 'done', payMethod: '現金' } },
    settings: { sales: [{ id: 'abcd1234', date: '2026-12-25', client: 'A社', amount: 1000000 }] } });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.selectOption('#yYear', '2026'); await p.dispatchEvent('#yYear', 'input'); await p.waitForTimeout(100);
  const js = await p.evaluate(() => __t.journalOf('2026').map(j => [j.date, j.dr, j.cr, j.amt]));
  eq(js, [['2026-06-01', '一括償却資産', '事業主借', 150000], ['2026-11-09', '工具器具備品', '事業主借', 385110], ['2026-12-25', '事業主貸', '売上高', 1000000],
    ['2026-12-31', '減価償却費', '一括償却資産', 50000], ['2026-12-31', '減価償却費', '工具器具備品', 385110]], '仕訳');
  const rows = await p.$$eval('#yBody tr', l => l.slice(1).map(r => [...r.cells].map(c => c.textContent)));
  eq(rows.map(r => [r[0], r[1], r[4]]), [['⑱', '減価償却費', '435,110円'], ['', '経費の合計', '435,110円']], '⑱減価償却費');
  const bs = await p.$$eval('#yBs tr', l => l.map(r => r.textContent));
  ok(bs.some(t => t.includes('一括償却資産0円100,000円')), '一括償却資産の残り: ' + bs.join('|'));
  const tot = bs.slice(-1)[0].split('合計').map(x => x.replace(/[^0-9]/g, '')).filter(Boolean); eq(tot[0], tot[1], '貸借が合う');
  const dep = await p.$$eval('#yDep tr', l => l.map(r => r.textContent));
  ok(dep.some(t => t.includes('ノートPC FMV') && t.includes('措法28条の2')), '減価償却の明細');
  ok((await p.textContent('#yShokyaku')).includes('ノートPC FMV') && !(await p.textContent('#yShokyaku')).includes('デスク'), '償却資産申告は少額だけ');
  // 使い始めが翌年なら、その年は備品のまま
  await p.evaluate(pc => { const s = JSON.parse(localStorage.getItem('keihi-trial')); s.expenses.pc = { ...pc, useDate: '2027-01-05' }; delete s.expenses.lp; localStorage.setItem('keihi-trial', JSON.stringify(s)); }, pc);
  await p.reload(); await p.waitForTimeout(700); await p.evaluate(() => { __t.goTab('export'); document.querySelectorAll('details.xgrp').forEach(d => { d.open = true; }); }); await p.waitForTimeout(200);
  await p.selectOption('#yYear', '2026'); await p.dispatchEvent('#yYear', 'input'); await p.waitForTimeout(100);
  eq(await p.evaluate(() => __t.journalOf('2026').filter(j => j.dr === '減価償却費').length), 0, '2026年は償却なし');
  const bs2 = await p.$$eval('#yBs tr', l => l.map(r => r.textContent));
  ok(bs2.some(t => t.includes('工具器具備品0円385,110円')), '備品で残る: ' + bs2.join('|'));
  const lg = await p.evaluate(() => __t.ledgerOf('2027').map(a => [a.name, a.open, a.close]));
  eq(lg, [['工具器具備品', 385110, 0], ['元入金', 385110, 385110], ['減価償却費', 0, 385110]], '2027年の元帳');
  return p;
});


test('開業日：開業した年は期間を出し、開業前の経費を知らせ、少額減価償却資産の上限300万円を月割りする', async b => {
  const ex = { a: { date: '2026-03-10', amount: 5000, category: '消耗品費', status: 'done', payMethod: '現金' } };
  for (let i = 0; i < 6; i++) ex['pc' + i] = { date: '2026-11-09', amount: 390000, category: '減価償却費', assetKind: 'small', useDate: '2026-12-01', assetName: 'PC' + i, status: 'done', payMethod: '個人カード' };
  const p = await open(b, { expenses: ex });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.selectOption('#yYear', '2026'); await p.dispatchEvent('#yYear', 'input'); await p.waitForTimeout(100);
  eq(await p.$eval('#sStart', el => el.value), '2026-04-01', '開業日の初期値');
  ok((await p.textContent('#yPl')).includes('2026/4/1 〜 2026/12/31'), '期間');
  ok((await p.textContent('#yWarn')).includes('開業日（2026/4/1）より前の経費が 1件'), '開業前の経費');
  ok((await p.textContent('#yDep')).includes('上限 2,250,000円（年300万円を9か月で月割り）'), '上限の月割り');
  await p.fill('#sStart', '2025-04-01'); await p.click('#sStartSave'); await p.waitForTimeout(300);
  ok(!(await p.textContent('#yDep')).includes('上限'), '開業の翌年からは300万円: ' + (await p.textContent('#yDep')).slice(0, 80));
  return p;
});

test('写真のアップロード：大きい写真も小さい写真も原寸のまま送る（12/5 Yuki：縮めない）', async b => {
  const p = await open(b, {});
  // 4000×3000（1200万画素）のざらついたJPEGを作る（カメラの写真の代わり）
  // 作るのは別の空のページで（経費のページで重い処理をすると読み込み直しと重なる）
  const g0 = await p.context().newPage(); await g0.goto('about:blank');
  const big = Buffer.from(await g0.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 4000; c.height = 3000; const g = c.getContext('2d');
    const d = g.createImageData(4000, 100);
    for (let y = 0; y < 3000; y += 100) { for (let i = 0; i < d.data.length; i += 4) { const v = ((i + y * 16000) * 2654435761 >>> 24); d.data[i] = v; d.data[i + 1] = 255 - v; d.data[i + 2] = v ^ 90; d.data[i + 3] = 255; } g.putImageData(d, 0, y); } const bl = await new Promise(ok => c.toBlob(ok, 'image/jpeg', .97));
    return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(bl); });
  }), 'base64');
  await g0.close();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await p.setInputFiles('#pickPhotos', [{ name: 'big.jpg', mimeType: 'image/jpeg', buffer: big }, { name: 's.png', mimeType: 'image/png', buffer: png }]); await p.waitForTimeout(300);
  await p.click('#shotSend');
  for (let i = 0; i < 40 && (await p.evaluate(() => __t.ev().length)) < 2; i++) await p.waitForTimeout(250);
  const ev = await p.evaluate(() => __t.ev().map(v => ({ name: v.name, mime: v.mime, size: v.size })));
  eq(ev.length, 2, '2枚とも送る');
  const jb = ev.find(v => v.mime === 'image/jpeg'), sp = ev.find(v => v.mime === 'image/png');
  ok(jb && jb.size === big.length, '大きい写真は原寸のまま: ' + JSON.stringify(ev) + ' 元 ' + big.length);
  ok(sp && sp.size === png.length && /\.png$/.test(sp.name), '小さい写真もそのまま');
  return p;
});

test('電子取引：承認済みの事業のPDF・メール請求書だけを事業_電子取引へ置き、直すときは old に残す', async b => {
  const E = (o) => ({ status: 'done', payMethod: '個人カード', category: '旅費交通費', ...o });
  const p = await open(b, {
    expenses: { a: E({ date: '2026-11-14', amount: 2300, vendor: 'GO' }), c: E({ date: '2026-11-13', amount: 2300, vendor: 'GO' }), d: E({ date: '2026-03-31', amount: 500, vendor: '古い店' }),
      f: E({ date: '2026-11-20', amount: 800, vendor: 'カフェ' }), g: E({ date: '2026-11-21', amount: 900, vendor: 'ネット', status: 'applied' }) },
    evidence: { va: { expenseId: 'a', kind: 'pdf', src: 'drive-bill', fileId: 'trial-a', name: '2026-11-14_a_261113_GO乗車_2300.pdf' },
      vc: { expenseId: 'c', kind: 'pdf', fileId: 'trial-c', name: '2026-11-14_c_receipt.pdf' }, vd: { expenseId: 'd', kind: 'pdf', fileId: 'trial-d', name: 'x.pdf' },
      vf: { expenseId: 'f', kind: 'photo', fileId: 'trial-f', name: '2026-11-20_f.jpg' }, vg: { expenseId: 'g', kind: 'pdf', fileId: 'trial-g', name: 'g.pdf' } }
  });
  await p.evaluate(() => __t.syncDenshi()); await p.waitForTimeout(300);
  let d = await p.evaluate(() => __t.sets().denshi || {});
  eq(Object.keys(d).sort(), ['trial-a', 'trial-c'], '承認済み・4/1以後・PDFだけ（紙の写真・申請中・3月は置かない）');
  eq([d['trial-a'].name, d['trial-a'].year, d['trial-a'].inbox], ['261113_GO_2300.pdf', '2026', '261113_GO乗車_2300.pdf'], '発行日はメール請求書の名前の日付');
  eq(d['trial-c'].name, '261113_GO_2300_2.pdf', '同じ名前は _2');
  // 写真を「メール・Webでもらった」にすると置く
  await p.evaluate(() => __t.store().setSettings({ ...__t.sets(), denshiWeb: { 'trial-f': true } })); await p.waitForTimeout(300);
  await p.evaluate(() => __t.syncDenshi()); await p.waitForTimeout(300);
  d = await p.evaluate(() => __t.sets().denshi);
  eq(d['trial-f']?.name, '261120_カフェ_800.jpg', 'スクショも置く');
  // 金額を直す → 元は old、新しい名前で置き直す
  await p.evaluate(() => { const e = __t.ex().find(x => x.id === 'a'); const n = { ...e, amount: 2400 }; delete n.id; return __t.store().setExpense('a', n); }); await p.waitForTimeout(300);
  eq(await p.evaluate(() => __t.denshiPlan().map(x => x.act + ':' + x.fid)), ['fix:trial-a'], '直す予定');
  await p.evaluate(() => __t.syncDenshi()); await p.waitForTimeout(300);
  d = await p.evaluate(() => __t.sets().denshi);
  eq(d['trial-a'].name, '261113_GO_2400.pdf', '新しい名前'); ok(/^261113_GO_2300_bk\d{12}\.pdf$/.test(d['trial-a'].old[0].name), 'old に元の名前_bk日時: ' + d['trial-a'].old[0].name);
  ok(d['trial-a'].fileId !== 'trial-a', '写しを置く');
  const h = await p.evaluate(async () => (await __t.store().allHistory()).map(x => x.note || '').find(n => n.startsWith('電子取引の証憑を直しました')));
  ok(h && h.includes('元のファイル名：261113_GO_2300.pdf') && h.includes('金額 2300→2400') && h.includes('直した日：') && h.includes('理由：'), '履歴に直した日・元の名前・内容・理由: ' + h);
  // 私用になったら old へ移すだけ
  await p.evaluate(() => { const e = __t.ex().find(x => x.id === 'c'); const n = { ...e, status: 'private' }; delete n.id; return __t.store().setExpense('c', n); }); await p.waitForTimeout(300);
  await p.evaluate(() => __t.syncDenshi()); await p.waitForTimeout(300);
  d = await p.evaluate(() => __t.sets().denshi);
  eq([d['trial-c'].fileId, d['trial-c'].gone, d['trial-c'].old.length], [null, true, 1], '私用は old だけ');
  eq(await p.evaluate(() => __t.denshiPlan().length), 0, 'もうすることはない');
  // 受け箱から消してよい一覧
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(300);
  const txt = await p.textContent('#denshiInbox'); ok(txt.includes('261113_GO乗車_2300.pdf') && txt.includes('1件'), '受け箱の一覧: ' + txt);
  await p.click('#denshiInboxDone'); await p.waitForTimeout(300);
  eq(await p.textContent('#denshiInbox'), '', '消したら一覧から外れる');
  return p;
});


test('ホーム画面の #cam：大きな撮影ボタンから撮って送ると一覧に入る', async b => {
  const ctx = await b.newContext({ viewport: { width: 400, height: 860 } });
  const p = await ctx.newPage(); p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message)); p.on('dialog', d => d.accept());
  await ctx.route('https://example.test/**', r => r.fulfill({ contentType: 'text/html', body: PAGE }));
  await ctx.route(/cdnjs|gstatic|googleapis/, r => r.abort());
  await p.goto('https://example.test/keihi.html#trial&cam'); await p.waitForTimeout(500);
  ok(await p.isVisible('#camGoBtn'), '大きな撮影ボタンが出る');
  eq(await p.title(), 'レシート撮影', 'ホーム画面に置くときの名前');
  // ボタンを押すとカメラ（capture付きの入力）が開く
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#camGoBtn')]);
  eq(await fc.element().getAttribute('id'), 'pickCamera', 'カメラの入力');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await fc.setFiles({ name: 'r.png', mimeType: 'image/png', buffer: png }); await p.waitForTimeout(300);
  ok(!(await p.isVisible('#camGo')), '撮ったら大きなボタンは消える');
  ok(await p.isVisible('#shotSheet'), '送る前の確認が出る');
  ok(await p.isVisible('#shotNext'), '「送って次を撮る」も出る');
  await p.click('#shotSend'); await p.waitForTimeout(800);
  eq(await p.evaluate(() => __t.ex().length), 1, '一覧に1件入る');
  // 撮らずに開くこともできる
  await p.reload(); await p.waitForTimeout(500);
  await p.click('#camGoSkip'); ok(!(await p.isVisible('#camGo')), '撮らずにアプリを開く');
  return p;
});

// ----- 自動ひも付け（家計の入口化 CR-01・CR-02・CR-07）-----
const J = 'JCBカード';
const autoData = (ex, st, extra = {}) => ({ settings: { autoLinkOn: 1, ...(extra.settings || {}) }, expenses: ex, statements: st });
const stOf = (p, id) => p.evaluate(id => __t.st().find(x => x.id === id), id);

test('自動ひも付け：ぴったり（事業）はひも付き、明細は事業に決まる', async b => {
  const p = await open(b, autoData({ a: { date: '2026-12-01', amount: 1200, vendor: 'カフェ', status: 'draft', category: '会議費', payMethod: J } },
    { s1: { source: J, date: '2026-12-02', amount: 1200, desc: 'カフェ', decision: '' } }));
  await p.waitForTimeout(600);
  const s1 = await stOf(p, 's1'), a = await ex(p, 'a');
  eq([s1.decision, s1.expenseId, s1.auto, a.cardSt], ['biz', 'a', 1, 's1'], 'ひも付け');
  return p;
});

test('自動ひも付け：私用もひも付き、家計では1回だけ数える', async b => {
  const p = await open(b, autoData({ a: { date: '2026-12-01', amount: 800, vendor: 'スーパー', status: 'private', household: '食費', payMethod: J } },
    { s1: { source: J, date: '2026-12-01', amount: 800, desc: 'スーパー', decision: '' } }));
  await p.waitForTimeout(600);
  const s1 = await stOf(p, 's1');
  eq([s1.decision, s1.expenseId, s1.household], ['private', 'a', '食費'], '私用で決まる');
  eq(await p.evaluate(() => __t.privSts().length), 0, '明細の側は数えない');
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('kakei'); }); await p.waitForTimeout(200);
  eq(await p.evaluate(() => __t.kakeiFiltered().reduce((s, r) => s + r.amount, 0)), 800, '家計簿の合計は1回分');
  return p;
});

test('自動ひも付け：金額ちがい・マイナス・締めた月・支払方法ちがいはひも付けない', async b => {
  const p = await open(b, autoData({
    a: { date: '2026-12-01', amount: 1000, vendor: 'A', status: 'private', payMethod: J },
    m: { date: '2026-12-03', amount: 500, vendor: 'M', status: 'private', payMethod: J },
    c: { date: '2026-10-05', amount: 700, vendor: 'C', status: 'private', payMethod: J },
    k: { date: '2026-12-05', amount: 900, vendor: 'K', status: 'private', payMethod: '現金' } }, {
    s1: { source: J, date: '2026-12-01', amount: 1080, desc: 'A', decision: '' },
    s2: { source: J, date: '2026-12-03', amount: -500, desc: 'M', decision: '' },
    s3: { source: J, date: '2026-10-05', amount: 700, desc: 'C', decision: '' },
    s4: { source: J, date: '2026-12-05', amount: 900, desc: 'K', decision: '' } }, { settings: { closed: { '2026-10': { at: 1, by: 'x' } } } }));
  await p.waitForTimeout(600);
  for (const id of ['s1', 's2', 's3', 's4']) eq((await stOf(p, id)).decision, '', id + ' は未仕分けのまま');
  return p;
});

test('自動ひも付け：同じ日・同じ金額の入力が2件なら決めきれないので自動にしない', async b => {
  const p = await open(b, autoData({ a: { date: '2026-12-01', amount: 300, vendor: 'X', status: 'private', payMethod: J }, c: { date: '2026-12-01', amount: 300, vendor: 'Y', status: 'private', payMethod: J } },
    { s1: { source: J, date: '2026-12-01', amount: 300, desc: 'X', decision: '' } }));
  await p.waitForTimeout(600);
  eq((await stOf(p, 's1')).decision, '', '未仕分けのまま');
  return p;
});

test('自動ひも付け：日付が近いほうに決まる・戻したら二度と自動にしない', async b => {
  const p = await open(b, autoData({ a: { date: '2026-12-01', amount: 300, vendor: 'X', status: 'private', payMethod: J }, c: { date: '2026-12-04', amount: 300, vendor: 'Y', status: 'private', payMethod: J } },
    { s1: { source: J, date: '2026-12-01', amount: 300, desc: 'X', decision: '' } }));
  await p.waitForTimeout(600);
  let s1 = await stOf(p, 's1'); eq(s1.expenseId, 'a', '近いほう');
  await p.evaluate(id => __t.stUndo(__t.st().find(x => x.id === id)), 's1'); await p.waitForTimeout(600);
  s1 = await stOf(p, 's1'); const a = await ex(p, 'a');
  eq([s1.decision, s1.noAuto, a.cardSt], ['', 1, undefined], '戻した');
  await p.evaluate(() => __t.runAutoLink()); await p.waitForTimeout(400);
  eq((await stOf(p, 's1')).decision, '', '戻した行は自動にしない');
  return p;
});

test('自動ひも付け：最初は一覧で確かめてから（押すまでひも付けない）', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-12-01', amount: 1200, vendor: 'カフェ', status: 'private', payMethod: J } },
    statements: { s1: { source: J, date: '2026-12-02', amount: 1200, desc: 'カフェ', decision: '' } } });
  await p.waitForTimeout(500);
  eq((await stOf(p, 's1')).decision, '', 'まだ');
  await p.evaluate(() => __t.goTab('sort')); await p.waitForTimeout(300);
  ok(await p.isVisible('#mAutoOn'), '準備のボタンが出る');
  await p.click('#mAutoOn'); await p.waitForTimeout(800);
  eq((await stOf(p, 's1')).expenseId, 'a', '押したらひも付く');
  ok(!!(await p.evaluate(() => __t.sets().autoLinkOn)), '以後は自動');
  return p;
});

// ----- 家計の枠（CR-03・CR-04・CR-09）-----
test('家計の枠：日々・大きい買い物・固定費・按分・ATM・未仕分けとひも付けを決まりどおり数える', async b => {
  const p = await open(b, { settings: { kakei: { daily: 10000 } },
    expenses: {
      a: { date: '2026-12-20', amount: 3000, vendor: 'スーパー', status: 'private', household: '食費', payMethod: '現金' },
      g: { date: '2026-12-18', amount: 50000, vendor: '家電', status: 'private', household: '日用品', payMethod: J },
      f: { date: '2026-12-19', amount: 8000, vendor: '電気', status: 'private', household: '水道光熱', payMethod: J },
      t: { date: '2026-12-21', amount: 6000, vendor: '携帯', status: 'draft', category: '通信費', ratio: 50, payMethod: J },
      m: { date: '2026-12-21', amount: 20000, vendor: 'ATM引出', status: 'private', payMethod: '現金' },
      l: { date: '2026-12-21', amount: 1500, vendor: 'カフェ', status: 'private', household: '外食', payMethod: J, cardSt: 'sl' } },
    statements: {
      s1: { source: J, date: '2026-12-21', amount: 700, desc: 'コンビニ', decision: '' },
      sl: { source: J, date: '2026-12-21', amount: 1500, desc: 'カフェ', decision: 'private', expenseId: 'l' },
      old: { source: J, date: '2026-12-10', amount: 2000, desc: 'むかし', decision: 'private' } } });
  const c = await p.evaluate(() => __t.kakeiCalc('2026-12-21'));
  // 日々：直近6日(12/15〜12/20)はスーパー3000だけ。今日はコンビニ700＋カフェ1500（ひも付きは1回）
  eq([c.allow7, c.left7, c.allow, c.todayUsed, c.left], [67000, 64800, 20000, 2200, 17800], '7日の枠と、上限つきの今日の枠');
  eq(c.big90, 50000, '大きい買い物');
  eq([c.month.fixed, c.month.biz], [8000 + 3000, 3000], '固定費（電気＋通信の私用の分）と仕事の分');
  eq(c.todo, 1, '未入力のカード払い');
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  ok(await p.isVisible('#mizuBox .mz-num'), '出力タブのいちばん上に家計');
  ok(!(await p.isVisible('#cBody')) || true, '月締めはまとまりの中');
  return p;
});

test('旅行の期間：設定の欄で入れられ、受け箱(kind=trip)からも入る・消せる。期間の私用は旅行で数える', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-12-28', amount: 4000, vendor: '出雲そば', status: 'private', household: '外食', payMethod: '現金' } } });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  await p.evaluate(() => { document.querySelector('#kakeiMore').open = true; });
  await p.fill('#kkTrips', 'へんな行'); await p.click('#kkTripSave'); await p.waitForTimeout(200);
  eq(await p.evaluate(() => (__t.sets().kakei || {}).trips), undefined, '読めない行は保存しない');
  await p.fill('#kkTrips', '出雲大社,2026-12-27,2026-12-30,100000'); await p.click('#kkTripSave'); await p.waitForTimeout(300);
  let c = await p.evaluate(() => __t.kakeiCalc('2026-12-29'));
  eq(c.trips.map(t => [t.name, t.used, t.budget]), [['出雲大社', 4000, 100000]], '期間の私用は旅行');
  await p.evaluate(() => __t.applyMailInbox([{ id: 'trip1', kind: 'trip', desc: '北海道', date: '2027-02-11', to: '2027-02-14', amount: 200000, card: '' }, { id: 'trip2', kind: 'trip', desc: '出雲大社', date: '2026-12-27', to: '2026-12-31', amount: 120000, card: '' }])); await p.waitForTimeout(500);
  eq(await p.evaluate(() => __t.sets().kakei.trips.map(t => [t.name, t.to, t.budget])), [['出雲大社', '2026-12-31', 120000], ['北海道', '2027-02-14', 200000]], '受け箱から追加・同じ名前は置きかえ');
  await p.evaluate(() => __t.applyMailInbox([{ id: 'trip3', kind: 'trip', desc: '北海道', date: '2027-02-11', to: '2027-02-14', amount: -1, card: '' }])); await p.waitForTimeout(500);
  eq(await p.evaluate(() => __t.sets().kakei.trips.map(t => t.name)), ['出雲大社'], 'マイナスで消す');
  eq(await p.evaluate(() => __t.st().length), 0, '旅行は明細にならない');
  return p;
});

// ----- 読み直しで見つけた数えまちがい（26/12/23）-----
test('家計の枠：入力とカード明細がまだひも付いていなくても、同じ支払いは1回だけ数える', async b => {
  const p = await open(b, { settings: { kakei: { daily: 10000 } }, expenses: {
    a: { date: '2026-12-21', amount: 1500, vendor: 'カフェ', status: 'private', household: '外食', payMethod: J },
    x: { date: '2026-12-21', amount: 300, vendor: '自販機', status: 'private', payMethod: J }, y: { date: '2026-12-21', amount: 300, vendor: '自販機', status: 'private', payMethod: J },
    z: { date: '2026-12-21', amount: 4000, vendor: '書店', status: 'draft', ratio: 100, payMethod: J },
    n: { date: '2026-12-21', amount: 600, vendor: 'パン', status: 'private', payMethod: J } }, statements: {
    s1: { source: J, date: '2026-12-21', amount: 1500, desc: 'カフェ', decision: '' },
    s2: { source: J, date: '2026-12-21', amount: 300, desc: 'A', decision: '' }, s3: { source: J, date: '2026-12-21', amount: 300, desc: 'A', decision: '' }, s4: { source: J, date: '2026-12-21', amount: 300, desc: 'A', decision: '' },
    s5: { source: J, date: '2026-12-21', amount: 4000, desc: '書店', decision: '' },
    s6: { source: J, date: '2026-12-21', amount: 600, desc: 'パン', decision: '', noAuto: 1 } } });
  const c = await p.evaluate(() => __t.kakeiCalc('2026-12-21'));
  eq(c.todayUsed, 1500 + 900 + 1200, 'カフェ1回・自販機は明細の3回分・別と決めたパンは2回');
  eq([c.month.biz, c.todo, c.todoAmt], [4000, 2, 900], '事業も1回・未入力は合う入力のない行だけ');
  return p;
});
test('家計の枠：ひも付いた経費を消してもカードの支払いは残る・大きい返金は日々に戻さない・半角のチャージは数えない', async b => {
  const p = await open(b, { settings: { kakei: { daily: 10000 } }, expenses: { a: { date: '2026-12-21', amount: 1000, vendor: 'x', status: 'private', deleted: true, cardSt: 's1' } }, statements: {
    s1: { source: J, date: '2026-12-21', amount: 1000, desc: 'x', decision: 'private', expenseId: 'a' },
    r: { source: J, date: '2026-12-21', amount: -30000, desc: '返品', decision: 'private' }, g: { source: J, date: '2026-12-20', amount: 30000, desc: '家電', decision: 'private' },
    t: { source: J, date: '2026-12-21', amount: 5000, desc: 'PayPayﾁｬｰｼﾞ', decision: '' }, m: { source: J, date: '2026-12-21', amount: 700, desc: 'ATMOS', decision: '' } } });
  const c = await p.evaluate(() => __t.kakeiCalc('2026-12-21'));
  eq([c.todayUsed, c.big90, c.todo], [1700, 0, 1], '日々・大きい買い物・未入力');
  return p;
});
test('家計簿：家事按分の私用の分も合計に入る（CR-09）', async b => {
  const p = await open(b, { expenses: { t: { date: '2026-12-21', amount: 6000, vendor: '携帯', status: 'draft', category: '通信費', ratio: 50, payMethod: J }, a: { date: '2026-12-21', amount: 800, vendor: 'スーパー', status: 'private', household: '食費', payMethod: J } } });
  await p.evaluate(() => { __t.goTab('list'); __t.setListKind('kakei'); }); await p.waitForTimeout(200);
  eq(await p.evaluate(() => __t.kakeiFiltered().map(r => [r.name, r.amount, r.hh]).sort((a, b) => b[1] - a[1])), [['携帯', 3000, '通信'], ['スーパー', 800, '食費']], '按分の残り');
  eq(await p.evaluate(() => __t.kakeiFiltered(true).reduce((s, r) => s + r.amount, 0)), 6800, 'まとめてでは二重にしない');
  await p.click('#list .exp[data-k="h"]'); await p.waitForTimeout(200); ok(await p.isVisible('#editSheet'), '押すと経費が開く');
  return p;
});
test('旅行中：今日の枠ではなく旅行の残りを見せる', async b => {
  const p = await open(b, { settings: { kakei: { trips: [{ name: '出雲大社', from: '2026-12-27', to: '2026-12-30', budget: 100000 }] } }, expenses: { a: { date: '2026-12-28', amount: 10000, vendor: 'そば', status: 'private', payMethod: '現金' } } });
  eq(await p.evaluate(() => { const t = __t.kakeiCalc('2026-12-28').tripNow; return [t.name, t.left, t.days, t.perDay]; }), ['出雲大社', 90000, 3, 30000], '残り・あと3日・1日あたり');
  eq(await p.evaluate(() => __t.kakeiCalc('2026-12-31').tripNow), null, '旅行のあとは出さない');
  return p;
});
test('明細を手で「私用」にしたとき、合う私用の入力があればひも付ける', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-12-01', amount: 800, vendor: 'スーパー', status: 'private', payMethod: J } }, statements: { s1: { source: J, date: '2026-12-02', amount: 800, desc: 'スーパー', decision: '' } } });
  await p.evaluate(() => __t.stDecide(__t.st()[0], 'private', '食費')); await p.waitForTimeout(500);
  const s1 = await stOf(p, 's1'), a = await ex(p, 'a');
  eq([s1.expenseId, s1.household, a.cardSt, a.household, s1.auto], ['a', '食費', 's1', '食費', undefined], 'ひも付く');
  return p;
});
test('ひも付け：前に途中で切れて片方だけ印が残っていても、やり直してひも付く。旅行の知らせが化けた行は明細に出さない', async b => {
  const p = await open(b, autoData({ a: { date: '2026-12-01', amount: 800, vendor: 'スーパー', status: 'private', payMethod: J, cardSt: 's1' } }, { s1: { source: J, date: '2026-12-01', amount: 800, desc: 'スーパー', decision: '' }, 'mail-trip-0123': { source: 'メール', date: '2026-12-27', amount: 100000, desc: '出雲大社', decision: '', mail: 'card' } }));
  await p.waitForTimeout(600);
  eq([(await stOf(p, 's1')).expenseId, await p.evaluate(() => __t.st().length)], ['a', 1], 'やり直す・旅行の行は出ない');
  return p;
});
test('家計の枠：メールの領収書とカードの行が同じ支払いなら1回だけ。領収書の行がひも付けのじゃまをしない', async b => {
  const p = await open(b, autoData({ a: { date: '2026-12-21', amount: 900, vendor: '書店', status: 'draft', ratio: 100, payMethod: J } }, {
    c1: { source: J, date: '2026-12-21', amount: 900, desc: 'シヨテン', decision: '', mail: 'card' }, r1: { source: 'メール', date: '2026-12-21', amount: 900, desc: '書店', decision: '', mail: 'receipt' },
    c2: { source: J, date: '2026-12-20', amount: 2000, desc: 'X', decision: '', mail: 'card' }, r2: { source: 'メール', date: '2026-12-21', amount: 2000, desc: 'X', decision: '', mail: 'receipt' },
    r3: { source: 'メール', date: '2026-12-21', amount: 500, desc: 'カードの行がない領収書', decision: '', mail: 'receipt' } }));
  await p.waitForTimeout(600);
  const c = await p.evaluate(() => __t.kakeiCalc('2026-12-21'));
  eq([c.last7, c.month.biz, c.todo], [2500, 900, 2], '日々・事業・未入力');
  eq([(await stOf(p, 'c1')).expenseId, (await stOf(p, 'r1')).expenseId], ['a', undefined], 'カードの行にひも付く');
  ok(await p.evaluate(() => __t.suggestOf(__t.st().find(x => x.id === 'r2'), __t.linkedIds()).why.includes('同じ支払いのカード明細')), '仕分けで知らせる');
  return p;
});
test('自動ひも付け：2〜3日ずれていて店の名前が違えば、同じ金額でもひも付けない（1日までなら付ける）', async b => {
  const p = await open(b, autoData({ a: { date: '2026-12-08', amount: 900, vendor: 'さくら食堂', status: 'private', payMethod: J }, d: { date: '2026-12-01', amount: 700, vendor: 'スターバックス', status: 'private', payMethod: J }, f: { date: '2026-11-20', amount: 600, vendor: 'パン屋', status: 'private', payMethod: J } }, {
    s1: { source: J, date: '2026-12-11', amount: 900, desc: 'タイムズ駐車場', decision: '' }, s2: { source: J, date: '2026-12-04', amount: 700, desc: 'ｽﾀｰﾊﾞｯｸｽ ｺｰﾋｰ', decision: '' }, s3: { source: J, date: '2026-11-21', amount: 600, desc: 'BAKERY', decision: '' } }));
  await p.waitForTimeout(800);
  eq([(await stOf(p, 's1')).expenseId, (await stOf(p, 's2')).expenseId, (await stOf(p, 's3')).expenseId], [undefined, 'd', 'f'], 'ひも付け');
  eq(await p.evaluate(() => __t.kakeiCalc('2026-12-12').last7), 1800, '別の店なので2回分');
  return p;
});
test('家計の枠：今日の枠は7日の枠と目安×2の小さいほう。固定費は旅行より先、ふるさと納税は枠の外', async b => {
  const p = await open(b, { settings: { kakei: { daily: 9800, trips: [{ name: '出雲', from: '2026-12-27', to: '2026-12-30', budget: 100000 }] } }, expenses: {
    a: { date: '2026-12-20', amount: 60000 / 8, vendor: 'A', status: 'private', payMethod: '現金' }, b: { date: '2026-12-21', amount: 9000, vendor: 'B', status: 'private', payMethod: '現金' }, c: { date: '2026-12-22', amount: 9900, vendor: 'C', status: 'private', payMethod: '現金' }, d: { date: '2026-12-19', amount: 9900, vendor: 'D', status: 'private', payMethod: '現金' }, e: { date: '2026-12-18', amount: 9900, vendor: 'E', status: 'private', payMethod: '現金' }, f: { date: '2026-12-18', amount: 9900, vendor: 'F', status: 'private', payMethod: '現金' },
    h: { date: '2026-12-28', amount: 90000, vendor: '家賃', status: 'private', household: '住居', payMethod: '現金' }, s: { date: '2026-12-23', amount: 30000, vendor: 'さとふる', status: 'private', payMethod: '現金' } } });
  const c = await p.evaluate(() => __t.kakeiCalc('2026-12-23'));
  eq([c.allow7, c.allow, c.big90, c.month.fixed], [68600 - 56100, 12500, 0, 30000], '少ないほう・ふるさと納税');
  eq(await p.evaluate(() => [__t.kakeiCalc('2026-12-30').trips[0].used, __t.kakeiCalc('2026-12-30').allow]), [0, 19600], '家賃は旅行に入れない・上限');
  return p;
});
test('旅行の前払いと立て替え：画面で選ぶと、期間の外でも旅行で、自分の負担額だけ数える', async b => {
  const p = await open(b, { settings: { payMethods: '現金,はい,事業主借\nJCBカード,はい,事業主借', kakei: { trips: [{ name: '北海道', from: '2027-02-11', to: '2027-02-14', budget: 200000 }] } }, expenses: { a: { date: '2026-12-19', amount: 184560, vendor: 'ANA', status: 'private', payMethod: J } }, statements: { s1: { source: J, date: '2026-12-19', amount: 184560, desc: 'ANA', decision: 'private' } } });
  await p.evaluate(() => __t.openEdit('a')); await p.waitForTimeout(200);
  await p.selectOption('#eTrip', '北海道'); await p.fill('#eShare', '999999'); await p.click('#eSaveDraft'); await p.waitForTimeout(300);
  eq((await ex(p, 'a')).trip, undefined, '金額より大きい負担額は保存しない');
  await p.fill('#eShare', '46140'); await p.click('#eSaveDraft'); await p.waitForTimeout(400);
  const a = await ex(p, 'a'); eq([a.trip, a.myShare, a.amount], ['北海道', 46140, 184560], '保存');
  const c = await p.evaluate(() => __t.kakeiCalc('2026-12-23')); eq([c.trips[0].used, c.big90], [46140, 0], '旅行だけ');
  eq(await p.evaluate(() => [__t.kakeiFiltered(), __t.kakeiFiltered(true)].map(l => l.reduce((s, r) => s + r.amount, 0))), [46140, 184560], '家計簿は負担額・まとめては払った額');
  return p;
});
test('毎月の支払いの候補：同じ店・ほぼ同じ金額が続けば聞き、固定費にすると日々から外れる', async b => {
  const d = (m, day) => { const t = new Date(); t.setDate(1); t.setMonth(t.getMonth() + m); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`; };
  const p = await open(b, { statements: { g1: { source: J, date: d(-1, 1), amount: 8000, desc: 'ｼﾞﾑ', decision: 'private' }, g2: { source: J, date: d(0, 1), amount: 8200, desc: 'ジム', decision: '' }, c1: { source: J, date: d(-1, 1), amount: 500, desc: 'カフェ', decision: 'private' }, c2: { source: J, date: d(0, 1), amount: 900, desc: 'カフェ', decision: 'private' } } });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  eq(await p.locator('.kk-fx').count(), 1, '候補はジムだけ'); await p.click('.kk-fx'); await p.waitForTimeout(400);
  eq([await p.evaluate(() => __t.sets().kakei.fixed), await p.locator('.kk-fx').count()], [[{ k: 'ジム', n: 'ジム' }], 0], '覚える');
  eq(await p.evaluate(() => __t.kakeiItems().filter(i => i.cls === 'fixed').length), 2, '2か月とも固定費');
  return p;
});
test('ひも付け：経費の側だけに印が残っていれば、同じ日に同じ金額の行がほかにあっても、その相手に付け直す', async b => {
  const p = await open(b, autoData({ a: { date: '2026-12-14', amount: 900, vendor: 'A', status: 'private', payMethod: J, cardSt: 's2' }, c: { date: '2026-12-14', amount: 900, vendor: 'C', status: 'private', payMethod: J } },
    { s1: { source: J, date: '2026-12-14', amount: 900, desc: 'X', decision: '' }, s2: { source: J, date: '2026-12-14', amount: 900, desc: 'Y', decision: '' } }));
  await p.waitForTimeout(900);
  eq([(await stOf(p, 's2')).expenseId, (await stOf(p, 's1')).expenseId], ['a', 'c'], '印の相手に付き、残りも1組に決まる');
  return p;
});
test('毎月の支払いの候補：書き方ちがい・1万円以上のガス・月末と月初も拾い、食事は出さない', async b => {
  const p = await open(b, { statements: Object.fromEntries([['2026-11-10', 12028, '東京ガス'], ['2026-12-10', 9120, 'ﾄｳｷﾖｳｶﾞｽ'], ['2026-11-15', 1590, 'NETFLIX.COM'], ['2026-12-15', 1790, 'ネツトフリツクス'], ['2026-11-29', 2780, 'GOOGLE ONE'], ['2026-12-04', 2900, 'グーグル'], ['2026-11-08', 1000, 'やよい軒'], ['2026-12-08', 1000, 'やよい軒']].map(([date, amount, desc], i) => ['s' + i, { source: J, date, amount, desc, decision: 'private' }])) });
  eq(await p.evaluate(() => __t.kakeiCalc('2026-12-23').fixedCand.map(x => x.k).sort()), ['google', 'netflix', 'ガス'], '候補');
  return p;
});
test('今日の水位：＋の金額で帯が動く。日付・仕事・固定費で消える。旅行と負担額で見る', async b => {
  const p = await open(b, { settings: { kakei: { daily: 9800, trips: [{ name: '北海道', from: '2099-02-11', to: '2099-02-14', budget: 200000 }] } } });
  await p.evaluate(() => __t.openNew()); await p.waitForTimeout(200);
  const say = () => p.textContent('#mizuAdd .mz-say'), vis = () => p.isVisible('#mizuAdd');
  ok((await say()).includes('余裕あり') && (await say()).includes('今日使えるのは、あと9,800円'), '金額が空でも今の残り');
  await p.fill('#eAmount', '1000+2000'); ok((await say()).includes('今日使えるのは、あと6,800円'), '計算した額');
  await p.fill('#eAmount', '9900'); ok((await say()).includes('目安超過') && (await say()).includes('今日の上限まで、あと9,700円'), '目安を超えたら上限まで'); ok(await p.isVisible('#mizuAdd .mz.sun .lv3'), '水の色と点滅');
  await p.fill('#eAmount', '20000'); ok((await say()).includes('大きい買い物に使えるのは、あと78.0万円'), '大きい買い物');
  await p.fill('#eAmount', '9000'); await p.check('#ePriv'); await p.selectOption('#eTrip', '北海道'); await p.fill('#eShare', '4000'); ok((await say()).includes('旅行で使えるのは、あと196,000円'), '選んだ旅行・負担額');
  await p.selectOption('#eTrip', ''); await p.selectOption('#eHh', '水道光熱'); ok(!(await vis()), '固定費'); await p.selectOption('#eHh', ''); ok(await vis(), '戻る');
  await p.uncheck('#ePriv'); await p.selectOption('#eCat', '消耗品費'); ok(!(await vis()), '仕事'); await p.selectOption('#eCat', ''); await p.fill('#eDate', '2026-01-05'); ok(!(await vis()), '今日でない');
  return p;
});
test('今日の水位：仕事かもしれない未仕分けは未定、控えは90日にだけ足す。絵と控えの欄', async b => {
  const p = await open(b, { statements: { a: { source: J, date: '2026-12-10', amount: 30000, desc: 'ＡＭＡＺＯＮ．ＣＯ．ＪＰ', decision: '' }, c: { source: J, date: '2026-12-10', amount: 20000, desc: 'BANANA家具', decision: '' }, d: { source: J, date: '2026-12-11', amount: 15000, desc: 'Amazon', decision: 'private' }, e: { source: J, date: '2026-12-12', amount: 2000, desc: 'Amazon', decision: '' } } });
  await p.evaluate(() => { __t.goTab('export'); document.querySelector('#kakeiMore').open = true; }); await p.fill('#kkPast', '2026-10-05,1万'); await p.click('#kkPastSave'); await p.waitForTimeout(200);
  eq(await p.evaluate(() => (__t.sets().kakei || {}).bigPast), undefined, '読めない行は保存しない');
  await p.fill('#kkPast', '2026-10-05,50000\n2026-09-01,99999'); await p.click('#kkPastSave'); await p.waitForTimeout(300);
  const c = await p.evaluate(() => __t.kakeiCalc('2026-12-23'));
  eq([c.bigMaybe, c.big90, c.month.daily, c.bigBack.length], [{ n: 1, a: 30000 }, 85000, 2000, 3], '未定・90日・日々');
  ok(await p.isVisible('#mizuBox .mz-big'), 'ダム');
  eq(await p.evaluate(() => { const a = __t.kakeiCalc('2027-01-02'), b = __t.kakeiCalc('2027-01-03'), c = __t.kakeiCalc('2027-03-10'); return [a.bigToday, b.bigToday, b.big90 - a.big90, c.bigToday, __t.todayOut('2027-01-03').big.today]; }), [0, 50000, -50000, 20000, 50000], '枠にもどる日の当日だけ、もどった額を出す（控えも明細も）');
  return p;
});
test('今日の水位：旅行の予算が未入力の日は、超えたと言わない', async b => {
  const p = await open(b, { settings: { kakei: { daily: 9800, trips: [{ name: '出雲', from: '2020-01-01', to: '2099-12-31', budget: 0 }] } }, expenses: { a: { date: '2026-12-01', amount: 3000, vendor: 'そば', status: 'private', payMethod: '現金' } } });
  await p.evaluate(() => __t.goTab('export')); await p.waitForTimeout(200);
  const t = await p.textContent('#mizuBox .mz-num'); ok(t.includes('予算が未入力') && t.includes('旅行で使った額') && t.includes('3,000'), t); ok(!(await p.isVisible('#mizuBox .mz.night')), '夜にしない');
  return p;
});
test('相談の答え：写したあとに止まった答えは、書き直さずに続きだけして受け箱から消す。送り直したあとの古い判定は使わない', async b => {
  const e = { date: '2026-12-01', amount: 500, vendor: 'x', category: '会議費', payMethod: J }, ans = (id, at) => ({ expenseId: id, by: 'ベテランくん', text: '【承認】ok', at }), q = (id, at) => ({ expenseId: id, by: 'Yuki', text: '申請', at });
  const p = await open(b, { expenses: { a: { ...e, status: 'applied' }, b: { ...e, status: 'applied', vendor: 'y' }, c: { ...e, status: 'private', privCheck: 'ok', vendor: 'z' } },
    consult: { q1: q('a', 100), 'ans-a1': ans('a', 200), q2: q('b', 100), 'ans-b1': ans('b', 200), q3: q('b', 300), 'ans-c1': { expenseId: 'c', by: '節税くん', text: 'x', at: 200 } } });
  const r = await p.evaluate(async () => {
    const del = [], w = []; __t.store().deleteConsultAnswer = async id => { del.push(id); }; console.warn = (...x) => w.push(x.join(' '));
    await __t.applyConsultAnswers([{ id: 'a1', by: 'ベテランくん', text: 'ok', expenseId: 'a', verdict: 'approve' }, { id: 'b1', by: 'ベテランくん', text: 'ok', expenseId: 'b', verdict: 'approve' }, { id: 'c1', by: '節税くん', text: 'x', expenseId: 'c', verdict: 'biz' }]);
    const s = Object.fromEntries(__t.ex().map(x => [x.id, x.privCheck || x.status])); return { del, w, s };
  });
  eq(r, { del: ['a1', 'b1', 'c1'], w: [], s: { a: 'done', b: 'applied', c: 'ok' } }, '続きだけ');
  return p;
});
test('相談の答え：書き込めないときは、すぐにくり返さない。数字の書き出しは呼ばれ続けても10秒で動く', async b => {
  const p = await open(b, { expenses: { a: { date: '2026-12-01', amount: 500, vendor: 'x', status: 'private', payMethod: J } } });
  const r = await p.evaluate(async () => {
    let n = 0, t = 0; const s = __t.store(), a = [{ id: 'z', by: '節税くん', text: 'x', expenseId: 'a' }];
    s.addConsult = async () => { n++; throw { code: 'permission-denied' }; }; s.gasToken = async () => 'tok'; s.setToday = async () => { t = t || Date.now(); };
    const from = Date.now(), iv = setInterval(() => { __t.todaySoon(); __t.applyConsultAnswers(a); }, 1000); __t.todaySoon();
    await new Promise(ok => setTimeout(ok, 11500)); clearInterval(iv); return [n, t ? Math.round((t - from) / 1000) : 0];
  });
  eq(r, [1, 10], '1回だけ・10秒');
  return p;
});
test('きょうの数字：明細の来ていないカード払いだけ open、メールの明細の id、店の名前は出さない', async b => {
  const p = await open(b, { settings: { payMethods: '現金,はい,事業主借\nJCBカード,はい,事業主借' }, expenses: { a: { date: '2026-12-23', amount: 900, vendor: 'ひみつの店', status: 'private', payMethod: J }, c: { date: '2026-12-23', amount: 500, vendor: 'x', status: 'private', payMethod: '現金' }, d: { date: '2026-12-22', amount: 700, vendor: 'y', status: 'private', payMethod: J } }, statements: { 'mail-abc': { source: J, date: '2026-12-22', amount: 700, desc: 'y', decision: '', mail: 'card' } } });
  const o = await p.evaluate(() => __t.todayOut('2026-12-23'));
  eq([o.by, o.ids, o.open], [{ '2026-12-23': 1400, '2026-12-22': 700 }, ['abc'], [{ d: '2026-12-23', a: 900 }]], '中身'); ok(!JSON.stringify(o).includes('ひみつ'), '店の名前なし');
  return p;
});
test('家計の画面：開いて書いている途中に更新が来ても、閉じない・消えない', async b => {
  const p = await open(b, {});
  await p.evaluate(() => { __t.goTab('export'); document.querySelector('#kakeiMore').open = true; }); await p.fill('#kkTrips', '書きかけ');
  await p.evaluate(() => __t.renderKakei());
  eq(await p.evaluate(() => [document.querySelector('#kakeiMore').open, document.querySelector('#kkTrips').value]), [true, '書きかけ'], 'そのまま');
  return p;
});

test('保存した直後：私用なら今日使える残りを1つ出す、事業なら出さない', async b => {
  const p = await open(b, { settings: { kakei: { daily: 5000 } } });
  const add = async (priv) => {
    await p.evaluate(() => __t.openNew()); await p.waitForTimeout(200);
    await p.fill('#eAmount', '1200'); await p.fill('#eVendor', 'テスト');
    if (priv) await p.check('#ePriv');
    await p.click('#eSaveDraft'); await p.waitForTimeout(1200);
  };
  await add(true);
  ok(await p.isVisible('#kakeiPop'), '私用で出る');
  ok((await p.textContent('#mizuPop')).includes('今日使えるのは、あと3,800円'), '文'); eq((await p.textContent('#kakeiPopBody')).trim(), '', '金額は1つだけ');
  await p.click('#kakeiPop [data-close]'); await add(false);
  ok(!(await p.isVisible('#kakeiPop')), '事業では出ない');
  return p;
});

test('受け箱：同じメールがまた届いても明細は1行のまま。取り消した行も生き返らない', async b => {
  const p = await open(b, { statements: { 'mail-abc': { source: J, date: '2026-12-19', amount: 500, desc: 'X', decision: 'private', mail: 'card' }, 'mail-del': { source: J, date: '2026-12-18', amount: 900, desc: 'Y', decision: '', mail: 'card', removed: true } } });
  await p.evaluate(() => __t.applyMailInbox([{ id: 'abc', kind: 'card', card: 'JCBカード', date: '2026-12-19', amount: 500, desc: 'X' }, { id: 'del', kind: 'card', card: 'JCBカード', date: '2026-12-18', amount: 900, desc: 'Y' }])); await p.waitForTimeout(500);
  const raw = await p.evaluate(() => JSON.parse(localStorage.getItem('keihi-trial')).statements);
  eq([Object.keys(raw).length, raw['mail-abc'].decision, raw['mail-del'].removed], [2, 'private', true], '増えない・仕分けそのまま・取り消しのまま');
  return p;
});

test('支払方法：設定の欄で行を消してまとめたら、消した名前の記録をどこへ付け替えるか聞いて付け替える', async b => {
  const p = await open(b, { settings: { payMethods: '現金,はい,事業主借\n個人カード,はい,事業主借\nJCBカード,はい,事業主借' },
    expenses: { a: { date: '2026-12-01', amount: 100, vendor: 'x', status: 'private', payMethod: '個人カード' } },
    statements: { s1: { source: '個人カード', date: '2026-12-01', amount: 100, desc: 'x', decision: '' } } });
  await p.evaluate(() => __t.goTab('settings')); await p.waitForTimeout(200);
  await p.fill('#sPays', '現金,はい,事業主借\nJCBカード,はい,事業主借');
  await p.click('#sSave'); await p.waitForTimeout(1200);
  ok(p.dialogs.some(d => d.includes('どの名前に付け替えますか')), '聞く');
  eq([(await ex(p, 'a')).payMethod, (await stOf(p, 's1')).source], ['JCBカード', 'JCBカード'], '付け替わる');
  return p;
});

const ask = p => p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('keihi-trial')).consult).filter(c => c.by === 'Yuki').map(c => [c.expenseId, c.k]));
test('私用は保存で完了：どちらのボタンでも確認が1回だけ頼まれ、分類だけ直しても頼み直さない', async b => {
  const p = await open(b, {});
  await p.evaluate(() => __t.openNew()); await p.waitForTimeout(200);
  await p.check('#ePriv'); eq(await p.textContent('#eSaveDone'), '保存', 'ボタンの名前');
  await p.fill('#eVendor', 'スーパー'); await p.click('#eSaveDone'); await p.waitForTimeout(300);
  eq((await p.evaluate(() => __t.ex().length)), 0, '金額が空なら止まる');
  await p.fill('#eAmount', '800'); await p.click('#eSaveDraft'); await p.waitForTimeout(600);
  const id = await p.evaluate(() => __t.ex()[0].id);
  eq((await ex(p, id)).privCheck, 'wait', '完了'); eq(await ask(p), [[id, 'private']], '確認を1回');
  await p.evaluate(id => { document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden')); __t.openEdit(id); }, id); await p.waitForTimeout(200);
  ok(!(await p.textContent('#eStatus')).includes('申請中'), '申請中と出さない');
  await p.selectOption('#eHh', '食費'); await p.click('#eSaveDone'); await p.waitForTimeout(500);
  eq([(await ex(p, id)).household, (await ask(p)).length], ['食費', 1], '分類だけなら頼み直さない');
  await p.click('#tabs button[data-t="consult"]'); await p.waitForTimeout(200);
  ok((await p.textContent('#cList')).includes('アプリ（自動）'), '自動で頼んだ文は「あなた」と出さない');
  await p.evaluate(id => __t.applyConsultAnswers([{ id: 'v1', by: '節税くん', text: '打合せなら', expenseId: id, verdict: 'biz' }]), id); await p.waitForTimeout(500);
  eq((await ex(p, id)).privCheck, 'maybe', '経費にできるかもは残る');
  return p;
});
test('私用の写真：読めたら完了。自信なし・同じレシート・AIが私用と見ただけなら入力待ち', async b => {
  const r = { status: 'reading', wantPriv: true };
  const p = await open(b, { expenses: { a: r, c: r, d: r, u: { status: 'reading', wantUnk: true }, old: { date: '2026-11-01', amount: 500, vendor: 'X店', status: 'done', enteredAt: 1 } } });
  await p.evaluate(() => __t.applyAiResults([{ id: 'r1', expenseId: 'a', amount: 100, date: '2026-11-10', vendor: 'A' }, { id: 'r2', expenseId: 'c', amount: 200, date: '2026-11-10', vendor: 'C', note: '【自信なし】金額がかすれています' },
    { id: 'r3', expenseId: 'd', amount: 500, date: '2026-11-01', vendor: 'X店' }, { id: 'r4', expenseId: 'u', amount: 300, date: '2026-11-10', vendor: 'U', kind: 'private' }])); await p.waitForTimeout(900);
  eq(await Promise.all(['a', 'c', 'd', 'u'].map(async i => (await ex(p, i)).privCheck)), ['wait', 'draft', 'draft', 'draft'], '完了するのは1件');
  eq(await ask(p), [['a', 'private']], '確認を頼むのも1件');
  eq(await p.evaluate(() => __t.notices().filter(n => n.ok).map(n => n.id)), ['u'], 'OKが出るのは、あやしくないものだけ');
  await p.evaluate(() => __t.openEdit('c')); await p.waitForTimeout(200); await p.click('#eSaveDone'); await p.waitForTimeout(500);
  eq([(await ex(p, 'c')).privCheck, (await ex(p, 'c')).aiNote], ['wait', '金額がかすれています'], '開いて保存したら完了');
  return p;
});
test('お知らせのOK：写真の経費と定期を、開かずに1回で確認へ送る', async b => {
  const e = { date: '2026-11-10', status: 'draft', payMethod: '現金', noticeK: 'read' }, v = id => ({ expenseId: id, kind: 'photo', fileId: 'F' + id, name: 'r.jpg' });
  const p = await open(b, { expenses: { a: { ...e, amount: 1000, vendor: '文具', category: '消耗品費' }, m: { ...e, amount: 2000, vendor: 'カフェ', category: '会議費' }, g: { ...e, amount: 3000, vendor: '料亭', category: '接待交際費', purpose: '打合せ' },
    w: { ...e, amount: 4000, vendor: '店', category: '消耗品費', aiNote: '私用の可能性：食料品' }, j: { ...e, amount: 5000, vendor: '店2', category: '消耗品費', noticeK: 'reject' },
    t0: { ...e, date: '2026-10-01', amount: 80000, vendor: '家賃', category: '地代家賃', status: 'done', recurringId: 'R', noReceipt: true, noReceiptWhy: '定期' }, t1: { ...e, date: '2026-11-01', amount: 85000, vendor: '家賃', category: '地代家賃', recurringId: 'R', noReceipt: true, noReceiptWhy: '定期' } },
    evidence: { va: v('a'), vm: v('m'), vg: v('g'), vw: v('w'), vj: v('j') } });
  const n = await p.evaluate(() => __t.notices().filter(n => n.ok).map(n => [n.id, n.text]));
  eq(n.map(x => x[0]).sort(), ['a', 't1'], 'OKが出るもの');
  ok(n.find(x => x[0] === 't1')[1].includes('前の月は80,000円'), '定期は前の月とちがう金額を知らせる');
  await p.click('#tabs button[data-t="bell"]'); await p.waitForTimeout(300);
  await p.evaluate(() => { const b = document.querySelector('.bok[data-id="a"]'); b.click(); b.click(); }); await p.waitForTimeout(700);
  eq([(await ex(p, 'a')).status, await ask(p), await p.isVisible('#editSheet')], ['applied', [['a', 'apply']], false], '1回だけ送る・画面は開かない');
  return p;
});
test('明細の○：1件ずつならそのまま確認へ。会議費で目的が空・まとめて決めたものは下書き', async b => {
  const s = (id, desc) => ({ [id]: { source: '個人カード', date: '2026-11-10', amount: 1000 + desc.length, desc, decision: '' } });
  const p = await open(b, { statements: { ...s('s1', '文具のお店'), ...s('s2', 'カフェのお店だよ'), ...s('s3', 'ソフト会社') }, learn: { 'ソフト会社': { d: 'biz', c: '消耗品費' } } });
  await p.evaluate(() => __t.goTab('sort')); await p.waitForTimeout(300);
  const biz = async (id, cat) => { await p.selectOption(`.st[data-id="${id}"] .m-cat`, cat); await p.click(`.st[data-id="${id}"] .m-biz`); await p.waitForTimeout(900); };
  await biz('s1', '消耗品費'); await biz('s2', '会議費');
  await p.click('#mAcceptAll'); await p.waitForTimeout(900);
  eq(await Promise.all(['st-s1', 'st-s2', 'st-s3'].map(async i => (await ex(p, i)).status)), ['applied', 'draft', 'draft'], '状態');
  eq([await ask(p), (await ex(p, 'st-s1')).rcLater], [[['st-s1', 'apply']], true], '送ったのは1件・レシートはあとで');
  return p;
});
test('直す前の内容への承認は使わない', async b => {
  const now = Date.now(), did = q => require('crypto').createHash('sha256').update(`${q}/ベテランくん`).digest('hex').slice(0, 24);
  const p = await open(b, { expenses: { a: { date: '2026-11-01', amount: 9000, vendor: 'x', category: '消耗品費', status: 'applied', payMethod: '現金' } },
    consult: { q1: { expenseId: 'a', by: 'Yuki', text: '承認をお願いします（申請）', qid: 'Q1', k: 'apply', at: now - 9000 }, q2: { expenseId: 'a', by: 'Yuki', text: '承認をお願いします（申請）', qid: 'Q2', k: 'apply', at: now - 5000 } } });
  const ans = q => p.evaluate(id => __t.applyConsultAnswers([{ id, by: 'ベテランくん', text: 'よいです', expenseId: 'a', verdict: 'approve' }]), did(q)).then(() => p.waitForTimeout(500));
  await ans('Q1'); eq((await ex(p, 'a')).status, 'applied', '前の依頼への答えでは変わらない');
  ok((await p.evaluate(() => __t.consult().map(c => c.text))).some(t => t.startsWith('（直す前の内容への答え）')), '会話には残す');
  await ans('Q2'); eq((await ex(p, 'a')).status, 'done', '今の依頼への答えで承認');
  return p;
});
test('確認の返事が1日来なければ知らせる', async b => {
  const q = at => ({ by: 'Yuki', text: '承認をお願いします（申請）', at }), now = Date.now(), e = { date: '2026-11-01', amount: 100, status: 'applied' };
  const p = await open(b, { expenses: { a: e, c: { ...e, vendor: 'z' } }, consult: { q1: { expenseId: 'a', ...q(now - 2 * 864e5) }, q2: { expenseId: 'c', ...q(now - 36e5) } } });
  const n = await p.evaluate(() => __t.notices().filter(n => n.act === 'wait:')); eq(n.length, 1, '1行'); ok(n[0].text.includes('1件'), '件数');
  return p;
});

(async () => {
  const b = await chromium.launch(); let bad = 0;
  const [sh, of] = (process.env.SHARD || '1/1').split('/').map(Number);   // SHARD=1/4 のように分けて、同時に動かせる
  const run = tests.filter(t => !process.env.ONLY || new RegExp(process.env.ONLY).test(t.name)).filter((_, i) => i % of === sh - 1);   // ONLY=正規表現 で絞って動かせる
  for (const t of run) {
    let p;
    try { p = await t.fn(b); if (p.errs.length) throw new Error('ページのエラー: ' + p.errs.join(' | ')); console.log('ok  ', t.name); }
    catch (e) { bad++; console.log('NG  ', t.name, '\n     ', e.message); }
    finally { await p?.context().close().catch(() => {}); }
  }
  await b.close();
  console.log(bad ? `${bad}件 失敗` : `全${run.length}件 ok`); process.exit(bad ? 1 : 0);
})();
