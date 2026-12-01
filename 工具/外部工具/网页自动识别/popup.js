const N = {
  caseNo: "\u7acb\u6848\u53f7",
  insured: "\u51fa\u9669\u4eba",
  place: "\u51fa\u9669\u5730\u70b9",
  claimType: "\u7406\u8d54\u7c7b\u578b",
  caseType: "\u6848\u4ef6\u7c7b\u578b",
  holder: "\u6295\u4fdd\u4eba",
  agent: "\u4e1a\u52a1\u5458"
};

const FIELDS = [N.caseNo, N.insured, N.place, N.claimType, N.caseType, N.holder, N.agent];
let currentData = {};

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}

async function collect() {
  const status = document.getElementById("status");
  status.textContent = "\u6b63\u5728\u8bfb\u53d6\u5f53\u524d\u9875\u9762...";
  try {
    const tab = await getActiveTab();
    const response = await chrome.tabs.sendMessage(tab.id, { type: "COLLECT_CLAIM_FIELDS" });
    currentData = response?.data || {};
    renderFields(currentData);
    status.textContent = "\u5df2\u8bfb\u53d6\u5e76\u5408\u5e76\u7f13\u5b58\u3002\u7a7a\u767d\u5b57\u6bb5\u8bf4\u660e\u8fd8\u6ca1\u5728\u76f8\u5173\u9875\u9762\u627e\u5230\u3002";
  } catch (error) {
    status.textContent = "\u8bfb\u53d6\u5931\u8d25\uff1a\u8bf7\u5237\u65b0\u7406\u8d54\u9875\u9762\u540e\u518d\u8bd5\u3002";
    currentData = {};
    renderFields(currentData);
  }
}

function renderFields(data) {
  const container = document.getElementById("fields");
  container.innerHTML = "";
  for (const field of FIELDS) {
    const row = document.createElement("div");
    row.className = "field";

    const label = document.createElement("div");
    label.className = "label";
    label.textContent = field;

    const value = document.createElement("div");
    value.className = "value";
    const text = normalize(data[field] || "");
    value.textContent = text || "\u672a\u627e\u5230";
    if (!text) value.classList.add("empty");

    const button = document.createElement("button");
    button.textContent = "\u590d\u5236";
    button.disabled = !text;
    button.addEventListener("click", () => copyText(text, `${field} \u5df2\u590d\u5236`));

    row.append(label, value, button);
    container.append(row);
  }
}

function normalize(text) {
  return String(text || "").replace(/\s+/g, "").trim();
}

function blockText() {
  return [
    "CLAIM_ASSISTANT_V1",
    ...FIELDS.map(field => `${field}=${normalize(currentData[field] || "")}`)
  ].join("\n");
}

function sequenceText() {
  return FIELDS.map(field => normalize(currentData[field] || "")).filter(Boolean).join("\n");
}

async function copyText(text, message) {
  await navigator.clipboard.writeText(text);
  document.getElementById("status").textContent = message;
}

async function copyDebug() {
  const status = document.getElementById("status");
  try {
    const tab = await getActiveTab();
    const response = await chrome.tabs.sendMessage(tab.id, { type: "COLLECT_DEBUG_REPORT" });
    await copyText(response?.report || "", "\u8c03\u8bd5\u4fe1\u606f\u5df2\u590d\u5236");
  } catch (error) {
    status.textContent = "\u590d\u5236\u8c03\u8bd5\u5931\u8d25\uff1a\u8bf7\u5237\u65b0\u9875\u9762\u540e\u518d\u8bd5\u3002";
  }
}

document.getElementById("refresh").addEventListener("click", collect);
document.getElementById("copyBlock").addEventListener("click", () => copyText(blockText(), "\u6574\u5305\u5b57\u6bb5\u5df2\u590d\u5236"));
document.getElementById("copySequence").addEventListener("click", () => copyText(sequenceText(), "\u987a\u5e8f\u6587\u672c\u5df2\u590d\u5236"));
document.getElementById("copyDebug").addEventListener("click", copyDebug);
document.getElementById("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

collect();
