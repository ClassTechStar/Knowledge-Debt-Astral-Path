/**
 * graph-export.js —— 图谱导出层（第三轮 §8.6）
 * ===========================================================
 * 从 index.html 抽出来的纯导出逻辑：三元组 / 属性图 / 思维导图 / Markdown 大纲，
 * 以及互操作格式（GEXF 给 Gephi 审图、GraphML 给通用工具）。
 *
 * 为什么抽出来：一是这些函数是纯数据变换，不该占页面的手写内联额度；
 * 二是 GEXF/GraphML 是「让外部工具能审我们的图」的入口，属于可独立测试的能力。
 *
 * 形状约定（与页面运行时图谱一致，与图包 JSON 不同）：
 *   节点 {id,title,kind,diff,course,body}
 *   边   {from,to,etype,tg,w,conf}
 *
 * UMD：浏览器 window.APGraphExport；Node require("./shared/graph-export.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APGraphExport = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /** 边的自然语言谓词：先修 / 迁移缺口 / 共现 / 隶属。 */
  function relationOf(e) {
    if (e.etype === "prerequisite") return e.tg ? "跨章先修" : "先修于";
    if (e.etype === "related") return "共现相关";
    return "隶属于章节";
  }

  /** 三元组导出：[主语, 谓词, 宾语] + 权重 + 置信度。 */
  function toTriples(nodes, edges) {
    var titles = {};
    (nodes || []).forEach(function (n) { titles[n.id] = n.title; });
    return (edges || []).map(function (e) {
      return {
        subject: titles[e.from] || e.from,
        relation: relationOf(e),
        object: titles[e.to] || e.to,
        weight: +(e.w || 0).toFixed(3),
        confidence: e.conf != null ? +e.conf.toFixed(3) : null
      };
    });
  }

  /** 属性图导出：节点/关系分列，供图数据库与外部审图工具消费。 */
  function toPropertyGraph(nodes, edges) {
    return {
      nodes: (nodes || []).map(function (n) {
        return {
          id: n.id, type: n.kind === "chapter" ? "Chapter" : "Term", title: n.title,
          difficulty: n.diff || 2, course: n.course || "", synopsis: String(n.body || "").slice(0, 60)
        };
      }),
      relationships: (edges || []).map(function (e) {
        return { source: e.from, target: e.to, type: e.etype || "related", weight: e.w || 1 };
      })
    };
  }

  /** 术语挂靠表：attach 边把术语接到它的章节（先出现的 attach 边优先）。 */
  function attachMap(edges) {
    var attach = {};
    (edges || []).forEach(function (e) { if (e.etype === "attach" && !attach[e.to]) attach[e.to] = e.from; });
    return attach;
  }

  /**
   * 思维导图树导出：章节为骨架，术语挂到所属章节，孤儿术语提到根层。
   * 拆成「算挂靠」与「拼树」两步：单函数太胖会顶到复杂度棘轮上限。
   */
  function toMindmapTree(nodes, edges, chapters) {
    var titleOf = {};
    (nodes || []).forEach(function (n) { titleOf[n.id] = n.title; });
    var attach = attachMap(edges);
    var chKids = {}, orphans = [];
    (nodes || []).forEach(function (n) {
      if (n.kind === "chapter") { chKids[n.id] = chKids[n.id] || []; return; }
      var p = attach[n.id];
      if (p) { (chKids[p] = chKids[p] || []).push(n.id); } else orphans.push(n.id);
    });
    var root = { text: (chapters && chapters.length) ? (chapters[0].course || "知债星穹学途") : "知债星穹学途", children: [] };
    orphans.forEach(function (id) { root.children.push({ text: titleOf[id] || id }); });
    (chapters || []).forEach(function (ch) {
      var kids = (chKids[ch.id] || []).map(function (id) { return { text: titleOf[id] || id }; });
      root.children.push({ text: ch.title, children: kids });
    });
    return root;
  }

  /** Markdown 大纲导出：章节标题 + 关键词清单。 */
  function toMarkdownOutline(chapters, terms) {
    var lines = [];
    (chapters || []).forEach(function (ch) { lines.push(("## ") + ch.title); });
    if (terms && terms.length) {
      lines.push("## 关键词");
      terms.forEach(function (t) { lines.push("- " + t); });
    }
    return lines.join("\n");
  }

  /** 一次性导出全部视图（页面里 buildGraphV3 / 导出按钮共用）。 */
  function graphExtraOf(book) {
    book = book || {};
    var nodes = book.nodes || [], edges = book.edges || [], chs = book.chapters || [];
    return {
      triples: toTriples(nodes, edges),
      propertyGraph: toPropertyGraph(nodes, edges),
      mindmap: toMindmapTree(nodes, edges, chs),
      markdownOutline: toMarkdownOutline(chs, book.kgTerms || []),
      cut: 0
    };
  }

  /** XML 转义：外部工具（GeoGebra / cytoscape）不认未转义的 & < >。 */
  function xmlEsc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  }

  /**
   * GEXF 导出（§8.6）：Gephi 等审图工具直接读。
   * 节点用 viz 的 size 表达难度权重，边的 label 保留关系语义——
   * 让外部审图的人能看懂线是什么意思，而不是只看到一堆连线。
   */
  function toGexf(nodes, edges, opts) {
    opts = opts || {};
    var ns = (nodes || []).map(function (n) {
      var size = 4 + Math.min(10, (n.diff || 2));
      return '    <node id="' + xmlEsc(n.id) + '" label="' + xmlEsc(n.title) + '">\n' +
        '      <attvalues><attvalue for="kind" value="' + xmlEsc(n.kind || "term") + '"/>' +
        '<attvalue for="course" value="' + xmlEsc(n.course || "") + '"/></attvalues>\n' +
        '      <viz:size value="' + size + '"/>\n    </node>';
    }).join("\n");
    var es = (edges || []).map(function (e, i) {
      return '    <edge id="' + i + '" source="' + xmlEsc(e.from) + '" target="' + xmlEsc(e.to) +
        '" weight="' + (e.w || 1) + '" label="' + xmlEsc(relationOf(e)) + '"/>';
    }).join("\n");
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gexf xmlns="http://www.gexf.net/1.2draft" xmlns:viz="http://www.gexf.net/1.2draft/viz" version="1.2">\n' +
      '  <graph mode="static" defaultedgetype="directed">\n' +
      '    <attributes class="node">\n' +
      '      <attribute id="kind" title="kind" type="string"/>\n' +
      '      <attribute id="course" title="course" type="string"/>\n' +
      '    </attributes>\n' +
      '    <nodes>\n' + ns + '\n    </nodes>\n' +
      '    <edges>\n' + es + '\n    </edges>\n' +
      '  </graph>\n</gexf>\n';
  }

  /** GraphML 导出（§8.6）：通用图交换格式，节点/边各带 key 化的属性。 */
  function toGraphML(nodes, edges, opts) {
    opts = opts || {};
    var ns = (nodes || []).map(function (n) {
      return '    <node id="' + xmlEsc(n.id) + '">\n' +
        '      <data key="title">' + xmlEsc(n.title) + '</data>\n' +
        '      <data key="kind">' + xmlEsc(n.kind || "term") + '</data>\n' +
        '      <data key="difficulty">' + (n.diff || 2) + '</data>\n' +
        '    </node>';
    }).join("\n");
    var es = (edges || []).map(function (e) {
      return '    <edge source="' + xmlEsc(e.from) + '" target="' + xmlEsc(e.to) + '">\n' +
        '      <data key="relation">' + xmlEsc(relationOf(e)) + '</data>\n' +
        '      <data key="weight">' + (e.w || 1) + '</data>\n' +
        '    </edge>';
    }).join("\n");
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<graphml xmlns="http://graphml.graphdrawing.org/xmlns">\n' +
      '  <key id="title" for="node" attr.name="title" attr.type="string"/>\n' +
      '  <key id="kind" for="node" attr.name="kind" attr.type="string"/>\n' +
      '  <key id="difficulty" for="node" attr.name="difficulty" attr.type="int"/>\n' +
      '  <key id="relation" for="edge" attr.name="relation" attr.type="string"/>\n' +
      '  <key id="weight" for="edge" attr.name="weight" attr.type="double"/>\n' +
      '  <graph id="astralpath" edgedefault="directed">\n' + ns + '\n' + es + '\n  </graph>\n</graphml>\n';
  }

  return {
    relationOf: relationOf,
    toTriples: toTriples,
    toPropertyGraph: toPropertyGraph,
    attachMap: attachMap,
    toMindmapTree: toMindmapTree,
    toMarkdownOutline: toMarkdownOutline,
    graphExtraOf: graphExtraOf,
    toGexf: toGexf,
    toGraphML: toGraphML,
    xmlEsc: xmlEsc
  };
});