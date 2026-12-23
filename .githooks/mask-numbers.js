// 391：仓库是公开的。提交前把 与Claude\ 里的长号码（保单号、赔案号、证件号）只留尾 4 位、手机号遮掉，不靠人记
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const git = (...a) => execFileSync("git", ["-c", "core.quotepath=off", ...a], { encoding: "utf8" });
const mask = (s) => s
  .replace(/(?<![0-9A-Za-z.])\d{12,}(\d{3}[\dXx])(?![0-9A-Za-z])/g, "尾号$1")
  .replace(/(?<![0-9A-Za-z.])1[3-9]\d{9}(?![0-9A-Za-z])/g, "手机号已遮");
if (process.argv[2] === "--test") {
  const p = "86" + "0".repeat(14) + "1234";
  const ok = mask("险种（" + p + "）") === "险种（尾号1234）" && mask("11010519900101001X") === "尾号001X" && mask("13800000000") === "手机号已遮"
    && ["2050402", "1797996083016", "20261223122154", "a" + p, "0831"].every((x) => mask(x) === x);
  console.log(ok ? "mask ok" : "mask FAIL"); process.exit(ok ? 0 : 1);
}
const root = git("rev-parse", "--show-toplevel").trim();
for (const f of git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z").split("\0")) {
  if (!f.startsWith("与Claude/") || !/\.(json|md|txt)$/i.test(f)) continue;
  const p = path.join(root, f), s = fs.readFileSync(p, "utf8"), t = mask(s);
  if (t !== s) { fs.writeFileSync(p, t); git("-C", root, "add", "--", f); console.log("pre-commit: 长号码已遮 " + f); }
}
