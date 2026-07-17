/* ============================================================
   SỔ BIỂU QUYẾT ĐIỆN TỬ — server độc lập (bản 2)
   Có: mật khẩu riêng từng thành viên, đính kèm tài liệu, xuất biên bản Word.
   Phát triển bởi Ban Xây dựng Đảng xã Châu Quế.
   Hỗ trợ kỹ thuật: Đào Văn Duy - 0354.092.092
   Khởi động:  node server.js  (cần chạy "npm install" một lần trước đó)
   ============================================================ */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  AlignmentType, HeadingLevel, BorderStyle, WidthType, VerticalAlign,
  Header, Footer, convertMillimetersToTwip,
} = require("docx");

const APP_CREDIT = "Phát triển bởi Ban Xây dựng Đảng xã Châu Quế · Hỗ trợ kỹ thuật: Đào Văn Duy - 0354.092.092";

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || "doimatkhaunay123";
const DB_PATH = path.join(__dirname, "data", "db.json");
const UPLOADS_DIR = path.join(__dirname, "data", "uploads");
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY = 40 * 1024 * 1024; // ~40MB (đủ cho nhiều file đính kèm cùng lúc)

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

/* ---------- DB helpers ---------- */

function loadDB() {
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  } catch (e) {
    return { roster: [], session: null, archive: [] };
  }
}
function saveDB(db) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), "utf8");
}
function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/* ---------- Mật khẩu (hash bằng module crypto có sẵn của Node, không cần cài thêm gì) ---------- */

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString("hex");
}
function makeSalt() {
  return crypto.randomBytes(16).toString("hex");
}
function setPassword(member, plainPassword) {
  member.salt = makeSalt();
  member.passwordHash = hashPassword(plainPassword, member.salt);
}
function verifyPassword(member, plainPassword) {
  if (!member.passwordHash || !member.salt) return false;
  const a = Buffer.from(hashPassword(plainPassword, member.salt), "hex");
  const b = Buffer.from(member.passwordHash, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/* ---------- Token đăng nhập từng thành viên (lưu tạm trong bộ nhớ) ---------- */
/* Lưu ý: nếu server khởi động lại, tất cả phải đăng nhập lại — đây là đánh đổi để giữ code đơn giản. */

const memberTokens = new Map(); // token -> { memberId, createdAt }

function makeToken() {
  return crypto.randomBytes(24).toString("hex");
}
function getMemberIdFromToken(req) {
  const token = req.headers["x-member-token"];
  if (!token) return null;
  const entry = memberTokens.get(token);
  return entry ? entry.memberId : null;
}

/* ---------- Ẩn dữ liệu mật khẩu / kết quả biểu quyết kín trước khi gửi cho trình duyệt ---------- */
/* QUAN TRỌNG: việc ẩn này làm ở phía server (không phải chỉ ẩn trên giao diện),
   để người không phải chủ trì không thể lách qua bằng cách xem trực tiếp dữ liệu mạng (F12). */

function publicRoster(roster) {
  return roster.map((m) => ({ id: m.id, name: m.name, role: m.role, hasPassword: !!m.passwordHash }));
}

function redactItem(item, session, isAdminReq, memberId) {
  const totalCount = session.participants.length;
  const votedIds = Object.keys(item.votes || {});
  const myVote = memberId && item.votes ? item.votes[memberId] || null : null;
  if (isAdminReq) {
    // Chủ trì luôn thấy đầy đủ, kể cả phiên biểu quyết kín
    return { ...item, myVote, resultsHidden: false };
  }
  if (session.votingType === "secret") {
    // Biểu quyết kín: người không phải chủ trì chỉ biết số người đã bỏ phiếu, KHÔNG biết ai chọn gì / tỷ lệ ra sao
    return { ...item, votes: {}, votedCount: votedIds.length, totalCount, myVote, resultsHidden: true };
  }
  return { ...item, myVote, resultsHidden: false };
}

function redactSession(session, isAdminReq, memberId) {
  if (!session) return null;
  return { ...session, items: session.items.map((it) => redactItem(it, session, isAdminReq, memberId)) };
}

function publicState(db, isAdminReq, memberId) {
  return {
    roster: publicRoster(db.roster),
    session: redactSession(db.session, isAdminReq, memberId),
    archive: db.archive.map((s) => redactSession(s, isAdminReq, memberId)),
  };
}

/* ---------- HTTP helpers ---------- */

function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        req.destroy();
        reject(new Error("Dữ liệu gửi lên quá lớn (tổng các file đính kèm vượt quá ~28MB cho 1 lần thêm nội dung)"));
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch (e) { reject(new Error("JSON không hợp lệ")); }
    });
    req.on("error", reject);
  });
}
function isAdmin(req) {
  return req.headers["x-admin-key"] && req.headers["x-admin-key"] === ADMIN_KEY;
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".doc": "application/msword", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function serveStatic(req, res, pathname) {
  let filePath = pathname === "/" ? "/index.html" : pathname;
  filePath = path.join(PUBLIC_DIR, filePath);
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      return fs.readFile(path.join(PUBLIC_DIR, "index.html"), (err2, data2) => {
        if (err2) { res.writeHead(404); return res.end("Not found"); }
        res.writeHead(200, { "Content-Type": MIME[".html"] });
        res.end(data2);
      });
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  });
}

