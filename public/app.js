/* ============================================================
   SỔ BIỂU QUYẾT ĐIỆN TỬ — frontend thuần JS (bản 2)
   ============================================================ */

const CHOICES = [
  { id: "yes", label: "Đồng ý", cls: "selected-yes" },
  { id: "no", label: "Không đồng ý", cls: "selected-no" },
  { id: "abstain", label: "Không biểu quyết", cls: "selected-abstain" },
];
const MAX_FILE_MB = 8;

let state = { roster: [], session: null, archive: [] };
let tab = "vote";
let memberToken = localStorage.getItem("vote_member_token") || "";
let currentUser = null; // {id,name,role}, xác thực lại từ server qua token
let adminKey = localStorage.getItem("vote_admin_key") || "";
let isChair = localStorage.getItem("vote_is_chair") === "1";
let printSessionId = null;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function fmtDateTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch { return iso; }
}
function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function tallyOf(item, participants) {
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
function pctOf(n, total) { return total === 0 ? 0 : Math.round((n / total) * 100); }
function findItemById(itemId) {
  return state.session ? state.session.items.find((it) => it.id === itemId) : null;
}
function flash(msg) {
  const t = $("#toast");
  t.textContent = msg; t.style.display = "block";
  setTimeout(() => (t.style.display = "none"), 2400);
}
function showError(msg) {
  const b = $("#errorBanner");
  b.textContent = msg; b.style.display = "block";
  setTimeout(() => (b.style.display = "none"), 4500);
}
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("Không đọc được file"));
    reader.readAsDataURL(file);
  });
}

/* ---------------- API ---------------- */

async function api(path, method = "GET", body, opts = {}) {
  const headers = { "Content-Type": "application/json" };
  const useAdmin = opts.admin === true ? true : (opts.admin === false ? false : isChair);
  if (adminKey && useAdmin) headers["x-admin-key"] = adminKey;
  if (memberToken) headers["x-member-token"] = memberToken;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
  return data;
}

let lastStateJSON = "";

function applyState(newState) {
  state = newState;
  lastStateJSON = JSON.stringify(newState);
  render();
}

async function loadState(silent) {
  try {
    const fresh = await api("/api/state");
    const freshJSON = JSON.stringify(fresh);
    if (freshJSON === lastStateJSON) return; // dữ liệu không đổi -> không vẽ lại, giữ nguyên chữ đang gõ dở
    lastStateJSON = freshJSON;
    state = fresh;
    render();
  } catch (e) {
    if (!silent) showError("Không kết nối được máy chủ: " + e.message);
  }
}

async function tryRestoreSession() {
  if (!memberToken) return;
  try {
    const r = await api("/api/me");
    currentUser = r.member;
  } catch { memberToken = ""; localStorage.removeItem("vote_member_token"); currentUser = null; }
}

/* ---------------- Init ---------------- */

async function init() {
  $("#chkChair").checked = isChair;
  toggleAdminTabVisibility();

  $("#chkChair").addEventListener("change", (e) => {
    if (e.target.checked && !adminKey) { openAdminKeyModal(); e.target.checked = false; }
    else {
      isChair = e.target.checked;
      localStorage.setItem("vote_is_chair", isChair ? "1" : "0");
      toggleAdminTabVisibility();
      if (!isChair && tab === "admin") setTab("vote");
      render();
    }
  });

  $$(".tab-btn").forEach((btn) => btn.addEventListener("click", () => setTab(btn.dataset.tab)));

  $("#btnUser").addEventListener("click", () => (currentUser ? doLogout() : openLoginModal()));
  $("#btnCloseLogin").addEventListener("click", closeLoginModal);
  $("#loginOverlay").addEventListener("click", (e) => { if (e.target.id === "loginOverlay") closeLoginModal(); });
  $("#btnSubmitLogin").addEventListener("click", submitLogin);
  $("#loginPassword").addEventListener("keydown", (e) => { if (e.key === "Enter") submitLogin(); });

  $("#btnCloseAdminKey").addEventListener("click", closeAdminKeyModal);
  $("#adminKeyOverlay").addEventListener("click", (e) => { if (e.target.id === "adminKeyOverlay") closeAdminKeyModal(); });
  $("#btnSubmitAdminKey").addEventListener("click", submitAdminKey);
  $("#adminKeyInput").addEventListener("keydown", (e) => { if (e.key === "Enter") submitAdminKey(); });

  await tryRestoreSession();
  await loadState(true);
  setInterval(() => loadState(true), 4000);
}

function toggleAdminTabVisibility() { $("#tabAdminBtn").style.display = isChair ? "flex" : "none"; }

function setTab(t) {
  tab = t;
  $$(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === t));
  render();
}

