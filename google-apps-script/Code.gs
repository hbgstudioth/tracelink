/**
 * Trace Link · หลังบ้าน (Google Sheets + LIFF + LINE Webhook)
 * วางโค้ดนี้ใน Google Sheet > ส่วนขยาย > Apps Script
 *
 * ตั้งค่าใน "การตั้งค่าโปรเจกต์ > คุณสมบัติของสคริปต์" (Script properties):
 *   ADMIN_KEY            = รหัสผู้ดูแล (ตั้งเองให้เดายาก)
 *   LINE_CHANNEL_TOKEN   = Channel access token ของ LINE OA (Messaging API) ใช้ดึงชื่อ/รูปลูกค้าตอนเพิ่มเพื่อน
 *   TOKEN_<รหัสบัญชี>      = (ถ้าใช้หลายบัญชี LINE) token ของแต่ละ OA เช่น TOKEN_a1b2c ถ้าไม่ใส่จะใช้ LINE_CHANNEL_TOKEN
 *   FORWARD_WEBHOOK_URL  = (ถ้ามีระบบเดิมที่ใช้ Webhook ของ OA นี้อยู่แล้ว) URL ของระบบเดิม Trace Link จะส่งต่อให้ทุก event
 *   LINE_CHANNEL_SECRET  = Channel secret ใช้เซ็นข้อความที่ส่งต่อ (จำเป็นเมื่อใช้ FORWARD_WEBHOOK_URL)
 *   FORWARD_KEY          = รหัสลับ แล้วต่อท้าย Webhook URL ใน LINE ด้วย ?fk=รหัสนี้ (หรือ &fk= ถ้ามี ?acc= อยู่แล้ว)
 *
 * หลายบัญชี LINE: เพิ่มบัญชีได้ที่หน้า "ตั้งค่า" ของ Trace Link แล้วนำ Webhook URL ของแต่ละบัญชี
 * (ลงท้ายด้วย ?acc=รหัสบัญชี) ไปใส่ใน LINE Developers > Messaging API ของ OA บัญชีนั้น
 *
 * ข้อมูลไหลแบบนี้
 *   go.html   → action 'click' : เก็บคลิก + UTM + รหัสคลิก r
 *   liff.html → action 'liff'  : รู้ว่าลูกค้าคนไหน (userId) กดลิงก์ไหน คลิกไหน
 *   LINE      → webhook follow : ยืนยันว่าเพิ่มเพื่อนแล้ว
 */

const PROPS = PropertiesService.getScriptProperties();
const SHEETS = {
  links:     ['code', 'name', 'source', 'dest', 'msg', 'created', 'deleted', 'utm', 'place', 'acc'],
  clicks:    ['code', 't', 'r', 'utm_campaign', 'utm_content', 'utm', 'ref', 'ua', 'acc', 'geo'],
  customers: ['id', 'name', 'pic', 'code', 't', 'lastMsg', 'r', 'friend', 'followAt', 'utm', 'acc'],
  accounts:  ['id', 'name', 'oa', 'liff'],
  chats:     ['t', 'acc', 'uid', 'f', 'k', 'x']   // f: u = ลูกค้า, a = แอดมิน (ตอบผ่าน Trace Link)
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
function acc_(s) { return String(s || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 20) || 'main'; } // ไม่ระบุ = บัญชีหลัก
// ลูกค้า 1 คนอาจอยู่หลายบัญชี LINE จึงหาแถวจาก userId + บัญชี
function findCust_(sh, uid, acc) {
  if (sh.getLastRow() < 2) return -1;
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, COL.customers.acc).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === uid && String(v[i][COL.customers.acc - 1] || '') === acc) return i + 2;
  return -1;
}
function clean_(s, n) { return String(s || '').replace(/[^a-z0-9]/gi, '').slice(0, n); }
function findRow_(sh, id) {
  if (sh.getLastRow() < 2) return -1;
  const i = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().flat().map(String).indexOf(String(id));
  return i < 0 ? -1 : i + 2;
}

