/* =========================================================
   Splitr V3 — App Logic (app.js)
   Handles state, backend sync + localStorage fallback, views,
   members, expenses, and simplified "who owes whom" math.
   ========================================================= */

// 1. Configuration
// All supported currencies live here so every group can pick its own currency.
const CURRENCIES = {
  INR: { code: "INR", symbol: "₹", locale: "en-IN", minorUnitFactor: 100 },
  USD: { code: "USD", symbol: "$", locale: "en-US", minorUnitFactor: 100 },
  EUR: { code: "EUR", symbol: "€", locale: "en-IE", minorUnitFactor: 100 },
  GBP: { code: "GBP", symbol: "£", locale: "en-GB", minorUnitFactor: 100 },
  AED: { code: "AED", symbol: "د.إ", locale: "en-AE", minorUnitFactor: 100 },
};

// Active currency pointer (updates automatically when switching groups or currencies)
let CURRENCY = CURRENCIES.INR;

const STORAGE_KEY = "splitr_v3_data";
const LEGACY_STORAGE_KEY = "splitr_v1_data";
const AUTH_SESSION_KEY = "splitr_auth_session";
const API_URL = "/api/data";
const BACKUP_URL = "/api/backup";
// True when served by Server.java (http://localhost:8080); false if opened directly (file://)
const IS_SERVER_MODE = window.location.protocol.startsWith("http");

let authRequired = false;
let authMode = "login";
let authSession = null; // { token, email, userId }

// 2. App State (single source of truth for all groups)
// `store` holds every group; `state` always points to the currently active group object
// so all existing logic using state.members / state.expenses / state.payments keeps working cleanly.
let store = {
  activeGroupId: null,
  groups: [],
};

let state = {
  id: null,
  name: "General",
  members: [],  // Each member: { id: string, name: string, upiId: string }
  expenses: [], // Each expense: { id, description, amountPaise, currency, payerId, participantIds, splitType, splitInputs, splits, createdAt }
  payments: [], // Confirmed "Mark as paid" settlements
};

// Currently selected split method in the Add Expense form
let currentSplitType = "equal";

// When editing an existing expense, holds its id; null when adding a new one
let editingExpenseId = null;

// Holds a pending action waiting for user confirmation in the dialog
// { type: "markPaid" | "openUpi" | "deleteExpense", ... }
let pendingAction = null;

// Stores the most recently deleted expense so the user can Undo it for a few seconds
let lastDeletedExpense = null;
let undoToastTimer = null;

// Private per-device view preference (NEVER saved to shared data.json!)
// So clicking "Simplify for me" only changes YOUR screen, nobody else's.
const PERSONAL_PREFS_KEY = "splitr_my_view_prefs";
let balanceViewMode = "direct";
let simplifiedAt = null;

// Tracks which screen/tab is currently visible
let activeView = "balances";
let previousView = "balances";

// 3. DOM Elements (grabbed once so we can reuse them cleanly)
const currencyLabel = document.getElementById("currency-label");
const saveStatusBadge = document.getElementById("save-status");
const userPill = document.getElementById("user-pill");
const userEmailLabel = document.getElementById("user-email-label");
const logoutBtn = document.getElementById("logout-btn");

const authScreen = document.getElementById("auth-screen");
const authTitle = document.getElementById("auth-title");
const authModeSwitcher = document.getElementById("auth-mode-switcher");
const authForm = document.getElementById("auth-form");
const authEmailInput = document.getElementById("auth-email");
const authPasswordInput = document.getElementById("auth-password");
const authSubmitBtn = document.getElementById("auth-submit-btn");
const authMessage = document.getElementById("auth-message");
const groupBar = document.getElementById("group-bar");
const mainAppEl = document.querySelector("main");

const groupSelect = document.getElementById("group-select");
const groupCurrencySelect = document.getElementById("group-currency-select");
const newGroupBtn = document.getElementById("new-group-btn");
const shareGroupBtn = document.getElementById("share-group-btn");
const joinGroupBtn = document.getElementById("join-group-btn");
const renameGroupBtn = document.getElementById("rename-group-btn");
const deleteGroupBtn = document.getElementById("delete-group-btn");

const exportBackupBtn = document.getElementById("export-backup-btn");
const importBackupBtn = document.getElementById("import-backup-btn");
const importBackupInput = document.getElementById("import-backup-input");

const memberForm = document.getElementById("member-form");
const memberNameInput = document.getElementById("member-name");
const memberUpiInput = document.getElementById("member-upi");
const memberError = document.getElementById("member-error");
const memberList = document.getElementById("member-list");

const appNav = document.getElementById("app-nav");
const navTabs = document.querySelectorAll(".nav-tab");
const viewPanels = document.querySelectorAll(".view-panel");
const navAddExpenseBtn = document.getElementById("nav-add-expense-btn");
const backFromExpenseBtn = document.getElementById("back-from-expense-btn");

const expenseFormSection = document.getElementById("expense-form-section");
const expenseFormTitle = document.getElementById("expense-form-title");
const expenseForm = document.getElementById("expense-form");
const expenseDescriptionInput = document.getElementById("expense-description");
const expenseAmountInput = document.getElementById("expense-amount");
const expensePayerSelect = document.getElementById("expense-payer");
const expenseDateInput = document.getElementById("expense-date");
const expenseCategorySelect = document.getElementById("expense-category");
const expenseNoteInput = document.getElementById("expense-note");
const splitTypeSwitcher = document.getElementById("split-type-switcher");
const expenseParticipantsBox = document.getElementById("expense-participants");
const splitPreviewBox = document.getElementById("split-preview");
const expenseSubmitBtn = document.getElementById("expense-submit-btn");
const cancelEditBtn = document.getElementById("cancel-edit-btn");
const expenseError = document.getElementById("expense-error");

const expenseSearchInput = document.getElementById("expense-search");
const expenseFilterCategorySelect = document.getElementById("expense-filter-category");
const undoToast = document.getElementById("undo-toast");
const undoToastText = document.getElementById("undo-toast-text");
const undoToastBtn = document.getElementById("undo-toast-btn");

const balanceViewSwitcher = document.getElementById("balance-view-switcher");
const simplifyForMeBtn = document.getElementById("simplify-for-me-btn");
const directViewBtn = document.getElementById("direct-view-btn");
const balanceViewNote = document.getElementById("balance-view-note");
const simplifySavingsBanner = document.getElementById("simplify-savings-banner");
const copySummaryBtn = document.getElementById("copy-summary-btn");
const settlementList = document.getElementById("settlement-list");
const expenseList = document.getElementById("expense-list");
const graphsContent = document.getElementById("graphs-content");
const paymentList = document.getElementById("payment-list");
const resetBtn = document.getElementById("reset-btn");

const confirmBackdrop = document.getElementById("confirm-backdrop");
const confirmTitle = document.getElementById("confirm-title");
const confirmMessage = document.getElementById("confirm-message");
const confirmNoteWrap = document.getElementById("confirm-note-wrap");
const paymentNoteInput = document.getElementById("payment-note");
const confirmOkBtn = document.getElementById("confirm-ok-btn");
const confirmCancelBtn = document.getElementById("confirm-cancel-btn");

// 4. Helpers
function createId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Convert user input (e.g. 125.5) into whole paise (12550) to avoid decimal rounding bugs
function toMinorUnits(amount) {
  return Math.round(amount * CURRENCY.minorUnitFactor);
}

function getCurrencyConfig(code) {
  return CURRENCIES[code] || CURRENCIES.INR;
}

// Format whole minor units (e.g., 12550 paise or cents) as a readable currency string
function formatMoney(amountPaise, currencyCode = CURRENCY.code) {
  const cfg = getCurrencyConfig(currencyCode);
  const majorAmount = amountPaise / cfg.minorUnitFactor;
  return new Intl.NumberFormat(cfg.locale, {
    style: "currency",
    currency: cfg.code,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(majorAmount);
}

function getMemberById(memberId) {
  return state.members.find((m) => m.id === memberId) || null;
}

function getMemberName(memberId) {
  const member = getMemberById(memberId);
  return member ? member.name : "Unknown";
}

function buildUpiLink(receiver, amountPaise, payerName) {
  const amount = (amountPaise / CURRENCY.minorUnitFactor).toFixed(2);
  const params = new URLSearchParams({
    pa: receiver.upiId,
    pn: receiver.name,
    am: amount,
    cu: CURRENCY.code,
    tn: `Splitr settlement from ${payerName}`,
  });
  return `upi://pay?${params.toString()}`;
}

function buildWhatsAppSummary() {
  const settlements =
    balanceViewMode === "direct"
      ? calculateDirectSettlements()
      : calculateSettlements();
  const modeLabel =
    balanceViewMode === "direct" ? "Direct" : "Fewest payments";

  if (settlements.length === 0) {
    return "Splitr Summary: Everyone is settled up!";
  }

  const lines = settlements.map((s) => {
    const fromName = getMemberName(s.fromId);
    const receiver = getMemberById(s.toId);
    const toName = receiver ? receiver.name : "Unknown";
    const upiNote =
      receiver && receiver.upiId ? ` (UPI: ${receiver.upiId})` : "";
    return `- ${fromName} owes ${toName} ${formatMoney(s.amountPaise)}${upiNote}`;
  });

  return `Splitr Summary (${modeLabel})\n${lines.join("\n")}`;
}

async function copySummaryForWhatsApp() {
  const text = buildWhatsAppSummary();
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      throw new Error("Clipboard API unavailable");
    }
  } catch (err) {
    // Fallback for browsers that block Clipboard API
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.style.position = "fixed";
    helper.style.opacity = "0";
    document.body.appendChild(helper);
    helper.select();
    document.execCommand("copy");
    document.body.removeChild(helper);
  }

  const original = copySummaryBtn.textContent;
  copySummaryBtn.textContent = "Copied!";
  setTimeout(() => {
    copySummaryBtn.textContent = original;
  }, 1800);
}

