/**
 * course-import.js —— 课程包 JSON 导入（审计 §四.1：真实用户把课程带进来）
 * =========================================================================
 * 复用 graph_packs 的 schema（packId / courses / nodes / edges），在浏览器内
 * 完成校验与归一化，不依赖仓库外的 OCR 工具链。校验失败时给出可读的错误行，
 * 不抛未捕获异常；成功时产出一本书的对象（与 shared/sample-book.js 同构），
 * 由页面 ingestBook() 接管入库。
 *
 * 边界：只读本地文件内容（调用方传入文本），不联网、不写磁盘。
 *
 * UMD：浏览器 window.APCourseImport；Node 下可 require 做单测。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APCourseImport = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MAX_NODES = 2000;
  var MAX_EDGES = 8000;

  function str(v) {
    return v == null ? "" : String(v).trim();
  }

  function hash(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  /**
   * 解析并校验课程包文本。
   * @param {string} text JSON 文本
   * @returns {{ok:boolean, book:object|null, errors:string[]}}
   */
  function parse(text) {
    var errors = [];
    var pack;
    try {
      pack = JSON.parse(String(text || ""));
    } catch (e) {
      return { ok: false, book: null, errors: ["不是合法 JSON：" + (e.message || e)] };
    }
    if (!pack || typeof pack !== "object" || Array.isArray(pack)) {
      return { ok: false, book: null, errors: ["顶层必须是 JSON 对象"] };
    }

    var rawNodes = pack.nodes;
    if (!Array.isArray(rawNodes) || !rawNodes.length) {
      return { ok: false, book: null, errors: ["缺少 nodes 数组（至少 1 个知识点）"] };
    }
    if (rawNodes.length > MAX_NODES) {
      return { ok: false, book: null, errors: ["知识点 " + rawNodes.length + " 个，超过上限 " + MAX_NODES] };
    }

    var nodes = [];
    var seen = {};
    rawNodes.forEach(function (n, i) {
      var id = str(n && (n.kp_id != null ? n.kp_id : n.id));
      var title = str(n && (n.title != null ? n.title : n.name));
      if (!id) {
        errors.push("nodes[" + i + "] 缺 kp_id");
        return;
      }
      if (!title) {
        errors.push("nodes[" + i + "] (" + id + ") 缺 title");
        return;
      }
      if (seen[id]) {
        errors.push("nodes[" + i + "] 重复 kp_id：" + id);
        return;
      }
      seen[id] = 1;
      var diff = Number(n.difficulty != null ? n.difficulty : n.diff);
      nodes.push({
        id: id,
        title: title,
        diff: isFinite(diff) && diff > 0 ? Math.min(5, Math.max(1, Math.round(diff))) : 2,
        course: str(n.course) || "导入课程",
        kind: str(n.kind) || "chapter",
        body: str(n.why) || title
      });
    });

    var rawEdges = Array.isArray(pack.edges) ? pack.edges : [];
    if (rawEdges.length > MAX_EDGES) {
      errors.push("边 " + rawEdges.length + " 条，超过上限 " + MAX_EDGES);
    }
    var edges = [];
    var edgeSeen = {};
    rawEdges.slice(0, MAX_EDGES).forEach(function (e, i) {
      var from = str(e && (e.from_kp != null ? e.from_kp : e.from));
      var to = str(e && (e.to_kp != null ? e.to_kp : e.to));
      if (!from || !to) {
        errors.push("edges[" + i + "] 缺 from_kp / to_kp");
        return;
      }
      if (!seen[from] || !seen[to]) {
        errors.push("edges[" + i + "] 引用了不存在的知识点：" + (!seen[from] ? from : to));
        return;
      }
      if (from === to) {
        errors.push("edges[" + i + "] 自环：" + from);
        return;
      }
      var key = from + "->" + to;
      if (edgeSeen[key]) {
        errors.push("edges[" + i + "] 重复边：" + key);
        return;
      }
      edgeSeen[key] = 1;
      var w = Number(e.weight);
      edges.push({
        from: from,
        to: to,
        tg: str(e.edge_type) === "prerequisite" ? 0 : 1,
        w: isFinite(w) && w > 0 ? Math.min(9, w) : 1
      });
    });

    if (errors.length) return { ok: false, book: null, errors: errors };

    // 章节按课程首次出现顺序生成，供藏书阁与今日页展示
    var courses = [];
    var chapterOf = {};
    nodes.forEach(function (n) {
      if (!chapterOf[n.course]) {
        chapterOf[n.course] = { id: "ch-" + (courses.length + 1), title: n.course, body: "", order: courses.length, level: 1 };
        courses.push(chapterOf[n.course]);
      }
      chapterOf[n.course].body += (chapterOf[n.course].body ? "、" : "") + n.title;
    });

    var packId = str(pack.packId) || "课程包";
    var chars = 0;
    nodes.forEach(function (n) {
      chars += n.title.length + n.body.length;
    });
    var book = {
      id: "import-" + hash(packId + "|" + nodes.length + "|" + nodes[0].title),
      name: packId,
      chars: chars,
      kind: "import",
      parsedAt: Date.now(),
      parseMode: "pack",
      status: "ready",
      chapters: courses,
      nodes: nodes,
      edges: edges,
      qs: [],
      sourceText: "",
      masterySeed: {}
    };
    return { ok: true, book: book, errors: [] };
  }

  /** 可下载的最小模板（3 个知识点 + 2 条先修边） */
  function template() {
    return JSON.stringify(
      {
        packId: "my-course",
        courses: ["我的课程"],
        nodes: [
          { kp_id: "K1", title: "第一章 概述", course: "我的课程", difficulty: 1, kind: "chapter", why: "来自目录" },
          { kp_id: "K2", title: "第二章 基本概念", course: "我的课程", difficulty: 2, kind: "chapter", why: "来自目录" },
          { kp_id: "K3", title: "第三章 方法", course: "我的课程", difficulty: 3, kind: "term", why: "来自目录" }
        ],
        edges: [
          { from_kp: "K1", to_kp: "K2", edge_type: "prerequisite", weight: 1, why: "章节先后" },
          { from_kp: "K2", to_kp: "K3", edge_type: "prerequisite", weight: 1, why: "章节先后" }
        ]
      },
      null,
      2
    );
  }

  function download(text) {
    var blob = new Blob([text], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "course-pack-template.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
    }, 1000);
  }

  /**
   * 装配「导入课程包」入口：按钮 / 隐藏文件输入 / 模板下载。
   * 页面只提供入库回调，文件读取与校验留在这里（保持手写内联预算）。
   * @param {{buttonId?:string, fileInputId?:string, templateLinkId?:string,
   *          onBook?:Function, onError?:Function}} opts
   */
  function attach(opts) {
    opts = opts || {};
    var btn = document.getElementById(opts.buttonId || "btnCourseImport");
    var input = document.getElementById(opts.fileInputId || "coursePackFile");
    var link = document.getElementById(opts.templateLinkId || "lnkCourseTpl");
    if (!btn || !input) return false;
    btn.onclick = function () {
      input.click();
    };
    if (link) {
      link.onclick = function (ev) {
        ev.preventDefault();
        download(template());
      };
    }
    input.onchange = function () {
      var f = this.files && this.files[0];
      this.value = "";
      if (!f) return;
      var r = new FileReader();
      r.onload = function () {
        var out = parse(String(r.result || ""));
        if (!out.ok) {
          if (opts.onError) opts.onError("课程包校验失败：" + out.errors.slice(0, 3).join("；"));
          return;
        }
        if (opts.onBook) opts.onBook(out.book);
      };
      r.onerror = function () {
        if (opts.onError) opts.onError("读取文件失败");
      };
      r.readAsText(f);
    };
    return true;
  }

  return { parse: parse, template: template, attach: attach, MAX_NODES: MAX_NODES, MAX_EDGES: MAX_EDGES };
});