/* ---------- GET: ข้อมูลทั้งหมดให้หน้า Dashboard ---------- */
function doGet(e) {
  const p = e.parameter || {};
  if (p.action !== 'all') return json_({ ok: true, app: 'Trace Link' });
  if (!isAdmin_(p.key)) return json_({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });

  const links = rows_('links').filter(l => !l.deleted).map(l => ({
    code: String(l.code), name: l.name, source: l.source, dest: l.dest, msg: l.msg,
    created: Number(l.created), utm: parse_(l.utm), place: l.place || '', acc: String(l.acc || '')
  }));
  const accounts = rows_('accounts').filter(a => a.id).map(a => ({ id: String(a.id), name: String(a.name), oa: String(a.oa), liff: String(a.liff || '') }));
  const clickRows = rows_('clicks');
  const byR = {};
  clickRows.forEach(c => { if (c.r) byR[String(c.code) + '-' + c.r] = c; });
  const clicks = clickRows.map(c => { const g = parse_(c.geo); return [String(c.code), Number(c.t), c.utm_campaign || '', c.utm_content || '', parse_(c.utm).utm_term || '', g.rg || '', g.cc || '']; });
  const customers = rows_('customers').map(c => {
    const k = byR[String(c.code) + '-' + c.r];
    return {
      id: c.id, name: c.name, pic: c.pic, code: String(c.code || ''), t: Number(c.t),
      friend: String(c.friend) === '1' || c.friend === true, followAt: Number(c.followAt) || 0,
      // นับว่า "ส่งข้อความ" เฉพาะข้อความที่ส่งหลังกดลิงก์ (ข้อความเก่าก่อนกดลิงก์ไม่นับ)
      msg: !!Number(c.lastMsg) && (!k || Number(c.lastMsg) >= Number(k.t)), lastMsg: Number(c.lastMsg) || 0,
      clickAt: k ? Number(k.t) : 0, acc: String(c.acc || ''), g: k ? parse_(k.geo) : {},
      u: k ? parse_(k.utm) : parse_(c.utm)
    };
  });
  // แชท: เก็บล่าสุด 50 ข้อความต่อคน
  const chats = {};
  rows_('chats').forEach(m => { const k = String(m.acc || 'main') + '|' + m.uid; (chats[k] = chats[k] || []).push({ t: Number(m.t), f: m.f === 'a' ? 'a' : 'u', k: String(m.k || 'text'), x: String(m.x || '') }); });
  customers.forEach(c => { const a = chats[(c.acc || 'main') + '|' + c.id]; if (a) c.chat = a.slice(-50); });
  return json_({ links, clicks, customers, accounts });
}