// 5. Persistence (Java backend API when served over HTTP, localStorage fallback for file://)
function setSaveStatus(mode, text) {
  if (!saveStatusBadge) return;
  saveStatusBadge.className = `save-badge ${mode}`;
  saveStatusBadge.textContent = text;
}

function createJoinCode(groupName = "GRP") {
  // Short, human-friendly invite code (avoids confusing 0/O and 1/I)
  const prefix = (groupName.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 3) || "GRP");
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let suffix = "";
  for (let i = 0; i < 4; i++) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `${prefix}-${suffix}`;
}

function createGroupObject(name, data = {}) {
  const cleanName = (name || "General").trim() || "General";
  const currencyCode = CURRENCIES[data.currency] ? data.currency : "INR";
  return {
    id: data.id || createId(),
    name: cleanName,
    joinCode: data.joinCode || createJoinCode(cleanName),
    currency: currencyCode,
    members: Array.isArray(data.members) ? data.members : [],
    expenses: Array.isArray(data.expenses) ? data.expenses : [],
    payments: Array.isArray(data.payments) ? data.payments : [],
  };
}

function parseStore(raw) {
  // New V3 format: { activeGroupId, groups: [...] }
  if (raw && Array.isArray(raw.groups) && raw.groups.length > 0) {
    const groups = raw.groups.map((g) => createGroupObject(g.name, g));
    const hasActive = groups.some((g) => g.id === raw.activeGroupId);
    return {
      activeGroupId: hasActive ? raw.activeGroupId : groups[0].id,
      groups,
    };
  }

  // Older V1/V2 format: { members, expenses, payments } -> auto-upgrade into "General" group
  if (raw && (Array.isArray(raw.members) || Array.isArray(raw.expenses) || Array.isArray(raw.payments))) {
    const general = createGroupObject("General", raw);
    return {
      activeGroupId: general.id,
      groups: [general],
    };
  }

  // Brand-new empty state
  const general = createGroupObject("General");
  return {
    activeGroupId: general.id,
    groups: [general],
  };
}

function syncActiveGroup() {
  if (!store.groups || store.groups.length === 0) {
    const general = createGroupObject("General");
    store = { activeGroupId: general.id, groups: [general] };
  }
  let active = store.groups.find((g) => g.id === store.activeGroupId);
  if (!active) {
    active = store.groups[0];
    store.activeGroupId = active.id;
  }
  state = active;
  CURRENCY = getCurrencyConfig(state.currency);
  if (currencyLabel) currencyLabel.textContent = CURRENCY.symbol;
}

function changeActiveGroupCurrency(code) {
  if (!CURRENCIES[code]) return;
  state.currency = code;
  CURRENCY = CURRENCIES[code];
  if (currencyLabel) currencyLabel.textContent = CURRENCY.symbol;
  saveState();
  renderAll();
}

function getAuthHeaders(extra = {}) {
  const headers = { ...extra };
  if (authSession && authSession.token) {
    headers.Authorization = `Bearer ${authSession.token}`;
  }
  return headers;
}

function loadAuthSession() {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.token ? parsed : null;
  } catch (err) {
    return null;
  }
}

function setAuthSession(session) {
  authSession = session;
  if (session && session.token) {
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  } else {
    localStorage.removeItem(AUTH_SESSION_KEY);
  }
}

function setAppLocked(locked) {
  if (locked && IS_SERVER_MODE) {
    // Redirect to the dedicated Sign In page
    window.location.replace("/login.html");
    return;
  }

  if (userPill) {
    const showUser = !locked && authRequired && authSession && authSession.email;
    userPill.hidden = !showUser;
    if (showUser && userEmailLabel) {
      userEmailLabel.textContent = authSession.email;
    }
  }
}

function setAuthModeUI(mode) {
  authMode = mode;
  authModeSwitcher.querySelectorAll(".split-type-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.authMode === mode);
  });
  authTitle.textContent = mode === "signup" ? "Create your Splitr account" : "Sign in to Splitr";
  authSubmitBtn.textContent = mode === "signup" ? "Create Account" : "Sign In";
  authMessage.className = "auth-message";
  authMessage.textContent = "";
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  const email = authEmailInput.value.trim();
  const password = authPasswordInput.value;
  authMessage.className = "auth-message";
  authMessage.textContent = "";
  authSubmitBtn.disabled = true;

  try {
    const endpoint = authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await resp.json();

    if (!resp.ok) {
      authMessage.textContent = data.error || "Sign in failed. Please try again.";
      return;
    }

    if (data.needsEmailConfirm) {
      authMessage.className = "auth-message info";
      authMessage.textContent = data.message || "Check your email to confirm your account, then sign in.";
      setAuthModeUI("login");
      authMessage.className = "auth-message info";
      authMessage.textContent = data.message || "Account created! Check your email to confirm, then sign in.";
      return;
    }

    setAuthSession({
      token: data.token,
      userId: data.userId,
      email: data.email || email,
    });
    authPasswordInput.value = "";
    setAppLocked(false);
    await loadState();
    renderAll();
    showView("balances");
  } catch (err) {
    authMessage.textContent = "Could not reach the server. Please try again.";
  } finally {
    authSubmitBtn.disabled = false;
  }
}

function handleLogout() {
  setAuthSession(null);
  if (authRequired && IS_SERVER_MODE) {
    window.location.replace("/login.html");
    return;
  }
  store = parseStore(null);
  syncActiveGroup();
  renderAll();
  setSaveStatus("offline", "Signed out");
}

async function saveState() {
  const json = JSON.stringify(store, null, 2);

  // Always keep localStorage updated as a backup
  localStorage.setItem(STORAGE_KEY, json);

  if (!IS_SERVER_MODE) {
    setSaveStatus("offline", "Offline · Saved on device");
    return;
  }
  if (authRequired && (!authSession || !authSession.token)) {
    setAppLocked(true);
    return;
  }

  try {
    const response = await fetch(API_URL, {
      method: "PUT",
      headers: getAuthHeaders({ "Content-Type": "application/json" }),
      body: json,
    });
    if (response.status === 401 && authRequired) {
      handleLogout();
      return;
    }
    if (!response.ok) {
      throw new Error(`Server returned HTTP ${response.status}`);
    }
    setSaveStatus("server", "All changes saved");
  } catch (err) {
    console.warn("Could not save to server; data is still in localStorage.", err);
    setSaveStatus("error", "Sync failed · Saved on device");
  }
}

async function loadState() {
  if (IS_SERVER_MODE) {
    if (authRequired && (!authSession || !authSession.token)) {
      setAppLocked(true);
      return;
    }
    try {
      const response = await fetch(API_URL, {
        headers: getAuthHeaders(),
      });
      if (response.status === 401 && authRequired) {
        handleLogout();
        return;
      }
      if (response.ok) {
        const data = await response.json();
        store = parseStore(data);
        syncActiveGroup();
        setSaveStatus("server", "Synced & ready");
        return;
      }
      setSaveStatus("error", `Server error (${response.status}) · Loaded from device`);
    } catch (err) {
      console.warn("Could not load from server; falling back to localStorage.", err);
      setSaveStatus("error", "Offline · Loaded from device");
    }
  } else {
    setSaveStatus("offline", "Offline · Saved on device");
  }

  const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
  if (!saved) {
    store = parseStore(null);
    syncActiveGroup();
    return;
  }

  try {
    store = parseStore(JSON.parse(saved));
  } catch (err) {
    console.warn("Could not read saved data; starting fresh.", err);
    store = parseStore(null);
  }
  syncActiveGroup();
}

// 5b. Group Actions
function switchGroup(groupId) {
  if (!store.groups.some((g) => g.id === groupId)) return;
  store.activeGroupId = groupId;
  syncActiveGroup();
  resetExpenseFormUI();
  memberError.textContent = "";
  expenseError.textContent = "";
  saveState();
  renderAll();
}

function createNewGroup() {
  const rawName = window.prompt("Name for your new group (e.g., Goa Trip, Flatmates):");
  if (rawName === null) return;
  const name = rawName.trim();
  if (!name) return;

  const newGroup = createGroupObject(name);
  store.groups.push(newGroup);
  store.activeGroupId = newGroup.id;
  syncActiveGroup();
  resetExpenseFormUI();
  memberError.textContent = "";
  expenseError.textContent = "";
  saveState();
  renderAll();
}

function renameActiveGroup() {
  const rawName = window.prompt("Rename group:", state.name);
  if (rawName === null) return;
  const name = rawName.trim();
  if (!name) return;

  state.name = name;
  saveState();
  renderGroups();
}

function deleteActiveGroup() {
  if (store.groups.length <= 1) {
    window.alert("You need at least one group. You can rename it or use 'Reset This Group' instead.");
    return;
  }

  const confirmed = window.confirm(
    `Delete the group "${state.name}" and all its members, expenses, and payments?`
  );
  if (!confirmed) return;

  store.groups = store.groups.filter((g) => g.id !== state.id);
  store.activeGroupId = store.groups[0].id;
  syncActiveGroup();
  resetExpenseFormUI();
  memberError.textContent = "";
  expenseError.textContent = "";
  saveState();
  renderAll();
}

async function shareActiveGroupCode() {
  if (!state.joinCode) {
    state.joinCode = createJoinCode(state.name);
    saveState();
  }
  const shareUrl = `${window.location.origin}${window.location.pathname}?group=${encodeURIComponent(state.joinCode)}`;
  const message = `Join my Splitr group "${state.name}"\nCode: ${state.joinCode}\nLink: ${shareUrl}`;

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(message);
      const original = shareGroupBtn.textContent;
      shareGroupBtn.textContent = "Code Copied!";
      setTimeout(() => {
        shareGroupBtn.textContent = original;
      }, 1800);
      return;
    }
  } catch (err) {
    // Fallback to prompt if clipboard is blocked
  }

  window.prompt("Copy this group invite code and link:", message);
}

