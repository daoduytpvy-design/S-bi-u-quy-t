/* ============================================================
   SỔ BIỂU QUYẾT ĐIỆN TỬ — server độc lập (bản 2)
   Có: mật khẩu riêng từng thành viên, đính kèm tài liệu.
   Chạy bằng Node.js thuần, KHÔNG cần "npm install" gì cả.
   Khởi động:  node server.js
   ============================================================ */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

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