/* ---------------- Đăng nhập thành viên ---------------- */

function openLoginModal() {
  const sel = $("#loginSelectName");
  if (state.roster.length === 0) {
    sel.innerHTML = `<option value="">(chưa có thành viên nào)</option>`;
  } else {
    sel.innerHTML = state.roster.map((m) => `<option value="${m.id}">${escapeHtml(m.name)} — ${escapeHtml(m.role)}</option>`).join("");
  }
  $("#loginPassword").value = "";
  $("#loginError").style.display = "none";
  $("#loginOverlay").style.display = "flex";
}
function closeLoginModal() { $("#loginOverlay").style.display = "none"; }

async function submitLogin() {
  const memberId = $("#loginSelectName").value;
  const password = $("#loginPassword").value;
  if (!memberId || !password) return;
  try {
    const r = await api("/api/login", "POST", { memberId, password }, { admin: false });
    memberToken = r.token;
    localStorage.setItem("vote_member_token", memberToken);
    currentUser = r.member;
    closeLoginModal();
    flash(`Xin chào, ${r.member.name}`);
    render();
  } catch (e) {
    $("#loginError").textContent = e.message;
    $("#loginError").style.display = "block";
  }
}
async function doLogout() {
  try { await api("/api/logout", "POST", {}, { admin: false }); } catch {}
  memberToken = ""; localStorage.removeItem("vote_member_token"); currentUser = null;
  flash("Đã đăng xuất");
  render();
}

/* ---------------- Mã chủ trì ---------------- */

function openAdminKeyModal() {
  $("#adminKeyError").style.display = "none";
  $("#adminKeyInput").value = "";
  $("#adminKeyOverlay").style.display = "flex";
  setTimeout(() => $("#adminKeyInput").focus(), 50);
}
function closeAdminKeyModal() { $("#adminKeyOverlay").style.display = "none"; }

async function submitAdminKey() {
  const val = $("#adminKeyInput").value.trim();
  if (!val) return;
  const oldKey = adminKey;
  adminKey = val;
  try {
    const r = await api("/api/admin/check", "POST", undefined, { admin: true });
    if (!r.ok) throw new Error("Mã chủ trì không đúng");
    localStorage.setItem("vote_admin_key", adminKey);
    isChair = true;
    localStorage.setItem("vote_is_chair", "1");
    $("#chkChair").checked = true;
    toggleAdminTabVisibility();
    closeAdminKeyModal();
    flash("Đã xác nhận quyền chủ trì");
    render();
  } catch (e) {
    adminKey = oldKey;
    $("#adminKeyError").textContent = e.message;
    $("#adminKeyError").style.display = "block";
  }
}

/* ---------------- Render root ---------------- */

function snapshotForm(root) {
  const snap = {};
  $$("input[id], textarea[id], select[id]", root).forEach((el) => {
    if (el.type === "checkbox" || el.type === "radio") snap[el.id] = { checked: el.checked };
    else if (el.type !== "file") snap[el.id] = { value: el.value };
  });
  const active = document.activeElement;
  const activeId = active && root.contains(active) ? active.id : null;
  let selStart = null, selEnd = null;
  if (activeId && (active.tagName === "INPUT" || active.tagName === "TEXTAREA") && typeof active.selectionStart === "number") {
    selStart = active.selectionStart; selEnd = active.selectionEnd;
  }
  return { snap, activeId, selStart, selEnd };
}

function restoreForm(root, saved) {
  const { snap, activeId, selStart, selEnd } = saved;
  Object.keys(snap).forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (snap[id].checked !== undefined) el.checked = snap[id].checked;
    else if (snap[id].value !== undefined) el.value = snap[id].value;
  });
  if (activeId) {
    const el = document.getElementById(activeId);
    if (el) {
      el.focus();
      if (selStart !== null && typeof el.setSelectionRange === "function") {
        try { el.setSelectionRange(selStart, selEnd); } catch { /* ignore */ }
      }
    }
  }
}

function render() {
  const root = $("#tabContent");
  if (printSessionId) { root.innerHTML = renderPrintView(); bindPrintView(); return; }

  const saved = snapshotForm(root); // giữ lại nội dung đang gõ dở (nếu có) trước khi vẽ lại

  if (tab === "vote") root.innerHTML = renderVoteTab();
  else if (tab === "roster") root.innerHTML = renderRosterTab();
  else if (tab === "history") root.innerHTML = renderHistoryTab();
  else if (tab === "admin") root.innerHTML = renderAdminTab();

  $("#btnUser").textContent = currentUser ? `${currentUser.name} (đăng xuất)` : "Đăng nhập";
  bindTabEvents();
  restoreForm(root, saved); // khôi phục lại đúng nội dung + vị trí con trỏ
}