function serveUpload(req, res, filename, query) {
  const key = query.get("key") || "";
  const adminOk = key === ADMIN_KEY;
  const memberOk = memberTokens.has(key);
  if (!adminOk && !memberOk) { return sendJSON(res, 401, { error: "Không có quyền truy cập tài liệu này (mã đăng nhập không đúng hoặc đã hết hạn — hãy đăng nhập lại rồi thử lại)" }); }
  const filePath = path.join(UPLOADS_DIR, path.basename(filename));
  if (!filePath.startsWith(UPLOADS_DIR)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Không tìm thấy tài liệu (có thể máy chủ đã khởi động lại và tài liệu bị mất, hãy tải lên lại)"); }
    const ext = path.extname(filePath);
    // Tên gốc = phần sau dấu "__" đầu tiên (mã nội bộ dùng "__" làm dấu ngăn cách, còn itemId có thể chứa "_" đơn lẻ)
    const base = path.basename(filename);
    const sepIndex = base.indexOf("__");
    const originalName = sepIndex >= 0 ? base.slice(sepIndex + 2) : base;
    const encodedName = encodeURIComponent(originalName);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${encodedName}"; filename*=UTF-8''${encodedName}`,
      "Content-Length": data.length,
    });
    res.end(data);
  });
}

function saveAttachments(itemId, attachments) {
  // attachments: [{ name, mime, dataBase64 }, ...]
  const list = Array.isArray(attachments) ? attachments : (attachments ? [attachments] : []);
  const saved = [];
  for (const att of list) {
    if (!att || !att.dataBase64 || !att.name) continue;
    const safeName = att.name.replace(/[^\w.\-\u00C0-\u1EF9 ]/g, "_");
    const shortId = crypto.randomBytes(4).toString("hex"); // tránh trùng tên khi nhiều file
    const storedName = `${itemId}-${shortId}__${safeName}`;
    const buf = Buffer.from(att.dataBase64, "base64");
    fs.writeFileSync(path.join(UPLOADS_DIR, storedName), buf);
    saved.push({ name: att.name, storedName, size: buf.length });
  }
  return saved;
}

/* ---------- Xuất biên bản dạng Word (.docx) ---------- */

const CHOICE_LABELS = { yes: "Đồng ý", no: "Không đồng ý", abstain: "Không biểu quyết" };
const FONT = "Times New Roman";
const NO_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
};
const GRID_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 4, color: "999999" },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: "999999" },
  left: { style: BorderStyle.SINGLE, size: 4, color: "999999" },
  right: { style: BorderStyle.SINGLE, size: 4, color: "999999" },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "999999" },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "999999" },
};

function fmtVNDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return `ngày ${String(d.getDate()).padStart(2, "0")} tháng ${String(d.getMonth() + 1).padStart(2, "0")} năm ${d.getFullYear()}`;
}
function fmtVNDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ngày ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}
function run(text, opts = {}) { return new TextRun({ text: String(text), font: FONT, ...opts }); }
function para(children, opts = {}) {
  return new Paragraph({ children: Array.isArray(children) ? children : [run(children)], font: FONT, ...opts });
}
function tallyOfServer(item, participants) {
  const total = participants.length;
  if (item.resultsHidden) {
    const voted = item.votedCount || 0;
    return { yes: null, no: null, abstain: null, total, voted, notYet: total - voted, hidden: true };
  }
  const counts = { yes: 0, no: 0, abstain: 0 };
  Object.values(item.votes || {}).forEach((v) => { const c = v && v.choice; if (counts[c] !== undefined) counts[c]++; });
  const voted = Object.keys(item.votes || {}).length;
  return { ...counts, total, voted, notYet: total - voted, hidden: false };
}
function pctOfServer(n, total) { return total === 0 ? 0 : Math.round((n / total) * 100); }

function gridCell(text, opts = {}) {
  return new TableCell({
    width: { size: opts.width || 25, type: WidthType.PERCENTAGE },
    verticalAlign: VerticalAlign.CENTER,
    children: [para(text, { alignment: AlignmentType.CENTER, ...(opts.paraOpts || {}) })],
  });
}

