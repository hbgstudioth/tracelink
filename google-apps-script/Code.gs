/**
 * Line what · หลังบ้าน (Google Sheets + LIFF + LINE Webhook)
 * วางโค้ดนี้ใน Google Sheet > ส่วนขยาย > Apps Script
 *
 * ตั้งค่าใน "การตั้งค่าโปรเจกต์ > คุณสมบัติของสคริปต์" (Script properties):
 *   ADMIN_KEY            = รหัสผู้ดูแล (ตั้งเองให้เดายาก)
 *   LINE_CHANNEL_TOKEN   = Channel access token ของ LINE OA (Messaging API) ใช้ดึงชื่อ/รูปลูกค้าตอนเพิ่มเพื่อน
 *
 * ข้อมูลไหลแบบนี้
 *   go.html   → action 'click' : เก็บคลิก + UTM + รหัสคลิก r
 *   liff.html → action 'liff'  : รู้ว่าลูกค้าคนไหน (userId) กดลิงก์ไหน คลิกไหน
 *   LINE      → webhook follow : ยืนยันว่าเพิ่มเพื่อนแล้ว
 */

const PROPS = PropertiesService.getScriptProperties();
const SHEETS = {
  links:     ['code', 'name', 'source', 'dest', 'msg', 'created', 'deleted', 'utm', 'place'],
  clicks:    ['code', 't', 'r', 'utm_campaign', 'utm_content', 'utm', 'ref', 'ua'],
  customers: ['id', 'name', 'pic', 'code', 't', 'lastMsg', 'r', 'friend', 'followAt', 'utm']
};
const COL = {}; Object.keys(SHEETS).forEach(s => { COL[s] = {}; SHEETS[s].forEach((h, i) => COL[s][h] = i + 1); });

function sheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(SHEETS[name]); sh.setFrozenRows(1); return sh; }
  // เติมหัวคอลัมน์ใหม่ ถ้าเคยสร้างชีตจากเวอร์ชันก่อน
  const n = SHEETS[name].length;
  if (sh.getLastColumn() < n) sh.getRange(1, 1, 1, n).setValues([SHEETS[name]]);
  return sh;
}
function rows_(name) {
  const v = sheet_(name).getDataRange().getValues();
  const h = v.shift();
  return v.map(r => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function parse_(s) { try { return s ? JSON.parse(s) : {}; } catch (e) { return {}; } }
function isAdmin_(key) { const k = PROPS.getProperty('ADMIN_KEY'); return k && key === k; }
function clean_(s, n) { return String(s || '').replace(/[^a-z0-9]/gi, '').slice(0, n); }
function findRow_(sh, id) {
  if (sh.getLastRow() < 2) return -1;
  const i = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().flat().map(String).indexOf(String(id));
  return i < 0 ? -1 : i + 2;
}

/* ---------- GET: ข้อมูลทั้งหมดให้หน้า Dashboard ---------- */
function doGet(e) {
  const p = e.parameter || {};
  if (p.action !== 'all') return json_({ ok: true, app: 'Line what' });
  if (!isAdmin_(p.key)) return json_({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });

  const links = rows_('links').filter(l => !l.deleted).map(l => ({
    code: String(l.code), name: l.name, source: l.source, dest: l.dest, msg: l.msg,
    created: Number(l.created), utm: parse_(l.utm), place: l.place || ''
  }));
  const clickRows = rows_('clicks');
  const byR = {};
  clickRows.forEach(c => { if (c.r) byR[String(c.code) + '-' + c.r] = c; });
  const clicks = clickRows.map(c => [String(c.code), Number(c.t), c.utm_campaign || '', c.utm_content || '', parse_(c.utm).utm_term || '']);
  const customers = rows_('customers').map(c => {
    const k = byR[String(c.code) + '-' + c.r];
    return {
      id: c.id, name: c.name, pic: c.pic, code: String(c.code || ''), t: Number(c.t),
      friend: String(c.friend) === '1' || c.friend === true, followAt: Number(c.followAt) || 0,
      msg: !!Number(c.lastMsg), lastMsg: Number(c.lastMsg) || 0,
      clickAt: k ? Number(k.t) : 0,
      u: k ? parse_(k.utm) : parse_(c.utm)
    };
  });
  return json_({ links, clicks, customers });
}

/* ---------- POST ---------- */
function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents || '{}'); } catch (err) { return json_({ error: 'bad json' }); }

  if (Array.isArray(body.events)) { body.events.forEach(handleLineEvent_); return json_({ ok: true }); }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    switch (body.action) {
      case 'click': {
        const code = clean_(body.code, 12), r = clean_(body.r, 6);
        const u = body.u && typeof body.u === 'object' ? body.u : {};
        if (code) sheet_('clicks').appendRow([code, Date.now(), r, String(u.utm_campaign || '').slice(0, 200), String(u.utm_content || '').slice(0, 200),
          JSON.stringify(u).slice(0, 2000), String(body.ref || '').slice(0, 300), String(body.ua || '').slice(0, 200)]);
        return json_({ ok: true });
      }
      case 'liff': {
        const uid = String(body.userId || '');
        if (!/^U[0-9a-f]{32}$/.test(uid)) return json_({ error: 'bad user' });
        const code = clean_(body.code, 12), r = clean_(body.r, 6), now = Date.now();
        const u = body.u && typeof body.u === 'object' ? JSON.stringify(body.u).slice(0, 2000) : '';
        const sh = sheet_('customers'), C = COL.customers, row = findRow_(sh, uid);
        if (row < 0) {
          sh.appendRow([uid, String(body.name || '').slice(0, 100), String(body.pic || '').slice(0, 300), code, now, '', r, body.friend ? 1 : 0, '', u]);
        } else {
          sh.getRange(row, C.name).setValue(String(body.name || '').slice(0, 100));
          sh.getRange(row, C.pic).setValue(String(body.pic || '').slice(0, 300));
          // เก็บที่มาครั้งแรก (first touch)
          if (code && !sh.getRange(row, C.code).getValue()) {
            sh.getRange(row, C.code).setValue(code); sh.getRange(row, C.r).setValue(r); sh.getRange(row, C.utm).setValue(u);
          }
          if (body.friend) sh.getRange(row, C.friend).setValue(1);
        }
        return json_({ ok: true });
      }
      case 'saveLinks': {
        if (!isAdmin_(body.key)) return json_({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });
        const sh = sheet_('links');
        (body.links || []).forEach(l => sh.appendRow([l.code, l.name, l.source, l.dest || 'friend', l.msg || '', l.created || Date.now(), '', JSON.stringify(l.utm || {}), l.place || '']));
        return json_({ ok: true });
      }
      case 'deleteLink': {
        if (!isAdmin_(body.key)) return json_({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });
        const sh = sheet_('links'), row = findRow_(sh, String(body.code));
        if (row > 0) sh.getRange(row, COL.links.deleted).setValue(Date.now());
        return json_({ ok: true });
      }
    }
    return json_({ error: 'unknown action' });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- event จาก LINE ---------- */
