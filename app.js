(() => {
  "use strict";

  const STORAGE_KEY = "lor_dore_finance_tracker_v1";
  const AUTH_KEY = "lor_dore_auth_v2";
  const SESSION_KEY = "lor_dore_session_active";
  const THEME_KEY = "lor_dore_theme_v1";

  const DEFAULT_USERNAME = "admin";
  const DEFAULT_PASSWORD = "Mahadev!@#2026";

  const SUPABASE_URL = "https://wauadidgsuixgppdhoch.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_zmtI7l_q20N0r0NxrkUssg_1fKgcZVZ";
  const supabaseClient =
    window.supabase && typeof window.supabase.createClient === "function"
      ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
      : null;
  let realtimeChannel = null;
  let isSyncing = false;

  const PAGE_META = {
    dashboard: {
      title: "Dashboard",
      subtitle: "Overview of L’OR DORÉ capital, partner contributions, and expenses"
    },
    contributions: {
      title: "Contributions",
      subtitle: "Manage partner targets and record capital received"
    },
    expenses: {
      title: "Expenses",
      subtitle: "Record and review business expenses (Date, Expense, Amount)"
    },
    settings: {
      title: "Backup & Settings",
      subtitle: "Export/import backups, download CSV sheets, and manage login credentials"
    }
  };

  function createSeedState() {
    return {
      version: 1,
      partners: [
        { id: "p-aayush", name: "Aayush", target: 100000 },
        { id: "p-prince", name: "Prince", target: 100000 },
        { id: "p-ursh", name: "Ursh", target: 100000 },
        { id: "p-vansh", name: "Vansh", target: 100000 }
      ],
      contributions: [
        { id: "c-1", partnerId: "p-aayush", amount: 50000, date: "", note: "Initial Excel entry" },
        { id: "c-2", partnerId: "p-prince", amount: 5000, date: "", note: "Initial Excel entry" },
        { id: "c-3", partnerId: "p-ursh", amount: 20000, date: "", note: "Initial Excel entry" },
        { id: "c-4", partnerId: "p-vansh", amount: 20000, date: "", note: "Initial Excel entry" }
      ],
      expenses: [
        { id: "e-1", date: "2026-12-08", expense: "Cart advance", amount: 60000, note: "" },
        { id: "e-2", date: "2026-12-11", expense: "Logo design", amount: 5000, note: "" },
        { id: "e-3", date: "2026-12-20", expense: "Froster", amount: 500, note: "" },
        { id: "e-4", date: "2026-12-10", expense: "Sample fries", amount: 1580, note: "" },
        { id: "e-5", date: "2026-12-08", expense: "Sample sauces", amount: 3142, note: "" },
        { id: "e-6", date: "2026-12-13", expense: "Vessels from Mr Chef", amount: 1020, note: "" },
        { id: "e-7", date: "2026-12-20", expense: "Packet clips", amount: 354, note: "" },
        { id: "e-8", date: "2026-12-21", expense: "Billing machine", amount: 2088, note: "" }
      ],
      lastBackupAt: null
    };
  }

  const OPENING_TARGET_MS = new Date("2027-01-07T00:00:00+05:30").getTime();
  let state = loadState();
  let currentTab = "dashboard";
  let confirmCallback = null;
  let countdownRafId = null;

  const inrFormatter = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  });

  function formatINR(value) {
    const num = Number(value) || 0;
    const formatted = inrFormatter.format(num);
    return formatted.endsWith(".00") ? formatted.slice(0, -3) : formatted;
  }

  function formatDateDisplay(isoDate) {
    if (!isoDate) return "—";
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
    if (!match) return isoDate;
    return `${match[3]}/${match[2]}/${match[1]}`;
  }

  function todayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function makeId(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return `${prefix}-${window.crypto.randomUUID().slice(0, 8)}`;
    }
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async function hashPassword(plainText) {
    if (window.crypto && window.crypto.subtle) {
      const data = new TextEncoder().encode(`lor-dore:${plainText}`);
      const buf = await window.crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    // Lightweight fallback for environments without Web Crypto subtle (e.g. insecure context)
    let h = 2166136261;
    const s = `lor-dore:${plainText}`;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `fnv-${(h >>> 0).toString(16)}`;
  }

  async function loadAuth() {
    try {
      const raw = localStorage.getItem(AUTH_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.username === "string" && typeof parsed.passwordHash === "string") {
          return parsed;
        }
      }
    } catch (_err) {
      // Ignore corrupt auth entry and re-seed default
    }
    const defaultAuth = {
      username: DEFAULT_USERNAME,
      passwordHash: await hashPassword(DEFAULT_PASSWORD)
    };
    localStorage.setItem(AUTH_KEY, JSON.stringify(defaultAuth));
    return defaultAuth;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isValidState(parsed)) return parsed;
      }
    } catch (_err) {
      // Fallback to seed data
    }
    const seed = createSeedState();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
    return seed;
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function isValidState(obj) {
    if (!obj || typeof obj !== "object") return false;
    if (!Array.isArray(obj.partners) || !Array.isArray(obj.contributions) || !Array.isArray(obj.expenses)) {
      return false;
    }
    const partnersOk = obj.partners.every(
      (p) => p && typeof p.id === "string" && typeof p.name === "string" && Number.isFinite(Number(p.target))
    );
    const contribOk = obj.contributions.every(
      (c) => c && typeof c.id === "string" && typeof c.partnerId === "string" && Number.isFinite(Number(c.amount))
    );
    const expensesOk = obj.expenses.every(
      (e) =>
        e &&
        typeof e.id === "string" &&
        typeof e.date === "string" &&
        typeof e.expense === "string" &&
        Number.isFinite(Number(e.amount))
    );
    return partnersOk && contribOk && expensesOk;
  }

  function escapeCsvCell(value) {
    const str = String(value ?? "");
    if (/[",\n\r]/.test(str)) {
      return `"${str.replaceAll('"', '""')}"`;
    }
    return str;
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function showToast(message, isError = false) {
    const container = document.getElementById("toast-container");
    const el = document.createElement("div");
    el.className = `toast${isError ? " is-error" : ""}`;
    el.textContent = message;
    container.appendChild(el);
    window.setTimeout(() => {
      el.remove();
    }, 3200);
  }

  function getPartnerName(partnerId) {
    const partner = state.partners.find((p) => p.id === partnerId);
    return partner ? partner.name : "Unknown";
  }

  function computeSummary() {
    const plannedCapital = state.partners.reduce((sum, p) => sum + Number(p.target || 0), 0);
    const receivedByPartner = new Map();
    for (const p of state.partners) receivedByPartner.set(p.id, 0);
    let totalReceived = 0;
    for (const c of state.contributions) {
      const amt = Number(c.amount || 0);
      totalReceived += amt;
      receivedByPartner.set(c.partnerId, (receivedByPartner.get(c.partnerId) || 0) + amt);
    }
    const totalExpenses = state.expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const availableBalance = totalReceived - totalExpenses;
    const pendingCapital = Math.max(0, plannedCapital - totalReceived);

    const partnerRows = state.partners.map((p) => {
      const target = Number(p.target || 0);
      const received = receivedByPartner.get(p.id) || 0;
      const pending = Math.max(0, target - received);
      const pct = target > 0 ? Math.min(100, Math.round((received / target) * 100)) : 0;
      return { ...p, target, received, pending, pct };
    });

    return {
      plannedCapital,
      totalReceived,
      totalExpenses,
      availableBalance,
      pendingCapital,
      partnerRows
    };
  }

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "className") node.className = v;
      else if (k === "textContent") node.textContent = v;
      else if (k.startsWith("data-")) node.setAttribute(k, v);
      else if (k === "type") node.type = v;
      else node.setAttribute(k, v);
    }
    for (const child of children) {
      if (child) node.appendChild(child);
    }
    return node;
  }

  function renderAll() {
    const summary = computeSummary();
    renderDashboard(summary);
    renderPartnersManage(summary);
    renderPartnerSelects();
    renderContributions();
    renderExpenses();
    renderBackupMeta();
  }

  function renderDashboard(summary) {
    document.getElementById("kpi-planned").textContent = formatINR(summary.plannedCapital);
    document.getElementById("kpi-partners-count").textContent =
      `${state.partners.length} partner${state.partners.length === 1 ? "" : "s"}`;
    document.getElementById("kpi-received").textContent = formatINR(summary.totalReceived);
    const receivedPct =
      summary.plannedCapital > 0
        ? Math.min(100, Math.round((summary.totalReceived / summary.plannedCapital) * 100))
        : 0;
    document.getElementById("kpi-received-pct").textContent = `${receivedPct}% of planned`;

    document.getElementById("kpi-expenses").textContent = formatINR(summary.totalExpenses);
    document.getElementById("kpi-expenses-count").textContent =
      `${state.expenses.length} entr${state.expenses.length === 1 ? "y" : "ies"}`;

    document.getElementById("kpi-balance").textContent = formatINR(summary.availableBalance);
    document.getElementById("kpi-pending").textContent = formatINR(summary.pendingCapital);

    document.getElementById("progress-summary-text").textContent =
      `${formatINR(summary.totalReceived)} received of ${formatINR(summary.plannedCapital)} planned`;
    document.getElementById("progress-pct-badge").textContent = `${receivedPct}%`;
    document.getElementById("collection-progress-bar").setAttribute("aria-valuenow", String(receivedPct));
    document.getElementById("collection-progress-fill").style.width = `${receivedPct}%`;

    const spentRatio =
      summary.totalReceived > 0 ? Math.round((summary.totalExpenses / summary.totalReceived) * 100) : 0;
    document.getElementById("spent-ratio-text").textContent = `${spentRatio}%`;
    document.getElementById("uncollected-text").textContent = formatINR(summary.pendingCapital);

    // Partner summary table
    const pBody = document.getElementById("dashboard-partner-tbody");
    pBody.replaceChildren();
    if (summary.partnerRows.length === 0) {
      pBody.appendChild(
        el("tr", {}, [el("td", { colSpan: "4", className: "empty-cell", textContent: "No partners added yet." })])
      );
    } else {
      for (const row of summary.partnerRows) {
        const pendingCell = el("td", { className: "num" });
        if (row.pending === 0) {
          pendingCell.appendChild(el("span", { className: "cleared-badge", textContent: "Paid" }));
        } else {
          pendingCell.appendChild(el("span", { className: "pending-amount", textContent: formatINR(row.pending) }));
        }
        pBody.appendChild(
          el("tr", {}, [
            el("td", { textContent: row.name }),
            el("td", { className: "num", textContent: formatINR(row.target) }),
            el("td", { className: "num", textContent: formatINR(row.received) }),
            pendingCell
          ])
        );
      }
    }

    // Recent expenses (top 6 by date desc)
    const eBody = document.getElementById("dashboard-expenses-tbody");
    eBody.replaceChildren();
    const recent = [...state.expenses]
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
      .slice(0, 6);
    if (recent.length === 0) {
      eBody.appendChild(
        el("tr", {}, [el("td", { colSpan: "3", className: "empty-cell", textContent: "No expenses recorded yet." })])
      );
    } else {
      for (const item of recent) {
        eBody.appendChild(
          el("tr", {}, [
            el("td", { textContent: formatDateDisplay(item.date) }),
            el("td", { textContent: item.expense }),
            el("td", { className: "num", textContent: formatINR(item.amount) })
          ])
        );
      }
    }
  }

  function renderPartnersManage(summary) {
    const tbody = document.getElementById("partners-manage-tbody");
    tbody.replaceChildren();
    if (summary.partnerRows.length === 0) {
      tbody.appendChild(
        el("tr", {}, [el("td", { colSpan: "5", className: "empty-cell", textContent: "No partners yet." })])
      );
    } else {
      for (const row of summary.partnerRows) {
        const editBtn = el("button", { type: "button", className: "row-btn", textContent: "Edit" });
        editBtn.addEventListener("click", () => openPartnerDialog(row));
        const delBtn = el("button", { type: "button", className: "row-btn row-btn-danger", textContent: "Remove" });
        delBtn.addEventListener("click", () => confirmDeletePartner(row));

        tbody.appendChild(
          el("tr", {}, [
            el("td", { textContent: row.name }),
            el("td", { className: "num", textContent: formatINR(row.target) }),
            el("td", { className: "num", textContent: formatINR(row.received) }),
            el("td", {
              className: `num${row.pending > 0 ? " pending-amount" : ""}`,
              textContent: formatINR(row.pending)
            }),
            el("td", { className: "actions-col" }, [el("div", { className: "row-actions" }, [editBtn, delBtn])])
          ])
        );
      }
    }
    document.getElementById("partners-total-target").textContent = formatINR(summary.plannedCapital);
    document.getElementById("partners-total-received").textContent = formatINR(summary.totalReceived);
    document.getElementById("partners-total-pending").textContent = formatINR(summary.pendingCapital);
  }

  function renderPartnerSelects() {
    const filterSel = document.getElementById("contrib-partner-filter");
    const prevFilter = filterSel.value;
    filterSel.replaceChildren(el("option", { value: "", textContent: "All partners" }));
    for (const p of state.partners) {
      filterSel.appendChild(el("option", { value: p.id, textContent: p.name }));
    }
    if (state.partners.some((p) => p.id === prevFilter)) filterSel.value = prevFilter;

    const modalSel = document.getElementById("contrib-partner");
    const prevModal = modalSel.value;
    modalSel.replaceChildren();
    for (const p of state.partners) {
      modalSel.appendChild(el("option", { value: p.id, textContent: p.name }));
    }
    if (state.partners.some((p) => p.id === prevModal)) modalSel.value = prevModal;
  }

  function getFilteredContributions() {
    const query = document.getElementById("contrib-search").value.trim().toLowerCase();
    const partnerFilter = document.getElementById("contrib-partner-filter").value;
    return state.contributions.filter((c) => {
      if (partnerFilter && c.partnerId !== partnerFilter) return false;
      if (query) {
        const hay = `${getPartnerName(c.partnerId)} ${c.note || ""} ${c.date || ""}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  function renderContributions() {
    const list = getFilteredContributions();
    const tbody = document.getElementById("contributions-tbody");
    tbody.replaceChildren();
    if (list.length === 0) {
      tbody.appendChild(
        el("tr", {}, [el("td", { colSpan: "5", className: "empty-cell", textContent: "No matching contribution entries." })])
      );
    } else {
      for (const c of list) {
        const editBtn = el("button", { type: "button", className: "row-btn", textContent: "Edit" });
        editBtn.addEventListener("click", () => openContributionDialog(c));
        const delBtn = el("button", { type: "button", className: "row-btn row-btn-danger", textContent: "Remove" });
        delBtn.addEventListener("click", () => confirmDeleteContribution(c));

        tbody.appendChild(
          el("tr", {}, [
            el("td", { textContent: getPartnerName(c.partnerId) }),
            el("td", { className: "num", textContent: formatINR(c.amount) }),
            el("td", { textContent: formatDateDisplay(c.date) }),
            el("td", { textContent: c.note || "—" }),
            el("td", { className: "actions-col" }, [el("div", { className: "row-actions" }, [editBtn, delBtn])])
          ])
        );
      }
    }
    const filteredTotal = list.reduce((sum, c) => sum + Number(c.amount || 0), 0);
    document.getElementById("contributions-filtered-total").textContent = formatINR(filteredTotal);
  }

  function getFilteredExpenses() {
    const query = document.getElementById("expense-search").value.trim().toLowerCase();
    const sortMode = document.getElementById("expense-sort").value;
    const filtered = state.expenses.filter((e) => {
      if (!query) return true;
      const hay = `${e.expense} ${e.note || ""} ${formatDateDisplay(e.date)}`.toLowerCase();
      return hay.includes(query);
    });
    filtered.sort((a, b) => {
      if (sortMode === "date-asc") return (a.date || "").localeCompare(b.date || "");
      if (sortMode === "amount-desc") return Number(b.amount) - Number(a.amount);
      if (sortMode === "amount-asc") return Number(a.amount) - Number(b.amount);
      return (b.date || "").localeCompare(a.date || "");
    });
    return filtered;
  }

  function renderExpenses() {
    const list = getFilteredExpenses();
    const tbody = document.getElementById("expenses-tbody");
    tbody.replaceChildren();
    if (list.length === 0) {
      tbody.appendChild(
        el("tr", {}, [el("td", { colSpan: "5", className: "empty-cell", textContent: "No matching expense entries." })])
      );
    } else {
      for (const item of list) {
        const editBtn = el("button", { type: "button", className: "row-btn", textContent: "Edit" });
        editBtn.addEventListener("click", () => openExpenseDialog(item));
        const delBtn = el("button", { type: "button", className: "row-btn row-btn-danger", textContent: "Remove" });
        delBtn.addEventListener("click", () => confirmDeleteExpense(item));

        tbody.appendChild(
          el("tr", {}, [
            el("td", { textContent: formatDateDisplay(item.date) }),
            el("td", { textContent: item.expense }),
            el("td", { className: "num", textContent: formatINR(item.amount) }),
            el("td", { textContent: item.note || "—" }),
            el("td", { className: "actions-col" }, [el("div", { className: "row-actions" }, [editBtn, delBtn])])
          ])
        );
      }
    }
    const filteredTotal = list.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    document.getElementById("expenses-filtered-total").textContent = formatINR(filteredTotal);
  }

  function renderBackupMeta() {
    const label = document.getElementById("last-backup-label");
    if (state.lastBackupAt) {
      label.textContent = `Last JSON backup: ${new Date(state.lastBackupAt).toLocaleString("en-IN")}`;
    } else {
      label.textContent = "Last JSON backup: Not exported yet.";
    }
  }

  function openDrawer() {
    document.getElementById("sidebar-drawer").classList.add("is-open");
    document.getElementById("sidebar-backdrop").hidden = false;
    document.getElementById("menu-toggle-btn").setAttribute("aria-expanded", "true");
  }

  function closeDrawer() {
    document.getElementById("sidebar-drawer").classList.remove("is-open");
    document.getElementById("sidebar-backdrop").hidden = true;
    document.getElementById("menu-toggle-btn").setAttribute("aria-expanded", "false");
  }

  function switchTab(tab) {
    if (!PAGE_META[tab]) return;
    currentTab = tab;
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    });
    document.querySelectorAll(".view").forEach((view) => {
      const isTarget = view.id === `view-${tab}`;
      view.classList.toggle("active", isTarget);
      view.hidden = !isTarget;
    });
    document.getElementById("page-title").textContent = PAGE_META[tab].title;
    document.getElementById("page-subtitle").textContent = PAGE_META[tab].subtitle;
    closeDrawer();
  }

  // Dialog helpers
  function openContributionDialog(existing = null) {
    if (state.partners.length === 0) {
      showToast("Add a partner first before recording a contribution.", true);
      return;
    }
    document.getElementById("contribution-dialog-title").textContent = existing
      ? "Edit Contribution"
      : "Add Contribution";
    document.getElementById("contrib-id").value = existing ? existing.id : "";
    document.getElementById("contrib-partner").value = existing ? existing.partnerId : state.partners[0].id;
    document.getElementById("contrib-amount").value = existing ? String(existing.amount) : "";
    document.getElementById("contrib-date").value = existing ? existing.date || "" : todayISO();
    document.getElementById("contrib-note").value = existing ? existing.note || "" : "";
    document.getElementById("contribution-dialog").showModal();
  }

  function openExpenseDialog(existing = null) {
    document.getElementById("expense-dialog-title").textContent = existing ? "Edit Expense" : "Add Expense";
    document.getElementById("expense-id").value = existing ? existing.id : "";
    document.getElementById("expense-date").value = existing ? existing.date : todayISO();
    document.getElementById("expense-title").value = existing ? existing.expense : "";
    document.getElementById("expense-amount").value = existing ? String(existing.amount) : "";
    document.getElementById("expense-note").value = existing ? existing.note || "" : "";
    document.getElementById("expense-dialog").showModal();
  }

  function openPartnerDialog(existing = null) {
    document.getElementById("partner-dialog-title").textContent = existing ? "Edit Partner" : "Add Partner";
    document.getElementById("partner-id").value = existing ? existing.id : "";
    document.getElementById("partner-name").value = existing ? existing.name : "";
    document.getElementById("partner-target").value = existing ? String(existing.target) : "100000";
    document.getElementById("partner-dialog").showModal();
  }

  function openConfirm(title, message, okLabel, onConfirm) {
    document.getElementById("confirm-title").textContent = title;
    document.getElementById("confirm-message").textContent = message;
    document.getElementById("confirm-ok-btn").textContent = okLabel;
    confirmCallback = onConfirm;
    document.getElementById("confirm-dialog").showModal();
  }

  function setSyncStatus(mode, label) {
    const dotIds = ["sync-status-dot", "settings-sync-dot"];
    for (const id of dotIds) {
      const dot = document.getElementById(id);
      if (!dot) continue;
      dot.classList.remove("is-syncing", "is-offline");
      if (mode === "syncing") dot.classList.add("is-syncing");
      else if (mode === "offline") dot.classList.add("is-offline");
    }
    const sideText = document.getElementById("sync-status-text");
    if (sideText) sideText.textContent = label;
    const settingsText = document.getElementById("settings-sync-text");
    if (settingsText) settingsText.textContent = label;
  }

  function mapPartnerFromDb(row) {
    return { id: String(row.id), name: String(row.name), target: Number(row.target) || 0 };
  }

  function mapContributionFromDb(row) {
    return {
      id: String(row.id),
      partnerId: String(row.partner_id),
      amount: Number(row.amount) || 0,
      date: row.date ? String(row.date) : "",
      note: row.note ? String(row.note) : ""
    };
  }

  function mapExpenseFromDb(row) {
    return {
      id: String(row.id),
      date: String(row.date || ""),
      expense: String(row.expense || ""),
      amount: Number(row.amount) || 0,
      note: row.note ? String(row.note) : ""
    };
  }

  async function pullFromCloud(notify = false) {
    if (!supabaseClient) {
      setSyncStatus("offline", "Offline (local only)");
      return false;
    }
    if (isSyncing) return false;
    isSyncing = true;
    setSyncStatus("syncing", "Syncing…");
    try {
      const [pRes, cRes, eRes] = await Promise.all([
        supabaseClient.from("partners").select("id,name,target").order("id", { ascending: true }),
        supabaseClient.from("contributions").select("id,partner_id,amount,date,note").order("id", { ascending: true }),
        supabaseClient.from("expenses").select("id,date,expense,amount,note").order("date", { ascending: false })
      ]);
      if (pRes.error) throw pRes.error;
      if (cRes.error) throw cRes.error;
      if (eRes.error) throw eRes.error;

      state = {
        version: 1,
        partners: (pRes.data || []).map(mapPartnerFromDb),
        contributions: (cRes.data || []).map(mapContributionFromDb),
        expenses: (eRes.data || []).map(mapExpenseFromDb),
        lastBackupAt: state.lastBackupAt || null
      };
      saveState();
      renderAll();
      setSyncStatus("synced", "Cloud synced");
      if (notify) showToast("Synced with Supabase cloud.");
      return true;
    } catch (err) {
      console.error("Supabase pull failed:", err);
      setSyncStatus("offline", "Offline (showing local copy)");
      if (notify) showToast("Could not reach cloud. Showing local data.", true);
      return false;
    } finally {
      isSyncing = false;
    }
  }

  async function pushFullStateToCloud(targetState) {
    if (!supabaseClient) return false;
    setSyncStatus("syncing", "Uploading…");
    try {
      if (targetState.partners.length > 0) {
        const pRows = targetState.partners.map((p) => ({
          id: p.id,
          name: p.name,
          target: Number(p.target) || 0,
          updated_at: new Date().toISOString()
        }));
        const { error: pErr } = await supabaseClient.from("partners").upsert(pRows, { onConflict: "id" });
        if (pErr) throw pErr;
      }
      if (targetState.contributions.length > 0) {
        const cRows = targetState.contributions.map((c) => ({
          id: c.id,
          partner_id: c.partnerId,
          amount: Number(c.amount) || 0,
          date: c.date || "",
          note: c.note || "",
          updated_at: new Date().toISOString()
        }));
        const { error: cErr } = await supabaseClient.from("contributions").upsert(cRows, { onConflict: "id" });
        if (cErr) throw cErr;
      }
      if (targetState.expenses.length > 0) {
        const eRows = targetState.expenses.map((e) => ({
          id: e.id,
          date: e.date || "",
          expense: e.expense || "",
          amount: Number(e.amount) || 0,
          note: e.note || "",
          updated_at: new Date().toISOString()
        }));
        const { error: eErr } = await supabaseClient.from("expenses").upsert(eRows, { onConflict: "id" });
        if (eErr) throw eErr;
      }
      setSyncStatus("synced", "Cloud synced");
      return true;
    } catch (err) {
      console.error("Supabase push failed:", err);
      setSyncStatus("offline", "Sync error (saved locally)");
      showToast("Saved locally, cloud sync failed.", true);
      return false;
    }
  }

  function subscribeRealtime() {
    if (!supabaseClient || realtimeChannel) return;
    let refreshTimer = null;
    const scheduleRefresh = () => {
      if (refreshTimer) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => pullFromCloud(false), 180);
    };
    realtimeChannel = supabaseClient
      .channel("lordore-live-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "partners" }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "contributions" }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "expenses" }, scheduleRefresh)
      .subscribe();
  }

  function unsubscribeRealtime() {
    if (supabaseClient && realtimeChannel) {
      supabaseClient.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }
  }

  function confirmDeleteContribution(c) {
    openConfirm(
      "Remove Contribution",
      `Remove ${formatINR(c.amount)} from ${getPartnerName(c.partnerId)}?`,
      "Remove",
      async () => {
        state.contributions = state.contributions.filter((item) => item.id !== c.id);
        saveState();
        renderAll();
        if (supabaseClient) {
          setSyncStatus("syncing", "Syncing…");
          const { error } = await supabaseClient.from("contributions").delete().eq("id", c.id);
          if (error) {
            setSyncStatus("offline", "Delete sync error");
            showToast("Removed locally, cloud delete failed.", true);
            return;
          }
          setSyncStatus("synced", "Cloud synced");
        }
        showToast("Contribution removed.");
      }
    );
  }

  function confirmDeleteExpense(item) {
    openConfirm(
      "Remove Expense",
      `Remove "${item.expense}" (${formatINR(item.amount)})?`,
      "Remove",
      async () => {
        state.expenses = state.expenses.filter((e) => e.id !== item.id);
        saveState();
        renderAll();
        if (supabaseClient) {
          setSyncStatus("syncing", "Syncing…");
          const { error } = await supabaseClient.from("expenses").delete().eq("id", item.id);
          if (error) {
            setSyncStatus("offline", "Delete sync error");
            showToast("Removed locally, cloud delete failed.", true);
            return;
          }
          setSyncStatus("synced", "Cloud synced");
        }
        showToast("Expense removed.");
      }
    );
  }

  function confirmDeletePartner(partner) {
    const count = state.contributions.filter((c) => c.partnerId === partner.id).length;
    const msg =
      count > 0
        ? `Remove ${partner.name}? This will also delete ${count} linked contribution entr${count === 1 ? "y" : "ies"}.`
        : `Remove partner ${partner.name}?`;
    openConfirm("Remove Partner", msg, "Remove", async () => {
      state.partners = state.partners.filter((p) => p.id !== partner.id);
      state.contributions = state.contributions.filter((c) => c.partnerId !== partner.id);
      saveState();
      renderAll();
      if (supabaseClient) {
        setSyncStatus("syncing", "Syncing…");
        const { error } = await supabaseClient.from("partners").delete().eq("id", partner.id);
        if (error) {
          setSyncStatus("offline", "Delete sync error");
          showToast("Removed locally, cloud delete failed.", true);
          return;
        }
        setSyncStatus("synced", "Cloud synced");
      }
      showToast(`Partner "${partner.name}" removed.`);
    });
  }

  // Export & Import
  function exportJsonBackup() {
    state.lastBackupAt = new Date().toISOString();
    saveState();
    renderBackupMeta();
    const payload = {
      business: "L’OR DORÉ",
      exportedAt: state.lastBackupAt,
      data: state
    };
    downloadFile(
      `lor-dore-backup-${todayISO()}.json`,
      JSON.stringify(payload, null, 2),
      "application/json"
    );
    showToast("JSON backup downloaded.");
  }

  function exportContributionsCsv() {
    const rows = [["Partner", "Amount (INR)", "Date", "Note"]];
    for (const c of state.contributions) {
      rows.push([getPartnerName(c.partnerId), c.amount, formatDateDisplay(c.date), c.note || ""]);
    }
    const csv = rows.map((r) => r.map(escapeCsvCell).join(",")).join("\r\n");
    downloadFile(`lor-dore-contributions-${todayISO()}.csv`, csv, "text/csv;charset=utf-8");
    showToast("Contributions CSV exported.");
  }

  function exportExpensesCsv() {
    const rows = [["Date", "Expense", "Amount (INR)", "Note"]];
    for (const e of state.expenses) {
      rows.push([formatDateDisplay(e.date), e.expense, e.amount, e.note || ""]);
    }
    const csv = rows.map((r) => r.map(escapeCsvCell).join(",")).join("\r\n");
    downloadFile(`lor-dore-expenses-${todayISO()}.csv`, csv, "text/csv;charset=utf-8");
    showToast("Expenses CSV exported.");
  }

  function handleImportFile(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const candidate = parsed && parsed.data ? parsed.data : parsed;
        if (!isValidState(candidate)) {
          showToast("Invalid backup file format.", true);
          return;
        }
        openConfirm(
          "Merge Backup into Cloud",
          `Merge ${candidate.partners.length} partners, ${candidate.contributions.length} contributions, and ${candidate.expenses.length} expenses into your live cloud tracker? Existing entries with different IDs will be kept.`,
          "Merge & Sync",
          async () => {
            const partnerMap = new Map(state.partners.map((p) => [p.id, p]));
            for (const p of candidate.partners) partnerMap.set(p.id, p);

            const contribMap = new Map(state.contributions.map((c) => [c.id, c]));
            for (const c of candidate.contributions) contribMap.set(c.id, c);

            const expenseMap = new Map(state.expenses.map((e) => [e.id, e]));
            for (const e of candidate.expenses) expenseMap.set(e.id, e);

            state = {
              version: 1,
              partners: Array.from(partnerMap.values()),
              contributions: Array.from(contribMap.values()),
              expenses: Array.from(expenseMap.values()),
              lastBackupAt: candidate.lastBackupAt || state.lastBackupAt || null
            };
            saveState();
            renderAll();
            await pushFullStateToCloud(state);
            showToast("Backup merged and synced.");
          }
        );
      } catch (_err) {
        showToast("Could not read JSON backup file.", true);
      }
    };
    reader.readAsText(file);
  }

  // Auth visibility
  function isSessionUnlocked() {
    return localStorage.getItem(SESSION_KEY) === "1" || sessionStorage.getItem(SESSION_KEY) === "1";
  }

  function updateCountdownFrame() {
    const daysEl = document.getElementById("cd-days");
    const hrsEl = document.getElementById("cd-hours");
    const minEl = document.getElementById("cd-minutes");
    const secEl = document.getElementById("cd-seconds");
    const headingEl = document.getElementById("launch-heading");
    if (!daysEl || !hrsEl || !minEl || !secEl) return;

    const remaining = Math.max(0, OPENING_TARGET_MS - Date.now());
    const days = Math.floor(remaining / 86400000);
    const hours = Math.floor((remaining % 86400000) / 3600000);
    const minutes = Math.floor((remaining % 3600000) / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);

    daysEl.textContent = String(days).padStart(2, "0");
    hrsEl.textContent = String(hours).padStart(2, "0");
    minEl.textContent = String(minutes).padStart(2, "0");
    secEl.textContent = String(seconds).padStart(2, "0");

    if (headingEl && remaining === 0) {
      headingEl.textContent = "We are officially open!";
    }
  }

  function startCountdown() {
    stopCountdown();
    updateCountdownFrame();
    countdownRafId = window.setInterval(updateCountdownFrame, 1000);
  }

  function stopCountdown() {
    if (countdownRafId !== null) {
      window.clearInterval(countdownRafId);
      countdownRafId = null;
    }
  }

  function enterPortal(username) {
    document.getElementById("login-view").hidden = true;
    document.getElementById("app-shell").hidden = false;
    document.getElementById("signed-in-user").textContent = username;
    document.getElementById("new-username").value = username;
    renderAll();
    startCountdown();
    pullFromCloud(false);
    subscribeRealtime();
  }

  function exitPortal() {
    stopCountdown();
    unsubscribeRealtime();
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    document.getElementById("app-shell").hidden = true;
    document.getElementById("login-view").hidden = false;
    document.getElementById("login-password").value = "";
    document.getElementById("login-error").hidden = true;
  }

  // Event wiring
  function applyTheme(theme) {
    const mode = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", mode);
    localStorage.setItem(THEME_KEY, mode);
    const nextLabel = mode === "dark" ? "Light" : "Dark";
    document.querySelectorAll(".theme-toggle-label").forEach((el) => {
      el.textContent = nextLabel;
    });
    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      btn.setAttribute("aria-label", `Switch to ${nextLabel.toLowerCase()} theme`);
      btn.setAttribute("aria-pressed", mode === "dark" ? "true" : "false");
    });
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    applyTheme(saved === "dark" ? "dark" : "light");
  }

  function wireEvents(authStateRef) {
    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const current = document.documentElement.getAttribute("data-theme");
        applyTheme(current === "dark" ? "light" : "dark");
      });
    });

    document.getElementById("toggle-password-btn").addEventListener("click", (e) => {
      const input = document.getElementById("login-password");
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      e.currentTarget.textContent = show ? "Hide" : "Show";
      e.currentTarget.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });

    document.getElementById("login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const username = document.getElementById("login-username").value.trim();
      const password = document.getElementById("login-password").value;
      const remember = document.getElementById("remember-me").checked;
      const errEl = document.getElementById("login-error");

      const currentAuth = await loadAuth();
      const enteredHash = await hashPassword(password);
      if (username === currentAuth.username && enteredHash === currentAuth.passwordHash) {
        errEl.hidden = true;
        authStateRef.username = currentAuth.username;
        if (remember) {
          localStorage.setItem(SESSION_KEY, "1");
          sessionStorage.removeItem(SESSION_KEY);
        } else {
          sessionStorage.setItem(SESSION_KEY, "1");
          localStorage.removeItem(SESSION_KEY);
        }
        enterPortal(currentAuth.username);
      } else {
        errEl.textContent = "Invalid username or password.";
        errEl.hidden = false;
      }
    });

    document.getElementById("logout-btn").addEventListener("click", () => {
      closeDrawer();
      exitPortal();
    });

    document.getElementById("menu-toggle-btn").addEventListener("click", openDrawer);
    document.getElementById("menu-close-btn").addEventListener("click", closeDrawer);
    document.getElementById("sidebar-backdrop").addEventListener("click", closeDrawer);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeDrawer();
    });

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
    document.querySelectorAll("[data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.goto));
    });

    // Quick buttons
    document.getElementById("sync-now-btn").addEventListener("click", () => pullFromCloud(true));
    document.getElementById("settings-sync-now-btn").addEventListener("click", () => pullFromCloud(true));
    document.getElementById("quick-export-btn").addEventListener("click", exportJsonBackup);
    window.addEventListener("online", () => {
      if (!document.getElementById("app-shell").hidden) pullFromCloud(false);
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !document.getElementById("app-shell").hidden) pullFromCloud(false);
    });
    document.getElementById("quick-add-expense-btn").addEventListener("click", () => openExpenseDialog());
    document.getElementById("dash-add-contribution-btn").addEventListener("click", () => openContributionDialog());
    document.getElementById("add-contribution-btn").addEventListener("click", () => openContributionDialog());
    document.getElementById("add-expense-btn").addEventListener("click", () => openExpenseDialog());
    document.getElementById("add-partner-btn").addEventListener("click", () => openPartnerDialog());

    // Dialog close & light dismiss
    document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById(btn.dataset.closeDialog).close();
      });
    });
    document.querySelectorAll("dialog.modal").forEach((dialog) => {
      dialog.addEventListener("click", (e) => {
        if (e.target === dialog) dialog.close();
      });
    });

    document.getElementById("confirm-ok-btn").addEventListener("click", () => {
      document.getElementById("confirm-dialog").close();
      if (typeof confirmCallback === "function") {
        const cb = confirmCallback;
        confirmCallback = null;
        cb();
      }
    });

    // Save Contribution
    document.getElementById("contribution-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = document.getElementById("contrib-id").value;
      const partnerId = document.getElementById("contrib-partner").value;
      const amount = Number(document.getElementById("contrib-amount").value);
      const date = document.getElementById("contrib-date").value;
      const note = document.getElementById("contrib-note").value.trim();

      if (!partnerId || !Number.isFinite(amount) || amount <= 0) {
        showToast("Enter a valid partner and positive amount.", true);
        return;
      }

      const entry = { id: id || makeId("c"), partnerId, amount, date, note };
      if (id) {
        const idx = state.contributions.findIndex((c) => c.id === id);
        if (idx !== -1) state.contributions[idx] = entry;
      } else {
        state.contributions.push(entry);
      }
      saveState();
      renderAll();
      document.getElementById("contribution-dialog").close();

      if (supabaseClient) {
        setSyncStatus("syncing", "Saving…");
        const { error } = await supabaseClient.from("contributions").upsert({
          id: entry.id,
          partner_id: entry.partnerId,
          amount: entry.amount,
          date: entry.date,
          note: entry.note,
          updated_at: new Date().toISOString()
        });
        if (error) {
          setSyncStatus("offline", "Sync error (saved locally)");
          showToast("Saved locally, cloud sync failed.", true);
          return;
        }
        setSyncStatus("synced", "Cloud synced");
      }
      showToast(id ? "Contribution updated." : "Contribution added.");
    });

    // Save Expense
    document.getElementById("expense-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = document.getElementById("expense-id").value;
      const date = document.getElementById("expense-date").value;
      const expense = document.getElementById("expense-title").value.trim();
      const amount = Number(document.getElementById("expense-amount").value);
      const note = document.getElementById("expense-note").value.trim();

      if (!date || !expense || !Number.isFinite(amount) || amount <= 0) {
        showToast("Enter a valid date, expense name, and positive amount.", true);
        return;
      }

      const entry = { id: id || makeId("e"), date, expense, amount, note };
      if (id) {
        const idx = state.expenses.findIndex((item) => item.id === id);
        if (idx !== -1) state.expenses[idx] = entry;
      } else {
        state.expenses.push(entry);
      }
      saveState();
      renderAll();
      document.getElementById("expense-dialog").close();

      if (supabaseClient) {
        setSyncStatus("syncing", "Saving…");
        const { error } = await supabaseClient.from("expenses").upsert({
          id: entry.id,
          date: entry.date,
          expense: entry.expense,
          amount: entry.amount,
          note: entry.note,
          updated_at: new Date().toISOString()
        });
        if (error) {
          setSyncStatus("offline", "Sync error (saved locally)");
          showToast("Saved locally, cloud sync failed.", true);
          return;
        }
        setSyncStatus("synced", "Cloud synced");
      }
      showToast(id ? "Expense updated." : "Expense added.");
    });

    // Save Partner
    document.getElementById("partner-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = document.getElementById("partner-id").value;
      const name = document.getElementById("partner-name").value.trim();
      const target = Number(document.getElementById("partner-target").value);

      if (!name || !Number.isFinite(target) || target < 0) {
        showToast("Enter a valid partner name and target.", true);
        return;
      }

      const entry = { id: id || makeId("p"), name, target };
      if (id) {
        const idx = state.partners.findIndex((p) => p.id === id);
        if (idx !== -1) state.partners[idx] = entry;
      } else {
        state.partners.push(entry);
      }
      saveState();
      renderAll();
      document.getElementById("partner-dialog").close();

      if (supabaseClient) {
        setSyncStatus("syncing", "Saving…");
        const { error } = await supabaseClient.from("partners").upsert({
          id: entry.id,
          name: entry.name,
          target: entry.target,
          updated_at: new Date().toISOString()
        });
        if (error) {
          setSyncStatus("offline", "Sync error (saved locally)");
          showToast("Saved locally, cloud sync failed.", true);
          return;
        }
        setSyncStatus("synced", "Cloud synced");
      }
      showToast(id ? "Partner updated." : "Partner added.");
    });

    // Filters
    document.getElementById("contrib-search").addEventListener("input", renderContributions);
    document.getElementById("contrib-partner-filter").addEventListener("change", renderContributions);
    document.getElementById("expense-search").addEventListener("input", renderExpenses);
    document.getElementById("expense-sort").addEventListener("change", renderExpenses);

    // Export / Import
    document.getElementById("export-json-btn").addEventListener("click", exportJsonBackup);
    document.getElementById("import-json-input").addEventListener("change", handleImportFile);
    document.getElementById("export-contrib-csv-btn").addEventListener("click", exportContributionsCsv);
    document.getElementById("export-expense-csv-btn").addEventListener("click", exportExpensesCsv);
    document.getElementById("settings-export-contrib-csv").addEventListener("click", exportContributionsCsv);
    document.getElementById("settings-export-expense-csv").addEventListener("click", exportExpensesCsv);

    // Credentials form
    document.getElementById("credentials-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msgEl = document.getElementById("creds-message");
      const newUsername = document.getElementById("new-username").value.trim();
      const currentPw = document.getElementById("current-password").value;
      const newPw = document.getElementById("new-password").value;

      const currentAuth = await loadAuth();
      const currentHash = await hashPassword(currentPw);
      if (currentHash !== currentAuth.passwordHash) {
        msgEl.textContent = "Current password is incorrect.";
        msgEl.className = "form-feedback is-error";
        msgEl.hidden = false;
        return;
      }
      if (!newUsername || newPw.length < 6) {
        msgEl.textContent = "Username is required and new password must be at least 6 characters.";
        msgEl.className = "form-feedback is-error";
        msgEl.hidden = false;
        return;
      }

      const updated = {
        username: newUsername,
        passwordHash: await hashPassword(newPw)
      };
      localStorage.setItem(AUTH_KEY, JSON.stringify(updated));
      document.getElementById("signed-in-user").textContent = newUsername;
      document.getElementById("current-password").value = "";
      document.getElementById("new-password").value = "";
      msgEl.textContent = "Credentials updated successfully.";
      msgEl.className = "form-feedback";
      msgEl.hidden = false;
      showToast("Login credentials updated.");
    });

    // Reset data
    document.getElementById("reset-data-btn").addEventListener("click", () => {
      openConfirm(
        "Reset to Initial Excel Data",
        "This will overwrite your current cloud and browser entries with the original L’OR DORÉ Excel snapshot (₹400,000 planned, ₹95,000 received, ₹73,684 expenses). Continue?",
        "Reset",
        async () => {
          const seed = createSeedState();
          state = seed;
          saveState();
          renderAll();
          if (supabaseClient) {
            setSyncStatus("syncing", "Resetting cloud…");
            try {
              await supabaseClient.from("contributions").delete().neq("id", "");
              await supabaseClient.from("expenses").delete().neq("id", "");
              await supabaseClient.from("partners").delete().neq("id", "");
              await pushFullStateToCloud(seed);
            } catch (err) {
              console.error("Cloud reset error:", err);
              setSyncStatus("offline", "Reset sync error");
              showToast("Reset locally, cloud reset failed.", true);
              return;
            }
          }
          showToast("Data reset to original Excel snapshot.");
        }
      );
    });
  }

  async function init() {
    initTheme();
    const auth = await loadAuth();
    wireEvents(auth);
    if (isSessionUnlocked()) {
      enterPortal(auth.username);
    } else {
      document.getElementById("login-username").value = "";
    }
  }

  init();
})();