async function joinGroupByCode(prefilledCode = null) {
  const raw = prefilledCode !== null
    ? prefilledCode
    : window.prompt("Enter the group invite code (e.g., GOA-7K2M):");
  if (raw === null) return;
  const code = raw.trim().toUpperCase();
  if (!code) return;

  // Refresh latest groups from the server first
  await loadState();
  const match = store.groups.find((g) => (g.joinCode || "").toUpperCase() === code);
  if (!match) {
    window.alert(`No group found with code "${code}". Double-check the code or ask your friend to share it again.`);
    return;
  }

  store.activeGroupId = match.id;
  syncActiveGroup();
  resetExpenseFormUI();
  saveState();
  renderAll();
  showView("balances");
}

// 5c. Backup Export / Import
async function exportBackup() {
  if (IS_SERVER_MODE && !(authRequired && authSession && authSession.token)) {
    window.location.href = BACKUP_URL;
    return;
  }

  const blob = new Blob([JSON.stringify(store, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "splitr-backup.json";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function importBackupFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      const nextStore = parseStore(parsed);
      const confirmed = window.confirm(
        `Import ${nextStore.groups.length} group(s) from "${file.name}"? This will replace your current data.`
      );
      if (!confirmed) return;

      store = nextStore;
      syncActiveGroup();
      resetExpenseFormUI();
      saveState();
      renderAll();
    } catch (err) {
      window.alert("Could not import that file. Please choose a valid Splitr JSON backup.");
    }
  };
  reader.readAsText(file);
}

// 6. Actions (change state, save, then re-render)
function addMember(rawName, rawUpi = "") {
  const name = rawName.trim();
  const upiId = rawUpi.trim();

  if (!name) {
    memberError.textContent = "Please enter a member name.";
    return false;
  }

  const exists = state.members.some(
    (m) => m.name.toLowerCase() === name.toLowerCase()
  );
  if (exists) {
    memberError.textContent = `"${name}" is already in the group.`;
    return false;
  }

  memberError.textContent = "";
  state.members.push({ id: createId(), name, upiId });
  saveState();
  renderAll();
  return true;
}

function editMemberUpi(memberId) {
  const member = getMemberById(memberId);
  if (!member) return;

  const updated = window.prompt(
    `Enter UPI ID for ${member.name} (leave blank to clear):`,
    member.upiId || ""
  );
  if (updated === null) return; // User clicked Cancel

  member.upiId = updated.trim();
  saveState();
  renderAll();
}

function computeSplits(amountPaise, splitType, entries) {
  // entries: array of { memberId, rawValue } for checked participants
  const count = entries.length;
  const splits = {};
  const splitInputs = {};

  if (count === 0) {
    return { splits, splitInputs, error: "Pick at least one person to split this expense." };
  }

  if (splitType === "equal") {
    const baseShare = Math.floor(amountPaise / count);
    const remainder = amountPaise % count;
    entries.forEach((entry, index) => {
      splits[entry.memberId] = baseShare + (index < remainder ? 1 : 0);
    });
    return { splits, splitInputs, error: null };
  }

  if (splitType === "exact") {
    let totalAssignedPaise = 0;
    for (const entry of entries) {
      const value = Number(entry.rawValue);
      if (!Number.isFinite(value) || value < 0) {
        return {
          splits,
          splitInputs,
          error: `Enter a valid amount for ${getMemberName(entry.memberId)}.`,
        };
      }
      const paise = toMinorUnits(value);
      splits[entry.memberId] = paise;
      splitInputs[entry.memberId] = value;
      totalAssignedPaise += paise;
    }

    if (totalAssignedPaise !== amountPaise) {
      return {
        splits,
        splitInputs,
        error: `Exact amounts add up to ${formatMoney(totalAssignedPaise)}, but the bill is ${formatMoney(amountPaise)}.`,
      };
    }
    return { splits, splitInputs, error: null };
  }

  if (splitType === "percent") {
    let totalPercent = 0;
    const values = [];

    for (const entry of entries) {
      const pct = Number(entry.rawValue);
      if (!Number.isFinite(pct) || pct < 0) {
        return {
          splits,
          splitInputs,
          error: `Enter a valid percentage for ${getMemberName(entry.memberId)}.`,
        };
      }
      totalPercent += pct;
      splitInputs[entry.memberId] = pct;
      values.push({ memberId: entry.memberId, pct });
    }

    if (Math.abs(totalPercent - 100) > 0.01) {
      return {
        splits,
        splitInputs,
        error: `Percentages add up to ${totalPercent.toFixed(2)}%, not 100%.`,
      };
    }

    // Allocate integer paise, giving any 1-paisa rounding leftover to the first entries
    let allocated = 0;
    values.forEach((v) => {
      const share = Math.floor((amountPaise * v.pct) / 100);
      splits[v.memberId] = share;
      allocated += share;
    });
    let leftover = amountPaise - allocated;
    for (let i = 0; i < values.length && leftover > 0; i++) {
      splits[values[i].memberId] += 1;
      leftover -= 1;
    }
    return { splits, splitInputs, error: null };
  }

  if (splitType === "shares") {
    let totalShares = 0;
    const values = [];

    for (const entry of entries) {
      const shareCount = Number(entry.rawValue);
      if (!Number.isFinite(shareCount) || shareCount <= 0) {
        return {
          splits,
          splitInputs,
          error: `Enter a share greater than 0 for ${getMemberName(entry.memberId)}.`,
        };
      }
      totalShares += shareCount;
      splitInputs[entry.memberId] = shareCount;
      values.push({ memberId: entry.memberId, shareCount });
    }

    let allocated = 0;
    values.forEach((v) => {
      const share = Math.floor((amountPaise * v.shareCount) / totalShares);
      splits[v.memberId] = share;
      allocated += share;
    });
    let leftover = amountPaise - allocated;
    for (let i = 0; i < values.length && leftover > 0; i++) {
      splits[values[i].memberId] += 1;
      leftover -= 1;
    }
    return { splits, splitInputs, error: null };
  }

  return { splits, splitInputs, error: "Unknown split type." };
}

function getSplitTypeLabel(splitType) {
  switch (splitType) {
    case "exact":
      return "Exact ₹";
    case "percent":
      return "Percentages";
    case "shares":
      return "Shares";
    default:
      return "Equal";
  }
}

function getTodayDateString() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getExpenseDisplayDate(expense) {
  const raw = expense.date || (expense.createdAt ? expense.createdAt.slice(0, 10) : "");
  if (!raw) return "";
  const [y, m, d] = raw.split("-").map(Number);
  if (!y || !m || !d) return raw;
  return new Date(y, m - 1, d).toLocaleDateString(CURRENCY.locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getSelectedSplitEntries() {
  const checkedBoxes = expenseParticipantsBox.querySelectorAll(
    'input[name="participants"]:checked'
  );
  return Array.from(checkedBoxes).map((box) => {
    const memberId = box.value;
    const valueInput = expenseParticipantsBox.querySelector(
      `.split-value-input[data-member-id="${memberId}"]`
    );
    return {
      memberId,
      rawValue: valueInput ? valueInput.value : "",
    };
  });
}

function updateSplitPreview() {
  if (!splitPreviewBox) return;

  // Clear every per-person live share label first
  expenseParticipantsBox
    .querySelectorAll(".participant-share-preview")
    .forEach((el) => {
      el.textContent = "";
    });

  if (state.members.length === 0) {
    splitPreviewBox.className = "split-preview";
    splitPreviewBox.textContent = "";
    return;
  }

  const entries = getSelectedSplitEntries();
  if (entries.length === 0) {
    splitPreviewBox.className = "split-preview warn";
    splitPreviewBox.textContent = "Pick at least 1 person to split this expense.";
    return;
  }

  const parsedAmount = Number(expenseAmountInput.value);
  const hasAmount = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const amountPaise = hasAmount ? toMinorUnits(parsedAmount) : 0;

  if (currentSplitType === "equal") {
    if (!hasAmount) {
      splitPreviewBox.className = "split-preview";
      splitPreviewBox.textContent = `Splitting equally among ${entries.length} ${entries.length === 1 ? "person" : "people"}. Enter an amount to see each share.`;
      return;
    }
    const { splits } = computeSplits(amountPaise, "equal", entries);
    Object.entries(splits).forEach(([memberId, paise]) => {
      const label = expenseParticipantsBox.querySelector(
        `.participant-share-preview[data-member-id="${memberId}"]`
      );
      if (label) label.textContent = formatMoney(paise);
    });
    const approx = formatMoney(Math.floor(amountPaise / entries.length));
    splitPreviewBox.className = "split-preview ok";
    splitPreviewBox.textContent = `Equal split: about ${approx} each (${entries.length} ${entries.length === 1 ? "person" : "people"}).`;
    return;
  }

  if (currentSplitType === "exact") {
    let assignedPaise = 0;
    entries.forEach((entry) => {
      const val = Number(entry.rawValue);
      if (Number.isFinite(val) && val >= 0) {
        assignedPaise += toMinorUnits(val);
      }
    });
    if (!hasAmount) {
      splitPreviewBox.className = "split-preview";
      splitPreviewBox.textContent = `Assigned so far: ${formatMoney(assignedPaise)}. Enter the total amount above.`;
      return;
    }
    const diff = amountPaise - assignedPaise;
    if (diff === 0) {
      splitPreviewBox.className = "split-preview ok";
      splitPreviewBox.textContent = `Perfect! Assigned ${formatMoney(assignedPaise)} / ${formatMoney(amountPaise)} (${formatMoney(0)} left).`;
    } else if (diff > 0) {
      splitPreviewBox.className = "split-preview warn";
      splitPreviewBox.textContent = `Assigned ${formatMoney(assignedPaise)} / ${formatMoney(amountPaise)} — ${formatMoney(diff)} left to assign.`;
    } else {
      splitPreviewBox.className = "split-preview warn";
      splitPreviewBox.textContent = `Assigned ${formatMoney(assignedPaise)} / ${formatMoney(amountPaise)} — over by ${formatMoney(-diff)}.`;
    }
    return;
  }

  if (currentSplitType === "percent") {
    let totalPct = 0;
    entries.forEach((entry) => {
      const val = Number(entry.rawValue);
      if (Number.isFinite(val) && val >= 0) {
        totalPct += val;
        if (hasAmount) {
          const sharePaise = Math.floor((amountPaise * val) / 100);
          const label = expenseParticipantsBox.querySelector(
            `.participant-share-preview[data-member-id="${entry.memberId}"]`
          );
          if (label) label.textContent = formatMoney(sharePaise);
        }
      }
    });
    const diffPct = 100 - totalPct;
    if (Math.abs(diffPct) <= 0.01) {
      splitPreviewBox.className = "split-preview ok";
      splitPreviewBox.textContent = `Perfect! Total is ${totalPct.toFixed(2)}%.`;
    } else if (diffPct > 0) {
      splitPreviewBox.className = "split-preview warn";
      splitPreviewBox.textContent = `Total is ${totalPct.toFixed(2)}% — ${diffPct.toFixed(2)}% left to assign.`;
    } else {
      splitPreviewBox.className = "split-preview warn";
      splitPreviewBox.textContent = `Total is ${totalPct.toFixed(2)}% — over by ${(-diffPct).toFixed(2)}%.`;
    }
    return;
  }

  if (currentSplitType === "shares") {
    let totalShares = 0;
    entries.forEach((entry) => {
      const val = Number(entry.rawValue);
      if (Number.isFinite(val) && val > 0) {
        totalShares += val;
      }
    });
    if (totalShares <= 0) {
      splitPreviewBox.className = "split-preview warn";
      splitPreviewBox.textContent = "Enter shares greater than 0 to see each person's amount.";
      return;
    }
    if (hasAmount) {
      const { splits } = computeSplits(amountPaise, "shares", entries);
      Object.entries(splits).forEach(([memberId, paise]) => {
        const label = expenseParticipantsBox.querySelector(
          `.participant-share-preview[data-member-id="${memberId}"]`
        );
        if (label) label.textContent = formatMoney(paise);
      });
    }
    splitPreviewBox.className = "split-preview ok";
    splitPreviewBox.textContent = `Total: ${totalShares} ${totalShares === 1 ? "share" : "shares"}${hasAmount ? ` across ${formatMoney(amountPaise)}` : ""}.`;
  }
}

function addExpense({ description, rawAmount, payerId, date, category, note, splitType, entries }) {
  const cleanDescription = description.trim();
  const parsedAmount = Number(rawAmount);

  if (state.members.length === 0) {
    expenseError.textContent = "Add members before logging an expense.";
    return false;
  }

  if (!cleanDescription) {
    expenseError.textContent = "Please enter a description for the expense.";
    return false;
  }

  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    expenseError.textContent = "Please enter a valid amount greater than 0.";
    return false;
  }

  const amountPaise = toMinorUnits(parsedAmount);
  if (amountPaise <= 0) {
    expenseError.textContent = "Amount must be at least 0.01.";
    return false;
  }

  if (!payerId || !state.members.some((m) => m.id === payerId)) {
    expenseError.textContent = "Please choose who paid.";
    return false;
  }

  const { splits, splitInputs, error } = computeSplits(amountPaise, splitType, entries);
  if (error) {
    expenseError.textContent = error;
    return false;
  }

  const participantIds = entries.map((e) => e.memberId);
  expenseError.textContent = "";

  const cleanDate = date || getTodayDateString();
  const cleanCategory = category || "Food";
  const cleanNote = (note || "").trim();

  if (editingExpenseId) {
    const index = state.expenses.findIndex((e) => e.id === editingExpenseId);
    if (index !== -1) {
      state.expenses[index] = {
        ...state.expenses[index],
        description: cleanDescription,
        amountPaise,
        currency: CURRENCY.code,
        payerId,
        date: cleanDate,
        category: cleanCategory,
        note: cleanNote,
        participantIds,
        splitType,
        splitInputs,
        splits,
        updatedAt: new Date().toISOString(),
      };
    }
    resetExpenseFormUI();
  } else {
    state.expenses.push({
      id: createId(),
      description: cleanDescription,
      amountPaise,
      currency: CURRENCY.code,
      payerId,
      date: cleanDate,
      category: cleanCategory,
      note: cleanNote,
      participantIds,
      splitType,
      splitInputs,
      splits,
      createdAt: new Date().toISOString(),
    });
  }

  saveState();
  renderAll();
  return true;
}

function showView(viewName) {
  if (viewName !== activeView && activeView !== "add-expense") {
    previousView = activeView;
  }
  activeView = viewName;

  viewPanels.forEach((panel) => {
    panel.hidden = panel.dataset.view !== viewName;
  });

  navTabs.forEach((tab) => {
    const isActive = tab.dataset.viewTarget === viewName;
    tab.classList.toggle("active", isActive);
    tab.setAttribute("aria-selected", String(isActive));
  });

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function resetExpenseFormUI() {
  editingExpenseId = null;
  currentSplitType = "equal";
  expenseFormTitle.textContent = "Add an Expense";
  expenseSubmitBtn.textContent = "Add Expense";
  cancelEditBtn.hidden = true;
  expenseFormSection.classList.remove("editing-mode");
  expenseDescriptionInput.value = "";
  expenseAmountInput.value = "";
  expenseDateInput.value = getTodayDateString();
  expenseCategorySelect.value = "Food";
  expenseNoteInput.value = "";
  expenseError.textContent = "";
}

function startEditExpense(expenseId) {
  const expense = state.expenses.find((e) => e.id === expenseId);
  if (!expense) return;

  editingExpenseId = expense.id;
  currentSplitType = expense.splitType || "equal";

  expenseFormTitle.textContent = "Edit Expense";
  expenseSubmitBtn.textContent = "Save Changes";
  cancelEditBtn.hidden = false;
  expenseFormSection.classList.add("editing-mode");
  expenseError.textContent = "";

  expenseDescriptionInput.value = expense.description;
  expenseAmountInput.value = (expense.amountPaise / CURRENCY.minorUnitFactor).toFixed(2);
  expensePayerSelect.value = expense.payerId;
  expenseDateInput.value =
    expense.date || (expense.createdAt ? expense.createdAt.slice(0, 10) : getTodayDateString());
  expenseCategorySelect.value = expense.category || "Other";
  expenseNoteInput.value = expense.note || "";

  // Render participant rows pre-checked and pre-filled with this expense's saved values
  renderParticipantsInput(expense.participantIds, expense.splitInputs || {});

  showView("add-expense");
  expenseDescriptionInput.focus();
}

function openDeleteExpenseConfirm(expenseId) {
  const expense = state.expenses.find((e) => e.id === expenseId);
  if (!expense) return;

  pendingAction = { type: "deleteExpense", expenseId };
  confirmTitle.textContent = "Delete Expense?";
  confirmMessage.textContent = `Delete "${expense.description}" (${formatMoney(expense.amountPaise, expense.currency)})? You can still undo right after.`;
  confirmNoteWrap.hidden = true;
  confirmOkBtn.textContent = "Yes, delete it";
  confirmBackdrop.hidden = false;
  confirmOkBtn.focus();
}

function showUndoToast(expense) {
  lastDeletedExpense = { groupId: state.id, expense };
  undoToastText.textContent = `Deleted "${expense.description}" (${formatMoney(expense.amountPaise, expense.currency)}).`;
  undoToast.hidden = false;

  if (undoToastTimer) clearTimeout(undoToastTimer);
  undoToastTimer = setTimeout(() => {
    undoToast.hidden = true;
    lastDeletedExpense = null;
  }, 6000);
}

function undoLastDelete() {
  if (!lastDeletedExpense) return;
  const targetGroup = store.groups.find((g) => g.id === lastDeletedExpense.groupId);
  if (targetGroup) {
    targetGroup.expenses.push(lastDeletedExpense.expense);
    saveState();
    renderAll();
  }
  lastDeletedExpense = null;
  undoToast.hidden = true;
  if (undoToastTimer) clearTimeout(undoToastTimer);
}

function deleteExpense(expenseId) {
  const removed = state.expenses.find((expense) => expense.id === expenseId);
  if (!removed) return;
  state.expenses = state.expenses.filter((expense) => expense.id !== expenseId);
  if (editingExpenseId === expenseId) {
    resetExpenseFormUI();
  }
  saveState();
  renderAll();
  showUndoToast(removed);
}

function removeMember(memberId) {
  // Prevent removing someone who is still referenced by an expense or payment
  const inExpense = state.expenses.some(
    (expense) =>
      expense.payerId === memberId || expense.participantIds.includes(memberId)
  );
  const inPayment = state.payments.some(
    (payment) => payment.fromId === memberId || payment.toId === memberId
  );
  if (inExpense || inPayment) {
    memberError.textContent =
      "Cannot remove this member because they are part of an existing expense or payment.";
    return;
  }

  memberError.textContent = "";
  state.members = state.members.filter((member) => member.id !== memberId);
  saveState();
  renderAll();
}

function openPaymentConfirm(fromId, toId, amountPaise) {
  pendingAction = { type: "markPaid", fromId, toId, amountPaise };
  confirmTitle.textContent = "Confirm Payment";
  confirmMessage.textContent = `Confirm: did ${getMemberName(fromId)} pay ${getMemberName(toId)} ${formatMoney(amountPaise)}?`;
  confirmNoteWrap.hidden = false;
  paymentNoteInput.value = "";
  confirmOkBtn.textContent = "Yes, mark as paid";
  confirmBackdrop.hidden = false;
  confirmOkBtn.focus();
}

function openUpiConfirm(fromId, toId, amountPaise) {
  const receiver = getMemberById(toId);
  if (!receiver || !receiver.upiId) return;

  const payerName = getMemberName(fromId);
  const upiUrl = buildUpiLink(receiver, amountPaise, payerName);

  pendingAction = { type: "openUpi", fromId, toId, amountPaise, upiUrl };
  confirmTitle.textContent = "Confirm UPI Payment";
  confirmMessage.textContent = `Open UPI app to pay ${receiver.name} (${receiver.upiId}) ${formatMoney(amountPaise)}?`;
  confirmNoteWrap.hidden = true;
  confirmOkBtn.textContent = "Open UPI app";
  confirmBackdrop.hidden = false;
  confirmOkBtn.focus();
}

function closeConfirmModal() {
  pendingAction = null;
  confirmBackdrop.hidden = true;
}

function handleConfirmAction() {
  if (!pendingAction) return;

  if (pendingAction.type === "openUpi") {
    const url = pendingAction.upiUrl;
    closeConfirmModal();
    window.location.href = url;
    return;
  }

  if (pendingAction.type === "deleteExpense") {
    const id = pendingAction.expenseId;
    closeConfirmModal();
    deleteExpense(id);
    return;
  }

  state.payments.push({
    id: createId(),
    fromId: pendingAction.fromId,
    toId: pendingAction.toId,
    amountPaise: pendingAction.amountPaise,
    currency: CURRENCY.code,
    note: paymentNoteInput.value.trim(),
    paidAt: new Date().toISOString(),
  });

  closeConfirmModal();
  saveState();
  renderAll();
}

function undoPayment(paymentId) {
  state.payments = state.payments.filter((payment) => payment.id !== paymentId);
  saveState();
  renderAll();
}

function resetAllData() {
  if (
    state.members.length === 0 &&
    state.expenses.length === 0 &&
    state.payments.length === 0
  ) {
    return;
  }

  const confirmed = window.confirm(
    `Are you sure you want to delete all members, expenses, and payments in "${state.name}"?`
  );
  if (!confirmed) return;

  state.members = [];
  state.expenses = [];
  state.payments = [];
  resetExpenseFormUI();
  memberError.textContent = "";
  expenseError.textContent = "";
  saveState();
  renderAll();
}

function getExpenseSplitsMap(expense) {
  // Returns { [memberId]: sharePaise } for both V2 expenses and older V1 expenses
  if (expense.splits && Object.keys(expense.splits).length > 0) {
    return expense.splits;
  }
  const map = {};
  const count = expense.participantIds.length;
  if (count === 0) return map;
  const baseShare = Math.floor(expense.amountPaise / count);
  const remainder = expense.amountPaise % count;
  expense.participantIds.forEach((memberId, index) => {
    map[memberId] = baseShare + (index < remainder ? 1 : 0);
  });
  return map;
}

function computeMemberSummaries() {
  const summaries = {};
  state.members.forEach((m) => {
    summaries[m.id] = {
      paidPaise: 0,
      sharePaise: 0,
      sentPaise: 0,
      receivedPaise: 0,
      netPaise: 0,
    };
  });

  state.expenses.forEach((expense) => {
    if (summaries[expense.payerId]) {
      summaries[expense.payerId].paidPaise += expense.amountPaise;
    }
    const splits = getExpenseSplitsMap(expense);
    Object.entries(splits).forEach(([memberId, sharePaise]) => {
      if (summaries[memberId]) {
        summaries[memberId].sharePaise += sharePaise;
      }
    });
  });

  state.payments.forEach((payment) => {
    if (summaries[payment.fromId]) {
      summaries[payment.fromId].sentPaise += payment.amountPaise;
    }
    if (summaries[payment.toId]) {
      summaries[payment.toId].receivedPaise += payment.amountPaise;
    }
  });

  Object.values(summaries).forEach((s) => {
    s.netPaise = s.paidPaise - s.sharePaise + s.sentPaise - s.receivedPaise;
  });

  return summaries;
}

function getDirectDebtMap() {
  // pairKey "a|b" (where a < b) stores net paise that `a` owes `b`
  const debts = {};
  const addDebt = (fromId, toId, amountPaise) => {
    if (fromId === toId || amountPaise === 0) return;
    if (fromId < toId) {
      const key = `${fromId}|${toId}`;
      debts[key] = (debts[key] || 0) + amountPaise;
    } else {
      const key = `${toId}|${fromId}`;
      debts[key] = (debts[key] || 0) - amountPaise;
    }
  };

  state.expenses.forEach((expense) => {
    const splits = getExpenseSplitsMap(expense);
    Object.entries(splits).forEach(([memberId, sharePaise]) => {
      addDebt(memberId, expense.payerId, sharePaise);
    });
  });

  state.payments.forEach((payment) => {
    // Paying someone reduces what you owe them
    addDebt(payment.fromId, payment.toId, -payment.amountPaise);
  });

  return debts;
}

function calculateDirectSettlements() {
  const debts = getDirectDebtMap();
  const settlements = [];
  Object.entries(debts).forEach(([key, netPaise]) => {
    if (netPaise === 0) return;
    const [a, b] = key.split("|");
    if (netPaise > 0) {
      settlements.push({ fromId: a, toId: b, amountPaise: netPaise });
    } else {
      settlements.push({ fromId: b, toId: a, amountPaise: -netPaise });
    }
  });
  return settlements;
}

function getDirectAmountOwed(fromId, toId) {
  const debts = getDirectDebtMap();
  if (fromId < toId) {
    return debts[`${fromId}|${toId}`] || 0;
  }
  return -(debts[`${toId}|${fromId}`] || 0);
}

function describeSummaryLine(memberId, summary) {
  const name = getMemberName(memberId);
  const parts = [
    `paid ${formatMoney(summary.paidPaise)}`,
    `used ${formatMoney(summary.sharePaise)}`,
  ];
  if (summary.sentPaise > 0) {
    parts.push(`already sent ${formatMoney(summary.sentPaise)}`);
  }
  if (summary.receivedPaise > 0) {
    parts.push(`already received ${formatMoney(summary.receivedPaise)}`);
  }

  let outcome = "is settled up";
  if (summary.netPaise < 0) {
    outcome = `owes ${formatMoney(-summary.netPaise)} overall`;
  } else if (summary.netPaise > 0) {
    outcome = `is owed ${formatMoney(summary.netPaise)} overall`;
  }

  return `${name}: ${parts.join(", ")} → ${outcome}.`;
}
function calculateSettlements() {
  // Start everyone at a net balance of 0 paise
  const balances = {};
  state.members.forEach((member) => {
    balances[member.id] = 0;
  });

  // For each expense: payer gets +amount, each participant owes their equal share
  state.expenses.forEach((expense) => {
    const count = expense.participantIds.length;
    if (count === 0) return;

    // Payer paid the full amount
    if (balances[expense.payerId] !== undefined) {
      balances[expense.payerId] += expense.amountPaise;
    }

    // Use saved exact splits if available (V2); fall back to equal split for older V1 expenses
    if (expense.splits && Object.keys(expense.splits).length > 0) {
      Object.entries(expense.splits).forEach(([memberId, sharePaise]) => {
        if (balances[memberId] !== undefined) {
          balances[memberId] -= sharePaise;
        }
      });
    } else {
      const baseShare = Math.floor(expense.amountPaise / count);
      const remainder = expense.amountPaise % count;
      expense.participantIds.forEach((memberId, index) => {
        if (balances[memberId] === undefined) return;
        const share = baseShare + (index < remainder ? 1 : 0);
        balances[memberId] -= share;
      });
    }
  });

  // Apply recorded "Mark as paid" settlements
  state.payments.forEach((payment) => {
    if (balances[payment.fromId] !== undefined) {
      balances[payment.fromId] += payment.amountPaise;
    }
    if (balances[payment.toId] !== undefined) {
      balances[payment.toId] -= payment.amountPaise;
    }
  });

  // Separate members into debtors (owe money) and creditors (are owed money)
  const debtors = [];
  const creditors = [];

  Object.entries(balances).forEach(([memberId, netPaise]) => {
    if (netPaise < 0) {
      debtors.push({ memberId, amountPaise: -netPaise });
    } else if (netPaise > 0) {
      creditors.push({ memberId, amountPaise: netPaise });
    }
  });

  // Sort largest amounts first to keep the number of transfers small
  debtors.sort((a, b) => b.amountPaise - a.amountPaise);
  creditors.sort((a, b) => b.amountPaise - a.amountPaise);

  // Match debtors with creditors greedily until everyone reaches 0
  const settlements = [];
  let d = 0;
  let c = 0;

  while (d < debtors.length && c < creditors.length) {
    const debtor = debtors[d];
    const creditor = creditors[c];
    const transferPaise = Math.min(debtor.amountPaise, creditor.amountPaise);

    if (transferPaise > 0) {
      settlements.push({
        fromId: debtor.memberId,
        toId: creditor.memberId,
        amountPaise: transferPaise,
      });
    }

    debtor.amountPaise -= transferPaise;
    creditor.amountPaise -= transferPaise;

    if (debtor.amountPaise === 0) d++;
    if (creditor.amountPaise === 0) c++;
  }

  return settlements;
}

// 8. Rendering (turn state into HTML)
function renderMembers() {
  memberList.innerHTML = "";

  if (state.members.length === 0) {
    const emptyItem = document.createElement("li");
    emptyItem.className = "empty-state";
    emptyItem.textContent = "No members yet. Add at least two people to start splitting.";
    memberList.appendChild(emptyItem);
  } else {
    state.members.forEach((member) => {
      const item = document.createElement("li");

      const info = document.createElement("div");
      const nameSpan = document.createElement("div");
      nameSpan.className = "member-name";
      nameSpan.textContent = member.name;
      info.appendChild(nameSpan);

      if (member.upiId) {
        const upiSpan = document.createElement("div");
        upiSpan.className = "member-upi";
        upiSpan.textContent = `UPI: ${member.upiId}`;
        info.appendChild(upiSpan);
      }

      const actions = document.createElement("div");
      actions.className = "settlement-right";

      const upiEditBtn = document.createElement("button");
      upiEditBtn.type = "button";
      upiEditBtn.className = "edit-btn";
      upiEditBtn.textContent = member.upiId ? "Edit UPI" : "Add UPI";
      upiEditBtn.addEventListener("click", () => editMemberUpi(member.id));

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "delete-btn";
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", () => removeMember(member.id));

      actions.appendChild(upiEditBtn);
      actions.appendChild(removeBtn);

      item.appendChild(info);
      item.appendChild(actions);
      memberList.appendChild(item);
    });
  }

  // Keep the "Paid by" dropdown in sync
  expensePayerSelect.innerHTML = "";
  if (state.members.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Add members first";
    expensePayerSelect.appendChild(option);
  } else {
    state.members.forEach((member) => {
      const option = document.createElement("option");
      option.value = member.id;
      option.textContent = member.name;
      expensePayerSelect.appendChild(option);
    });
  }

  // Keep the "How should we split it?" rows in sync (all checked by default)
  renderParticipantsInput();
}

function renderParticipantsInput(selectedIds = null, savedInputs = {}) {
  // Update active button state in the 4-button switcher
  const buttons = splitTypeSwitcher.querySelectorAll(".split-type-btn");
  buttons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.splitType === currentSplitType);
  });

  expenseParticipantsBox.innerHTML = "";
  if (state.members.length === 0) {
    const hint = document.createElement("p");
    hint.textContent = "Add members first to choose who splits this expense.";
    expenseParticipantsBox.appendChild(hint);
    return;
  }

  state.members.forEach((member) => {
    const row = document.createElement("div");
    row.className = "participant-row";

    const leftSide = document.createElement("div");
    leftSide.className = "participant-left";

    const label = document.createElement("label");
    label.className = "participant-option";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.name = "participants";
    checkbox.value = member.id;
    // If editing, only check members that were part of that expense; otherwise default all checked
    checkbox.checked = selectedIds ? selectedIds.includes(member.id) : true;

    const text = document.createElement("span");
    text.textContent = member.name;

    label.appendChild(checkbox);
    label.appendChild(text);

    const sharePreview = document.createElement("span");
    sharePreview.className = "participant-share-preview";
    sharePreview.dataset.memberId = member.id;

    leftSide.appendChild(label);
    leftSide.appendChild(sharePreview);
    row.appendChild(leftSide);

    // Show a value input box only for Exact ₹, Percentages (%), or Shares
    if (currentSplitType !== "equal") {
      const inputWrap = document.createElement("div");
      inputWrap.className = "split-input-wrap";

      const valueInput = document.createElement("input");
      valueInput.type = "number";
      valueInput.className = "split-value-input";
      valueInput.dataset.memberId = member.id;
      valueInput.step = currentSplitType === "shares" ? "1" : "0.01";
      valueInput.min = currentSplitType === "shares" ? "1" : "0";
      if (savedInputs[member.id] !== undefined) {
        valueInput.value = savedInputs[member.id];
      } else if (currentSplitType === "shares") {
        valueInput.value = "1";
      } else {
        valueInput.placeholder = currentSplitType === "percent" ? "0" : "0.00";
      }

      const unit = document.createElement("span");
      unit.className = "split-unit";
      if (currentSplitType === "exact") unit.textContent = CURRENCY.symbol;
      if (currentSplitType === "percent") unit.textContent = "%";
      if (currentSplitType === "shares") unit.textContent = "x";

      inputWrap.appendChild(valueInput);
      inputWrap.appendChild(unit);
      row.appendChild(inputWrap);
    }

    expenseParticipantsBox.appendChild(row);
  });

  updateSplitPreview();
}

