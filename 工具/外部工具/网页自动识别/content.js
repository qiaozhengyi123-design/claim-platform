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
const CLAIM_PATH = "/doradoClaim/claimCase/caseAccepting/firstApproveDetail";
const CONTRACTOR_PATH = "/doradoClaim/PolicyPreservationInfo/policyToContractor";
const RENEW_PATH = "/doradoClaim/PolicyPreservationInfo/contractRenewInfo";
const STORAGE_KEY = "claimCollectorMergedData";
const AUTO_COPY_KEY = "claimCollectorLastAutoCopied";
const SKIPPED_CASE_KEY = "claimCollectorSkippedCase";
const NON_DESIGNATED_HOSPITAL_REMARK = "\u540c\u610f\u975e\u5b9a\u70b9\u533b\u9662\u5c31\u533b";
// 定点医院判定关键字可在扩展设置页里改（chrome.storage.sync），这里只是默认值兜底。
// 判定顺序：出险地点兜底 → 基层关键字（优先）→ 定点关键字 → 否则非定点。
const HOSPITAL_KEYWORDS_STORAGE_KEY =
  (globalThis.CLAIM_HOSPITAL_KEYWORDS && globalThis.CLAIM_HOSPITAL_KEYWORDS.storageKey) ||
  "claimCollectorHospitalKeywords";
const DEFAULT_HOSPITAL_KEYWORDS = globalThis.CLAIM_HOSPITAL_KEYWORDS || {
  designated: ["人民", "附属", "附院", "妇幼", "中医", "正骨", "989", "九八九", "150", "中心"],
  nonDesignated: ["卫生所", "卫生室", "卫生院", "卫生服务中心", "服务站", "诊所", "门诊部", "疾控"]
};
let designatedHospitalKeywords = sanitizeHospitalKeywords(DEFAULT_HOSPITAL_KEYWORDS.designated);
let nonDesignatedHospitalKeywords = sanitizeHospitalKeywords(DEFAULT_HOSPITAL_KEYWORDS.nonDesignated);
let suppressAutoCopyUntil = 0;
let accidentOpenCaseNo = "";
let accidentOpenAttempts = 0;
let accidentOpenInProgress = false;
let accidentOpenedCaseNo = "";
let hospitalRemarkHandledKey = "";
let accidentOpenFailedCaseNo = "";
const FIELD_ORIGIN = {};

initAutoCollector();
loadHospitalKeywords();
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== "sync" || !changes[HOSPITAL_KEYWORDS_STORAGE_KEY]) return;
  applyHospitalKeywords(changes[HOSPITAL_KEYWORDS_STORAGE_KEY].newValue);
  scheduleRenderAutoPanel(300);
});
document.addEventListener("click", handleDocumentClick, true);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "COLLECT_CLAIM_FIELDS") {
    collectMergedFields().then(data => sendResponse({ data }));
    return true;
  }
  if (message?.type === "COLLECT_DEBUG_REPORT") {
    buildDebugReport().then(report => sendResponse({ report }));
    return true;
  }
});

async function collectMergedFields() {
  const pageData = collectClaimFields();
  return withCollectorStorageLock(async () => {
    const stored = await chrome.storage.local.get([STORAGE_KEY, SKIPPED_CASE_KEY]);
    let merged = { ...(stored[STORAGE_KEY] || {}) };

    // Background tabs may read the active case, but must never write stale fields back.
    if (document.visibilityState !== "visible") {
      window.__claimCollectorData = merged;
      return merged;
    }

    const newCaseNo = cleanValue(pageData[N.caseNo] || "");
    const skipped = stored[SKIPPED_CASE_KEY] || {};
    if (newCaseNo && skipped.caseNo === newCaseNo) {
      window.__claimCollectorData = {};
      return {};
    }
    if (newCaseNo && skipped.caseNo && skipped.caseNo !== newCaseNo) {
      await chrome.storage.local.remove(SKIPPED_CASE_KEY);
    }

    const oldCaseNo = cleanValue(merged[N.caseNo] || "");
    if (!newCaseNo && !oldCaseNo) {
      window.__claimCollectorData = merged;
      return merged;
    }
    if (newCaseNo && oldCaseNo && newCaseNo !== oldCaseNo) {
      merged = {};
      for (const key of Object.keys(FIELD_ORIGIN)) delete FIELD_ORIGIN[key];
      await chrome.storage.local.remove(AUTO_COPY_KEY);
    }

    sanitizeMergedData(merged);

    const suppliedNow = new Set();
    for (const field of FIELDS) {
      const value = cleanValue(pageData[field] || "");
      if (value) {
        merged[field] = value;
        suppliedNow.add(field);
      }
    }
    // 医院名来源随“出险地点”一起更新；页面没读到就保留缓存里的来源。
    if (cleanValue(pageData[N.place] || "")) {
      if (pageData.__placeSource) merged.__placeSource = pageData.__placeSource;
      else delete merged.__placeSource;
    }
    // 本次页面没有读到、但缓存里仍有值的字段：标注为"沿用上次"，
    // 面板上可见，避免把上一状态的值当成本次读到的值。
    for (const field of FIELDS) {
      if (!cleanValue(merged[field] || "")) {
        delete FIELD_ORIGIN[field];
        continue;
      }
      FIELD_ORIGIN[field] = suppliedNow.has(field) ? "page" : "kept";
    }

    sanitizeMergedData(merged);
    const mergedCaseNo = cleanValue(merged[N.caseNo] || "");
    const confirmCaseNo = cleanValue(merged.__confirmCaseNo || "");
    if (merged.__confirmRequested === true && (!mergedCaseNo || confirmCaseNo !== mergedCaseNo)) {
      delete merged.__confirmRequested;
      delete merged.__confirmCaseNo;
    }
    merged.__updatedAt = new Date().toISOString();
    await chrome.storage.local.set({ [STORAGE_KEY]: merged });
    return merged;
  });
}

async function withCollectorStorageLock(task) {
  if (navigator.locks?.request) {
    return navigator.locks.request("claim-field-collector-storage-v17-1", { mode: "exclusive" }, task);
  }
  return task();
}

function collectClaimFields() {
  const pageText = normalizeText(document.body?.innerText || "");
  const pairs = collectLabelValuePairs();
  const data = {};
  const pageKind = getPageKind();

  if (pageKind === "contractor") {
    data[N.holder] = findPolicyHolder(pairs, pageText);
    return data;
  }

  if (pageKind === "renew") {
    data[N.agent] = findAgentName(pairs, pageText);
    return data;
  }

  if (pageKind !== "firstApprove") return data;

  data[N.caseNo] = findCaseNo(pageText, pairs);
  data[N.insured] = findInsuredName(pairs, pageText);
  const hospital = findHospital(pairs, pageText);
  data[N.place] = hospital.value;
  // 记录来源：治疗医院/医院名称 才是医院，出险地点只是兜底地址，判定规则不同。
  if (hospital.value) data.__placeSource = hospital.source;
  data[N.claimType] = findClaimType();
  data[N.caseType] = findCaseType();
  data[N.agent] = findAgentName(pairs, pageText);
  return data;
}

function collectLabelValuePairs() {
  const pairs = [];
  pairs.push(...collectControlPairs());
  pairs.push(...collectTablePairs());
  pairs.push(...collectTextPairs());
  return dedupePairs(pairs);
}

function collectControlPairs() {
  const pairs = [];
  for (const control of document.querySelectorAll("input, textarea, select")) {
    const value = getControlValue(control);
    if (!value) continue;
    const label = findControlLabel(control);
    pairs.push({ section: findSectionTitle(control), label, value, source: "control" });
  }
  return pairs;
}

function collectTablePairs() {
  const pairs = [];
  for (const table of document.querySelectorAll("table")) {
    const rows = [...table.querySelectorAll("tr")].map(row =>
      [...row.children].map(cell => normalizeText(cell.innerText || cell.textContent || ""))
    ).filter(row => row.some(Boolean));
    if (rows.length < 2) continue;
    const headers = rows[0];
    for (const row of rows.slice(1, 8)) {
      headers.forEach((header, index) => {
        if (header && row[index]) {
          pairs.push({ section: findSectionTitle(table), label: header, value: row[index], source: "table" });
        }
      });
    }
  }
  return pairs;
}

function collectTextPairs() {
  const text = normalizeText(document.body?.innerText || "");
  const labels = [
    "\u7acb\u6848\u53f7", "\u6848\u4ef6\u53f7", "\u5ba2\u6237\u59d3\u540d", "\u59d3\u540d",
    "\u6cbb\u7597\u533b\u9662", "\u533b\u9662\u540d\u79f0", "\u51fa\u9669\u5730\u70b9",
    "\u6295\u4fdd\u4eba\u59d3\u540d", "\u6295\u4fdd\u4eba", "\u7eed\u671f\u4ea4\u8d39\u6237\u540d",
    "\u534f\u529e\u4eba", "\u534f\u540c\u4eba", "\u4e1a\u52a1\u5458\u7f16\u7801"
  ];
  const pairs = [];
  for (const label of labels) {
    const escaped = escapeRegExp(label);
    const re = new RegExp(`${escaped}\\s*[:\uff1a]?\\s*([^\\s]{1,40})`, "g");
    for (const match of text.matchAll(re)) {
      const value = cleanValue(match[1] || "");
      if (value && value !== label) pairs.push({ section: "", label, value, source: "text" });
    }
  }
  return pairs;
}