/* ---------------- Vote tab ---------------- */

function renderVoteTab() {
  const s = state.session;
  if (!s) {
    return emptyState("Chưa có phiên biểu quyết nào đang diễn ra",
      isChair ? 'Vào mục "Chủ trì" để mở một phiên biểu quyết mới.' : "Đồng chí chủ trì / thư ký sẽ mở phiên biểu quyết khi đến nội dung cần trình.");
  }
  const isParticipant = currentUser && s.participants.some((p) => p.id === currentUser.id);

  const votingBadge = s.votingType === "secret"
    ? `<span class="pw-badge no" style="margin-left:8px">🔒 Biểu quyết kín</span>`
    : `<span class="pw-badge yes" style="margin-left:8px">👁 Biểu quyết công khai</span>`;
  let html = `
    <div class="session-card">
      <div class="session-eyebrow">${escapeHtml(s.meetingName || "Phiên họp")}</div>
      <div class="session-title">${escapeHtml(s.title)}${votingBadge}</div>
      <div class="session-meta">Chủ trì: ${escapeHtml(s.chairName || "—")} · Mở lúc ${fmtDateTime(s.createdAt)} · ${s.participants.length} đồng chí tham gia biểu quyết</div>
    </div>
  `;

  if (!currentUser) {
    html += `<div class="notice-bar">Đồng chí chưa đăng nhập. <button class="link-btn" id="lnkPickUser">Đăng nhập ngay</button> để tham gia biểu quyết.</div>`;
  } else if (!isParticipant) {
    html += `<div class="notice-bar">Đồng chí <b>${escapeHtml(currentUser.name)}</b> không có trong danh sách tham gia biểu quyết phiên này. Có thể theo dõi kết quả nhưng không thể bỏ phiếu.</div>`;
  }

  if (s.items.length === 0) {
    html += emptyState("Chưa có nội dung biểu quyết", isChair ? 'Vào mục "Chủ trì" để thêm nội dung trình biểu quyết.' : "Đang chờ chủ trì bổ sung nội dung.");
  }

  s.items.forEach((item, idx) => { html += renderItemCard(item, idx + 1, s.participants, isParticipant ? currentUser : null); });

  if (isChair && s.items.length > 0) {
    html += `<div style="display:flex;justify-content:flex-end;margin-top:18px">
      <button class="danger-btn" id="btnEndSession">🔒 Kết thúc phiên & lưu biên bản</button>
    </div>`;
  }
  return html;
}

function attachmentUrl(att) {
  if (!att) return null;
  const key = adminKey || memberToken;
  return `/files/${encodeURIComponent(att.storedName)}?key=${encodeURIComponent(key)}`;
}

