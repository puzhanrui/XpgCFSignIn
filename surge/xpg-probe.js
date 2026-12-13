// CF签到探路脚本
// 只记录小苹果 (www.xpgweb.com) 请求的结构：方法、路径、参数名、
// Cookie 名（不记值）、返回状态、JSON 字段名和提示文字。
// 不记录 Cookie 值、账号、密码、code 或任何令牌。
// 用途：摸清领取接口长什么样，再写正式的定时签到脚本。

var KEY = "xpg_probe_v1";
var SEQ_KEY = "xpg_probe_seq_v1";

// 只记 code 的指纹和长度，用来判断每次调用的 code 是否相同，永不记原值。
function fingerprint(str) {
  var h = 5381;
  for (var i = 0; i < str.length; i++) {
    h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  }
  return h.toString(16);
}
function queryValue(qs, name) {
  var parts = (qs || "").split("&");
  for (var i = 0; i < parts.length; i++) {
    var j = parts[i].indexOf("=");
    if (j > 0 && parts[i].slice(0, j) === name) return parts[i].slice(j + 1);
  }
  return "";
}

function load() {
  try { return JSON.parse($persistentStore.read(KEY) || "[]"); }
  catch (e) { return []; }
}
function save(list) {
  $persistentStore.write(JSON.stringify(list.slice(-80)), KEY);
}
function parseUrl(url) {
  var m = String(url).match(/^https?:\/\/[^\/]+(\/[^?#]*)?(?:\?([^#]*))?/);
  return { path: (m && m[1]) || "/", query: (m && m[2]) || "" };
}
function isStatic(path) {
  return /\.(css|js|png|jpe?g|gif|svg|ico|woff2?|ttf|mp4)$/i.test(path);
}
function keysOf(qs) {
  if (!qs) return [];
  return qs.split("&").map(function (p) { return p.split("=")[0]; })
    .filter(function (k) { return !!k; });
}
// 接口可能靠 action/type 这类参数区分绑定和领取，记录这类非敏感参数的值；
// code/token 等一律不记值。
function safeValues(qs) {
  var out = {};
  if (!qs) return out;
  qs.split("&").forEach(function (pair) {
    var i = pair.indexOf("=");
    if (i < 0) return;
    var k = pair.slice(0, i), v = pair.slice(i + 1);
    if (/^(action|type|do|op|cmd|game|server|area|zone|region|act|method)$/i.test(k)) {
      out[k] = decodeURIComponent(v).slice(0, 30);
    }
  });
  return out;
}
function bodyKeys(body, contentType) {
  if (!body) return [];
  if (/json/i.test(contentType || "")) {
    try { return Object.keys(JSON.parse(body)); }
    catch (e) { return ["<json?>"]; }
  }
  if (body.indexOf("=") > -1 && body.length < 4096) return keysOf(body);
  return ["<body " + body.length + "B>"];
}
function header(headers, name) {
  for (var k in headers) {
    if (k.toLowerCase() === name) return headers[k];
  }
  return "";
}

var mode = (typeof $argument === "string" && $argument) || "";

if (mode === "panel") {
  var list = load();
  if (!list.length) {
    $done({
      title: "CF探路结果",
      content: "还没有记录。装好模块、开启 MITM 后，手动登录小苹果领取一次，再回来看这里。"
    });
  } else {
    var lines = list.map(function (e) {
      var s = e.m + " " + e.p;
      if (e.q && e.q.length) s += " ?[" + e.q.join(",") + "]";
      if (e.qv) {
        var qv = Object.keys(e.qv).map(function (k) { return k + "=" + e.qv[k]; });
        if (qv.length) s += " (" + qv.join(",") + ")";
      }
      if (e.bv) {
        var bv = Object.keys(e.bv).map(function (k) { return k + "=" + e.bv[k]; });
        if (bv.length) s += " (" + bv.join(",") + ")";
      }
      if (e.b && e.b.length) s += " body[" + e.b.join(",") + "]";
      if (e.ck && e.ck.length) s += " cookie名[" + e.ck.join(",") + "]";
      if (e.s) s += " -> " + e.s;
      if (e.j) s += " {" + e.j + "}";
      if (e.msg) s += " 「" + e.msg + "」";
      if (e.cap) s += " ⚠疑似验证码";
      if (e.n) s += " ×" + e.n;
      if (e.t) s += " @" + e.t;
      return s;
    });
    try {
      var seq = JSON.parse($persistentStore.read(SEQ_KEY) || "[]");
      if (seq.length) {
        var fps = {}, msgs = {};
        seq.forEach(function (e) {
          fps[e.fp] = 1;
          if (e.msg) msgs[e.msg] = 1;
        });
        lines.push("--- api.php 序列 ---");
        lines.push("共调用 " + seq.length + " 次，code 指纹 " +
          Object.keys(fps).length + " 种，code 长度 " +
          seq.map(function (e) { return e.len; }).filter(function (v, i, a) {
            return a.indexOf(v) === i;
          }).join("/") );
        lines.push("返回提示种类: " + Object.keys(msgs).join(" | "));
        lines.push("最后3次: " + seq.slice(-3).map(function (e) {
          return e.t + " " + (e.msg || "");
        }).join(" ; "));
      }
    } catch (e9) {}
    var text = lines.join("\n");
    // 面板不一定显示（订阅过期就不显示），手动运行的结果也会被忽略，
    // 所以同时发一条通知，长按通知展开就能看全。
    $notification.post("CF探路结果（" + list.length + "条）", "", text);
    $done({
      title: "CF探路结果（" + list.length + "条）",
      content: text
    });
  }
} else if (mode === "clear") {
  $persistentStore.write("[]", KEY);
  $persistentStore.write("[]", SEQ_KEY);
  $notification.post("CF探路", "记录已清空", "");
  $done({ title: "CF探路", content: "记录已清空" });
} else if (mode === "req") {
  try {
    var u = parseUrl($request.url);
    if (!isStatic(u.path)) {
      var list2 = load();
      var entry = {
        m: $request.method,
        p: u.path,
        q: keysOf(u.query),
        qv: safeValues(u.query),
        bv: safeValues($request.body || ""),
        b: bodyKeys($request.body, header($request.headers, "content-type")),
        ck: (header($request.headers, "cookie") || "").split(";")
          .map(function (s) { return s.split("=")[0].trim(); })
          .filter(function (k) { return !!k; })
      };
      var act = (entry.qv && (entry.qv.action || entry.qv.type || entry.qv.do)) ||
        (entry.bv && (entry.bv.action || entry.bv.type || entry.bv.do)) || "";
      entry.act = act;
      var i = -1;
      for (var n = 0; n < list2.length; n++) {
        if (list2[n].m === entry.m && list2[n].p === entry.p &&
            (list2[n].act || "") === act) { i = n; break; }
      }
      var now = new Date();
      entry.t = now.getHours() + ":" +
        ("0" + now.getMinutes()).slice(-2) + ":" +
        ("0" + now.getSeconds()).slice(-2);
      if (i >= 0) {
        entry.n = (list2[i].n || 1) + 1;
        for (var k2 in entry) list2[i][k2] = entry[k2];
      } else {
        entry.n = 1;
        list2.push(entry);
      }
      save(list2);
      // 领取多半是 POST，抓到就弹通知，让用户当场知道探路在工作。
      if ($request.method === "POST") {
        $notification.post("CF探路已记录", "POST " + u.path, "");
      }
    }
  } catch (e) {}
  $done({});
} else if (mode === "resp") {
  try {
    var u2 = parseUrl($request.url);
    if (!isStatic(u2.path)) {
      var list3 = load();
      var j = -1;
      for (var n2 = 0; n2 < list3.length; n2++) {
        if (list3[n2].p === u2.path) { j = n2; break; }
      }
      if (j < 0) {
        list3.push({ m: $request.method, p: u2.path });
        j = list3.length - 1;
      }
      list3[j].s = $response.status;
      var body = $response.body || "";
      if (/验证码|滑块|captcha|geetest|turnstile/i.test(body)) list3[j].cap = 1;
      var ct = header($response.headers, "content-type");
      if (/json/i.test(ct) || /^\s*\{/.test(body)) {
        try {
          var obj = JSON.parse(body);
          list3[j].j = Object.keys(obj).join(",");
          var msg = obj.msg || obj.message || obj.info;
          var parts = [];
          if (obj.code !== undefined) parts.push("code=" + obj.code);
          if (typeof msg === "string") parts.push(msg.slice(0, 40));
          if (parts.length) list3[j].msg = parts.join(" ");
        } catch (e2) {}
      }
      save(list3);
      if (u2.path === "/api.php") {
        var codeVal = queryValue(u2.query, "code");
        var seq2 = [];
        try { seq2 = JSON.parse($persistentStore.read(SEQ_KEY) || "[]"); }
        catch (e4) { seq2 = []; }
        var now2 = new Date();
        seq2.push({
          t: now2.getHours() + ":" + ("0" + now2.getMinutes()).slice(-2) +
            ":" + ("0" + now2.getSeconds()).slice(-2),
          fp: fingerprint(codeVal),
          len: codeVal.length,
          msg: list3[j].msg || ""
        });
        $persistentStore.write(JSON.stringify(seq2.slice(-200)), SEQ_KEY);
      }
    }
  } catch (e3) {}
  $done({});
} else {
  $done({});
}
