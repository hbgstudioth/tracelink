# Line what · วิธีติดตั้ง

ระบบดูว่าลูกค้าที่ทัก LINE มาจาก Facebook, Instagram, TikTok, เว็บไซต์ หรือช่องทางไหน

## ไฟล์ในชุดนี้

| ไฟล์ | ใช้ทำอะไร |
|---|---|
| `index.html` | หน้าระบบ (ภาพรวม / สร้างลิงก์ / ลิงก์ทั้งหมด / ลูกค้า / ตั้งค่า) |
| `go.html` | หน้าที่ลูกค้ากดแล้ว นับคลิก + เก็บ UTM แล้วพาเข้า LINE |
| `liff.html` | หน้า LIFF รู้ชื่อ/รูป/LINE ID ลูกค้า แล้วพาไปเพิ่มเพื่อน |
| `config.js` | ตั้งค่าที่เดียว: LINE OA ID, API_URL, ชื่อธุรกิจ |
| `google-apps-script/Code.gs` | หลังบ้านฟรี เก็บข้อมูลใน Google Sheets + รับ Webhook จาก LINE |

## ลองเล่นก่อน (ไม่ต้องตั้งค่าอะไร)
อัพ `index.html`, `go.html`, `config.js` ขึ้นเว็บโฮสต์ไหนก็ได้ (Netlify, Vercel, GitHub Pages, cPanel) แล้วเปิด `index.html`
ระบบจะขึ้น "โหมดตัวอย่าง" พร้อมข้อมูลสมมติให้กดดู

> อัพกับ GitHub Pages ได้เลย: Settings → Pages → Deploy from branch `main` / root แล้วเปิด `https://<user>.github.io/linewhat/`

## ใช้งานจริง (ประมาณ 15 นาที)

### 1) ทำหลังบ้านใน Google Sheets
1. สร้าง Google Sheet ใหม่ 1 ไฟล์
2. เมนู **ส่วนขยาย → Apps Script** แล้ววางโค้ดจาก `Code.gs` ทับทั้งหมด กดบันทึก
3. เลือกฟังก์ชัน `setup` แล้วกด **เรียกใช้** (อนุญาตสิทธิ์ตามที่ Google ถาม) ระบบจะสร้างชีต `links`, `clicks`, `customers` และแสดง **ADMIN_KEY** ในบันทึก (จดไว้)
4. ไปที่ **การตั้งค่าโปรเจกต์ (รูปเฟือง) → คุณสมบัติของสคริปต์** เพิ่ม
   - `LINE_CHANNEL_TOKEN` = Channel access token จาก LINE Developers (Messaging API ของ OA)
5. กด **การทำให้ใช้งานได้ → การทำให้ใช้งานได้รายการใหม่ → เว็บแอป**
   - เรียกใช้ในฐานะ: **ฉัน**
   - ผู้ที่มีสิทธิ์เข้าถึง: **ทุกคน**
6. คัดลอก URL ที่ได้ (ลงท้าย `/exec`)

### 2) เชื่อม LINE
ที่ LINE Developers → Channel ของ OA → แท็บ Messaging API
- **Webhook URL** = URL `/exec` จากข้อ 1.6
- เปิด **Use webhook**
- (ปุ่ม Verify อาจขึ้น error เพราะ Google ตอบกลับแบบ redirect แต่รับข้อมูลได้ปกติ ลองทักแชทแล้วดูชีต `customers`)

### 3) แก้ `config.js`
```js
LINE_OA_ID: "@127wtfmz",
LIFF_ID: "2000000000-xxxxxxxx",
API_URL: "https://script.google.com/macros/s/xxxx/exec",
SITE_URL: "https://ที่อยู่เว็บที่อัพไฟล์/",
```
อัพ 3 ไฟล์ขึ้นเว็บอีกครั้ง เปิด `index.html` → เมนู **ตั้งค่า** ใส่ ADMIN_KEY → เสร็จ

## ระบบรู้ได้ยังไงว่าลูกค้ามาจากไหน
ทุกลิงก์พาไป **หน้าเพิ่มเพื่อน LINE** แต่ก่อนถึงหน้านั้น ระบบผ่านหน้า LIFF สั้นๆ (ไม่ถึง 1 วินาที) เพื่อรู้ว่าลูกค้าเป็นใคร