function findCaseNo(pageText, pairs) {
  const pairValue = findPairValue(pairs, pair =>
    /(\u7acb\u6848\u53f7|\u6848\u4ef6\u53f7|\u6848\u53f7)/.test(pair.label) && /^LA\d{18}$/.test(cleanValue(pair.value))
  );
  if (pairValue) return pairValue;
  const match = pageText.match(/LA\d{18}/);
  return match ? match[0] : "";
}

function findInsuredName(pairs, pageText) {
  const customer = findPairValue(pairs, pair =>
    pair.label === "\u5ba2\u6237\u59d3\u540d" && isPersonName(pair.value)
  );
  if (customer) return customer;

  const insured = findPairValue(pairs, pair =>
    /(\u51fa\u9669\u4eba|\u88ab\u4fdd\u4eba\u59d3\u540d|\u88ab\u4fdd\u9669\u4eba|\u88ab\u4fdd\u4eba)/.test(pair.label) && isPersonName(pair.value)
  );
  if (insured) return insured;

  const match = pageText.match(/\u5ba2\u6237\u59d3\u540d\s*[:\uff1a]?\s*([\u4e00-\u9fa5]{2,4})/);
  return match && isPersonName(match[1]) ? match[1] : "";
}

// 医院名称是人工填写的：只要有值就直接采用，不再用“像不像医院”去筛，
// 否则疾控中心、防疫站这类名称会被跳过，错误地退到出险地点。
function looksLikeHospitalNameValue(text) {
  const value = cleanValue(text);
  if (!value) return false;
  if (isOtherHospitalValue(value) || isPlaceholderValue(value) || isTableHeaderNoise(value)) return false;
  // “01--门诊 / 02-住院”这类是治疗情况的选项，不是医院名。
  if (/^\d+\s*[-—–－]{1,2}/.test(value)) return false;
  return true;
}

// 医院名称末尾常带句号，写进表格前去掉。
function cleanHospitalName(text) {
  return cleanValue(text).replace(/[。．.，,；;、]+$/, "");
}

// 医院名称采集优先级：治疗医院（真实医院）→ 医院名称 → 出险地点兜底。
// 返回 { value, source }，source 用于判定时区分“医院名”与“地址”。
function findHospital(pairs, pageText) {
  const treatmentHospitalByLabel = findControlValueByVisibleLabel(
    "\u6cbb\u7597\u533b\u9662",
    value => isOtherHospitalValue(value) || looksLikeMedicalPlace(value)
  );
  const treatmentHospital = treatmentHospitalByLabel || findPairValue(pairs, pair =>
    pair.label === "\u6cbb\u7597\u533b\u9662" &&
    (isOtherHospitalValue(pair.value) || looksLikeMedicalPlace(pair.value))
  );
  // “本代码表中不存在的其他医院”不是医院名，必须继续退到医院名称。
  if (treatmentHospital && !isOtherHospitalValue(treatmentHospital)) {
    return { value: cleanHospitalName(treatmentHospital), source: "treatmentHospital" };
  }

  const hospitalNameByLabel = findControlValueByVisibleLabel("\u533b\u9662\u540d\u79f0", looksLikeHospitalNameValue);
  if (hospitalNameByLabel) return { value: cleanHospitalName(hospitalNameByLabel), source: "hospitalName" };

  const hospitalName = findPairValue(pairs, pair =>
    pair.label === "\u533b\u9662\u540d\u79f0" && looksLikeHospitalNameValue(pair.value)
  );
  if (hospitalName) return { value: cleanHospitalName(hospitalName), source: "hospitalName" };

  const accidentPlaceByLabel = findControlValueByVisibleLabel("\u51fa\u9669\u5730\u70b9", looksLikeAccidentPlace);
  if (accidentPlaceByLabel) return { value: accidentPlaceByLabel, source: "accidentPlace" };

  const placeField = findPairValue(pairs, pair =>
    /(\u533b\u7597\u673a\u6784|\u51fa\u9669\u5730\u70b9|\u51fa\u73b0\u5730\u70b9)/.test(pair.label) &&
    looksLikeAccidentPlace(pair.value)
  );
  if (placeField) return { value: placeField, source: "accidentPlace" };

  const nearAccidentPlace = findMedicalPlaceNearLabel(pageText, "\u51fa\u9669\u5730\u70b9");
  if (nearAccidentPlace) return { value: nearAccidentPlace, source: "accidentPlace" };

  return { value: "", source: "" };
}

function normalizeHospitalForMatch(text) {
  return cleanValue(text)
    .replace(/[()（）【】\[\]，。；;、]/g, "")
    .replace(/\u6cb3\u5357\u7701/g, "")
    .replace(/\u6d1b\u9633\u5e02/g, "\u6d1b\u9633")
    .replace(/\u5b5f\u6d25(?:\u53bf|\u533a)/g, "\u5b5f\u6d25")
    .replace(/\u5043\u5e08(?:\u5e02|\u533a)/g, "\u5043\u5e08")
    .replace(/\u4f0a\u5ddd\u53bf/g, "\u4f0a\u5ddd")
    .replace(/\u4e2d\u533b\u533b\u9662/g, "\u4e2d\u533b\u9662")
    .replace(/\u4e2d\u56fd\u4eba\u6c11\u89e3\u653e\u519b/g, "\u89e3\u653e\u519b")
    .replace(/\u7b2c?\u4e5d\u516b\u4e5d/g, "989");
}

function normalizeFullWidthDigits(text) {
  return String(text || "").replace(/[\uff10-\uff19]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  );
}

function sanitizeHospitalKeywords(list) {
  const seen = new Set();
  const output = [];
  for (const item of Array.isArray(list) ? list : []) {
    const value = cleanValue(item);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    output.push(value);
  }
  return output.slice(0, 100);
}

function matchDesignatedKeyword(text) {
  const value = normalizeFullWidthDigits(cleanValue(text));
  if (!value) return "";
  return designatedHospitalKeywords.find(keyword => value.includes(keyword)) || "";
}

function matchNonDesignatedKeyword(text) {
  const value = normalizeFullWidthDigits(cleanValue(text));
  if (!value) return "";
  return nonDesignatedHospitalKeywords.find(keyword => value.includes(keyword)) || "";
}

// 设置页保存后，正在打开的理赔页也会立刻用上新关键字，不用刷新。
function applyHospitalKeywords(value) {
  if (!value || !Array.isArray(value.designated) || !Array.isArray(value.nonDesignated)) return;
  designatedHospitalKeywords = sanitizeHospitalKeywords(value.designated);
  nonDesignatedHospitalKeywords = sanitizeHospitalKeywords(value.nonDesignated);
  // 关键字变了，之前按旧规则“已处理”的案件要重新判断。
  hospitalRemarkHandledKey = "";
}

async function loadHospitalKeywords() {
  try {
    const stored = await chrome.storage.sync.get(HOSPITAL_KEYWORDS_STORAGE_KEY);
    applyHospitalKeywords(stored?.[HOSPITAL_KEYWORDS_STORAGE_KEY]);
  } catch (_) {
    // 读不到就用默认关键字，不影响采集。
  }
  scheduleRenderAutoPanel(300);
}

function getHospitalVerdict(hospital, placeSource) {
  const value = cleanValue(hospital || "");
  if (!value) {
    return { level: "unknown", text: "未采集到出险地点，无法判定定点/非定点", matched: "" };
  }
  // 出险地点兜底的是地址，不是医院名称；按非定点处理，避免地址里的“人民路”等被误判成定点。
  if (placeSource === "accidentPlace") {
    return {
      level: "nonDesignated",
      text: "未取到医院名称，按非定点处理；需要备注\u201c" + NON_DESIGNATED_HOSPITAL_REMARK + "\u201d",
      matched: ""
    };
  }
  // 基层机构优先：社区卫生服务中心、中心卫生院等虽然带“中心”，仍按非定点。
  const clinic = matchNonDesignatedKeyword(value);
  if (clinic) {
    return {
      level: "nonDesignated",
      text: "非定点医院，需要备注\u201c" + NON_DESIGNATED_HOSPITAL_REMARK + "\u201d",
      matched: "",
      clinic
    };
  }
  const matched = matchDesignatedKeyword(value);
  if (matched) {
    return { level: "designated", text: "定点医院（命中关键字\u201c" + matched + "\u201d），无需填写备注", matched };
  }
  return { level: "nonDesignated", text: "非定点医院，需要备注\u201c" + NON_DESIGNATED_HOSPITAL_REMARK + "\u201d", matched: "" };
}

function normalizeLabelText(text) {
  return cleanValue(text).replace(/^[*＊]+/, "").replace(/[*:：]+$/, "");
}

