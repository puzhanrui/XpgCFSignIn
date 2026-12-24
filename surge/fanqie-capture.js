// 番茄小说抓包分析（Surge 5，域名级，不开 MitM）
//
// 原理：SCRIPT 规则在每条连接做规则匹配时能看到目标主机名，
// 不需要解密 HTTPS。本脚本只记录「域名 + 次数 + 首次/末次时间」，
// 不记录网址路径、参数、请求头、Cookie，数据只存手机本地
// $persistentStore，不上传任何服务器。
//
// 用法（模块里已挂好同名 generic 脚本，在 Surge 脚本列表手动运行）：
//   start:baseline  开始抓基线（只看小说、不触发广告时）
//   start:ad        开始抓广告轮（触发开屏/章末广告）
//   mark            广告出现时打点（切到 Surge 点一下，时间近似）
//   stop            停止当前抓取
//   report          生成差集报告（只在广告轮出现的域名 = 广告候选）
//   status          查看当前状态
//   reset           清除全部抓取数据
// 每轮最长自动抓 30 分钟，到时自动停。抓完请关闭本模块，
// 规则脚本挂在所有连接上，平时开着没必要。

var ARM_KEY = "fanqie_capture_arm_v1";   // {label, until} 当前在抓哪一轮
var DATA_PREFIX = "fanqie_capture_data_v1_"; // + label
var MAX_HOSTS = 400;
var ARM_MINUTES = 30;
// 脚本自己更新等无关域名，不记，免得污染差集
var SKIP_HOSTS = {
  "cdn.jsdelivr.net": 1,
  "raw.githubusercontent.com": 1,
  "github.com": 1
};

function readJSON(key, fallback) {
  try {
    var v = $persistentStore.read(key);
    return v ? JSON.parse(v) : fallback;
  } catch (e) { return fallback; }
}
function writeJSON(key, value) {
  try { $persistentStore.write(JSON.stringify(value), key); } catch (e) {}
}
function notify(title, body) {
  try { $notification.post(title, "", body); } catch (e) {}
}
function nowSec() { return Math.floor(Date.now() / 1000); }
function fmtClock(sec) {
  var d = new Date(sec * 1000);
  function p(n) { return (n < 10 ? "0" : "") + n; }
  return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
}
function labelName(label) { return label === "ad" ? "广告轮" : "基线轮"; }
function hostCount(session) {
  return session && session.hosts ? Object.keys(session.hosts).length : 0;
}

// ---------- rule 模式：热路径，保持极简，永远 matched:false ----------
function runRule() {
  try {
    var arm = readJSON(ARM_KEY, null);
    if (!arm || !arm.label || nowSec() > arm.until) {
      $done({ matched: false });
      return;
    }
    var host = ($request && $request.hostname) ? String($request.hostname).toLowerCase() : "";
    if (!host || SKIP_HOSTS[host]) {
      $done({ matched: false });
      return;
    }
    var key = DATA_PREFIX + arm.label;
    var session = readJSON(key, null);
    if (!session) {
      session = { label: arm.label, startedAt: nowSec(), endedAt: 0, hosts: {}, marks: [] };
    }
    var t = nowSec();
    var rec = session.hosts[host];
    if (rec) {
      rec.c += 1;
      rec.last = t;
    } else if (hostCount(session) < MAX_HOSTS) {
      session.hosts[host] = { c: 1, first: t, last: t };
    }
    writeJSON(key, session);
  } catch (e) {}
  $done({ matched: false });
}

// ---------- generic 模式 ----------
function startSession(label) {
  var t = nowSec();
  writeJSON(DATA_PREFIX + label, {
    label: label, startedAt: t, endedAt: 0, hosts: {}, marks: []
  });
  writeJSON(ARM_KEY, { label: label, until: t + ARM_MINUTES * 60 });
  notify("番茄抓包：开始" + labelName(label),
    "现在去番茄操作，" + ARM_MINUTES + " 分钟后自动停。抓完回 Surge 运行 fanqie-capture-stop。");
  $done({});
}

function stopSession() {
  var arm = readJSON(ARM_KEY, null);
  if (!arm || !arm.label) {
    notify("番茄抓包", "当前没有在抓的轮次。");
    $done({});
    return;
  }
  var session = readJSON(DATA_PREFIX + arm.label, null);
  if (session) {
    session.endedAt = nowSec();
    writeJSON(DATA_PREFIX + arm.label, session);
  }
  try { $persistentStore.write("", ARM_KEY); } catch (e) {}
  notify("番茄抓包：" + labelName(arm.label) + "已停止",
    "共记到 " + hostCount(session) + " 个域名。两轮都抓完后运行 fanqie-capture-report 看差集。");
  $done({});
}

function markNow() {
  var arm = readJSON(ARM_KEY, null);
  var label = arm && arm.label ? arm.label : "ad";
  var session = readJSON(DATA_PREFIX + label, null);
  if (!session) {
    notify("番茄抓包", "还没开始抓，先运行 start 脚本。");
    $done({});
    return;
  }
  session.marks = session.marks || [];
  session.marks.push(nowSec());
  writeJSON(DATA_PREFIX + label, session);
  notify("番茄抓包：已打点", fmtClock(nowSec()) + "（" + labelName(label) + "第 " + session.marks.length + " 个打点）");
  $done({});
}