function buildBienBanDocx(session) {
  const children = [];

  // Khối tiêu đề tổ chức (2 cột, không viền)
  children.push(new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: NO_BORDERS,
    rows: [new TableRow({
      children: [
        new TableCell({
          width: { size: 50, type: WidthType.PERCENTAGE },
          children: [
            para((session.meetingName || "PHIÊN HỌP").toUpperCase(), { alignment: AlignmentType.CENTER, children: [run((session.meetingName || "PHIÊN HỌP").toUpperCase(), { bold: true, size: 24 })] }),
            para("", { alignment: AlignmentType.CENTER, children: [run("——————", { size: 24 })] }),
          ],
        }),
        new TableCell({
          width: { size: 50, type: WidthType.PERCENTAGE },
          children: [
            para("", { alignment: AlignmentType.CENTER, children: [run("ĐẢNG CỘNG SẢN VIỆT NAM", { bold: true, size: 24 })] }),
            para("", { alignment: AlignmentType.CENTER, children: [run(fmtVNDate(session.createdAt), { italics: true, size: 22 })] }),
          ],
        }),
      ],
    })],
  }));

  children.push(para("", { spacing: { before: 200 } }));
  children.push(para("", { alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [run("BIÊN BẢN", { bold: true, size: 32 })] }));
  children.push(para("", { alignment: AlignmentType.CENTER, spacing: { after: 240 }, children: [run(`Kết quả biểu quyết: ${session.title}`, { bold: true, size: 26 })] }));

  const metaLines = [
    `Nội dung trình biểu quyết: ${session.title}`,
    `Chủ trì: ${session.chairName || "—"}`,
    `Hình thức biểu quyết: ${session.votingType === "secret" ? "Kín" : "Công khai"}`,
    `Thời gian: ${fmtVNDateTime(session.createdAt)} — ${session.closedAt ? fmtVNDateTime(session.closedAt) : "—"}`,
    `Số thành viên tham gia biểu quyết: ${session.participants.length}`,
  ];
  metaLines.forEach((line) => children.push(para(line, { spacing: { after: 60 }, children: [run(line, { size: 24 })] })));

  children.push(para("", { spacing: { after: 120 } }));

  session.items.forEach((item, idx) => {
    const t = tallyOfServer(item, session.participants);
    children.push(para("", { spacing: { before: 200, after: 80 }, children: [run(`${idx + 1}. ${item.title}`, { bold: true, size: 26 })] }));
    if (item.note) children.push(para("", { spacing: { after: 60 }, children: [run(item.note, { italics: true, size: 22, color: "6B6355" })] }));
    if (item.attachments && item.attachments.length) {
      children.push(para("", { spacing: { after: 60 }, children: [run(`Tài liệu đính kèm: ${item.attachments.map((a) => a.name).join(", ")}`, { size: 22, color: "6B6355" })] }));
    }

    if (t.hidden) {
      children.push(para("", { spacing: { after: 160 }, children: [run(`Biểu quyết kín — kết quả chi tiết chỉ hiển thị cho chủ trì. Đã có ${t.voted}/${t.total} đồng chí biểu quyết.`, { italics: true, size: 22 })] }));
      return;
    }

    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: GRID_BORDERS,
      rows: [
        new TableRow({ children: [
          gridCell("Đồng ý", { paraOpts: { children: [run("Đồng ý", { bold: true, size: 22 })] } }),
          gridCell("Không đồng ý", { paraOpts: { children: [run("Không đồng ý", { bold: true, size: 22 })] } }),
          gridCell("Không biểu quyết", { paraOpts: { children: [run("Không biểu quyết", { bold: true, size: 22 })] } }),
          gridCell("Chưa biểu quyết", { paraOpts: { children: [run("Chưa biểu quyết", { bold: true, size: 22 })] } }),
        ] }),
        new TableRow({ children: [
          gridCell(String(t.yes), { paraOpts: { children: [run(String(t.yes), { size: 22 })] } }),
          gridCell(String(t.no), { paraOpts: { children: [run(String(t.no), { size: 22 })] } }),
          gridCell(String(t.abstain), { paraOpts: { children: [run(String(t.abstain), { size: 22 })] } }),
          gridCell(String(t.notYet), { paraOpts: { children: [run(String(t.notYet), { size: 22 })] } }),
        ] }),
      ],
    }));

    const resultText = `Kết quả: ${t.yes}/${t.total} đồng ý = ${pctOfServer(t.yes, t.total)}%  ·  ${t.no}/${t.total} không đồng ý = ${pctOfServer(t.no, t.total)}%  ·  ${t.abstain}/${t.total} không biểu quyết = ${pctOfServer(t.abstain, t.total)}%`;
    children.push(para("", { spacing: { before: 120, after: 80 }, children: [run(resultText, { bold: true, size: 23 })] }));

    const detail = session.participants.map((p) => {
      const v = item.votes[p.id];
      const label = v ? CHOICE_LABELS[v.choice] : "chưa biểu quyết";
      return `${p.name} (${label})`;
    }).join("; ");
    children.push(para("", { spacing: { after: 60 }, children: [run(`Chi tiết: ${detail}`, { size: 22 })] }));

    const commentEntries = session.participants.filter((p) => item.votes[p.id] && item.votes[p.id].comment);
    if (commentEntries.length) {
      children.push(para("", { spacing: { before: 40, after: 40 }, children: [run("Ý kiến:", { bold: true, size: 22, color: "6B6355" })] }));
      commentEntries.forEach((p) => {
        children.push(para("", { spacing: { after: 20 }, indent: { left: convertMillimetersToTwip(5) }, children: [run(`• ${p.name}: ${item.votes[p.id].comment}`, { size: 22 })] }));
      });
    }
  });

  children.push(para("", { spacing: { before: 400 } }));
  children.push(new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: NO_BORDERS,
    rows: [new TableRow({
      children: [
        new TableCell({ width: { size: 50, type: WidthType.PERCENTAGE }, children: [
          para("", { alignment: AlignmentType.CENTER, children: [run("THƯ KÝ", { bold: true, size: 24 })] }),
          para("", { spacing: { before: 800 } }),
        ] }),
        new TableCell({ width: { size: 50, type: WidthType.PERCENTAGE }, children: [
          para("", { alignment: AlignmentType.CENTER, children: [run("CHỦ TRÌ", { bold: true, size: 24 })] }),
          para("", { alignment: AlignmentType.CENTER, spacing: { before: 80 }, children: [run(session.chairName || "", { italics: true, size: 22 })] }),
        ] }),
      ],
    })],
  }));

  children.push(para("", { spacing: { before: 500 }, alignment: AlignmentType.CENTER, children: [run(APP_CREDIT, { italics: true, size: 18, color: "9C8F72" })] }));

  return new Document({
    sections: [{
      properties: {
        page: {
          size: { width: convertMillimetersToTwip(210), height: convertMillimetersToTwip(297) },
          margin: {
            top: convertMillimetersToTwip(20), bottom: convertMillimetersToTwip(20),
            left: convertMillimetersToTwip(30), right: convertMillimetersToTwip(20),
          },
        },
      },
      children,
    }],
  });
}