/* ---------- POST ---------- */
function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents || '{}'); } catch (err) { return json_({ error: 'bad json' }); }

  if (Array.isArray(body.events)) {
    const prm = e.parameter || {}, acc = acc_(prm.acc);
    forwardWebhook_(e.postData.contents || '', acc, prm.fk);
    body.events.forEach(ev => handleLineEvent_(ev, acc));
    return json_({ ok: true });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    switch (body.action) {
      case 'click': {
        const code = clean_(body.code, 12), r = clean_(body.r, 6);
        const u = body.u && typeof body.u === 'object' ? body.u : {};
        if (code) sheet_('clicks').appendRow([code, Date.now(), r, String(u.utm_campaign || '').slice(0, 200), String(u.utm_content || '').slice(0, 200),
          JSON.stringify(u).slice(0, 2000), String(body.ref || '').slice(0, 300), String(body.ua || '').slice(0, 200), acc_(body.acc),
          JSON.stringify(body.g && typeof body.g === 'object' ? { rg: String(body.g.rg || '').slice(0, 60), ct: String(body.g.ct || '').slice(0, 60), cc: String(body.g.cc || '').slice(0, 4) } : {})]);
        return json_({ ok: true });
      }
      case 'sendMsg': {
        // แอดมินตอบลูกค้าจาก Trace Link → ส่งด้วย Messaging API (push) และเก็บลงชีต chats
        if (!isAdmin_(body.key)) return json_({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });
        const uid = String(body.uid || ''), acc = acc_(body.acc), text = String(body.text || '').trim().slice(0, 2000);
        if (!/^U[0-9a-f]{32}$/.test(uid) || !text) return json_({ error: 'ข้อมูลไม่ครบ' });
        const token = (acc && PROPS.getProperty('TOKEN_' + acc)) || PROPS.getProperty('LINE_CHANNEL_TOKEN');
        if (!token) return json_({ error: 'ยังไม่ได้ตั้ง Channel access token' });
        const r = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          headers: { Authorization: 'Bearer ' + token, 'X-Line-Retry-Key': Utilities.getUuid() },
          payload: JSON.stringify({ to: uid, messages: [{ type: 'text', text: text }] }) });
        if (r.getResponseCode() !== 200) { let m = ''; try { m = JSON.parse(r.getContentText()).message; } catch (e) {} return json_({ error: 'LINE ไม่รับ: ' + (m || r.getResponseCode()) }); }
        const now = Date.now();
        sheet_('chats').appendRow([now, acc, uid, 'a', 'text', text]);
        return json_({ ok: true, t: now });
      }
      case 'liff': {
        const uid = String(body.userId || '');
        if (!/^U[0-9a-f]{32}$/.test(uid)) return json_({ error: 'bad user' });
        const code = clean_(body.code, 12), r = clean_(body.r, 6), now = Date.now();
        const u = body.u && typeof body.u === 'object' ? JSON.stringify(body.u).slice(0, 2000) : '';
        const acc = acc_(body.acc), sh = sheet_('customers'), C = COL.customers, row = findCust_(sh, uid, acc);
        if (row < 0) {
          sh.appendRow([uid, String(body.name || '').slice(0, 100), String(body.pic || '').slice(0, 300), code, now, '', r, body.friend ? 1 : 0, '', u, acc]);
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
        (body.links || []).forEach(l => sh.appendRow([l.code, l.name, l.source, l.dest || 'friend', l.msg || '', l.created || Date.now(), '', JSON.stringify(l.utm || {}), l.place || '', acc_(l.acc)]));
        return json_({ ok: true });
      }
      case 'saveAccounts': {
        if (!isAdmin_(body.key)) return json_({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });
        const sh = sheet_('accounts');
        if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, SHEETS.accounts.length).clearContent();
        const rows = (body.accounts || []).slice(0, 50).map(a => [acc_(a.id), String(a.name || '').slice(0, 80), String(a.oa || '').slice(0, 40), String(a.liff || '').replace(/[^a-z0-9-]/gi, '').slice(0, 60)]).filter(a => a[0]);
        if (rows.length) sh.getRange(2, 1, rows.length, SHEETS.accounts.length).setValues(rows);
        return json_({ ok: true });
      }
      case 'updateLink': {
        if (!isAdmin_(body.key)) return json_({ error: 'รหัสผู้ดูแลไม่ถูกต้อง' });
        const sh = sheet_('links'), C = COL.links, row = findRow_(sh, String(body.code));
        if (row < 0) return json_({ error: 'ไม่พบลิงก์' });
        if (body.name != null) sh.getRange(row, C.name).setValue(String(body.name).slice(0, 200));
        if (body.place != null) sh.getRange(row, C.place).setValue(String(body.place).slice(0, 100));
        if (body.utm && typeof body.utm === 'object') sh.getRange(row, C.utm).setValue(JSON.stringify(body.utm).slice(0, 2000));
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

/* ---------- ส่งต่อ Webhook ไประบบอื่นที่ใช้ LINE OA เดียวกัน ----------
 * LINE ให้ใส่ Webhook ได้ 1 URL ต่อ OA ถ้ามีระบบเดิม (เช่น บอทส่งรายงานเข้ากลุ่ม) ให้ Trace Link รับก่อนแล้วส่งต่อ
 *   FORWARD_WEBHOOK_URL = URL ของระบบเดิม (หลาย URL คั่นด้วย ,)  ใช้หลายบัญชีได้ด้วย FORWARD_<รหัสบัญชี>
 *   LINE_CHANNEL_SECRET = Channel secret ใช้เซ็นข้อความใหม่ ให้ระบบเดิมตรวจลายเซ็นผ่าน  (หลายบัญชี: SECRET_<รหัสบัญชี>)
 *   FORWARD_KEY         = รหัสลับที่ต่อท้าย Webhook URL เป็น &fk=... กันคนอื่นยิงข้อมูลปลอมผ่าน Trace Link ไปยังระบบเดิม
 */
function forwardWebhook_(raw, acc, fk) {
  const urls = String(PROPS.getProperty('FORWARD_' + acc) || PROPS.getProperty('FORWARD_WEBHOOK_URL') || '').split(',').map(x => x.trim()).filter(x => /^https:\/\//.test(x));
  if (!urls.length || !raw) return;
  const key = PROPS.getProperty('FORWARD_KEY');
  if (!key || String(fk || '') !== key) return;   // ไม่มีรหัสหรือรหัสไม่ตรง = ไม่ส่งต่อ
  const secret = PROPS.getProperty('SECRET_' + acc) || PROPS.getProperty('LINE_CHANNEL_SECRET');
  if (!secret) return;
  const sig = Utilities.base64Encode(Utilities.computeHmacSha256Signature(Utilities.newBlob(raw).getBytes(), Utilities.newBlob(secret).getBytes()));
  try {
    UrlFetchApp.fetchAll(urls.map(url => ({ url, method: 'post', contentType: 'application/json; charset=utf-8', payload: raw, headers: { 'x-line-signature': sig }, muteHttpExceptions: true, followRedirects: false })));
  } catch (err) { console.warn('forward failed', err); }
}

/* ---------- event จาก LINE ---------- */
function handleLineEvent_(ev, acc) {
  // ข้อความในกลุ่ม/ห้องแชท ไม่ใช่ลูกค้า ข้ามไป (ระบบเดิมได้รับผ่านการส่งต่อแล้ว)
  if (!ev.source || ev.source.type !== 'user') return;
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
    if (ev.type === 'message' && ev.message) {
      const mt = String(ev.message.type || 'text');
      sheet_('chats').appendRow([Date.now(), acc || 'main', uid, 'u', mt, mt === 'text' ? String(ev.message.text || '').slice(0, 2000) : '']);
    }
    const sh = sheet_('customers'), C = COL.customers, row = findCust_(sh, uid, acc), now = Date.now();
    if (row < 0) {
      if (ev.type === 'unfollow') return;
      const p = profile_(uid, acc);
      sh.appendRow([uid, p.displayName || '', p.pictureUrl || '', code, now, ev.type === 'message' ? now : '', r,
        ev.type === 'follow' ? 1 : '', ev.type === 'follow' ? now : '', '', acc]);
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

function profile_(uid, acc) {
  const token = (acc && PROPS.getProperty('TOKEN_' + acc)) || PROPS.getProperty('LINE_CHANNEL_TOKEN');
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