function loadPersonalPrefs() {
  try {
    const raw = localStorage.getItem(PERSONAL_PREFS_KEY);
    if (!raw) return;
    const prefs = JSON.parse(raw);
    if (prefs.balanceViewMode === "simplified" || prefs.balanceViewMode === "direct") {
      balanceViewMode = prefs.balanceViewMode;
    }
    simplifiedAt = prefs.simplifiedAt || null;
  } catch (err) {
    console.warn("Could not read personal view prefs.", err);
  }
}

function savePersonalPrefs() {
  try {
    localStorage.setItem(
      PERSONAL_PREFS_KEY,
      JSON.stringify({ balanceViewMode, simplifiedAt })
    );
  } catch (err) {
    console.warn("Could not save personal view prefs.", err);
  }
}

async function activateSimplifyForMe() {
  // Refresh latest saved data first so the final payments are completely up to date
  await loadState();
  balanceViewMode = "simplified";
  simplifiedAt = new Date().toISOString();
  savePersonalPrefs();
  renderAll();
}

function switchToDirectView() {
  balanceViewMode = "direct";
  simplifiedAt = null;
  savePersonalPrefs();
  renderSettlements();
}

function renderSettlements() {
  // Update "Simplify for me" / "Back to Direct view" buttons and private status note
  const isSimplified = balanceViewMode === "simplified";
  if (simplifyForMeBtn) {
    simplifyForMeBtn.textContent = isSimplified
      ? "Refresh simplified payments"
      : "Simplify for me";
  }
  if (directViewBtn) {
    directViewBtn.hidden = !isSimplified;
  }

  if (isSimplified) {
    const timeLabel = simplifiedAt
      ? new Date(simplifiedAt).toLocaleString(CURRENCY.locale, {
          day: "numeric",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
        })
      : "just now";
    balanceViewNote.textContent = `Simplified just for you (refreshed ${timeLabel}) — only you see this view, nobody else's screen changes. Tap "See why" on any line to check the math.`;
  } else {
    balanceViewNote.textContent =
      'Showing exact bills between each pair of people. Tap "Simplify for me" to refresh and see fewer final payments (only changes your own view).';
  }

  settlementList.innerHTML = "";
  const simplifiedSettlements = calculateSettlements();
  const directSettlements = calculateDirectSettlements();
  const settlements =
    balanceViewMode === "direct" ? directSettlements : simplifiedSettlements;
  const summaries = computeMemberSummaries();

  // Show plain-English savings banner comparing Fewest payments vs Direct
  const savedCount = directSettlements.length - simplifiedSettlements.length;
  if (simplifySavingsBanner) {
    if (savedCount > 0 && balanceViewMode === "simplified") {
      simplifySavingsBanner.hidden = false;
      simplifySavingsBanner.className = "simplify-banner";
      simplifySavingsBanner.textContent = `Simplified! ${simplifiedSettlements.length} ${simplifiedSettlements.length === 1 ? "payment" : "payments"} instead of ${directSettlements.length} — saves ${savedCount} ${savedCount === 1 ? "transfer" : "transfers"}.`;
    } else if (savedCount > 0 && balanceViewMode === "direct") {
      simplifySavingsBanner.hidden = false;
      simplifySavingsBanner.className = "simplify-banner hint";
      simplifySavingsBanner.textContent = `Showing ${directSettlements.length} direct payments. Tap "Simplify for me" to cut this down to ${simplifiedSettlements.length} (only for you).`;
    } else {
      simplifySavingsBanner.hidden = true;
    }
  }

  if (settlements.length === 0) {
    const item = document.createElement("li");
    item.className = "settled-message";
    item.textContent = "Everyone is settled up!";
    settlementList.appendChild(item);
    return;
  }

  settlements.forEach((s) => {
    const item = document.createElement("li");
    item.className = "settlement-item";

    const topRow = document.createElement("div");
    topRow.className = "settlement-top-row";

    const text = document.createElement("span");
    text.textContent = `${getMemberName(s.fromId)} owes ${getMemberName(s.toId)}`;

    const rightSide = document.createElement("div");
    rightSide.className = "settlement-right";

    const amount = document.createElement("span");
    amount.className = "expense-amount";
    amount.textContent = formatMoney(s.amountPaise);

    const whyBtn = document.createElement("button");
    whyBtn.type = "button";
    whyBtn.className = "why-btn";
    whyBtn.textContent = "See why";

    rightSide.appendChild(amount);
    rightSide.appendChild(whyBtn);

    const receiver = getMemberById(s.toId);
    if (CURRENCY.code === "INR" && receiver && receiver.upiId) {
      const upiBtn = document.createElement("button");
      upiBtn.type = "button";
      upiBtn.className = "upi-btn";
      upiBtn.textContent = "Pay via UPI";
      upiBtn.addEventListener("click", () =>
        openUpiConfirm(s.fromId, s.toId, s.amountPaise)
      );
      rightSide.appendChild(upiBtn);
    }

    const payBtn = document.createElement("button");
    payBtn.type = "button";
    payBtn.className = "pay-btn";
    payBtn.textContent = "Mark as paid";
    payBtn.addEventListener("click", () =>
      openPaymentConfirm(s.fromId, s.toId, s.amountPaise)
    );

    rightSide.appendChild(payBtn);

    topRow.appendChild(text);
    topRow.appendChild(rightSide);

    // Plain-English explanation box (hidden until the user taps "See why")
    const whyBox = document.createElement("div");
    whyBox.className = "why-box";
    whyBox.hidden = true;

    const fromLine = document.createElement("p");
    fromLine.textContent = describeSummaryLine(s.fromId, summaries[s.fromId]);
    whyBox.appendChild(fromLine);

    const toLine = document.createElement("p");
    toLine.textContent = describeSummaryLine(s.toId, summaries[s.toId]);
    whyBox.appendChild(toLine);

    if (balanceViewMode === "simplified") {
      const directPaise = getDirectAmountOwed(s.fromId, s.toId);
      if (directPaise !== s.amountPaise) {
        const directLine = document.createElement("p");
        directLine.className = "why-highlight";
        const fromName = getMemberName(s.fromId);
        const toName = getMemberName(s.toId);
        const directText =
          directPaise > 0
            ? `${fromName} owed ${toName} ${formatMoney(directPaise)} directly`
            : directPaise < 0
              ? `${toName} owed ${fromName} ${formatMoney(-directPaise)} directly`
              : `${fromName} and ${toName} had no direct bills together`;
        directLine.textContent = `Heads up: ${directText}. Debts were combined across the group so fewer people have to make transfers.`;
        whyBox.appendChild(directLine);

        const proofLine = document.createElement("p");
        proofLine.textContent = `Math check: everyone's overall net balances add up to ${formatMoney(0)} — no money is created or lost.`;
        whyBox.appendChild(proofLine);
      }
    }

    whyBtn.addEventListener("click", () => {
      const willShow = whyBox.hidden;
      whyBox.hidden = !willShow;
      whyBtn.textContent = willShow ? "Hide why" : "See why";
    });

    item.appendChild(topRow);
    item.appendChild(whyBox);
    settlementList.appendChild(item);
  });
}