function renderItemCard(item, index, participants, currentUserForVote) {
  const t = tallyOf(item, participants);
  const myVoteObj = currentUserForVote ? (item.myVote || null) : null;
  const myChoice = myVoteObj ? myVoteObj.choice : null;
  const myComment = myVoteObj ? myVoteObj.comment || "" : "";
  const closed = item.status === "closed";

  let voteButtons = "";
  if (currentUserForVote) {
    voteButtons = `<div class="vote-row">` + CHOICES.map((c) => {
      const selected = myChoice === c.id;
      return `<button class="vote-btn ${selected ? c.cls : ""}" data-item="${item.id}" data-choice="${c.id}" ${closed ? "disabled" : ""}>${c.label}</button>`;
    }).join("") + `</div>`;
    voteButtons += `
      <div class="comment-row">
        <input class="input" id="comment-${item.id}" placeholder="Ý kiến của đồng chí (không bắt buộc, VD: cần khắc phục thêm về...)" value="${escapeHtml(myComment)}" ${closed ? "disabled" : ""} maxlength="500" />
        <button class="small-ghost-btn" data-save-comment="${item.id}" ${closed ? "disabled" : ""}>💾 Lưu ý kiến</button>
      </div>`;
  }

  let tallyHtml;
  if (t.hidden) {
    tallyHtml = `
      <div class="tally-wrap">
        <div class="tally-bar">
          ${t.voted ? `<div class="tally-seg" style="width:${pctOf(t.voted, t.total)}%;background:var(--gold)"></div>` : ""}
          ${t.notYet ? `<div class="tally-seg" style="width:${pctOf(t.notYet, t.total)}%;background:var(--line)"></div>` : ""}
        </div>
        <div class="tally-legend">
          <span>🔒 Biểu quyết kín — kết quả chỉ hiển thị cho chủ trì</span>
          <span class="grow">${t.voted}/${t.total} đã biểu quyết</span>
        </div>
      </div>`;
  } else {
    tallyHtml = `
      <div class="tally-wrap">
        <div class="tally-bar">
          ${t.yes ? `<div class="tally-seg" style="width:${pctOf(t.yes, t.total)}%;background:var(--jade)"></div>` : ""}
          ${t.no ? `<div class="tally-seg" style="width:${pctOf(t.no, t.total)}%;background:var(--maroon)"></div>` : ""}
          ${t.abstain ? `<div class="tally-seg" style="width:${pctOf(t.abstain, t.total)}%;background:var(--stone)"></div>` : ""}
          ${t.notYet ? `<div class="tally-seg" style="width:${pctOf(t.notYet, t.total)}%;background:var(--line)"></div>` : ""}
        </div>
        <div class="tally-legend">
          <span style="color:var(--jade)">● Đồng ý ${t.yes}/${t.total} = ${pctOf(t.yes, t.total)}%</span>
          <span style="color:var(--maroon)">● Không đồng ý ${t.no}/${t.total} = ${pctOf(t.no, t.total)}%</span>
          <span style="color:var(--ink-mute)">● Không biểu quyết ${t.abstain}/${t.total} = ${pctOf(t.abstain, t.total)}%</span>
          <span style="color:var(--ink-faint)">○ Chưa biểu quyết ${t.notYet}</span>
          <span class="grow">${t.voted}/${t.total} đã biểu quyết</span>
        </div>
      </div>`;
  }

  const rosterBadges = t.hidden ? "" : participants.map((p) => {
    const v = item.votes[p.id];
    const c = v ? CHOICES.find((x) => x.id === v.choice) : null;
    const comment = v && v.comment ? v.comment : "";
    const colorVar = c ? (c.id === "yes" ? "jade" : c.id === "no" ? "maroon" : "ink-mute") : null;
    return `<span class="vote-badge" style="${c ? `border-color:var(--${colorVar});color:var(--${colorVar})` : ""}" ${comment ? `title="${escapeHtml(comment)}"` : ""}>${escapeHtml(p.name)}${c ? " · " + c.label : " · chưa vote"}${comment ? ` 💬` : ""}</span>`;
  }).join("");

  const commentsList = t.hidden ? "" : participants
    .map((p) => ({ p, v: item.votes[p.id] }))
    .filter((x) => x.v && x.v.comment)
    .map((x) => `<div class="comment-item"><b>${escapeHtml(x.p.name)}:</b> ${escapeHtml(x.v.comment)}</div>`)
    .join("");

  const attachmentsHtml = (item.attachments && item.attachments.length)
    ? `<div class="attachment-list">` + item.attachments.map((att) =>
        `<div class="attachment-box">📎 <a href="${attachmentUrl(att)}" target="_blank" rel="noopener">${escapeHtml(att.name)}</a> <span style="color:var(--ink-faint)">(${Math.round(att.size / 1024)} KB)</span></div>`
      ).join("") + `</div>`
    : "";

  const closeBtn = (!closed) ? `<div style="display:flex;justify-content:flex-end;margin-top:10px">
      <button class="ghost-btn admin-only" data-close-item="${item.id}">🔒 Khóa biểu quyết mục này</button>
    </div>` : "";

  return `
    <div class="item-card">
      <div class="item-head-row">
        <div class="item-index">${String(index).padStart(2, "0")}</div>
        <div style="flex:1">
          <div class="item-title">${escapeHtml(item.title)}</div>
          ${item.note ? `<div class="item-note">${escapeHtml(item.note)}</div>` : ""}
          ${attachmentsHtml}
        </div>
        <div class="item-status ${closed ? "closed" : "open"}">${closed ? "Đã khóa" : "Đang mở"}</div>
      </div>
      ${tallyHtml}
      ${voteButtons}
      ${rosterBadges ? `<div class="vote-roster-wrap">${rosterBadges}</div>` : ""}
      ${commentsList ? `<div class="comments-list">${commentsList}</div>` : ""}
      ${isChair ? closeBtn : ""}
    </div>
  `;
}

/* ---------------- Roster tab ---------------- */

