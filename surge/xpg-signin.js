// CF签到（小苹果活动助手）自动领取脚本
//
// 原理：小苹果把穿越火线很多活动聚合在一起，点「开始领取」后页面会
// 反复调用同一个接口 GET /api.php?code=...&_=<时间戳>，服务器自己
// 挨个活动绑定/领取，一轮可能 1000 多次调用。本脚本不认识活动列表，
// 只带着抓到的登录状态复刻这个调用循环，直到服务器返回完成。
// 活动增减不用改脚本、不用重新抓包。
//
// 登录状态（Cookie + code）只存在手机本地 $persistentStore，
// 不上传、不写进仓库。登录过期时通知用户手动登一次自动重抓。
//
// 模式（argument）：
//   capture   抓取登录状态（http-request，模块里自动跑）
//   set:1     接下来抓到的登录状态存为账号1
//   set:2     接下来抓到的登录状态存为账号2
//   cron      定时检查：到点后一口气跑领取，被杀由下一轮续跑（模块里自动跑）
//   run       立即一口气跑完（手动按钮）
//   status    查看两个账号和今天的进度
//   reset     清除今天的进度（不删账号）

var ACC_KEY = "xpg_signin_accounts_v1";
var SLOT_KEY = "xpg_signin_capture_slot_v1";
var ARM_KEY = "xpg_signin_capture_armed_v1"; // {slot, until} 抓取窗口，过期自动关
var STATE_KEY = "xpg_signin_state_v1";

var PAUSE_CRON = true;       // 定时暂停中（手动运行不受影响），恢复时改 false
var START_HOUR = 22;         // 每天几点开始（24 小时制，当天打完游戏后、零点前跑完）
var START_MINUTE = 40;       // 每天几分开始
var BATCH_CALLS = 150;       // 每批最多调用次数
var BATCH_MS = 110000;       // 每批最长运行毫秒
var CALL_DELAY_MS = 200;     // 两次调用间隔
var MAX_CALLS_PER_ACCOUNT = 3000;