function renderExpenses() {
  expenseList.innerHTML = "";

  if (state.expenses.length === 0) {
    const emptyItem = document.createElement("li");
    emptyItem.className = "empty-state";
    emptyItem.textContent = "No expenses logged yet.";
    expenseList.appendChild(emptyItem);
    return;
  }

  const query = expenseSearchInput ? expenseSearchInput.value.trim().toLowerCase() : "";
  const categoryFilter = expenseFilterCategorySelect ? expenseFilterCategorySelect.value : "all";

  // Show newest expenses first, filtered by search and category
  const filtered = [...state.expenses].reverse().filter((expense) => {
    const expenseCat = expense.category || "Other";
    if (categoryFilter !== "all" && expenseCat !== categoryFilter) {
      return false;
    }
    if (!query) return true;
    const payerName = getMemberName(expense.payerId).toLowerCase();
    const noteText = (expense.note || "").toLowerCase();
    return (
      expense.description.toLowerCase().includes(query) ||
      noteText.includes(query) ||
      payerName.includes(query)
    );
  });

  if (filtered.length === 0) {
    const emptyItem = document.createElement("li");
    emptyItem.className = "empty-state";
    emptyItem.textContent = "No expenses match your search or category filter.";
    expenseList.appendChild(emptyItem);
    return;
  }

  filtered.forEach((expense) => {
    const item = document.createElement("li");

    const info = document.createElement("div");
    const title = document.createElement("div");
    title.className = "member-name";
    title.textContent = expense.description;

    const categoryBadge = document.createElement("span");
    categoryBadge.className = "category-badge";
    categoryBadge.textContent = expense.category || "Other";
    title.appendChild(categoryBadge);

    const meta = document.createElement("div");
    meta.className = "expense-meta";
    const payerName = getMemberName(expense.payerId);
    const participantNames = expense.participantIds
      .map((id) => getMemberName(id))
      .join(", ");
    const splitLabel = getSplitTypeLabel(expense.splitType);
    const dateLabel = getExpenseDisplayDate(expense);
    meta.textContent = `${dateLabel ? `${dateLabel} · ` : ""}Paid by ${payerName} · ${splitLabel} split (${participantNames})`;

    info.appendChild(title);
    info.appendChild(meta);

    if (expense.note) {
      const noteEl = document.createElement("div");
      noteEl.className = "expense-note";
      noteEl.textContent = expense.note;
      info.appendChild(noteEl);
    }

    const rightSide = document.createElement("div");
    rightSide.style.display = "flex";
    rightSide.style.alignItems = "center";
    rightSide.style.gap = "0.6rem";

    const amount = document.createElement("span");
    amount.className = "expense-amount";
    amount.textContent = formatMoney(expense.amountPaise, expense.currency);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "edit-btn";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => startEditExpense(expense.id));

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "delete-btn";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", () => openDeleteExpenseConfirm(expense.id));

    rightSide.appendChild(amount);
    rightSide.appendChild(editBtn);
    rightSide.appendChild(deleteBtn);

    item.appendChild(info);
    item.appendChild(rightSide);
    expenseList.appendChild(item);
  });
}