function renderRosterTab() {
  let html = `<div class="section-head">Danh sách Ủy viên BCH / BTV</div>`;
  if (isChair) {
    html += `
      <div class="backup-box">
        <div>
          <div style="font-weight:700;font-size:13px">💾 Sao lưu / khôi phục danh sách</div>
          <div class="file-hint" style="margin-top:2px">Vì máy chủ miễn phí có thể tự xóa dữ liệu khi không ai dùng lâu, hãy <b>Xuất danh sách</b> để lưu 1 bản trên máy sau mỗi lần thêm/sửa thành viên. Nếu vào app thấy danh sách trống bất thường, dùng <b>Nhập danh sách</b> để khôi phục lại ngay, không cần đặt lại mật khẩu.</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="ghost-btn" id="btnExportRoster">⬇️ Xuất danh sách</button>
          <button class="ghost-btn" id="btnImportRosterTrigger">⬆️ Nhập danh sách</button>
          <input type="file" id="inpImportRoster" accept=".json" style="display:none" />
        </div>
      </div>
      <div class="inline-form">
        <input class="input" id="inpName" placeholder="Họ và tên" style="flex:1 1 160px" />
        <input class="input" id="inpRole" placeholder="Chức vụ" style="flex:1 1 140px" />
        <input class="input" id="inpPassword" type="text" placeholder="Mật khẩu (tối thiểu 4 ký tự)" style="flex:1 1 160px" />
        <button class="primary-btn" id="btnAddMember">➕ Thêm</button>
      </div>
      <div class="file-hint" style="margin:-10px 0 14px">Chủ trì đặt mật khẩu cho từng đồng chí rồi báo trực tiếp (Zalo/gặp mặt) — không gửi qua kênh công khai.</div>
    `;
  }
  if (state.roster.length === 0) {
    html += emptyState("Chưa có thành viên nào", isChair ? "Thêm ủy viên vào danh sách phía trên." : "Chờ chủ trì bổ sung danh sách.");
  } else {
    html += `<div class="roster-grid">` + state.roster.map((m) => `
      <div class="roster-card">
        <div class="roster-card-col">
          <div style="font-weight:700;color:var(--ink)">${escapeHtml(m.name)}</div>
          <div style="font-size:12.5px;color:var(--ink-mute)">${escapeHtml(m.role)}</div>
          <span class="pw-badge ${m.hasPassword ? "yes" : "no"}">${m.hasPassword ? "Đã có mật khẩu" : "Chưa có mật khẩu"}</span>
          ${isChair ? `<button class="small-ghost-btn" data-reset-pw="${m.id}">Đặt lại mật khẩu</button>` : ""}
        </div>
        ${isChair ? `<button class="icon-btn-muted" data-remove-member="${m.id}">🗑</button>` : ""}
      </div>
    `).join("") + `</div>`;
  }
  return html;
}

/* ---------------- History tab ---------------- */

function renderHistoryTab() {
  if (state.archive.length === 0) return emptyState("Chưa có phiên họp nào trong lịch sử", "Các phiên biểu quyết đã kết thúc sẽ lưu tại đây.");
  return state.archive.map((s) => `
    <div class="history-card">
      <div style="flex:1">
        <div class="session-eyebrow">${escapeHtml(s.meetingName || "Phiên họp")}</div>
        <div style="font-family:var(--font-display);font-size:16.5px;color:var(--ink)">${escapeHtml(s.title)}</div>
        <div class="session-meta">${fmtDateTime(s.createdAt)} → ${s.closedAt ? fmtDateTime(s.closedAt) : "—"} · ${s.items.length} nội dung · ${s.participants.length} thành viên</div>
      </div>
      <button class="ghost-btn" data-print="${s.id}">🖨 Xem / in biên bản</button>
    </div>
  `).join("");
}

/* ---------------- Admin tab ---------------- */

function renderAdminTab() {
  if (!isChair) return "";
  const s = state.session;
  if (s) {
    return `
      <div class="section-head">Thêm nội dung trình biểu quyết</div>
      <div class="session-meta">Phiên đang mở: ${escapeHtml(s.title)}</div>
      <div class="inline-form" style="align-items:flex-start;margin-top:12px;flex-direction:column">
        <input class="input" id="inpItemTitle" placeholder="VD: Kết nạp đảng viên Nguyễn Văn A" />
        <input class="input" id="inpItemNote" placeholder="Ghi chú thêm (không bắt buộc)" />
        <div class="file-input-wrap">
          <input type="file" id="inpItemFile" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.xls,.xlsx" multiple />
          <div class="file-hint">Đính kèm tài liệu liên quan (đơn, lý lịch, biên bản chi bộ...) — chọn thoải mái nhiều file cùng lúc (giữ Ctrl khi chọn), mỗi file tối đa ${MAX_FILE_MB}MB, tối đa 10 file, không bắt buộc.</div>
        </div>
        <button class="primary-btn" id="btnAddItem">➕ Thêm nội dung</button>
      </div>
      <div style="margin-top:18px;font-size:13px;color:var(--ink-mute)">
        Để mở phiên biểu quyết mới, hãy vào mục "Biểu quyết" và kết thúc phiên hiện tại trước.
      </div>
    `;
  }
  return `
    <div class="section-head">Mở phiên biểu quyết mới</div>
    <div class="form-col">
      <div class="form-label">Tên cuộc họp</div>
      <input class="input" id="inpMeetingName" placeholder="VD: Họp Ban Thường vụ tháng 7/2026" />
      <div class="form-label">Nội dung trình biểu quyết (tiêu đề phiên)</div>
      <input class="input" id="inpTitle" placeholder="VD: Xét kết nạp đảng viên mới" />
      <div class="form-label">Chủ trì</div>
      <input class="input" id="inpChairName" placeholder="Họ tên đồng chí chủ trì" />
      <div class="form-label">Hình thức biểu quyết</div>
      <div style="display:flex;gap:16px;font-size:13px;padding:4px 0">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input type="radio" id="rdVotePublic" name="votingType" value="public" checked /> Công khai (ai cũng thấy ai chọn gì)
        </label>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input type="radio" id="rdVoteSecret" name="votingType" value="secret" /> Kín (chỉ chủ trì thấy tỷ lệ/kết quả)
        </label>
      </div>
      <div class="form-label">Thành viên tham gia biểu quyết</div>
      ${state.roster.length === 0
        ? `<div style="font-size:13px;color:var(--ink-mute)">Chưa có danh sách thành viên — vào mục "Thành viên" để thêm trước.</div>`
        : `<div class="roster-grid">` + state.roster.map((m) => `
            <label class="roster-card" style="cursor:pointer">
              <input type="checkbox" id="chkp-${m.id}" class="chk-participant" value="${m.id}" style="margin-right:8px" />
              <div><div style="font-weight:700">${escapeHtml(m.name)}</div><div style="font-size:12.5px;color:var(--ink-mute)">${escapeHtml(m.role)}</div></div>
            </label>
          `).join("") + `</div>`
      }
      <button class="primary-btn" id="btnCreateSession" style="margin-top:16px;align-self:flex-start">Mở phiên biểu quyết</button>
    </div>
  `;
}

