"use strict";

/* ==========================================================
   Calculator
   Expressions are parsed as numbers, constants and supported operators.
   ========================================================== */

const MAX_DIGITS = 15;
const HISTORY_KEY = "calc-history";
const THEME_KEY = "calc-theme";
const OPERATORS = "+-*/^";
const NUMBER_PATTERN = String.raw`(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
const POSTFIX_PATTERN = "[√²sct]";
const TRAILING_ATOM = new RegExp(`~?(?:${NUMBER_PATTERN}|π)${POSTFIX_PATTERN}*$`);
const PRETTY_ATOM = new RegExp(`(~?(?:${NUMBER_PATTERN}|π))(${POSTFIX_PATTERN}*)|([-+*/^])`, "g");
const SCIENTIFIC_LABELS = { "√": "√", s: "sin", c: "cos", t: "tan" };
const PRETTY_OP = { "+": "+", "-": "−", "*": "×", "/": "÷", "^": "^" };

const el = {
  display: document.getElementById("display"),
  expression: document.getElementById("expression"),
  value: document.getElementById("value"),
  preview: document.getElementById("preview"),
  keypad: document.getElementById("keypad"),
  modeToggle: document.getElementById("mode-toggle"),
  scientificKeys: document.getElementById("scientific-keys"),
  historyPanel: document.getElementById("history"),
  historyToggle: document.getElementById("history-toggle"),
  historyList: document.getElementById("history-list"),
  historyEmpty: document.getElementById("history-empty"),
  historyClear: document.getElementById("history-clear"),
  themeToggle: document.getElementById("theme-toggle"),
  toast: document.getElementById("toast"),
};

const state = {
  expr: "",            // what the user is building, e.g. "12+3.5*-2"
  lastExpr: "",        // the finished calculation shown above the answer
  justEvaluated: false,
  error: "",
  history: loadHistory(),
};

/* ---------- Parsing & evaluating ---------- */

class CalcError extends Error { }

function tokenize(expr) {
  const tokens = [];
  const re = new RegExp(`(${NUMBER_PATTERN})|([-+*/^π~]|${POSTFIX_PATTERN})`, "g");
  let match;
  let consumed = 0;
  while ((match = re.exec(expr)) !== null) {
    if (match.index !== consumed) throw new CalcError("That doesn't look like a calculation");
    consumed = re.lastIndex;
    tokens.push(match[1] !== undefined ? { type: "num", value: parseFloat(match[1]) } : { type: "op", value: match[2] });
  }
  if (consumed !== expr.length) throw new CalcError("That doesn't look like a calculation");
  return tokens;
}

function evaluate(expr) {
  const tokens = tokenize(expr);
  let i = 0;

  const peek = () => tokens[i];
  const next = () => tokens[i++];

  function postfix() {
    const negative = peek()?.value === "~";
    if (negative) next();
    const t = next();
    if (!t || (t.type !== "num" && t.value !== "π")) {
      throw new CalcError("Finish the calculation first");
    }
    let value = t.type === "num" ? t.value : Math.PI;
    if (negative) value = -value;
    while (peek() && "√²sct".includes(peek().value)) {
      value = applyScientific(next().value, value);
    }
    return value;
  }

  function factor() {
    if (peek()?.value === "-") {
      next();
      return -factor();
    }
    if (peek()?.value === "+") {
      next();
      return factor();
    }
    const base = postfix();
    if (peek()?.value !== "^") return base;
    next();
    return base ** factor();
  }

  function term() {
    let left = factor();
    while (peek() && (peek().value === "*" || peek().value === "/")) {
      const op = next().value;
      const right = factor();
      if (op === "/" && right === 0) throw new CalcError("Can't divide by zero");
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }

  function expression() {
    let left = term();
    while (peek() && (peek().value === "+" || peek().value === "-")) {
      const op = next().value;
      const right = term();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  const result = expression();
  if (i < tokens.length) throw new CalcError("That doesn't look like a calculation");
  if (!Number.isFinite(result)) throw new CalcError("That number is too big");
  // Trim floating-point noise: 0.1 + 0.2 shows 0.3, not 0.30000000000000004.
  const clean = parseFloat(result.toPrecision(12));
  return Object.is(clean, -0) ? 0 : clean;
}

function applyScientific(op, value) {
  if (op === "√") {
    if (value < 0) throw new CalcError("Can't take the square root of a negative number");
    return Math.sqrt(value);
  }
  if (op === "²") return value ** 2;

  const degrees = value % 360;
  const radians = degrees * (Math.PI / 180);
  if (op === "s") return degrees % 180 === 0 ? 0 : Math.sin(radians);
  if (op === "c") return Math.abs(degrees % 180) === 90 ? 0 : Math.cos(radians);
  if (Math.abs(degrees % 180) === 90) throw new CalcError("Tangent is undefined at this angle");
  return degrees % 180 === 0 ? 0 : Math.tan(radians);
}

/* ---------- Formatting ---------- */

function toRaw(n) {
  return String(n);
}

// Adds thousands separators but keeps what the user typed, like "12." or "0.50".
function formatNumberText(text) {
  if (/e/i.test(text)) {
    return Number(text).toLocaleString("en-US", { maximumSignificantDigits: 10, notation: "scientific" }).replace("E", "e");
  }
  const negative = text.startsWith("-");
  const body = negative ? text.slice(1) : text;
  const [intPart, fracPart] = body.split(".");
  const grouped = (intPart || "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (negative ? "−" : "") + grouped + (fracPart !== undefined ? "." + fracPart : "");
}

function formatResult(n) {
  const abs = Math.abs(n);
  if (abs !== 0 && (abs >= 1e15 || abs < 1e-9)) {
    return n.toExponential(6).replace(/\.?0+e/, "e").replace("-", "−");
  }
  return n.toLocaleString("en-US", { maximumFractionDigits: 10 }).replace("-", "−");
}

function prettyExpr(expr) {
  let out = "";
  let prevWasOp = true;
  for (const [, atom, suffix, op] of expr.matchAll(PRETTY_ATOM)) {
    if (atom !== undefined) {
      const signed = atom.startsWith("~");
      const raw = signed ? atom.slice(1) : atom;
      let text = raw === "π" ? (signed ? "−π" : "π") : formatNumberText(signed ? "-" + raw : raw);
      for (const fn of suffix) {
        if (fn === "²") text += "²";
        else text = `${SCIENTIFIC_LABELS[fn]}(${text}${fn === "√" ? "" : "°"})`;
      }
      out += text;
      prevWasOp = false;
    } else if (op === "-" && prevWasOp) {
      out += "−";
    } else {
      out += " " + PRETTY_OP[op] + " ";
      prevWasOp = true;
    }
  }
  return out;
}

/* ---------- Editing helpers ---------- */

const isOp = (ch) => Boolean(ch) && OPERATORS.includes(ch);
const endsWithScientificAtom = () => /[π√²sct]$/.test(state.expr);
const hasCalculation = (expr) => /[π√²sct]/.test(expr) || /[-+*/^]/.test(expr.slice(1).replace(/e[+-]/gi, ""));
const lastChar = () => state.expr.slice(-1);

// Finds the number at the end of the expression, including its own minus sign.
function lastNumber() {
  const expr = state.expr;
  let start = expr.length;
  while (start > 0) {
    const ch = expr[start - 1];
    const isExpSign = (ch === "+" || ch === "-") && /e/i.test(expr[start - 2] || "");
    if (/[\d.e]/i.test(ch) || isExpSign) start--;
    else break;
  }
  if (expr[start - 1] === "-" && (start - 1 === 0 || isOp(expr[start - 2]))) start--;
  return { start, text: expr.slice(start) };
}

function resetIfFinished() {
  if (state.error) {
    state.error = "";
    state.expr = "";
    state.lastExpr = "";
  }
  if (state.justEvaluated) {
    state.justEvaluated = false;
    state.expr = "";
  }
}

/* ---------- Actions ---------- */

function inputDigit(d) {
  resetIfFinished();
  if (endsWithScientificAtom()) return;
  const { text } = lastNumber();
  const digits = text.replace(/[-.]/g, "");
  if (digits.length >= MAX_DIGITS) {
    nudge(`Up to ${MAX_DIGITS} digits per number`);
    return;
  }
  if (text === "0" || text === "-0") {
    state.expr = state.expr.slice(0, -1) + d;
  } else {
    state.expr += d;
  }
  render();
}

function inputDecimal() {
  resetIfFinished();
  if (endsWithScientificAtom()) return;
  const { text } = lastNumber();
  if (text.includes(".") || /e/i.test(text)) return;
  state.expr += text === "" || text === "-" ? "0." : ".";
  render();
}

function inputOperator(op) {
  if (state.error) {
    state.error = "";
    state.expr = "";
    state.lastExpr = "";
  }
  state.justEvaluated = false;
  if (state.expr === "" || state.expr === "-") state.expr = "0";
  if (lastChar() === ".") state.expr = state.expr.slice(0, -1);
  // "8 × −" means a negative number is coming, e.g. 8 × −2.
  if (op === "-" && ("*/^".includes(lastChar()))) {
    state.expr += "-";
    render();
    return;
  }
  // Typing a new operator replaces the previous one (and a dangling minus sign).
  while (isOp(lastChar())) state.expr = state.expr.slice(0, -1);
  state.expr += op;
  render();
}

function negate() {
  if (state.error) return;
  state.justEvaluated = false;
  const { start, text } = currentOperand();
  if (text === "" || text === "-") {
    // No number yet: start one with a minus sign.
    state.expr = text === "-" ? state.expr.slice(0, -1) : state.expr + "-";
  } else if (text.startsWith("-")) {
    state.expr = state.expr.slice(0, start) + text.slice(1);
  } else {
    state.expr = state.expr.slice(0, start) + "-" + text;
  }
  render();
}

function percent() {
  if (state.error) return;
  const { start, text } = currentOperand();
  if (text === "" || text === "-") return;
  state.justEvaluated = false;
  let value;
  try {
    const operand = endsWithScientificAtom() ? evaluate(text) : parseFloat(text);
    value = parseFloat((operand / 100).toPrecision(12));
  } catch (err) {
    return showError(err.message);
  }
  state.expr = state.expr.slice(0, start) + toRaw(value);
  render();
}

function currentOperand() {
  if (!endsWithScientificAtom()) return lastNumber();
  const atom = TRAILING_ATOM.exec(state.expr);
  let start = atom.index;
  if (state.expr[start - 1] === "-" && (start === 1 || isOp(state.expr[start - 2]))) start--;
  return { start, text: state.expr.slice(start) };
}

function inputPi() {
  resetIfFinished();
  const { start, text } = currentOperand();
  state.expr = state.expr.slice(0, start) + (text.startsWith("-") ? "-π" : "π");
  render();
}

function inputScientific(op) {
  if (state.error) return;
  const { start, text } = currentOperand();
  if (text === "" || text === "-") return;
  state.justEvaluated = false;
  if (text.startsWith("-") && !/[√²sct]$/.test(text)) {
    state.expr = state.expr.slice(0, start) + "~" + text.slice(1);
  }
  state.expr += op;
  render();
}

function toggleMode() {
  const scientific = el.scientificKeys.hidden;
  el.scientificKeys.hidden = !scientific;
  el.modeToggle.setAttribute("aria-pressed", String(scientific));
}

function backspace() {
  if (state.error) return clearAll();
  if (state.justEvaluated) {
    // After a result, delete only clears the finished calculation line.
    state.justEvaluated = false;
    state.lastExpr = "";
    render();
    return;
  }
  state.expr = state.expr.slice(0, -1);
  render();
}

function clearAll() {
  state.expr = "";
  state.lastExpr = "";
  state.error = "";
  state.justEvaluated = false;
  render();
}

function equals() {
  if (state.error || state.expr === "") return;
  let expr = state.expr;
  while (isOp(expr.slice(-1)) || expr.slice(-1) === ".") expr = expr.slice(0, -1);
  if (!hasCalculation(expr)) return;
  try {
    const result = evaluate(expr);
    const raw = toRaw(result);
    if (expr !== raw) {
      addToHistory(expr, raw);
    }
    state.lastExpr = prettyExpr(expr) + " =";
    state.expr = raw;
    state.justEvaluated = true;
    render({ pop: true });
  } catch (err) {
    showError(err instanceof CalcError ? err.message : "Something went wrong");
  }
}

function showError(message) {
  state.error = message;
  state.lastExpr = prettyExpr(state.expr);
  render();
  el.display.classList.remove("shake");
  void el.display.offsetWidth; // restart the animation
  el.display.classList.add("shake");
}

/* ---------- Rendering ---------- */

function livePreview() {
  if (state.justEvaluated || state.error) return "";
  let expr = state.expr;
  while (isOp(expr.slice(-1)) || expr.slice(-1) === ".") expr = expr.slice(0, -1);
  if (!hasCalculation(expr)) return "";
  try {
    return "= " + formatResult(evaluate(expr));
  } catch {
    return "";
  }
}

function fitText(node, text) {
  const base = window.innerWidth <= 380 ? 48 : 56;
  const fitsAt = 9;
  const size = text.length > fitsAt ? Math.max(22, Math.floor((base * fitsAt) / text.length)) : base;
  node.style.fontSize = size + "px";
}

function render({ pop = false } = {}) {
  let shown;
  if (state.error) {
    shown = state.error;
    el.value.classList.add("is-error");
  } else {
    el.value.classList.remove("is-error");
    if (state.justEvaluated) shown = formatResult(Number(state.expr));
    else shown = state.expr === "" ? "0" : prettyExpr(state.expr);
  }

  el.value.textContent = shown;
  if (!state.error) fitText(el.value, shown);
  el.expression.textContent = state.lastExpr || " ";
  el.preview.textContent = livePreview() || " ";

  if (pop) {
    el.value.classList.remove("pop");
    void el.value.offsetWidth;
    el.value.classList.add("pop");
  }

  // Keep the operator you just chose lit up.
  let pending = null;
  if (!state.justEvaluated && !state.error) {
    const { start, text } = lastNumber();
    const before = state.expr[start - 1];
    // Ends with an operator, or with an operator followed by a minus sign: light that operator.
    if ((text === "" || text === "-") && isOp(before)) pending = before;
  }
  el.keypad.querySelectorAll(".key-op").forEach((key) => {
    key.classList.toggle("is-active", key.dataset.op === pending);
  });
}

/* ---------- Toast ---------- */

let toastTimer;
function toast(message) {
  el.toast.textContent = message;
  el.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove("is-visible"), 1800);
}

let nudgeShown = 0;
function nudge(message) {
  if (Date.now() - nudgeShown > 2000) {
    toast(message);
    nudgeShown = Date.now();
  }
}

/* ---------- Copy ---------- */

async function copyResult() {
  if (state.error) return;
  let value;
  if (state.justEvaluated || !state.expr) value = state.expr || "0";
  else {
    try { value = toRaw(evaluate(state.expr.replace(/[+\-*/.^]+$/, ""))); } catch { value = state.expr; }
  }
  try {
    await navigator.clipboard.writeText(value);
    toast(`Copied ${formatResult(Number(value))}`);
  } catch {
    toast("Couldn't copy. Try selecting the number instead.");
  }
}

/* ---------- History ---------- */

function loadHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(saved) ? saved.slice(0, 20) : [];
  } catch {
    return [];
  }
}

function saveHistory() {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
  } catch { /* history just won't survive a reload */ }
}

function addToHistory(expr, result) {
  state.history.unshift({ expr, result });
  state.history = state.history.slice(0, 20);
  saveHistory();
  renderHistory();
}

function renderHistory() {
  el.historyList.innerHTML = "";
  state.history.forEach((item) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("aria-label", `Use ${formatResult(Number(item.result))}`);
    const expr = document.createElement("span");
    expr.className = "history-expr";
    expr.textContent = prettyExpr(item.expr) + " =";
    const res = document.createElement("span");
    res.className = "history-result";
    res.textContent = formatResult(Number(item.result));
    btn.append(expr, res);
    btn.addEventListener("click", () => {
      state.expr = item.result;
      state.lastExpr = prettyExpr(item.expr) + " =";
      state.error = "";
      state.justEvaluated = true;
      toggleHistory(false);
      render({ pop: true });
    });
    li.append(btn);
    el.historyList.append(li);
  });
  const empty = state.history.length === 0;
  el.historyEmpty.hidden = !empty;
  el.historyClear.hidden = empty;
}

function toggleHistory(force) {
  const open = typeof force === "boolean" ? force : el.historyPanel.hidden;
  el.historyPanel.hidden = !open;
  el.historyToggle.setAttribute("aria-expanded", String(open));
  el.historyToggle.setAttribute("aria-label", open ? "Hide history" : "Show history");
}

/* ---------- Theme ---------- */

function currentTheme() {
  const set = document.documentElement.dataset.theme;
  if (set) return set;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function updateThemeLabel() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  el.themeToggle.setAttribute("aria-label", `Switch to ${next} mode`);
}

function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(THEME_KEY, next); } catch { /* not saved, still switched */ }
  updateThemeLabel();
  toast(next === "dark" ? "Dark mode on" : "Light mode on");
}

/* ---------- Input wiring ---------- */

function press(key) {
  if (key.dataset.digit !== undefined) return inputDigit(key.dataset.digit);
  if (key.dataset.op) return inputOperator(key.dataset.op);
  if (key.dataset.scientific) return inputScientific(key.dataset.scientific);
  switch (key.dataset.action) {
    case "pi": return inputPi();
    case "clear": return clearAll();
    case "backspace": return backspace();
    case "percent": return percent();
    case "negate": return negate();
    case "decimal": return inputDecimal();
    case "equals": return equals();
  }
}

el.keypad.addEventListener("click", (e) => {
  const key = e.target.closest(".key");
  if (key) press(key);
});

function flashKey(selector) {
  const key = el.keypad.querySelector(selector);
  if (!key) return;
  key.classList.add("is-pressed");
  setTimeout(() => key.classList.remove("is-pressed"), 120);
}

const KEY_MAP = {
  "+": '[data-op="+"]',
  "-": '[data-op="-"]',
  "*": '[data-op="*"]',
  "x": '[data-op="*"]',
  "X": '[data-op="*"]',
  "/": '[data-op="/"]',
  ".": '[data-action="decimal"]',
  ",": '[data-action="decimal"]',
  "%": '[data-action="percent"]',
  "Enter": '[data-action="equals"]',
  "=": '[data-action="equals"]',
  "Backspace": '[data-action="backspace"]',
  "Delete": '[data-action="clear"]',
  "Escape": '[data-action="clear"]',
};

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && !window.getSelection().toString()) {
    e.preventDefault();
    copyResult();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (e.key === "Escape" && !el.historyPanel.hidden) {
    toggleHistory(false);
    return;
  }
  if (e.key === "h" || e.key === "H") return toggleHistory();
  if (e.key === "t" || e.key === "T") return toggleTheme();

  let selector = null;
  if (/^\d$/.test(e.key)) selector = `[data-digit="${e.key}"]`;
  else if (KEY_MAP[e.key]) selector = KEY_MAP[e.key];
  if (!selector || (e.key === "Enter" && e.target === el.modeToggle)) return;

  // Stop Enter from also "clicking" whichever button has focus.
  e.preventDefault();
  const key = el.keypad.querySelector(selector);
  if (key) {
    flashKey(selector);
    press(key);
  }
});

el.display.addEventListener("click", copyResult);
el.modeToggle.addEventListener("click", toggleMode);
el.historyToggle.addEventListener("click", () => toggleHistory());
el.historyClear.addEventListener("click", () => {
  state.history = [];
  saveHistory();
  renderHistory();
  toast("History cleared");
});
el.themeToggle.addEventListener("click", toggleTheme);
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", updateThemeLabel);
window.addEventListener("resize", () => render());

updateThemeLabel();
renderHistory();
render();