function renderPayments() {
  paymentList.innerHTML = "";

  if (state.payments.length === 0) {
    const emptyItem = document.createElement("li");
    emptyItem.className = "empty-state";
    emptyItem.textContent = "No payments recorded yet.";
    paymentList.appendChild(emptyItem);
    return;
  }

  const newestFirst = [...state.payments].reverse();

  newestFirst.forEach((payment) => {
    const item = document.createElement("li");
    item.className = "payment-item";

    const info = document.createElement("div");
    const title = document.createElement("div");
    title.className = "member-name";
    title.textContent = `${getMemberName(payment.fromId)} paid ${getMemberName(payment.toId)}`;

    const meta = document.createElement("div");
    meta.className = "expense-meta";
    const dateLabel = new Date(payment.paidAt).toLocaleDateString(CURRENCY.locale);
    meta.textContent = payment.note ? `${dateLabel} · ${payment.note}` : dateLabel;

    info.appendChild(title);
    info.appendChild(meta);

    const rightSide = document.createElement("div");
    rightSide.className = "settlement-right";

    const amount = document.createElement("span");
    amount.className = "expense-amount";
    amount.textContent = formatMoney(payment.amountPaise, payment.currency);

    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "delete-btn";
    undoBtn.textContent = "Undo";
    undoBtn.addEventListener("click", () => undoPayment(payment.id));

    rightSide.appendChild(amount);
    rightSide.appendChild(undoBtn);

    item.appendChild(info);
    item.appendChild(rightSide);
    paymentList.appendChild(item);
  });
}