/* ---------------- Print view ---------------- */

function bienBanItemsHtml(s) {
  const items = s.items.map((it) => ({ ...it, t: tallyOf(it, s.participants) }));
  return items.map((it, idx) => `
    <div class="print-item">
      <div style="font-weight:700">${idx + 1}. ${escapeHtml(it.title)}</div>
      ${it.note ? `<div style="font-size:12.5px;color:#6B6355">${escapeHtml(it.note)}</div>` : ""}
      ${it.attachments && it.attachments.length ? `<div style="font-size:12px;color:#6B6355">📎 Tài liệu đính kèm: ${it.attachments.map((a) => escapeHtml(a.name)).join(", ")}</div>` : ""}
      ${it.t.hidden ? `
        <div style="font-size:12.5px;color:#6B6355;margin-top:6px">
          🔒 Biểu quyết kín — kết quả chi tiết chỉ hiển thị cho chủ trì (đăng nhập bằng mã chủ trì để xem đầy đủ). Đã có ${it.t.voted}/${it.t.total} đồng chí biểu quyết.
        </div>
      ` : `
        <table class="print-table">
          <thead><tr><th>Đồng ý</th><th>Không đồng ý</th><th>Không biểu quyết</th><th>Chưa biểu quyết</th></tr></thead>
          <tbody><tr><td>${it.t.yes}</td><td>${it.t.no}</td><td>${it.t.abstain}</td><td>${it.t.notYet}</td></tr></tbody>
        </table>
        <div class="result-summary">
          ✅ Kết quả: ${it.t.yes}/${it.t.total} đồng ý = ${pctOf(it.t.yes, it.t.total)}%
          &nbsp;·&nbsp; ${it.t.no}/${it.t.total} không đồng ý = ${pctOf(it.t.no, it.t.total)}%
          &nbsp;·&nbsp; ${it.t.abstain}/${it.t.total} không biểu quyết = ${pctOf(it.t.abstain, it.t.total)}%
        </div>
        <div style="font-size:12.5px;margin-top:6px">
          Chi tiết: ${s.participants.map((p) => {
            const v = it.votes[p.id];
            const c = v ? CHOICES.find((x) => x.id === v.choice) : null;
            return `${escapeHtml(p.name)} (${c ? c.label : "chưa biểu quyết"})`;
          }).join("; ")}
        </div>
        ${s.participants.some((p) => it.votes[p.id] && it.votes[p.id].comment) ? `
          <div style="margin-top:6px">
            <div style="font-size:12px;font-weight:700;color:#6B6355">Ý kiến:</div>
            ${s.participants.filter((p) => it.votes[p.id] && it.votes[p.id].comment).map((p) => `
              <div style="font-size:12.5px;margin-top:2px">• <b>${escapeHtml(p.name)}:</b> ${escapeHtml(it.votes[p.id].comment)}</div>
            `).join("")}
          </div>
        ` : ""}
      `}
    </div>
  `).join("");
}

