/* =========================================================
   Splitr V1 — App Logic (app.js)
   Handles state, localStorage, members, expenses, and
   simplified "who owes whom" settlement calculations.
   ========================================================= */

// 1. Configuration
// Keeping currency settings in one object makes multi-currency support easy later.
const CURRENCY = {
  code: "INR",
  symbol: "₹",
  locale: "en-IN",
  minorUnitFactor: 100, // 1 rupee = 100 paise
};

const STORAGE_KEY = "splitr_v1_data";
const API_URL = "/api/data";
// True when served by Server.java (http://localhost:8080); false if opened directly (file://)
const IS_SERVER_MODE = window.location.protocol.startsWith("http");

// 2. App State (single source of truth for all data)
let state = {
  members: [],  // Each member: { id: string, name: string }
  expenses: [], // Each expense: { id, description, amountPaise, currency, payerId, participantIds, splitType, splitInputs, splits, createdAt }
  payments: [], // Will be used in Step 4 (Mark as Paid)
};

// Currently selected split method in the Add Expense form
let currentSplitType = "equal";

// When editing an existing expense, holds its id; null when adding a new one
let editingExpenseId = null;

// Holds a pending action waiting for user confirmation in the dialog
// { type: "markPaid", fromId, toId, amountPaise } OR { type: "openUpi", fromId, toId, amountPaise, upiUrl }
let pendingAction = null;

// "simplified" (fewest payments) or "direct" (no combining across 3+ people)
let balanceViewMode = "simplified";

// 3. DOM Elements (grabbed once so we can reuse them cleanly)
const currencyLabel = document.getElementById("currency-label");

const memberForm = document.getElementById("member-form");
const memberNameInput = document.getElementById("member-name");
const memberUpiInput = document.getElementById("member-upi");
const memberError = document.getElementById("member-error");
const memberList = document.getElementById("member-list");

const expenseFormSection = document.getElementById("expense-form-section");
const expenseFormTitle = document.getElementById("expense-form-title");
const expenseForm = document.getElementById("expense-form");
const expenseDescriptionInput = document.getElementById("expense-description");
const expenseAmountInput = document.getElementById("expense-amount");
const expensePayerSelect = document.getElementById("expense-payer");
const splitTypeSwitcher = document.getElementById("split-type-switcher");
const expenseParticipantsBox = document.getElementById("expense-participants");
const expenseSubmitBtn = document.getElementById("expense-submit-btn");
const cancelEditBtn = document.getElementById("cancel-edit-btn");
const expenseError = document.getElementById("expense-error");

const balanceViewSwitcher = document.getElementById("balance-view-switcher");
const balanceViewNote = document.getElementById("balance-view-note");
const copySummaryBtn = document.getElementById("copy-summary-btn");
const settlementList = document.getElementById("settlement-list");
const expenseList = document.getElementById("expense-list");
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