// 优先按 label 所在的那一格/表单项绑定输入框，避免按坐标把隔壁字段（如治疗情况）的值算进来。
function findControlInLabelContainer(label, validator) {
  const htmlFor = typeof label.getAttribute === "function" ? label.getAttribute("for") : "";
  if (htmlFor && typeof document.getElementById === "function") {
    const linked = document.getElementById(htmlFor);
    if (linked) {
      const value = getControlValue(linked);
      if (value && validator(value)) return cleanValue(value);
    }
  }

  let node = label.parentElement;
  for (let depth = 0; depth < 5 && node; depth += 1) {
    const controls = [...node.querySelectorAll("input, textarea, select")]
      .filter(control => {
        const rect = control.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
    if (controls.length === 1) {
      const value = getControlValue(controls[0]);
      if (value && validator(value)) return cleanValue(value);
    }
    node = node.parentElement;
  }
  return "";
}

function findControlValueByVisibleLabel(labelText, validator) {
  const labels = [...document.querySelectorAll("label, span, div, td, th")]
    .filter(element => normalizeLabelText(element.innerText || element.textContent || "") === labelText);
  const controls = [...document.querySelectorAll("input, textarea, select")]
    .map(control => ({ control, value: getControlValue(control), rect: control.getBoundingClientRect() }))
    .filter(item => item.value && item.rect.width > 0 && item.rect.height > 0);

  // 1. 结构绑定优先：label 自己的表单项/单元格里只有一个控件时，直接用它。
  for (const label of labels) {
    const structural = findControlInLabelContainer(label, validator);
    if (structural) return structural;
  }

  // 2. 退回按坐标找最近控件；最近的不合法就继续看下一个，而不是整个标签放弃。
  for (const label of labels) {
    const rect = label.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const labelMiddle = rect.top + rect.height / 2;
    const candidates = controls
      .map(item => ({
        ...item,
        dy: Math.abs((item.rect.top + item.rect.height / 2) - labelMiddle),
        dx: item.rect.left - rect.right
      }))
      .filter(item => item.dy < 36 && item.dx > -20)
      .sort((a, b) => (a.dy + Math.max(a.dx, 0) / 10) - (b.dy + Math.max(b.dx, 0) / 10));
    for (const candidate of candidates) {
      if (validator(candidate.value)) return cleanValue(candidate.value);
    }
  }
  return "";
}

function findMedicalPlaceNearLabel(pageText, label) {
  const index = pageText.indexOf(label);
  if (index < 0) return "";
  const area = pageText.slice(index + label.length, index + label.length + 500);
  return findFirstMedicalPlace(area);
}

function findFirstMedicalPlace(text) {
  const re = /[\u4e00-\u9fa5]{2,40}\u533b\u9662[\u4e00-\u9fa5]{0,12}(?:\u5206\u9662|\u9662\u533a)|[\u4e00-\u9fa5]{2,40}(?:\u533b\u9662|\u536b\u751f\u9662|\u536b\u751f\u6240|\u536b\u751f\u5ba4|\u793e\u533a\u536b\u751f\u670d\u52a1\u4e2d\u5fc3|\u793e\u533a\u536b\u751f\u7ad9|\u5987\u5e7c\u4fdd\u5065\u9662|\u5987\u5e7c|\u4fdd\u5065\u9662|\u75be\u63a7\u4e2d\u5fc3|\u4e2d\u533b\u9662|\u4eba\u6c11\u533b\u9662|\u4e2d\u5fc3\u533b\u9662|\u95e8\u8bca\u90e8|\u8bca\u6240)/g;
  for (const match of String(text || "").matchAll(re)) {
    const value = cleanValue(match[0]);
    if (looksLikeMedicalPlace(value)) return value;
  }
  return "";
}

function findPolicyHolder(pairs, pageText) {
  const holderSectionMatch = pageText.match(/\u6295\u4fdd\u4eba\u4fe1\u606f[\s\S]{0,800}?\u59d3\u540d\s*[:\uff1a]?\s*([\u4e00-\u9fa5]{2,4})/);
  if (holderSectionMatch && isPersonName(holderSectionMatch[1])) return holderSectionMatch[1];

  const holderSection = findPairValue(pairs, pair =>
    pair.section.includes("\u6295\u4fdd\u4eba\u4fe1\u606f") && pair.label === "\u59d3\u540d" && isPersonName(pair.value)
  );
  if (holderSection) return holderSection;

  const byLabel = findPairValue(pairs, pair =>
    /(\u6295\u4fdd\u4eba\u59d3\u540d|\u6295\u4fdd\u4eba|\u7eed\u671f\u4ea4\u8d39\u6237\u540d|\u4ea4\u8d39\u6237\u540d)/.test(pair.label) && isPersonName(pair.value)
  );
  if (byLabel) return byLabel;

  const nameOnPolicyPage = findPairValue(pairs, pair =>
    isPolicyInfoPage(pageText) && pair.label === "\u59d3\u540d" && isPersonName(pair.value)
  );
  if (nameOnPolicyPage) return nameOnPolicyPage;

  const match = pageText.match(/\u59d3\u540d\s*[:\uff1a]\s*([\u4e00-\u9fa5]{2,4})/);
  return match && isPersonName(match[1]) ? match[1] : "";
}

function findAgentName(pairs, pageText) {
  const cooperator = findPairValue(pairs, pair =>
    /(\u534f\u529e\u4eba|\u534f\u540c\u4eba)/.test(pair.label) && extractChineseName(pair.value)
  );
  if (cooperator) return extractChineseName(cooperator);

  const cooperatorMatch = pageText.match(/(?:\u534f\u529e\u4eba|\u534f\u540c\u4eba)\s*[:\uff1a]?\s*(?:\d+[-\uff0d\u2014])?([\u4e00-\u9fa5]{2,4})/);
  if (cooperatorMatch && isPersonName(cooperatorMatch[1])) return cooperatorMatch[1];

  const codePair = findPairValue(pairs, pair =>
    pair.label.includes("\u4e1a\u52a1\u5458\u7f16\u7801") && /[-\uff0d\u2014][\u4e00-\u9fa5]{2,4}/.test(pair.value)
  );
  if (codePair) return extractChineseNameAfterDash(codePair);

  const codeMatch = pageText.match(/\u4e1a\u52a1\u5458\u7f16\u7801\s*[:\uff1a]?\s*\d+[-\uff0d\u2014]([\u4e00-\u9fa5]{2,4})/);
  if (codeMatch && isPersonName(codeMatch[1])) return codeMatch[1];

  return "";
}

function findClaimType() {
  const selected = findSelectedOptionTexts([
    "\u8eab\u6545",
    "\u75be\u75c5",
    "\u533b\u7597",
    "\u4f24\u6b8b/\u9ad8\u6b8b/\u5168\u6b8b",
    "\u62a4\u7406"
  ]);
  if (selected.length === 0) return "";
  return selected.length === 1 && selected[0] === "\u533b\u7597" ? "\u533b\u7597" : "\u975e\u533b\u7597";
}

function findCaseType() {
  const selected = findSelectedOptionTexts(["\u666e\u901a\u6848\u4ef6", "\u7b80\u6613\u6848\u4ef6"]);
  if (selected.includes("\u666e\u901a\u6848\u4ef6")) return "\u666e\u901a";
  if (selected.includes("\u7b80\u6613\u6848\u4ef6")) return "\u7b80\u6613";
  return "";
}

function findSelectedOptionTexts(optionTexts) {
  return optionTexts.filter(optionText => isOptionSelected(optionText));
}

function isOptionSelected(optionText) {
  const candidates = [...document.querySelectorAll("label, span, div")]
    .filter(element => cleanValue(element.innerText || element.textContent || "") === optionText);

  for (const element of candidates) {
    let node = element;
    for (let i = 0; i < 7 && node; i += 1) {
      if (node.getAttribute?.("aria-checked") === "true") return true;
      if (node.classList?.contains("is-checked")) return true;
      const input = node.matches?.("input[type='checkbox'],input[type='radio']")
        ? node
        : node.querySelector?.("input[type='checkbox'],input[type='radio']");
      if (input?.checked) return true;
      node = node.parentElement;
    }
  }
  return false;
}

function findPairValue(pairs, predicate) {
  for (const pair of pairs) {
    const value = cleanValue(pair.value);
    if (!value || isPlaceholderValue(value)) continue;
    if (predicate({ ...pair, value })) return value;
  }
  return "";
}

function getControlValue(control) {
  if (control.tagName === "SELECT") {
    const selected = control.options?.[control.selectedIndex];
    return cleanValue(selected?.textContent || control.value || "");
  }
  return cleanValue(control.value || control.getAttribute("value") || "");
}

function findControlLabel(control) {
  const aria = cleanValue(control.getAttribute("aria-label") || "");
  if (aria) return aria;

  const id = control.id;
  if (id) {
    const label = document.querySelector(`label[for="${cssEscape(id)}"]`);
    if (label) return cleanValue(label.innerText || label.textContent || "");
  }

  const wrappers = [];
  let node = control;
  for (let i = 0; i < 5 && node; i += 1) {
    wrappers.push(node);
    node = node.parentElement;
  }
  for (const wrapper of wrappers) {
    const text = normalizeText(wrapper.innerText || "");
    const value = getControlValue(control);
    const label = text.replace(value, "").replace(/[*:：]/g, " ").trim();
    const useful = pickUsefulLabel(label);
    if (useful) return useful;
  }

  const nearby = [];
  let previous = control.previousElementSibling;
  for (let i = 0; i < 4 && previous; i += 1) {
    nearby.unshift(cleanValue(previous.innerText || previous.textContent || ""));
    previous = previous.previousElementSibling;
  }
  return pickUsefulLabel(nearby.join(" "));
}

function pickUsefulLabel(text) {
  const value = normalizeText(text);
  const labels = [
    "\u7acb\u6848\u53f7", "\u6848\u4ef6\u53f7", "\u5ba2\u6237\u59d3\u540d", "\u59d3\u540d",
    "\u6cbb\u7597\u533b\u9662", "\u533b\u9662\u540d\u79f0", "\u6295\u4fdd\u4eba", "\u7eed\u671f\u4ea4\u8d39\u6237\u540d",
    "\u534f\u529e\u4eba", "\u534f\u540c\u4eba", "\u4e1a\u52a1\u5458\u7f16\u7801"
  ];
  return labels.find(label => value.includes(label)) || value.slice(0, 20);
}

function findSectionTitle(element) {
  let node = element;
  for (let i = 0; i < 8 && node; i += 1) {
    const text = normalizeText(node.innerText || "");
    const match = text.match(/(\u5ba2\u6237\u4fe1\u606f|\u7533\u8bf7\u4eba\u4fe1\u606f|\u51fa\u9669\u4fe1\u606f|\u6295\u4fdd\u4eba\u4fe1\u606f|\u4fdd\u5355\u4fe1\u606f|\u5408\u540c\u53ca\u7eed\u671f\u4ea4\u8d39\u4fe1\u606f|\u6848\u4ef6\u4fe1\u606f)/);
    if (match) return match[1];
    node = node.parentElement;
  }
  return "";
}

function dedupePairs(pairs) {
  const seen = new Set();
  const output = [];
  for (const pair of pairs) {
    const item = {
      section: cleanValue(pair.section || ""),
      label: cleanValue(pair.label || ""),
      value: cleanValue(pair.value || ""),
      source: pair.source || ""
    };
    if (!item.value) continue;
    const key = `${item.section}|${item.label}|${item.value}|${item.source}`;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(item);
  }
  return output;
}

function isTargetPage() {
  return getPageKind() !== "";
}

function getPageKind() {
  // Match the actual endpoint independently of HTTP/HTTPS and query parameters.
  let url;
  try { url = new URL(location.href); } catch (_) { return ""; }
  if (!["http:", "https:"].includes(url.protocol) ||
      url.hostname !== "core.minshenglife.com") return "";
  const path = url.pathname.replace(/\/$/, "");
  if (path === CLAIM_PATH) return "firstApprove";
  if (path === CONTRACTOR_PATH) return "contractor";
  if (path === RENEW_PATH) return "renew";
  return "";
}

function isPolicyInfoPage(pageText) {
  return /(\u4fdd\u5355\u4fe1\u606f\u53ca\u4fdd\u5168\u4fe1\u606f|\u5ba2\u6237\u4fe1\u606f\u8be6\u60c5|\u5408\u540c\u53ca\u7eed\u671f\u4ea4\u8d39\u4fe1\u606f|\u6295\u4fdd\u4eba\u4fe1\u606f|\u7eed\u671f\u4ea4\u8d39\u6237\u540d|\u4e1a\u52a1\u5458\u7f16\u7801)/.test(pageText);
}

function isPersonName(text) {
  const value = cleanValue(text);
  if (!/^[\u4e00-\u9fa5]{2,4}$/.test(value)) return false;
  return !isNonNameLabel(value);
}

function stripBracketSegments(text) {
  return String(text || "").replace(/[（(][^（）()]*[）)]/g, "");
}

function isMedicalPlaceName(value) {
  if (!value) return false;
  // “某某医院分院 / 某某医院郑州院区”：院区和医院之间可能夹地名，不能简单去掉后缀。
  const branch = value.match(/(?:分院|院区)$/);
  if (branch) {
    const head = value.slice(0, branch.index);
    const hospitalIndex = head.lastIndexOf("医院");
    return hospitalIndex >= 2 && /^[\u4e00-\u9fa5A-Za-z0-9]+$/.test(head);
  }
  const suffix = value.match(/(?:疾病预防控制中心|疾控防控中心|疾控中心|防控中心|医院|卫生院|卫生所|卫生室|社区卫生服务中心|社区卫生服务站|社区卫生站|服务站|妇幼保健院|妇幼|保健院|中医院|人民医院|中心医院|门诊部|诊所)$/);
  if (!suffix) return false;
  const name = value.slice(0, suffix.index);
  return name.length >= 2 && /^[\u4e00-\u9fa5A-Za-z0-9]+$/.test(name);
}

function looksLikeMedicalPlace(text) {
  const value = cleanValue(text);
  if (isOtherHospitalValue(value)) return false;
  if (isPlaceholderValue(value) || isTableHeaderNoise(value)) return false;
  if (value.length < 4 || value.length > 60) return false;
  // 页面上的医院名常带括号别名，如“深圳市南山区人民医院（深圳市第六人民医院）”，
  // 带括号不应导致整串被判成“不像医院”。
  return isMedicalPlaceName(value) || isMedicalPlaceName(stripBracketSegments(value));
}

function looksLikeAccidentPlace(text) {
  const value = cleanValue(text);
  if (!value || isPlaceholderValue(value) || isTableHeaderNoise(value) || isOtherHospitalValue(value)) return false;
  if (!/^[\u4e00-\u9fa5]{2,40}$/.test(value)) return false;
  if (/(\u4e8b\u6545\u63cf\u8ff0|\u6cbb\u7597\u60c5\u51b5|\u51fa\u9669\u539f\u56e0|\u4e8b\u4ef6|\u7406\u8d54\u7c7b\u578b|\u533b\u7597\u7ec6\u7c7b)$/.test(value)) return false;
  return true;
}

function isOtherHospitalValue(text) {
  const value = cleanValue(text);
  return value === "\u672c\u4ee3\u7801\u8868\u4e2d\u4e0d\u5b58\u5728\u7684\u5176\u4ed6\u533b\u9662";
}

function extractChineseNameAfterDash(text) {
  const match = cleanValue(text).match(/[-\uff0d\u2014]([\u4e00-\u9fa5]{2,4})$/);
  return match && isPersonName(match[1]) ? match[1] : "";
}

function extractChineseName(text) {
  const value = cleanValue(text);
  const dash = value.match(/[-\uff0d\u2014]([\u4e00-\u9fa5]{2,4})$/);
  if (dash && isPersonName(dash[1])) return dash[1];
  if (isPersonName(value)) return value;
  const embedded = value.match(/([\u4e00-\u9fa5]{2,4})/);
  return embedded && isPersonName(embedded[1]) ? embedded[1] : "";
}

function isPlaceholderValue(text) {
  const value = cleanValue(text);
  if (!value) return true;
  return /^(\u8bf7\u9009\u62e9|\u9009\u62e9\u65e5\u671f|\u8be6\u7ec6\u5730\u5740|\u533b\u9662\u540d\u79f0|\u6cbb\u7597\u533b\u9662|\u533b\u7597\u673a\u6784|\u51fa\u9669\u5730\u70b9|\u4e8b\u4ef6\u53f7|\u5ba2\u6237\u59d3\u540d|\u59d3\u540d|\u4e1a\u52a1\u5458\u7f16\u7801|\u534f\u529e\u4eba|\u534f\u540c\u4eba|\u6295\u4fdd\u4eba|\u88ab\u4fdd\u9669\u4eba|\u6848\u4ef6\u4fe1\u606f|\u5ba2\u6237\u4fe1\u606f|\u4fdd\u5355\u4fe1\u606f)$/.test(value);
}

function isTableHeaderNoise(text) {
  const value = cleanValue(text);
  return /(\u5e8f\u53f7|\u4e8b\u4ef6\u53f7|\u4e8b\u4ef6|\u6cbb\u7597\u533b\u9662|\u6cbb\u7597\u60c5\u51b5|\u4e8b\u6545\u65e5\u671f|\u533b\u7597\u5c31\u8bca\u65e5\u671f|\u75be\u75c5\u786e\u8bca\u65e5\u671f|\u8eab\u6545\u65e5\u671f|\u4f24\u6b8b\u65e5\u671f)/.test(value);
}

function isNonNameLabel(text) {
  const value = cleanValue(text);
  return /^(\u4fe1\u606f|\u6027\u522b|\u672c\u4eba|\u59bb\u5b50|\u4e08\u592b|\u914d\u5076|\u8bc1\u4ef6\u7c7b\u578b|\u8bc1\u4ef6\u53f7\u7801|\u51fa\u751f\u65e5\u671f|\u56fd\u7c4d|\u804c\u4e1a|\u624b\u673a|\u5e74\u9f84|\u6848\u4ef6\u4fe1\u606f|\u5ba2\u6237\u4fe1\u606f|\u7533\u8bf7\u4eba\u4fe1\u606f|\u51fa\u9669\u4fe1\u606f|\u6295\u4fdd\u4eba\u4fe1\u606f|\u4fdd\u5355\u4fe1\u606f|\u4fdd\u5168\u4fe1\u606f|\u5408\u540c\u4fe1\u606f|\u7eed\u671f\u4ea4\u8d39|\u88ab\u4fdd\u9669\u4eba|\u4e1a\u52a1\u5458|\u534f\u529e\u4eba|\u534f\u540c\u4eba|\u521d\u5ba1|\u521d\u5ba1\u8be6\u7ec6\u9875\u9762|\u4fdd\u5355\u4fe1\u606f\u53ca\u4fdd\u5168\u4fe1\u606f|\u95ee\u9898\u4ef6\u56de\u9500)$/.test(value);
}

function sanitizeMergedData(data) {
  if (!data) return;
  // 治疗医院/医院名称是页面里的医院字段：只要取到值就保留，不再用“像不像医院”二次筛掉。
  const fromHospitalField = data.__placeSource === "treatmentHospital" || data.__placeSource === "hospitalName";
  if (data[N.place] && !fromHospitalField && !looksLikeMedicalPlace(data[N.place]) && !looksLikeAccidentPlace(data[N.place])) delete data[N.place];
  if (!data[N.place]) delete data.__placeSource;
  if (data.__placeSource && !["treatmentHospital", "hospitalName", "accidentPlace"].includes(data.__placeSource)) {
    delete data.__placeSource;
  }
  if (data[N.holder] && !isPersonName(data[N.holder])) delete data[N.holder];
  if (data[N.insured] && !isPersonName(data[N.insured])) delete data[N.insured];
  if (data[N.agent] && !isPersonName(data[N.agent])) delete data[N.agent];
  if (data[N.caseNo] && !/^LA\d{18}$/.test(cleanValue(data[N.caseNo]))) delete data[N.caseNo];
  if (data[N.claimType] && !/^(\u533b\u7597|\u975e\u533b\u7597)$/.test(cleanValue(data[N.claimType]))) delete data[N.claimType];
  if (data[N.caseType] && !/^(\u666e\u901a|\u7b80\u6613)$/.test(cleanValue(data[N.caseType]))) delete data[N.caseType];
}

function getMissingFields(data) {
  return FIELDS.filter(field => !cleanValue(data?.[field] || ""));
}

function isMergedComplete(data) {
  return getMissingFields(data).length === 0;
}

function initAutoCollector() {
  if (!isTargetPage()) return;
  if (document.getElementById("claim-field-collector-panel")) return;

  const panel = document.createElement("div");
  panel.id = "claim-field-collector-panel";
  const savedPosition = loadPanelPosition();
  panel.style.cssText = [
    "position:fixed", savedPosition ? `left:${savedPosition.left}px` : "right:18px", savedPosition ? `top:${savedPosition.top}px` : "top:48px", "z-index:2147483647", "width:460px", "display:flex", "flex-direction:column", "box-sizing:border-box", "max-width:100vw", "max-height:100vh",
    "background:#ffffff", "border:1px solid #b9cec7", "box-shadow:0 8px 24px rgba(0,0,0,.18)",
    "border-radius:14px", "font-family:Microsoft YaHei UI,Microsoft YaHei,Arial,sans-serif",
    "font-size:13px", "color:#1f2933", "user-select:text"
  ].join(";");

  panel.innerHTML = `
    <div id="claim-field-collector-drag" style="flex-shrink:0;display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:#193c37;color:white;border-radius:13px 13px 0 0;cursor:move;user-select:none;">
      <strong style="font-size:16px">理赔与保单采集</strong>
      <div style="display:flex;align-items:center;gap:4px;">
        <button id="claim-field-collector-minimize" title="\u6700\u5c0f\u5316" aria-label="\u6700\u5c0f\u5316" style="width:26px;height:24px;border:0;color:inherit;background:transparent;font-size:19px;line-height:20px;cursor:pointer;">\u2212</button>
        <button id="claim-field-collector-close" title="\u5173\u95ed" aria-label="\u5173\u95ed" style="width:26px;height:24px;border:0;color:inherit;background:transparent;font-size:18px;line-height:18px;cursor:pointer;">\u00d7</button>
      </div>
    </div>
    <div id="claim-field-collector-content" style="min-height:0;overflow:auto;flex:1;">
      <div id="claim-field-collector-status" style="padding:12px 16px;color:#30584e;background:#edf5f1;line-height:1.6;">\u5df2\u89e6\u53d1\uff0c\u6b63\u5728\u8bfb\u53d6...</div>
      <div id="claim-field-collector-body" style="padding:5px 16px 8px;"></div>
      <div id="claim-field-collector-actions" style="display:flex;gap:5px;justify-content:flex-end;padding:5px 10px 10px;border-top:1px solid #edf1f5;flex-wrap:wrap;">
        <button id="claim-field-collector-remarks">\u91cd\u8bd5\u5907\u6ce8\u5224\u5b9a</button>
        <button id="claim-field-collector-clear">\u6e05\u7a7a\u7f13\u5b58</button>
        <button id="claim-field-collector-refresh">\u5237\u65b0</button>
        <button id="claim-field-collector-debug">\u590d\u5236\u8c03\u8bd5</button>
        <button id="claim-field-collector-copy">\u590d\u5236\u6574\u5305</button>
      </div>
    </div>
  `;

  document.documentElement.appendChild(panel);
  panel.querySelector("#claim-field-collector-close").addEventListener("click", () => panel.remove());
  panel.querySelector("#claim-field-collector-minimize").addEventListener("click", () => {
    const minimized = panel.dataset.minimized !== "true";
    applyPanelMinimized(panel, minimized);
    savePanelMinimized(minimized);
  });
  panel.querySelector("#claim-field-collector-refresh").addEventListener("click", renderAutoPanel);
  panel.querySelector("#claim-field-collector-copy").addEventListener("click", copyAutoBlock);
  panel.querySelector("#claim-field-collector-remarks").addEventListener("click", retryHospitalRemark);
  panel.querySelector("#claim-field-collector-clear").addEventListener("click", clearMergedData);
  panel.querySelector("#claim-field-collector-debug").addEventListener("click", copyDebugReport);
  panel.querySelectorAll("#claim-field-collector-actions button").forEach(button => {
    button.style.cssText = "font-family:inherit;font-size:12px;white-space:nowrap;flex:0 0 auto;border:1px solid #c7d9d1;border-radius:7px;background:#f1f6f3;color:#214e42;padding:5px 8px;line-height:18px;cursor:pointer;";
  });
  enablePanelResize(panel);
  enablePanelDrag(panel, panel.querySelector("#claim-field-collector-drag"));
  applyPanelMinimized(panel, loadPanelMinimized());

  setTimeout(renderAutoPanel, 300);
  setTimeout(renderAutoPanel, 1200);
  setTimeout(renderAutoPanel, 2500);
  setTimeout(renderAutoPanel, 5000);
  setTimeout(renderAutoPanel, 8000);
}

function remarkHasNonDesignatedText() {
  const control = findAccidentRemarkControl();
  if (!control) return false;
  const value = normalizeText(control.value || control.getAttribute("value") || "");
  return value.includes(NON_DESIGNATED_HOSPITAL_REMARK);
}

function renderHospitalVerdictRow(data) {
  if (getPageKind() !== "firstApprove") return "";
  const verdict = getHospitalVerdict(data?.[N.place], data?.__placeSource);
  const color = verdict.level === "designated"
    ? "#2f7d32"
    : verdict.level === "unknown" ? "#9aa6b2" : "#c62828";
  const caseNo = cleanValue(data?.[N.caseNo] || "");
  const failed = Boolean(caseNo && accidentOpenFailedCaseNo === caseNo);
  const warn = failed
    ? '<div style="margin-top:4px;color:#c62828;font-size:11px;">自动展开\u201c出险信息\u201d已失败，备注未判断。请手动展开后点\u201c重试备注判定\u201d。</div>'
    : "";
  // 旧版本可能已经误填过备注；判定为定点时提示人工核对，避免带着旧句子保存。
  const leftover = verdict.level === "designated" && remarkHasNonDesignatedText()
    ? '<div style="margin-top:4px;color:#b26a00;font-size:11px;">备注里已有\u201c同意非定点医院就医\u201d，但当前判定为定点，请人工删除或核对。</div>'
    : "";
  return `
    <div style="margin-top:6px;padding:6px 8px;border:1px solid #edf1f5;border-radius:4px;color:${color};">
      医院判定：${escapeHtml(verdict.text)}${warn}${leftover}
    </div>
  `;
}

async function renderAutoPanel() {
  const status = document.getElementById("claim-field-collector-status");
  const body = document.getElementById("claim-field-collector-body");
  if (!status || !body) return;

  const data = await collectMergedFields();
  window.__claimCollectorData = data;

  body.innerHTML = FIELDS.map(field => {
    const value = cleanValue(data[field] || "");
    return `
      <div style="display:grid;grid-template-columns:82px 1fr;gap:12px;padding:8px 0;border-bottom:1px solid #edf1f5;">
        <div style="font-weight:600;">${escapeHtml(field)}</div>
        <div style="word-break:break-all;color:${value ? "#1f2933" : "#9aa6b2"};">${escapeHtml(value || "\u672a\u627e\u5230")}</div>
      </div>
    `;
  }).join("") + renderHospitalVerdictRow(data);

  const pageText = normalizeText(document.body?.innerText || "");
  const pageKind = getPageKind();
  if (pageKind === "firstApprove") {
    status.textContent = "\u5df2\u8bfb\u53d6\u521d\u5ba1\u8be6\u60c5\u9875\uff0c\u91c7\u96c6\u7acb\u6848\u53f7\u3001\u51fa\u9669\u4eba\u3001\u51fa\u9669\u5730\u70b9\u3001\u7406\u8d54\u7c7b\u578b\u3001\u6848\u4ef6\u7c7b\u578b\u3001\u534f\u529e\u4eba\u3002";
  } else if (pageKind === "contractor") {
    status.textContent = "客户信息详情";
  } else if (pageKind === "renew") {
    status.textContent = "\u5df2\u8bfb\u53d6\u5408\u540c\u53ca\u7eed\u671f\u7f34\u8d39\u9875\uff0c\u53ea\u91c7\u96c6\u4e1a\u52a1\u5458\u3002";
  }
  const missingAfterConfirm = getMissingFields(data);
  if (data.__confirmRequested === true && missingAfterConfirm.length > 0) {
    status.textContent = `\u5df2\u70b9\u51fb\u4fdd\u5b58\uff0c\u4f46\u4ecd\u7f3a\u5c11\uff1a${missingAfterConfirm.join("\u3001")}\uff0c\u8865\u9f50\u540e\u5c06\u81ea\u52a8\u590d\u5236\u6574\u5305\u3002`;
  }
  if (pageKind === "firstApprove") {
    const opened = await maybeOpenAccidentInformation(data);
    if (opened) status.textContent = "\u5df2\u81ea\u52a8\u70b9\u5f00\u51fa\u9669\u4fe1\u606f\uff0c\u6b63\u5728\u91cd\u65b0\u8bfb\u53d6\u6cbb\u7597\u533b\u9662\u3002";
    const remarkResult = opened ? "" : maybeFillNonDesignatedHospitalRemark(data);
    if (remarkResult === "filled") {
      status.textContent = `\u5df2\u8bc6\u522b\u4e3a\u975e\u5b9a\u70b9\u533b\u9662\uff0c\u5df2\u81ea\u52a8\u586b\u5199\u5907\u6ce8\u201c${NON_DESIGNATED_HOSPITAL_REMARK}\u201d\u3002`;
    }
  }
  const submitted = await autoCopyIfComplete(data);
  if (submitted) body.innerHTML = "";
}

async function handleDocumentClick(event) {
  if (getPageKind() !== "firstApprove") return;
  if (!isSaveButtonClick(event)) return;

  const data = await collectMergedFields();
  const confirmCaseNo = cleanValue(data[N.caseNo] || "");
  data.__confirmRequested = true;
  data.__confirmCaseNo = confirmCaseNo;
  data.__updatedAt = new Date().toISOString();
  await withCollectorStorageLock(async () => {
    await chrome.storage.local.set({ [STORAGE_KEY]: data });
  });

  const missing = getMissingFields(data);
  if (missing.length > 0) {
    alert(`\u4fe1\u606f\u5c1a\u672a\u83b7\u53d6\u5b8c\u6bd5\uff0c\u8bf7\u7ee7\u7eed\u5ba1\u6838\u3002\n\n\u7f3a\u5c11\uff1a${missing.join("\u3001")}`);
    const status = document.getElementById("claim-field-collector-status");
    if (status) status.textContent = `\u5df2\u70b9\u51fb\u4fdd\u5b58\uff0c\u4f46\u4ecd\u7f3a\u5c11\uff1a${missing.join("\u3001")}\uff0c\u8865\u9f50\u540e\u5c06\u81ea\u52a8\u590d\u5236\u6574\u5305\u3002`;
    await renderAutoPanel();
    return;
  }

  const submitted = await autoCopyIfComplete(data);
  if (!submitted) await renderAutoPanel();
}

function isSaveButtonClick(event) {
  const target = event.target;
  if (!target?.closest) return false;
  const button = target.closest("button,.el-button,[role='button']");
  if (!button) return false;
  if (!isVisible(button)) return false;
  return cleanValue(button.innerText || button.textContent || button.value || "") === "\u4fdd\u5b58";
}

function isVisible(element) {
  const rect = element.getBoundingClientRect();
  const style = window.getComputedStyle(element);
  return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
}

function loadPanelPosition() {
  try {
    const raw = localStorage.getItem("claimFieldCollectorPanelPosition");
    if (!raw) return null;
    const value = JSON.parse(raw);
    const left = Math.max(0, Math.min(Number(value.left) || 0, window.innerWidth - 120));
    const top = Math.max(0, Math.min(Number(value.top) || 0, window.innerHeight - 80));
    return { left, top };
  } catch {
    return null;
  }
}

function savePanelPosition(left, top) {
  try {
    localStorage.setItem("claimFieldCollectorPanelPosition", JSON.stringify({ left, top }));
  } catch {
    // Ignore storage failures; dragging still works for the current page.
  }
}

async function maybeOpenAccidentInformation(data) {
  if (accidentOpenInProgress || document.visibilityState !== "visible") return false;
  const caseNo = cleanValue(data?.[N.caseNo] || "");
  if (!caseNo) return false;
  if (accidentOpenCaseNo !== caseNo) {
    accidentOpenCaseNo = caseNo;
    accidentOpenAttempts = 0;
    accidentOpenFailedCaseNo = "";
  }
  if (accidentOpenedCaseNo === caseNo) return false;
  if (accidentOpenAttempts >= 3) {
    // 放弃自动展开：必须留痕，否则备注会静默漏填而用户毫无察觉。
    accidentOpenFailedCaseNo = caseNo;
    return false;
  }

  const heading = [...document.querySelectorAll("div,span,h1,h2,h3,h4")]
    .filter(element => cleanValue(element.innerText || element.textContent || "") === "\u51fa\u9669\u4fe1\u606f" && isVisible(element))
    .sort((a, b) => a.children.length - b.children.length)[0];
  if (!heading) return false;

  accidentOpenInProgress = true;
  accidentOpenAttempts += 1;
  try {
    heading.scrollIntoView({ block: "center", inline: "nearest" });
    let section = findAccidentSection(heading);
    let firstRow = findFirstVisibleDataRow(section);
    if (!firstRow) {
      const headerTarget = heading.closest("button,a,[role='button'],.el-collapse-item__header") || heading;
      dispatchCollectorClick(headerTarget);
      await delay(500);
      section = findAccidentSection(heading);
      firstRow = findFirstVisibleDataRow(section);
    }
    if (!firstRow) return false;

    firstRow.scrollIntoView({ block: "center", inline: "nearest" });
    dispatchCollectorClick(firstRow.querySelector("td") || firstRow);
    accidentOpenedCaseNo = caseNo;
    accidentOpenFailedCaseNo = "";
    scheduleRenderAutoPanel(700);
    setTimeout(() => scheduleRenderAutoPanel(500), 1400);
    return true;
  } finally {
    accidentOpenInProgress = false;
  }
}

function maybeFillNonDesignatedHospitalRemark(data) {
  if (document.visibilityState !== "visible" || getPageKind() !== "firstApprove") return "";
  const caseNo = cleanValue(data?.[N.caseNo] || "");
  const hospital = cleanValue(data?.[N.place] || "");
  // 不再要求"自动展开成功"：备注控件本来就要求可见的 textarea，
  // 用户手动展开后同样应该能补填。
  if (!caseNo || !hospital) return "";

  const handledKey = `${caseNo}|${normalizeHospitalForMatch(hospital)}`;
  if (hospitalRemarkHandledKey === handledKey) return "";
  if (getHospitalVerdict(hospital, data?.__placeSource).level === "designated") {
    hospitalRemarkHandledKey = handledKey;
    return "designated";
  }

  const control = findAccidentRemarkControl();
  if (!control) return "";
  const currentValue = normalizeText(control.value || control.getAttribute("value") || "");
  if (currentValue.includes(NON_DESIGNATED_HOSPITAL_REMARK)) {
    hospitalRemarkHandledKey = handledKey;
    return "already-filled";
  }

  const separator = currentValue && !/[\uff0c\u3002\uff1b;]$/.test(currentValue) ? "\uff1b" : "";
  const nextValue = `${currentValue}${separator}${NON_DESIGNATED_HOSPITAL_REMARK}`;
  setNativeControlValue(control, nextValue);
  hospitalRemarkHandledKey = handledKey;
  return "filled";
}

function findAccidentRemarkControl() {
  const heading = [...document.querySelectorAll("div,span,h1,h2,h3,h4")]
    .filter(element => cleanValue(element.innerText || element.textContent || "") === "\u51fa\u9669\u4fe1\u606f" && isVisible(element))
    .sort((a, b) => a.children.length - b.children.length)[0];
  if (!heading) return null;

  const section = findAccidentSection(heading);
  if (!section) return null;
  const labels = [...section.querySelectorAll("label,span,div,td,th")]
    .filter(element => cleanValue(element.innerText || element.textContent || "") === "\u5907\u6ce8" && isVisible(element));
  // 备注在当前页面固定为多行文本框。只匹配 textarea，避免父级布局容器
  // 同时包含“出险地点”输入框时误写到前一个 input。
  const controls = [...section.querySelectorAll("textarea")]
    .filter(control => isVisible(control));

  for (const label of labels) {
    const formItem = label.closest(".el-form-item");
    if (formItem && section.contains(formItem)) {
      const related = [...formItem.querySelectorAll("textarea")].find(control => isVisible(control));
      if (related) return related;
    }

    const labelRect = label.getBoundingClientRect();
    const labelMiddle = labelRect.top + labelRect.height / 2;
    const nearest = controls
      .map(control => {
        const rect = control.getBoundingClientRect();
        return {
          control,
          dy: Math.abs((rect.top + rect.height / 2) - labelMiddle),
          dx: rect.left - labelRect.right
        };
      })
      .filter(item => item.dy < 55 && item.dx > -30)
      .sort((a, b) => (a.dy + Math.max(a.dx, 0) / 12) - (b.dy + Math.max(b.dx, 0) / 12))[0];
    if (nearest) return nearest.control;
  }
  return null;
}

function setNativeControlValue(control, value) {
  const prototype = control.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (setter) setter.call(control, value);
  else control.value = value;
  control.dispatchEvent(new Event("input", { bubbles: true }));
  control.dispatchEvent(new Event("change", { bubbles: true }));
  control.dispatchEvent(new Event("blur", { bubbles: true }));
}

function findAccidentSection(heading) {
  const direct = heading.closest(".el-card,.el-collapse-item,section,[class*='card'],[class*='panel']");
  if (direct) return direct;
  let node = heading.parentElement;
  for (let depth = 0; node && depth < 5; depth += 1, node = node.parentElement) {
    if (node.querySelector("table")) return node;
  }
  return heading.parentElement;
}

function findFirstVisibleDataRow(section) {
  if (!section) return null;
  return [...section.querySelectorAll("table tbody tr, table tr")]
    .find(row => row.querySelector("td") && isVisible(row));
}

function dispatchCollectorClick(target) {
  if (!target?.isConnected) return false;
  target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
  target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
  return true;
}

function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function loadPanelMinimized() {
  try {
    return localStorage.getItem("claimFieldCollectorPanelMinimized") === "1";
  } catch {
    return false;
  }
}

function savePanelMinimized(minimized) {
  try {
    localStorage.setItem("claimFieldCollectorPanelMinimized", minimized ? "1" : "0");
  } catch {
    // The button still works for the current page if storage is unavailable.
  }
}

function applyPanelMinimized(panel, minimized) {
  if (!panel) return;
  panel.dataset.minimized = minimized ? "true" : "false";
  if (minimized && panel.dataset.minimizedSize !== "true") {
    panel.dataset.expandedWidth = panel.style.width;
    panel.dataset.expandedHeight = panel.style.height;
  }
  panel.dataset.minimizedSize = minimized ? "true" : "false";
  panel.style.width = minimized ? "220px" : (panel.dataset.expandedWidth || "460px");
  panel.style.height = minimized ? "auto" : (panel.dataset.expandedHeight || "auto");
  panel.querySelectorAll(".claim-collector-resize").forEach(handle => {
    handle.style.display = minimized ? "none" : "block";
  });

  const content = panel.querySelector("#claim-field-collector-content");
  if (content) content.style.display = minimized ? "none" : "block";

  const button = panel.querySelector("#claim-field-collector-minimize");
  if (button) {
    button.textContent = minimized ? "\u25a1" : "\u2212";
    button.title = minimized ? "\u5c55\u5f00" : "\u6700\u5c0f\u5316";
    button.setAttribute("aria-label", button.title);
  }

  const header = panel.querySelector("#claim-field-collector-drag");
  if (header) {
    header.style.borderBottom = minimized ? "0" : "1px solid #cfe6ff";
    header.style.borderRadius = minimized ? "6px" : "6px 6px 0 0";
  }
}

// Resize only this floating panel; collection and cached field values are unchanged.
function enablePanelResize(panel) {
  const sizeKey = "claimFieldCollectorPanelSize";
  const minWidth = () => Math.min(420, window.innerWidth);
  const minHeight = () => Math.min(150, window.innerHeight);
  try {
    const saved = JSON.parse(localStorage.getItem(sizeKey) || "null");
    if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height)) {
      panel.style.width = `${Math.max(minWidth(), Math.min(saved.width, window.innerWidth))}px`;
      panel.style.height = `${Math.max(minHeight(), Math.min(saved.height, window.innerHeight))}px`;
    }
  } catch { /* Resizing still works when storage is unavailable. */ }
  panel.dataset.expandedWidth = panel.style.width;
  panel.dataset.expandedHeight = panel.style.height;
  const fitToViewport = () => {
    const r = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(0, Math.min(r.left, window.innerWidth - r.width))}px`;
    panel.style.top = `${Math.max(0, Math.min(r.top, window.innerHeight - r.height))}px`;
    panel.style.right = "auto";
  };
  fitToViewport();
  const edges = {
    n: "top:-3px;left:8px;right:8px;height:7px;cursor:n-resize;",
    s: "bottom:-3px;left:8px;right:8px;height:7px;cursor:s-resize;",
    w: "left:-3px;top:8px;bottom:8px;width:7px;cursor:w-resize;",
    e: "right:-3px;top:8px;bottom:8px;width:7px;cursor:e-resize;",
    nw: "top:-3px;left:-3px;width:12px;height:12px;cursor:nw-resize;",
    ne: "top:-3px;right:-3px;width:12px;height:12px;cursor:ne-resize;",
    sw: "bottom:-3px;left:-3px;width:12px;height:12px;cursor:sw-resize;",
    se: "bottom:-3px;right:-3px;width:12px;height:12px;cursor:se-resize;"
  };
  Object.entries(edges).forEach(([edge, css]) => {
    const handle = document.createElement("div");
    handle.className = "claim-collector-resize";
    handle.dataset.edge = edge;
    handle.title = "拖动调整大小";
    handle.style.cssText = "position:absolute;z-index:2;touch-action:none;user-select:none;" + css;
    panel.appendChild(handle);
    let start = null;
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || panel.dataset.minimized === "true") return;
      fitToViewport();
      const r = panel.getBoundingClientRect();
      start = { x: event.clientX, y: event.clientY, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
      event.stopPropagation();
    });
    handle.addEventListener("pointermove", event => {
      if (!start) return;
      const dx = event.clientX - start.x, dy = event.clientY - start.y;
      let { left, top, right, bottom } = start;
      if (edge.includes("e")) right = Math.max(left + minWidth(), Math.min(window.innerWidth, right + dx));
      if (edge.includes("w")) left = Math.min(right - minWidth(), Math.max(0, left + dx));
      if (edge.includes("s")) bottom = Math.max(top + minHeight(), Math.min(window.innerHeight, bottom + dy));
      if (edge.includes("n")) top = Math.min(bottom - minHeight(), Math.max(0, top + dy));
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.style.width = `${right - left}px`;
      panel.style.height = `${bottom - top}px`;
      event.preventDefault();
    });
    const finish = () => {
      if (!start) return;
      start = null;
      const r = panel.getBoundingClientRect();
      panel.dataset.expandedWidth = panel.style.width;
      panel.dataset.expandedHeight = panel.style.height;
      savePanelPosition(r.left, r.top);
      try { localStorage.setItem(sizeKey, JSON.stringify({ width: r.width, height: r.height })); } catch {}
    };
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    handle.addEventListener("lostpointercapture", finish);
  });
}

function enablePanelDrag(panel, handle) {
  if (!panel || !handle) return;
  let dragging = false;
  let offsetX = 0;
  let offsetY = 0;

  handle.addEventListener("mousedown", event => {
    if (event.target?.closest?.("button")) return;
    const rect = panel.getBoundingClientRect();
    dragging = true;
    offsetX = event.clientX - rect.left;
    offsetY = event.clientY - rect.top;
    panel.style.right = "auto";
    panel.style.left = `${rect.left}px`;
    panel.style.top = `${rect.top}px`;
    event.preventDefault();
  });

  document.addEventListener("mousemove", event => {
    if (!dragging) return;
    const maxLeft = Math.max(0, window.innerWidth - panel.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - panel.offsetHeight);
    const left = Math.max(0, Math.min(event.clientX - offsetX, maxLeft));
    const top = Math.max(0, Math.min(event.clientY - offsetY, maxTop));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  });

  document.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    const rect = panel.getBoundingClientRect();
    savePanelPosition(rect.left, rect.top);
  });
}

async function copyAutoBlock() {
  const data = await collectMergedFields();
  window.__claimCollectorData = data;
  const text = buildAutoBlock(data);
  await writeClipboard(text);
  const signature = cleanValue(text);
  data.__submittedSignature = signature;
  data.__confirmRequested = false;
  data.__copiedAt = new Date().toISOString();
  if (isMergedComplete(data)) {
    await discardCaseCache(cleanValue(data[N.caseNo] || ""), "submitted");
    window.__claimCollectorData = {};
    const body = document.getElementById("claim-field-collector-body");
    if (body) body.innerHTML = "";
  } else {
    await withCollectorStorageLock(async () => {
      await chrome.storage.local.set({ [STORAGE_KEY]: data, [AUTO_COPY_KEY]: signature });
    });
  }
  const status = document.getElementById("claim-field-collector-status");
  if (status) status.textContent = isMergedComplete(data)
    ? "\u6574\u5305\u5df2\u4ea4\u7ed9 EXE\uff0c\u5f53\u524d\u6848\u4ef6\u7f13\u5b58\u5df2\u5f7b\u5e95\u5220\u9664\u3002"
    : "\u5df2\u590d\u5236\u5f53\u524d\u6574\u5305\uff0c\u4f46\u4fe1\u606f\u5c1a\u4e0d\u5b8c\u6574\uff0c\u672a\u5220\u9664\u7f13\u5b58\u3002";
}

function buildAutoBlock(data) {
  return ["CLAIM_ASSISTANT_V1", ...FIELDS.map(field => `${field}=${cleanValue(data[field] || "")}`)].join("\n");
}

async function autoCopyIfComplete(data) {
  return withCollectorSubmissionLock(() => autoCopyIfCompleteLocked(data));
}

async function withCollectorSubmissionLock(task) {
  if (navigator.locks?.request) {
    return navigator.locks.request("claim-field-collector-submit-v17-1", { mode: "exclusive" }, task);
  }
  return task();
}

async function autoCopyIfCompleteLocked(data) {
  const caseNo = cleanValue(data?.[N.caseNo] || "");
  if (data?.__confirmRequested !== true || !caseNo || cleanValue(data.__confirmCaseNo || "") !== caseNo) return false;
  if (!isMergedComplete(data)) return false;
  if (Date.now() < suppressAutoCopyUntil) return false;

  const text = buildAutoBlock(data);
  const signature = cleanValue(text);
  const stored = await chrome.storage.local.get([AUTO_COPY_KEY, SKIPPED_CASE_KEY]);
  if (stored[SKIPPED_CASE_KEY]?.caseNo === cleanValue(data[N.caseNo] || "")) return false;
  if (stored[AUTO_COPY_KEY] === signature) return false;

  try {
    await writeClipboard(text);
    const submittedCaseNo = cleanValue(data[N.caseNo] || "");
    data.__confirmRequested = false;
    data.__submittedSignature = signature;
    data.__copiedAt = new Date().toISOString();
    await discardCaseCache(submittedCaseNo, "submitted");
    window.__claimCollectorData = {};
    const status = document.getElementById("claim-field-collector-status");
    if (status) status.textContent = "\u6574\u5305\u5df2\u4ea4\u7ed9 EXE\uff0c\u5f53\u524d\u6848\u4ef6\u7f13\u5b58\u5df2\u5f7b\u5e95\u5220\u9664\uff0c\u7b49\u5f85\u4e0b\u4e00\u4e2a\u7acb\u6848\u53f7\u3002";
    return true;
  } catch (error) {
    const status = document.getElementById("claim-field-collector-status");
    if (status) status.textContent = "\u5df2\u70b9\u51fb\u4fdd\u5b58\u4e14\u5b57\u6bb5\u5168\u90e8\u83b7\u53d6\uff0c\u4f46\u6d4f\u89c8\u5668\u62e6\u622a\u4e86\u590d\u5236\uff0c\u53ef\u624b\u52a8\u70b9\u51fb\u590d\u5236\u6574\u5305\u3002";
    return false;
  }
}

async function writeClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (error) {
      // Fall through to the legacy copy path.
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0;";
  document.documentElement.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  if (!ok) throw new Error("copy failed");
}

async function retryHospitalRemark() {
  const status = document.getElementById("claim-field-collector-status");
  // 清掉失败与去重状态，允许重新尝试自动展开并重新判定备注。
  accidentOpenAttempts = 0;
  accidentOpenFailedCaseNo = "";
  accidentOpenedCaseNo = "";
  hospitalRemarkHandledKey = "";
  if (status) status.textContent = "正在重新判定医院与备注\u2026";
  const data = await collectMergedFields();
  const opened = await maybeOpenAccidentInformation(data);
  const result = opened ? "" : maybeFillNonDesignatedHospitalRemark(data);
  await renderAutoPanel();
  const after = document.getElementById("claim-field-collector-status");
  if (!after) return;
  if (result === "filled" || result === "already-filled") {
    after.textContent = "备注已写入\u201c" + NON_DESIGNATED_HOSPITAL_REMARK + "\u201d。";
  } else if (result === "designated") {
    after.textContent = "判定为定点医院，无需填写备注。";
  } else if (opened) {
    after.textContent = "已展开出险信息，请再点一次\u201c重试备注判定\u201d。";
  } else {
    after.textContent = "仍未找到\u201c出险信息\u201d的备注输入框，请手动展开该区域后再试。";
  }
}

async function clearMergedData() {
  const currentCaseNo = cleanValue((window.__claimCollectorData && window.__claimCollectorData[N.caseNo]) || collectClaimFields()[N.caseNo] || "");
  await discardCaseCache(currentCaseNo, "manual");
  window.__claimCollectorData = {};
  const status = document.getElementById("claim-field-collector-status");
  if (status) status.textContent = currentCaseNo
    ? `\u5df2\u653e\u5f03\u5f53\u524d\u6848\u4ef6\uff1a${currentCaseNo}\uff0c\u8fdb\u5165\u65b0\u6848\u4ef6\u540e\u4f1a\u91cd\u65b0\u91c7\u96c6\u3002`
    : "\u7f13\u5b58\u5df2\u6e05\u7a7a\uff0c\u8fdb\u5165\u65b0\u6848\u4ef6\u540e\u4f1a\u91cd\u65b0\u91c7\u96c6\u3002";
  const body = document.getElementById("claim-field-collector-body");
  if (body) body.innerHTML = "";
}

async function discardCaseCache(caseNo, reason) {
  await withCollectorStorageLock(async () => {
    await chrome.storage.local.remove([STORAGE_KEY, AUTO_COPY_KEY, SKIPPED_CASE_KEY]);
    if (caseNo) {
      await chrome.storage.local.set({
        [SKIPPED_CASE_KEY]: {
          caseNo,
          reason,
          skippedAt: new Date().toISOString()
        }
      });
    }
  });
}

async function copyDebugReport() {
  const report = await buildDebugReport();
  suppressAutoCopyUntil = Date.now() + 3000;
  await writeClipboard(report);
  await renderAutoPanel();
  const status = document.getElementById("claim-field-collector-status");
  if (status) status.textContent = "\u8c03\u8bd5\u4fe1\u606f\u5df2\u590d\u5236\uff08\u5df2\u8131\u654f\uff09\uff0c\u53ef\u76f4\u63a5\u53d1\u7ed9\u6392\u67e5\u7528\u7684\u52a9\u624b\u3002";
}

async function buildDebugReport() {
  return redactSensitive(await buildDebugReportRaw());
}

async function buildDebugReportRaw() {
  const pageText = normalizeText(document.body?.innerText || "");
  const pairs = collectLabelValuePairs();
  const pageData = collectClaimFields();
  const merged = await collectMergedFields();
  const controls = [...document.querySelectorAll("input, textarea, select")].slice(0, 160).map((control, index) => {
    return `${index + 1}. label=${findControlLabel(control)} value=${getControlValue(control)} section=${findSectionTitle(control)}`;
  });
  const tables = collectTableDebug();
  const hospitalCandidates = collectMedicalPlaceCandidates(pageText);
  const pairLines = pairs.slice(0, 240).map((pair, index) =>
    `${index + 1}. [${pair.source}] section=${pair.section} label=${pair.label} value=${pair.value}`
  );

  const hospitalVerdict = getHospitalVerdict(
    cleanValue(merged[N.place] || pageData[N.place] || ""),
    merged.__placeSource || pageData.__placeSource
  );

  return [
    "CLAIM_COLLECTOR_DEBUG_V17_11",
    `url=${location.origin}${location.pathname}`,
    `title=${document.title}`,
    `pageKind=${getPageKind()}`,
    `isPolicyInfoPage=${isPolicyInfoPage(pageText)}`,
    `pageTextLength=${pageText.length}`,
    "",
    "[hospitalVerdict]",
    `placeSource=${merged.__placeSource || pageData.__placeSource || ""}`,
    `level=${hospitalVerdict.level || ""}`,
    `matched=${hospitalVerdict.matched || ""}`,
    `clinic=${hospitalVerdict.clinic || ""}`,
    `keywords=${designatedHospitalKeywords.length}/${nonDesignatedHospitalKeywords.length}`,
    `text=${hospitalVerdict.text || ""}`,
    "",
    "[pageData]",
    ...FIELDS.map(field => `${field}=${cleanValue(pageData[field] || "")}`),
    "",
    "[mergedData]",
    ...FIELDS.map(field => `${field}=${cleanValue(merged[field] || "")}`),
    "",
    "[pairs]",
    ...pairLines,
    "",
    "[controls]",
    ...controls,
    "",
    "[tables]",
    ...tables,
    "",
    "[hospitalCandidates]",
    ...hospitalCandidates,
    "",
    "[bodyTextFirst6000]",
    pageText.slice(0, 6000)
  ].join("\n");
}

// 调试报告会进剪贴板，写出去之前必须打码证件号/手机号/银行卡号。
function redactSensitive(text) {
  return String(text || "")
    .replace(/(?<![0-9A-Za-z])(\d{6})\d{8}(\d{3}[0-9Xx])(?![0-9A-Za-z])/g, "$1********$2")
    .replace(/(?<![0-9A-Za-z])(\d{6})\d{6}(\d{3})(?![0-9A-Za-z])/g, "$1******$2")
    .replace(/(?<![0-9A-Za-z])(1[3-9]\d)\d{4}(\d{4})(?![0-9A-Za-z])/g, "$1****$2")
    .replace(/(?<![0-9A-Za-z])(\d{4})\d{8,11}(\d{4})(?![0-9A-Za-z])/g, "$1********$2");
}

function collectMedicalPlaceCandidates(pageText) {
  const output = [];
  const re = /[\u4e00-\u9fa5]{2,40}(?:\u533b\u9662|\u536b\u751f\u9662|\u536b\u751f\u6240|\u536b\u751f\u5ba4|\u793e\u533a\u536b\u751f\u670d\u52a1\u4e2d\u5fc3|\u793e\u533a\u536b\u751f\u7ad9|\u5987\u5e7c\u4fdd\u5065\u9662|\u5987\u5e7c|\u4fdd\u5065\u9662|\u75be\u63a7\u4e2d\u5fc3|\u4e2d\u533b\u9662|\u4eba\u6c11\u533b\u9662|\u4e2d\u5fc3\u533b\u9662|\u95e8\u8bca\u90e8|\u8bca\u6240)/g;
  const seen = new Set();
  for (const match of String(pageText || "").matchAll(re)) {
    const value = cleanValue(match[0]);
    if (seen.has(value)) continue;
    seen.add(value);
    output.push(`${value} | valid=${looksLikeMedicalPlace(value)}`);
  }
  return output.slice(0, 40);
}

function collectTableDebug() {
  const lines = [];
  [...document.querySelectorAll("table")].slice(0, 12).forEach((table, tableIndex) => {
    lines.push(`table ${tableIndex + 1}: section=${findSectionTitle(table)}`);
    [...table.querySelectorAll("tr")].slice(0, 6).forEach((row, rowIndex) => {
      const cells = [...row.children].map(cell => cleanValue(cell.innerText || cell.textContent || "")).join(" | ");
      lines.push(`  row ${rowIndex + 1}: ${cells}`);
    });
  });
  return lines;
}

let lastSeenHref = location.href;
let renderTimer = 0;

function scheduleRenderAutoPanel(delay = 600) {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if (isTargetPage() && document.getElementById("claim-field-collector-panel")) {
      renderAutoPanel();
    }
  }, delay);
}

setInterval(() => {
  if (location.href !== lastSeenHref) {
    lastSeenHref = location.href;
    setTimeout(initAutoCollector, 300);
    setTimeout(renderAutoPanel, 800);
  }
}, 500);

const observer = new MutationObserver(() => {
  if (!isTargetPage()) return;
  initAutoCollector();
  scheduleRenderAutoPanel(900);
});
observer.observe(document.documentElement, { childList: true, subtree: true });

function cleanValue(text) {
  return normalizeText(text).replace(/\s+/g, "");
}

function normalizeText(text) {
  return String(text || "").replace(/\u3000/g, " ").replace(/\s+/g, " ").trim();
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cssEscape(text) {
  if (window.CSS?.escape) return CSS.escape(text);
  return String(text).replace(/"/g, '\\"');
}