function bienBanHeaderHtml(s) {
  return `
    <div class="print-head">
      <div style="font-weight:700">ĐẢNG CỘNG SẢN VIỆT NAM</div>
      <div style="font-size:12.5px;color:#6B6355;margin-top:2px">${escapeHtml(s.meetingName || "Phiên họp")}</div>
    </div>
    <div class="print-title">BIÊN BẢN KẾT QUẢ BIỂU QUYẾT</div>
    <div class="print-meta-row">
      <div>Nội dung: <b>${escapeHtml(s.title)}</b></div>
      <div>Chủ trì: <b>${escapeHtml(s.chairName || "—")}</b></div>
      <div>Thời gian: ${fmtDateTime(s.createdAt)} — ${s.closedAt ? fmtDateTime(s.closedAt) : "—"}</div>
      <div>Số thành viên tham gia biểu quyết: <b>${s.participants.length}</b></div>
    </div>
  `;
}

function renderPrintView() {
  const s = state.archive.find((x) => x.id === printSessionId);
  if (!s) return emptyState("Không tìm thấy biên bản", "");
  return `
    <div class="print-outer">
      <div class="print-toolbar no-print">
        <button class="ghost-btn" id="btnBackFromPrint">← Quay lại</button>
        <div style="display:flex;gap:8px">
          <button class="download-btn" id="btnDownloadResult">⬇️ Tải file Word (.docx)</button>
          <button class="primary-btn" id="btnDoPrint">🖨 In biên bản</button>
        </div>
      </div>
      <div class="print-paper">
        ${bienBanHeaderHtml(s)}
        ${bienBanItemsHtml(s)}
        <div class="print-sign-row">
          <div><div style="font-weight:700">THƯ KÝ</div><div style="margin-top:48px">&nbsp;</div></div>
          <div><div style="font-weight:700">CHỦ TRÌ</div><div style="margin-top:6px;font-size:12px;color:var(--ink-mute)">${escapeHtml(s.chairName || "")}</div></div>
        </div>
        <div style="text-align:center;font-size:11px;color:var(--ink-faint);margin-top:24px">Phát triển bởi Ban Xây dựng Đảng xã Châu Quế · Hỗ trợ kỹ thuật: Đào Văn Duy - 0354.092.092</div>
      </div>
    </div>
  `;
}

function docxDownloadUrl(sessionId) {
  const key = adminKey || memberToken;
  return `/api/archive/${encodeURIComponent(sessionId)}/docx?key=${encodeURIComponent(key)}`;
}

function bindPrintView() {
  $("#btnBackFromPrint")?.addEventListener("click", () => { printSessionId = null; render(); });
  $("#btnDoPrint")?.addEventListener("click", () => window.print());
  $("#btnDownloadResult")?.addEventListener("click", () => {
    if (printSessionId) window.location.href = docxDownloadUrl(printSessionId);
  });
}

/* ---------------- Shared UI ---------------- */

function emptyState(title, desc) {
  return `<div class="empty-state"><div class="empty-icon-wrap">📋</div><div class="empty-title">${escapeHtml(title)}</div><div class="empty-desc">${escapeHtml(desc)}</div></div>`;
}

/* ---------------- Event binding ---------------- */

