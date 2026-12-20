/**
 * model-presets.js —— 多厂商模型预设（审计 §10）
 * ===========================================================
 * 设置页厂商下拉：智谱 GLM / DeepSeek / Qwen / Moonshot / 自定义 OpenAI 兼容；
 * 每项带 keyHelpUrl 与模型清单。默认仍是内置网关（mimo），密钥仍走
 * KeyEnvelope v2（AES-GCM 信封 + keyId）与「云调用显式同意」，默认不出网。
 *
 * 与 src/AstralPath.Core/Agent/ModelProviderPresets.cs 共用
 * eval/golden/model-presets.json 金样（JS runner 与 C# 测试各自对拍）。
 * UMD：浏览器 window.APModelPresets；Node require("./shared/model-presets.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APModelPresets = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var PRESETS = [
    {
      id: "mimo", name: "小米 MiMo（默认）",
      base: "https://api.xiaomimimo.com/v1",
      models: ["mimo-v2.6-pro", "mimo-v2.6-flash", "mimo-v2.6-pro-ultraspeed"],
      defaultModel: "mimo-v2.6-pro",
      keyHelpUrl: "https://xiaomimimo.com/"
    },
    {
      id: "glm", name: "智谱 GLM",
      base: "https://open.bigmodel.cn/api/paas/v4",
      models: ["glm-4-plus", "glm-4-air", "glm-4-flash"],
      defaultModel: "glm-4-plus",
      keyHelpUrl: "https://open.bigmodel.cn/usercenter/apikeys"
    },
    {
      id: "deepseek", name: "DeepSeek",
      base: "https://api.deepseek.com/v1",
      models: ["deepseek-chat", "deepseek-reasoner"],
      defaultModel: "deepseek-chat",
      keyHelpUrl: "https://platform.deepseek.com/api_keys"
    },
    {
      id: "qwen", name: "通义千问 Qwen",
      base: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      models: ["qwen-plus", "qwen-turbo", "qwen-max"],
      defaultModel: "qwen-plus",
      keyHelpUrl: "https://bailian.console.aliyun.com/"
    },
    {
      id: "moonshot", name: "Moonshot Kimi",
      base: "https://api.moonshot.cn/v1",
      models: ["moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k"],
      defaultModel: "moonshot-v1-8k",
      keyHelpUrl: "https://platform.moonshot.cn/console/api-keys"
    },
    {
      id: "custom", name: "自定义 OpenAI 兼容",
      base: "", models: [], defaultModel: "", keyHelpUrl: ""
    }
  ];

  function list() { return PRESETS.map(function (p) { return Object.assign({}, p, { models: p.models.slice() }); }); }
  function byId(id) { for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i]; return null; }
  function matchByBase(base) {
    var b = String(base || "").replace(/\/+$/, "").toLowerCase();
    if (!b) return "custom";
    for (var i = 0; i < PRESETS.length; i++) {
      var p = PRESETS[i];
      if (p.base && p.base.replace(/\/+$/, "").toLowerCase() === b) return p.id;
    }
    return "custom";
  }
  function optionsHtml(selected) {
    return PRESETS.map(function (p) {
      return '<option value="' + p.id + '"' + (p.id === selected ? " selected" : "") + ">" + p.name + "</option>";
    }).join("");
  }
  function allHttps() {
    return PRESETS.every(function (p) { return p.id === "custom" || /^https:\/\//.test(p.base); });
  }
  function helpOk() {
    return PRESETS.every(function (p) { return p.id === "custom" || /^https:\/\//.test(p.keyHelpUrl); });
  }

  return { PRESETS: PRESETS, list: list, byId: byId, matchByBase: matchByBase, optionsHtml: optionsHtml, allHttps: allHttps, helpOk: helpOk };
});
