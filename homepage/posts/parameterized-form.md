---
title: 一份脚本，验证多组表单数据
description: 把项目名和运行环境放进 JSON，让每一行数据都产生可以单独复查的结果。
date: 2026-12-27
category: 网页测试
---

如果一个项目要分别验证开发和预发布环境，复制脚本会让同一个按钮的定位散落在多条用例里。更简单的做法是只保留一条脚本，把每次变化的输入和期望写成表格。

## 准备两组独立输入

复制[第一条表单用例](../browser-form/)，保留原目标网址。在编辑区打开「测试数据」，粘贴下面的 JSON 数组。每一行都给出项目、环境和预期回执。

```json
[
  { "project": "Atlas", "env": "开发", "expected": "Atlas · 开发" },
  { "project": "Orion", "env": "预发布", "expected": "Orion · 预发布" }
]
```

看一眼预览，确认两个项目名都在，再点「应用到编辑区」。独立写下期望值，可以防止脚本和页面一起用了错误的拼接规则，测试却照常通过。

## 把固定文字换成字段

在 Playwright 脚本里通过 `data` 读取当前行。项目名取 `data.project`，下拉框按显示文字选择 `data.env`，最后检查完整回执。

```js
await page.getByLabel('项目名称').fill(data.project)
await page.getByLabel('运行环境').selectOption({ label: data.env })
await page.getByRole('button', { name: '生成预览' }).click()
await expect(page.getByRole('status')).toHaveText(data.expected)
```

## 让第二行单独失败

先用并行数 1 保存和运行。运行前检查应显示两次执行，结束后分别展开 Atlas 和 Orion 的结果。只把第二行的 `expected` 改为 `Orion · 开发`，再跑一遍。第一行应继续通过，第二行应显示实际回执与预期不同。

改回后保存。遇到只有某一行失败的情况，先比较两组输入，再考虑修改所有行共用的脚本。用 CSV 导入时，还要记得字段按文本读取。更多示例见[公共步骤与多行数据](../../guide/#data)。
