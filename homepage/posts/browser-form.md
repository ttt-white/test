---
title: 用 Playwright 跑通第一条网页用例
description: 从填写表单到检查回执，直接用这篇文章里的练习页，跑一次不需要模型的网页测试。
date: 2026-12-27
category: 网页测试
---

打开页面、填一个项目名、选择环境，然后点一下按钮。怎样才算测试通过？这次我们要求页面把刚才填写的两个值都显示出来。这样，即使按钮能点，选错环境也会让用例失败。

## 先手动试一次

在下方练习区输入 `Test`，选择「预发布」，点「生成预览」。结果应该显示「Test · 预发布」。把环境改回「开发」，再点一次，看看哪段文字变了。练习只在当前页面生成文字，刷新就会清空。

<!-- practice -->

## 把页面交给工作台

在 Test 桌面端打开「配置管理 → 运行环境」，按提示装好 Node.js、基础组件和 Playwright，完成本地自检。接着打开「端到端测试」，新建用例「检查环境预览」，将这篇文章的[练习区地址](#practice)填到「目标网址」。

```text
https://ttt-white.github.io/test/blog/browser-form/#practice
```

选「可视化」和「Playwright 脚本」，粘贴下面的代码。工作台会先打开目标网址，脚本从第一项输入开始。

```js
await page.getByLabel('项目名称').fill('Test')
await page.getByLabel('运行环境').selectOption({ label: '预发布' })
await page.getByRole('button', { name: '生成预览' }).click()
await expect(page.getByRole('status')).toHaveText('Test · 预发布')
```

保存用例，点击「运行脚本」，确认地址和用例数量后开始运行。在「执行步骤」里检查最后一行，再看结束截图。两边都应该有正确的环境名。

## 验证断言真的能发现错误

只改第二行，把 `预发布` 换成 `开发`，保留最后一行的预期，再跑一次。现在页面上显示「Test · 开发」，测试应停在最后的文字检查。要是只断言预览区域可见，这次错误就会漏过去。

把第二行改回原值，保存后点「单条重跑」。等结果通过，就可以[把同一条脚本扩展到多行测试数据](../parameterized-form/)。如果连第一页都没打开，先按[安装与自检](../../guide/#setup)排查运行环境。