function handleLineEvent_(ev) {
  const uid = ev.source && ev.source.userId;
  if (!uid || ['follow', 'unfollow', 'message'].indexOf(ev.type) < 0) return;

  // สำรอง: ถ้าลูกค้าพิมพ์รหัส #ab12cd-x7k2 มาในแชท ก็ใช้ระบุที่มาได้
  let code = '', r = '';
  if (ev.type === 'message' && ev.message && ev.message.type === 'text') {
    const m = String(ev.message.text).match(/#([a-z0-9]{6})(?:-([a-z0-9]{4}))?/i);
    if (m) { code = m[1].toLowerCase(); r = (m[2] || '').toLowerCase(); }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = sheet_('customers'), C = COL.customers, row = findRow_(sh, uid), now = Date.now();
    if (row < 0) {
      if (ev.type === 'unfollow') return;
      const p = profile_(uid);
      sh.appendRow([uid, p.displayName || '', p.pictureUrl || '', code, now, ev.type === 'message' ? now : '', r,
        ev.type === 'follow' ? 1 : '', ev.type === 'follow' ? now : '', '']);
      return;
    }
    if (ev.type === 'follow') { sh.getRange(row, C.friend).setValue(1); sh.getRange(row, C.followAt).setValue(now); }
    if (ev.type === 'unfollow') sh.getRange(row, C.friend).setValue(0);
    if (ev.type === 'message') sh.getRange(row, C.lastMsg).setValue(now);
    if (code && !sh.getRange(row, C.code).getValue()) { sh.getRange(row, C.code).setValue(code); sh.getRange(row, C.r).setValue(r); }
  } finally {
    lock.releaseLock();
  }
}

function profile_(uid) {
  const token = PROPS.getProperty('LINE_CHANNEL_TOKEN');
  if (!token) return {};
  try {
    const r = UrlFetchApp.fetch('https://api.line.me/v2/bot/profile/' + uid, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
    return r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : {};
  } catch (e) { return {}; }
}

/* รันครั้งแรกครั้งเดียว เพื่อสร้างชีตและขอสิทธิ์ */
function setup() {
  Object.keys(SHEETS).forEach(sheet_);
  if (!PROPS.getProperty('ADMIN_KEY')) PROPS.setProperty('ADMIN_KEY', Utilities.getUuid().slice(0, 8));
  Logger.log('ADMIN_KEY = ' + PROPS.getProperty('ADMIN_KEY'));
}
