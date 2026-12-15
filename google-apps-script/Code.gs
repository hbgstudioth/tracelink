/**
 * Line what · หลังบ้าน (Google Sheets + LINE Webhook)
 * วางโค้ดนี้ใน Google Sheet > ส่วนขยาย > Apps Script
 *
 * ตั้งค่าใน "การตั้งค่าโปรเจกต์ > คุณสมบัติของสคริปต์" (Script properties):
 *   ADMIN_KEY            = รหัสผู้ดูแล (ตั้งเองให้เดายาก)
 *   LINE_CHANNEL_TOKEN   = Channel access token ของ LINE OA (Messaging API)
 */

const PROPS = PropertiesService.getScriptProperties();
const SHEETS = {
  links:     ['code', 'name', 'source', 'dest', 'msg', 'created', 'deleted', 'utm'],
  clicks:    ['code', 't', 'r', 'utm_campaign', 'utm_content', 'utm', 'ref', 'ua'],
  customers: ['id', 'name', 'pic', 'code', 't', 'lastMsg', 'r']
};

function sheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(SHEETS[name]);
    sh.setFrozenRows(1);
  }
  return sh;
}
function rows_(name) {
  const v = sheet_(name).getDataRange().getValues();
  const h = v.shift();
  return v.map(r => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function isAdmin_(key) {
  const k = PROPS.getProperty('ADMIN_KEY');
  return k && key === k;
}

/* ---------- GET: ดึงข้อมูลทั้งหมดให้หน้า Dashboard ---------- */
function doGet(e) {
  const p = e.parameter || {};
  if (p.action !== 'all') return json_({ ok: true, app: 'Line what' });
  if (!isAdmin_(p.key)) return json_({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });

  const links = rows_('links').filter(l => !l.deleted).map(l => ({
    code: String(l.code), name: l.name, source: l.source, dest: l.dest, msg: l.msg, created: Number(l.created), utm: parse_(l.utm)
  }));
  const clickRows = rows_('clicks');
  const byR = {};
  clickRows.forEach(c => { if (c.r) byR[String(c.code) + '-' + c.r] = c; });
  const clicks = clickRows.map(c => [String(c.code), Number(c.t), c.utm_campaign || '', c.utm_content || '']);
  const customers = rows_('customers').map(c => {
    const k = byR[String(c.code) + '-' + c.r];
    return { id: c.id, name: c.name, pic: c.pic, code: String(c.code || ''), t: Number(c.t), u: k ? parse_(k.utm) : {} };
  });
  return json_({ links, clicks, customers });
}

/* ---------- POST: คลิก / สร้างลิงก์ / ลบ / Webhook จาก LINE ---------- */
function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents || '{}'); } catch (err) { return json_({ error: 'bad json' }); }

  // Webhook จาก LINE
  if (Array.isArray(body.events)) {
    body.events.forEach(handleLineEvent_);
    return json_({ ok: true });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    switch (body.action) {
      case 'click': {
        const code = String(body.code || '').replace(/[^a-z0-9]/gi, '').slice(0, 12);
        const u = body.u && typeof body.u === 'object' ? body.u : {};
        const r = String(body.r || '').replace(/[^a-z0-9]/gi, '').slice(0, 6);
        if (code) sheet_('clicks').appendRow([code, Date.now(), r, String(u.utm_campaign || '').slice(0, 200), String(u.utm_content || '').slice(0, 200),
          JSON.stringify(u).slice(0, 2000), String(body.ref || '').slice(0, 300), String(body.ua || '').slice(0, 200)]);
        return json_({ ok: true });
      }
      case 'saveLinks': {
        if (!isAdmin_(body.key)) return json_({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });
        const sh = sheet_('links');
        (body.links || []).forEach(l => sh.appendRow([l.code, l.name, l.source, l.dest, l.msg || '', l.created || Date.now(), '', JSON.stringify(l.utm || {})]));
        return json_({ ok: true });
      }
      case 'deleteLink': {
        if (!isAdmin_(body.key)) return json_({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });
        const sh = sheet_('links');
        const codes = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), 1).getValues().flat().map(String);
        const i = codes.indexOf(String(body.code));
        if (i >= 0) sh.getRange(i + 2, 7).setValue(Date.now());
        return json_({ ok: true });
      }
    }
    return json_({ error: 'unknown action' });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- จัดการ event จาก LINE ---------- */
function handleLineEvent_(ev) {
  const uid = ev.source && ev.source.userId;
  if (!uid) return;

  let code = '', r = '';
  if (ev.type === 'message' && ev.message && ev.message.type === 'text') {
    const m = String(ev.message.text).match(/#([a-z0-9]{6})(?:-([a-z0-9]{4}))?/i);
    if (m) { code = m[1].toLowerCase(); r = (m[2] || '').toLowerCase(); }
  }
  if (ev.type !== 'follow' && ev.type !== 'message') return;

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = sheet_('customers');
    const ids = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().flat() : [];
    const i = ids.indexOf(uid);
    const now = Date.now();

    if (i < 0) {
      const p = profile_(uid);
      sh.appendRow([uid, p.displayName || '', p.pictureUrl || '', code, now, now, r]);
    } else {
      const row = i + 2;
      // เก็บที่มาครั้งแรก (first touch) ถ้ายังไม่เคยรู้ที่มา
      if (code && !sh.getRange(row, 4).getValue()) { sh.getRange(row, 4).setValue(code); sh.getRange(row, 7).setValue(r); }
      sh.getRange(row, 6).setValue(now);
    }
  } finally {
    lock.releaseLock();
  }
}

function parse_(s) { try { return s ? JSON.parse(s) : {}; } catch (e) { return {}; } }

function profile_(uid) {
  const token = PROPS.getProperty('LINE_CHANNEL_TOKEN');
  if (!token) return {};
  try {
    const r = UrlFetchApp.fetch('https://api.line.me/v2/bot/profile/' + uid, {
      headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true
    });
    return r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : {};
  } catch (e) { return {}; }
}

/* รันครั้งแรกครั้งเดียว เพื่อสร้างชีตและขอสิทธิ์ */
function setup() {
  Object.keys(SHEETS).forEach(sheet_);
  if (!PROPS.getProperty('ADMIN_KEY')) PROPS.setProperty('ADMIN_KEY', Utilities.getUuid().slice(0, 8));
  Logger.log('ADMIN_KEY = ' + PROPS.getProperty('ADMIN_KEY'));
}