/* ---------- Server ---------- */

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  const pathname = u.pathname;

  try {
    if (pathname === "/api/state" && req.method === "GET") {
      return sendJSON(res, 200, publicState(loadDB(), isAdmin(req), getMemberIdFromToken(req)));
    }

    /* ---- Đăng nhập / đăng xuất thành viên ---- */
    if (pathname === "/api/login" && req.method === "POST") {
      const body = await readBody(req);
      const db = loadDB();
      const member = db.roster.find((m) => m.id === body.memberId);
      if (!member) return sendJSON(res, 404, { error: "Không tìm thấy thành viên" });
      if (!member.passwordHash) return sendJSON(res, 400, { error: "Thành viên này chưa được chủ trì cấp mật khẩu" });
      if (!verifyPassword(member, body.password || "")) return sendJSON(res, 401, { error: "Sai mật khẩu" });
      const token = makeToken();
      memberTokens.set(token, { memberId: member.id, createdAt: Date.now() });
      return sendJSON(res, 200, { token, member: { id: member.id, name: member.name, role: member.role } });
    }
    if (pathname === "/api/logout" && req.method === "POST") {
      const token = req.headers["x-member-token"];
      if (token) memberTokens.delete(token);
      return sendJSON(res, 200, { ok: true });
    }
    if (pathname === "/api/me" && req.method === "GET") {
      const memberId = getMemberIdFromToken(req);
      if (!memberId) return sendJSON(res, 401, { error: "Chưa đăng nhập" });
      const db = loadDB();
      const member = db.roster.find((m) => m.id === memberId);
      if (!member) return sendJSON(res, 404, { error: "Không tìm thấy thành viên" });
      return sendJSON(res, 200, { member: { id: member.id, name: member.name, role: member.role } });
    }

    /* ---- Quản lý danh sách thành viên (chủ trì) ---- */
    if (pathname === "/api/roster/export" && req.method === "GET") {
      if (!isAdmin(req)) return sendJSON(res, 401, { error: "Cần mã chủ trì hợp lệ" });
      const db = loadDB();
      // Xuất đầy đủ (kèm passwordHash + salt đã mã hóa) để nhập lại là dùng được ngay, không cần đặt lại mật khẩu
      return sendJSON(res, 200, { roster: db.roster, exportedAt: new Date().toISOString() });
    }
    if (pathname === "/api/roster/import" && req.method === "POST") {
      if (!isAdmin(req)) return sendJSON(res, 401, { error: "Cần mã chủ trì hợp lệ" });
      const body = await readBody(req);
      if (!Array.isArray(body.roster)) return sendJSON(res, 400, { error: "File không đúng định dạng danh sách thành viên" });
      const sanitized = body.roster
        .map((m) => ({
          id: typeof m.id === "string" && m.id ? m.id : uid("m"),
          name: String(m.name || "").trim(),
          role: String(m.role || "Ủy viên").trim(),
          passwordHash: typeof m.passwordHash === "string" ? m.passwordHash : undefined,
          salt: typeof m.salt === "string" ? m.salt : undefined,
        }))
        .filter((m) => m.name);
      const db = loadDB();
      db.roster = sanitized;
      saveDB(db);
      memberTokens.clear(); // buộc mọi người đăng nhập lại cho an toàn sau khi thay đổi danh sách
      return sendJSON(res, 200, publicState(db, true, null));
    }
    if (pathname === "/api/roster" && req.method === "POST") {
      if (!isAdmin(req)) return sendJSON(res, 401, { error: "Cần mã chủ trì hợp lệ" });
      const body = await readBody(req);
      if (!body.name || !body.name.trim()) return sendJSON(res, 400, { error: "Thiếu họ tên" });
      if (!body.password || body.password.length < 4) return sendJSON(res, 400, { error: "Mật khẩu cần tối thiểu 4 ký tự" });
      const db = loadDB();
      const member = { id: uid("m"), name: body.name.trim(), role: (body.role || "Ủy viên").trim() };
      setPassword(member, body.password);
      db.roster.push(member);
      saveDB(db);
      return sendJSON(res, 200, publicState(db, isAdmin(req), getMemberIdFromToken(req)));
    }
    if (pathname.match(/^\/api\/roster\/[\w-]+$/) && req.method === "DELETE") {
      if (!isAdmin(req)) return sendJSON(res, 401, { error: "Cần mã chủ trì hợp lệ" });
      const id = pathname.split("/").pop();
      const db = loadDB();
      db.roster = db.roster.filter((m) => m.id !== id);
      saveDB(db);
      return sendJSON(res, 200, publicState(db, isAdmin(req), getMemberIdFromToken(req)));
    }
    const resetPwMatch = pathname.match(/^\/api\/roster\/([\w-]+)\/reset-password$/);
    if (resetPwMatch && req.method === "POST") {
      if (!isAdmin(req)) return sendJSON(res, 401, { error: "Cần mã chủ trì hợp lệ" });
      const body = await readBody(req);
      if (!body.newPassword || body.newPassword.length < 4) return sendJSON(res, 400, { error: "Mật khẩu cần tối thiểu 4 ký tự" });
      const db = loadDB();
      const member = db.roster.find((m) => m.id === resetPwMatch[1]);
      if (!member) return sendJSON(res, 404, { error: "Không tìm thấy thành viên" });
      setPassword(member, body.newPassword);
      saveDB(db);
      for (const [tok, entry] of memberTokens) if (entry.memberId === member.id) memberTokens.delete(tok);
      return sendJSON(res, 200, publicState(db, isAdmin(req), getMemberIdFromToken(req)));
    }

    /* ---- Phiên biểu quyết ---- */
    if (pathname === "/api/session" && req.method === "POST") {
      if (!isAdmin(req)) return sendJSON(res, 401, { error: "Cần mã chủ trì hợp lệ" });
      const body = await readBody(req);
      const db = loadDB();
      if (db.session) return sendJSON(res, 400, { error: "Đang có phiên biểu quyết mở, hãy kết thúc trước." });
      if (!body.title || !body.title.trim()) return sendJSON(res, 400, { error: "Thiếu nội dung trình biểu quyết" });
      const participants = db.roster
        .filter((m) => (body.participantIds || []).includes(m.id))
        .map((m) => ({ id: m.id, name: m.name, role: m.role }));
      db.session = {
        id: uid("s"), title: body.title.trim(), meetingName: (body.meetingName || "").trim(),
        chairName: (body.chairName || "").trim(), createdAt: new Date().toISOString(),
        status: "active", votingType: body.votingType === "secret" ? "secret" : "public",
        participants, items: [],
      };
      saveDB(db);
      return sendJSON(res, 200, publicState(db, isAdmin(req), getMemberIdFromToken(req)));
    }

    if (pathname === "/api/session/items" && req.method === "POST") {
      if (!isAdmin(req)) return sendJSON(res, 401, { error: "Cần mã chủ trì hợp lệ" });
      const body = await readBody(req);
      const db = loadDB();
      if (!db.session) return sendJSON(res, 400, { error: "Chưa có phiên biểu quyết" });
      if (!body.title || !body.title.trim()) return sendJSON(res, 400, { error: "Thiếu tiêu đề nội dung" });
      const rawAttachments = Array.isArray(body.attachments) ? body.attachments : (body.attachment ? [body.attachment] : []);
      if (rawAttachments.length > 10) return sendJSON(res, 400, { error: "Chỉ được đính kèm tối đa 10 file mỗi lần" });
      const itemId = uid("i");
      const attachments = saveAttachments(itemId, rawAttachments);
      db.session.items.push({ id: itemId, title: body.title.trim(), note: (body.note || "").trim(), status: "open", votes: {}, attachments });
      saveDB(db);
      return sendJSON(res, 200, publicState(db, isAdmin(req), getMemberIdFromToken(req)));
    }

    const closeItemMatch = pathname.match(/^\/api\/session\/items\/([\w-]+)\/close$/);
    if (closeItemMatch && req.method === "POST") {
      if (!isAdmin(req)) return sendJSON(res, 401, { error: "Cần mã chủ trì hợp lệ" });
      const db = loadDB();
      if (!db.session) return sendJSON(res, 400, { error: "Chưa có phiên biểu quyết" });
      const item = db.session.items.find((it) => it.id === closeItemMatch[1]);
      if (item) item.status = "closed";
      saveDB(db);
      return sendJSON(res, 200, publicState(db, isAdmin(req), getMemberIdFromToken(req)));
    }

    if (pathname === "/api/session/vote" && req.method === "POST") {
      const memberId = getMemberIdFromToken(req);
      if (!memberId) return sendJSON(res, 401, { error: "Đồng chí cần đăng nhập lại" });
      const body = await readBody(req);
      const db = loadDB();
      if (!db.session) return sendJSON(res, 400, { error: "Chưa có phiên biểu quyết" });
      const item = db.session.items.find((it) => it.id === body.itemId);
      if (!item) return sendJSON(res, 404, { error: "Không tìm thấy nội dung" });
      if (item.status !== "open") return sendJSON(res, 400, { error: "Nội dung này đã bị khóa" });
      const isParticipant = db.session.participants.some((p) => p.id === memberId);
      if (!isParticipant) return sendJSON(res, 403, { error: "Bạn không có trong danh sách tham gia biểu quyết phiên này" });
      if (!["yes", "no", "abstain"].includes(body.choice)) return sendJSON(res, 400, { error: "Lựa chọn không hợp lệ" });
      const comment = String(body.comment || "").trim().slice(0, 500);
      item.votes[memberId] = { choice: body.choice, comment };
      saveDB(db);
      return sendJSON(res, 200, publicState(db, isAdmin(req), getMemberIdFromToken(req)));
    }

    if (pathname === "/api/session/end" && req.method === "POST") {
      if (!isAdmin(req)) return sendJSON(res, 401, { error: "Cần mã chủ trì hợp lệ" });
      const db = loadDB();
      if (!db.session) return sendJSON(res, 400, { error: "Chưa có phiên biểu quyết" });
      const finalSession = {
        ...db.session, status: "closed", closedAt: new Date().toISOString(),
        items: db.session.items.map((it) => ({ ...it, status: "closed" })),
      };
      db.archive.unshift(finalSession);
      db.session = null;
      saveDB(db);
      return sendJSON(res, 200, publicState(db, isAdmin(req), getMemberIdFromToken(req)));
    }

    if (pathname === "/api/admin/check" && req.method === "POST") {
      return sendJSON(res, 200, { ok: isAdmin(req) });
    }

    const docxMatch = pathname.match(/^\/api\/archive\/([\w-]+)\/docx$/);
    if (docxMatch && req.method === "GET") {
      const key = u.searchParams.get("key") || "";
      const adminOk = key === ADMIN_KEY;
      const memberEntry = memberTokens.get(key);
      if (!adminOk && !memberEntry) return sendJSON(res, 401, { error: "Không có quyền tải biên bản này" });
      const db = loadDB();
      const rawSession = db.archive.find((s) => s.id === docxMatch[1]);
      if (!rawSession) { res.writeHead(404); return res.end("Không tìm thấy phiên họp"); }
      const session = redactSession(rawSession, adminOk, memberEntry ? memberEntry.memberId : null);
      try {
        const doc = buildBienBanDocx(session);
        const buf = await Packer.toBuffer(doc);
        const slug = (session.title || "bien-ban").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
        const filename = `bien-ban-${slug || "phien-hop"}-${new Date(session.createdAt).toISOString().slice(0, 10)}.docx`;
        const encodedName = encodeURIComponent(filename);
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="${encodedName}"; filename*=UTF-8''${encodedName}`,
          "Content-Length": buf.length,
        });
        return res.end(buf);
      } catch (err) {
        return sendJSON(res, 500, { error: "Không tạo được file Word: " + err.message });
      }
    }

    if (pathname.startsWith("/files/") && req.method === "GET") {
      return serveUpload(req, res, decodeURIComponent(pathname.replace("/files/", "")), u.searchParams);
    }

    if (pathname.startsWith("/api/")) return sendJSON(res, 404, { error: "Không tìm thấy API" });

    return serveStatic(req, res, pathname);
  } catch (err) {
    return sendJSON(res, err.message && err.message.includes("quá lớn") ? 413 : 500, { error: err.message || "Lỗi máy chủ" });
  }
});

server.listen(PORT, () => {
  console.log(`Sổ biểu quyết điện tử đang chạy: http://localhost:${PORT}`);
  console.log(`Mã chủ trì (ADMIN_KEY) hiện tại: ${ADMIN_KEY}`);
});