function renderGroups() {
  if (!groupSelect) return;
  groupSelect.innerHTML = "";
  store.groups.forEach((group) => {
    const option = document.createElement("option");
    option.value = group.id;
    option.textContent = group.name;
    option.selected = group.id === store.activeGroupId;
    groupSelect.appendChild(option);
  });
  if (groupCurrencySelect) {
    groupCurrencySelect.value = state.currency || "INR";
  }
}

const CATEGORY_COLORS = {
  Food: "#2dd4bf",
  Travel: "#818cf8",
  Stay: "#f472b6",
  Groceries: "#34d399",
  Bills: "#fbbf24",
  Entertainment: "#fb7185",
  Shopping: "#38bdf8",
  Other: "#94a3b8",
};

function renderGraphs() {
  if (!graphsContent) return;
  graphsContent.innerHTML = "";

  if (state.expenses.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state-copy";
    empty.textContent = "Add at least one expense to see your spending charts.";
    graphsContent.appendChild(empty);
    return;
  }

  // 1. Totals per category
  let totalSpentPaise = 0;
  const byCategory = {};
  state.expenses.forEach((expense) => {
    const cat = expense.category || "Other";
    totalSpentPaise += expense.amountPaise;
    byCategory[cat] = (byCategory[cat] || 0) + expense.amountPaise;
  });

  const sortedCategories = Object.entries(byCategory).sort((a, b) => b[1] - a[1]);
  const topCategory = sortedCategories[0] ? sortedCategories[0][0] : "—";

  // Top summary stat cards
  const statsRow = document.createElement("div");
  statsRow.className = "graphs-stats";
  [
    { label: "Total Spent", value: formatMoney(totalSpentPaise) },
    { label: "Expenses", value: String(state.expenses.length) },
    { label: "Top Category", value: topCategory },
  ].forEach((stat) => {
    const card = document.createElement("div");
    card.className = "stat-card";
    const lbl = document.createElement("div");
    lbl.className = "stat-label";
    lbl.textContent = stat.label;
    const val = document.createElement("div");
    val.className = "stat-value";
    val.textContent = stat.value;
    card.appendChild(lbl);
    card.appendChild(val);
    statsRow.appendChild(card);
  });
  graphsContent.appendChild(statsRow);

  // 2. Donut Chart: "Where did the money go?"
  const donutBlock = document.createElement("div");
  donutBlock.className = "chart-block";
  const donutTitle = document.createElement("h3");
  donutTitle.textContent = "Where did the money go?";
  donutBlock.appendChild(donutTitle);

  const donutLayout = document.createElement("div");
  donutLayout.className = "donut-layout";

  const svgWrap = document.createElement("div");
  svgWrap.className = "donut-svg-wrap";

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 120 120");
  svg.setAttribute("width", "170");
  svg.setAttribute("height", "170");

  const radius = 44;
  const circumference = 2 * Math.PI * radius;

  // Faint background ring
  const bgCircle = document.createElementNS(svgNS, "circle");
  bgCircle.setAttribute("cx", "60");
  bgCircle.setAttribute("cy", "60");
  bgCircle.setAttribute("r", String(radius));
  bgCircle.setAttribute("fill", "none");
  bgCircle.setAttribute("stroke", "rgba(148, 163, 184, 0.16)");
  bgCircle.setAttribute("stroke-width", "18");
  svg.appendChild(bgCircle);

  let offset = 0;
  sortedCategories.forEach(([cat, paise]) => {
    const fraction = totalSpentPaise > 0 ? paise / totalSpentPaise : 0;
    const segmentLength = fraction * circumference;

    const slice = document.createElementNS(svgNS, "circle");
    slice.setAttribute("cx", "60");
    slice.setAttribute("cy", "60");
    slice.setAttribute("r", String(radius));
    slice.setAttribute("fill", "none");
    slice.setAttribute("stroke", CATEGORY_COLORS[cat] || "#94a3b8");
    slice.setAttribute("stroke-width", "18");
    slice.setAttribute("stroke-dasharray", `${segmentLength} ${circumference}`);
    slice.setAttribute("stroke-dashoffset", String(-offset));
    // Rotate so slices start cleanly at 12 o'clock
    slice.setAttribute("transform", "rotate(-90 60 60)");
    svg.appendChild(slice);

    offset += segmentLength;
  });

  const center = document.createElement("div");
  center.className = "donut-center";
  center.innerHTML = `<span class="donut-center-label">Total</span><span class="donut-center-value">${formatMoney(totalSpentPaise)}</span>`;
  svgWrap.appendChild(svg);
  svgWrap.appendChild(center);

  const legend = document.createElement("div");
  legend.className = "chart-legend";
  sortedCategories.forEach(([cat, paise]) => {
    const pct = totalSpentPaise > 0 ? Math.round((paise / totalSpentPaise) * 100) : 0;
    const row = document.createElement("div");
    row.className = "legend-row";

    const left = document.createElement("span");
    left.className = "legend-left";
    const dot = document.createElement("span");
    dot.className = "legend-dot";
    dot.style.backgroundColor = CATEGORY_COLORS[cat] || "#94a3b8";
    const name = document.createElement("span");
    name.textContent = cat;
    left.appendChild(dot);
    left.appendChild(name);

    const right = document.createElement("span");
    right.className = "legend-right";
    right.textContent = `${formatMoney(paise)} (${pct}%)`;

    row.appendChild(left);
    row.appendChild(right);
    legend.appendChild(row);
  });

  donutLayout.appendChild(svgWrap);
  donutLayout.appendChild(legend);
  donutBlock.appendChild(donutLayout);
  graphsContent.appendChild(donutBlock);

  // 3. Bar Chart: "Who Paid vs. Their Fair Share"
  const barBlock = document.createElement("div");
  barBlock.className = "chart-block";
  const barTitle = document.createElement("h3");
  barTitle.textContent = "Who Paid vs. Their Fair Share";
  barBlock.appendChild(barTitle);

  const barLegend = document.createElement("div");
  barLegend.className = "bar-legend";
  barLegend.innerHTML = `
    <span><i class="legend-dot" style="background: var(--primary);"></i> Actually paid</span>
    <span><i class="legend-dot" style="background: var(--upi);"></i> Fair share (used)</span>
  `;
  barBlock.appendChild(barLegend);

  const summaries = computeMemberSummaries();
  let maxVal = 1;
  state.members.forEach((m) => {
    const s = summaries[m.id];
    if (s) {
      maxVal = Math.max(maxVal, s.paidPaise, s.sharePaise);
    }
  });

  state.members.forEach((member) => {
    const s = summaries[member.id] || { paidPaise: 0, sharePaise: 0, netPaise: 0 };
    const paidPct = Math.round((s.paidPaise / maxVal) * 100);
    const sharePct = Math.round((s.sharePaise / maxVal) * 100);

    const group = document.createElement("div");
    group.className = "bar-group";

    const header = document.createElement("div");
    header.className = "bar-group-header";
    const nameEl = document.createElement("strong");
    nameEl.textContent = member.name;

    const netEl = document.createElement("span");
    if (s.netPaise > 0) {
      netEl.className = "bar-net-positive";
      netEl.textContent = `Gets back ${formatMoney(s.netPaise)}`;
    } else if (s.netPaise < 0) {
      netEl.className = "bar-net-negative";
      netEl.textContent = `Owes ${formatMoney(-s.netPaise)}`;
    } else {
      netEl.className = "bar-net-zero";
      netEl.textContent = "Settled";
    }
    header.appendChild(nameEl);
    header.appendChild(netEl);
    group.appendChild(header);

    [
      { label: "Paid", pct: paidPct, amount: s.paidPaise, cls: "bar-fill-paid" },
      { label: "Share", pct: sharePct, amount: s.sharePaise, cls: "bar-fill-share" },
    ].forEach((bar) => {
      const row = document.createElement("div");
      row.className = "bar-track-row";
      row.innerHTML = `
        <span>${bar.label}</span>
        <div class="bar-track"><div class="${bar.cls}" style="width: ${bar.pct}%"></div></div>
        <span class="bar-amount">${formatMoney(bar.amount)}</span>
      `;
      group.appendChild(row);
    });

    barBlock.appendChild(group);
  });

  graphsContent.appendChild(barBlock);
}

