// CF签到探路脚本
// 只记录小苹果 (www.xpgweb.com) 请求的结构：方法、路径、参数名、
// Cookie 名（不记值）、返回状态、JSON 字段名和提示文字。
// 不记录 Cookie 值、账号、密码、code 或任何令牌。
// 用途：摸清领取接口长什么样，再写正式的定时签到脚本。

var KEY = "xpg_probe_v1";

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
      if (e.b && e.b.length) s += " body[" + e.b.join(",") + "]";
      if (e.ck && e.ck.length) s += " cookie名[" + e.ck.join(",") + "]";
      if (e.s) s += " -> " + e.s;
      if (e.j) s += " {" + e.j + "}";
      if (e.msg) s += " 「" + e.msg + "」";
      if (e.cap) s += " ⚠疑似验证码";
      return s;
    });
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
        b: bodyKeys($request.body, header($request.headers, "content-type")),
        ck: (header($request.headers, "cookie") || "").split(";")
          .map(function (s) { return s.split("=")[0].trim(); })
          .filter(function (k) { return !!k; })
      };
      var i = -1;
      for (var n = 0; n < list2.length; n++) {
        if (list2[n].m === entry.m && list2[n].p === entry.p) { i = n; break; }
      }
      if (i >= 0) {
        for (var k2 in entry) list2[i][k2] = entry[k2];
      } else {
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
    }
  } catch (e3) {}
  $done({});
} else {
  $done({});
}