function bindTabEvents() {
  $("#lnkPickUser")?.addEventListener("click", openLoginModal);

  $$(".vote-btn").forEach((btn) => btn.addEventListener("click", async () => {
    if (!currentUser) return openLoginModal();
    const commentInput = $(`#comment-${btn.dataset.item}`);
    const comment = commentInput ? commentInput.value : "";
    try { const r = await api("/api/session/vote", "POST", { itemId: btn.dataset.item, choice: btn.dataset.choice, comment }, { admin: false }); applyState(r); }
    catch (e) { showError(e.message); }
  }));

  $$("[data-save-comment]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!currentUser) return openLoginModal();
    const itemId = btn.dataset.saveComment;
    const commentInput = $(`#comment-${itemId}`);
    const comment = commentInput ? commentInput.value : "";
    const item = findItemById(itemId);
    const myChoice = item && item.myVote ? item.myVote.choice : null;
    if (!myChoice) { showError("Đồng chí cần chọn Đồng ý / Không đồng ý / Không biểu quyết trước khi ghi ý kiến"); return; }
    try { const r = await api("/api/session/vote", "POST", { itemId, choice: myChoice, comment }, { admin: false }); applyState(r); flash("Đã lưu ý kiến"); }
    catch (e) { showError(e.message); }
  }));

  $$("[data-close-item]").forEach((btn) => btn.addEventListener("click", async () => {
    try { const r = await api(`/api/session/items/${btn.dataset.closeItem}/close`, "POST"); applyState(r); }
    catch (e) { showError(e.message); }
  }));

  $("#btnEndSession")?.addEventListener("click", async () => {
    if (!confirm("Kết thúc phiên họp và lưu biên bản?")) return;
    try { const r = await api("/api/session/end", "POST"); applyState(r); flash("Đã lưu biên bản phiên họp vào lịch sử"); setTab("history"); }
    catch (e) { showError(e.message); }
  });

  $("#btnExportRoster")?.addEventListener("click", async () => {
    try {
      const r = await api("/api/roster/export", "GET");
      const blob = new Blob([JSON.stringify(r, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `danh-sach-thanh-vien-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      flash(`Đã xuất ${r.roster.length} thành viên ra file`);
    } catch (e) { showError(e.message); }
  });

  $("#btnImportRosterTrigger")?.addEventListener("click", () => $("#inpImportRoster")?.click());

  $("#inpImportRoster")?.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const roster = Array.isArray(data) ? data : data.roster;
      if (!Array.isArray(roster)) { showError("File không đúng định dạng danh sách thành viên"); return; }
      if (!confirm(`File này có ${roster.length} thành viên. Việc nhập sẽ THAY THẾ TOÀN BỘ danh sách hiện tại (${state.roster.length} người). Tiếp tục?`)) { e.target.value = ""; return; }
      const r = await api("/api/roster/import", "POST", { roster });
      applyState(r);
      flash(`Đã khôi phục ${roster.length} thành viên`);
    } catch (err) { showError("Không đọc được file: " + err.message); }
    e.target.value = "";
  });

  $("#btnAddMember")?.addEventListener("click", async () => {
    const name = $("#inpName").value, role = $("#inpRole").value, password = $("#inpPassword").value;
    if (!name.trim() || password.length < 4) { showError("Cần nhập họ tên và mật khẩu tối thiểu 4 ký tự"); return; }
    try {
      const r = await api("/api/roster", "POST", { name, role, password });
      applyState(r);
      flash("Đã thêm thành viên");
    } catch (e) { showError(e.message); }
  });
  $$("[data-remove-member]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!confirm("Xóa thành viên này khỏi danh sách?")) return;
    try { const r = await api(`/api/roster/${btn.dataset.removeMember}`, "DELETE"); applyState(r); }
    catch (e) { showError(e.message); }
  }));
  $$("[data-reset-pw]").forEach((btn) => btn.addEventListener("click", async () => {
    const newPw = prompt("Nhập mật khẩu mới cho thành viên này (tối thiểu 4 ký tự):");
    if (!newPw) return;
    if (newPw.length < 4) { showError("Mật khẩu cần tối thiểu 4 ký tự"); return; }
    try { const r = await api(`/api/roster/${btn.dataset.resetPw}/reset-password`, "POST", { newPassword: newPw }); applyState(r); flash("Đã đặt lại mật khẩu"); }
    catch (e) { showError(e.message); }
  }));

  $$("[data-print]").forEach((btn) => btn.addEventListener("click", () => { printSessionId = btn.dataset.print; render(); }));

  $("#btnAddItem")?.addEventListener("click", async () => {
    const title = $("#inpItemTitle").value, note = $("#inpItemNote").value;
    const fileInput = $("#inpItemFile");
    if (!title.trim()) return;
    const files = fileInput && fileInput.files ? Array.from(fileInput.files) : [];
    if (files.length > 10) { showError("Chỉ được đính kèm tối đa 10 file mỗi lần"); return; }
    const attachments = [];
    for (const file of files) {
      if (file.size > MAX_FILE_MB * 1024 * 1024) { showError(`File "${file.name}" quá lớn, tối đa ${MAX_FILE_MB}MB/file`); return; }
      try {
        const dataBase64 = await fileToBase64(file);
        attachments.push({ name: file.name, mime: file.type, dataBase64 });
      } catch (e) { showError(e.message); return; }
    }
    try {
      const r = await api("/api/session/items", "POST", { title, note, attachments });
      applyState(r);
      flash(attachments.length ? `Đã thêm nội dung và đính kèm ${attachments.length} tài liệu` : "Đã thêm nội dung");
    } catch (e) { showError(e.message); }
  });

  $("#btnCreateSession")?.addEventListener("click", async () => {
    const title = $("#inpTitle").value;
    const meetingName = $("#inpMeetingName").value;
    const chairName = $("#inpChairName").value;
    const votingType = ($("input[name=votingType]:checked") || {}).value || "public";
    const participantIds = $$(".chk-participant:checked").map((c) => c.value);
    if (!title.trim() || participantIds.length === 0) return;
    try {
      const r = await api("/api/session", "POST", { title, meetingName, chairName, votingType, participantIds });
      applyState(r);
      flash("Đã mở phiên biểu quyết");
      setTab("vote");
    } catch (e) { showError(e.message); }
  });
}

init();
