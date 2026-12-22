// graph_export_runner.js —— 图谱导出层金样 runner（shared/graph-export.js）
// 断言：三元组/属性图/思维导图/大纲形状正确；GEXF 与 GraphML 导出可被外部工具读懂，
//       且往返一致（导出的节点/边集合与输入一致）。
// 用法：node scripts/graph_export_runner.js
// 退出码：0 = ALL GREEN；1 = 与金样不一致
"use strict";
const fs = require("fs");
const path = require("path");
const G = require(path.join(__dirname, "..", "shared", "graph-export.js"));

const NODES = [
  { id: "N01", title: "会计对象", kind: "chapter", diff: 1, course: "会计基础", body: "会计对象是资金运动。" },
  { id: "N02", title: "会计要素", kind: "chapter", diff: 1, course: "会计基础", body: "六类会计要素。" },
  { id: "T01", title: "资金运动", kind: "term", diff: 2, course: "会计基础", body: "术语说明。" }
];
const EDGES = [
  { from: "N01", to: "N02", etype: "prerequisite", tg: false, w: 1.0, conf: 0.9 },
  { from: "N01", to: "T01", etype: "attach", tg: false, w: 0.55, conf: 0.5 },
  { from: "N01", to: "T01", etype: "prerequisite", tg: true, w: 1.3, conf: 0.8 }
];

const bad = [];
function check(id, name, fn) {
  try {
    fn();
  } catch (e) {
    bad.push(id + " " + name + " — " + ((e && e.message) || e));
  }
}
function assert(c, m) { if (!c) throw new Error(m); }

check("GE-01", "三元组导出：形状与关系谓词", () => {
  const t = G.toTriples(NODES, EDGES);
  assert(Array.isArray(t) && t.length === EDGES.length, "三元组数量不对");
  assert(t[0].subject === "会计对象" && t[0].object === "会计要素", "主客��不对");
  assert(t[0].relation === "先修于", "先修谓词不对：" + t[0].relation);
  assert(t[2].relation === "跨章先修", "跨章先修谓词不对：" + t[2].relation);
  assert(t[1].relation === "隶属于章节", "隶属谓词不对：" + t[1].relation);
  assert(t[0].weight === 1 && t[0].confidence === 0.9, "权重/置信度不对");
});

check("GE-02", "属性图导出：节点类型与难度", () => {
  const p = G.toPropertyGraph(NODES, EDGES);
  assert(p.nodes.length === 3 && p.relationships.length === 3, "属性图数量不对");
  assert(p.nodes[0].type === "Chapter" && p.nodes[2].type === "Term", "节点类型不对");
  assert(p.nodes[0].difficulty === 1 && p.nodes[2].difficulty === 2, "难度不对");
  assert(p.relationships[0].source === "N01" && p.relationships[0].target === "N02", "关系端点不对");
});

check("GE-03", "思维导图：章节骨架 + 术语挂靠 + 孤儿提根层", () => {
  // 章节 N01 下挂术语 T01（attach 边 N01→T01）应进章节 children；
  // 无 attach 的 T02 是孤儿，应提到根层。
  const chs = [{ id: "N01", title: "会计基础", course: "会计基础" }];
  const nodes2 = NODES.concat([{ id: "T02", title: "孤儿术语", kind: "term", diff: 2, course: "会计基础", body: "" }]);
  const edges2 = EDGES.concat([{ from: "N01", to: "T01", etype: "attach", tg: false, w: 0.5, conf: 0.5 }]);
  const m = G.toMindmapTree(nodes2, edges2, chs);
  assert(m.text === "会计基础", "根节点标题不对：" + m.text);
  const ch = m.children.find((x) => x.text === "会计基础");
  assert(ch && ch.children.some((x) => x.text === "资金运动"), "术语没挂到章节下");
  assert(m.children.some((x) => x.text === "孤儿术语"), "孤儿术语没提到根层");
});

check("GE-04", "Markdown 大纲：章节 + 关键词", () => {
  const md = G.toMarkdownOutline([{ title: "第一章" }], ["借贷", "等式"]);
  assert(md.indexOf("## 第一章") === 0, "章节标题不对");
  assert(md.indexOf("## 关键词") > 0 && md.indexOf("- 借贷") > 0, "关键词段不对");
});