1. สร้างลิงก์แยกตามช่องทางและตำแหน่งที่วาง (ลิงก์ A = Bio IG, ลิงก์ B = ปุ่มหน้าเว็บ, ลิงก์ C = แอด Meta)
2. ลูกค้ากดลิงก์ → `go.html` นับคลิก เก็บ UTM (แคมเปญ / ชุดโฆษณา / ครีเอทีฟ / ad_id / fbclid) และสร้างรหัสคลิก
3. เปิด `liff.html` ในแอป LINE → ได้ LINE ID + ชื่อ + รูปลูกค้า → บันทึกคู่กับรหัสคลิก
4. พาไปหน้าเพิ่มเพื่อน OA (ถ้าเป็นเพื่อนอยู่แล้วจะเปิดแชทให้แทน)
5. LINE ส่ง Webhook `follow` มา → ขึ้นสถานะ **เพิ่มเพื่อนแล้ว**

ถ้ายังไม่ใส่ `LIFF_ID` ลิงก์จะพาไปเพิ่มเพื่อนตรงๆ และนับได้แค่คลิก

### ตั้งค่า LIFF (ทำครั้งเดียว)
1. LINE Developers → เลือก **Provider เดียวกับ LINE OA** (สำคัญมาก ถ้าคนละ Provider LINE ID ของลูกค้าจะไม่ตรงกัน จับคู่ไม่ได้)
2. สร้าง Channel แบบ **LINE Login** (หรือใช้ตัวที่มีอยู่ถ้าอยู่ Provider เดียวกัน) → แท็บ **LINE Official Account** (Linked OA / Add friend option) เลือก OA ของคุณ
3. แท็บ **LIFF → Add**
   - Size: **Full**
   - Endpoint URL: `https://<เว็บของคุณ>/liff.html` (เช่น `https://hbgstudioth.github.io/linewhat/liff.html`)
   - Scopes: `profile`, `openid`
   - Add friend option: **On (Aggressive)**
4. คัดลอก **LIFF ID** ใส่ใน `config.js` ช่อง `LIFF_ID`

## UTM และพารามิเตอร์ URL ของแอด (ขั้นที่ 4 ตอนสร้างลิงก์)
- **ยิงแอด:** ใส่ค่าไดนามิกแบบ Meta เช่น `{{campaign.name}}`, `{{adset.name}}`, `{{ad.name}}`, `{{ad.id}}` ระบบแปลงให้ตรงแพลตฟอร์มเอง
  - TikTok → `__CAMPAIGN_NAME__`, `__AID_NAME__`, `__CID_NAME__`, `__CID__`
  - Google / YouTube → `{campaignid}`, `{adgroupid}`, `{creative}` (Google ไม่มีค่าไดนามิกที่เป็นชื่อ จึงใช้ ID แทน)
- **โพสต์ / ทั่วไป:** ใช้ค่าคงที่ เช่น `utm_campaign=โปรจมูก_ธค`
- ตอนตั้งแอดใน Meta ใช้ได้ 2 แบบ: วาง **ลิงก์เต็ม** ในช่อง URL เว็บไซต์ หรือแยกวาง **ลิงก์หลัก** ในช่อง URL เว็บไซต์ และ **พารามิเตอร์** ในช่อง "พารามิเตอร์ URL"
- หน้า `go.html` เก็บ UTM ทุกตัว รวมถึง `fbclid`, `gclid`, `ttclid` ผูกกับลูกค้าผ่านรหัสคลิก ดูได้ที่เมนู **แคมเปญ / แอด** (แยกแท็บ แคมเปญ / ชุดโฆษณา / ครีเอทีฟ)

## ข้อควรรู้
- ลูกค้าที่เพิ่มเพื่อนเองโดยไม่ได้กดลิงก์ (ค้นหา ID / สแกน QR ของ OA ตรงๆ) จะขึ้น "ไม่ทราบที่มา"
- เก็บที่มาครั้งแรกของลูกค้า (first touch) ไม่เขียนทับเมื่อลูกค้ากดลิงก์อื่นทีหลัง
- ข้อมูลทั้งหมดอยู่ใน Google Sheet ของคุณ เปิดดู/ส่งออกได้ตลอด
- **อย่าเปิด repo เป็น public พร้อมใส่ ADMIN_KEY หรือ token ไว้ในไฟล์** ค่าลับเก็บใน Script properties ของ Google เท่านั้น (config.js ไม่มีค่าลับ)
- ถ้ามี Webhook เดิมต่ออยู่กับระบบอื่น (เช่น ระบบ LINE performance เดิม) LINE ตั้ง Webhook ได้ที่เดียว ต้องเลือกหรือให้ระบบหนึ่งส่งต่ออีกระบบ