function readJSON(key, fallback) {
  try {
    var v = $persistentStore.read(key);
    return v ? JSON.parse(v) : fallback;
  } catch (e) { return fallback; }
}
function writeJSON(key, value) {
  $persistentStore.write(JSON.stringify(value), key);
}
function notify(title, body) {
  $notification.post("CF签到", title, body || "");
}
function today() {
  // 一轮领取以每天 START_HOUR:START_MINUTE 为界，跨午夜续跑不重置进度：
  // 没到今天的开始时间时，算昨天的那一轮。
  var d = new Date();
  if (d.getHours() < START_HOUR ||
      (d.getHours() === START_HOUR && d.getMinutes() < START_MINUTE)) {
    d.setDate(d.getDate() - 1);
  }
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}
function header(headers, name) {
  for (var k in headers) {
    if (k.toLowerCase() === name) return headers[k];
  }
  return "";
}
function queryValue(url, name) {
  var m = String(url).match(new RegExp("[?&]" + name + "=([^&#]*)"));
  return m ? m[1] : "";
}
function fmtDuration(ms) {
  var sec = Math.round(ms / 1000);
  var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s2 = sec % 60;
  if (h > 0) return h + "小时" + m + "分";
  if (m > 0) return m + "分" + s2 + "秒";
  return s2 + "秒";
}
function msgSummary(state) {
  var counts = (state && state.msgCounts) || {};
  var keys = Object.keys(counts).sort(function (a, b) {
    return counts[b] - counts[a];
  });
  return keys.map(function (k) { return k + " ×" + counts[k]; }).join("，");
}
function pathOf(url) {
  var m = String(url).match(/^https?:\/\/[^\/]+(\/[^?#]*)?/);
  return (m && m[1]) || "/";
}

var mode = (typeof $argument === "string" && $argument) || "";

// ---------- 抓取登录状态 ----------
if (mode === "capture") {
  try {
    var path = pathOf($request.url);
    var code = queryValue($request.url, "code");
    var cookie = header($request.headers, "cookie");
    var arm = readJSON(ARM_KEY, null);
    var slot = (arm && arm.slot && Date.now() <= arm.until) ? String(arm.slot) : "";
    if (slot && (path === "/" || path === "/api.php") && code &&
        cookie.indexOf("PHPSESSID") > -1) {
      var accounts = readJSON(ACC_KEY, {});
      var old = accounts[slot] || {};
      if (old.cookie !== cookie || old.code !== code) {
        accounts[slot] = {
          cookie: cookie,
          code: code,
          ua: header($request.headers, "user-agent"),
          savedAt: new Date().toISOString()
        };
        writeJSON(ACC_KEY, accounts);
        notify("账号" + slot + "登录状态已保存",
          "之后每天会自动领取，不用再管。");
      }
    }
  } catch (e) {}
  $done({});

// ---------- 选择抓取槽位 ----------
} else if (mode === "set:1" || mode === "set:2") {
  var slot2 = mode.slice(4);
  $persistentStore.write(slot2, SLOT_KEY);
  writeJSON(ARM_KEY, { slot: slot2, until: Date.now() + 5 * 60 * 1000 });
  notify("接下来抓账号" + slot2,
    "5 分钟内去 Safari 登录账号" + slot2 + "并打开小苹果页面，抓到会弹通知。窗口过后自动关闭抓取，之后浏览别的账号不会覆盖。");
  $done({ title: "CF签到", content: "接下来抓账号" + slot2 });

// ---------- 状态 ----------
} else if (mode === "status") {
  var acc = readJSON(ACC_KEY, {});
  var st = readJSON(STATE_KEY, null);
  var lines = [
    "账号1：" + (acc["1"] ? "已保存登录状态" : "未抓取"),
    "账号2：" + (acc["2"] ? "已保存登录状态" : "未抓取"),
    "抓取窗口：" + (function(){ var a=readJSON(ARM_KEY,null); return (a && Date.now()<=a.until) ? "账号"+a.slot+"（开启中）" : "已关闭"; })(),
    "每天开始时间：" + START_HOUR + ":" + ("0" + START_MINUTE).slice(-2) +
      (PAUSE_CRON ? "（定时已暂停）" : "")
  ];
  if (st && st.date) {
    lines.push("进度（" + st.date + "轮）：账号" + st.account + " 已调用 " + st.calls +
      " 次" + (st.done["1"] ? "，账号1已完成" : "") +
      (st.done["2"] ? "，账号2已完成" : ""));
    if (st.accountStartedAt) {
      lines.push("本账号已跑：" + fmtDuration(Date.now() - st.accountStartedAt));
    }
    lines.push("当前状态：" + ((st.lockUntil && Date.now() < st.lockUntil) ?
      "正在跑" : "没在跑（已完成或等定时续跑）"));
    if (st.lastMsg) lines.push("最后返回：" + st.lastMsg);
    var summary = msgSummary(st) || st.lastSummary;
    if (summary) lines.push("返回汇总：" + summary);
  } else {
    lines.push("今天还没开始领取。");
  }
  var text = lines.join("\n");
  notify("状态", text);
  $done({ title: "CF签到状态", content: text });

// ---------- 重置今天进度 ----------
} else if (mode === "reset") {
  $persistentStore.write("", STATE_KEY);
  notify("已重置", "今天的领取进度已清除，下次运行会从头跑。");
  $done({ title: "CF签到", content: "已重置今天进度" });

// ---------- 领取 ----------
} else if (mode === "cron" && PAUSE_CRON) {
  $done({}); // 定时已暂停，不自动开新轮也不续跑
} else if (mode === "cron" || mode === "run") {
  var manual = mode === "run";
  var accounts2 = readJSON(ACC_KEY, {});
  var state = readJSON(STATE_KEY, null);
  var skipRun = false;
  if (!manual && state && state.lockUntil && Date.now() < state.lockUntil) {
    skipRun = true; $done({}); // 已有领取在跑，定时任务不并发
  } else if (!manual && (!state || state.date !== today()) &&
             (function(){ var h=new Date().getHours(), m=new Date().getMinutes();
               return h >= 8 && (h < START_HOUR || (h === START_HOUR && m < START_MINUTE)); })()) {
    skipRun = true; $done({}); // 白天不自动开启新一轮，等 22:40；已开启的一轮可随时续跑
  } else if (!state || state.date !== today()) {
    state = {
      date: today(), account: 1, calls: 0,
      done: {}, lastMsg: "", msgs: [], msgCounts: {}, errors: 0, notifiedStart: false
    };
  }

  function saveState() { state.lockUntil = Date.now() + 150000; writeJSON(STATE_KEY, state); }
  function finish(title, body) {
    state.lockUntil = 0; writeJSON(STATE_KEY, state);
    if (title) notify(title, body);
    $done({ title: "CF签到", content: body || title || "" });
  }

  if (skipRun) {
    // 已在上面结束
  } else if (manual && state.lockUntil && Date.now() < state.lockUntil && state.startedAt &&
      Date.now() - state.startedAt > 10000) {
    notify("已有领取在跑", "等它跑完或两分半后再点，避免两个脚本同时调用。");
    $done({ title: "CF签到", content: "已有领取在跑" });
  } else if (state.done["1"] && state.done["2"]) {
    if (manual) finish("今天已领完", "两个账号今天都已完成。");
    else $done({});
  } else {
    // 跳过没抓取或已完成的账号
    while (state.account <= 2 &&
           (state.done[String(state.account)] ||
            !accounts2[String(state.account)])) {
      if (!accounts2[String(state.account)] && !state.done[String(state.account)]) {
        state.done[String(state.account)] = true;
        if (manual || state.notifiedStart) {
          notify("账号" + state.account + "未抓取登录状态",
            "先运行 set:" + state.account + " 再登录一次小苹果。");
        }
      }
      state.account++;
      state.calls = 0;
    }
    if (state.account > 2) {
      finish("今天领取完成", "两个账号都跑完了。最后返回：" + state.lastMsg);
    } else {
      if (!state.notifiedStart) {
        state.notifiedStart = true;
        notify("开始自动领取", "账号" + state.account + " 开始，一轮可能要跑很多次调用，一口气跑完。");
      }
      state.startedAt = Date.now();
      if (!state.accountStartedAt || state.calls === 0) {
        state.accountStartedAt = Date.now();
      }
      saveState();
      var accNow = accounts2[String(state.account)];
      var batchCalls = 0;
      var batchStart = Date.now();
      var callCap = MAX_CALLS_PER_ACCOUNT * 2;
      var timeCap = 110 * 60 * 1000; // 两个号总共约一个半小时，上限留足，避免中途停下等续跑跨零点

      function accountDone(reason) {
        state.done[String(state.account)] = true;
        notify("账号" + state.account + "领取完成",
          "共调用 " + state.calls + " 次，用时 " +
          fmtDuration(Date.now() - (state.accountStartedAt || Date.now())) +
          "。" + reason +
          (msgSummary(state) ? " 返回汇总：" + msgSummary(state) : ""));
        state.lastSummary = msgSummary(state);
        state.accountStartedAt = Date.now();
        state.account++;
        state.calls = 0;
        state.msgCounts = {};
        saveState();
        // 同一批里接着跑下一个账号
        if (state.account <= 2 && accounts2[String(state.account)] &&
            Date.now() - batchStart < timeCap) {
          accNow = accounts2[String(state.account)];
          step();
        } else if (state.account > 2 ||
                   (state.done["1"] && state.done["2"])) {
          finish("今天领取完成", "两个账号都跑完了。");
        } else {
          finish("", "");
        }
      }

      function step() {
        if (batchCalls >= callCap ||
            Date.now() - batchStart >= timeCap) {
          saveState();
          if (manual) {
            notify("本批跑完",
              "账号" + state.account + " 已调用 " + state.calls +
              " 次，最后返回：" + state.lastMsg +
              "。定时任务会继续下一批，也可以再点一次立即运行。");
          }
          $done({ title: "CF签到", content: "本批完成，进度已保存" });
          return;
        }
        if (state.calls >= MAX_CALLS_PER_ACCOUNT) {
          accountDone("达到调用上限，先停下防异常。");
          return;
        }
        var url = "https://www.xpgweb.com/api.php?code=" +
          encodeURIComponent(accNow.code) + "&_=" + Date.now();
        $httpClient.get({
          url: url,
          headers: {
            "Cookie": accNow.cookie,
            "User-Agent": accNow.ua ||
              "Mozilla/5.0 (iPhone; CPU iPhone OS 15_3_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.4 Mobile/15E148 Safari/604.1",
            "Referer": "https://www.xpgweb.com/"
          },
          timeout: 20
        }, function (error, response, data) {
          batchCalls++;
          state.calls++;
          if (error || !data) {
            state.errors++;
            if (state.errors >= 5) {
              state.errors = 0;
              saveState();
              finish("领取中断",
                "账号" + state.account + " 连续请求失败，稍后定时任务会自动重试。");
              return;
            }
            setTimeout(step, 2000);
            return;
          }
          state.errors = 0;
          var obj = null;
          try { obj = JSON.parse(data); } catch (e) {}
          if (!obj) {
            // 返回的不是 JSON，多半是登录页或 WAF 拦截页
            saveState();
            finish("可能需要重新登录",
              "账号" + state.account +
              " 返回的不是正常数据，登录状态可能过期了。先运行 xpg-set-account-" + state.account + "，再去 Safari 登录一次小苹果重抓。");
            return;
          }
          var msg = String(obj.msg || obj.message || "");
          state.lastMsg = "code=" + obj.code + " " + msg;
          if (msg) {
            var key = msg.slice(0, 40);
            state.msgCounts = state.msgCounts || {};
            state.msgCounts[key] = (state.msgCounts[key] || 0) + 1;
            if (state.msgs.indexOf(msg) < 0) {
              state.msgs.push(key);
              if (state.msgs.length > 20) state.msgs.shift();
            }
          }
          if (/登录|过期|请先/.test(msg)) {
            saveState();
            finish("登录过期",
              "账号" + state.account + " 返回「" + msg +
              "」，先运行 xpg-set-account-" + state.account + "，再去 Safari 重新登录一次小苹果重抓。");
            return;
          }
          // 注意：「已经领取」是单条活动的结果，服务器会一条条往下走，
          // 不能当成整轮完成。只有明确的整轮完成信号才停。
          if (/全部.*完成|领取完成|已全部领取|没有可领取|明天再来|任务结束|领取结束/.test(msg)) {
            accountDone("服务器返回「" + msg + "」。");
            return;
          }
          if (batchCalls % 20 === 0) saveState();
          if (state.calls % 200 === 0) {
            notify("领取进度",
              "账号" + state.account + " 已调用 " + state.calls +
              " 次，还在跑。最后返回：" + state.lastMsg);
          }
          setTimeout(step, CALL_DELAY_MS);
        });
      }
      step();
    }
  }

} else {
  $done({});
}