check("GE-05", "GEXF：结构完整且含全部节点与边", () => {
  const x = G.toGexf(NODES, EDGES);
  assert(x.indexOf("<?xml") === 0, "缺 XML 声明");
  assert(x.indexOf("<gexf") > 0, "缺 gexf 根元素");
  for (const n of NODES) {
    assert(x.indexOf('id="' + n.id + '"') > 0, "GEXF 缺节点 " + n.id);
    assert(x.indexOf('label="' + n.title + '"') > 0, "GEXF 缺节点标签 " + n.title);
  }
  assert((x.match(/<edge /g) || []).length === EDGES.length, "GEXF 边数不对");
  assert(x.indexOf("viz:size") > 0, "GEXF 缺节点大小（难度可视化）");
});

check("GE-06", "GraphML：结构完整且含全部节点与边", () => {
  const x = G.toGraphML(NODES, EDGES);
  assert(x.indexOf("<graphml") > 0, "缺 graphml 根元素");
  for (const n of NODES) {
    assert(x.indexOf('id="' + n.id + '"') > 0, "GraphML 缺节点 " + n.id);
    assert(x.indexOf("<data key=\"title\">" + n.title) > 0, "GraphML 缺标题 " + n.title);
  }
  assert((x.match(/<edge /g) || []).length === EDGES.length, "GraphML 边数不对");
});

check("GE-07", "GEXF 往返一致：导出的节点/边集合等于输入", () => {
  const x = G.toGexf(NODES, EDGES);
  const ids = (x.match(/<node id="([^"]+)"/g) || []).map((s) => s.slice(10, -1));
  assert(ids.length === NODES.length, "往返后节点数不一致");
  for (const n of NODES) assert(ids.indexOf(n.id) >= 0, "往返丢了节点 " + n.id);
  const srcs = (x.match(/source="([^"]+)"/g) || []).map((s) => s.slice(8, -1));
  const tgts = (x.match(/target="([^"]+)"/g) || []).map((s) => s.slice(8, -1));
  assert(srcs.length === EDGES.length && tgts.length === EDGES.length, "往返后边数不一致");
  for (let i = 0; i < EDGES.length; i++) {
    assert(srcs[i] === EDGES[i].from && tgts[i] === EDGES[i].to, "往返后第 " + i + " 条边端点不一致");
  }
});

check("GE-08", "GraphML 往返一致：导出的节点/边集合等于输入", () => {
  const x = G.toGraphML(NODES, EDGES);
  const ids = (x.match(/<node id="([^"]+)"/g) || []).map((s) => s.slice(10, -1));
  assert(ids.length === NODES.length, "往返后节点数不一致");
  const srcs = (x.match(/source="([^"]+)"/g) || []).map((s) => s.slice(8, -1));
  const tgts = (x.match(/target="([^"]+)"/g) || []).map((s) => s.slice(8, -1));
  assert(srcs.length === EDGES.length, "往返后边数不一致");
  for (let i = 0; i < EDGES.length; i++) {
    assert(srcs[i] === EDGES[i].from && tgts[i] === EDGES[i].to, "往返后第 " + i + " 条边端点不一致");
  }
});

check("GE-09", "XML 转义：标题里的尖括号不破结构", () => {
  const x = G.toGexf([{ id: "X1", title: "a<b>&c", kind: "term", diff: 1 }], []);
  assert(x.indexOf("a&lt;b&gt;&amp;c") > 0, "未转义尖括号");
  assert(x.indexOf("a<b>") < 0, "存在未转义的原始标签");
});

check("GE-10", "空输入不崩", () => {
  assert(G.toTriples([], []).length === 0, "空三元组不对");
  assert(G.toGexf([], []).indexOf("<nodes>") > 0, "空 GEXF 结构不对");
  assert(G.graphExtraOf({}).triples.length === 0, "空书导出不对");
});

if (bad.length) {
  console.log("FAILED: graph-export 金样不一致");
  for (const b of bad) console.log("  - " + b);
  process.exit(1);
}
console.log("ALL GREEN · graph-export 金样一致（10 例：四类导出 + GEXF/GraphML 往返一致 + 转义）");