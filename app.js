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
  expenses: [], // Each expense: { id, description, amountPaise, currency, payerId, participantIds, createdAt }
};

// 3. DOM Elements (grabbed once so we can reuse them cleanly)
const currencyLabel = document.getElementById("currency-label");

const memberForm = document.getElementById("member-form");
const memberNameInput = document.getElementById("member-name");
const memberError = document.getElementById("member-error");
const memberList = document.getElementById("member-list");

const expenseForm = document.getElementById("expense-form");
const expenseDescriptionInput = document.getElementById("expense-description");
const expenseAmountInput = document.getElementById("expense-amount");
const expensePayerSelect = document.getElementById("expense-payer");
const expenseParticipantsBox = document.getElementById("expense-participants");
const expenseError = document.getElementById("expense-error");

const settlementList = document.getElementById("settlement-list");
const expenseList = document.getElementById("expense-list");
const resetBtn = document.getElementById("reset-btn");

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

function getMemberName(memberId) {
  const member = state.members.find((m) => m.id === memberId);
  return member ? member.name : "Unknown";
}

// 5. Persistence (Java backend API when served over HTTP, localStorage fallback for file://)
function parseState(raw) {
  return {
    members: Array.isArray(raw.members) ? raw.members : [],
    expenses: Array.isArray(raw.expenses) ? raw.expenses : [],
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
    state = { members: [], expenses: [] };
  }
}

// 6. Actions (change state, save, then re-render)
function addMember(rawName) {
  const name = rawName.trim();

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
  state.members.push({ id: createId(), name });
  saveState();
  renderAll();
  return true;
}

function addExpense({ description, rawAmount, payerId, participantIds }) {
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

  if (participantIds.length === 0) {
    expenseError.textContent = "Select at least one member to split this expense.";
    return false;
  }

  expenseError.textContent = "";
  state.expenses.push({
    id: createId(),
    description: cleanDescription,
    amountPaise,
    currency: CURRENCY.code,
    payerId,
    participantIds,
    createdAt: new Date().toISOString(),
  });

  saveState();
  renderAll();
  return true;
}

function deleteExpense(expenseId) {
  state.expenses = state.expenses.filter((expense) => expense.id !== expenseId);
  saveState();
  renderAll();
}

function removeMember(memberId) {
  // Prevent removing someone who is still referenced by a logged expense
  const inExpense = state.expenses.some(
    (expense) =>
      expense.payerId === memberId || expense.participantIds.includes(memberId)
  );
  if (inExpense) {
    memberError.textContent =
      "Cannot remove this member because they are part of an existing expense. Delete those expenses first.";
    return;
  }

  memberError.textContent = "";
  state.members = state.members.filter((member) => member.id !== memberId);
  saveState();
  renderAll();
}

function resetAllData() {
  if (state.members.length === 0 && state.expenses.length === 0) {
    return;
  }

  const confirmed = window.confirm(
    "Are you sure you want to delete all members and expenses?"
  );
  if (!confirmed) return;

  state = { members: [], expenses: [] };
  memberError.textContent = "";
  expenseError.textContent = "";
  localStorage.removeItem(STORAGE_KEY);
  saveState();
  renderAll();
}

// 7. Split Math (Who Owes Whom)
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

    // Divide evenly in integer paise so no money is ever lost to rounding
    const baseShare = Math.floor(expense.amountPaise / count);
    const remainder = expense.amountPaise % count;

    expense.participantIds.forEach((memberId, index) => {
      if (balances[memberId] === undefined) return;
      // Give the leftover 1 paisa each to the first `remainder` participants
      // Example: ₹100.00 / 3 -> ₹33.34, ₹33.33, ₹33.33
      const share = baseShare + (index < remainder ? 1 : 0);
      balances[memberId] -= share;
    });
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
      const nameSpan = document.createElement("span");
      nameSpan.className = "member-name";
      nameSpan.textContent = member.name;

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "delete-btn";
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", () => removeMember(member.id));

      item.appendChild(nameSpan);
      item.appendChild(removeBtn);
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

  // Keep the "Split equally between" checkboxes in sync (all checked by default)
  expenseParticipantsBox.innerHTML = "";
  if (state.members.length === 0) {
    const hint = document.createElement("p");
    hint.textContent = "Add members first to choose who splits this expense.";
    expenseParticipantsBox.appendChild(hint);
  } else {
    state.members.forEach((member) => {
      const label = document.createElement("label");
      label.className = "participant-option";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.name = "participants";
      checkbox.value = member.id;
      checkbox.checked = true; // Default: split equally across everyone

      const text = document.createElement("span");
      text.textContent = member.name;

      label.appendChild(checkbox);
      label.appendChild(text);
      expenseParticipantsBox.appendChild(label);
    });
  }
}

function renderSettlements() {
  settlementList.innerHTML = "";
  const settlements = calculateSettlements();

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

    const text = document.createElement("span");
    text.textContent = `${getMemberName(s.fromId)} owes ${getMemberName(s.toId)}`;

    const amount = document.createElement("span");
    amount.className = "expense-amount";
    amount.textContent = formatMoney(s.amountPaise);

    item.appendChild(text);
    item.appendChild(amount);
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
    meta.textContent = `Paid by ${payerName} · Split between ${participantNames}`;

    info.appendChild(title);
    info.appendChild(meta);

    const rightSide = document.createElement("div");
    rightSide.style.display = "flex";
    rightSide.style.alignItems = "center";
    rightSide.style.gap = "0.6rem";

    const amount = document.createElement("span");
    amount.className = "expense-amount";
    amount.textContent = formatMoney(expense.amountPaise, expense.currency);

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "delete-btn";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", () => deleteExpense(expense.id));

    rightSide.appendChild(amount);
    rightSide.appendChild(deleteBtn);

    item.appendChild(info);
    item.appendChild(rightSide);
    expenseList.appendChild(item);
  });
}

function renderAll() {
  renderMembers();
  renderSettlements();
  renderExpenses();
}

// 9. Event Listeners
memberForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const added = addMember(memberNameInput.value);
  if (added) {
    memberNameInput.value = "";
    memberNameInput.focus();
  }
});

expenseForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const checkedBoxes = expenseParticipantsBox.querySelectorAll(
    'input[name="participants"]:checked'
  );
  const participantIds = Array.from(checkedBoxes).map((box) => box.value);

  const added = addExpense({
    description: expenseDescriptionInput.value,
    rawAmount: expenseAmountInput.value,
    payerId: expensePayerSelect.value,
    participantIds,
  });

  if (added) {
    expenseDescriptionInput.value = "";
    expenseAmountInput.value = "";
    expenseDescriptionInput.focus();
  }
});

resetBtn.addEventListener("click", resetAllData);

// 10. App Startup
async function init() {
  currencyLabel.textContent = CURRENCY.symbol;
  await loadState();
  renderAll();
}

init();