function status() {
  var arm = readJSON(ARM_KEY, null);
  var base = readJSON(DATA_PREFIX + "baseline", null);
  var ad = readJSON(DATA_PREFIX + "ad", null);
  var lines = [];
  if (arm && arm.label && nowSec() <= arm.until) {
    lines.push("正在抓：" + labelName(arm.label) + "，到 " + fmtClock(arm.until) + " 自动停");
  } else {
    lines.push("当前没在抓");
  }
  lines.push("基线轮：" + (base ? hostCount(base) + " 个域名（" + fmtClock(base.startedAt) + " 开始）" : "未抓"));
  lines.push("广告轮：" + (ad ? hostCount(ad) + " 个域名（" + fmtClock(ad.startedAt) + " 开始，打点 " + ((ad.marks || []).length) + " 个）" : "未抓"));
  notify("番茄抓包状态", lines.join("\n"));
  $done({ title: "番茄抓包", content: lines.join("\n"), style: "info" });
}

function nearMark(session, t) {
  var marks = session.marks || [];
  for (var i = 0; i < marks.length; i++) {
    // 广告请求通常在广告出现前几秒到出现后一分钟内
    if (t >= marks[i] - 15 && t <= marks[i] + 60) return true;
  }
  return false;
}

function report() {
  var base = readJSON(DATA_PREFIX + "baseline", null);
  var ad = readJSON(DATA_PREFIX + "ad", null);
  if (!base || !ad) {
    var msg = "两轮都要抓完才能出差集。基线轮：" + (base ? "已抓" : "未抓") +
      "，广告轮：" + (ad ? "已抓" : "未抓") + "。";
    notify("番茄抓包报告", msg);
    $done({ title: "番茄抓包", content: msg, style: "alert" });
    return;
  }
  var candidates = [];   // 只在广告轮出现
  var hotter = [];       // 两轮都有，但广告轮次数明显更多
  Object.keys(ad.hosts).forEach(function (host) {
    var a = ad.hosts[host];
    var b = base.hosts[host];
    if (!b) {
      candidates.push({ host: host, c: a.c, first: a.first, star: nearMark(ad, a.first) });
    } else if (a.c >= b.c * 3 && a.c - b.c >= 5) {
      hotter.push({ host: host, c: a.c, baseC: b.c, first: a.first });
    }
  });
  candidates.sort(function (x, y) {
    if (x.star !== y.star) return x.star ? -1 : 1;
    return x.first - y.first;
  });
  hotter.sort(function (x, y) { return (y.c - y.baseC) - (x.c - x.baseC); });

  var lines = [];
  lines.push("基线 " + hostCount(base) + " 个域名 / 广告轮 " + hostCount(ad) +
    " 个域名 / 打点 " + ((ad.marks || []).length) + " 个");
  lines.push("");
  lines.push("【广告候选：只在广告轮出现】" + (candidates.length ? "" : "（无）"));
  candidates.slice(0, 60).forEach(function (it) {
    lines.push((it.star ? "★ " : "· ") + it.host + " ×" + it.c + " 首次 " + fmtClock(it.first));
  });
  if (candidates.length > 60) lines.push("…还有 " + (candidates.length - 60) + " 个未显示");
  if (hotter.length) {
    lines.push("");
    lines.push("【广告轮明显变多】");
    hotter.slice(0, 20).forEach(function (it) {
      lines.push("· " + it.host + " 基线×" + it.baseC + " → 广告轮×" + it.c);
    });
  }
  lines.push("");
  lines.push("★ = 首次出现贴近打点时间，嫌疑最大。截图发给 Muse 分析。");
  var text = lines.join("\n");
  try { console.log(text); } catch (e) {}
  try { if ($surge && $surge.logbook) $surge.logbook(text); } catch (e) {}
  notify("番茄抓包报告",
    "广告候选 " + candidates.length + " 个域名。完整名单在 Surge 首页「番茄抓包」面板，截图发给 Muse。");
  $done({ title: "番茄抓包差集", content: text, style: candidates.length ? "alert" : "good" });
}

function resetAll() {
  ["baseline", "ad"].forEach(function (label) {
    try { $persistentStore.write("", DATA_PREFIX + label); } catch (e) {}
  });
  try { $persistentStore.write("", ARM_KEY); } catch (e) {}
  notify("番茄抓包", "抓取数据已清除。");
  $done({});
}

// ---------- 入口 ----------
var arg = "";
try { arg = String($argument || ""); } catch (e) {}
var scriptType = "";
try { scriptType = String(($script && $script.type) || ""); } catch (e) {}

if (scriptType === "rule" || arg === "rule") {
  runRule();
} else if (arg === "start:baseline") {
  startSession("baseline");
} else if (arg === "start:ad") {
  startSession("ad");
} else if (arg === "stop") {
  stopSession();
} else if (arg === "mark") {
  markNow();
} else if (arg === "report") {
  report();
} else if (arg === "reset") {
  resetAll();
} else {
  status();
}
