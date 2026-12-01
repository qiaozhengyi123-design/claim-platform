const STORAGE_KEY =
  (globalThis.CLAIM_HOSPITAL_KEYWORDS && globalThis.CLAIM_HOSPITAL_KEYWORDS.storageKey) ||
  "claimCollectorHospitalKeywords";
const DEFAULTS = globalThis.CLAIM_HOSPITAL_KEYWORDS || { designated: [], nonDesignated: [] };

// 一行一个词，也兼容逗号/顿号/分号分隔；去空、去重，最多 100 个。
function parseKeywords(text) {
  const output = [];
  const seen = new Set();
  String(text || "").split(/[\s,，、;；]+/).forEach(item => {
    const value = item.trim();
    if (!value || seen.has(value)) return;
    seen.add(value);
    output.push(value);
  });
  return output.slice(0, 100);
}

function formatKeywords(list) {
  return (Array.isArray(list) ? list : []).join("\n");
}

function setStatus(message, kind) {
  const element = document.getElementById("status");
  element.textContent = message;
  element.className = kind || "";
}

function fillForm(designated, nonDesignated) {
  document.getElementById("designated").value = formatKeywords(designated);
  document.getElementById("nonDesignated").value = formatKeywords(nonDesignated);
}

async function loadSettings() {
  try {
    const stored = await chrome.storage.sync.get(STORAGE_KEY);
    const value = stored && stored[STORAGE_KEY];
    if (value && Array.isArray(value.designated) && Array.isArray(value.nonDesignated)) {
      fillForm(value.designated, value.nonDesignated);
      setStatus(`已加载保存的设置：定点 ${value.designated.length} 个，基层 ${value.nonDesignated.length} 个。`, "ok");
    } else {
      fillForm(DEFAULTS.designated, DEFAULTS.nonDesignated);
      setStatus(`当前是默认关键字：定点 ${DEFAULTS.designated.length} 个，基层 ${DEFAULTS.nonDesignated.length} 个。`, "");
    }
  } catch (error) {
    fillForm(DEFAULTS.designated, DEFAULTS.nonDesignated);
    setStatus("读取设置失败，已显示默认值：" + error.message, "error");
  }
}

async function saveSettings() {
  const designated = parseKeywords(document.getElementById("designated").value);
  const nonDesignated = parseKeywords(document.getElementById("nonDesignated").value);
  if (!designated.length && !nonDesignated.length) {
    setStatus("两组关键字不能同时为空，未保存。", "error");
    return;
  }
  const button = document.getElementById("save");
  button.disabled = true;
  try {
    await chrome.storage.sync.set({
      [STORAGE_KEY]: { designated, nonDesignated, updatedAt: new Date().toISOString() }
    });
    setStatus(`已保存：定点 ${designated.length} 个，基层 ${nonDesignated.length} 个，已打开的理赔页面会自动生效。`, "ok");
  } catch (error) {
    setStatus("保存失败：" + error.message, "error");
  } finally {
    button.disabled = false;
  }
}

function resetDefaults() {
  fillForm(DEFAULTS.designated, DEFAULTS.nonDesignated);
  setStatus("已填入默认关键字，点“保存”后生效。", "");
}

document.getElementById("save").addEventListener("click", saveSettings);
document.getElementById("reset").addEventListener("click", resetDefaults);
loadSettings();

// 方便回归测试调用
globalThis.ClaimKeywordOptions = { parseKeywords, formatKeywords, loadSettings, saveSettings };