function renderAll() {
  renderGroups();
  renderMembers();
  renderSettlements();
  renderExpenses();
  renderGraphs();
  renderPayments();
}

// 9. Event Listeners
if (authModeSwitcher) {
  authModeSwitcher.addEventListener("click", (event) => {
    const btn = event.target.closest(".split-type-btn");
    if (!btn) return;
    setAuthModeUI(btn.dataset.authMode);
  });
}
if (authForm) authForm.addEventListener("submit", handleAuthSubmit);
if (logoutBtn) logoutBtn.addEventListener("click", handleLogout);

groupSelect.addEventListener("change", () => switchGroup(groupSelect.value));
groupCurrencySelect.addEventListener("change", () =>
  changeActiveGroupCurrency(groupCurrencySelect.value)
);
newGroupBtn.addEventListener("click", createNewGroup);
shareGroupBtn.addEventListener("click", shareActiveGroupCode);
joinGroupBtn.addEventListener("click", () => joinGroupByCode());
renameGroupBtn.addEventListener("click", renameActiveGroup);
deleteGroupBtn.addEventListener("click", deleteActiveGroup);

exportBackupBtn.addEventListener("click", exportBackup);
importBackupBtn.addEventListener("click", () => importBackupInput.click());
importBackupInput.addEventListener("change", () => {
  const file = importBackupInput.files && importBackupInput.files[0];
  importBackupFile(file);
  importBackupInput.value = "";
});

appNav.addEventListener("click", (event) => {
  const tab = event.target.closest(".nav-tab");
  if (!tab) return;
  showView(tab.dataset.viewTarget);
});

navAddExpenseBtn.addEventListener("click", () => {
  if (editingExpenseId) {
    resetExpenseFormUI();
    renderParticipantsInput();
  }
  showView("add-expense");
  expenseDescriptionInput.focus();
});

backFromExpenseBtn.addEventListener("click", () => {
  if (editingExpenseId) {
    resetExpenseFormUI();
    renderParticipantsInput();
  }
  showView(previousView);
});

memberForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const added = addMember(memberNameInput.value, memberUpiInput.value);
  if (added) {
    memberNameInput.value = "";
    memberUpiInput.value = "";
    memberNameInput.focus();
  }
});

copySummaryBtn.addEventListener("click", copySummaryForWhatsApp);

simplifyForMeBtn.addEventListener("click", activateSimplifyForMe);
directViewBtn.addEventListener("click", switchToDirectView);

splitTypeSwitcher.addEventListener("click", (event) => {
  const btn = event.target.closest(".split-type-btn");
  if (!btn) return;
  currentSplitType = btn.dataset.splitType;
  expenseError.textContent = "";
  renderParticipantsInput();
});

expenseAmountInput.addEventListener("input", updateSplitPreview);
expenseParticipantsBox.addEventListener("input", updateSplitPreview);
expenseParticipantsBox.addEventListener("change", updateSplitPreview);

expenseSearchInput.addEventListener("input", renderExpenses);
expenseFilterCategorySelect.addEventListener("change", renderExpenses);
undoToastBtn.addEventListener("click", undoLastDelete);

expenseForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const entries = getSelectedSplitEntries();

  const wasEditing = Boolean(editingExpenseId);
  const added = addExpense({
    description: expenseDescriptionInput.value,
    rawAmount: expenseAmountInput.value,
    payerId: expensePayerSelect.value,
    date: expenseDateInput.value,
    category: expenseCategorySelect.value,
    note: expenseNoteInput.value,
    splitType: currentSplitType,
    entries,
  });

  if (added) {
    expenseDescriptionInput.value = "";
    expenseAmountInput.value = "";
    expenseDateInput.value = getTodayDateString();
    expenseCategorySelect.value = "Food";
    expenseNoteInput.value = "";
    // After editing return to Expenses; after adding return to wherever the user started
    showView(wasEditing ? "expenses" : previousView);
  }
});

resetBtn.addEventListener("click", resetAllData);
cancelEditBtn.addEventListener("click", () => {
  resetExpenseFormUI();
  renderParticipantsInput();
  showView(previousView);
});

confirmOkBtn.addEventListener("click", handleConfirmAction);
confirmCancelBtn.addEventListener("click", closeConfirmModal);
confirmBackdrop.addEventListener("click", (event) => {
  if (event.target === confirmBackdrop) {
    closeConfirmModal();
  }
});

// 10. App Startup
async function init() {
  currencyLabel.textContent = CURRENCY.symbol;
  expenseDateInput.value = getTodayDateString();
  loadPersonalPrefs();
  authSession = loadAuthSession();

  if (IS_SERVER_MODE) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      const resp = await fetch("/api/auth/status", { signal: controller.signal });
      clearTimeout(timeoutId);
      if (resp.ok) {
        const info = await resp.json();
        authRequired = Boolean(info.authRequired);
      }
    } catch (err) {
      authRequired = false;
    }
  }

  if (authRequired && (!authSession || !authSession.token)) {
    setSaveStatus("offline", "Sign in to sync");
    setAppLocked(true);
    return;
  }

  setAppLocked(false);
  await loadState();

  // If opened from a shared invite link (?group=CODE), jump straight to that group
  const urlCode = new URLSearchParams(window.location.search).get("group");
  if (urlCode) {
    const match = store.groups.find(
      (g) => (g.joinCode || "").toUpperCase() === urlCode.trim().toUpperCase()
    );
    if (match) {
      store.activeGroupId = match.id;
      syncActiveGroup();
    }
  }

  renderAll();
  showView("balances");

  // Register Service Worker so Splitr can be installed as a PWA (only works on http/https)
  if (IS_SERVER_MODE && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.warn("Service Worker registration skipped:", err);
    });
  }
}

init();