// Format whole paise (12550) as a readable currency string (₹125.50)
function formatMoney(amountPaise, currencyCode = CURRENCY.code) {
  const majorAmount = amountPaise / CURRENCY.minorUnitFactor;
  return new Intl.NumberFormat(CURRENCY.locale, {
    style: "currency",
    currency: currencyCode,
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
function parseState(raw) {
  return {
    members: Array.isArray(raw.members) ? raw.members : [],
    expenses: Array.isArray(raw.expenses) ? raw.expenses : [],
    payments: Array.isArray(raw.payments) ? raw.payments : [],
  };
}

async function saveState() {
  const json = JSON.stringify(state, null, 2);

  // Always keep localStorage updated as a backup
  localStorage.setItem(STORAGE_KEY, json);

  if (!IS_SERVER_MODE) return;

  try {
    const response = await fetch(API_URL, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: json,
    });
    if (!response.ok) {
      throw new Error(`Server returned HTTP ${response.status}`);
    }
  } catch (err) {
    console.warn("Could not save to Java backend; data is still in localStorage.", err);
  }
}

async function loadState() {
  if (IS_SERVER_MODE) {
    try {
      const response = await fetch(API_URL);
      if (response.ok) {
        const data = await response.json();
        state = parseState(data);
        return;
      }
    } catch (err) {
      console.warn("Could not load from Java backend; falling back to localStorage.", err);
    }
  }

  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) return;

  try {
    state = parseState(JSON.parse(saved));
  } catch (err) {
    console.warn("Could not read saved data; starting fresh.", err);
    state = { members: [], expenses: [], payments: [] };
  }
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

function addExpense({ description, rawAmount, payerId, splitType, entries }) {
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

  if (editingExpenseId) {
    const index = state.expenses.findIndex((e) => e.id === editingExpenseId);
    if (index !== -1) {
      state.expenses[index] = {
        ...state.expenses[index],
        description: cleanDescription,
        amountPaise,
        currency: CURRENCY.code,
        payerId,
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

function resetExpenseFormUI() {
  editingExpenseId = null;
  currentSplitType = "equal";
  expenseFormTitle.textContent = "Add an Expense";
  expenseSubmitBtn.textContent = "Add Expense";
  cancelEditBtn.hidden = true;
  expenseFormSection.classList.remove("editing-mode");
  expenseDescriptionInput.value = "";
  expenseAmountInput.value = "";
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

  // Render participant rows pre-checked and pre-filled with this expense's saved values
  renderParticipantsInput(expense.participantIds, expense.splitInputs || {});

  expenseFormSection.scrollIntoView({ behavior: "smooth", block: "start" });
  expenseDescriptionInput.focus();
}

function deleteExpense(expenseId) {
  state.expenses = state.expenses.filter((expense) => expense.id !== expenseId);
  if (editingExpenseId === expenseId) {
    resetExpenseFormUI();
  }
  saveState();
  renderAll();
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
    "Are you sure you want to delete all members and expenses?"
  );
  if (!confirmed) return;

  state = { members: [], expenses: [], payments: [] };
  resetExpenseFormUI();
  memberError.textContent = "";
  expenseError.textContent = "";
  localStorage.removeItem(STORAGE_KEY);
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
    row.appendChild(label);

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
}

function renderSettlements() {
  // Update toggle button highlight and plain-English helper note
  const viewButtons = balanceViewSwitcher.querySelectorAll(".split-type-btn");
  viewButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.balanceView === balanceViewMode);
  });

  balanceViewNote.textContent =
    balanceViewMode === "simplified"
      ? 'Combines debts so everyone makes fewer transfers. Tap "See why" on any line to check the math.'
      : 'Shows exact bills between each pair of people (no combining).';

  settlementList.innerHTML = "";
  const settlements =
    balanceViewMode === "direct"
      ? calculateDirectSettlements()
      : calculateSettlements();
  const summaries = computeMemberSummaries();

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
    if (receiver && receiver.upiId) {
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

  // Show newest expenses first
  const newestFirst = [...state.expenses].reverse();

  newestFirst.forEach((expense) => {
    const item = document.createElement("li");

    const info = document.createElement("div");
    const title = document.createElement("div");
    title.className = "member-name";
    title.textContent = expense.description;

    const meta = document.createElement("div");
    meta.className = "expense-meta";
    const payerName = getMemberName(expense.payerId);
    const participantNames = expense.participantIds
      .map((id) => getMemberName(id))
      .join(", ");
    const splitLabel = getSplitTypeLabel(expense.splitType);
    meta.textContent = `Paid by ${payerName} · ${splitLabel} split (${participantNames})`;

    info.appendChild(title);
    info.appendChild(meta);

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
    deleteBtn.addEventListener("click", () => deleteExpense(expense.id));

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

function renderAll() {
  renderMembers();
  renderSettlements();
  renderExpenses();
  renderPayments();
}

// 9. Event Listeners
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

balanceViewSwitcher.addEventListener("click", (event) => {
  const btn = event.target.closest(".split-type-btn");
  if (!btn) return;
  balanceViewMode = btn.dataset.balanceView;
  renderSettlements();
});

splitTypeSwitcher.addEventListener("click", (event) => {
  const btn = event.target.closest(".split-type-btn");
  if (!btn) return;
  currentSplitType = btn.dataset.splitType;
  expenseError.textContent = "";
  renderParticipantsInput();
});

expenseForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const checkedBoxes = expenseParticipantsBox.querySelectorAll(
    'input[name="participants"]:checked'
  );
  const entries = Array.from(checkedBoxes).map((box) => {
    const memberId = box.value;
    const valueInput = expenseParticipantsBox.querySelector(
      `.split-value-input[data-member-id="${memberId}"]`
    );
    return {
      memberId,
      rawValue: valueInput ? valueInput.value : "",
    };
  });

  const added = addExpense({
    description: expenseDescriptionInput.value,
    rawAmount: expenseAmountInput.value,
    payerId: expensePayerSelect.value,
    splitType: currentSplitType,
    entries,
  });

  if (added) {
    expenseDescriptionInput.value = "";
    expenseAmountInput.value = "";
    expenseDescriptionInput.focus();
  }
});

resetBtn.addEventListener("click", resetAllData);
cancelEditBtn.addEventListener("click", () => {
  resetExpenseFormUI();
  renderParticipantsInput();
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
  await loadState();
  renderAll();

  // Register Service Worker so Splitr can be installed as a PWA (only works on http/https)
  if (IS_SERVER_MODE && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.warn("Service Worker registration skipped:", err);
    });
  }
}

init();
